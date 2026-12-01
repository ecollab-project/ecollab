<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require_once dirname(__DIR__) . '/config.php';
require_once ROOT_PATH . '/database/config/db.php';
require_once ROOT_PATH . '/services/PeerIntelligenceBatch.php';

if (!PeerIntelligenceService::enabled()) {
    exit;
}
$lock = fopen(sys_get_temp_dir() . '/ecollab-peer-intelligence-' . hash('sha256', ROOT_PATH) . '.lock', 'c');
if ($lock === false || !flock($lock, LOCK_EX | LOCK_NB)) {
    exit($lock === false ? 1 : 0);
}
$process = null;
$pipes = [];
$exit = 0;
try {
    $db = Database::getInstance();
    $service = new PeerIntelligenceService($db);
    if (!$service->serving()) {
        return;
    }
    $python = (string)env('PEER_INTELLIGENCE_PYTHON', '/usr/bin/python3');
    $process = proc_open([$python, ROOT_PATH . '/ml/peer_matching/intelligence.py'], [
        0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'a'],
    ], $pipes);
    if (!is_resource($process)) {
        throw new RuntimeException('Peer worker did not start.');
    }
    $worker = static function (array $input) use ($pipes): mixed {
        $line = json_encode($input, JSON_THROW_ON_ERROR) . "\n";
        for ($offset = 0, $length = strlen($line); $offset < $length; $offset += $written) {
            $written = fwrite($pipes[0], substr($line, $offset));
            if (!$written) {
                throw new RuntimeException('Peer worker pipe closed.');
            }
        }
        $output = fgets($pipes[1], 65536);
        $result = $output === false ? null : json_decode($output, true);
        if (!is_array($result) || !array_key_exists('result', $result)) {
            throw new RuntimeException('Peer worker returned an invalid response.');
        }
        return $result['result'];
    };
    $batch = new PeerIntelligenceBatch($db, $service);
    $result = $batch->refresh($worker, (int)env('PEER_INTELLIGENCE_BATCH_SIZE', 100));
    fwrite(STDOUT, json_encode($result, JSON_THROW_ON_ERROR) . PHP_EOL);
} catch (Throwable) {
    fwrite(STDERR, "Peer intelligence refresh failed. Check migration 073, local model files and the Python runtime.\n");
    $exit = 1;
} finally {
    foreach ($pipes as $pipe) {
        fclose($pipe);
    }
    if (is_resource($process)) {
        proc_close($process);
    }
    fclose($lock);
}
exit($exit);
