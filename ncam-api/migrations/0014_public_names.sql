-- One atomic Wrangler migration. Replace only the length-constrained column.
-- Never rebuild the parent table (which would cascade to live parcel data).
-- Reinstall the three name-dependent triggers and the update fence verbatim.
ALTER TABLE ncpa_properties ADD COLUMN next_name TEXT NOT NULL DEFAULT ''
    CHECK(length(next_name)<=64);
DROP TRIGGER ncpa_archive_deleted;
DROP TRIGGER ncpa_number_residence;
DROP TRIGGER review_decide;
DROP TRIGGER fence_ncpa_properties_update;
UPDATE ncpa_properties SET next_name=name;
ALTER TABLE ncpa_properties DROP COLUMN name;
ALTER TABLE ncpa_properties RENAME COLUMN next_name TO name;

CREATE TRIGGER fence_ncpa_properties_update BEFORE UPDATE ON ncpa_properties
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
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
CREATE TRIGGER ncpa_number_residence AFTER INSERT ON ncpa_properties
WHEN NEW.kind='private' AND NEW.occupied=1
BEGIN
    UPDATE ncpa_residence_sequence SET last_number=last_number+1
    WHERE singleton=1 AND NEW.name='Residence #' || (last_number+1);
    SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'invalid residence number') END;
END;
CREATE TRIGGER ncpa_archive_deleted AFTER DELETE ON ncpa_properties
WHEN EXISTS (SELECT 1 FROM ncpa_history WHERE world=OLD.world AND property_id=OLD.id)
BEGIN
    INSERT INTO ncpa_archive(world,property_id,property_name)
    VALUES(OLD.world,OLD.id,OLD.name);
END;

CREATE TRIGGER ncpa_required_name BEFORE INSERT ON ncpa_properties
WHEN NEW.kind<>'public' AND length(NEW.name)=0
BEGIN SELECT RAISE(ABORT,'property name required'); END;
CREATE TRIGGER ncpa_keep_name BEFORE UPDATE OF name,kind ON ncpa_properties
WHEN NEW.kind<>'public' AND length(NEW.name)=0
BEGIN SELECT RAISE(ABORT,'property name required'); END;
