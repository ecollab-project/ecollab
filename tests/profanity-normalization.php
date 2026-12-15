<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/services/ProfanityModerationService.php';

$cases = [
    'fuck' => 'fuck',
    'f.u.c.k' => 'fuck',
    'sh1t' => 'shit',
    '$h!t' => 'shit',
    '$#!+' => '',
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

$containsCases = [
    ['f.u.c.k', 'fuck', true],
    ['f u c k', 'fuck', true],
    ['fuuuck', 'fuck', true],
    ['class', 'ass', false],
    ['as', 'ass', false],
    ['you are a bad word', 'bad word', true],
];
foreach ($containsCases as [$text, $term, $expected]) {
    $actual = ProfanityModerationService::containsTerm($text, $term);
    if ($actual !== $expected) {
        fwrite(STDERR, "FAIL: containsTerm(" . json_encode($text) . ", " . json_encode($term) . ") returned " . ($actual ? 'true' : 'false') . "\\n");
        exit(1);
    }
}
fwrite(STDOUT, "PASS: " . (count($cases) + count($containsCases)) . " profanity normalization cases\\n");
