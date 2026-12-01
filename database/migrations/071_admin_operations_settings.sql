-- A single row holds non-secret application controls. NULL inherits the runtime default.
CREATE TABLE IF NOT EXISTS admin_operations_settings (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    memory_warning TINYINT UNSIGNED NULL,
    disk_warning TINYINT UNSIGNED NULL,
    jarred_queue_limit TINYINT UNSIGNED NULL,
    peer_rules_only TINYINT UNSIGNED NULL,
    peer_timeout_ms SMALLINT UNSIGNED NULL
) ENGINE=InnoDB;
INSERT IGNORE INTO admin_operations_settings (id) VALUES (1);
