CREATE TABLE controlled_terms (domain TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (domain, value));

INSERT INTO controlled_terms (domain, value) VALUES ('kind', 'model'), ('kind', 'tool'), ('kind', 'service'), ('kind', 'repo'), ('kind', 'hardware'), ('kind', 'technique'), ('kind', 'design_pattern'), ('kind', 'concept'), ('kind', 'paper'), ('kind', 'release'), ('kind', 'price_change');

INSERT INTO controlled_terms (domain, value) VALUES ('hosting', 'local'), ('hosting', 'hosted'), ('hosting', 'hybrid'), ('hosting', 'n/a');

INSERT INTO controlled_terms (domain, value) VALUES ('license_class', 'open'), ('license_class', 'weights-open'), ('license_class', 'source-available'), ('license_class', 'proprietary'), ('license_class', 'n/a');

INSERT INTO controlled_terms (domain, value) VALUES ('maturity', 'experimental'), ('maturity', 'emerging'), ('maturity', 'stable'), ('maturity', 'mature'), ('maturity', 'fading');

INSERT INTO controlled_terms (domain, value) VALUES ('cost_class', 'free'), ('cost_class', 'low'), ('cost_class', 'medium'), ('cost_class', 'high'), ('cost_class', 'n/a');

INSERT INTO controlled_terms (domain, value) VALUES ('ring', 'adopt'), ('ring', 'trial'), ('ring', 'assess'), ('ring', 'watch'), ('ring', 'hold');

INSERT INTO controlled_terms (domain, value) VALUES ('house_status', 'new'), ('house_status', 'reviewing'), ('house_status', 'adopted'), ('house_status', 'implemented'), ('house_status', 'rejected'), ('house_status', 'superseded'), ('house_status', 'deferred');

INSERT INTO controlled_terms (domain, value) VALUES ('visibility', 'public'), ('visibility', 'signed_in'), ('visibility', 'owner');

INSERT INTO controlled_terms (domain, value) VALUES ('stage', 'candidate'), ('stage', 'tracked'), ('stage', 'archived');

INSERT INTO controlled_terms (domain, value) VALUES ('verification', 'verified'), ('verification', 'vendor_claim'), ('verification', 'unverified');

INSERT INTO controlled_terms (domain, value) VALUES ('source_kind', 'video'), ('source_kind', 'article'), ('source_kind', 'email'), ('source_kind', 'repo'), ('source_kind', 'paper'), ('source_kind', 'post'), ('source_kind', 'digest'), ('source_kind', 'conversation'), ('source_kind', 'other');

INSERT INTO controlled_terms (domain, value) VALUES ('stance', 'positive'), ('stance', 'neutral'), ('stance', 'negative'), ('stance', 'claim');

INSERT INTO controlled_terms (domain, value) VALUES ('lens', 'general'), ('lens', 'stack');

INSERT INTO controlled_terms (domain, value) VALUES ('assessment_status', 'draft'), ('assessment_status', 'published');

INSERT INTO controlled_terms (domain, value) VALUES ('state', 'unseen'), ('state', 'reviewed'), ('state', 'implemented'), ('state', 'rejected'), ('state', 'superseded');

INSERT INTO controlled_terms (domain, value) VALUES ('trigger', 'status'), ('trigger', 'ring'), ('trigger', 'version'), ('trigger', 'rank'), ('trigger', 'new_source'), ('trigger', 'recheck');

INSERT INTO controlled_terms (domain, value) VALUES ('submission_state', 'queued'), ('submission_state', 'flagged'), ('submission_state', 'awaiting_approval'), ('submission_state', 'approved'), ('submission_state', 'declined'), ('submission_state', 'assessed');

INSERT INTO controlled_terms (domain, value) VALUES ('run_kind', 'intake'), ('run_kind', 'sweep'), ('run_kind', 'dream'), ('run_kind', 'exchange'), ('run_kind', 'conversation'), ('run_kind', 'submission');

INSERT INTO controlled_terms (domain, value) VALUES ('run_status', 'open'), ('run_status', 'partial'), ('run_status', 'closed'), ('run_status', 'watching');

INSERT INTO controlled_terms (domain, value) VALUES ('recheck_kind', 'deadline'), ('recheck_kind', 'price'), ('recheck_kind', 'release');

