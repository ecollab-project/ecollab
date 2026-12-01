<?php
declare(strict_types=1);
function peerReply(string $action, int $peer = 2):array {
    $output=shell_exec(escapeshellarg(PHP_BINARY).' '.escapeshellarg(__DIR__.'/peer-top-fixture.php').' '.escapeshellarg($action).' '.escapeshellarg((string)$peer));
    $reply=json_decode((string)$output,true,512,JSON_THROW_ON_ERROR);
    if (!($reply['ok']??$reply['success']??false)) throw new RuntimeException('Fixture endpoint failed: '.json_encode($reply));
    return $reply;
}
$matches=peerReply('get_matches')['matches'];
$top=peerReply('get_leaderboard')['leaderboard'];
if(count($matches)!==3||count($top)!==3)throw new RuntimeException('Candidates lost');
foreach($top as $index=>$row){
    $match=$matches[$index];
    if($row['peer_id']!==$match['id']||$row['score_total']!==$match['score_total'])throw new RuntimeException('Top differs from current match scores or ranking');
    if($row['already_connected']!==$match['already_connected']||$row['request_status']!==$match['request_status'])throw new RuntimeException('Connection state differs');
}
if(!$top[0]['already_connected']||$top[1]['request_status']!=='pending'||$top[2]['already_connected'])throw new RuntimeException('Connection fixtures not exercised');
if($matches[0]['engine']!=='rules-behavior-v1')throw new RuntimeException('Behavior-weighted score was not exercised');
foreach ($matches as $match) {
    $detail = peerReply('get_compatibility', $match['id']);
    if ($detail['already_connected'] !== $match['already_connected'] ||
        $detail['request_status'] !== $match['request_status']) {
        throw new RuntimeException('Compatibility detail shows a different relationship state');
    }
}
if ($top[2]['request_status'] !== 'received') throw new RuntimeException('Incoming request fixture not exercised');
echo "PASS: actual Matches/Top endpoint uses identical current scores, rankings and connection states\n";

putenv('PEER_INTELLIGENCE_ENABLED=1');
$adaptive = peerReply('get_matches')['matches'];
$adaptiveTop = peerReply('get_leaderboard')['leaderboard'];
$quick = peerReply('quick')['matches'];
if (count($adaptive) !== 3 || count($quick) !== 3) throw new RuntimeException('Adaptive endpoint lost candidates');
foreach ($adaptive as $index => $match) {
    $detail = peerReply('get_compatibility', $match['id']);
    if ($adaptiveTop[$index]['peer_id'] !== $match['id'] || $adaptiveTop[$index]['score_total'] !== $match['score_total']
        || (float)$detail['score']['total'] !== (float)$match['score_total'] || array_key_exists('_peer_intelligence', $match)) {
        throw new RuntimeException('Adaptive endpoints diverged or exposed private features');
    }
}
foreach ([$adaptive, $quick] as $results) {
    $indexed = array_column($results, null, 'id');
    if (!in_array('Similar observed study topics', $indexed[2]['tags'], true)
        || !str_ends_with($indexed[2]['engine'], '-adaptive-v1')
        || $indexed[4]['engine'] !== 'rules-behavior-v1') {
        throw new RuntimeException('Adaptive reasons or no-consent fallback missing');
    }
}
echo "PASS: adaptive Matches, Top, detail and Quick Matches retain fallback scores and private feature boundaries\n";
