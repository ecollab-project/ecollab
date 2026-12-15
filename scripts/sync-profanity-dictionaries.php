<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
if (!extension_loaded('curl')) {
    fwrite(STDERR, "The PHP cURL extension is required.\n");
    exit(1);
}

$root = dirname(__DIR__);
$targetDir = $root . '/resources/profanity';
if (!is_dir($targetDir) && !mkdir($targetDir, 0755, true) && !is_dir($targetDir)) {
    throw new RuntimeException('Unable to create profanity dictionary directory.');
}
$base = 'https://raw.githubusercontent.com/LDNOOBWV2/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words_V2/main/';
$files = [
    'en.txt' => 'data/en.txt',
    'fil.txt' => 'data/fil.txt',
    'UPSTREAM-LICENSE' => 'LICENSE',
];
foreach ($files as $name => $relativeUrl) {
    $curl = curl_init($base . $relativeUrl);
    curl_setopt_array($curl, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_USERAGENT => 'eCollab-profanity-dictionary-sync/1.0',
    ]);
    $body = curl_exec($curl);
    $status = (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    $error = curl_error($curl);
    curl_close($curl);
    if (!is_string($body) || $status !== 200 || strlen($body) < 20 || strlen($body) > 5_000_000) {
        throw new RuntimeException("Download failed for {$relativeUrl} (HTTP {$status}): {$error}");
    }
    if ($name !== 'UPSTREAM-LICENSE' && preg_match('/[^\x09\x0A\x0D\x20-\x7E\xC2-\xF4]/', $body)) {
        throw new RuntimeException("Unexpected binary content in {$relativeUrl}");
    }
    $tmp = $targetDir . '/' . $name . '.tmp';
    if (file_put_contents($tmp, $body, LOCK_EX) === false || !rename($tmp, $targetDir . '/' . $name)) {
        @unlink($tmp);
        throw new RuntimeException("Unable to install {$name}");
    }
    fwrite(STDOUT, "Updated {$name} (" . strlen($body) . " bytes)\n");
}
fwrite(STDOUT, "Review false positives before enabling enforcement on production.\n");
