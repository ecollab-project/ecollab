<?php
declare(strict_types=1);

/**
 * Static entrypoint contract checks.
 *
 * These checks guard critical ordering and response contracts, but do not
 * replace authenticated HTTP or live Ratchet end-to-end tests.
 */
$root = dirname(__DIR__);
$read = static function (string $path) use ($root): string {
    $full = $root . '/' . $path;
    $content = file_get_contents($full);
    if ($content === false) {
        throw new RuntimeException('Unable to read ' . $path);
    }
    return $content;
};
$assert = static function (bool $condition, string $message): void {
    if (!$condition) {
        throw new RuntimeException($message);
    }
};
$before = static function (string $source, string $first, string $second, string $message) use ($assert): void {
    $a = strpos($source, $first);
    $b = strpos($source, $second);
    $assert($a !== false && $b !== false && $a < $b, $message);
};

$service = $read('services/MessageService.php');
$sendMethod = substr($service, strpos($service, 'function sendMessage'));
$before($sendMethod, '$moderation->assertClean', 'RealtimeOutbox::record', 'Channel messages must be moderated before persistence/outbox.');
$assert(str_contains($sendMethod, 'foreach ($pollOptions as $option)'), 'Poll options must also be moderated.');

$editMethod = substr($service, strpos($service, 'function editMessage'));
$before($editMethod, 'assertClean', '$upd->execute', 'Edited channel messages must be moderated before update.');

$dm = $read('API/dm/send-message.php');
$before($dm, 'assertClean', 'DmMessageIdentity::record', 'One-to-one DMs must be moderated before idempotency/persistence.');
$assert(str_contains($dm, 'in_array($e->getCode(),[400,403,409,422,503],true)'), 'One-to-one DM endpoint must return HTTP 422 for blocked text.');

$group = $read('API/dm/group-message.php');
$before($group, 'assertClean', 'DmMessageIdentity::record', 'Group DMs must be moderated before idempotency/persistence.');
$assert(str_contains($group, 'in_array($e->getCode(),[400,403,409,422,503],true)'), 'Group DM endpoint must return HTTP 422 for blocked text.');

$report = $read('API/chat/report-message.php');
$before($report, 'INSERT INTO content_reports', 'INSERT INTO profanity_report_scans', 'Reported channel messages must be scanned after report creation.');
$assert(str_contains($report, "hash('sha256', $reportedContent)"), 'Report scan must retain a content hash, not a duplicate body.');

$review = $read('API/facilitator/profanity-review.php');
$assert(str_contains($review, 'AuthMiddleware::verifyCsrf()'), 'Facilitator review must verify CSRF.');
$assert(str_contains($review, 'RoleMiddleware::requireRole'), 'Facilitator review must require a privileged role.');
$before($review, 'if (!$global && !$spaceRole && !$channelCreator)', 'ProfanityModerationService::addFacilitatorTerm', 'Server/channel authorization must precede adding facilitator terms.');
$assert(str_contains($review, 'beginTransaction()') && str_contains($review, 'rollBack()'), 'Facilitator review must be transactional.');

$ws = $read('websocket/ChatServer.php');
$wsHandler = substr($ws, strpos($ws, 'private function handleMessage'));
$before($wsHandler, 'assertClean', '$this->broadcastToChannel', 'WebSocket channel messages must be checked before broadcast.');
$assert(str_contains($wsHandler, "'type'=>'moderation_blocked'"), 'WebSocket blocked messages must return a moderation-specific event.');
$dispatchStart = strpos($ws, 'public function onMessage');
$dispatchEnd = strpos($ws, 'private function handleCodeMessage', $dispatchStart);
$dispatch = substr($ws, $dispatchStart, $dispatchEnd - $dispatchStart);
$assert(str_contains($dispatch, 'authorizeChannelMessage'), 'WebSocket dispatch must authorize channel access before message handling.');

fwrite(STDOUT, "PASS: moderation entrypoint ordering, status handling, report/review controls, and WebSocket authorization contracts.\\n");
