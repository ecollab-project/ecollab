<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/services/ProfanityModerationService.php';

$cases = [
    'fuck' => 'fuck',
    'f.u.c.k' => 'fuck',
    'sh1t' => 'shit',
    'shiiiit' => 'shiit',
    'FUCK!!!' => 'fuck',
    'hello, world!' => 'hello world',
];
foreach ($cases as $input => $expected) {
    $actual = ProfanityModerationService::normalize($input);
    if ($actual !== $expected) {
        fwrite(STDERR, "FAIL: {$input} normalized to {$actual}; expected {$expected}\n");
        exit(1);
    }
}
fwrite(STDOUT, "PASS: " . count($cases) . " normalization cases\n");
