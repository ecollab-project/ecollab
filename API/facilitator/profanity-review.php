<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/config.php';
require_once ROOT_PATH . '/database/config/db.php';
require_once ROOT_PATH . '/security/middleware/AuthMiddleware.php';
require_once ROOT_PATH . '/security/middleware/RoleMiddleware.php';
require_once ROOT_PATH . '/services/ProfanityModerationService.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');
AuthMiddleware::startSession();
$user = AuthMiddleware::requireAuth(true);
RoleMiddleware::requireRole(['facilitator','admin','super_admin','moderator'], true);
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    header('Allow: POST');
    echo json_encode(['success'=>false,'error'=>'Method not allowed']);
    exit;
}
AuthMiddleware::verifyCsrf();
if (session_status() === PHP_SESSION_ACTIVE) session_write_close();

try {
    $body = json_decode(file_get_contents('php://input'), true, 32, JSON_THROW_ON_ERROR);
    $reportId = (int)($body['report_id'] ?? 0);
    $decision = (string)($body['decision'] ?? '');
    $term = trim((string)($body['term'] ?? ''));
    $language = strtolower(trim((string)($body['language'] ?? 'en')));
    $note = trim((string)($body['note'] ?? ''));
    if ($reportId < 1 || !in_array($decision, ['confirmed','dismissed'], true) || mb_strlen($note) > 2000) {
        throw new InvalidArgumentException('Invalid report review details.');
    }

    $db = Database::getInstance();
    $q = $db->prepare(
        "SELECT cr.id, cr.server_id, cr.message_id, m.channel_id, m.content,
                c.server_id channel_server_id, c.created_by,
                sm.server_role
         FROM content_reports cr
         JOIN messages m ON m.id=cr.message_id
         JOIN channels c ON c.id=m.channel_id
         LEFT JOIN server_members sm ON sm.server_id=c.server_id AND sm.user_id=:uid
         WHERE cr.id=:rid LIMIT 1"
    );
    $q->execute([':uid'=>(int)$user['id'], ':rid'=>$reportId]);
    $row = $q->fetch(PDO::FETCH_ASSOC);
    if (!$row) throw new RuntimeException('Report not found.', 404);

    $global = in_array((string)$user['role'], ['admin','super_admin','moderator'], true);
    $spaceRole = in_array((string)($row['server_role'] ?? ''), ['owner','admin','moderator'], true);
    $channelCreator = (int)$row['created_by'] === (int)$user['id'];
    if (!$global && !$spaceRole && !$channelCreator) {
        throw new RuntimeException('You do not manage this space.', 403);
    }

    $db->beginTransaction();
    try {
        $lock = $db->prepare('SELECT id,status FROM content_reports WHERE id=:id FOR UPDATE');
        $lock->execute([':id'=>$reportId]);
        $locked = $lock->fetch(PDO::FETCH_ASSOC);
        if (!$locked || !in_array($locked['status'], ['pending','reviewing'], true)) {
            throw new RuntimeException('This report has already been reviewed.', 409);
        }

        if ($decision === 'confirmed') {
            if ($term === '') throw new InvalidArgumentException('Enter the missed profanity term to add to the dictionary.');
            if (!ProfanityModerationService::containsTerm((string)$row['content'], $term)) {
                throw new InvalidArgumentException('The term must appear in the reported message after normalization.');
            }
            ProfanityModerationService::addFacilitatorTerm(
                $db, $term, $language, (int)$row['channel_server_id'], $reportId, (int)$user['id']
            );
            // Preserve the evidence row but remove confirmed abusive content from normal chat views.
            $db->prepare('UPDATE messages SET is_deleted=1,deleted_at=NOW() WHERE id=:mid AND is_deleted=0')
                ->execute([':mid'=>(int)$row['message_id']]);
            $resolutionNote = 'Confirmed profanity; message removed and term added to this space dictionary.' . ($note !== '' ? ' ' . $note : '');
            $db->prepare("UPDATE content_reports SET status='resolved',resolved_by=:uid,resolved_at=NOW(),resolution_note=:note WHERE id=:id")
                ->execute([':uid'=>$user['id'], ':note'=>$resolutionNote, ':id'=>$reportId]);
            $db->prepare("UPDATE profanity_report_scans SET reviewed_by=:uid,reviewed_at=NOW(),decision='confirmed' WHERE report_id=:id")
                ->execute([':uid'=>$user['id'], ':id'=>$reportId]);
        } else {
            if ($term !== '') {
                if (!ProfanityModerationService::containsTerm((string)$row['content'], $term)) {
                    throw new InvalidArgumentException('The exemption term must appear in the reported message after normalization.');
                }
                ProfanityModerationService::disableTerm(
                    $db, $term, $language, (int)$row['channel_server_id'], $reportId, (int)$user['id']
                );
            }
            $dismissNote = $note ?: 'Facilitator determined the report did not establish profanity.';
            if ($term !== '') $dismissNote .= ' Exempted the term from this space dictionary.';
            $db->prepare("UPDATE content_reports SET status='dismissed',resolved_by=:uid,resolved_at=NOW(),resolution_note=:note WHERE id=:id")
                ->execute([':uid'=>$user['id'], ':note'=>$dismissNote, ':id'=>$reportId]);
            $db->prepare("UPDATE profanity_report_scans SET reviewed_by=:uid,reviewed_at=NOW(),decision='dismissed' WHERE report_id=:id")
                ->execute([':uid'=>$user['id'], ':id'=>$reportId]);
        }
        $db->commit();
    } catch (Throwable $e) {
        if ($db->inTransaction()) $db->rollBack();
        throw $e;
    }

    echo json_encode(['success'=>true,'report_id'=>$reportId,'decision'=>$decision]);
} catch (InvalidArgumentException|JsonException $e) {
    http_response_code(422);
    echo json_encode(['success'=>false,'error'=>$e->getMessage()]);
} catch (Throwable $e) {
    $status = in_array($e->getCode(), [403,404,409], true) ? $e->getCode() : 500;
    http_response_code($status);
    if ($status === 500) error_log('[facilitator/profanity-review] '.$e->getMessage());
    echo json_encode(['success'=>false,'error'=>$status === 500 ? 'Unable to review report.' : $e->getMessage()]);
}