INSERT INTO controlled_terms (domain, value) VALUES ('effort', 'small'), ('effort', 'medium'), ('effort', 'large');

INSERT INTO controlled_terms (domain, value) VALUES ('proposal', 'add_to_catalog'), ('proposal', 'add_provider'), ('proposal', 'install_skill'), ('proposal', 'build_feature'), ('proposal', 'upgrade'), ('proposal', 'watch'), ('proposal', 'other');

INSERT INTO controlled_terms (domain, value) VALUES ('disposition', 'picked'), ('disposition', 'deferred'), ('disposition', 'watching'), ('disposition', 'declined'), ('disposition', 'done');

INSERT INTO controlled_terms (domain, value) VALUES ('fit_tier', 'runs_now'), ('fit_tier', 'runs_with_tricks'), ('fit_tier', 'aspirational');

INSERT INTO controlled_terms (domain, value) VALUES ('basis', 'estimated'), ('basis', 'measured');

INSERT INTO controlled_terms (domain, value) VALUES ('trick_status', 'candidate'), ('trick_status', 'measured'), ('trick_status', 'adopted'), ('trick_status', 'rejected');

INSERT INTO controlled_terms (domain, value) VALUES ('reach_state', 'reached'), ('reach_state', 'partial'), ('reach_state', 'unreached'), ('reach_state', 'blocked');

INSERT INTO controlled_terms (domain, value) VALUES ('modality', 'text'), ('modality', 'image'), ('modality', 'audio'), ('modality', 'video'), ('modality', 'multimodal'), ('modality', 'embedding');

INSERT INTO controlled_terms (domain, value) VALUES ('link_kind', 'official'), ('link_kind', 'repo'), ('link_kind', 'docs'), ('link_kind', 'paper'), ('link_kind', 'pricing');

INSERT INTO controlled_terms (domain, value) VALUES ('series_shape', 'channel'), ('series_shape', 'feed'), ('series_shape', 'newsletter'), ('series_shape', 'mailbox');

CREATE TRIGGER entries_domain_insert BEFORE INSERT ON entries
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'kind' AND value = NEW.kind))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'hosting' AND value = NEW.hosting))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'license_class' AND value = NEW.license_class))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'maturity' AND value = NEW.maturity))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'cost_class' AND value = NEW.cost_class))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'ring' AND value = NEW.ring))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'house_status' AND value = NEW.house_status))
  OR (NEW.recheck_kind IS NOT NULL AND NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'recheck_kind' AND value = NEW.recheck_kind))
  OR (NEW.active_params IS NOT NULL AND (NOT (typeof(NEW.active_params) IN ('integer','real')) OR NEW.active_params < 0))
  OR (NEW.memory_gb IS NOT NULL AND (NOT (typeof(NEW.memory_gb) IN ('integer','real')) OR NEW.memory_gb < 0))
BEGIN
  SELECT RAISE(ABORT, 'Invalid entries record');
END;

CREATE TRIGGER entries_domain_update BEFORE UPDATE OF kind, hosting, license_class, maturity, cost_class, ring, house_status, recheck_kind, active_params, memory_gb ON entries
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'kind' AND value = NEW.kind))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'hosting' AND value = NEW.hosting))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'license_class' AND value = NEW.license_class))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'maturity' AND value = NEW.maturity))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'cost_class' AND value = NEW.cost_class))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'ring' AND value = NEW.ring))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'house_status' AND value = NEW.house_status))
  OR (NEW.recheck_kind IS NOT NULL AND NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'recheck_kind' AND value = NEW.recheck_kind))
  OR (NEW.active_params IS NOT NULL AND (NOT (typeof(NEW.active_params) IN ('integer','real')) OR NEW.active_params < 0))
  OR (NEW.memory_gb IS NOT NULL AND (NOT (typeof(NEW.memory_gb) IN ('integer','real')) OR NEW.memory_gb < 0))
BEGIN
  SELECT RAISE(ABORT, 'Invalid entries record');
END;

CREATE TRIGGER sources_domain_insert BEFORE INSERT ON sources
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'source_kind' AND value = NEW.kind))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'reach_state' AND value = NEW.reach_state))
  OR (NEW.duration_seconds IS NOT NULL AND (NOT (typeof(NEW.duration_seconds) = 'integer') OR NEW.duration_seconds < 0))
  OR (NEW.reliability NOT BETWEEN 0 AND 1)
