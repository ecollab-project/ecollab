<?php
declare(strict_types=1);

require_once __DIR__ . '/../config.php';
require_once ROOT_PATH . '/services/PeerIntelligenceBatch.php';

function checkIntel(bool $condition, string $message): void
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
}

$dsn = getenv('PEER_INTELLIGENCE_TEST_DSN') ?: 'sqlite::memory:';
$db = new PDO($dsn, $dsn === 'sqlite::memory:' ? null : 'root', null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$sqlite = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
$db->exec("CREATE TABLE users (id BIGINT UNSIGNED PRIMARY KEY, deleted_at DATETIME, status VARCHAR(24), role VARCHAR(24), is_system INT);
CREATE TABLE user_settings (user_id BIGINT PRIMARY KEY, ai_matching INT, profile_visibility VARCHAR(24));
CREATE TABLE servers (id INT PRIMARY KEY, status VARCHAR(24), type VARCHAR(24), visibility VARCHAR(24), category VARCHAR(24));
CREATE TABLE channels (id INT PRIMARY KEY, server_id INT, type VARCHAR(24), is_private INT, visibility VARCHAR(24));
CREATE TABLE server_members (server_id INT, user_id INT);
CREATE TABLE moderation_actions (server_id INT, target_user_id INT, action_type VARCHAR(24), is_active INT, expires_at DATETIME);
CREATE TABLE messages (id INT PRIMARY KEY, sender_id INT, channel_id INT, room_id INT, content_type VARCHAR(24), is_deleted INT, deleted_at DATETIME, created_at DATETIME, content TEXT);
CREATE TABLE code_lab_tasks (id INT PRIMARY KEY, language VARCHAR(24));
CREATE TABLE code_lab_attempts (id INT PRIMARY KEY, user_id INT, task_id INT, reviewed_by INT, reviewed_at DATETIME, submitted_at DATETIME, score DECIMAL(5,2));
CREATE TABLE pm_match_requests (id INT PRIMARY KEY, requester_id INT, addressee_id INT, created_at DATETIME, responded_at DATETIME, status VARCHAR(24));");

$db->exec("INSERT INTO users VALUES (1,NULL,'active','student',0),(2,NULL,'offline','student',0),(3,NULL,'active','student',0);
INSERT INTO servers VALUES (1,'active','public','public','cs'),(2,'active','private','private','cs'),(3,'active','public','public','general');
INSERT INTO channels VALUES (1,1,'text',0,'inherit'),(2,1,'text',1,'private'),(3,2,'text',0,'public'),(4,3,'text',0,'inherit');
INSERT INTO server_members VALUES (1,1),(2,1),(3,1),(1,2);");
putenv('PEER_INTELLIGENCE_ENABLED=0');
checkIntel((new PeerIntelligenceService($db))->profiles([1]) === [], 'Disabled feature touched missing tables.');
putenv('PEER_INTELLIGENCE_ENABLED=1');
$service = new PeerIntelligenceService($db);
checkIntel($service->profiles([1]) === [], 'Missing migration disrupted fallback.');

$migration = file_get_contents(ROOT_PATH . '/database/migrations/073_peer_intelligence.sql');
if ($sqlite) {
    $migration = preg_replace('/^    KEY .*\R/m', '', $migration);
    $migration = str_replace([' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4', 'INSERT IGNORE'], ['', 'INSERT OR IGNORE'], $migration);
}
$db->exec($migration);
$db->exec($migration);
checkIntel($service->preferences(1)['available'] && !$service->preferences(1)['enabled'], 'Enrollment must start disabled.');
$service->setPreference(1, true);
$service->setPreference(2, true);
$now = gmdate('Y-m-d H:i:s');
$old = gmdate('Y-m-d H:i:s', time() - 86400);
$insert = $db->prepare('INSERT INTO messages VALUES (?,?,?,NULL,?,?,NULL,?,?)');
foreach ([[1,1,1,'text',0,$now,'Eligible academic text'],
          [2,1,2,'text',0,$now,'Private channel text'],
          [3,1,3,'text',0,$now,'Private server text'],
          [4,1,4,'text',0,$now,'General server text'],
          [5,1,1,'text',1,$now,'Deleted text'],
          [6,1,1,'ai_response',0,$now,'Machine-generated text'],
          [7,1,1,'text',0,$old,'Before consent'],
          [8,2,1,'text',0,$now,'Other student academic post'],
          [9,3,1,'text',0,$now,'Non-consenting student']] as $row) {
    $insert->execute($row);
}
$db->exec("INSERT INTO code_lab_tasks VALUES (1,'php'),(2,'php'),(3,'php')");
$attempt = $db->prepare('INSERT INTO code_lab_attempts VALUES (?,?,?,?,?,?,?)');
$attempt->execute([1,1,1,9,$now,$now,85]);
$attempt->execute([2,1,2,null,$now,$now,80]);
$attempt->execute([3,1,3,9,$now,$old,90]);
$batch = new PeerIntelligenceBatch($db, $service);
$inputs = [];
$testProfile = ['topics' => ['php' => 3.0], 'learn' => ['php' => 2], 'help' => ['php' => 2],
    'mastery' => [], 'availability' => ['18' => .4], 'confidence' => .8];
$result = $batch->refresh(static function (array $input) use (&$inputs, $testProfile): ?array {
    $inputs[] = $input;
    return $input['action'] === 'train' ? null : $testProfile;
}, 10);
checkIntel($result === ['refreshed' => 2, 'model_published' => false], 'Batch did not profile only consenting students.');
checkIntel(array_column($inputs[0]['messages'], 'text') === ['Eligible academic text'], 'Messages exceeded privacy scope.');
checkIntel(count($inputs[0]['assessments']) === 1, 'Batch included unreviewed or pre-consent assessment.');
checkIntel(!isset($service->profiles([1,2,3])[3]), 'Opt-out user got a derived profile.');
checkIntel(str_contains($service->candidateOrder(1, $testProfile), '(2)'), 'Index did not retrieve an eligible peer.');
checkIntel($service->preferences(1)['inferred'] === ['php'], 'User could not inspect inferred topic.');
$base = ['total' => 30.0, 'rule_total' => 30.0, 'tags' => [], 'weights' => ['topics' => 100.0], 'engine' => 'rules-v1'];
checkIntel($service->adjust($base, $testProfile, null) === $base, 'Missing peer evidence changed existing score.');
$profiles = $service->profiles([1, 2]);
$score = $service->adjust($base, $profiles[1], $profiles[2]);
checkIntel($score['total'] > $base['total'] && $score['rule_total'] === $base['rule_total']
    && abs(array_sum($score['weights']) - 100) < .01
    && in_array('Complementary learning goals and knowledge', $score['tags'], true), 'Adaptive score or explanation was incorrect.');
$result = $service->record(1, [['id' => 2, '_peer_intelligence' => $score['_peer_intelligence']], ['id' => 3, '_peer_intelligence' => null]]);
checkIntel($result === [['id' => 2], ['id' => 3]], 'Response exposed training features.');
$service->record(1, [['id' => 2, '_peer_intelligence' => $score['_peer_intelligence']]]);
checkIntel((int)$db->query('SELECT COUNT(*) FROM peer_intelligence_exposures')->fetchColumn() === 1, 'Exposure deduplication failed.');
$service->setPreference(1, true, ['php']);
checkIntel($service->preferences(1)['ignored'] === ['php'] && $service->profiles([1]) === [], 'Topic correction did not invalidate stale signals.');
checkIntel((int)$db->query('SELECT COUNT(*) FROM peer_intelligence_exposures')->fetchColumn() === 0, 'Privacy change left training examples.');
$batch->refresh(static function (array $input) use ($service, $testProfile): ?array {
    if ($input['action'] === 'train') return null;
    $service->setPreference(1, false);
    return $testProfile;
}, 10);
checkIntel(!$service->preferences(1)['enabled'] && $service->profiles([1]) === [], 'In-flight refresh recreated an opted-out profile.');
try {
    $service->setPreference(1, true, [], 2);
    throw new LogicException('A stale topic edit re-enabled consent.');
} catch (RuntimeException $error) {
    checkIntel($error->getCode() === 409, 'Stale topic edit did not report conflict.');
}
$db->exec("INSERT INTO user_settings VALUES (2,0,'everyone')");
checkIntel($service->profiles([2]) === [] && $service->candidateOrder(1, $testProfile) === '', 'Existing AI privacy controls did not gate adaptive matching.');
$db->exec("CREATE TABLE admin_operations_settings (id INT, revision INT, peer_rules_only INT);
INSERT INTO admin_operations_settings VALUES (1,0,1)");
checkIntel(!(new PeerIntelligenceService($db))->serving(), 'Admin rules-only switch did not disable adaptive matching.');
echo "PASS: peer intelligence consent, source isolation, blending, indexed retrieval, exposure retention and refresh races\n";
