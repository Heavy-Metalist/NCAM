-- 0004 already enforces (property_id, username_key) uniqueness.
-- Retain the accepted-roster check inside the assignment transaction.
DROP TRIGGER resident_available;
CREATE TRIGGER resident_membership BEFORE INSERT ON ncpa_residents BEGIN
    SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM guild_members WHERE username_key=NEW.username_key)
        THEN RAISE(ABORT,'resident unavailable') END;
END;
