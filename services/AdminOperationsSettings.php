<?php
declare(strict_types=1);

/** Platform controls with deployment defaults for installations awaiting the migration. */
final class AdminOperationsSettings
{
    public function __construct(private PDO $db) {}

    private const RANGES = [
        'memory_warning' => [50, 99],
        'disk_warning' => [50, 99],
        'jarred_queue_limit' => [5, 100],
        'peer_rules_only' => [0, 1],
        'peer_timeout_ms' => [100, 3000],
    ];

    public static function defaults(): array
    {
        return [
            'memory_warning' => 85,
            'disk_warning' => 85,
            'jarred_queue_limit' => max(5, min(100, (int)(getenv('JARRED_QUEUE_LIMIT') ?: 20))),
            'peer_rules_only' => 0,
            'peer_timeout_ms' => max(100, min(3000, (int)($_ENV['PEER_ML_TIMEOUT_MS'] ?? getenv('PEER_ML_TIMEOUT_MS') ?: 1500))),
        ];
    }

    public function read(): array
    {
        $row = null;
        try {
            $row = $this->db->query('SELECT * FROM admin_operations_settings WHERE id = 1')->fetch(PDO::FETCH_ASSOC) ?: null;
        } catch (PDOException $error) {
            if ($error->getCode() !== '42S02' && !str_contains($error->getMessage(), 'no such table: admin_operations_settings')) {
                throw $error;
            }
        }

        $values = self::defaults();
        foreach ($values as $key => $default) {
            $values[$key] = isset($row[$key]) ? (int)$row[$key] : $default;
        }
        return ['revision' => $row === null ? null : (int)$row['revision'], 'values' => $values];
    }

    /** Call inside the audit transaction. Revision comparison rejects stale writes. */
    public function update(mixed $revision, mixed $changes): array
    {
        if (!is_int($revision) || $revision < 0 || !is_array($changes) || !$changes) {
            throw new InvalidArgumentException('Provide valid settings and a revision.');
        }

        $assignments = [];
        $params = [];
        foreach ($changes as $key => $value) {
            [$min, $max] = self::RANGES[$key] ?? [1, 0];
            if (!is_int($value) || $value < $min || $value > $max) {
                throw new InvalidArgumentException('A setting is unknown or outside its allowed range.');
            }
            $assignments[] = $key . ' = ?';
            $params[] = $value;
        }

        $previous = $this->read();
        if ($previous['revision'] === null) {
            throw new RuntimeException('Operations settings are unavailable until the migration is installed.', 503);
        }

        $stmt = $this->db->prepare('UPDATE admin_operations_settings SET '
            . implode(', ', $assignments) . ', revision = revision + 1 WHERE id = 1 AND revision = ?');
        $stmt->execute([...$params, $revision]);
        if ($stmt->rowCount() !== 1) {
            throw new RuntimeException('Settings changed. Close this dialog and reopen it to review the latest values.', 409);
        }

        return [
            'before' => array_intersect_key($previous['values'], $changes),
            'after' => $changes,
        ];
    }
}
