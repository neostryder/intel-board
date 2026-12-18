-- Service records stored the Access client ID as the actor. Replace it with a label.
UPDATE events SET actor = 'svc:legacy' WHERE actor LIKE '%.access';
UPDATE dispositions SET decided_by = 'svc:legacy' WHERE decided_by LIKE '%.access';
UPDATE idempotency SET actor = 'svc:legacy' WHERE actor LIKE '%.access';
