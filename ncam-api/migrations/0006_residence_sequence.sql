-- The sequence survives renames, reclassification and deletion. Earlier
-- property names could not contain '#', so no existing names need rewriting.
CREATE TABLE ncpa_residence_sequence (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1),
    last_number INTEGER NOT NULL CHECK(last_number BETWEEN 0 AND 9007199254740991)
) STRICT;
INSERT INTO ncpa_residence_sequence VALUES (1,0);

-- Allocation and chunk registration roll back with the enclosing D1 batch.
CREATE TRIGGER ncpa_number_residence AFTER INSERT ON ncpa_properties
WHEN NEW.kind='private' AND NEW.occupied=1
BEGIN
    UPDATE ncpa_residence_sequence SET last_number=last_number+1
    WHERE singleton=1 AND NEW.name='Residence #' || (last_number+1);
    SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'invalid residence number') END;
END;
