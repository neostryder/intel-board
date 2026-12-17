INSERT INTO entry_fields_private (entry_id, field, value)
SELECT entry_id, 'tracker-link', value FROM entry_fields_private WHERE field = 'docket-link'
ON CONFLICT(entry_id, field) DO UPDATE SET value = CASE
  WHEN entry_fields_private.value = excluded.value THEN excluded.value
  ELSE entry_fields_private.value || char(10) || excluded.value END;
DELETE FROM entry_fields_private WHERE field = 'docket-link';
