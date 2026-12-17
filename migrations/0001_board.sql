PRAGMA foreign_keys = ON;

CREATE TABLE entries (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, kind TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '', body_md TEXT NOT NULL DEFAULT '', hosting TEXT NOT NULL DEFAULT 'n/a',
  license_class TEXT NOT NULL DEFAULT 'n/a', modality TEXT, size_label TEXT, active_params REAL, vendor TEXT,
  maturity TEXT NOT NULL DEFAULT 'emerging', cost_class TEXT NOT NULL DEFAULT 'n/a', ring TEXT NOT NULL DEFAULT 'watch',
  house_status TEXT NOT NULL DEFAULT 'new', superseded_by TEXT REFERENCES entries(id), first_seen TEXT,
  last_checked TEXT, recheck_after TEXT, visibility TEXT NOT NULL DEFAULT 'owner' CHECK (visibility IN ('public','signed_in','owner')),
  stage TEXT NOT NULL DEFAULT 'tracked' CHECK (stage IN ('candidate','tracked','archived')), family TEXT, version TEXT,
  parent_id TEXT REFERENCES entries(id), canonical_url TEXT UNIQUE, memory_gb REAL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE entry_tags (entry_id TEXT NOT NULL REFERENCES entries(id), tag TEXT NOT NULL, PRIMARY KEY (entry_id, tag));
CREATE TABLE entry_links (id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES entries(id), kind TEXT NOT NULL, url TEXT NOT NULL);
CREATE TABLE entry_fields_private (entry_id TEXT NOT NULL REFERENCES entries(id), field TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (entry_id, field));
CREATE TABLE source_series (
  id TEXT PRIMARY KEY, label TEXT NOT NULL, cadence TEXT, reliability REAL NOT NULL DEFAULT 0.5,
  visibility TEXT NOT NULL DEFAULT 'owner' CHECK (visibility IN ('public','signed_in','owner'))
);
CREATE TABLE sources (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, url TEXT UNIQUE, channel_or_author TEXT,
  published_at TEXT, summary TEXT NOT NULL DEFAULT '', reliability_note TEXT, visibility TEXT NOT NULL DEFAULT 'owner'
    CHECK (visibility IN ('public','signed_in','owner')), series_id TEXT REFERENCES source_series(id), duration_seconds INTEGER,
  language TEXT, extraction_method TEXT, reach_state TEXT NOT NULL DEFAULT 'reached', reliability REAL NOT NULL DEFAULT 0.5,
  public_stub TEXT, CHECK (kind NOT IN ('email','conversation') OR visibility = 'owner')
);
CREATE TABLE source_links (id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES sources(id), url TEXT NOT NULL, reach_state TEXT NOT NULL DEFAULT 'unreached');
CREATE TABLE entry_facts (
  id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES entries(id), key TEXT NOT NULL, value TEXT NOT NULL, unit TEXT,
  source_id TEXT REFERENCES sources(id), verification TEXT NOT NULL DEFAULT 'unverified', observed_at TEXT,
  claimed_value TEXT, verified_value TEXT, verified_how TEXT, visibility TEXT NOT NULL DEFAULT 'owner'
    CHECK (visibility IN ('public','signed_in','owner'))
);
CREATE TABLE sightings (
  id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES sources(id), entry_id TEXT NOT NULL REFERENCES entries(id),
  seen_at TEXT NOT NULL, locator TEXT, paraphrase TEXT, stance TEXT NOT NULL DEFAULT 'neutral',
  visibility TEXT NOT NULL DEFAULT 'owner' CHECK (visibility IN ('public','signed_in','owner'))
);
CREATE TABLE arenas (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT, lens TEXT NOT NULL DEFAULT 'general',
  visibility TEXT NOT NULL DEFAULT 'owner' CHECK (visibility IN ('public','signed_in','owner'))
);
CREATE TABLE arena_criteria (id TEXT PRIMARY KEY, arena_id TEXT NOT NULL REFERENCES arenas(id), name TEXT NOT NULL, meaning TEXT, weight REAL NOT NULL CHECK (weight > 0));
CREATE TABLE arena_members (arena_id TEXT NOT NULL REFERENCES arenas(id), entry_id TEXT NOT NULL REFERENCES entries(id), PRIMARY KEY (arena_id, entry_id));
CREATE TABLE assessments (
  id TEXT PRIMARY KEY, arena_id TEXT NOT NULL REFERENCES arenas(id), run_at TEXT NOT NULL, route_label TEXT, ranker_label TEXT,
  stability REAL CHECK (stability BETWEEN 0 AND 1), summary TEXT, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  visibility TEXT NOT NULL DEFAULT 'owner' CHECK (visibility IN ('public','signed_in','owner'))
);
CREATE TABLE assessment_scores (
  assessment_id TEXT NOT NULL REFERENCES assessments(id), entry_id TEXT NOT NULL REFERENCES entries(id),
  criterion_id TEXT NOT NULL REFERENCES arena_criteria(id), score REAL NOT NULL CHECK (score BETWEEN 0 AND 10),
  rank INTEGER NOT NULL CHECK (rank > 0), rationale TEXT, PRIMARY KEY (assessment_id, entry_id, criterion_id)
);
CREATE TABLE assessment_entry_evidence (assessment_id TEXT NOT NULL REFERENCES assessments(id), entry_id TEXT NOT NULL REFERENCES entries(id), PRIMARY KEY (assessment_id, entry_id));
CREATE TABLE assessment_source_evidence (assessment_id TEXT NOT NULL REFERENCES assessments(id), source_id TEXT NOT NULL REFERENCES sources(id), PRIMARY KEY (assessment_id, source_id));
CREATE TABLE supersessions (older TEXT NOT NULL REFERENCES entries(id), newer TEXT NOT NULL REFERENCES entries(id), reason TEXT, decided_at TEXT NOT NULL, PRIMARY KEY (older, newer), CHECK (older <> newer));
CREATE TABLE contradictions (entry_id TEXT NOT NULL REFERENCES entries(id), fact_key TEXT NOT NULL, fact_a TEXT NOT NULL REFERENCES entry_facts(id), fact_b TEXT NOT NULL REFERENCES entry_facts(id), PRIMARY KEY (fact_a, fact_b));
CREATE TABLE users (id TEXT PRIMARY KEY, display_name TEXT, prefs_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, last_visit TEXT);
CREATE TABLE user_states (user_id TEXT NOT NULL REFERENCES users(id), entry_id TEXT NOT NULL REFERENCES entries(id), state TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, entry_id));
CREATE TABLE user_notes (user_id TEXT NOT NULL REFERENCES users(id), entry_id TEXT NOT NULL REFERENCES entries(id), note TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, entry_id));
CREATE TABLE watches (user_id TEXT NOT NULL REFERENCES users(id), entry_id TEXT NOT NULL REFERENCES entries(id), triggers TEXT NOT NULL, PRIMARY KEY (user_id, entry_id));
CREATE TABLE saved_presets (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), scope TEXT NOT NULL, name TEXT NOT NULL, query_json TEXT NOT NULL);
CREATE TABLE feed_tokens (user_id TEXT PRIMARY KEY REFERENCES users(id), secret_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE submissions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), url TEXT, canonical_url TEXT, note TEXT,
  state TEXT NOT NULL DEFAULT 'queued', scan_verdict TEXT, scan_score REAL, duplicate_of TEXT REFERENCES submissions(id),
  decline_reason TEXT, decided_by TEXT, decided_at TEXT, resulting_entry_id TEXT REFERENCES entries(id), created_at TEXT NOT NULL
);
CREATE TABLE events (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, entry_id TEXT REFERENCES entries(id), arena_id TEXT REFERENCES arenas(id),
  source_id TEXT REFERENCES sources(id), actor TEXT, occurred_at TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'owner'
    CHECK (visibility IN ('public','signed_in','owner')), user_id TEXT REFERENCES users(id), detail TEXT
);
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, bucket INTEGER NOT NULL, hits INTEGER NOT NULL);
CREATE TABLE idempotency (actor TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY (actor,key));
CREATE TABLE embeddings (entry_id TEXT NOT NULL REFERENCES entries(id), model TEXT NOT NULL, vector BLOB NOT NULL, PRIMARY KEY (entry_id, model));
CREATE VIRTUAL TABLE entry_fts USING fts5(entry_id UNINDEXED, name, summary, tags, facts, source_titles);
CREATE INDEX events_time ON events(occurred_at, id);
CREATE INDEX sightings_by_entry ON sightings(entry_id, seen_at);
CREATE INDEX facts_by_entry ON entry_facts(entry_id, key);
CREATE INDEX submissions_by_user ON submissions(user_id, created_at);
CREATE INDEX assessments_by_arena ON assessments(arena_id, run_at);
