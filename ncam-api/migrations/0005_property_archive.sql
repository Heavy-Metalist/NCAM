-- One search entry per deleted parcel with retained assignment history.
CREATE TABLE ncpa_archive (
    sequence INTEGER PRIMARY KEY,
    world TEXT NOT NULL,
    property_id TEXT NOT NULL UNIQUE,
    property_name TEXT NOT NULL
) STRICT;
CREATE INDEX ncpa_archive_page ON ncpa_archive(world,sequence DESC);

-- For earlier deletions only the latest event-time name is recoverable.
INSERT INTO ncpa_archive(world,property_id,property_name)
SELECT h.world,h.property_id,h.property_name FROM ncpa_history h
WHERE NOT EXISTS (SELECT 1 FROM ncpa_properties WHERE id=h.property_id)
AND h.sequence=(SELECT max(sequence) FROM ncpa_history
    WHERE world=h.world AND property_id=h.property_id)
ORDER BY h.sequence;

CREATE TRIGGER ncpa_archive_deleted AFTER DELETE ON ncpa_properties
WHEN EXISTS (SELECT 1 FROM ncpa_history WHERE world=OLD.world AND property_id=OLD.id)
BEGIN
    INSERT INTO ncpa_archive(world,property_id,property_name)
    VALUES(OLD.world,OLD.id,OLD.name);
END;
