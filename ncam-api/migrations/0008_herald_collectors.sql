-- Additive, closed-by-default transition. Legacy pending absences cannot become
-- one of the two independently verified observations. Preserve baseline/history.
UPDATE herald SET enabled=0,revision=revision+1,
    decision=CASE WHEN quarantine IS NOT NULL THEN 'rejected' ELSE decision END,quarantine=NULL WHERE id=1;
DELETE FROM herald_pending;

CREATE TABLE herald_collectors (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    credential_hash TEXT UNIQUE,
    status TEXT NOT NULL CHECK(status IN ('active','disabled','revoked')),
    revision TEXT NOT NULL,
    created INTEGER NOT NULL,
    changed INTEGER NOT NULL,
    last_success INTEGER,
    last_collected INTEGER,
    CHECK((status='revoked' AND credential_hash IS NULL) OR
          (status<>'revoked' AND credential_hash IS NOT NULL))
) STRICT;

-- Durable idempotency receipts; only the newest row retains the private roster.
-- Receipts are intentionally bounded by the ingestion gate, not silently purged.
CREATE TABLE herald_captures (
    capture_id TEXT PRIMARY KEY NOT NULL,
    collector_id TEXT NOT NULL REFERENCES herald_collectors(id),
    credential_revision TEXT NOT NULL,
    version TEXT NOT NULL,
    collected INTEGER NOT NULL UNIQUE,
    collected_at TEXT,
    received INTEGER NOT NULL,
    fingerprint TEXT NOT NULL,
    member_count INTEGER CHECK(member_count BETWEEN 1 AND 4096),
    online_count INTEGER CHECK(online_count BETWEEN 0 AND member_count),
    roster TEXT CHECK(roster IS NULL OR json_valid(roster)),
    CHECK((roster IS NULL AND collected_at IS NULL AND member_count IS NULL AND online_count IS NULL)
        OR (roster IS NOT NULL AND collected_at IS NOT NULL AND member_count IS NOT NULL AND online_count IS NOT NULL))
) STRICT;

CREATE INDEX herald_latest_material ON herald_captures(collected) WHERE roster IS NOT NULL;

CREATE TRIGGER herald_capture_latest AFTER INSERT ON herald_captures BEGIN
    UPDATE herald_captures SET roster=NULL,collected_at=NULL,member_count=NULL,online_count=NULL WHERE capture_id<>NEW.capture_id AND roster IS NOT NULL;
    UPDATE herald_collectors SET last_success=NEW.received,last_collected=NEW.collected
        WHERE id=NEW.collector_id AND revision=NEW.credential_revision AND status='active';
    SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'collector changed') END;
END;

CREATE TABLE herald_slots (
    slot TEXT PRIMARY KEY NOT NULL,
    capture_id TEXT NOT NULL UNIQUE REFERENCES herald_captures(capture_id),
    processed INTEGER NOT NULL,
    decision TEXT NOT NULL CHECK(decision IN ('accepted','quarantined'))
) STRICT;

-- The slot reservation and accepted-state update are one SQLite transaction.
-- The existing herald_reconcile trigger still owns all municipal changes.
CREATE TRIGGER herald_slot_apply AFTER INSERT ON herald_slots BEGIN
    UPDATE herald SET
        seen=(SELECT collected FROM herald_captures WHERE capture_id=NEW.capture_id),
        fingerprint=(SELECT fingerprint FROM herald_captures WHERE capture_id=NEW.capture_id),
        attempt=NEW.processed,
        decision=NEW.decision,revision=revision+1,
        quarantine=CASE WHEN NEW.decision='quarantined' THEN (
            SELECT json_group_array(name) FROM (
                SELECT lower(json_extract(value,'$.username')) AS name
                FROM herald_captures,json_each(roster) WHERE capture_id=NEW.capture_id ORDER BY name
            )) ELSE NULL END,
        roster=CASE WHEN NEW.decision='accepted' THEN (
            SELECT json_group_array(name) FROM (
                SELECT lower(json_extract(value,'$.username')) AS name
                FROM herald_captures,json_each(roster) WHERE capture_id=NEW.capture_id ORDER BY name
            )) ELSE roster END,
        collected=CASE WHEN NEW.decision='accepted' THEN
            (SELECT collected FROM herald_captures WHERE capture_id=NEW.capture_id) ELSE collected END,
        success=CASE WHEN NEW.decision='accepted' THEN NEW.processed ELSE success END
    WHERE id=1 AND enabled=1;
    SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'sync disabled') END;
END;
