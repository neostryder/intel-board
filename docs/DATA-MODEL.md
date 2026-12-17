# Data model

D1 stores the board in SQLite. Text record IDs use ULIDs, timestamps use UTC ISO 8601, and foreign keys are enabled. The `users` identifier is the SHA-256 hash of the verified Access subject. User email addresses are resolved from signed claims for authorization, and the database does not store them.

## Board records

| Records | Role |
| --- | --- |
| `entries`, `entry_tags`, `entry_links` | Catalog data, free kebab-case tags, documentation links, and canonical entry URLs. |
| `entry_facts`, `entry_fields_private` | Visibility-scoped verified, vendor-claimed, and unverified facts, plus owner-only fields in a separate table. |
| `sources`, `source_series`, `source_links`, `sightings` | Sources, publisher series, unreached links, and entry sightings with locators and paraphrases. |
| `arenas`, `arena_criteria`, `arena_members` | Assessment scopes, weighted criteria, and member entries. |
| `assessments`, `assessment_scores`, evidence joins | Append-only evaluation runs with 0 to 10 scores, criterion snapshots, and publication state. Ranking activity links to the published assessment and is filtered with its evidence. |
| `supersessions`, `contradictions` | Replacement edges and pairs of claims with different evidence or values. |

Entry kinds include releases, price changes, services, repositories, papers, and hardware. A release requires a non-release parent and inherits its effective tier. Candidates are limited to the owner tier, and archived entries remain available to owners. Email, conversation, newsletter, and mailbox sources use owner visibility. A separate public stub can carry an explicitly generalized description. Private source references also restrict connected facts and sightings.

Arena membership has its own visibility floor. A transferred membership retains the restrictions of the original membership and entry. Assessment scores, published rank events, and supersession history retain their original IDs.

The vocabulary is stored in `schema/vocab.json` and re-exported by `src/vocab.ts`. The public export and API schemas describe stable wire formats separately from physical table layouts.

## Users and operations

`user_states`, `user_notes`, `watches`, `saved_presets`, `feed_tokens`, and `submissions` use user keys. Feed tokens are stored as hashes. The submission queue keeps reviewer decisions, scanner verdicts, indexed exact URL duplicates, and resulting entries. The assessor can link a signed-in-visible result or create a private candidate draft. The rate limit and idempotency tables protect write traffic.

`events` records attributed activity. `watch_hits` binds a change to interested users. `kv` stores cursors and digest markers. `entry_fts` and `embeddings` are derived indexes. `entry_signals`, `source_signals`, `series_signals`, and `duplicate_suggestions` are scheduled projections.

## Intake and workflow

`runs` has an immutable identifier and a unique display number. `run_entries` and `run_sources` link records with optional locators. Database guards evaluate run closure and stop late intake in the same transaction as writes. `run_reports` stores synthesis, candidate tables, and other attachments. `run_report_chunks` stores numbered parts, which are projected in order only when complete. `seen` gives a stable fingerprint to each harvested item and prevents duplicates in a sweep.

`needs`, `entry_needs`, and `leverage` connect findings to destinations and open problems. `proposals` and `external_refs` record where a finding is routed. `proposal_runs` attributes a route to its originating run. Old proposals have no attribution unless someone routes them in a named run. `dispositions` records append-only choices and scheduled watch triggers. `notifier_queue` stores retryable delivery records.

`host_profiles` and `fit_assessments` capture private measurements, estimated memory, engine details, and model fit. `tricks`, `measurements`, and `unlocks` record technique status, baselines, recipes, and unlock relationships. Public dossier memory chips round up visible, verified GB or GiB memory facts to a supported size class. A merge keeps saved personal records at the surviving ID when the user has no existing record there. Conflicting personal and workflow records and historical decisions remain on the archived ID. The merge transfers arena membership when the surviving entry is at least as restricted as the archived entry.
