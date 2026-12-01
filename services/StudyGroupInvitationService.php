<?php
declare(strict_types=1);

require_once __DIR__ . '/JarredGroupRecommendationService.php';
require_once __DIR__ . '/DmGroupService.php';
require_once __DIR__ . '/NotificationService.php';

final class StudyGroupInvitationService
{
    private string $lock;
    private JarredGroupRecommendationService $recommendations;

    public function __construct(private PDO $db)
    {
        $this->lock = $db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
        $this->recommendations = new JarredGroupRecommendationService($db);
    }

    private function select(string $sql, array $params): array
    {
        $query = $this->db->prepare($sql);
        $query->execute($params);
        return $query->fetchAll(PDO::FETCH_ASSOC);
    }

    private function execute(string $sql, array $params): void
    {
        $this->db->prepare($sql)->execute($params);
    }

    private function transaction(callable $run): mixed
    {
        $this->db->beginTransaction();
        try {
            $result = $run();
            $this->db->commit();
            return $result;
        } catch (Throwable $error) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $error;
        }
    }

    public function listing(int $userId, ?int $serverId, ?int $focusId = null): array
    {
        if ($serverId !== null) {
            $this->requireOwner($userId, $serverId);
            $filter = 'p.server_id = ? AND p.created_by = ?';
            $params = [$serverId, $userId];
        } else {
            $filter = 'EXISTS (SELECT 1 FROM study_group_invitees i WHERE i.invitation_id = p.id AND i.user_id = ?)';
            $params = [$userId];
        }
        $focus = $focusId === null ? '' : 'CASE WHEN p.id = ? THEN 0 ELSE 1 END, ';
        if ($focusId !== null) $params[] = $focusId;
        $rows = $this->select("SELECT p.id, p.name, p.state, p.justification, p.dm_group_id, s.name AS space_name
            FROM study_group_invitations p JOIN servers s ON s.id = p.server_id
            WHERE $filter ORDER BY {$focus}CASE WHEN p.state = 'pending' THEN 0 ELSE 1 END, p.id DESC LIMIT 50", $params);

        if (!$rows) return [];
        $byInvitation = [];
        $marks = implode(',', array_fill(0, count($rows), '?'));
        foreach ($this->select("SELECT i.invitation_id, i.user_id, i.response,
            COALESCE(NULLIF(u.full_name, ''), u.username, 'Unavailable student') AS name
            FROM study_group_invitees i LEFT JOIN users u ON u.id = i.user_id
            WHERE i.invitation_id IN ($marks) ORDER BY i.user_id", array_column($rows, 'id')) as $row) {
            $byInvitation[$row['invitation_id']][] = $row;
        }
        foreach ($rows as &$row) {
            $members = $byInvitation[$row['id']] ?? [];
            if ($serverId === null) {
                foreach ($members as $member) {
                    if ((int)$member['user_id'] === $userId) $row['response'] = $member['response'];
                }
            }
            $row['member_names'] = array_column($members, 'name');
            $row['accepted_count'] = count(array_filter($members, static fn(array $m): bool => $m['response'] === 'accepted'));
            if ($serverId !== null) unset($row['dm_group_id']);
        }
        unset($row);
        return $rows;
    }

    private function requireOwner(int $facilitator, int $space, bool $lock = false): void
    {
        if (!$this->select("SELECT s.id FROM servers s JOIN users u ON u.id = s.owner_id
            WHERE s.id = ? AND s.owner_id = ? AND s.status <> 'archived' AND u.role = 'facilitator'
            AND u.deleted_at IS NULL AND u.status NOT IN ('banned','suspended','deactivated')"
            . ($lock ? $this->lock : ''), [$space, $facilitator])) {
            throw new RuntimeException('Choose a space you own.', 403);
        }
    }

    public function propose(int $facilitator, int $space, int $size, array $memberIds, string $key): int
    {
        if ($size < 2 || $size > 8 || count($memberIds) < 2 || count($memberIds) > $size
            || !preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $key)
            || !array_is_list($memberIds) || array_filter($memberIds, static fn($id): bool => !is_int($id) || $id < 1)
            || count(array_unique($memberIds)) !== count($memberIds)) {
            throw new InvalidArgumentException('Choose a valid suggested group.');
        }
        sort($memberIds);
        return $this->transaction(function () use ($facilitator, $space, $size, $memberIds, $key): int {
            $this->requireOwner($facilitator, $space, true);
            $existing = $this->select('SELECT id, server_id FROM study_group_invitations WHERE created_by = ? AND request_key = ?',
                [$facilitator, $key])[0] ?? null;
            if ($existing) {
                $sent = $this->select('SELECT user_id FROM study_group_invitees WHERE invitation_id = ? ORDER BY user_id', [$existing['id']]);
                if ((int)$existing['server_id'] !== $space || array_map('intval', array_column($sent, 'user_id')) !== $memberIds) {
                    throw new RuntimeException('This invitation was already submitted for a different group.', 409);
                }
                return (int)$existing['id'];
            }

            $draft = $this->recommendations->recommend($facilitator, $space, $size);
            $selected = null;
            foreach ($draft['groups'] as $group) {
                $suggested = array_column($group['members'], 'id');
                sort($suggested);
                if ($suggested === $memberIds) {
                    $selected = $group;
                    break;
                }
            }
            if (!$selected) throw new RuntimeException('This suggestion has changed. Generate groups again.', 409);

            $marks = implode(',', array_fill(0, count($memberIds), '?'));
            if ($this->select("SELECT p.id FROM study_group_invitations p JOIN study_group_invitees i ON i.invitation_id = p.id
                WHERE p.server_id = ? AND p.state = 'pending' AND i.user_id IN ($marks) LIMIT 1", [$space, ...$memberIds])) {
                throw new RuntimeException('At least one student already has a pending invitation in this space.', 409);
            }
            $name = mb_substr($draft['space_name'] . ' · Study group ' . $selected['group'], 0, 100);
            $this->execute('INSERT INTO study_group_invitations (server_id,created_by,request_key,name,justification) VALUES (?,?,?,?,?)',
                [$space, $facilitator, $key, $name, $selected['justification']]);
            $id = (int)$this->db->lastInsertId();
            foreach ($memberIds as $memberId) {
                $this->execute('INSERT INTO study_group_invitees (invitation_id,user_id) VALUES (?,?)', [$id, $memberId]);
                $this->notify($memberId, $facilitator, 'Study group invitation',
                    'You were invited to ' . $name . '. Review the suggestion to accept or decline.', $this->inboxLink($id));
            }
            return $id;
        });
    }

    public function respond(int $student, int $id, string $response): void
    {
        if (!in_array($response, ['accepted', 'declined'], true)) throw new InvalidArgumentException('Choose accept or decline.');
        $this->transaction(function () use ($student, $id, $response): void {
            $proposal = $this->select('SELECT * FROM study_group_invitations WHERE id = ?' . $this->lock, [$id])[0] ?? null;
            if (!$proposal) throw new RuntimeException('Invitation unavailable.', 404);
            $people = $this->invitees($id);
            if (!isset($people[$student])) throw new RuntimeException('Invitation unavailable.', 404);
            $prior = $people[$student]['response'];
            if ($prior === $response) return;
            if ($proposal['state'] !== 'pending' || $prior !== 'pending') {
                throw new RuntimeException('This invitation has already been answered or closed. Refresh to see its status.', 409);
            }
            $this->execute('UPDATE study_group_invitees SET response = ? WHERE invitation_id = ? AND user_id = ?', [$response, $id, $student]);
            if ($response === 'declined') {
                $this->finish($proposal, $people, 'declined', null, $student);
                return;
            }
            $people[$student]['response'] = 'accepted';
            if (array_filter($people, static fn(array $invitee): bool => $invitee['response'] !== 'accepted')) return;

            try {
                $roster = $this->recommendations->roster((int)$proposal['created_by'], (int)$proposal['server_id']);
            } catch (RuntimeException $error) {
                if ($error->getCode() !== 403) throw $error;
                $roster = ['students' => []];
            }
            if (array_diff(array_keys($people), array_column($roster['students'], 'id'))) {
                $this->finish($proposal, $people, 'withdrawn', null, $student);
                return;
            }

            // The facilitator organizes the group. Only consenting students join its private chat.
            $members = array_keys($people);
            $groupId = DmGroupService::create($this->db, $members[0], $proposal['name'], $members);
            $this->finish($proposal, $people, 'created', $groupId, $student);
        });
    }

    public function withdraw(int $facilitator, int $space, int $id): void
    {
        $this->transaction(function () use ($facilitator, $space, $id): void {
            $this->requireOwner($facilitator, $space);
            $proposal = $this->select('SELECT * FROM study_group_invitations WHERE id = ? AND server_id = ? AND created_by = ?'
                . $this->lock, [$id, $space, $facilitator])[0] ?? null;
            if (!$proposal) throw new RuntimeException('Invitation unavailable.', 404);
            if ($proposal['state'] === 'withdrawn') return;
            if ($proposal['state'] !== 'pending') throw new RuntimeException('This invitation is already closed.', 409);
            $this->finish($proposal, $this->invitees($id), 'withdrawn', null, $facilitator);
        });
    }

    private function invitees(int $id): array
    {
        $people = [];
        foreach ($this->select('SELECT i.user_id, i.response, u.id AS existing_user
            FROM study_group_invitees i LEFT JOIN users u ON u.id = i.user_id
            WHERE i.invitation_id = ? ORDER BY i.user_id', [$id]) as $row) {
            $people[(int)$row['user_id']] = $row;
        }
        return $people;
    }

    private function finish(array $proposal, array $people, string $state, ?int $group, int $actor): void
    {
        $this->execute('UPDATE study_group_invitations SET state = ?, dm_group_id = ? WHERE id = ?', [$state, $group, $proposal['id']]);
        $title = match ($state) {
            'created' => 'Study group chat is ready',
            'declined' => 'Study group suggestion declined',
            default => 'Study group invitation closed',
        };
        $body = $proposal['name'] . match ($state) {
            'created' => ' was accepted by every invited student.',
            'declined' => ' will not open because an invitation was declined.',
            default => ' is no longer available.',
        };
        $facilitator = (int)$proposal['created_by'];
        foreach ($people as $studentId => $person) {
            if ($person['existing_user'] === null) continue;
            $this->notify($studentId, $facilitator, $title, $body, $group === null
                ? $this->inboxLink((int)$proposal['id'])
                : $this->appPath() . '/modules/chat/chat.php?group_id=' . $group);
        }
        if ($actor !== $facilitator) {
            $this->notify($facilitator, $actor, $title, $body, $this->appPath() . '/modules/facilitator/dashboard.php?page=studygroups&server_id='
                . (int)$proposal['server_id']);
        }
    }

    private function appPath(): string
    {
        return rtrim((string)parse_url(BASE_URL, PHP_URL_PATH), '/');
    }

    private function inboxLink(int $id): string
    {
        return $this->appPath() . '/modules/student/dashboard.php?page=studygroupinvites&invite_id=' . $id;
    }

    private function notify(int $recipient, int $actor, string $title, string $body, string $link): void
    {
        NotificationService::persist($this->db, $recipient, $actor, 'system', $title, $body, $link, '👥');
    }
}
