-- Bootstrap under isolation. Only an independently verified release may open.
CREATE TABLE maintenance (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    phase TEXT NOT NULL CHECK(phase IN ('normal','scheduled','active','verifying','failed')),
    deadline INTEGER,
    revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    epoch INTEGER NOT NULL CHECK(epoch BETWEEN 1 AND 9007199254740991),
    release TEXT NOT NULL CHECK(length(release)=36),
    job TEXT NOT NULL,
    CHECK((phase='scheduled')=(deadline IS NOT NULL)),
    CHECK(phase<>'normal' OR job='')
) STRICT;
INSERT INTO maintenance VALUES(1,'active',NULL,1,1,'00000000-0000-0000-0000-000000000000','bootstrap');

-- D1's clock, not a timer, drives both the notice and the write barrier.
CREATE VIEW maintenance_status AS
SELECT revision,epoch,release,job,deadline,unixepoch() AS clock,
    CASE WHEN phase='scheduled' AND deadline<=unixepoch() THEN 'active' ELSE phase END AS phase
FROM maintenance WHERE singleton=1 AND revision>0 AND epoch>0 AND length(release)=36
    AND ((phase='normal' AND deadline IS NULL AND job='')
      OR (phase='scheduled' AND deadline BETWEEN 1 AND unixepoch()+300)
      OR (phase IN ('active','verifying','failed') AND deadline IS NULL));

-- First statement of each protected batch. A stale request cannot resume
-- even after the operator has reopened a later epoch. No persistent tickets.
CREATE VIEW maintenance_ticket AS SELECT release,epoch FROM maintenance_status WHERE phase IN ('normal','scheduled');
CREATE TRIGGER maintenance_fence INSTEAD OF INSERT ON maintenance_ticket BEGIN
    SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket WHERE epoch=NEW.epoch AND release=NEW.release)
        THEN RAISE(ABORT,'maintenance') END;
END;

-- Also fence direct domain SQL, cascades and older in-flight writers.
-- Session expiry, logout, abuse prevention and audit pruning remain possible.
CREATE TRIGGER fence_identity_config_insert BEFORE INSERT ON identity_config
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_identity_config_update BEFORE UPDATE ON identity_config
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_identity_config_delete BEFORE DELETE ON identity_config
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_users_insert BEFORE INSERT ON users
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_users_update BEFORE UPDATE ON users
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_users_delete BEFORE DELETE ON users
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_grants_insert BEFORE INSERT ON grants
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_grants_update BEFORE UPDATE ON grants
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_grants_delete BEFORE DELETE ON grants
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_properties_insert BEFORE INSERT ON ncpa_properties
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_properties_update BEFORE UPDATE ON ncpa_properties
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_properties_delete BEFORE DELETE ON ncpa_properties
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_chunks_insert BEFORE INSERT ON ncpa_chunks
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_chunks_update BEFORE UPDATE ON ncpa_chunks
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_chunks_delete BEFORE DELETE ON ncpa_chunks
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_residents_insert BEFORE INSERT ON ncpa_residents
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_residents_update BEFORE UPDATE ON ncpa_residents
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_residents_delete BEFORE DELETE ON ncpa_residents
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_history_insert BEFORE INSERT ON ncpa_history
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_history_update BEFORE UPDATE ON ncpa_history
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_history_delete BEFORE DELETE ON ncpa_history
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_archive_insert BEFORE INSERT ON ncpa_archive
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_archive_update BEFORE UPDATE ON ncpa_archive
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_archive_delete BEFORE DELETE ON ncpa_archive
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_residence_sequence_insert BEFORE INSERT ON ncpa_residence_sequence
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_residence_sequence_update BEFORE UPDATE ON ncpa_residence_sequence
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_residence_sequence_delete BEFORE DELETE ON ncpa_residence_sequence
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_insert BEFORE INSERT ON herald
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_update BEFORE UPDATE ON herald
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_delete BEFORE DELETE ON herald
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_pending_insert BEFORE INSERT ON herald_pending
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_pending_update BEFORE UPDATE ON herald_pending
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_pending_delete BEFORE DELETE ON herald_pending
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_collectors_insert BEFORE INSERT ON herald_collectors
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_collectors_update BEFORE UPDATE ON herald_collectors
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_collectors_delete BEFORE DELETE ON herald_collectors
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_captures_insert BEFORE INSERT ON herald_captures
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_captures_update BEFORE UPDATE ON herald_captures
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_captures_delete BEFORE DELETE ON herald_captures
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_slots_insert BEFORE INSERT ON herald_slots
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_slots_update BEFORE UPDATE ON herald_slots
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_herald_slots_delete BEFORE DELETE ON herald_slots
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_working_regions_insert BEFORE INSERT ON ncpa_working_regions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_working_regions_update BEFORE UPDATE ON ncpa_working_regions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_working_regions_delete BEFORE DELETE ON ncpa_working_regions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_regions_insert BEFORE INSERT ON ncpa_terrain_regions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_regions_update BEFORE UPDATE ON ncpa_terrain_regions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_regions_delete BEFORE DELETE ON ncpa_terrain_regions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_tiles_insert BEFORE INSERT ON ncpa_terrain_tiles
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_tiles_update BEFORE UPDATE ON ncpa_terrain_tiles
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_tiles_delete BEFORE DELETE ON ncpa_terrain_tiles
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_versions_insert BEFORE INSERT ON ncpa_terrain_versions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_versions_update BEFORE UPDATE ON ncpa_terrain_versions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_versions_delete BEFORE DELETE ON ncpa_terrain_versions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_state_insert BEFORE INSERT ON ncpa_terrain_state
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_state_update BEFORE UPDATE ON ncpa_terrain_state
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_ncpa_terrain_state_delete BEFORE DELETE ON ncpa_terrain_state
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_sessions_insert BEFORE INSERT ON sessions
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_states_insert BEFORE INSERT ON states
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;
CREATE TRIGGER fence_audit_insert BEFORE INSERT ON audit
WHEN NOT EXISTS(SELECT 1 FROM maintenance_ticket) BEGIN SELECT RAISE(ABORT,'maintenance'); END;

CREATE TRIGGER maintenance_reset AFTER UPDATE OF epoch ON maintenance
WHEN NEW.epoch<>OLD.epoch BEGIN
    DELETE FROM sessions;
    DELETE FROM states;
END;
