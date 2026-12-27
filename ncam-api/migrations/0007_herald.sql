-- Only the accepted and currently quarantined normalized usernames are retained.
CREATE TABLE herald (
    id INTEGER PRIMARY KEY CHECK(id=1),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 0,
    attempt INTEGER, success INTEGER, failure TEXT, failures INTEGER NOT NULL DEFAULT 0,
    seen INTEGER, fingerprint TEXT, decision TEXT,
    collected INTEGER, roster TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(roster)),
    quarantine TEXT CHECK(quarantine IS NULL OR json_valid(quarantine))
) STRICT;
INSERT INTO herald(id) VALUES(1);
CREATE TABLE herald_nonce (nonce TEXT PRIMARY KEY, expires INTEGER NOT NULL) STRICT;
CREATE TABLE herald_pending (
    property_id TEXT NOT NULL, username_key TEXT NOT NULL,
    PRIMARY KEY(property_id,username_key),
    FOREIGN KEY(property_id,username_key) REFERENCES ncpa_residents(property_id,username_key) ON DELETE CASCADE
) STRICT;
CREATE INDEX ncpa_assignment_time ON ncpa_history(property_id,lower(username),event,sequence DESC);

-- Extend the existing removal trigger. Manual final removal stays available.
DROP TRIGGER ncpa_removal;
CREATE TRIGGER ncpa_removal AFTER INSERT ON ncpa_history
WHEN NEW.event='remove' BEGIN
    DELETE FROM ncpa_residents WHERE property_id=NEW.property_id AND username_key=lower(NEW.username);
    SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing resident') END;
    UPDATE ncpa_properties SET
        occupied=EXISTS(SELECT 1 FROM ncpa_residents WHERE property_id=NEW.property_id),
        reclamation_required=NEW.source='herald' AND NOT EXISTS(
            SELECT 1 FROM ncpa_residents WHERE property_id=NEW.property_id),
        revision=revision+1
    WHERE id=NEW.property_id AND world=NEW.world AND kind='private' AND reclamation_required=0;
    SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'invalid removal') END;
END;

-- The accepted-state update owns the entire write transaction. A concurrent
-- manual removal cascades its pending observation, even on immediate re-add.
CREATE TRIGGER herald_reconcile AFTER UPDATE OF collected ON herald
WHEN OLD.collected IS NOT NULL AND NEW.collected>OLD.collected BEGIN
    DELETE FROM herald_pending WHERE username_key IN (SELECT value FROM json_each(NEW.roster));
    INSERT INTO ncpa_history(property_id,world,property_name,username,event,occurred,actor_ref,source)
        SELECT p.id,p.world,p.name,r.username,'remove',NEW.success,'system','herald'
        FROM herald_pending d JOIN ncpa_residents r USING(property_id,username_key)
        JOIN ncpa_properties p ON p.id=r.property_id ORDER BY p.id,r.username_key;
    -- Exclude collections from before the assignment, including its creation second.
    INSERT INTO herald_pending(property_id,username_key)
        SELECT r.property_id,r.username_key FROM ncpa_residents r
        WHERE r.username_key NOT IN (SELECT value FROM json_each(NEW.roster))
          AND (SELECT occurred FROM ncpa_history h WHERE h.property_id=r.property_id
            AND lower(h.username)=r.username_key AND h.event='assign'
            ORDER BY sequence DESC LIMIT 1)<NEW.collected/1000;
END;
