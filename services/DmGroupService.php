<?php
declare(strict_types=1);

final class DmGroupService
{
    /** Caller validates membership and provides the enclosing transaction. */
    public static function create(PDO $db, int $ownerId, ?string $name, array $memberIds): int
    {
        $db->prepare('INSERT INTO dm_groups (name, created_by) VALUES (?, ?)')
            ->execute([$name, $ownerId]);
        $groupId = (int)$db->lastInsertId();
        $add = $db->prepare('INSERT INTO dm_group_members (group_id, user_id, role) VALUES (?, ?, ?)');
        foreach ($memberIds as $userId) {
            $add->execute([$groupId, $userId, $userId === $ownerId ? 'owner' : 'member']);
        }
        return $groupId;
    }
}
