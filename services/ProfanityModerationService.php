<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/database/config/db.php';

/**
 * eCollab profanity moderation.
 * Upstream dictionaries are imported into resources/profanity/*.txt from the
 * CC0 LDNOOBW V2 project. Facilitator-approved terms are stored separately.
 */
final class ProfanityModerationService
{
    private const DICTIONARY_DIR = __DIR__ . '/../resources/profanity';
    private const LEET = [
        '0'=>'o','1'=>'i','3'=>'e','4'=>'a','@'=>'a',
        '5'=>'s','7'=>'t','8'=>'b',
    ];

    public static function normalize(string $value): string
    {
        $value = trim($value);
        if (class_exists('Normalizer')) {
            $value = Normalizer::normalize($value, Normalizer::FORM_KC) ?: $value;
        }
        $value = mb_strtolower($value, 'UTF-8');
        $value = preg_replace('/(?<=[\p{L}\p{N}])!(?=[\p{L}\p{N}])/u', 'i', $value) ?? $value;
        $value = preg_replace('/(?<=[\p{L}\p{N}])\|(?=[\p{L}\p{N}])/u', 'i', $value) ?? $value;
        $value = preg_replace('/(?<![\p{L}\p{N}])\$(?=[\p{L}\p{N}])/u', 's', $value) ?? $value;
        $value = strtr($value, [
            'а'=>'a','е'=>'e','о'=>'o','р'=>'p','с'=>'c','х'=>'x','у'=>'y',
            'і'=>'i','ј'=>'j','ѕ'=>'s','ԁ'=>'d','ո'=>'n','к'=>'k','м'=>'m',
        ]);
        // Remove punctuation inserted between letters: f.u.c.k -> fuck.
        $value = preg_replace('/(?<=\p{L})[^\p{L}\p{N}\s]+(?=\p{L})/u', '', $value) ?? $value;
        $value = strtr($value, self::LEET);
        // Collapse deliberate character repetition without changing ordinary doubles.
        $value = preg_replace('/(\p{L})\1{2,}/u', '$1$1', $value) ?? $value;
        $value = preg_replace('/[^\p{L}\p{N}]+/u', ' ', $value) ?? $value;
        return trim(preg_replace('/\s+/u', ' ', $value) ?? $value);
    }

    /** @return array<string,array{term:string,source:string,language:string}> */
    private static function loadUpstreamTerms(): array
    {
        $englishPath = self::DICTIONARY_DIR . '/en.txt';
        $filipinoPath = self::DICTIONARY_DIR . '/fil.txt';
        $englishMtime = is_file($englishPath) ? (int)filemtime($englishPath) : 0;
        $filipinoMtime = is_file($filipinoPath) ? (int)filemtime($filipinoPath) : 0;
        $cacheKey = 'ecollab.profanity.upstream.v1.' . $englishMtime . '.' . $filipinoMtime;
        if (function_exists('apcu_fetch')) {
            $success = false;
            $cached = apcu_fetch($cacheKey, $success);
            if ($success && is_array($cached)) return $cached;
        }

        $terms = [];
        foreach (['en' => $englishPath, 'fil' => $filipinoPath] as $language => $path) {
            if (!is_file($path) || !is_readable($path)) continue;
            foreach (file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
                $term = self::normalize($line);
                if ($term !== '') $terms[$term] = ['term'=>$term,'source'=>'upstream','language'=>$language];
            }
        }
        if (function_exists('apcu_store')) apcu_store($cacheKey, $terms, 600);
        return $terms;
    }

    /** @param array<int,string> $tokens @return array<int,string> */
    private static function joinSingleCharacterRuns(array $tokens): array
    {
        $joined = [];
        for ($i = 0, $count = count($tokens); $i < $count;) {
            if (mb_strlen($tokens[$i], 'UTF-8') !== 1) {
                $joined[] = $tokens[$i++];
                continue;
            }
            $run = [];
            while ($i < $count && mb_strlen($tokens[$i], 'UTF-8') === 1) {
                $run[] = $tokens[$i++];
            }
            $joined[] = count($run) > 1 ? implode('', $run) : $run[0];
        }
        return $joined;
    }

    /** @return array<int,array{term:string,matched:string,source:string,language:string}> */
    public function scan(PDO $db, string $text, int $serverId = 0): array
    {
        $normalized = self::normalize($text);
        if ($normalized === '') return [];
        $tokens = preg_split('/\s+/u', $normalized, -1, PREG_SPLIT_NO_EMPTY) ?: [];
        if (!$tokens) return [];

        $terms = self::loadUpstreamTerms();

        $stmt = $db->prepare(
            "SELECT normalized_term, term, language, source, status, scope_server_id
             FROM profanity_terms
             WHERE scope_server_id IN (0, :sid)
             ORDER BY scope_server_id ASC"
        );
        $stmt->execute([':sid' => $serverId]);
        foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
            $term = self::normalize((string)$row['normalized_term']);
            if ($term === '') continue;
            if (($row['status'] ?? 'approved') === 'disabled') {
                unset($terms[$term]);
                continue;
            }
            $terms[$term] = [
                'term'=>$term,'source'=>(string)$row['source'],'language'=>(string)$row['language']
            ];
        }

