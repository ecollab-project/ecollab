<?php

declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/config.php';
require_once dirname(__DIR__, 2) . '/database/config/db.php';
require_once dirname(__DIR__, 2) . '/security/middleware/AuthMiddleware.php';
require_once dirname(__DIR__, 2) . '/services/PeerMatchingService.php';
require_once dirname(__DIR__, 2) . '/services/PeerSemanticClient.php';
require_once dirname(__DIR__, 2) . '/services/PeerIntelligenceService.php';

header('Content-Type: application/json');
AuthMiddleware::startSession();
$user = AuthMiddleware::requireAuth(true);

try {
    $db = Database::getInstance();
    $uid = (int)$user['id'];

    $prefStmt = $db->prepare('SELECT ai_matching FROM user_settings WHERE user_id = :id LIMIT 1');
    $prefStmt->execute([':id' => $uid]);
    $aiMatching = $prefStmt->fetchColumn();
    if ($aiMatching !== false && (int)$aiMatching === 0) {
        echo json_encode(['success' => true, 'matches' => [], 'ai_matching_disabled' => true]);
        exit;
    }

    $intelligence = new PeerIntelligenceService($db);
    $viewerIntelligence = $intelligence->profiles([$uid])[$uid] ?? null;
    $candidateOrder = $intelligence->candidateOrder($uid, $viewerIntelligence);
    $stmt = $db->prepare("
        SELECT DISTINCT
            u.id, u.username, u.full_name, u.role,
            u.avatar_url, u.avatar_color_gradient, u.bio,CASE WHEN NOT EXISTS(SELECT 1 FROM user_settings privacy WHERE privacy.user_id=u.id AND privacy.activity_status=0) THEN u.is_online ELSE 0 END AS is_online
        FROM users u
        LEFT JOIN friendships f
          ON (f.requester_id = :uid1 AND f.addressee_id = u.id)
          OR (f.requester_id = u.id AND f.addressee_id = :uid2)
        WHERE u.id != :uid3
          AND u.deleted_at IS NULL
          AND u.status NOT IN ('banned','suspended','deactivated')
          AND COALESCE(u.is_system, 0) = 0
          AND NOT EXISTS (SELECT 1 FROM user_settings us WHERE us.user_id=u.id AND us.ai_matching=0)
          AND (f.id IS NULL OR f.status = 'rejected')
        ORDER BY {$candidateOrder}is_online DESC, u.last_active_at DESC
        LIMIT 50
    ");
    $stmt->execute([
        ':uid1' => $uid,
        ':uid2' => $uid,
        ':uid3' => $uid,
    ]);

    $users = $stmt->fetchAll(PDO::FETCH_ASSOC);
    $cacheStmt = $db->prepare("
        INSERT INTO pm_compatibility
            (user_a_id, user_b_id, score_total, score_subjects, score_interests,
             score_hobbies, score_style, shared_subjects, shared_interests,
             shared_hobbies, match_tags)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            score_total = VALUES(score_total),
            score_subjects = VALUES(score_subjects),
            score_interests = VALUES(score_interests),
            score_hobbies = VALUES(score_hobbies),
            score_style = VALUES(score_style),
            shared_subjects = VALUES(shared_subjects),
            shared_interests = VALUES(shared_interests),
            shared_hobbies = VALUES(shared_hobbies),
            match_tags = VALUES(match_tags),
            computed_at = CURRENT_TIMESTAMP
    ");

    $service = new PeerMatchingService();
    $currentProfile = $service->loadProfile($db, $uid);

    $currentProfileReady = PeerIntelligenceService::ready($viewerIntelligence) || !empty($currentProfile['subjects'])
        || !empty($currentProfile['interests'])
        || !empty($currentProfile['hobbies']);

    $matches = [];

    if ($currentProfileReady) {
        $profiles = $service->loadProfiles($db, array_column($users, 'id'));
        $adaptiveProfiles = $viewerIntelligence ? $intelligence->profiles(array_column($users, 'id')) : [];
        $users = array_values(array_filter($users, static function (array $candidate) use ($profiles, $adaptiveProfiles): bool {
            $profile = $profiles[(int)$candidate['id']];
            return PeerIntelligenceService::ready($adaptiveProfiles[(int)$candidate['id']] ?? null)
                || (bool)($profile['subjects'] || $profile['interests'] || $profile['hobbies']);
        }));
        $orderedProfiles = array_map(static fn(array $candidate) => $profiles[(int)$candidate['id']], $users);
        $semantic = (new PeerSemanticClient($db))->scores($currentProfile, $orderedProfiles);
        foreach ($users as $index => $candidate) {
            $candidateId = (int)$candidate['id'];
            $candidateProfile = $orderedProfiles[$index];

            $score = $service->scoreProfiles($currentProfile, $candidateProfile, $semantic[$index]);

            $score = $intelligence->adjust($score, $viewerIntelligence, $adaptiveProfiles[$candidateId] ?? null);
            $a = min($uid, $candidateId);
            $b = max($uid, $candidateId);
            $cacheStmt->execute([
                $a,
                $b,
                $score['rule_total'],
                $score['subjects'],
                $score['interests'],
                $score['hobbies'],
                $score['style'],
                $score['shared_subjects'],
                $score['shared_interests'],
                $score['shared_hobbies'],
                json_encode($score['rule_tags'], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
            ]);

            $name = (string)($candidate['full_name'] ?: $candidate['username']);
            $role = (string)($candidate['role'] ?? 'student');
            $matches[] = [
                'id' => $candidateId,
                'name' => $name,
                'initials' => strtoupper(substr($name, 0, 2)),
                'detail' => ucfirst($role) . ($candidate['bio'] ? ' • ' . substr((string)$candidate['bio'], 0, 60) : ''),
                'pct' => (int)round((float)$score['total']),
                'type' => in_array($role, ['facilitator', 'admin', 'super_admin', 'moderator'], true) ? 'professor' : 'student',
                'online' => (bool)$candidate['is_online'],
                'tags' => $score['tags'],
                '_peer_intelligence' => $score['_peer_intelligence'] ?? null,
                'engine' => $score['engine'],
                'weights' => $score['weights'],
                'components' => [
                    'semantic' => $score['semantic'],
                    'subjects' => $score['subjects'],
                    'style' => $score['style'],
                    'interests' => $score['interests'],
                    'hobbies' => $score['hobbies'],
                ],
                'shared_subjects' => $score['shared_subjects'],
                'shared_interests' => $score['shared_interests'],
                'shared_hobbies' => $score['shared_hobbies'],
                'avatar_url' => (string)($candidate['avatar_url'] ?? ''),
                'grad' => (string)($candidate['avatar_color_gradient'] ?? '#a855f7,#ec4899'),
            ];
        }
    }

    usort($matches, static fn(array $a, array $b): int => $b['pct'] <=> $a['pct']);

    echo json_encode([
        'success' => true,
        'profile_ready' => $currentProfileReady,
        'matches' => $intelligence->record($uid, array_slice($matches, 0, 12)),
    ], JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    error_log('[Ecollab] peer matching error: ' . $e->getMessage());
    http_response_code(500);
    echo json_encode([
        'success' => false,
        'matches' => [],
        'message' => (defined('APP_DEBUG') && APP_DEBUG) ? $e->getMessage() : 'Unable to load peer matches.',
    ]);
}

