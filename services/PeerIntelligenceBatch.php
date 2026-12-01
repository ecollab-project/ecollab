<?php
declare(strict_types=1);

require_once __DIR__ . '/PeerIntelligenceService.php';

final class PeerIntelligenceBatch
{
    public function __construct(private readonly PDO $db, private readonly PeerIntelligenceService $service)
    {
    }

    private function rows(string $sql, array $values = []): array
    {
        $stmt = $this->db->prepare($sql);
        $stmt->execute($values);
        return $stmt->fetchAll(PDO::FETCH_ASSOC);
    }

    public function refresh(callable $worker, int $limit): array
    {
        $now = gmdate('Y-m-d H:i:s');
        $cutoff = gmdate('Y-m-d H:i:s', time() - 90 * 86400);
        $due = gmdate('Y-m-d H:i:s', time() - 5 * 86400);
        $limit = max(1, min(1000, $limit));
        $eligible = PeerIntelligenceService::ELIGIBLE;
        $accounts = $this->rows("SELECT p.user_id,p.consented_at,p.revision,p.ignored_topics
            FROM peer_intelligence_preferences p JOIN users u ON u.id=p.user_id
            LEFT JOIN user_settings us ON us.user_id=u.id
            LEFT JOIN peer_intelligence_profiles f ON f.user_id=p.user_id
            WHERE p.enabled=1 AND p.consented_at IS NOT NULL AND $eligible
            AND (f.refreshed_at IS NULL OR f.refreshed_at<?)
            ORDER BY f.refreshed_at,p.user_id LIMIT $limit", [$due]);
        $refreshed = 0;
        foreach ($accounts as $account) {
            $id = (int)$account['user_id'];
            $oldest = max($cutoff, $account['consented_at']);
            $features = $worker([
                'action' => 'profile', 'now' => $now,
                'ignored' => json_decode($account['ignored_topics'], true, 512, JSON_THROW_ON_ERROR),
                'messages' => $this->messages($id, $oldest, $now),
                'assessments' => $this->assessments($id, $oldest, $now),
            ]);
            if (!is_array($features) || !isset($features['topics'], $features['confidence'])) {
                throw new RuntimeException('Invalid peer profile result.');
            }
            $refreshed += (int)$this->publish($id, (int)$account['revision'], $features, $now);
        }

        $this->db->prepare('DELETE FROM peer_intelligence_exposures WHERE shown_day<?')->execute([substr($cutoff, 0, 10)]);
        $revision = $this->service->lockState();
        $model = $worker(['action' => 'train', 'rows' => $this->trainingRows($cutoff)]);
        $saved = $this->db->prepare('UPDATE peer_intelligence_state SET model=?,trained_at=? WHERE id=1 AND revision=?');
        $saved->execute([$model ? json_encode($model, JSON_THROW_ON_ERROR) : null, $model ? $now : null, $revision]);
        return ['refreshed' => $refreshed, 'model_published' => $model !== null && $saved->rowCount() === 1];
    }

    public function messages(int $id, string $oldest, string $now): array
    {
        return $this->rows("SELECT m.created_at AS at,SUBSTR(m.content,1,500) AS text
            FROM messages m JOIN channels c ON c.id=m.channel_id JOIN servers s ON s.id=c.server_id
            JOIN server_members sm ON sm.server_id=s.id AND sm.user_id=m.sender_id
            WHERE m.sender_id=? AND m.created_at>=? AND m.created_at<=?
              AND m.room_id IS NULL AND m.content_type='text' AND m.is_deleted=0 AND m.deleted_at IS NULL
              AND c.type='text' AND c.is_private=0 AND c.visibility IN ('public','inherit')
              AND s.status='active' AND s.type='public' AND s.visibility='public'
              AND NOT EXISTS (SELECT 1 FROM moderation_actions ma WHERE ma.server_id=s.id
                  AND ma.target_user_id=m.sender_id AND ma.action_type IN ('ban','suspend') AND ma.is_active=1
                  AND (ma.expires_at IS NULL OR ma.expires_at>CURRENT_TIMESTAMP))
              AND LOWER(s.category) IN ('cs','it','math','science','technology','education','engineering','academic','study','programming')
            ORDER BY m.created_at DESC,m.id DESC LIMIT 120", [$id, $oldest, $now]);
    }

    public function assessments(int $id, string $oldest, string $now): array
    {
        $rows = $this->rows("SELECT a.reviewed_at AS at,a.score,t.language FROM code_lab_attempts a
            JOIN code_lab_tasks t ON t.id=a.task_id
            WHERE a.user_id=? AND a.reviewed_at>=? AND a.reviewed_at<=? AND a.submitted_at>=? AND a.reviewed_by IS NOT NULL
              AND a.submitted_at IS NOT NULL AND a.score BETWEEN 0 AND 100
            ORDER BY a.reviewed_at DESC,a.id DESC LIMIT 90", [$id, $oldest, $now, $oldest]);
        $attempts = [];
        $catalog = PeerIntelligenceService::catalog();
        foreach ($rows as $row) {
            $topic = match (strtolower($row['language'])) {
                'js', 'typescript', 'ts' => 'javascript',
                'c++' => 'cpp',
                'html', 'css' => 'html_css',
                default => strtolower($row['language']),
            };
            if (isset($catalog[$topic])) {
                $attempts[] = ['at' => $row['at'], 'score' => (float)$row['score'], 'topic' => $topic];
            }
        }
        return $attempts;
    }

    private function publish(int $id, int $revision, array $features, string $now): bool
    {
        $this->db->beginTransaction();
        try {
            $this->service->lockState();
            $current = $this->rows('SELECT p.user_id FROM peer_intelligence_preferences p
                JOIN users u ON u.id=p.user_id LEFT JOIN user_settings us ON us.user_id=u.id
                WHERE p.user_id=? AND p.revision=? AND p.enabled=1 AND ' . PeerIntelligenceService::ELIGIBLE, [$id, $revision]);
            if ($current) {
                $this->db->prepare('DELETE FROM peer_intelligence_topics WHERE user_id=?')->execute([$id]);
                $this->db->prepare('DELETE FROM peer_intelligence_profiles WHERE user_id=?')->execute([$id]);
                $this->db->prepare('INSERT INTO peer_intelligence_profiles (user_id,revision,features,refreshed_at) VALUES (?,?,?,?)')
                    ->execute([$id, $revision, json_encode($features, JSON_THROW_ON_ERROR), $now]);
                $index = $this->db->prepare('INSERT INTO peer_intelligence_topics (topic,user_id,strength) VALUES (?,?,?)');
                foreach (array_keys(PeerIntelligenceService::catalog()) as $topic) {
                    $strength = max(min(1, ($features['topics'][$topic] ?? 0) / 3),
                        min(1, ($features['help'][$topic] ?? 0) / 2), $features['mastery'][$topic] ?? 0);
                    if ($strength > 0) {
                        $index->execute([$topic, $id, $strength]);
                    }
                }
            }
            $this->db->commit();
            return (bool)$current;
        } catch (Throwable $e) {
            $this->db->rollBack();
            throw $e;
        }
    }

    private function trainingRows(string $cutoff): array
    {
        $rows = $this->rows("SELECT r.id,r.requester_id,r.created_at,r.responded_at,r.status,e.shown_at,e.features
            FROM pm_match_requests r
            JOIN peer_intelligence_exposures e ON e.viewer_id=r.requester_id AND e.peer_id=r.addressee_id
            JOIN peer_intelligence_preferences p ON p.user_id=r.requester_id AND p.enabled=1 AND e.shown_at>=p.consented_at
            JOIN peer_intelligence_preferences q ON q.user_id=r.addressee_id AND q.enabled=1 AND e.shown_at>=q.consented_at
            JOIN users viewer ON viewer.id=r.requester_id AND viewer.deleted_at IS NULL AND viewer.status IN ('active','idle','offline')
            JOIN users peer ON peer.id=r.addressee_id AND peer.deleted_at IS NULL AND peer.status IN ('active','idle','offline')
            LEFT JOIN user_settings vu ON vu.user_id=r.requester_id LEFT JOIN user_settings pu ON pu.user_id=r.addressee_id
            WHERE r.created_at>=? AND e.shown_at>=? AND e.shown_at<=r.created_at
              AND r.responded_at>=r.created_at AND r.status IN ('accepted','declined')
              AND COALESCE(vu.ai_matching,1)=1 AND COALESCE(pu.ai_matching,1)=1
              AND COALESCE(vu.profile_visibility,'everyone')='everyone' AND COALESCE(pu.profile_visibility,'everyone')='everyone'
            ORDER BY r.created_at DESC,r.id DESC,e.shown_at DESC LIMIT 8000", [$cutoff, $cutoff]);
        $training = [];
        foreach ($rows as $row) {
            if (isset($training[$row['id']])
                || strtotime($row['created_at'] . ' UTC') - strtotime($row['shown_at'] . ' UTC') > 14 * 86400) {
                continue;
            }
            $training[$row['id']] = ['at' => $row['responded_at'], 'viewer' => (int)$row['requester_id'],
                'label' => (int)($row['status'] === 'accepted'), 'features' => json_decode($row['features'], true)];
        }
        return array_values($training);
    }
}
