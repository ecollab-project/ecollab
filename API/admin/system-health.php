<?php
declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/config.php';
require_once ROOT_PATH . '/security/middleware/AuthMiddleware.php';
require_once ROOT_PATH . '/security/middleware/RoleMiddleware.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');
AuthMiddleware::requireAuth(true);
RoleMiddleware::requireRole(['admin', 'super_admin'], true);
if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    http_response_code(405);
    header('Allow: GET');
    exit;
}
session_write_close();

$memory = [];
foreach (@file('/proc/meminfo') ?: [] as $line) {
    if (preg_match('/^(MemTotal|MemAvailable):\s+(\d+)/', $line, $match)) {
        $memory[$match[1]] = (int)$match[2];
    }
}
$total = $memory['MemTotal'] ?? 0;
$used = $total && isset($memory['MemAvailable']) ? max(0, $total - $memory['MemAvailable']) : null;
$load = function_exists('sys_getloadavg') ? sys_getloadavg() : false;
$cores = preg_match_all('/^processor\s*:/m', (string)@file_get_contents('/proc/cpuinfo')) ?: null;
$uptime = @file_get_contents('/proc/uptime');
$diskTotal = @disk_total_space(ROOT_PATH) ?: null;
$diskFree = @disk_free_space(ROOT_PATH);

// Send cumulative ticks so the browser can compute utilization across two samples.
$cpuSample = null;
$stat = @fopen('/proc/stat', 'r');
if ($stat !== false) {
    $line = fgets($stat) ?: '';
    fclose($stat);
    if (preg_match('/^cpu\s+((?:\d+\s+){7}\d+)\s/', $line, $match)) {
        $ticks = array_map('intval', preg_split('/\s+/', $match[1]));
        $cpuSample = ['total' => array_sum($ticks), 'idle' => $ticks[3] + $ticks[4]];
    }
}

echo json_encode(['success' => true, 'health' => [
    'cpu_percent' => null,
    'cpu_sample' => $cpuSample,
    'load_1m' => $load === false ? null : $load[0],
    'cpu_cores' => $cores,
    'memory' => [
        'total_kb' => $total ?: null,
        'used_kb' => $used,
        'percent' => $used === null ? null : round($used * 100 / $total, 1),
    ],
    'uptime_seconds' => $uptime === false ? null : (float)$uptime,
    'disk_percent' => $diskTotal && $diskFree !== false ? round(($diskTotal - $diskFree) / $diskTotal * 100, 1) : null,
    'disk_free_bytes' => $diskFree === false ? null : $diskFree,
    'php_version' => PHP_VERSION,
    'checked_at' => gmdate(DATE_ATOM),
    'cpu_note' => 'System load and CPU utilization measure different things.',
]], JSON_INVALID_UTF8_SUBSTITUTE);