BEGIN
  SELECT RAISE(ABORT, 'Invalid sources record');
END;

CREATE TRIGGER sources_domain_update BEFORE UPDATE OF kind, reach_state, duration_seconds, reliability ON sources
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'source_kind' AND value = NEW.kind))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'reach_state' AND value = NEW.reach_state))
  OR (NEW.duration_seconds IS NOT NULL AND (NOT (typeof(NEW.duration_seconds) = 'integer') OR NEW.duration_seconds < 0))
  OR (NEW.reliability NOT BETWEEN 0 AND 1)
BEGIN
  SELECT RAISE(ABORT, 'Invalid sources record');
END;

CREATE TRIGGER source_series_domain_insert BEFORE INSERT ON source_series
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'series_shape' AND value = NEW.shape))
  OR (NEW.reliability NOT BETWEEN 0 AND 1)
BEGIN
  SELECT RAISE(ABORT, 'Invalid source series record');
END;

CREATE TRIGGER source_series_domain_update BEFORE UPDATE OF shape, reliability ON source_series
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'series_shape' AND value = NEW.shape))
  OR (NEW.reliability NOT BETWEEN 0 AND 1)
BEGIN
  SELECT RAISE(ABORT, 'Invalid source series record');
END;

CREATE TRIGGER entry_facts_domain_insert BEFORE INSERT ON entry_facts
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'verification' AND value = NEW.verification))
BEGIN
  SELECT RAISE(ABORT, 'Invalid entry facts record');
END;

CREATE TRIGGER entry_facts_domain_update BEFORE UPDATE OF verification ON entry_facts
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'verification' AND value = NEW.verification))
BEGIN
  SELECT RAISE(ABORT, 'Invalid entry facts record');
END;

CREATE TRIGGER entry_links_domain_insert BEFORE INSERT ON entry_links
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'link_kind' AND value = NEW.kind))
BEGIN
  SELECT RAISE(ABORT, 'Invalid entry links record');
END;

CREATE TRIGGER entry_links_domain_update BEFORE UPDATE OF kind ON entry_links
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'link_kind' AND value = NEW.kind))
BEGIN
  SELECT RAISE(ABORT, 'Invalid entry links record');
END;

CREATE TRIGGER source_links_domain_insert BEFORE INSERT ON source_links
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'reach_state' AND value = NEW.reach_state))
BEGIN
  SELECT RAISE(ABORT, 'Invalid source links record');
END;

CREATE TRIGGER source_links_domain_update BEFORE UPDATE OF reach_state ON source_links
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'reach_state' AND value = NEW.reach_state))
BEGIN
  SELECT RAISE(ABORT, 'Invalid source links record');
END;

CREATE TRIGGER sightings_domain_insert BEFORE INSERT ON sightings
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'stance' AND value = NEW.stance))
BEGIN
  SELECT RAISE(ABORT, 'Invalid sightings record');
END;

CREATE TRIGGER sightings_domain_update BEFORE UPDATE OF stance ON sightings
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'stance' AND value = NEW.stance))
BEGIN
  SELECT RAISE(ABORT, 'Invalid sightings record');
END;

CREATE TRIGGER arenas_domain_insert BEFORE INSERT ON arenas
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'lens' AND value = NEW.lens))
BEGIN
  SELECT RAISE(ABORT, 'Invalid arenas record');
END;

CREATE TRIGGER arenas_domain_update BEFORE UPDATE OF lens ON arenas
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'lens' AND value = NEW.lens))
BEGIN
  SELECT RAISE(ABORT, 'Invalid arenas record');
END;

CREATE TRIGGER user_states_domain_insert BEFORE INSERT ON user_states
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'state' AND value = NEW.state))
BEGIN
  SELECT RAISE(ABORT, 'Invalid user states record');
END;

CREATE TRIGGER user_states_domain_update BEFORE UPDATE OF state ON user_states
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'state' AND value = NEW.state))
BEGIN
  SELECT RAISE(ABORT, 'Invalid user states record');
END;

CREATE TRIGGER submissions_domain_insert BEFORE INSERT ON submissions
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'submission_state' AND value = NEW.state))
BEGIN
  SELECT RAISE(ABORT, 'Invalid submissions record');
