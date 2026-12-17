# API

The REST prefix is `/api/v1`. [OpenAPI](../schema/openapi.json) describes paths, request bodies, query parameters, and access requirements. JSON writes use `Content-Type: application/json`. Errors use RFC 9457 problem details. A client can send `If-None-Match` on a guest read. Signed-in and service responses are private, and sensitive account responses use `no-store`.

Lists return `items`, `next_cursor`, and `total`. A cursor identifies the last visible item in that result. The next request keeps the same filters and sort. The default limit is 50, and the maximum is 100. Use UTC dates for `since` and rechecks.

Owner collections with composite keys return a `key` for each item. For example, `/owner/run_entries/{id}` accepts the returned `key` in the `{id}` position. Clients treat this key and page cursors as opaque values. The owner `run_entries`, `run_sources`, and `run_reports` collections accept `run_id` to page one run's records. The run ledger includes `entry_count`, `source_count`, and `proposals_routed` for each run. Proposal counts use recorded run attribution. Personal states, notes, and watches use the visible entry identifier as their cursor key.

## Board reads

| Path | Response |
| --- | --- |
| `/entries`, `/entries/{id}` | Filtered entries or a dossier by slug or ULID. |
| `/radar` | Five ring counts, four quadrant counts, and visible radar position inputs. |
| `/feed`, `/changes` | Visible activity with the linked entry or arena when visible. The `since`, `visit`, and `watch` parameters scope it further. Set `activity=true` to omit write and submission events. |
| `/arenas`, `/arenas/{id}` | Visible arenas with latest published rankings and history. |
| `/compare` | Entry, fact, score, and evidence data for two to four `entries` values. |
| `/sources`, `/sources/{id}`, `/sightings`, `/sightings/{id}` | Visible sources and matching sightings. The source list accepts `kind` before paging and returns visible counts by kind. Source detail includes the visible entry label and summary on each sighting. |
| `/search` | Lexical entry matches, optional semantic ranking, matching arenas, and sources. |
| `/vocab`, `/stats` | Controlled terms and visible counts. |
| `/reports`, `/reports/{id}` | Run attachments that have an explicit public or signed-in visibility. The response omits the private run record. |

Source detail sightings include `entry_slug` and `entry_name` for the visible entry.

Entry filters include `kind`, `ring`, `status`, `hosting`, `license`, `maturity`, `cost`, `tag`, `arena`, `q`, `modality`, `vendor`, `size`, `quadrant`, `stage`, `due`, and `memory_max`. `arena` matches visible membership, and `due=true` matches rechecks whose date has passed without a newer check. Repeat tags to require all of them. The comma-separated `include_terms` and `exclude_terms` filters run over visible searchable fields. Use `sort=-updated_at` for descending order and `fields=name,slug,ring` for a smaller entry projection. The projection always includes `id`. The sources list accepts one or more `kind` parameters before pagination.

## Account and owner paths

The signed-in `/me` resource reads and patches preferences and the last visit. `/me/states/{entry}`, `/me/notes/{entry}`, and `/me/watches/{entry}` accept PUT and DELETE. Their collections use GET and accept an `entry` ID to filter before paging. `/me/presets` accepts GET and POST, and `/me/presets/{id}` accepts DELETE. `/me/submissions` creates and reads personal submissions and accepts a `state` filter on GET. `GET /me/submissions/{id}` returns a page with the matching submission if it belongs to the caller. `/me/submission-cap` reports how many submissions the user has used today. `POST /me/feed-token` returns a new token once and revokes the previous one. `/me/feed.atom?token=...` uses the token as a bearer credential. Feed clients should keep that URL private.

The owner namespace edits entries, facts, arenas, sources, sightings, and private fields. It provides run detail, candidate triage, a watch list, bulk decisions, proposals, needs, fit, and technique records. Owners approve or decline `/owner/submissions/{id}` and publish or retract `/owner/assessments/{id}`. `POST /owner/route` routes a proposal, and `PATCH /owner/route/{id}` revises a proposal in place. `/owner/supersede/{id}` records the newer entry. `/owner/merge/{id}` archives a duplicate and transfers compatible evidence, arena memberships, and personal records in one transaction. The merge retains the most advanced state for each user, uses the newer timestamp for states at the same level, joins distinct notes with a marker, and combines watch triggers. Both entry IDs, historical assessments, and the supersession trail remain available to owners.

Owners can save a private external reference through `/owner/private-fields/{id}` using a kind from `EXTERNAL_REFERENCE_KINDS`, such as `tracker-link` or `issue-link`. Values from those fields and `host-fit` carry `chip: true` on owner entry responses. Other permitted private fields use `PRIVATE_FIELDS` and appear in the owner dossier's private field list.

`/owner/submissions?pending=true` filters for queued, flagged, and awaiting-approval submissions before paging. Needs list rows include linked entries and accept a `status` filter. Fit assessment rows include their linked entry. Owner dossiers include direct and proposal-linked references, measurement host labels, and links to unlocked models.

## Service paths

