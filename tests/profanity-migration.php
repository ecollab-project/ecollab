<?php
declare(strict_types=1);

$host = getenv('DB_HOST') ?: '127.0.0.1';
$port = getenv('DB_PORT') ?: '3306';
$name = getenv('DB_NAME') ?: 'ecollab_test';
$user = getenv('DB_USER') ?: 'root';
$pass = getenv('DB_PASS') ?: 'root';

$dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', $host, $port, $name);
$db = new PDO($dsn, $user, $pass, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES => false,
]);

$migration = dirname(__DIR__) . '/database/migrations/073_profanity_moderation.sql';
$sql = file_get_contents($migration);
if ($sql === false) {
    throw new RuntimeException('Unable to read migration 073.');
}
$statements = preg_split('/;\\s*(?:\\r?\\n|$)/', trim($sql), -1, PREG_SPLIT_NO_EMPTY);
if (!$statements) {
    throw new RuntimeException('Migration 019 contains no SQL statements.');
}

$assert = static function (bool $condition, string $message): void {
    if (!$condition) {
        throw new RuntimeException($message);
    }
};

try {
    foreach ($statements as $statement) {
        $db->exec(trim($statement));
    }
    // Migration must be safe to re-run in a disposable environment.
    foreach ($statements as $statement) {
        $db->exec(trim($statement));
    }

    $tables = $db->query(
        "SELECT TABLE_NAME, ENGINE, TABLE_COLLATION
         FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE()
           AND TABLE_NAME IN ('profanity_terms','profanity_report_scans')"
    )->fetchAll();
    $assert(count($tables) === 2, 'Both moderation tables must be created.');
    foreach ($tables as $table) {
        $assert(strcasecmp((string)$table['ENGINE'], 'InnoDB') === 0, $table['TABLE_NAME'] . ' must use InnoDB.');
        $assert(str_starts_with((string)$table['TABLE_COLLATION'], 'utf8mb4_'), $table['TABLE_NAME'] . ' must use utf8mb4.');
    }

    $termColumns = $db->query("SHOW COLUMNS FROM profanity_terms")->fetchAll();
    $termNames = array_column($termColumns, 'Field');
    foreach (['term','normalized_term','language','scope_server_id','source','source_report_id','status','approved_by','approved_at'] as $column) {
        $assert(in_array($column, $termNames, true), 'Missing profanity_terms.' . $column);
    }

    $scanColumns = $db->query("SHOW COLUMNS FROM profanity_report_scans")->fetchAll();
    $scanNames = array_column($scanColumns, 'Field');
    foreach (['report_id','message_id','scan_status','matches_json','content_sha256','reviewed_by','reviewed_at','decision'] as $column) {
        $assert(in_array($column, $scanNames, true), 'Missing profanity_report_scans.' . $column);
    }

    $indexes = $db->query("SHOW INDEX FROM profanity_terms")->fetchAll();
    $indexNames = array_unique(array_column($indexes, 'Key_name'));
    $assert(in_array('uq_profanity_term_scope', $indexNames, true), 'Missing scoped unique key.');
    $assert(in_array('idx_profanity_status_scope', $indexNames, true), 'Missing scope/status index.');
    $scanIndexes = $db->query("SHOW INDEX FROM profanity_report_scans")->fetchAll();
    $scanIndexNames = array_unique(array_column($scanIndexes, 'Key_name'));
    $assert(in_array('idx_profanity_scan_message', $scanIndexNames, true), 'Missing scan message index.');

    // Exercise the actual PHP detector against MariaDB-backed custom terms.
    if (!defined('DB_HOST')) define('DB_HOST', $host);
    if (!defined('DB_PORT')) define('DB_PORT', $port);
    if (!defined('DB_NAME')) define('DB_NAME', $name);
    if (!defined('DB_USER')) define('DB_USER', $user);
    if (!defined('DB_PASS')) define('DB_PASS', $pass);
    if (!defined('DB_CHARSET')) define('DB_CHARSET', 'utf8mb4');
    require_once dirname(__DIR__) . '/services/ProfanityModerationService.php';

    $moderation = new ProfanityModerationService();
    $assert($moderation->scan($db, 'fuck', 0) !== [], 'Upstream English dictionary should detect a known profanity.');
    ProfanityModerationService::addFacilitatorTerm($db, 'mellifluous', 'en', 42, 9001, 7);
    $assert($moderation->scan($db, 'mellifluous', 42) !== [], 'Facilitator term should be active in its server.');
    $assert($moderation->scan($db, 'mellifluous', 43) === [], 'Facilitator term must not leak to another server.');
    ProfanityModerationService::disableTerm($db, 'fuck', 'en', 42, 9002, 7);
    $assert($moderation->scan($db, 'fuck', 42) === [], 'Server exemption should suppress the upstream term in that server.');
    $assert($moderation->scan($db, 'fuck', 43) !== [], 'Server exemption must not disable the upstream term globally.');
    $blocked = false;
    try {
        $moderation->assertClean($db, 'fuck', 43);
    } catch (RuntimeException $e) {
        $blocked = $e->getCode() === 422;
    }
    $assert($blocked, 'assertClean must reject matched content with HTTP-style code 422.');

    fwrite(STDOUT, "PASS: migration, idempotency, schema, dictionary lookup, server scoping, exemptions, and rejection behavior.\\n");
} finally {
    // This test owns a disposable database; cleanup is its rollback.
    $db->exec('DROP TABLE IF EXISTS profanity_report_scans');
    $db->exec('DROP TABLE IF EXISTS profanity_terms');
}
