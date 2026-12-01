<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/database/config/db.php';
require_once __DIR__ . '/PeerMatchingService.php';
require_once __DIR__ . '/PeerIntelligenceService.php';

/** Draft study groups for students in an owned space, using matching signals when available. */
final class JarredGroupRecommendationService
{
    private const PROFILE_SCORING_LIMIT = 150;

    public function __construct(private ?PDO $db = null)
    {
        $this->db ??= Database::getInstance();
    }

    public function recommend(int $facilitatorId, int $serverId, int $groupSize = 4): array
    {
        $groupSize = max(2, min(8, $groupSize));
        $roster = $this->roster($facilitatorId, $serverId);
        $students = $roster['students'];
        $profileIds = $roster['profile_ids'];

        $count = count($students);
        $engine = new PeerMatchingService();
        $profiles = [];
        $adaptiveProfiles = [];
        $intelligence = new PeerIntelligenceService($this->db);
        if ($count >= 2 && $count <= self::PROFILE_SCORING_LIMIT && count($profileIds) >= 2) {
            $adaptiveProfiles = array_filter($intelligence->profiles($profileIds), [PeerIntelligenceService::class, 'ready']);
            $profiles = array_filter($engine->loadProfiles($this->db, $profileIds, false),
                static fn(array $profile, int $id): bool => $profile['subjects'] || $profile['interests']
                    || $profile['hobbies'] || $profile['prefs'] || isset($adaptiveProfiles[$id]), ARRAY_FILTER_USE_BOTH);
        }

        $scorePair = static function (int $a, int $b) use ($engine, $intelligence, $profiles, $adaptiveProfiles): array {
            $base = $engine->scoreProfiles($profiles[$a], $profiles[$b]);
            return $intelligence->adjust($base, $adaptiveProfiles[$a] ?? null, $adaptiveProfiles[$b] ?? null, false);
        };
        $groups = [];
        $unassigned = [];
        if ($count > 0) {
            $groupCount = (int)ceil($count / $groupSize);
            $base = intdiv($count, $groupCount);
            $sizes = array_fill(0, $groupCount, $base);
            for ($i = 0; $i < $count % $groupCount; $i++) $sizes[$i]++;

            $buckets = array_fill(0, $groupCount, []);
            foreach ($students as $position => $student) {
                if (count($profiles) < 2) {
                    $buckets[$position % $groupCount][] = $student;
                    continue;
                }
                $bestIndex = null;
                $bestScore = -1.0;
                foreach ($buckets as $index => $members) {
                    if (count($members) >= $sizes[$index]) continue;
                    $scores = [];
                    if (isset($profiles[$student['id']])) {
                        foreach ($members as $member) {
                            if (!isset($profiles[$member['id']])) continue;
                            $scores[] = $scorePair($student['id'], $member['id'])['total'];
                        }
                    }
                    $score = $scores ? array_sum($scores) / count($scores) : 0.0;
                    if ($bestIndex === null || $score > $bestScore
                        || ($score === $bestScore && count($members) < count($buckets[$bestIndex]))) {
                        $bestIndex = $index;
                        $bestScore = $score;
                    }
                }
                $buckets[$bestIndex][] = $student;
            }

            foreach ($buckets as $members) {
                if (count($members) === 1) {
                    $unassigned[] = $members[0];
                } else {
                    $groups[] = [
                        'group' => count($groups) + 1,
                        'members' => $members,
                        'justification' => $this->justify($members, $profiles, $scorePair, $groupSize, $count),
                    ];
                }
            }
        }

        return [
            'space_id' => $serverId,
            'space_name' => $roster['space_name'],
            'student_count' => $count,
            'basis' => count($profiles) >= 2 ? 'profile_compatibility' : 'balanced_roster',
            'groups' => $groups,
            'unassigned' => $unassigned,
        ];
    }

    public function roster(int $facilitatorId, int $serverId): array
    {
        $statement = $this->db->prepare("SELECT s.name AS space_name, u.id AS student_id,
                COALESCE(NULLIF(u.full_name, ''), u.username) AS name, u.username,
                COALESCE(us.ai_matching, 1) AS allow_matching
            FROM servers s
            JOIN users owner ON owner.id = s.owner_id AND owner.role = 'facilitator'
                AND owner.deleted_at IS NULL AND owner.status NOT IN ('banned', 'suspended', 'deactivated')
            LEFT JOIN server_members sm ON sm.server_id = s.id AND sm.user_id <> s.owner_id
            LEFT JOIN users u ON u.id = sm.user_id AND u.role = 'student' AND u.deleted_at IS NULL
                AND COALESCE(u.is_system, 0) = 0 AND u.status NOT IN ('banned', 'suspended', 'deactivated')
                AND NOT EXISTS (SELECT 1 FROM moderation_actions ma WHERE ma.server_id = s.id
                    AND ma.target_user_id = u.id AND ma.action_type IN ('ban', 'suspend') AND ma.is_active = 1
                    AND (ma.expires_at IS NULL OR ma.expires_at > CURRENT_TIMESTAMP))
            LEFT JOIN user_settings us ON us.user_id = u.id
            WHERE s.id = ? AND s.owner_id = ? AND s.status <> 'archived'
            ORDER BY u.id");
        $statement->execute([$serverId, $facilitatorId]);
        $roster = $statement->fetchAll(PDO::FETCH_ASSOC);
        if (!$roster) {
            throw new RuntimeException('Choose a space you own.', 403);
        }

        $students = [];
        $profileIds = [];
        foreach ($roster as $row) {
            if ($row['student_id'] === null) continue;
            $id = (int)$row['student_id'];
            $students[] = ['id' => $id, 'name' => $row['name'], 'username' => $row['username']];
            if ((int)$row['allow_matching'] === 1) $profileIds[] = $id;
        }

        return ['space_name' => $roster[0]['space_name'], 'students' => $students, 'profile_ids' => $profileIds];
    }

    private function justify(array $members, array $profiles, callable $scorePair, int $size, int $total): string
    {
        $signals = [];
        foreach ($members as $i => $member) {
            if (!isset($profiles[$member['id']])) continue;
            foreach (array_slice($members, $i + 1) as $peer) {
                if (!isset($profiles[$peer['id']])) continue;
                foreach ($scorePair($member['id'], $peer['id'])['tags'] as $tag) {
                    $signals[$tag] = ($signals[$tag] ?? 0) + 1;
                }
            }
        }
        if ($signals) {
            arsort($signals);
            $reasons = [];
            foreach (array_slice($signals, 0, 3, true) as $tag => $pairs) {
                $reasons[] = lcfirst($tag) . ' (' . $pairs . ($pairs === 1 ? ' pair)' : ' pairs)');
            }
            $common = null;
            foreach ($members as $member) {
                $subjects = array_column($profiles[$member['id']]['subjects'] ?? [], 'name', 'subject_id');
                $common = $common === null ? $subjects : array_intersect_key($common, $subjects);
            }
            $topics = $common ? ' Everyone listed ' . implode(', ', array_map(
                static fn(string $name): string => mb_substr($name, 0, 55), array_slice(array_values($common), 0, 2))) . '.' : '';
            return 'Matching signals in this group: ' . implode(', ', $reasons) . '.' . $topics;
        }
        return count($members) . ' of ' . $total . ' eligible students were placed together to keep group sizes balanced within the maximum of '
            . $size . '. No shared profile signals were used for this group.';
    }
}
