-- Service records stored the Access client ID as the actor. Replace it with a label.
-- Dispositions are append-only and only owner sessions write them, so they are left alone.
UPDATE events SET actor = 'svc:legacy' WHERE actor LIKE '%.access';
UPDATE idempotency SET actor = 'svc:legacy' WHERE actor LIKE '%.access';
