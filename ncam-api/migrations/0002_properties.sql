-- Absolute chunk pairs. Each write and its occupancy index updates are one
-- SQLite statement. A collision aborts the entire statement, including deletes.
CREATE TABLE ncpa_properties (
    id TEXT PRIMARY KEY NOT NULL,
    world TEXT NOT NULL,
    name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 64),
    kind TEXT NOT NULL CHECK(kind IN ('public','government','industrial','private','harbor','landmark')),
    occupied INTEGER NOT NULL DEFAULT 0 CHECK(occupied IN (0,1) AND (occupied=0 OR kind='private')),
    revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
    chunks TEXT NOT NULL CHECK(json_valid(chunks) AND json_type(chunks)='array' AND json_array_length(chunks)>0)
) STRICT;

CREATE TABLE ncpa_chunks (
    world TEXT NOT NULL,
    x INTEGER NOT NULL,
    z INTEGER NOT NULL,
    property_id TEXT NOT NULL REFERENCES ncpa_properties(id) ON DELETE CASCADE,
    PRIMARY KEY(world,x,z)
) STRICT;
CREATE INDEX ncpa_membership ON ncpa_chunks(property_id);

CREATE TRIGGER ncpa_insert AFTER INSERT ON ncpa_properties BEGIN
    INSERT INTO ncpa_chunks(world,x,z,property_id)
    SELECT NEW.world,json_extract(value,'$[0]'),json_extract(value,'$[1]'),NEW.id
    FROM json_each(NEW.chunks);
END;
CREATE TRIGGER ncpa_update AFTER UPDATE OF chunks,world ON ncpa_properties
WHEN OLD.chunks <> NEW.chunks OR OLD.world <> NEW.world BEGIN
    DELETE FROM ncpa_chunks WHERE property_id=OLD.id;
    INSERT INTO ncpa_chunks(world,x,z,property_id)
    SELECT NEW.world,json_extract(value,'$[0]'),json_extract(value,'$[1]'),NEW.id
    FROM json_each(NEW.chunks);
END;
