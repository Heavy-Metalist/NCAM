-- Non-personal HMAC check value pinned on the first enabled OAuth start.
CREATE TABLE identity_config (
    singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
    key_tag TEXT NOT NULL CHECK(length(key_tag) = 64 AND key_tag NOT GLOB '*[^0-9a-f]*')
);

-- D1 enforces foreign keys. Users exist only after registration.
CREATE TABLE users (
    id TEXT PRIMARY KEY NOT NULL,
    identity_key TEXT NOT NULL UNIQUE CHECK(
        typeof(identity_key) = 'text' AND length(identity_key) = 64 AND length(CAST(identity_key AS BLOB)) = 64
        AND identity_key NOT GLOB '*[^0-9a-f]*'),
    username TEXT NOT NULL UNIQUE COLLATE NOCASE
        CHECK(length(username) BETWEEN 3 AND 16 AND username NOT GLOB '*[^a-zA-Z0-9_]*'),
    status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending','Approved')),
    revision TEXT NOT NULL,
    changed INTEGER NOT NULL
);
CREATE INDEX users_status ON users(status,changed);
CREATE TABLE grants (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    module TEXT NOT NULL,
    level TEXT NOT NULL CHECK(level IN ('Viewer','Editor')),
    PRIMARY KEY (user_id,module)
);
CREATE TABLE sessions (
    digest TEXT PRIMARY KEY NOT NULL,
    identity_key TEXT NOT NULL UNIQUE CHECK(
        typeof(identity_key) = 'text' AND length(identity_key) = 64 AND length(CAST(identity_key AS BLOB)) = 64
        AND identity_key NOT GLOB '*[^0-9a-f]*'),
    expires INTEGER NOT NULL,
    idle INTEGER NOT NULL CHECK(idle <= expires)
);
CREATE INDEX session_expiry ON sessions(idle);
CREATE TABLE states (
    digest TEXT PRIMARY KEY NOT NULL,
    binding TEXT NOT NULL,
    expires INTEGER NOT NULL
);
CREATE INDEX state_expiry ON states(expires);
CREATE TABLE limits (
    bucket TEXT PRIMARY KEY NOT NULL,
    hits INTEGER NOT NULL,
    salt TEXT NOT NULL,
    expires INTEGER NOT NULL
);
CREATE INDEX limit_expiry ON limits(expires);
CREATE TABLE audit (
    event TEXT NOT NULL CHECK(event IN ('approve','reject','revoke','delete','permission','erase')),
    at INTEGER NOT NULL
);
CREATE INDEX audit_time ON audit(at);

CREATE TRIGGER invalidate_after_change AFTER UPDATE ON users BEGIN
    DELETE FROM sessions WHERE identity_key = OLD.identity_key;
    DELETE FROM grants WHERE user_id = OLD.id AND NEW.status = 'Pending';
END;
CREATE TRIGGER invalidate_after_delete AFTER DELETE ON users BEGIN
    DELETE FROM sessions WHERE identity_key = OLD.identity_key;
END;
