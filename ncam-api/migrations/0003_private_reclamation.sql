-- Reserved for verified departures. Normal edits cannot set or clear this hold.
ALTER TABLE ncpa_properties ADD COLUMN reclamation_required INTEGER NOT NULL DEFAULT 0
    CHECK (reclamation_required IN (0,1) AND
           (reclamation_required=0 OR (kind='private' AND occupied=0)));