END;

CREATE TRIGGER submissions_domain_update BEFORE UPDATE OF state ON submissions
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'submission_state' AND value = NEW.state))
BEGIN
  SELECT RAISE(ABORT, 'Invalid submissions record');
END;

CREATE TRIGGER dispositions_domain_insert BEFORE INSERT ON dispositions
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'disposition' AND value = NEW.disposition))
BEGIN
  SELECT RAISE(ABORT, 'Invalid dispositions record');
END;

CREATE TRIGGER dispositions_domain_update BEFORE UPDATE OF disposition ON dispositions
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'disposition' AND value = NEW.disposition))
BEGIN
  SELECT RAISE(ABORT, 'Invalid dispositions record');
END;

CREATE TRIGGER runs_domain_insert BEFORE INSERT ON runs
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'run_status' AND value = NEW.status))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'run_kind' AND value = NEW.kind))
  OR (NEW.number IS NOT NULL AND (NOT (typeof(NEW.number) = 'integer') OR NEW.number <= 0))
BEGIN
  SELECT RAISE(ABORT, 'Invalid runs record');
END;

CREATE TRIGGER runs_domain_update BEFORE UPDATE OF status, kind, number ON runs
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'run_status' AND value = NEW.status))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'run_kind' AND value = NEW.kind))
  OR (NEW.number IS NOT NULL AND (NOT (typeof(NEW.number) = 'integer') OR NEW.number <= 0))
BEGIN
  SELECT RAISE(ABORT, 'Invalid runs record');
END;

CREATE TRIGGER proposals_domain_insert BEFORE INSERT ON proposals
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'proposal' AND value = NEW.disposition))
  OR (NEW.effort IS NOT NULL AND NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'effort' AND value = NEW.effort))
BEGIN
  SELECT RAISE(ABORT, 'Invalid proposals record');
END;

CREATE TRIGGER proposals_domain_update BEFORE UPDATE OF disposition, effort ON proposals
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'proposal' AND value = NEW.disposition))
  OR (NEW.effort IS NOT NULL AND NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'effort' AND value = NEW.effort))
BEGIN
  SELECT RAISE(ABORT, 'Invalid proposals record');
END;

CREATE TRIGGER leverage_domain_insert BEFORE INSERT ON leverage
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'effort' AND value = NEW.effort))
  OR (NEW.need_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM needs WHERE id = NEW.need_id AND destination = NEW.destination))
BEGIN
  SELECT RAISE(ABORT, 'Invalid leverage record');
END;

CREATE TRIGGER leverage_domain_update BEFORE UPDATE OF effort, need_id, destination ON leverage
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'effort' AND value = NEW.effort))
  OR (NEW.need_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM needs WHERE id = NEW.need_id AND destination = NEW.destination))
BEGIN
  SELECT RAISE(ABORT, 'Invalid leverage record');
END;

CREATE TRIGGER host_profiles_domain_insert BEFORE INSERT ON host_profiles
WHEN (NEW.memory_gb IS NOT NULL AND (NOT (typeof(NEW.memory_gb) IN ('integer','real')) OR NEW.memory_gb < 0))
  OR (NEW.accelerator_memory_gb IS NOT NULL AND (NOT (typeof(NEW.accelerator_memory_gb) IN ('integer','real')) OR NEW.accelerator_memory_gb < 0))
BEGIN
  SELECT RAISE(ABORT, 'Invalid host profiles record');
END;

CREATE TRIGGER host_profiles_domain_update BEFORE UPDATE OF memory_gb, accelerator_memory_gb ON host_profiles
WHEN (NEW.memory_gb IS NOT NULL AND (NOT (typeof(NEW.memory_gb) IN ('integer','real')) OR NEW.memory_gb < 0))
  OR (NEW.accelerator_memory_gb IS NOT NULL AND (NOT (typeof(NEW.accelerator_memory_gb) IN ('integer','real')) OR NEW.accelerator_memory_gb < 0))
BEGIN
  SELECT RAISE(ABORT, 'Invalid host profiles record');
END;

