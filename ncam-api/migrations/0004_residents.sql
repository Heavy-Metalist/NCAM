-- Independent of NCAM accounts. The normalized key is scoped to a parcel.
CREATE TABLE ncpa_residents (
    property_id TEXT NOT NULL REFERENCES ncpa_properties(id) ON DELETE RESTRICT,
    username_key TEXT NOT NULL CHECK(username_key=lower(username)),
    username TEXT NOT NULL CHECK(length(username) BETWEEN 3 AND 16
        AND username NOT GLOB '*[^A-Za-z0-9_]*' AND length(CAST(username AS BLOB))=length(username)),
    PRIMARY KEY(property_id,username_key)
) STRICT;

-- No cascading key to the live property: retain its stable ID and event-time name.
CREATE TABLE ncpa_history (
    sequence INTEGER PRIMARY KEY,
    property_id TEXT NOT NULL,
    world TEXT NOT NULL,
    property_name TEXT NOT NULL,
    username TEXT NOT NULL CHECK(length(username) BETWEEN 3 AND 16
        AND username NOT GLOB '*[^A-Za-z0-9_]*' AND length(CAST(username AS BLOB))=length(username)),
    event TEXT NOT NULL CHECK(event IN ('assign','remove')),
    occurred INTEGER NOT NULL,
    actor_ref TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('manual','herald'))
) STRICT;
CREATE INDEX ncpa_timeline ON ncpa_history(world,property_id,sequence DESC);

-- The guarded event insert is the write entry point. Any trigger failure
-- rolls back the event, membership, occupancy and revision together.
CREATE TRIGGER ncpa_assignment AFTER INSERT ON ncpa_history
WHEN NEW.event='assign' BEGIN
    INSERT INTO ncpa_residents(property_id,username_key,username)
    VALUES(NEW.property_id,lower(NEW.username),NEW.username);
    UPDATE ncpa_properties SET occupied=1,revision=revision+1
    WHERE id=NEW.property_id AND world=NEW.world AND kind='private' AND reclamation_required=0;
    SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'invalid assignment') END;
END;

CREATE TRIGGER ncpa_removal AFTER INSERT ON ncpa_history
WHEN NEW.event='remove' BEGIN
    DELETE FROM ncpa_residents WHERE property_id=NEW.property_id AND username_key=lower(NEW.username);
    SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing resident') END;
    UPDATE ncpa_properties SET
        occupied=EXISTS(SELECT 1 FROM ncpa_residents WHERE property_id=NEW.property_id),
        revision=revision+1
    WHERE id=NEW.property_id AND world=NEW.world AND kind='private' AND reclamation_required=0;
    SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'invalid removal') END;
END;

CREATE TRIGGER ncpa_protect_residents BEFORE UPDATE OF kind,occupied ON ncpa_properties
WHEN (NEW.kind<>'private' OR NEW.occupied=0)
 AND EXISTS(SELECT 1 FROM ncpa_residents WHERE property_id=OLD.id)
BEGIN
    SELECT RAISE(ABORT,'active residents');
END;
