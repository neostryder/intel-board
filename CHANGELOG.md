# Changelog

## 1.0.0

### Added

- [public] The board ships a technology radar, searchable entry table, dossiers, source views, arena rankings, comparisons, and public metadata.
- [signed_in] Accounts can save states, private notes, watches, presets, and submissions, and issue a private Atom feed token.
- [owner] The intake workflow supports runs, candidates, dispositions, needs, fit, proposals, and submission moderation.
- [service] Scoped clients can write through REST and MCP, import a ledger, and export a public or owner snapshot.

### Changed

- [public] The project is released under the MIT License.
- [public] The repository scaffold now runs a native web app and a local Worker with fictional seed data.
- [public] Requests load their own visible records, and collection pages hydrate only their selected entries.
- [owner] Configured external reference fields can appear as private entry chips.

### Fixed

- [public] Both Codex palettes have AA contrast for normal text and status chips on their supported backgrounds.
- [service] Scoped intake clients can append dispositions and route picks to a destination.
- [service] Sweep writes use bounded atomic chunks, keep repeat fingerprints intact, and support numbered report attachments.
- [owner] Run closure and the ledger use recorded proposal attribution and reject late intake.
- [owner] Closed reports can be withdrawn without editing their contents, and bulk decisions stay within the query budget.
- [signed_in] Merging entries preserves personal states, notes, and watch rules on the surviving entry.
- [owner] Merging entries carries arena memberships at their original visibility and keeps assessment history intact.
- [owner] Criteria and proposals support revisions. Historical rankings retain their criteria and ties.
- [owner] Signal computation resumes from persisted cursors, and scheduled deliveries use durable claims and stable keys.
- [signed_in] The activity ribbon matches watch triggers as soon as a visible event is written.
- [public] Source kinds and visible arena membership filter the full result before pagination.
- [owner] Composite workflow collections have stable cursors and detail keys.
- [signed_in] States, notes, and watches can advance past the first page.
- [owner] Record guards validate fit, needs, releases, watch rules, and supersession relationships.
- [service] Submission assessment records one result and supports explicit private drafts. Exact URL deduplication searches the full ledger and the catalog.
- [service] The Git exporter validates the entire snapshot before writing and encodes reserved Windows basenames.
- [service] The Windows keychain provider reads generic credentials through Credential Manager in PowerShell 7.
- [public] Live search retains focus and input, and filter links and saved presets retain repeated values. The radar axes meet non-text contrast in both palettes, and the radar and search palette support arrow-key navigation.
- [public] Changes link to visible entries, source filters apply before paging, and permission failures show an access-denied state.
- [signed_in] Personal collections can page through their records. Dossiers load the current entry's personal data, and My board links watch activity and assessed submissions to their records.
- [owner] Queues and the run ledger use cursors. The fit board counts distinct models per host, and workflow views link needs, reference records, measurement hosts, and unlocks.
- [owner] Owner pages obtain the owner Access cookie through `/auth/owner` and offer a retry link if the owner API still fails.

### Security

- [public] Human verification and tier-scoped projections protect REST, previews, search, and alternate entry representations.
- [owner] Foreign keys, schema validation, write limits, and atomic service transactions guard intake and workflow records.
- [service] Access assertions use separate application audiences, and service writes require replay keys.
- [owner] Source visibility, approved intake, and sign-out enforce their authorization boundaries.
- [owner] New intake entries and reports remain private until a human owner publishes them.
- [public] Rank events are visible only while their assessment and its evidence are visible.
- [public] Stored heat and source rates are invalidated when their visible inputs change.
- [owner] The local runner passes the original development secrets file directly to Wrangler and removes its temporary configuration.
