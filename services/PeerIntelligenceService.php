<?php
declare(strict_types=1);

require_once __DIR__ . '/AdminOperationsSettings.php';

final class PeerIntelligenceService
{
    private ?bool $serving = null;
    private ?array $model = null;
    private bool $loadedModel = false;

    public function __construct(private readonly PDO $db)
    {
    }

    public static function enabled(): bool
    {
        $value = getenv('PEER_INTELLIGENCE_ENABLED');
        return filter_var($value === false ? env('PEER_INTELLIGENCE_ENABLED', false) : $value, FILTER_VALIDATE_BOOLEAN);
    }

    public function serving(): bool
    {
        try {
            return $this->serving ??= self::enabled()
                && !(new AdminOperationsSettings($this->db))->read()['values']['peer_rules_only'];
        } catch (PDOException) {
            return $this->serving = false;
        }
    }

    public static function catalog(): array
    {
        return json_decode(file_get_contents(__DIR__ . '/../ml/peer_matching/topics.json'), true, 512, JSON_THROW_ON_ERROR);
    }

    public const ELIGIBLE = "u.deleted_at IS NULL AND u.status IN ('active','offline','idle') AND u.role = 'student'
        AND COALESCE(u.is_system,0) = 0 AND COALESCE(us.ai_matching,1) = 1
        AND COALESCE(us.profile_visibility,'everyone') = 'everyone'";

    public function profiles(array $ids): array
    {
        $ids = array_values(array_unique(array_map('intval', $ids)));
        if (!$this->serving() || !$ids) {
            return [];
        }
        try {
            $slots = implode(',', array_fill(0, count($ids), '?'));
            $stmt = $this->db->prepare("SELECT f.user_id,f.features,f.revision FROM peer_intelligence_profiles f
                JOIN peer_intelligence_preferences p ON p.user_id=f.user_id AND p.enabled=1 AND p.revision=f.revision
                JOIN users u ON u.id=f.user_id LEFT JOIN user_settings us ON us.user_id=u.id
                WHERE " . self::ELIGIBLE . " AND f.refreshed_at>=? AND f.user_id IN ($slots)");
            $stmt->execute([gmdate('Y-m-d H:i:s', time() - 8 * 86400), ...$ids]);
            $result = [];
            foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
                $profile = json_decode($row['features'], true);
                if (is_array($profile)) {
                    $profile['_revision'] = (int)$row['revision'];
                    $result[$row['user_id']] = $profile;
                }
            }
            return $result;
        } catch (PDOException) {
            return [];
        }
    }

    public static function ready(?array $profile): bool
    {
        return !empty($profile['topics']) || !empty($profile['learn']) || !empty($profile['mastery']);
    }