        $matches = [];
        $collapsedTerms = [];
        foreach ($terms as $entry) {
            $termTokens = preg_split('/\s+/u', $entry['term'], -1, PREG_SPLIT_NO_EMPTY) ?: [];
            if (!$termTokens) continue;
            $collapsedTerms[implode(' ', array_map([self::class, 'collapseRepeats'], $termTokens))] = $entry;
        }
        $candidateStreams = [$tokens, self::joinSingleCharacterRuns($tokens)];
        foreach ($candidateStreams as $candidateTokens) {
            $maxWidth = min(5, count($candidateTokens));
            for ($width = 1; $width <= $maxWidth; $width++) {
                for ($i = 0, $last = count($candidateTokens) - $width; $i <= $last; $i++) {
                    $slice = array_slice($candidateTokens, $i, $width);
                    $candidate = implode(' ', $slice);
                    $entry = $terms[$candidate] ?? null;
                    if ($entry === null) {
                        $collapsedSlice = array_map([self::class, 'collapseRepeats'], $slice);
                        if ($collapsedSlice !== $slice) {
                            $entry = $collapsedTerms[implode(' ', $collapsedSlice)] ?? null;
                        }
                    }
                    if ($entry !== null) {
                        $key = $entry['term'] . '|' . $entry['language'];
                        $matches[$key] = [
                            'term'=>$entry['term'],'matched'=>$candidate,
                            'source'=>$entry['source'],'language'=>$entry['language']
                        ];
                    }
                }
            }
        }
        return array_values($matches);
    }

    public static function containsTerm(string $text, string $term): bool
    {
        $textTokens = preg_split('/\s+/u', self::normalize($text), -1, PREG_SPLIT_NO_EMPTY) ?: [];
        $termTokens = preg_split('/\s+/u', self::normalize($term), -1, PREG_SPLIT_NO_EMPTY) ?: [];
        if (!$textTokens || !$termTokens) return false;
        $collapsedTerm = array_map([self::class, 'collapseRepeats'], $termTokens);
        foreach ([$textTokens, self::joinSingleCharacterRuns($textTokens)] as $candidateTokens) {
            if (count($termTokens) > count($candidateTokens)) continue;
            $width = count($termTokens);
            for ($i = 0, $last = count($candidateTokens) - $width; $i <= $last; $i++) {
                $slice = array_slice($candidateTokens, $i, $width);
                if ($slice === $termTokens) return true;
                $collapsedSlice = array_map([self::class, 'collapseRepeats'], $slice);
                if ($collapsedSlice !== $slice && $collapsedSlice === $collapsedTerm) return true;
            }
        }
        return false;
    }

    private static function collapseRepeats(string $value): string
    {
        return preg_replace('/(\p{L})\1+/u', '$1', $value) ?? $value;
    }

    public function assertClean(PDO $db, string $text, int $serverId = 0): void
    {
        if ($this->scan($db, $text, $serverId)) {
            throw new RuntimeException('Please revise your message before sending. It contains language blocked by the community guidelines.', 422);
        }
    }

    public static function disableTerm(PDO $db, string $term, string $language, int $serverId, int $reportId, int $facilitatorId): void
    {
        $normalized = self::normalize($term);
        if ($normalized === '' || mb_strlen($normalized, 'UTF-8') > 100) {
            throw new InvalidArgumentException('Enter a valid word or short phrase to exempt.');
        }
        if (!preg_match('/^[a-z]{2,12}$/', $language)) {
            throw new InvalidArgumentException('Invalid language code.');
        }
        $insert = $db->prepare(
            "INSERT INTO profanity_terms
                (term, normalized_term, language, scope_server_id, source, source_report_id, status, approved_by, approved_at)
             VALUES (:term, :normalized, :language, :sid, 'facilitator', :report, 'disabled', :uid, NOW())
             ON DUPLICATE KEY UPDATE
                term=VALUES(term), source='facilitator', source_report_id=VALUES(source_report_id),
                status='disabled', approved_by=VALUES(approved_by), approved_at=NOW()"
        );
        $insert->execute([
            ':term'=>$term, ':normalized'=>$normalized, ':language'=>$language,
            ':sid'=>$serverId, ':report'=>$reportId, ':uid'=>$facilitatorId
        ]);
    }

    public static function addFacilitatorTerm(PDO $db, string $term, string $language, int $serverId, int $reportId, int $facilitatorId): void
    {
        $normalized = self::normalize($term);
        $tokens = preg_split('/\s+/u', $normalized, -1, PREG_SPLIT_NO_EMPTY) ?: [];
        if ($normalized === '' || mb_strlen($normalized, 'UTF-8') > 100 || count($tokens) > 5) {
            throw new InvalidArgumentException('Enter a valid word or short phrase (maximum 100 characters and five words).');
        }
        if (!preg_match('/^[a-z]{2,12}$/', $language)) {
            throw new InvalidArgumentException('Invalid language code.');
        }

        $insert = $db->prepare(
            "INSERT INTO profanity_terms
                (term, normalized_term, language, scope_server_id, source, source_report_id, status, approved_by, approved_at)
             VALUES (:term, :normalized, :language, :sid, 'facilitator', :report, 'approved', :uid, NOW())
             ON DUPLICATE KEY UPDATE
                term=VALUES(term), source='facilitator', source_report_id=VALUES(source_report_id),
                status='approved', approved_by=VALUES(approved_by), approved_at=NOW()"
        );
        $insert->execute([
            ':term'=>$term, ':normalized'=>$normalized, ':language'=>$language,
            ':sid'=>$serverId, ':report'=>$reportId, ':uid'=>$facilitatorId
        ]);
    }
}
