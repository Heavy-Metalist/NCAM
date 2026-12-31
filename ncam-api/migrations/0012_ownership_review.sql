-- Keep prior history, reclamation holds and first absence observations intact.
CREATE TABLE ncpa_review (
    property_id TEXT NOT NULL, username_key TEXT NOT NULL, confirmed INTEGER NOT NULL,
    protected INTEGER NOT NULL DEFAULT 0 CHECK(protected IN (0,1)),
    PRIMARY KEY(property_id,username_key),
    FOREIGN KEY(property_id,username_key) REFERENCES ncpa_residents(property_id,username_key) ON DELETE CASCADE
) STRICT;
CREATE TABLE ncpa_decisions (
    sequence INTEGER PRIMARY KEY, property_id TEXT NOT NULL, username TEXT NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('restore','dismiss')), occurred INTEGER NOT NULL,
    actor_ref TEXT NOT NULL, confirmed INTEGER NOT NULL
) STRICT;

CREATE TRIGGER review_decide AFTER INSERT ON ncpa_decisions BEGIN
    SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ncpa_review WHERE property_id=NEW.property_id
      AND username_key=lower(NEW.username) AND protected=0 AND confirmed=NEW.confirmed)
      THEN RAISE(ABORT,'review changed') END;
    UPDATE ncpa_review SET protected=1 WHERE property_id=NEW.property_id
      AND username_key=lower(NEW.username) AND NEW.action='restore';
    UPDATE ncpa_properties SET revision=revision+1 WHERE id=NEW.property_id AND NEW.action='restore';
    -- Use the normal manual removal trigger for occupancy, revision and history.
    INSERT INTO ncpa_history(property_id,world,property_name,username,event,occurred,actor_ref,source)
      SELECT id,world,name,NEW.username,'remove',NEW.occurred,NEW.actor_ref,'manual'
      FROM ncpa_properties WHERE id=NEW.property_id AND NEW.action='dismiss';
END;

DROP TRIGGER herald_reconcile;
CREATE TRIGGER herald_reconcile AFTER UPDATE OF collected ON herald
WHEN OLD.collected IS NOT NULL AND NEW.collected>OLD.collected BEGIN
    DELETE FROM herald_pending WHERE username_key IN (SELECT value FROM json_each(NEW.roster));
    -- A verified return ends protection for this absence. An open review
    -- stays with the administrator until a deliberate decision.
    DELETE FROM ncpa_review WHERE protected=1 AND username_key IN (SELECT value FROM json_each(NEW.roster));
    UPDATE ncpa_properties SET revision=revision+1 WHERE id IN (SELECT property_id FROM herald_pending);
    INSERT INTO ncpa_review(property_id,username_key,confirmed)
        SELECT property_id,username_key,NEW.collected FROM herald_pending;
    DELETE FROM herald_pending;
    INSERT INTO herald_pending(property_id,username_key)
        SELECT r.property_id,r.username_key FROM ncpa_residents r
        WHERE r.username_key NOT IN (SELECT value FROM json_each(NEW.roster))
          AND NOT EXISTS(SELECT 1 FROM ncpa_review v WHERE v.property_id=r.property_id AND v.username_key=r.username_key)
          AND (SELECT occurred FROM ncpa_history h WHERE h.property_id=r.property_id
            AND lower(h.username)=r.username_key AND h.event='assign'
            ORDER BY sequence DESC LIMIT 1)<NEW.collected/1000;
END;
CREATE TRIGGER fence_ncpa_review_INSERT BEFORE INSERT ON ncpa_review
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_review_UPDATE BEFORE UPDATE ON ncpa_review
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_review_DELETE BEFORE DELETE ON ncpa_review
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_decisions_INSERT BEFORE INSERT ON ncpa_decisions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_decisions_UPDATE BEFORE UPDATE ON ncpa_decisions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_decisions_DELETE BEFORE DELETE ON ncpa_decisions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;

-- Derive membership exclusively from the accepted roster. Preserve case when
-- staged detail is superseded, only for the matching accepted observation.
CREATE TABLE herald_spelling (
    username_key TEXT PRIMARY KEY, username TEXT NOT NULL CHECK(lower(username)=username_key)
) STRICT;
CREATE VIEW accepted_spellings AS
    SELECT lower(json_extract(m.value,'$.username')) AS username_key,
           json_extract(m.value,'$.username') AS username
    FROM herald h JOIN herald_captures c ON c.collected=h.collected,
         json_each(c.roster) m WHERE h.id=1;
INSERT INTO herald_spelling SELECT * FROM accepted_spellings;
CREATE TRIGGER herald_case AFTER UPDATE OF collected ON herald
WHEN NEW.collected IS NOT OLD.collected BEGIN
    DELETE FROM herald_spelling;
    INSERT INTO herald_spelling SELECT * FROM accepted_spellings;
END;
CREATE VIEW guild_members AS
    SELECT m.value AS username_key,coalesce(s.username,m.value) AS username
    FROM herald h,json_each(h.roster) m LEFT JOIN herald_spelling s ON s.username_key=m.value
    WHERE h.id=1 AND h.collected IS NOT NULL;

-- No unique index over historical data. Existing multi-property households
-- stay intact. SQLite serializes new assignments under the writing transaction.
CREATE INDEX ncpa_username ON ncpa_residents(username_key);
CREATE TRIGGER resident_available BEFORE INSERT ON ncpa_residents BEGIN
    SELECT CASE WHEN EXISTS(SELECT 1 FROM ncpa_residents WHERE username_key=NEW.username_key)
        OR NOT EXISTS(SELECT 1 FROM guild_members WHERE username_key=NEW.username_key)
        THEN RAISE(ABORT,'resident unavailable') END;
END;
CREATE TRIGGER fence_spelling_INSERT BEFORE INSERT ON herald_spelling
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_spelling_UPDATE BEFORE UPDATE ON herald_spelling
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_spelling_DELETE BEFORE DELETE ON herald_spelling
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