The `ingest` role can write records under `/svc`. The `reader` role can read scoped changes. The `exporter` role can pull a public or owner export. Every service write requires a stable `Idempotency-Key` of up to 128 printable ASCII characters without spaces. The database retains each successful key and result under the service identity. A repeat with the original method, path, and JSON body serialization returns the original result. Changing one of those inputs under the same key returns 409. Entries upsert by slug, canonical URL, or a previously seen fingerprint. Sources upsert by canonical URL. Response records identify whether the operation created or updated an item.

| Path | Operation |
| --- | --- |
| `POST /svc/runs`, `PATCH /svc/runs/{id}`, `GET /svc/runs?number=...` | Open, annotate, close, or look up a run. A run closes when every item is declined, watching with a date, or picked or done with a proposal routed in that run. A closed run rejects new records and attachments. |
| `POST /svc/batch` | Atomically upsert up to three records per request. The body can carry a shared `run_id`. Submit each sweep chunk with its own stable idempotency key. |
| `POST /svc/entries`, `/svc/facts`, `/svc/links` | Upsert entries and write facts or links. |
| `POST /svc/sources`, `/svc/source-series`, `/svc/source-links`, `/svc/sightings` | Maintain source records and attach evidence. |
| `POST /svc/arenas`, `/svc/criteria`, `/svc/members`, `/svc/assessments` | Upsert arenas and criteria, define members, or append a draft evaluation. Criteria upsert by arena and name. `PATCH /svc/criteria/{id}` can rename a criterion. Scores for one entry share one rank, and two entries can tie. |
| `POST /svc/reports`, `/svc/host-profiles`, `/svc/fit`, `/svc/tricks`, `/svc/measurements`, `/svc/unlocks` | Save owner research records and attachments. |
| `POST /svc/report-chunks/{id}` | Upload one numbered part to a chunked report. Each part is immutable and limited to 40,000 UTF-8 bytes. |
| `PATCH /svc/rechecks/{id}` | Set or clear a recheck date, with an optional `recheck_kind` of `deadline`, `price`, or `release`. |
| `GET /svc/pending-submissions`, `POST /svc/assessed/{id}` | Read owner-approved material and assess it using a signed-in-visible `resulting_entry_id` or a `draft` with a new entry identity. A draft starts as an owner-only candidate. The optional `run_id` records the assessment in the run ledger. |
| `GET /svc/carryover`, `/svc/seen`, `/svc/supersession-candidates`, `/svc/dispositions` | Read undecided work, passed triggers, fingerprint matches, replacement suggestions, and choice history. |
| `POST /svc/dispositions` | Append a decision with `entry_id` and an optional `disposition` of `picked`, `deferred`, `watching`, or `done`. The default is `watching`. A pick can include a `proposal` with a `destination` and proposal `disposition` such as `build_feature`. The optional `run_id` records the decision and proposal in the run. The ingest role gets 403 for `declined`. |
| `GET /svc/changes`, `/svc/export` | Read current changes or retrieve the versioned export. `tier=public` returns the publication-safe file set. |

Supersession suggestions accept `run_id` to compare findings from that run against active tracked entries. Entries and releases inherit restrictions from their related records. A release requires a non-release parent, and supersession pointers are set through the owner action.

A batch can resolve missing entry and source IDs using `entry_slug` and `source_url` after processing the entry and source collections. Every new ingest entry starts as an owner-only candidate. A human owner can promote it through `/owner/triage/{id}`. Known fingerprints return `action: already_seen` and can attach the existing ID to a run. The original record stays intact. A new ingest report starts at owner visibility. An owner can share an open run's report through `/owner/run_reports/{id}`. A chunked report starts with `body: ""` and `parts` between 1 and 16. The parts use indexes starting at 1 and can be uploaded while the report is private. The assembled report is visible after every part arrives. Large collections can use multiple chunked reports. After closure, a human owner can restrict an existing report's visibility. Request field names and enums appear in OpenAPI. This is a small sample batch.

```json
{
  "entries": [
    { "slug": "sample-index", "name": "Sample Index", "kind": "repo", "stage": "candidate", "fingerprint": "sample-index" }
  ],
  "sources": [
    { "kind": "article", "title": "Sample article", "url": "https://example.com/article" }
  ],
  "sightings": [
    { "entry_slug": "sample-index", "source_url": "https://example.com/article", "locator": "Section 2", "stance": "claim" }
  ]
}
```

## MCP and alternate representations

`POST /mcp` accepts stateless Streamable HTTP JSON-RPC for human readers. Service clients use `POST /api/v1/svc/mcp` with their Access service credentials. Both paths support `initialize`, `ping`, `tools/list`, and `tools/call`. The read tools are `search_entries`, `get_entry`, `list_arenas`, `get_arena`, `compare`, and `recent_changes`. The ingest service can also call `upsert_entry`, `add_sighting`, `post_assessment`, `list_pending_submissions`, and `mark_submission_assessed`. Write calls require `Idempotency-Key` on the HTTP request. Trusted browser origins are limited to the site's origin.

The `/e/{slug}.json` and `/e/{slug}.md` representations use caller visibility. Public previews include entry JSON-LD, `/og/{slug}.svg`, and `/sitemap.xml`. `/llms.txt` and `/llms-full.txt` are discovery guides. The human verification endpoint accepts a form with a `cf-turnstile-response` token and a same-origin `next` path.
