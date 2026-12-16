<?php
declare(strict_types=1);

// Test-harness exception only: legacy migration 025's generated column is
// rejected by MariaDB 10.11. Do not use this helper outside disposable CI.
require_once dirname(__DIR__) . '/config.php';
require_once dirname(__DIR__) . '/database/config/db.php';

if (!str_contains(DB_NAME, 'test')) {
    fwrite(STDERR, "Refusing to mark a migration skipped outside a test database.\n");
    exit(1);
}

$db = Database::getInstance();
$db->exec(file_get_contents(dirname(__DIR__) . '/database/migrations/000_migration_registry.sql'));
$stmt = $db->prepare(
    "INSERT INTO schema_migrations
        (filename, checksum, applied_at, duration_ms, success, error_msg)
     VALUES (:filename, :checksum, NOW(), 0, 1, :reason)
     ON DUPLICATE KEY UPDATE checksum=VALUES(checksum), applied_at=NOW(),
        success=1, error_msg=VALUES(error_msg)"
);
$stmt->execute([
    ':filename' => '025_coworkspace_one_active_per_server.sql',
    ':checksum' => hash('sha256', 'CI-ONLY-SKIP-KNOWN-MARIADB-10.11-GENERATED-COLUMN-INCOMPATIBILITY'),
    ':reason' => 'CI-only skip: existing generated-column migration is incompatible with MariaDB 10.11; unrelated to profanity moderation.',
]);
fwrite(STDOUT, "Recorded CI-only skip for legacy migration 025; no application schema was changed by this helper.\n");
