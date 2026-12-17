CREATE TABLE runs (id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, kind TEXT NOT NULL, started_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', summary TEXT, notes TEXT, outbox_ref TEXT);
CREATE TABLE run_sources (run_id TEXT NOT NULL REFERENCES runs(id), source_id TEXT NOT NULL REFERENCES sources(id), locator TEXT, PRIMARY KEY (run_id, source_id));
CREATE TABLE run_entries (run_id TEXT NOT NULL REFERENCES runs(id), entry_id TEXT NOT NULL REFERENCES entries(id), locator TEXT, PRIMARY KEY (run_id, entry_id));
CREATE TABLE run_reports (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), kind TEXT NOT NULL, body TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'owner' CHECK (visibility IN ('public','signed_in','owner')));
CREATE TABLE seen (fingerprint TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES entries(id), first_seen TEXT NOT NULL);
CREATE TABLE needs (id TEXT PRIMARY KEY, destination TEXT NOT NULL, title TEXT NOT NULL, source_ref TEXT, kind_of_find TEXT, status TEXT NOT NULL DEFAULT 'open', priority_hint TEXT, last_confirmed TEXT);
CREATE TABLE entry_needs (entry_id TEXT NOT NULL REFERENCES entries(id), need_id TEXT NOT NULL REFERENCES needs(id), PRIMARY KEY (entry_id, need_id));
CREATE TABLE leverage (id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES entries(id), destination TEXT NOT NULL, need_id TEXT REFERENCES needs(id), note TEXT NOT NULL, effort TEXT NOT NULL, risk TEXT, what_would_change_the_call TEXT);
CREATE TABLE proposals (id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES entries(id), destination TEXT NOT NULL, disposition TEXT NOT NULL, effort TEXT, risk TEXT, what_would_change_the_call TEXT, UNIQUE (entry_id, destination));
CREATE TABLE external_refs (id TEXT PRIMARY KEY, entry_id TEXT REFERENCES entries(id), proposal_id TEXT REFERENCES proposals(id), system TEXT NOT NULL, external_id TEXT NOT NULL, url TEXT, state TEXT, CHECK ((entry_id IS NULL) <> (proposal_id IS NULL)));
CREATE TABLE dispositions (id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES entries(id), disposition TEXT NOT NULL, reason TEXT, decided_by TEXT NOT NULL, decided_at TEXT NOT NULL, trigger_at TEXT, trigger_kind TEXT);
CREATE INDEX dispositions_latest ON dispositions(entry_id, decided_at DESC, id DESC);
CREATE TABLE host_profiles (id TEXT PRIMARY KEY, label TEXT NOT NULL, kind TEXT, memory_gb REAL, accelerator_memory_gb REAL, notes TEXT);
CREATE TABLE fit_assessments (
  id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES entries(id), host_profile_id TEXT NOT NULL REFERENCES host_profiles(id),
  tier TEXT NOT NULL, quant TEXT, weights_gb REAL, kv_gb REAL, context INTEGER, basis TEXT NOT NULL, tokens_per_second REAL,
  peak_memory_gb REAL, engine TEXT, tricks TEXT NOT NULL DEFAULT '[]', job_it_would_do TEXT, replaces_entry TEXT REFERENCES entries(id), assessed_at TEXT NOT NULL
);
CREATE TABLE tricks (
  entry_id TEXT PRIMARY KEY REFERENCES entries(id), trick_status TEXT NOT NULL, engine TEXT, flag TEXT,
  claimed_gain TEXT, source_id TEXT REFERENCES sources(id), recipe TEXT
);
CREATE TABLE measurements (id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES entries(id), host_profile_id TEXT NOT NULL REFERENCES host_profiles(id), metric TEXT NOT NULL, value REAL NOT NULL, baseline_value REAL, measured_at TEXT NOT NULL);
CREATE TABLE unlocks (technique_id TEXT NOT NULL REFERENCES entries(id), model_id TEXT NOT NULL REFERENCES entries(id), PRIMARY KEY (technique_id, model_id));
CREATE TABLE watch_hits (user_id TEXT NOT NULL REFERENCES users(id), event_id TEXT NOT NULL REFERENCES events(id), PRIMARY KEY (user_id, event_id));
CREATE TABLE entry_signals (entry_id TEXT PRIMARY KEY REFERENCES entries(id), heat_public REAL NOT NULL, heat_signed_in REAL NOT NULL, heat_owner REAL NOT NULL, stale INTEGER NOT NULL DEFAULT 0);
CREATE TABLE source_signals (source_id TEXT PRIMARY KEY REFERENCES sources(id), hit_public REAL, hit_signed_in REAL, hit_owner REAL);
CREATE TABLE series_signals (series_id TEXT PRIMARY KEY REFERENCES source_series(id), hit_public REAL, hit_signed_in REAL, hit_owner REAL);
CREATE TABLE duplicate_suggestions (entry_id TEXT NOT NULL REFERENCES entries(id), other_id TEXT NOT NULL REFERENCES entries(id), score REAL NOT NULL, PRIMARY KEY (entry_id, other_id));
CREATE TABLE notifier_queue (id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL, delivered_at TEXT);
