ALTER TABLE arena_members ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','signed_in','owner'));
CREATE INDEX arena_members_by_entry ON arena_members(entry_id, arena_id);
CREATE INDEX user_states_by_entry ON user_states(entry_id, user_id);
CREATE INDEX user_notes_by_entry ON user_notes(entry_id, user_id);
CREATE INDEX watches_by_entry ON watches(entry_id, user_id);
