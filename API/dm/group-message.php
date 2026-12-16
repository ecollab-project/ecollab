<?php
declare(strict_types=1);
require_once dirname(__DIR__,2).'/services/DmMessageIdentity.php';
require_once dirname(__DIR__, 2) . '/config.php';
require_once dirname(__DIR__, 2) . '/database/config/db.php';
require_once dirname(__DIR__, 2) . '/services/RealtimeOutbox.php';
require_once dirname(__DIR__, 2) . '/security/middleware/AuthMiddleware.php';

require_once dirname(__DIR__, 2) . '/services/NotificationService.php';
require_once dirname(__DIR__, 2) . '/services/ChatReadService.php';
require_once dirname(__DIR__, 2) . '/services/ProfanityModerationService.php';

header('Content-Type: application/json');
AuthMiddleware::startSession();
$me = AuthMiddleware::requireAuth(true);
$uid = (int)$me['id'];
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

try {
    $db = Database::getInstance();

    function requireGroupMembership(PDO $db, int $groupId, int $uid): void
    {
        $mem = $db->prepare('SELECT 1 FROM dm_group_members WHERE group_id = :gid AND user_id = :uid');
        $mem->execute([':gid' => $groupId, ':uid' => $uid]);
        if (!$mem->fetchColumn()) {
            http_response_code(403);
            echo json_encode(['success' => false, 'error' => 'You are not a member of this group']);
            exit;
        }
    }

    if ($method === 'GET') {
        $groupId = (int)($_GET['group_id'] ?? 0);
        if (!$groupId) { http_response_code(400); echo json_encode(['error' => 'group_id required']); exit; }
        requireGroupMembership($db, $groupId, $uid);

        $g = $db->prepare('SELECT id, name FROM dm_groups WHERE id = :gid LIMIT 1');
        $g->execute([':gid' => $groupId]);
        $group = $g->fetch(PDO::FETCH_ASSOC);
        if (!$group) { http_response_code(404); echo json_encode(['error' => 'Group not found']); exit; }

        $memStmt = $db->prepare("
            SELECT u.id, u.username, u.full_name, u.avatar_url, u.avatar_color_gradient
            FROM dm_group_members gm JOIN users u ON u.id = gm.user_id
            WHERE gm.group_id = :gid
        ");
        $memStmt->execute([':gid' => $groupId]);
        $members = $memStmt->fetchAll(PDO::FETCH_ASSOC);

        $after = filter_input(INPUT_GET, 'after', FILTER_VALIDATE_INT);
        $after = $after !== false && $after !== null && $after >= 0 ? $after : null;
        $reads=new ChatReadService($db);$boundary=$after===null?$reads->snapshot('group',$groupId,$uid):[];
        $cursorSql = $after !== null ? ' AND dm.id > :after' : '';
        $orderSql = $after !== null ? 'ASC' : 'DESC';
        $msgs = $db->prepare(
            'SELECT dm.id, dm.sender_id, dm.body, dm.attachment_path, dm.attachment_name, dm.attachment_size, dm.attachment_mime, dm.created_at,
                    u.username AS sender_username, u.full_name AS sender_name,
                    u.avatar_url AS sender_avatar_url,
                    u.avatar_color_gradient AS sender_gradient
             FROM dm_messages dm
             JOIN users u ON u.id = dm.sender_id
             WHERE dm.group_id = :gid AND dm.is_deleted = 0
             ' . $cursorSql . '
         ORDER BY dm.id ' . $orderSql . '
             LIMIT 50'
        );
        $params = [':gid' => $groupId];
        if ($after !== null) $params[':after'] = $after;
        $msgs->execute($params);
        $messages = $msgs->fetchAll(PDO::FETCH_ASSOC);
        if ($after === null) $messages = array_reverse($messages);
        $messages=DmMessageIdentity::enrich($db,$messages,$uid);

        if(($_GET['read']??'1')!=='0')$reads->mark('group',$groupId,$uid,$messages,$after);
        echo json_encode([
            'first_unread_id'=>$boundary['first_unread_id']??null,
            'success' => true,
            'group' => $group,
            'members' => $members,
            'messages' => $messages,
        'has_more' => count($messages) >= 50,
        ]);
        exit;
    }

    if ($method === 'POST') {
        AuthMiddleware::verifyCsrf();
        $body = json_decode(file_get_contents('php://input'), true) ?? [];
        $groupId = (int)($body['group_id'] ?? 0);
        $text = trim((string)($body['body'] ?? ''));
        $attachmentPath = trim((string)($body['attachment_path'] ?? ''));
        $attachmentName = trim((string)($body['attachment_name'] ?? ''));
        $attachmentSize = max(0, (int)($body['attachment_size'] ?? 0));
        $attachmentMime = trim((string)($body['attachment_mime'] ?? ''));
        if (!$groupId || ($text === '' && $attachmentPath === '')) { http_response_code(400); echo json_encode(['error' => 'group_id and a message or attachment are required']); exit; }
        if (mb_strlen($text) > 4000) { http_response_code(400); echo json_encode(['error' => 'Message too long']); exit; }
        requireGroupMembership($db, $groupId, $uid);

        // Group DMs have no owning server, so use global dictionary terms.
        // Scan before idempotency/outbox writes so blocked text is never persisted or broadcast.
        if ($text !== '') {
            (new ProfanityModerationService())->assertClean($db, $text, 0);
        }

        $saved = DmMessageIdentity::record($db,$uid,$body['client_message_id']??null,'group',$groupId,[$text,$attachmentPath,$attachmentName,$attachmentSize,$attachmentMime],fn()=>RealtimeOutbox::record($db, 'group', $groupId, function () use ($db, $groupId, $uid, $text, $attachmentPath, $attachmentName, $attachmentSize, $attachmentMime) {
            $db->prepare('INSERT INTO dm_messages (group_id, sender_id, body, attachment_path, attachment_name, attachment_size, attachment_mime) VALUES (:gid, :uid, :body, :apath, :aname, :asize, :amime)')
                ->execute([':gid' => $groupId, ':uid' => $uid, ':body' => $text, ':apath' => $attachmentPath ?: null, ':aname' => $attachmentName ?: null, ':asize' => $attachmentSize ?: null, ':amime' => $attachmentMime ?: null]);
            return (int)$db->lastInsertId();
        }));
        $msgId = $saved['id'];
        if($saved['replayed']){echo json_encode(['success'=>true,'message_id'=>$msgId,'replayed'=>true]);exit;}

        $db->prepare('UPDATE dm_groups SET last_message = :msg, last_msg_at = NOW() WHERE id = :gid')
            ->execute([':msg' => mb_substr($text !== '' ? $text : ('📎 ' . ($attachmentName ?: 'Attachment')), 0, 200), ':gid' => $groupId]);

        $members = $db->prepare('SELECT user_id FROM dm_group_members WHERE group_id=? AND user_id<>?');
        $members->execute([$groupId,$uid]);
        foreach ($members->fetchAll(PDO::FETCH_COLUMN) as $recipient) {
            NotificationService::invitationsFromMessage($db,(int)$recipient,$uid,$text);
            NotificationService::create($db,(int)$recipient,$uid,'message',($me['full_name'] ?: $me['username']).' sent a group message',
                $text !== '' ? $text : 'Shared an attachment',
                '/modules/chat/chat.php?group_id='.$groupId.'&message_id='.$msgId,'👥');
        }

        echo json_encode(['success' => true, 'message_id' => $msgId, 'attachment_path' => $attachmentPath, 'attachment_name' => $attachmentName, 'attachment_size' => $attachmentSize, 'attachment_mime' => $attachmentMime]);
        exit;
    }

    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
} catch (Throwable $e) {
    error_log('[dm/group-message] ' . $e->getMessage());
    $status=in_array($e->getCode(),[400,403,409,422,503],true)?$e->getCode():500;http_response_code($status);
    echo json_encode(['success' => false, 'error' => $status===500?'Server error':$e->getMessage()]);
}


