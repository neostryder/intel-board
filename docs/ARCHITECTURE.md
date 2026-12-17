# Architecture

Intel has a native ES module application in `public/`, a request and scheduled handler in `src/worker.ts`, and D1 migrations in `migrations/`. Wrangler bundles Worker TypeScript and serves static assets. The Worker receives all requests before the assets binding so HTML deep links must pass the same interstitial as the home page. Verification styles and fonts are static exceptions.

## Read and write boundaries

The gate resolves the verified identity, service role, public-preview path, and human cookie. The Reader projects the tier and checks relationships before the response uses a record. For example, public entry facts sourced from an owner-only document are excluded. An assessment that requires hidden evidence is excluded, and visible ranks are recomputed over visible scores. Alternate formats use the same projected records. The bot renderer reads a public projection even when a protected record has a valid slug.

Personal data uses the hash of the verified identity's subject. Queries use that user key. The export omits personal state and feed credentials. The scoped submission queue is the owner moderation interface. Error responses use fixed descriptions and never include query text or database error messages.

Writes use table-specific field rules, bound parameters, foreign keys, and a D1 batch. Keys for related records can be resolved from IDs, slugs, or canonical URLs where the API supports aliases. A service idempotency key is scoped to the service common name and protects the transaction that performs the write. The notifier outbox records routing and supersession notifications in the same transaction as the change. A failed delivery remains available for a scheduled retry.

## Signals and scheduling

The signal cron processes bounded pages of entries, sources, series, and recent events. Each page advances a persisted cursor. SQL aggregates compute heat and hit rates per tier and deduplicate sightings by independent source or visible series. Record changes invalidate dependent scores in the same transaction. Reads show a missing score until a page rebuilds it. The job updates recheck events, contradictions, lexical duplicate suggestions, and watch hits. An optional embedder indexes public entry names and summaries in small batches. FTS5 indexes the public projection, and tier-scoped lexical matching verifies a candidate before ranking it. A missing vector service leaves lexical search available.

Owner digests combine candidate arrivals, due rechecks, and change counts. Routing, supersession, digests, and scheduled exports use a durable outbox lease and a stable delivery key. The app matches visible changes against the user's current watch rules without waiting for the next signal tick. The private Atom feed uses stored watch and state activity within its caller scope.

## Theme packs

The Codex tokens live in `public/tokens.css`. Components use foreground, muted, status, accent, fill, line, and type tokens. Light parchment uses `#286937` for the success foreground. The original `#2f7a3f` falls below 4.5:1 on the light page background. The contrast test covers normal, muted, accent, and status text against the background and panel in both palettes. Each style uses the same color roles. The accent override requires 4.5:1 against both visible backgrounds for the active theme.

A theme pack defines a palette with the token names in `tokens.css`, followed by component overrides only where needed. Existing CSS variables handle surface, type, focus, and contrast. User settings switch the frames, vignette, grain, flourish, and motion independently. Native links and buttons expose keyboard focus and semantics. The radar uses a stable hash, fixed ring boundaries, and a list representation. The default follows the operating system's color and motion settings.

## Operating limits

Indexed lookups scope dossiers, previews, account records, and activity to their requested IDs or caller. Collection queries apply SQL visibility and catalog filters before paging, and the Reader loads relationships only for the selected rows. Lexical and hybrid search evaluate eligible text and vectors before projecting the result page. Exact totals, arbitrary substring filters, radar positions, and full snapshots can require work proportional to the eligible catalog. Open Graph cards are self-contained SVG. Some preview clients accept PNG only. The service stores bounded run attachments as text.
