-- Only the release operator stages this record while verification is locked.
-- No secret or resident data. Reopening starts the clock exactly once.
CREATE TABLE owner_window (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    version TEXT NOT NULL CHECK(length(version)=36),
    seconds INTEGER NOT NULL CHECK(seconds IN (600,1800)),
    expires INTEGER CHECK(expires IS NULL OR expires>0)
) STRICT;

CREATE TRIGGER owner_window_start AFTER UPDATE OF epoch ON maintenance
WHEN NEW.phase='normal' AND NEW.epoch<>OLD.epoch BEGIN
    DELETE FROM owner_window WHERE version<>NEW.release;
    UPDATE owner_window SET expires=unixepoch()+seconds
        WHERE version=NEW.release AND expires IS NULL;
END;

CREATE VIEW owner_access AS
SELECT w.version,w.expires FROM owner_window w JOIN maintenance_ticket m
    ON w.version=m.release
    WHERE w.singleton=1 AND w.expires>unixepoch() AND w.expires<=unixepoch()+w.seconds;

-- Bound stored authentication records too, including a callback racing expiry.
CREATE TRIGGER owner_session_cap AFTER INSERT ON sessions
WHEN EXISTS(SELECT 1 FROM owner_access) BEGIN
    UPDATE sessions SET expires=min(expires,(SELECT expires FROM owner_access)),
        idle=min(idle,(SELECT expires FROM owner_access)) WHERE digest=NEW.digest;
END;
CREATE TRIGGER owner_state_cap AFTER INSERT ON states
WHEN EXISTS(SELECT 1 FROM owner_access) BEGIN
    UPDATE states SET expires=min(expires,(SELECT expires FROM owner_access)) WHERE digest=NEW.digest;
END;
