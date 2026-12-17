# Changelog

## 1.0.0

### Added

- [public] The board ships a technology radar, searchable entry table, dossiers, source views, arena rankings, comparisons, and public metadata.
- [signed_in] Accounts can save states, private notes, watches, presets, and submissions, and issue a private Atom feed token.
- [owner] The intake workflow supports runs, candidates, dispositions, needs, fit, proposals, and submission moderation.
- [service] Scoped clients can write through REST and MCP, import a ledger, and export a public or owner snapshot.

### Changed

- [public] The repository scaffold now runs a native web app and a local Worker with fictional seed data.

### Fixed

- [public] Both Codex palettes have AA contrast for normal text and status chips on their supported backgrounds.
- [public] Live search retains focus and input, and filter links and saved presets retain repeated values. The radar axes meet non-text contrast in both palettes, and the radar and search palette support arrow-key navigation.
- [public] Changes link to visible entries, source filters apply before paging, and permission failures show an access-denied state.
- [signed_in] Personal collections can page through their records. Dossiers load the current entry's personal data, and My board links watch activity and assessed submissions to their records.
- [owner] Queues and the run ledger use cursors. The fit board counts distinct models per host, and workflow views link needs, reference records, measurement hosts, and unlocks.

### Security

- [public] Human verification and tier-scoped projections protect REST, previews, search, and alternate entry representations.
- [owner] Foreign keys, schema validation, write limits, and atomic service transactions guard intake and workflow records.
