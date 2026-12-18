# Intel

Intel is a technology and idea tracker. It records entries, sources, evidence, assessments, and changes in a board that supports both public browsing and private research.

![Intel shows the four radar quadrants and five adoption rings in the dark decorative theme.](docs/screenshots/desktop-dark-decorative-radar.png)

## Features

- The radar and results table expose filters, saved searches, entry dossiers, source timelines, and arena comparisons.
- Signed-in users can maintain personal states, notes, watches, and a private Atom feed.
- Owners can review submissions, triage candidates, maintain run ledgers, link needs, route proposals, and record hardware fit.
- Intake clients use scoped service APIs, MCP tools, and versioned JSON exports. The public export contains only public records.
- The UI offers keyboard search and shortcuts, light and dark themes, Simple and Decorative styles with separate effect switches, accent presets, reduced motion, a print layout for dossiers, and local fonts.

## Local quick start

The project requires Node.js 24 or newer, pnpm, and Git. The commands run from a checkout with no Cloudflare account.

```sh
pnpm install
pnpm run seed:local
pnpm run dev
```

The Worker prints its local URL. The browser opens the verification page on the first visit. The local default accepts the verification button without an external request. The seed command is optional and uses fictional sample records.

The development Worker listens on loopback. The optional `INTEL_LOCAL_PORT` uses an unprivileged port. The optional `INTEL_LOCAL_STATE` chooses where the local database persists. The port and state settings should match between commands. The default state directory is `local-state` beside the per-user CLI configuration.

Local clients can set `X-Intel-Dev-User` to a fixture subject and `X-Intel-Dev-Email` to `owner@example.com` for an owner session. The service adapter accepts `X-Intel-Dev-Service: seed` for ingest and `X-Intel-Dev-Service: backup` for export. These examples apply only to the loopback Worker. A browser that needs to exercise a local signed-in page can use an automation context with those headers. Verified guest browsing works with a regular browser.

## Configuration

The Worker reads Wrangler variables and Worker secrets with defaults for optional settings. The local runner accepts an optional `.dev.vars` file. CLI tools read flags, environment variables, the platform's per-user config file, and defaults in that order.

| Setting | Purpose |
| --- | --- |
| `SITE_NAME`, `SITE_ORIGIN` | Site label and canonical origin. |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_SIGN_IN_AUD`, `ACCESS_OWNER_AUD`, `ACCESS_SERVICE_AUD` | Team JWKS host and distinct Access application audiences. |
| `OWNER_EMAILS`, `SERVICE_TOKENS` | Owner email allowlist and JSON service common-name-to-role map. |
| `HUMAN_CHECK`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` | Verification adapter and widget credentials. |
| `HUMAN_COOKIE_SECRET`, `HUMAN_TTL_HOURS` | Signing secret and lifetime. The default lifetime is 12 hours. |
| `BOT_UA_ALLOWLIST`, `TRUSTED_BOT_HEADER` | Optional rules for public previews. |
| `DAILY_SUBMISSION_CAP` | UTC daily cap for each user. The default is five. |
| `EMBEDDER_URL`, `EMBEDDER_MODEL`, `SCANNER_URL` | Optional vector and scan adapters. The remote scanner requires `SCANNER=http` and `SCANNER_PREAPPROVAL_POLICY=non-model`. |
| `NOTIFY_WEBHOOK_URL`, `NOTIFY_WEBHOOK_SECRET` | Optional webhook and HMAC signing secret. |
| `EXPORTER`, `EXPORT_WEBHOOK_URL`, `EXPORT_WEBHOOK_SECRET`, `EXPORT_TIER` | Optional scheduled push export. Push uses the public tier by default. |
| `PRIVATE_FIELDS`, `EXTERNAL_REFERENCE_KINDS`, `KIND_QUADRANTS` | Comma-separated private field names and external reference kinds, plus an optional JSON kind-to-quadrant map. External references default to `tracker-link`. |
| `INTEL_CONFIG`, `INTEL_ACCESS_TOKEN` | Alternate CLI config path and service credential. |
| `INTEL_LOCAL_PORT`, `INTEL_LOCAL_STATE` | Local loopback port and database storage directory. |

Local Turnstile tests can set `HUMAN_CHECK=turnstile`. The published test site key `1x00000000000000000000AA` and test secret `1x0000000000000000000000000000000AA` always pass. The test site key `2x00000000000000000000AB` and test secret `2x0000000000000000000000000000000AA` always fail. These keys contact Turnstile, so the `none` adapter is the local offline option.

## Security

A signed human cookie grants public access. A verified Access user can also see signed-in records. The configured owner allowlist grants the owner tier. The Reader applies the same tier to records and their relationships, including facts, source evidence, and rankings. User notes, states, watches, submission content, and feed tokens have separate user scopes. Bot previews use public metadata only. The Worker processes a submitted URL as text and never fetches it.

The service identity is mapped to an ingest, reader, or exporter role. The export role is required for full exports. Access assertions are checked against the configured issuer, audiences, expiration, and JWKS. Production deploys should follow the [deployment guide](docs/DEPLOY.md).

The owner Access application must list `/auth/owner` alongside `/api/v1/owner/*` as destinations. Access uses one cookie per host, and that cookie carries one application audience. An owner page uses `/auth/owner` once per tab session when it needs the owner cookie. The page offers a retry link if access still fails within 60 seconds.

## Adapters

The Worker ships D1 storage, Access and local identity, Turnstile and local human checks, a D1 rate limiter, heuristic and HTTP scanners, lexical and HTTP embedding options, webhook or disabled notifications, pull or webhook export, and system and fixed clocks. The CLI supports environment, keychain, and command credential providers. The [adapter guide](docs/ADAPTERS.md) documents registration, transport, and configuration.

## Supported environments and limits

The local commands use cross-platform Node APIs and loopback networking. Intel targets current browsers with ES modules, custom elements, and native dialogs. The app falls back to platform fonts for character sets outside the bundled Latin fonts. Offline operation uses local D1, local verification, and local adapters. Remote adapters depend on the user's network, proxy, and credentials. The app requires a reachable local or remote Worker for board data and does not cache private records for offline edits.

The project ships SVG preview cards. PNG preview generation, image-based server rendering, background sync, and delivery guarantees beyond retryable webhooks are outside this release. The local dev-header adapter is unavailable to remote browser sessions. Markdown supports compact headings, lists, and paragraphs. Run attachments use D1 text storage and have the write API's body limits.

## Documentation

- [Architecture and theme packs](docs/ARCHITECTURE.md)
- [REST and MCP API](docs/API.md)
- [Data model](docs/DATA-MODEL.md)
- [Adapters](docs/ADAPTERS.md)
- [Deployment](docs/DEPLOY.md)
- [Contributing and checks](docs/CONTRIBUTING.md)

The project is released under the [MIT License](LICENSE). Bundled fonts retain their individual licenses.
