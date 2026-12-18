# Deploy to Cloudflare

A deployment uses a Worker, a custom domain or route, D1, Turnstile, three Access applications, scoped service tokens, and Worker secrets. The site remains useful locally while those resources are absent.

1. Create a D1 database. Copy `wrangler.toml.example` to `wrangler.toml`, fill in the database ID, and keep the local configuration private. Apply `migrations/` in order against the production database. Test the migration on a local copy or staging database. Seed data belongs only in local development.
2. Create a Turnstile widget restricted to the deployed hostname. Set `TURNSTILE_SITE_KEY` as a variable and store `TURNSTILE_SECRET` as a Worker secret. Use a generated `HUMAN_COOKIE_SECRET` of at least 24 characters. The worker sets the signed human cookie with Secure, HttpOnly, and SameSite=Lax.
3. Create a self-hosted Access application for `example.com/auth/login`. Its Allow policy admits any identity that completes the configured identity provider flow. Set that application's audience in `ACCESS_SIGN_IN_AUD`. The Worker validates this assertion, upserts the subject, and permits only same-origin redirect paths.
4. Create a second Access application and list `example.com/auth/owner` and `example.com/api/v1/owner/*` as destinations, along with any optional owner-only UI routes. Its Allow policy restricts access to the configured owner list. Set `OWNER_EMAILS` separately in the Worker and set this application's distinct audience in `ACCESS_OWNER_AUD`. The Worker checks both the owner audience and owner status on `/auth/owner` and the owner API. The browser stores one `CF_Authorization` cookie per host, and that cookie carries one application audience. Owner pages navigate through `/auth/owner` once per tab session when the owner API needs the owner cookie. The browser suppresses another automatic hop for 60 seconds and offers a retry link if the failure persists.
5. Create a third Access application for `example.com/api/v1/svc/*`, including `example.com/api/v1/svc/mcp`, with Service Auth only. Give each consumer its own service token with a 90-day lifetime. Set its application audience in `ACCESS_SERVICE_AUD`. The keys in `SERVICE_TOKENS` must be the Access Client IDs in the signed `common_name` claim, typically `<your-client-id>.access`. Each value grants `ingest`, `reader`, or `exporter`. Local aliases such as `seed` apply only to the loopback identity adapter. Access policies must never exempt any protected path with a bypass policy.
6. Set `ACCESS_TEAM_DOMAIN` to the Access team hostname, set `SITE_ORIGIN` to the site's HTTPS origin, and choose an appropriate preview user-agent list. If a trusted bot header is used, strip client-supplied instances at the edge and set the canonical value only from the trusted bot signal. User-agent previews expose public metadata by design.
7. Add optional adapter URLs and secrets. The notifier can sign the exact JSON body with `NOTIFY_WEBHOOK_SECRET`. A full webhook export requires a restricted recipient. The public pull export defaults to a separate output directory and repository.
8. Deploy the Worker with its assets and bind the custom domain or route. Keep Worker-first handling for HTML as well as the API and verification routes. The example schedules signal slices every five minutes and a separate export check at two minutes past each hour. A configured push export queues once per UTC day after 08:00. If an administrator changes the export cron expression, `EXPORT_CRON` must match that expression. The local identity adapter and local fixture credentials must remain disabled in deployed variables.
9. Verify sign-in, the owner route, service token roles, public metadata, and an expired or revoked user session. Schedule token rotation and check that feed tokens stay out of request logs. A same-origin `POST /auth/logout` clears the local browser state and redirects to the site's Access logout path.

Verified humans use `/mcp` for reads within their tier. Service clients use `/api/v1/svc/mcp` and send `CF-Access-Client-Id` and `CF-Access-Client-Secret` to Access on each request. Access forwards a signed application assertion to the Worker, which checks the service audience and the configured role. The ingest role can call write tools through this ingress.

The Wrangler example describes configuration. The administrator creates and operates the resources. A typical command sequence after creating the Access applications and entering the D1 ID follows.

```sh
pnpm exec wrangler d1 migrations apply intel --remote
pnpm exec wrangler secret put HUMAN_COOKIE_SECRET
pnpm exec wrangler secret put TURNSTILE_SECRET
pnpm exec wrangler deploy
```

The secret commands prompt for input and keep values out of the command arguments. Any optional webhook signing keys use the same secret mechanism.