CREATE TRIGGER fit_assessments_domain_insert BEFORE INSERT ON fit_assessments
WHEN (NEW.weights_gb IS NOT NULL AND (NOT (typeof(NEW.weights_gb) IN ('integer','real')) OR NEW.weights_gb < 0))
  OR (NEW.kv_gb IS NOT NULL AND (NOT (typeof(NEW.kv_gb) IN ('integer','real')) OR NEW.kv_gb < 0))
  OR (NEW.context IS NOT NULL AND (NOT (typeof(NEW.context) = 'integer') OR NEW.context <= 0))
  OR (NEW.tokens_per_second IS NOT NULL AND (NOT (typeof(NEW.tokens_per_second) IN ('integer','real')) OR NEW.tokens_per_second < 0))
  OR (NEW.peak_memory_gb IS NOT NULL AND (NOT (typeof(NEW.peak_memory_gb) IN ('integer','real')) OR NEW.peak_memory_gb < 0))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'fit_tier' AND value = NEW.tier))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'basis' AND value = NEW.basis))
  OR (NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.entry_id AND kind = 'model'))
  OR (NEW.replaces_entry IS NOT NULL AND (NEW.replaces_entry = NEW.entry_id OR NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.replaces_entry AND kind = 'model')))
  OR (CASE WHEN NOT json_valid(NEW.tricks) THEN 1 WHEN json_type(NEW.tricks) <> 'array' THEN 1 ELSE json_array_length(NEW.tricks) > 32 OR EXISTS (SELECT 1 FROM json_each(NEW.tricks) WHERE type <> 'text' OR length(trim(value)) NOT BETWEEN 1 AND 240) END)
BEGIN
  SELECT RAISE(ABORT, 'Invalid fit assessments record');
END;

CREATE TRIGGER fit_assessments_domain_update BEFORE UPDATE OF weights_gb, kv_gb, context, tokens_per_second, peak_memory_gb, tier, basis, tricks, entry_id, replaces_entry ON fit_assessments
WHEN (NEW.weights_gb IS NOT NULL AND (NOT (typeof(NEW.weights_gb) IN ('integer','real')) OR NEW.weights_gb < 0))
  OR (NEW.kv_gb IS NOT NULL AND (NOT (typeof(NEW.kv_gb) IN ('integer','real')) OR NEW.kv_gb < 0))
  OR (NEW.context IS NOT NULL AND (NOT (typeof(NEW.context) = 'integer') OR NEW.context <= 0))
  OR (NEW.tokens_per_second IS NOT NULL AND (NOT (typeof(NEW.tokens_per_second) IN ('integer','real')) OR NEW.tokens_per_second < 0))
  OR (NEW.peak_memory_gb IS NOT NULL AND (NOT (typeof(NEW.peak_memory_gb) IN ('integer','real')) OR NEW.peak_memory_gb < 0))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'fit_tier' AND value = NEW.tier))
  OR (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'basis' AND value = NEW.basis))
  OR (NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.entry_id AND kind = 'model'))
  OR (NEW.replaces_entry IS NOT NULL AND (NEW.replaces_entry = NEW.entry_id OR NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.replaces_entry AND kind = 'model')))
  OR (CASE WHEN NOT json_valid(NEW.tricks) THEN 1 WHEN json_type(NEW.tricks) <> 'array' THEN 1 ELSE json_array_length(NEW.tricks) > 32 OR EXISTS (SELECT 1 FROM json_each(NEW.tricks) WHERE type <> 'text' OR length(trim(value)) NOT BETWEEN 1 AND 240) END)
BEGIN
  SELECT RAISE(ABORT, 'Invalid fit assessments record');
END;

CREATE TRIGGER tricks_domain_insert BEFORE INSERT ON tricks
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'trick_status' AND value = NEW.trick_status))
  OR (NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.entry_id AND kind IN ('technique','design_pattern')))
BEGIN
  SELECT RAISE(ABORT, 'Invalid tricks record');
END;

CREATE TRIGGER tricks_domain_update BEFORE UPDATE OF entry_id, trick_status ON tricks
WHEN (NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'trick_status' AND value = NEW.trick_status))
  OR (NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.entry_id AND kind IN ('technique','design_pattern')))
BEGIN
  SELECT RAISE(ABORT, 'Invalid tricks record');
END;

CREATE TRIGGER measurements_domain_insert BEFORE INSERT ON measurements
WHEN (NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.entry_id AND kind IN ('technique','design_pattern')))
  OR (typeof(NEW.value) NOT IN ('real','integer') OR (NEW.baseline_value IS NOT NULL AND typeof(NEW.baseline_value) NOT IN ('real','integer')))
