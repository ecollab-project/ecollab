-- 073_profanity_moderation.sql
-- eCollab-managed additions stay separate from the upstream CC0 word lists.
CREATE TABLE IF NOT EXISTS profanity_terms (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    term VARCHAR(255) NOT NULL,
    normalized_term VARCHAR(255) NOT NULL,
    language VARCHAR(12) NOT NULL DEFAULT 'en',
    scope_server_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
    source ENUM('upstream','facilitator') NOT NULL DEFAULT 'facilitator',
    source_report_id BIGINT UNSIGNED NULL,
    status ENUM('approved','disabled') NOT NULL DEFAULT 'approved',
    approved_by BIGINT UNSIGNED NULL,
    approved_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_profanity_term_scope (normalized_term, language, scope_server_id),
    KEY idx_profanity_status_scope (status, scope_server_id),
    KEY idx_profanity_report (source_report_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS profanity_report_scans (
    report_id BIGINT UNSIGNED NOT NULL,
    message_id BIGINT UNSIGNED NOT NULL,
    scan_status ENUM('clean','matched','error') NOT NULL DEFAULT 'clean',
    matches_json JSON NULL,
    content_sha256 CHAR(64) NOT NULL,
    reviewed_by BIGINT UNSIGNED NULL,
    reviewed_at DATETIME NULL,
    decision ENUM('confirmed','dismissed') NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (report_id),
    KEY idx_profanity_scan_message (message_id),
    KEY idx_profanity_scan_decision (decision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
