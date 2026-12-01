-- Explicit consent is separate from the existing preferences-based matcher.
CREATE TABLE IF NOT EXISTS peer_intelligence_preferences (
    user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    enabled TINYINT(1) NOT NULL DEFAULT 0,
    consented_at DATETIME NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    ignored_topics JSON NOT NULL,
    CONSTRAINT fk_peer_intel_pref_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS peer_intelligence_profiles (
    user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    revision INT UNSIGNED NOT NULL,
    features JSON NOT NULL,
    refreshed_at DATETIME NOT NULL,
    CONSTRAINT fk_peer_intel_profile_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS peer_intelligence_topics (
    topic VARCHAR(48) NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    strength FLOAT NOT NULL,
    PRIMARY KEY (topic, user_id),
    KEY peer_intel_topic_user (user_id),
    CONSTRAINT fk_peer_intel_topic_profile FOREIGN KEY (user_id) REFERENCES peer_intelligence_profiles(user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS peer_intelligence_exposures (
    viewer_id BIGINT UNSIGNED NOT NULL,
    peer_id BIGINT UNSIGNED NOT NULL,
    shown_day DATE NOT NULL,
    shown_at DATETIME NOT NULL,
    features JSON NOT NULL,
    PRIMARY KEY (viewer_id, peer_id, shown_day),
    KEY peer_intel_exposure_peer (peer_id),
    KEY peer_intel_exposure_retention (shown_day),
    CONSTRAINT fk_peer_intel_exposure_viewer FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_peer_intel_exposure_peer FOREIGN KEY (peer_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS peer_intelligence_state (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    model JSON NULL,
    trained_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO peer_intelligence_state (id) VALUES (1);