    public function candidateOrder(int $viewer, ?array $profile): string
    {
        $topics = array_keys(($profile['learn'] ?? []) + ($profile['topics'] ?? []));
        if (!$topics) {
            return '';
        }
        try {
            $slots = implode(',', array_fill(0, count($topics), '?'));
            $stmt = $this->db->prepare("SELECT t.user_id FROM peer_intelligence_topics t
                JOIN peer_intelligence_profiles f ON f.user_id=t.user_id
                JOIN peer_intelligence_preferences p ON p.user_id=t.user_id AND p.enabled=1 AND p.revision=f.revision
                JOIN users u ON u.id=t.user_id LEFT JOIN user_settings us ON us.user_id=u.id
                WHERE " . self::ELIGIBLE . " AND f.refreshed_at>=? AND t.user_id<>? AND t.topic IN ($slots)
                GROUP BY t.user_id ORDER BY SUM(t.strength) DESC,t.user_id LIMIT 12");
            $stmt->execute([gmdate('Y-m-d H:i:s', time() - 8 * 86400), $viewer, ...$topics]);
            $ids = array_map('intval', $stmt->fetchAll(PDO::FETCH_COLUMN));
            return $ids ? 'CASE WHEN u.id IN (' . implode(',', $ids) . ') THEN 0 ELSE 1 END, ' : '';
        } catch (PDOException) {
            return '';
        }
    }

    public function adjust(array $score, ?array $viewer, ?array $peer, bool $withModel = true): array
    {
        if (!$viewer || !$peer) {
            return $score;
        }
        $topic = self::cosine($viewer['topics'] ?? [], $peer['topics'] ?? []);
        $learn = self::direction($viewer['learn'] ?? [], $peer);
        $help = self::direction($peer['learn'] ?? [], $viewer);
        $schedule = self::cosine($viewer['availability'] ?? [], $peer['availability'] ?? []);
        $confidence = max(0.0, min(1.0, (float)($viewer['confidence'] ?? 0), (float)($peer['confidence'] ?? 0)));
        if (max($topic, $learn, $help, $schedule) <= 0.0) {
            return $score;
        }

        $base = max(0.0, min(1.0, $score['total'] / 100));
        $features = [$base, $topic, max($learn, $help), $schedule, $confidence];
        $adaptive = min(1.0, .45 * $topic + .40 * max($learn, $help) + .15 * $schedule);
        $share = .20 * max(.35, $confidence);
        $model = $withModel ? $this->model() : null;
        if ($model) {
            $logit = $model['intercept'];
            foreach ($features as $i => $feature) {
                $logit += $feature * $model['coefficients'][$i];
            }
            $adaptive = .75 * $adaptive + .25 / (1 + exp(-max(-30, min(30, $logit))));
        }
        $score['total'] = round(100 * ((1 - $share) * $base + $share * $adaptive), 2);
        foreach ($score['weights'] as &$weight) {
            $weight *= 1 - $share;
        }
        unset($weight);
        $score['weights']['adaptive'] = round($share * 100, 2);
        $score['engine'] .= '-adaptive-v1';
        $score['tags'] = array_values(array_unique(array_merge($score['tags'], array_filter([
            $topic >= .45 ? 'Similar observed study topics' : null,
            max($learn, $help) >= .30 ? 'Complementary learning goals and knowledge' : null,
            $schedule >= .40 ? 'Overlapping observed study hours' : null,
        ]))));
        $score['_peer_intelligence'] = [
            'features' => $features,
            'viewer_revision' => $viewer['_revision'] ?? null,
            'peer_revision' => $peer['_revision'] ?? null,
        ];
        return $score;
    }

    private static function cosine(array $left, array $right): float
    {
        $dot = 0.0;
        foreach ($left as $key => $value) {
            $dot += $value * ($right[$key] ?? 0);
        }
        $norm = sqrt(array_sum(array_map(static fn($v) => $v * $v, $left))
            * array_sum(array_map(static fn($v) => $v * $v, $right)));
        return $norm > 0 ? min(1.0, $dot / $norm) : 0.0;
    }

    private static function direction(array $needs, array $peer): float
    {
        $total = array_sum($needs);
        $strength = 0.0;
        foreach ($needs as $topic => $weight) {
            $strength += $weight * max(min(1.0, ($peer['help'][$topic] ?? 0) / 2), $peer['mastery'][$topic] ?? 0);
        }
        return $total > 0 ? min(1.0, $strength / $total) : 0.0;
    }

    private function model(): ?array
    {
        if (!$this->loadedModel) {
            $this->loadedModel = true;
            try {
                $stmt = $this->db->prepare('SELECT model FROM peer_intelligence_state WHERE id=1 AND trained_at>=?');
                $stmt->execute([gmdate('Y-m-d H:i:s', time() - 14 * 86400)]);
                $model = json_decode((string)$stmt->fetchColumn(), true);
                if (is_array($model) && is_numeric($model['intercept'] ?? null)
                    && is_array($model['coefficients'] ?? null) && count($model['coefficients']) === 5
                    && count(array_filter($model['coefficients'], 'is_numeric')) === 5) {
                    $this->model = $model;
                }
            } catch (PDOException) {
                return null;
            }
        }
        return $this->model;
    }

    public function preferences(int $id): array
    {
        $stmt = $this->db->prepare('SELECT enabled,revision,ignored_topics FROM peer_intelligence_preferences WHERE user_id=?');
        $stmt->execute([$id]);
        $pref = $stmt->fetch(PDO::FETCH_ASSOC) ?: [];
        $profile = $this->profiles([$id])[$id] ?? [];
        $inferred = array_keys(($profile['topics'] ?? []) + ($profile['learn'] ?? []) + ($profile['mastery'] ?? []));
        return ['available' => $this->serving() && $this->isEligible($id),
            'enabled' => (bool)($pref['enabled'] ?? false),
            'revision' => (int)($pref['revision'] ?? 0),
            'ignored' => json_decode($pref['ignored_topics'] ?? '[]', true), 'inferred' => $inferred];
    }

    private function isEligible(int $id): bool
    {
        $stmt = $this->db->prepare('SELECT 1 FROM users u LEFT JOIN user_settings us ON us.user_id=u.id WHERE u.id=? AND ' . self::ELIGIBLE);
        $stmt->execute([$id]);
        return (bool)$stmt->fetchColumn();
    }

    public function lockState(): int
    {
        $suffix = $this->db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? '' : ' FOR UPDATE';
        return (int)$this->db->query('SELECT revision FROM peer_intelligence_state WHERE id=1' . $suffix)->fetchColumn();
    }

    public function setPreference(int $id, bool $enabled, ?array $ignored = null, ?int $expectedRevision = null): void
    {
        if ($ignored !== null && array_diff($ignored, array_keys(self::catalog()))) {
            throw new InvalidArgumentException('Unknown study topic.');
        }
        $this->db->beginTransaction();
        try {
            $this->lockState();
            $stmt = $this->db->prepare('SELECT enabled,consented_at,revision,ignored_topics FROM peer_intelligence_preferences WHERE user_id=?');
            $stmt->execute([$id]);
            $pref = $stmt->fetch(PDO::FETCH_ASSOC);
            if ($expectedRevision !== null && $expectedRevision !== (int)($pref['revision'] ?? 0)) {
                throw new RuntimeException('Matching settings changed. Review the current setting and try again.', 409);
            }
            $wasEnabled = (bool)($pref['enabled'] ?? false);
            if ($enabled && (!$this->isEligible($id) || !$this->serving())) {
                throw new DomainException('Enable AI Suggested Matches and set profile visibility to Everyone first.');
            }
            $oldIgnored = json_decode($pref['ignored_topics'] ?? '[]', true);
            $ignored = array_values(array_unique($ignored ?? $oldIgnored));
            sort($ignored);
            if ($enabled !== $wasEnabled || ($pref && $ignored !== $oldIgnored)) {
                $consentedAt = $enabled ? ($wasEnabled ? $pref['consented_at'] : gmdate('Y-m-d H:i:s')) : null;
                $args = [(int)$enabled, $consentedAt, (int)($pref['revision'] ?? 0) + 1, json_encode($ignored, JSON_THROW_ON_ERROR), $id];
                $sql = $pref ? 'UPDATE peer_intelligence_preferences SET enabled=?,consented_at=?,revision=?,ignored_topics=? WHERE user_id=?'
                    : 'INSERT INTO peer_intelligence_preferences (enabled,consented_at,revision,ignored_topics,user_id) VALUES (?,?,?,?,?)';
                $this->db->prepare($sql)->execute($args);
                $this->db->prepare('DELETE FROM peer_intelligence_topics WHERE user_id=?')->execute([$id]);
                $this->db->prepare('DELETE FROM peer_intelligence_profiles WHERE user_id=?')->execute([$id]);
                $this->db->prepare('DELETE FROM peer_intelligence_exposures WHERE viewer_id=? OR peer_id=?')->execute([$id, $id]);
                if ($wasEnabled) {
                    $this->db->exec('UPDATE peer_intelligence_state SET revision=revision+1,model=NULL,trained_at=NULL WHERE id=1');
                }
            }
            $this->db->commit();
        } catch (Throwable $e) {
            $this->db->rollBack();
            throw $e;
        }
    }

    public function record(int $viewer, array $matches): array
    {
        $exposures = [];
        foreach ($matches as &$match) {
            if (isset($match['_peer_intelligence'])) {
                $exposures[$match['id']] = $match['_peer_intelligence'];
            }
            unset($match['_peer_intelligence']);
        }
        unset($match);
        if (!$exposures) {
            return $matches;
        }
        try {
            $this->db->beginTransaction();
            $this->lockState();
            $current = $this->profiles([$viewer, ...array_keys($exposures)]);
            $insert = $this->db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite' ? 'INSERT OR IGNORE' : 'INSERT IGNORE';
            $stmt = $this->db->prepare("$insert INTO peer_intelligence_exposures (viewer_id,peer_id,shown_day,shown_at,features) VALUES (?,?,?,?,?)");
            $now = gmdate('Y-m-d H:i:s');
            foreach ($exposures as $peer => $exposure) {
                if (isset($current[$viewer], $current[$peer])
                    && $current[$viewer]['_revision'] === $exposure['viewer_revision']
                    && $current[$peer]['_revision'] === $exposure['peer_revision']) {
                    $stmt->execute([$viewer, $peer, substr($now, 0, 10), $now,
                        json_encode($exposure['features'], JSON_THROW_ON_ERROR)]);
                }
            }
            $this->db->commit();
        } catch (PDOException) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
        }
        return $matches;
    }
}
