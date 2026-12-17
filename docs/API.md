# API

The REST prefix is `/api/v1`. [OpenAPI](../schema/openapi.json) describes paths, request bodies, query parameters, and access requirements. JSON writes use `Content-Type: application/json`. Errors use RFC 9457 problem details. A client can send `If-None-Match` on a guest read. Signed-in and service responses are private, and sensitive account responses use `no-store`.

Lists return `items`, `next_cursor`, and `total`. A cursor identifies the last visible item in that result. The next request keeps the same filters and sort. The default limit is 50, and the maximum is 100. Use UTC dates for `since` and rechecks.

## Board reads

| Path | Response |
| --- | --- |
| `/entries`, `/entries/{id}` | Filtered entries or a dossier by slug or ULID. |
| `/radar` | Five ring counts, four quadrant counts, and visible radar position inputs. |
| `/feed`, `/changes` | Visible activity with the linked entry or arena when visible. The `since`, `visit`, and `watch` parameters scope it further. Set `activity=true` to omit write and submission events. |
| `/arenas`, `/arenas/{id}` | Visible arenas with latest published rankings and history. |
| `/compare` | Entry, fact, score, and evidence data for two to four `entries` values. |
| `/sources`, `/sources/{id}`, `/sightings`, `/sightings/{id}` | Visible sources and matching sightings. The source list accepts `kind` before paging and returns visible counts by kind. Source detail includes visible mentioned entries. |
| `/search` | Lexical entry matches, optional semantic ranking, matching arenas, and sources. |
| `/vocab`, `/stats` | Controlled terms and visible counts. |
| `/reports`, `/reports/{id}` | Run attachments that have an explicit public or signed-in visibility. The response omits the private run record. |

Entry filters include `kind`, `ring`, `status`, `hosting`, `license`, `maturity`, `cost`, `tag`, `arena`, `q`, `modality`, `vendor`, `size`, `quadrant`, `stage`, `due`, and `memory_max`. Repeat tags to require all of them. The comma-separated `include_terms` and `exclude_terms` filters run over visible searchable fields. Use `sort=-updated_at` for descending order and `fields=name,slug,ring` for a smaller entry projection. The projection always includes `id`.

## Account and owner paths

The signed-in `/me` resource reads and patches preferences and the last visit. `/me/states/{entry}`, `/me/notes/{entry}`, and `/me/watches/{entry}` accept PUT and DELETE. Their collections use GET and accept an `entry` ID to filter before paging. `/me/presets` accepts GET and POST, and `/me/presets/{id}` accepts DELETE. `/me/submissions` creates and reads personal submissions and accepts a `state` filter on GET. `GET /me/submissions/{id}` returns a page with the matching submission if it belongs to the caller. `/me/submission-cap` reports how many submissions the user has used today. `POST /me/feed-token` returns a new token once and revokes the previous one. `/me/feed.atom?token=...` uses the token as a bearer credential. Feed clients should keep that URL private.

The owner namespace edits entries, facts, arenas, sources, sightings, and private fields. It provides run detail, candidate triage, a watch list, bulk decisions, proposals, needs, fit, and technique records. Owners approve or decline `/owner/submissions/{id}` and publish or retract `/owner/assessments/{id}`. `/owner/supersede/{id}` records the newer entry. `/owner/merge/{id}` archives a duplicate and transfers compatible evidence. It keeps both IDs and the supersession trail.

`/owner/submissions?pending=true` filters for queued, flagged, and awaiting-approval submissions before paging. Run list rows include entry, source, and linked proposal counts. Proposal counts follow the run's entry associations. Needs list rows include linked entries and accept a `status` filter. Fit assessment rows include their linked entry. Owner dossiers include direct and proposal-linked references, measurement host labels, and links to unlocked models.

## Service paths

The `ingest` role can write records under `/svc`. The `reader` role can read scoped changes. The `exporter` role can pull a public or owner export. Send a stable `Idempotency-Key` per logical write and use a new key if the body changes. A repeat returns the original result, and an unrelated reuse returns 409. Entries upsert by slug, canonical URL, or a previously seen fingerprint. Sources upsert by canonical URL. Response records identify whether the operation created or updated an item.

| Path | Operation |
| --- | --- |
| `POST /svc/runs`, `PATCH /svc/runs/{id}` | Open, annotate, or close a run. A run closes after every item has a terminal decision, a dated watch, or a pick with a routed proposal. |
| `POST /svc/batch` | Atomically upsert up to 80 records, with up to 40 records per collection. The body can carry a shared `run_id`. |
| `POST /svc/entries`, `/svc/facts`, `/svc/links` | Upsert entries and write facts or links. |
| `POST /svc/sources`, `/svc/source-series`, `/svc/source-links`, `/svc/sightings` | Maintain source records and attach evidence. |
| `POST /svc/arenas`, `/svc/criteria`, `/svc/members`, `/svc/assessments` | Upsert arenas, define criteria and members, or append a draft evaluation. |
| `POST /svc/reports`, `/svc/host-profiles`, `/svc/fit`, `/svc/tricks`, `/svc/measurements`, `/svc/unlocks` | Save owner research records and attachments. |
| `PATCH /svc/rechecks/{id}` | Set or clear a recheck date. |
| `GET /svc/pending-submissions`, `POST /svc/assessed/{id}` | Read owner-approved submissions and link them to assessed entries. The optional `run_id` records the assessment in the run ledger. |
| `GET /svc/carryover`, `/svc/seen`, `/svc/supersession-candidates`, `/svc/dispositions` | Read undecided work, passed triggers, fingerprint matches, replacement suggestions, and choice history. |
| `GET /svc/changes`, `/svc/export` | Read current changes or retrieve the versioned export. `tier=public` returns the publication-safe file set. |

A batch can resolve missing entry and source IDs using `entry_slug` and `source_url` after processing the entry and source collections. Request field names and enums appear in OpenAPI. This is a small sample batch.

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

`POST /mcp` accepts stateless Streamable HTTP JSON-RPC and returns JSON. Clients can call `initialize`, `ping`, `tools/list`, and `tools/call`. The read tools are `search_entries`, `get_entry`, `list_arenas`, `get_arena`, `compare`, and `recent_changes`. The ingest service can also call `upsert_entry`, `add_sighting`, `post_assessment`, `list_pending_submissions`, and `mark_submission_assessed`. Trusted browser origins are limited to the site's origin.

The `/e/{slug}.json` and `/e/{slug}.md` representations use caller visibility. Public previews include entry JSON-LD, `/og/{slug}.svg`, and `/sitemap.xml`. `/llms.txt` and `/llms-full.txt` are discovery guides. The human verification endpoint accepts a form with a `cf-turnstile-response` token and a same-origin `next` path.