BEGIN
  SELECT RAISE(ABORT, 'Invalid measurements record');
END;

CREATE TRIGGER measurements_domain_update BEFORE UPDATE OF entry_id, value, baseline_value ON measurements
WHEN (NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.entry_id AND kind IN ('technique','design_pattern')))
  OR (typeof(NEW.value) NOT IN ('real','integer') OR (NEW.baseline_value IS NOT NULL AND typeof(NEW.baseline_value) NOT IN ('real','integer')))
BEGIN
  SELECT RAISE(ABORT, 'Invalid measurements record');
END;

CREATE TRIGGER unlocks_domain_insert BEFORE INSERT ON unlocks
WHEN (NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.technique_id AND kind IN ('technique','design_pattern')))
  OR (NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.model_id AND kind = 'model'))
BEGIN
  SELECT RAISE(ABORT, 'Invalid unlocks record');
END;

CREATE TRIGGER unlocks_domain_update BEFORE UPDATE OF technique_id, model_id ON unlocks
WHEN (NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.technique_id AND kind IN ('technique','design_pattern')))
  OR (NOT EXISTS (SELECT 1 FROM entries WHERE id = NEW.model_id AND kind = 'model'))
BEGIN
  SELECT RAISE(ABORT, 'Invalid unlocks record');
END;

CREATE TRIGGER watches_domain_insert BEFORE INSERT ON watches
WHEN (CASE WHEN NOT json_valid(NEW.triggers) THEN 1 WHEN json_type(NEW.triggers) <> 'array' THEN 1 ELSE EXISTS (SELECT 1 FROM json_each(NEW.triggers) j WHERE NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'trigger' AND value = j.value)) END)
BEGIN
  SELECT RAISE(ABORT, 'Invalid watches record');
END;

CREATE TRIGGER watches_domain_update BEFORE UPDATE OF triggers ON watches
WHEN (CASE WHEN NOT json_valid(NEW.triggers) THEN 1 WHEN json_type(NEW.triggers) <> 'array' THEN 1 ELSE EXISTS (SELECT 1 FROM json_each(NEW.triggers) j WHERE NOT EXISTS (SELECT 1 FROM controlled_terms WHERE domain = 'trigger' AND value = j.value)) END)
BEGIN
  SELECT RAISE(ABORT, 'Invalid watches record');
END;

CREATE TRIGGER need_destination_update BEFORE UPDATE OF destination ON needs
WHEN NEW.destination <> OLD.destination AND EXISTS (SELECT 1 FROM leverage WHERE need_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'The need has associated leverage');
END;
CREATE TRIGGER entry_kind_dependencies BEFORE UPDATE OF kind ON entries
WHEN OLD.kind <> NEW.kind AND (
  (NEW.kind <> 'model' AND (EXISTS (SELECT 1 FROM fit_assessments WHERE entry_id = OLD.id OR replaces_entry = OLD.id) OR EXISTS (SELECT 1 FROM unlocks WHERE model_id = OLD.id)))
  OR (NEW.kind NOT IN ('technique','design_pattern') AND (EXISTS (SELECT 1 FROM tricks WHERE entry_id = OLD.id) OR EXISTS (SELECT 1 FROM measurements WHERE entry_id = OLD.id) OR EXISTS (SELECT 1 FROM unlocks WHERE technique_id = OLD.id)))
)
BEGIN
  SELECT RAISE(ABORT, 'The entry kind has dependent workflow records');
END;
CREATE TRIGGER assessed_submission_result BEFORE UPDATE OF state, resulting_entry_id ON submissions
WHEN NEW.state = 'assessed' AND (NEW.resulting_entry_id IS NULL OR OLD.state NOT IN ('approved','assessed') OR
  (OLD.state = 'assessed' AND NEW.resulting_entry_id IS NOT OLD.resulting_entry_id))
BEGIN
  SELECT RAISE(ABORT, 'An approved submission requires one result');
END;
CREATE TRIGGER assessment_score_identity BEFORE UPDATE OF assessment_id, entry_id, criterion_id, rank, score ON assessment_scores
BEGIN
  SELECT RAISE(ABORT, 'Scores are immutable');
END;
