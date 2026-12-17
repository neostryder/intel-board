# Adapters

The Worker uses small TypeScript interfaces and named factories. The ports registry is in `src/adapters.ts`. A custom factory receives the environment and its configured dependencies. The read projection and write validation continue to apply independently of the selected provider.

| Port | Built-in adapters | Configuration |
| --- | --- | --- |
| Storage | `d1`; tests register in-memory SQLite | `STORAGE` and the `DB` binding. |
| Identity | `access`, `dev-header` | `IDENTITY`. The dev adapter requires local mode and a loopback request. |
| HumanCheck | `turnstile`, `none` | `HUMAN_CHECK`. Turnstile uses the widget and secret from configuration. |
| Notifier | `webhook`, `none`; the CLI adds `command` | `NOTIFIER`, with a configured webhook URL and an optional HMAC secret. |
| Embedder | `http`, `none` | `EMBEDDER`. The HTTP adapter expects a finite numeric `vector` array. |
| Scanner | `heuristic`, `http` | `SCANNER`. The HTTP adapter returns a verdict and a score from 0 to 1. |
| Exporter | `pull`, `webhook` | `EXPORTER`, `EXPORT_TIER`, and optional webhook settings. |
| Clock and IDs | `system`, `fixed` | `CLOCK` and `FIXED_TIME` for local tests. |
| Transport | `fetch` | `TRANSPORT`. HTTP adapters consume this port. |
| RateLimit | `d1` | `RATE_LIMIT` selects a counter store. |
| Metadata rendering | `codex` | `RENDERER` selects the metadata, Markdown, and SVG renderer. |
| Scheduling | `worker` and any external scheduler for CLI pulls | `SCHEDULE` selects the Worker task adapter. Wrangler triggers set the cadence. An administrator schedules the CLI externally. |
| CredentialProvider | Environment, OS keychain, configured command | CLI configuration selects `environment`, `keychain`, or `command`. |
| Process launch | `child` | The CLI `process` adapter starts an executable with argument arrays. |
| Client rendering | Native DOM and a compact Markdown renderer | The application registers route renderers and the dossier body renderer in `public/core.js`. |

The Worker has no fixed private adapter hostname. Use the transport hook to supply proxy-aware fetch behavior or a local stub. The default HTTP clients use an explicit configured URL, send JSON, and reject redirects. The default submission scanner runs locally. An administrator who operates a deterministic remote scanner can set `SCANNER=http`, `SCANNER_URL`, and `SCANNER_PREAPPROVAL_POLICY=non-model`. Every pre-approval scanner must use non-model rules and must keep submitted text and URLs out of model services, telemetry, and URL fetches. Model-backed assessment starts after owner approval.

## Register a Worker adapter

The following example adds a clock and reuses the standard ULID generator. Import the registration module from the Worker entry point before its first request. Set `CLOCK=project-clock` to activate it.

```ts
import { ports } from './adapters';
import { systemClock } from './ports';

ports.clock.register('project-clock', () => ({
  now: () => new Date(),
  id: () => systemClock.id(),
}));
```

The same pattern applies to the other ports. Supply a factory with the target interface. For example, a scanner factory returns an object whose `scan` method returns `{ verdict: 'clear', score: 0 }` for a clean fixture. A storage factory exposes an atomic `batch` and returns plain records from `all`. An identity factory returns a verified principal or null. A transport factory can wrap a library with known proxy behavior. The [adapter tests](../test/adapters.test.ts) show stubs for an HTTP transport, D1 storage, and a fixed clock.

An alternative SQL adapter implements `Storage.all` and `Storage.batch` and supplies equivalent migrations. The default queries use SQLite features including JSON table functions, FTS5, and triggers. `src/signal-queries.ts` defines the set-based signal queries without depending on the D1 binding. An adapter for another SQL dialect must preserve those query results and the transaction guards.

## Configure CLI adapters

Flags override environment variables such as `INTEL_ORIGIN`, then the per-user JSON config, then defaults. `INTEL_CONFIG` or `--config` selects another file. Linux uses the XDG config directory, macOS uses Library/Application Support, and Windows uses AppData. The file path is `intel/config.json` under that directory.

The default CredentialProvider reads `INTEL_ACCESS_TOKEN`. With `--client-id`, it serves as the Access service secret. Without a client ID, it serves as an Access JWT assertion. The `keychain` provider can be selected directly, or the environment provider can try it when `keychain` is set to `"true"`. macOS uses `security`, and Linux uses `secret-tool` when a Secret Service is installed. On Windows, the provider uses the native Credential Manager API through `pwsh` and reads a generic credential with target `service/account`, which defaults to `intel/default`. An installation without `pwsh` or a user credential store can use the environment or a configured command. A command provider runs an executable whose arguments are configured as a JSON array. Its standard output supplies the credential to the caller, so it should print only the credential.

A custom CLI host can import `runtime` from `tools/runtime.mjs` and register a provider before invoking the client. The following provider reads a generic injected credential source.

```js
import { runtime } from './tools/runtime.mjs';

runtime.credential.set('injected', async () => process.env.EXAMPLE_ACCESS_TOKEN || '');
```

The CLI `command` notifier runs `notifierCommand` after an export. The `webhook` notifier sends a JSON completion summary. A notifier factory receives settings and a summary. A process adapter receives the executable, argument array, and optional working directory.

## Export and backfill

Initialize one Git directory for private exports and another for public exports. Run the exporter into the selected clean Git working tree. The exporter commits only when a generated file changes. Commit identity comes from flags or `INTEL_GIT_NAME` and `INTEL_GIT_EMAIL`.

```sh
node tools/export-to-git --origin https://example.com --target "<your-path>" --tier public --git-name "Export job" --git-email exports@example.com
```

The exporter checks the full response schema and validates public relationships before opening the target repository. The output includes one JSON file per entry, ordered `index.json`, and `export.json`. Each index record includes its relative file path. Reserved Windows basenames use a stable prefix such as `entries/~con.json` on every platform. Schedule the command with any task runner that can set the configuration path and credential environment. A scheduled Worker can also push a snapshot through the configured webhook. Webhook receivers must persist and deduplicate `Idempotency-Key` before performing a side effect. A retry uses the same key if delivery was interrupted before acknowledgment. The export adapter receives that key as its second argument and rebuilds the current tier snapshot on retry. Export receivers should keep owner snapshots private.

The ledger importer accepts JSON with a `runs` array. Each run has `number`, `kind`, optional `summary` and `status`, and an `entries` array with `slug`, `name`, `kind`, `summary`, and optional `fingerprint`. A CSV uses `run_number,run_kind,run_status,run_summary,slug,name,kind,summary,fingerprint` as its header. A row with run metadata alone imports a run without creating a candidate. The importer preserves existing status by default and loads candidates in idempotent chunks of three. The `--reconcile-status true` flag applies the supplied status to existing runs after their chunks succeed. The same closure rules apply to historical runs. The importer reports the position and failed step of each unsuccessful run and continues with later runs.

```sh
node tools/import-ledger --origin https://example.com --input "<your-path>/ledger.csv"
```
