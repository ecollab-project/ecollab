<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/services/StudyGroupInvitationService.php';

function check(bool $ok, string $message): void
{
    if (!$ok) throw new RuntimeException($message);
}

$db = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$db->exec("
    CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT, full_name TEXT, role TEXT, status TEXT, deleted_at TEXT, is_system INTEGER);
    CREATE TABLE servers(id INTEGER PRIMARY KEY, owner_id INTEGER, status TEXT, name TEXT);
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
    INSERT INTO servers VALUES (10,1,'active','Class'),(11,2,'active','Other'),(12,1,'archived','Archived'),(13,3,'active','Admin'),(14,1,'active','Empty'),(15,1,'active','Small');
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

$db->exec("
  CREATE TABLE study_group_invitations(id INTEGER PRIMARY KEY, server_id INTEGER, created_by INTEGER,
    request_key TEXT, name TEXT, justification TEXT, state TEXT DEFAULT 'pending', dm_group_id INTEGER,
    UNIQUE(created_by,request_key));
  CREATE TABLE study_group_invitees(invitation_id INTEGER, user_id INTEGER, response TEXT DEFAULT 'pending',
    PRIMARY KEY(invitation_id,user_id));
  CREATE TABLE dm_groups(id INTEGER PRIMARY KEY, name TEXT, created_by INTEGER);
  CREATE TABLE dm_group_members(group_id INTEGER, user_id INTEGER, role TEXT, PRIMARY KEY(group_id,user_id));
  CREATE TABLE notifications(id INTEGER PRIMARY KEY, recipient_id INTEGER, actor_id INTEGER, type TEXT,
    title TEXT, body TEXT, link_url TEXT, icon TEXT, is_read INTEGER);
");
function rejects(callable $run, int $code): void
{
    try {
        $run();
    } catch (RuntimeException $error) {
        check($error->getCode() === $code, 'Wrong refusal: ' . $error->getMessage());
        return;
    }
    throw new LogicException('Expected invitation to be refused.');
}
check(str_contains($draft['groups'][0]['justification'], '5 eligible students'), 'Roster fallback explains its group sizes');
check((bool)array_filter(array_column($scored['groups'], 'justification'),
    static fn(string $reason): bool => str_contains($reason, 'study roles') || str_contains($reason, 'shared subject')),
    'A matched group explains actual study signals');
$invitations = new StudyGroupInvitationService($db);
$group = array_column($scored['groups'][0]['members'], 'id');
$key = '11111111-1111-4111-8111-111111111111';
$id = $invitations->propose(1, 10, 4, $group, $key);
check($invitations->propose(1, 10, 4, $group, $key) === $id, 'Retry returns the same invitation');
check((int)$db->query('SELECT COUNT(*) FROM notifications')->fetchColumn() === count($group), 'Exactly one invitation notice per student');
check($invitations->listing(4, null, $id) === [], 'An outsider cannot read the invite');
rejects(fn() => $invitations->respond(4, $id, 'accepted'), 404);
rejects(fn() => $invitations->propose(2, 10, 4, $group, $key), 403);
rejects(fn() => $invitations->propose(1, 10, 4, [4,20], '22222222-2222-4222-8222-222222222222'), 409);
rejects(fn() => $invitations->propose(1, 10, 4, $group, '22222222-2222-4222-8222-222222222222'), 409);

$last = array_pop($group);
foreach ($group as $student) $invitations->respond($student, $id, 'accepted');
check((int)$db->query('SELECT COUNT(*) FROM dm_groups')->fetchColumn() === 0, 'Partial acceptance does not create a chat');
$db->exec("CREATE TRIGGER fail_notice BEFORE INSERT ON notifications BEGIN SELECT RAISE(ABORT, 'notification failure'); END");
try {
    $invitations->respond($last, $id, 'accepted');
    throw new LogicException('Final notification failure should undo the final decision.');
} catch (PDOException) {
    check((int)$db->query('SELECT COUNT(*) FROM dm_groups')->fetchColumn() === 0, 'No orphan chat after notification failure');
}
$db->exec('DROP TRIGGER fail_notice');
$invitations->respond($last, $id, 'accepted');
$invitations->respond($last, $id, 'accepted');
check((int)$db->query('SELECT COUNT(*) FROM dm_groups')->fetchColumn() === 1, 'Final acceptance creates exactly one chat');
check((int)$db->query('SELECT COUNT(*) FROM dm_group_members')->fetchColumn() === count($group) + 1, 'Only consenting students join the chat');
check(!array_key_exists('dm_group_id', $invitations->listing(1, 10)[0]), 'Facilitator status gives no private chat link');
check($invitations->listing($last, null)[0]['state'] === 'created', 'Student sees the ready chat');
$second = array_column($scored['groups'][1]['members'], 'id');
$other = $invitations->propose(1, 10, 4, $second, '33333333-3333-4333-8333-333333333333');
$invitations->respond($second[0], $other, 'declined');
rejects(fn() => $invitations->respond($second[1], $other, 'accepted'), 409);
check((int)$db->query('SELECT COUNT(*) FROM dm_groups')->fetchColumn() === 1, 'Decline closes the invitation without a chat');
$withdrawn = $invitations->propose(1, 10, 4, $second, '44444444-4444-4444-8444-444444444444');
$invitations->withdraw(1, 10, $withdrawn);
rejects(fn() => $invitations->respond($second[1], $withdrawn, 'accepted'), 409);
$stale = $invitations->propose(1, 10, 4, $second, '55555555-5555-4555-8555-555555555555');
$invitations->respond($second[0], $stale, 'accepted');
$db->prepare('DELETE FROM server_members WHERE server_id=10 AND user_id=?')->execute([$second[0]]);
$invitations->respond($second[1], $stale, 'accepted');
check($invitations->listing($second[1], null, $stale)[0]['state'] === 'withdrawn', 'Final acceptance rechecks current membership');
check((int)$db->query('SELECT COUNT(*) FROM dm_groups')->fetchColumn() === 1, 'A changed roster cannot open a chat');
check((int)$db->query("SELECT COUNT(*) FROM notifications WHERE title='Study group chat is ready' AND link_url LIKE '%group_id=%'")->fetchColumn()
    === count($group) + 1, 'Every consenting student receives the private chat link');
echo "Study group invitation, consent, notification and group chat checks passed.\n";

putenv('PEER_INTELLIGENCE_ENABLED=1');
$db->exec("ALTER TABLE user_settings ADD COLUMN profile_visibility TEXT;
CREATE TABLE peer_intelligence_preferences (user_id INTEGER PRIMARY KEY, enabled INTEGER, revision INTEGER);
CREATE TABLE peer_intelligence_profiles (user_id INTEGER PRIMARY KEY, revision INTEGER, features TEXT, refreshed_at TEXT);
INSERT INTO peer_intelligence_preferences VALUES (20,1,1),(23,1,1),(4,1,1);");
$adaptive = json_encode(['topics'=>['php'=>2], 'learn'=>['php'=>2], 'help'=>['php'=>2], 'confidence'=>.8]);
$store = $db->prepare('INSERT INTO peer_intelligence_profiles VALUES (?,1,?,?)');
foreach ([20,23,4] as $id) {
    $store->execute([$id,$adaptive,gmdate('Y-m-d H:i:s')]);
}
$groups = $service->recommend(1, 10)['groups'];
$reasons = implode(' ', array_column($groups, 'justification'));
check(str_contains($reasons, 'similar observed study topics'), 'Facilitator grouping did not use consented topic evidence.');
check(!str_contains(strtolower($reasons), 'php'), 'A facilitator justification exposed a private inferred topic.');
check(!in_array(4, array_column(array_merge(...array_column($groups, 'members')), 'id'), true),
    'Adaptive signals pulled a student from another space.');
$db->exec('UPDATE peer_intelligence_preferences SET enabled=0 WHERE user_id=23');
$reasons = implode(' ', array_column($service->recommend(1, 10)['groups'], 'justification'));
check(!str_contains($reasons, 'similar observed study topics'), 'Grouping used a revoked profile.');
echo "Facilitator adaptive group reasons and space boundaries passed.\n";
