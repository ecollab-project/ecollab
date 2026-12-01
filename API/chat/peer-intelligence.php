<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/config.php';
require_once ROOT_PATH . '/database/config/db.php';
require_once ROOT_PATH . '/security/middleware/AuthMiddleware.php';
require_once ROOT_PATH . '/services/PeerIntelligenceService.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
AuthMiddleware::startSession();
$user = AuthMiddleware::requireAuth(true);
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (!in_array($method, ['GET', 'POST'], true)) {
    header('Allow: GET, POST');
    http_response_code(405);
    echo '{"error":"Method not allowed."}';
    exit;
}
if ($method === 'POST') {
    AuthMiddleware::verifyCsrf();
}
if (session_status() === PHP_SESSION_ACTIVE) {
    session_write_close();
}

try {
    $service = new PeerIntelligenceService(Database::getInstance());
    $id = (int)$user['id'];
    if ($method === 'POST') {
        $raw = file_get_contents('php://input', false, null, 0, 4097);
        $body = strlen($raw) <= 4096 ? json_decode($raw, true) : null;
        if (!is_array($body) || !is_bool($body['enabled'] ?? null)
            || !is_int($body['revision'] ?? null) || $body['revision'] < 0) {
            throw new InvalidArgumentException('Choose whether to enable adaptive matching.');
        }
        $ignored = $body['ignored'] ?? null;
        if ($ignored !== null && (!is_array($ignored) || !array_is_list($ignored)
            || count($ignored) > count(PeerIntelligenceService::catalog())
            || count(array_filter($ignored, 'is_string')) !== count($ignored))) {
            throw new InvalidArgumentException('Invalid study topic list.');
        }
        $service->setPreference($id, $body['enabled'], $ignored, $body['revision']);
    }
    echo json_encode($service->preferences($id) + ['topics' => PeerIntelligenceService::catalog()], JSON_THROW_ON_ERROR);
} catch (DomainException | InvalidArgumentException $error) {
    http_response_code(422);
    echo json_encode(['error' => $error->getMessage()]);
} catch (Throwable $error) {
    $conflict = $error->getCode() === 409;
    http_response_code($conflict ? 409 : 503);
    echo json_encode(['error' => $conflict ? $error->getMessage() : 'Adaptive peer matching is temporarily unavailable.']);
}
