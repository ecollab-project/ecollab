CREATE TABLE IF NOT EXISTS study_group_invitations (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    server_id INT UNSIGNED NOT NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    request_key CHAR(36) NOT NULL,
    name VARCHAR(100) NOT NULL,
    justification VARCHAR(500) NOT NULL,
    state ENUM('pending','declined','withdrawn','created') NOT NULL DEFAULT 'pending',
    dm_group_id BIGINT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY study_group_request (created_by, request_key),
    KEY study_group_space (server_id, state, id),
    CONSTRAINT study_group_space_fk FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE,
    CONSTRAINT study_group_owner_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT study_group_dm_fk FOREIGN KEY (dm_group_id) REFERENCES dm_groups(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS study_group_invitees (
    invitation_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    response ENUM('pending','accepted','declined') NOT NULL DEFAULT 'pending',
    PRIMARY KEY (invitation_id, user_id),
    KEY study_group_invitee (user_id, invitation_id),
    CONSTRAINT study_group_invitee_proposal_fk FOREIGN KEY (invitation_id) REFERENCES study_group_invitations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
