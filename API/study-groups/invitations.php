<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/config.php';
require_once ROOT_PATH . '/security/middleware/AuthMiddleware.php';
require_once ROOT_PATH . '/security/middleware/RoleMiddleware.php';
require_once ROOT_PATH . '/security/csrf/csrf.php';
require_once ROOT_PATH . '/services/StudyGroupInvitationService.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
$user = AuthMiddleware::requireAuth(true);
RoleMiddleware::requireRole(['student', 'facilitator'], true);
$method = $_SERVER['REQUEST_METHOD'];
if ($method === 'POST') CSRF::verify();
session_write_close();

function studyGroupId(mixed $value): int
{
    $id = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($id === false || (!is_int($value) && !is_string($value))) throw new InvalidArgumentException('Choose a valid space or invitation.');
    return $id;
}

try {
    $facilitator = $user['role'] === 'facilitator';
    $uid = (int)$user['id'];
    $service = new StudyGroupInvitationService(Database::getInstance());
    if ($method === 'GET') {
        $space = $facilitator ? studyGroupId($_GET['server_id'] ?? null) : null;
        $focus = !$facilitator && isset($_GET['invite_id']) ? studyGroupId($_GET['invite_id']) : null;
        $result = ['invitations' => $service->listing($uid, $space, $focus)];
    } elseif ($method === 'POST') {
        $body = json_decode(file_get_contents('php://input'), true, 16, JSON_THROW_ON_ERROR);
        if (!is_array($body)) throw new InvalidArgumentException('Invalid invitation request.');
        $action = $body['action'] ?? null;
        $result = [];
        if ($facilitator && $action === 'propose' && is_array($body['member_ids'] ?? null)
            && is_int($body['group_size'] ?? null) && is_string($body['request_key'] ?? null)) {
            $result['id'] = $service->propose($uid, studyGroupId($body['server_id'] ?? null),
                $body['group_size'], $body['member_ids'], $body['request_key']);
        } elseif ($facilitator && $action === 'withdraw') {
            $service->withdraw($uid, studyGroupId($body['server_id'] ?? null), studyGroupId($body['invite_id'] ?? null));
        } elseif (!$facilitator && $action === 'respond' && is_string($body['response'] ?? null)) {
            $service->respond($uid, studyGroupId($body['invite_id'] ?? null), $body['response']);
        } else {
            throw new InvalidArgumentException('Invalid invitation action.');
        }
    } else {
        header('Allow: GET, POST');
        throw new RuntimeException('Method not allowed.', 405);
    }
    echo json_encode(['success' => true, 'data' => $result], JSON_INVALID_UTF8_SUBSTITUTE);
} catch (Throwable $error) {
    $code = $error instanceof InvalidArgumentException || $error instanceof JsonException ? 422 : $error->getCode();
    if (!in_array($code, [403, 404, 405, 409, 422], true)) {
        error_log('Study group invitations failed: ' . get_class($error));
        $code = 503;
    }
    http_response_code($code);
    echo json_encode(['success' => false, 'error' => $code === 503 ? 'Study group invitations are temporarily unavailable.'
        : ($error instanceof JsonException ? 'Invalid invitation request.' : $error->getMessage())]);
}
