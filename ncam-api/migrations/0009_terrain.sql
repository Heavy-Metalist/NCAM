-- Terrain is independent of every property, resident, sequence and Herald table.
-- The old 51 × 51 chunk authorization is preserved exactly, even with no pixels.
CREATE TABLE ncpa_working_regions (
    id TEXT PRIMARY KEY, x INTEGER NOT NULL, z INTEGER NOT NULL,
    width INTEGER NOT NULL CHECK(width BETWEEN 16 AND 65536),
    height INTEGER NOT NULL CHECK(height BETWEEN 16 AND 65536),
    created INTEGER NOT NULL,
    CHECK(x%16=0 AND z%16=0 AND width%16=0 AND height%16=0),
    CHECK(x>=-30000000 AND z>=-30000000 AND x+width<=30000000 AND z+height<=30000000)
) STRICT;
INSERT INTO ncpa_working_regions VALUES ('new-constance',-2624,14048,816,816,0);
CREATE TABLE ncpa_terrain_regions (
    id TEXT PRIMARY KEY, base_revision INTEGER NOT NULL,
    x INTEGER NOT NULL, z INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
    expected INTEGER NOT NULL CHECK(expected BETWEEN 1 AND 512),
    created INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('staging','published','abandoned')),
    CHECK(width BETWEEN 1 AND 4096 AND height BETWEEN 1 AND 4096),
    CHECK(x>=-30000000 AND z>=-30000000 AND x+width<=30000000 AND z+height<=30000000)
) STRICT;
CREATE TABLE ncpa_terrain_tiles (
    region_id TEXT NOT NULL REFERENCES ncpa_terrain_regions(id),
    level INTEGER NOT NULL CHECK(level BETWEEN 0 AND 7),
    tx INTEGER NOT NULL CHECK(tx BETWEEN 0 AND 15), tz INTEGER NOT NULL CHECK(tz BETWEEN 0 AND 15),
    digest TEXT NOT NULL CHECK(length(digest)=64), bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 300000),
    ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1)),
    PRIMARY KEY(region_id,level,tx,tz)
) STRICT;
CREATE TABLE ncpa_terrain_versions (
    id TEXT PRIMARY KEY, parent TEXT REFERENCES ncpa_terrain_versions(id),
    region_id TEXT REFERENCES ncpa_terrain_regions(id),
    layers TEXT NOT NULL CHECK(json_valid(layers) AND json_type(layers)='array' AND json_array_length(layers)<=128),
    created INTEGER NOT NULL
) STRICT;
INSERT INTO ncpa_terrain_versions VALUES ('empty',NULL,NULL,'[]',0);
CREATE TABLE ncpa_terrain_state (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), active TEXT NOT NULL REFERENCES ncpa_terrain_versions(id),
    revision INTEGER NOT NULL CHECK(revision>0), working_revision INTEGER NOT NULL CHECK(working_revision>0)
) STRICT;
INSERT INTO ncpa_terrain_state VALUES (1,'empty',1,1);
CREATE TRIGGER ncpa_terrain_publish AFTER INSERT ON ncpa_terrain_versions
WHEN NEW.region_id IS NOT NULL BEGIN
    UPDATE ncpa_terrain_regions SET status='published' WHERE id=NEW.region_id;
    UPDATE ncpa_terrain_state SET active=NEW.id,revision=revision+1 WHERE singleton=1;
END;
