<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/config.php';
require_once ROOT_PATH . '/security/middleware/AuthMiddleware.php';
require_once ROOT_PATH . '/security/middleware/RoleMiddleware.php';
require_once ROOT_PATH . '/security/csrf/csrf.php';
require_once ROOT_PATH . '/services/JarredGroupRecommendationService.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');
$user = AuthMiddleware::requireAuth(true);
RoleMiddleware::requireRole('facilitator', true);
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Allow: POST');
    http_response_code(405);
    echo json_encode(['success' => false, 'error' => 'POST required.']);
    exit;
}

CSRF::verify();
session_write_close();

try {
    $body = json_decode(file_get_contents('php://input'), true, 16, JSON_THROW_ON_ERROR);
    $space = $body['server_id'] ?? null;
    $size = $body['group_size'] ?? null;
    if (!is_int($space) || $space < 1 || !is_int($size) || $size < 2 || $size > 8) {
        throw new InvalidArgumentException('Choose your space and a maximum group size from 2 to 8.');
    }
    $result = (new JarredGroupRecommendationService())->recommend((int)$user['id'], $space, $size);
    echo json_encode(['success' => true, 'data' => $result], JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
} catch (JsonException | InvalidArgumentException $error) {
    http_response_code(422);
    echo json_encode(['success' => false, 'error' => 'Choose your space and a maximum group size from 2 to 8.']);
} catch (Throwable $error) {
    $forbidden = $error->getCode() === 403;
    if (!$forbidden) {
        error_log('Facilitator study group recommendations failed: ' . get_class($error));
    }
    http_response_code($forbidden ? 403 : 503);
    echo json_encode(['success' => false, 'error' => $forbidden
        ? 'Choose a space you own.'
        : 'Study group recommendations are temporarily unavailable. Try again.']);
}
