<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/services/JarredGroupRecommendationService.php';

function check(bool $ok, string $message): void
{
    if (!$ok) throw new RuntimeException($message);
}

$db = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$db->exec("
    CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT, full_name TEXT, role TEXT, status TEXT, deleted_at TEXT, is_system INTEGER);
    CREATE TABLE servers(id INTEGER PRIMARY KEY, owner_id INTEGER, status TEXT);
    CREATE TABLE server_members(server_id INTEGER, user_id INTEGER, server_role TEXT, UNIQUE(server_id,user_id));
    CREATE TABLE user_settings(user_id INTEGER PRIMARY KEY, ai_matching INTEGER);
    CREATE TABLE moderation_actions(server_id INTEGER, target_user_id INTEGER, action_type TEXT, is_active INTEGER, expires_at TEXT);
    CREATE TABLE pm_user_study_prefs(user_id INTEGER PRIMARY KEY);
    CREATE TABLE pm_subjects(id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE pm_user_subjects(user_id INTEGER, subject_id INTEGER, role TEXT, proficiency TEXT);
    CREATE TABLE pm_interest_tags(id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE pm_user_interests(user_id INTEGER, interest_id INTEGER);
    CREATE TABLE pm_hobby_tags(id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE pm_user_hobbies(user_id INTEGER, hobby_id INTEGER);
    INSERT INTO users VALUES
      (1,'owner','Owner','facilitator','offline',NULL,0),
      (2,'guest','Guest facilitator','facilitator','active',NULL,0),
      (3,'admin','Admin','admin','active',NULL,0),
      (4,'outside','Outside','student','offline',NULL,0),
      (5,'suspended','Suspended','student','suspended',NULL,0),
      (6,'system','Jarred','student','offline',NULL,1),
      (7,'deleted','Deleted','student','offline','2026-11-10',0),
      (8,'banned','Banned from the space','student','offline',NULL,0);
    INSERT INTO servers VALUES (10,1,'active'),(11,2,'active'),(12,1,'archived'),(13,3,'active'),(14,1,'active'),(15,1,'active');
    INSERT INTO server_members VALUES (10,2,'admin'),(10,3,'member'),(10,5,'member'),(10,6,'member'),
      (10,7,'member'),(10,8,'member'),(11,4,'member'),(15,4,'member');
    INSERT INTO moderation_actions VALUES (10,8,'ban',1,NULL);
    INSERT INTO pm_subjects VALUES (1,'Databases');
");
for ($id = 20; $id <= 24; $id++) {
    $db->prepare("INSERT INTO users VALUES (?, ?, ?, 'student', 'offline', NULL, 0)")->execute([$id, "student$id", "Student $id"]);
    $db->prepare("INSERT INTO server_members VALUES (10, ?, 'member')")->execute([$id]);
}
$db->exec("INSERT INTO pm_user_subjects VALUES (20,1,'learner','beginner'),(23,1,'mentor','advanced');
    INSERT INTO user_settings VALUES (23,0)");

$service = new JarredGroupRecommendationService($db);
foreach ([[2,10], [1,11], [1,12], [3,13], [1,999]] as [$user, $server]) {
    try {
        $service->recommend($user, $server);
        throw new LogicException('Expected rejection');
    } catch (RuntimeException $error) {
        check($error->getCode() === 403, 'Only the facilitator owning an available space may use grouping');
    }
}
$draft = $service->recommend(1, 10, 4);
check($draft['basis'] === 'balanced_roster', 'Opted-out profile must not be used');
check(array_map(static fn(array $group): int => count($group['members']), $draft['groups']) === [3, 2], 'Groups are balanced');
$members = array_merge(...array_column($draft['groups'], 'members'));
$ids = array_column($members, 'id');
sort($ids);
check($ids === [20,21,22,23,24] && $draft['student_count'] === 5, 'Include only eligible roster members once, including offline students');
$pairDraft = $service->recommend(1, 10, 2);
check(count($pairDraft['groups']) === 2 && count($pairDraft['unassigned']) === 1, 'Odd roster with a maximum of two keeps one student unassigned');
check($service->recommend(1, 14)['student_count'] === 0, 'Empty owned space');
check($service->recommend(1, 15)['unassigned'][0]['id'] === 4, 'One eligible student is shown without creating a group');

$db->exec('UPDATE user_settings SET ai_matching=1 WHERE user_id=23');
$scored = $service->recommend(1, 10);
check($scored['basis'] === 'profile_compatibility', 'Use declared profile data when both students allow it');
check($scored === $service->recommend(1, 10), 'Suggestions are repeatable');
echo "Facilitator study grouping ownership, membership, consent and balancing checks passed.\n";
