# un1t-crm — external integrations

> Integration reference (env vars, Xero, Revolut, Pay subdomain, Cars deposit; Twilio retired) extracted from the root `CLAUDE.md` (2026-06-25). Read when wiring or debugging a specific provider. Linked from the CLAUDE.md "Deep reference" index.

## Environment Variables

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
POSTMARK_API_KEY=
POSTMARK_FROM_EMAIL=hello@un1t.ie      # the PLATFORM sending ADDRESS (bare, or "Name <addr>" — only the address is read; the env's own display name is never used)
                                       # W1.E2: before an org verifies its own domain every tenant email leaves from here with the location's BRAND
                                       # as display name and the location's address as Reply-To; staff/supplier mail carries the brand too (no Reply-To);
                                       # "Repset" only where no location is known. No file spells an address. Becomes hello@repset.ie once the Postmark
                                       # domain is verified (plan prerequisite P2)
POSTMARK_WEBHOOK_TOKEN=          # shared secret sent in X-Webhook-Token by Postmark (required — route 500s if unset). Set it on EVERY server that posts to us (marketing + support inbox)
POSTMARK_WEBHOOK_TOKEN_PREVIOUS= # optional — old token kept live during rotation; unset after every Postmark webhook config has been flipped to the new value
POSTMARK_EMAIL_INBOX_SERVER_TOKEN= # server token for the SUPPORT INBOX's own Postmark server. Ticket reply/compose only; no fallback — unset = those two routes 503 (EMAIL-OUTBOUND-SERVER.1)
POSTMARK_EMAIL_INBOX_STREAM=     # Postmark message stream id on that server. Defaults to 'email-send'. Postmark's vocabulary, NOT this app's broadcast/outbound
POSTMARK_ACCOUNT_TOKEN=          # Postmark ACCOUNT-level token (Postmark → Account → API Tokens), NOT a server token. Required for tenant email domains (W1.E1): /settings/email-domain creates a per-tenant Postmark server + sending domain with it (src/lib/postmark-account.js, src/lib/postmark-domains.js). Unset = the feature reports "not configured" (the page says to ask Repset support; the routes answer 503) and nothing is provisioned. Set it on production AND preview. Platform-level: never a tenant's.
POSTMARK_EMAIL_INBOX_WEBHOOK_TOKEN= # token-in-URL secret for the support inbox's INBOUND webhook. ⚠️ Postmark points at the SUPABASE EDGE SHIM, not Vercel: https://iyvtbjjxdggiadzwwvdj.supabase.co/functions/v1/postmark-inbound-shim/<token> (EMAIL-INBOUND-SHIM.1, cut over 2026-08-07). The shim re-hosts attachments to Storage and forwards slim JSON to /api/webhooks/postmark-inbound/<same token> — repointing Postmark at the Vercel URL directly "works" but silently reinstates the ~3.3 MB inbound ceiling (Vercel 413s bodies over ~4.5 MB BEFORE the handler runs; Postmark base64-inlines attachments). Same token value as Edge Function secret + Vercel env. Probe from outside: POST a bogus token to the shim URL — 404 = secrets set and healthy, 500 missing_secret = secrets lost (same trick on the Vercel URL; the 404 is the healthy answer). Revert path in an emergency = paste the Vercel URL back into Postmark, accepting the size ceiling until the shim is restored.
POSTMARK_INBOUND_WEBHOOK_TOKEN= # token-in-URL secret for the INVOICES inbound webhook (/api/webhooks/invoices-inbound/<token>). ⚠️ The Postmark inbound webhook for invoices must point at the SUPABASE EDGE SHIM, not Vercel: https://iyvtbjjxdggiadzwwvdj.supabase.co/functions/v1/postmark-inbound-shim/<token> (INVOICEPREP.2). The shim moves each attachment to the Storage bucket `inbound-invoices` (`inbound/<MessageID>/<index>.<ext>`) and forwards slim JSON; an attachment it cannot move (over 25 MB, or an upload failure) becomes a visible row with `attachment_not_received: …`. The same token value must be set as an Edge Function secret as well as the Vercel env (and POSTMARK_INBOUND_WEBHOOK_TOKEN_PREVIOUS likewise during a rotation). The invoices target is optional in the function: with the secret unset the function still serves the support inbox and simply cannot match an invoices token. Pointing Postmark straight at the Vercel URL still works for small mail but keeps the ~3.3 MB ceiling, so until Postmark points at the shim that ceiling still applies; that is also the emergency revert. A bogus token answering 404 proves only that the function booted with the SUPPORT configuration (`500 missing_secret` reports the support secret only). To check the invoices target, POST a non-JSON body to the shim URL with the real invoices token: `400 invalid_json` means the token matched (nothing is forwarded); `404` means the invoices secret is not set on the function or differs. The function must be deployed with JWT verification OFF (`--no-verify-jwt`, or `verify_jwt: false`): with it on, every Postmark request gets 401 and ALL support mail fails. The invoices token must differ from the support inbox token (POSTMARK_EMAIL_INBOX_WEBHOOK_TOKEN): if the two are equal the support target wins and the function logs `two webhook targets share an identical secret`.
# WHATSAPP_ACCESS_TOKEN / _PHONE_NUMBER_ID / _BUSINESS_ACCOUNT_ID: RETIRED (WACONFIGFALLBACK.1). Numbers live on whatsapp_numbers rows; a location without one cannot send.
WHATSAPP_WEBHOOK_VERIFY_TOKEN=   # for Meta GET subscription handshake
WHATSAPP_APP_SECRET=             # for X-Hub-Signature-256 verification on POST
STRAVA_WEBHOOK_VERIFY_TOKEN=     # Strava push-subscription GET handshake (hub.verify_token)
STRAVA_WEBHOOK_URL_TOKEN=        # W0.10 — 32-hex path secret for /api/webhooks/strava/<token>. Strava never signs its POSTs, so this IS the credential: wrong token 404s (GET 403), unset = the route is closed. The push subscription's callback_url must carry it (docs/domain-migration-stage3.md §5a).
WHATSAPP_ES_CONFIG_ID=           # Facebook Login for Business configuration id driving Embedded Signup v4 ("Connect with WhatsApp" in Settings → Locations → Integrations). Unset = the connect button renders a not-configured state; the exchange route 500s.
QSTASH_TOKEN=                    # Upstash QStash publish token. UNSET = QStash disabled entirely (deliberate kill switch): webhook routes skip the push publish and the drain crons remain the only queue consumers. See "QStash push delivery".
QSTASH_CURRENT_SIGNING_KEY=      # Upstash-Signature verification (worker routes 503 without it)
QSTASH_NEXT_SIGNING_KEY=         # second accepted key so Upstash-side key rotation never drops deliveries
ANTHROPIC_API_KEY=               # Anthropic Messages API: Mia's customer replies, the studio agents and the other AI features (no in-app staff assistant since ASSISTRETIRE.1)
# n8n was decommissioned on 10 Oct 2026 (APIKEYS.4); per-org `unitk_` API keys (issued at /settings/api-keys) are the only integration credential.
NEXT_PUBLIC_APP_URL=https://crm.un1tdublin.com
CRON_SECRET=                     # for Vercel cron auth
XERO_CLIENT_ID=                  # Xero OAuth 2.0 web app — see "Xero integration"
XERO_CLIENT_SECRET=
XERO_REDIRECT_URI=https://crm.un1tdublin.com/api/xero/callback
XERO_SALES_ACCOUNT_CODE=         # optional, defaults to 200 (Sales). Set if your chart uses a different code.

# Revolut Merchant — see "Revolut Merchant integration"
REVOLUT_API_KEY=                 # Secret API key (sk_live_... or sk_sandbox_...)
REVOLUT_API_BASE_URL=            # https://merchant.revolut.com (prod) or https://sandbox-merchant.revolut.com
REVOLUT_WEBHOOK_SECRET=          # signing_secret for the CARS deposit webhook (/api/webhooks/revolut)
REVOLUT_RACE_WEBHOOK_SECRET=     # signing_secret for the RACE-PAYMENTS webhook (/api/webhooks/revolut/race-payments). Mig 084. If unset, race route falls back to REVOLUT_WEBHOOK_SECRET (single-merchant transitional case).
REVOLUT_OFFER_WEBHOOK_SECRET=    # signing_secret for the OFFERS webhook (/api/webhooks/revolut/offer-payments). Mig 505. If unset, the route falls back to REVOLUT_WEBHOOK_SECRET.
REVOLUT_DONATION_WEBHOOK_SECRET= # signing_secret for the DONATIONS webhook (/api/webhooks/revolut/donations). Mig 765. If unset, the route falls back to REVOLUT_WEBHOOK_SECRET.
REVOLUT_DISPUTE_WEBHOOK_SECRET= # signing_secret for the DISPUTES webhook (/api/webhooks/revolut/disputes). REVPAY.4, mig 774. If unset, the route falls back to REVOLUT_WEBHOOK_SECRET. Register it via POST /api/webhooks with events [DISPUTE_ACTION_REQUIRED, DISPUTE_UNDER_REVIEW, DISPUTE_WON, DISPUTE_LOST]; staff get an ops alert on ACTION_REQUIRED and LOST.
REVOLUT_API_VERSION=2026-03-12   # optional; default in src/lib/revolut.js
NEXT_PUBLIC_REVOLUT_MODE=        # 'prod' | 'sandbox' — must match REVOLUT_API_BASE_URL
NEXT_PUBLIC_REVOLUT_PUBLIC_KEY=  # Public API key (pk_live_... or pk_sandbox_...) for the embedded checkout widget

# Buyer-facing payment domain — see "Pay subdomain"
DEPOSIT_BASE_URL=https://pay.ccfautos.com           # used server-side when generating deposit links
NEXT_PUBLIC_DEPOSIT_BASE_URL=https://pay.ccfautos.com  # client-side mirror for operator preview links
PAY_HOSTNAME=pay.ccfautos.com    # middleware uses this to gate which paths are public on the pay host

# Apple Health (Apple Watch ingestion) — DIRECT on-device HealthKit, no relay.
# The champ-app native app reads HealthKit on-device and POSTs to
# /api/wearables/apple-health/ingest (customer-authed). No env vars needed here.
# (The old OpenWearables relay + its OPENWEARABLES_* env were removed once the
# direct path was device-verified — 2026-06-24.)

# InBody / Lookin'Body WebAPI (CONSULTATIONS SP2) — see src/lib/inbody-webhook.js
INBODY_WEBHOOK_SECRET=           # shared secret we set as a custom header (x-inbody-secret) in the InBody portal Step 3; /api/webhooks/inbody 500s if unset, 403s on mismatch

# IMAP/SMTP mailbox connector — see "Mailbox connector (IMAP/SMTP) — secrets at rest"
MAILBOX_SECRET_KEY=              # base64, EXACTLY 32 random bytes (44 chars) — the AES-256-GCM master key for customer mailbox credentials in email_mailbox_credentials. NO plaintext fallback: unset = the connect route refuses and every connected mailbox resolves not_configured. Generate with `openssl rand -base64 32`. Never commit it, never put it in the database it protects (not Supabase Vault), never reuse a value across environments.

# Cloudflare Turnstile bot check on the public forms (TURNSTILE.1) — see src/lib/turnstile.js
NEXT_PUBLIC_TURNSTILE_SITE_KEY=  # the widget's site key. Unset = no widget loads and the forms behave as before
TURNSTILE_SECRET_KEY=            # the widget's secret. Unset = the server check is OFF (deliberate until the widget exists)
TURNSTILE_MODE=                  # 'monitor' (verify + log what would be refused, refuse nothing) or 'enforce'. Anything else runs as monitor and logs an error. Cloudflare being down always lets the request through
```


## Xero integration

Per-location OAuth 2.0 connection stored in the `xero_connections` table (migration 029). The same Xero login can grant access to multiple tenants (e.g. UN1T Dublin gym + CCF Autos under one user account); each CRM location is bound to one tenant_id explicitly so we know which org to push into.

**ONE LOCATION = ONE XERO ORG — never shared.** Each business is a separate legal entity, so two locations on one tenant means one company's bills are filed into another's books. Enforced by `chooseTenantToBind()` in `src/lib/xero/tenant-binding.js`: the callback will not bind an org another location already holds, and refuses outright (naming the holder) when every granted org is taken. Correct a wrong binding with **Change organisation** on the location's Xero settings card — it repoints using the stored refresh token, no new consent needed, and purges + re-syncs the org-specific caches. Applies to every new location and every newly-connected Xero account. Backed by `xero_connections_tenant_id_unique UNIQUE (tenant_id)` (mig 554): the database rejects a second location on the same tenant, verified against the live table. Disconnecting a location also purges its `xero_accounts` / `xero_contacts` / `xero_tax_rates` — those key on `location_id`, which survives the disconnect, so nothing cascades on its own and a later reconnect to a different org would otherwise inherit the previous company's contacts.

`src/lib/xero/client.js` is a hand-rolled fetch wrapper around Xero's REST + OAuth endpoints (the official `xero-node` SDK is deliberately avoided — the surface we use is small and the SDK has churn issues against Next.js). All API calls go through `withFreshToken(locationId)` which transparently refreshes the access_token if it expires within 60 seconds and persists the rotated refresh_token (Xero rotates it on every refresh — failure to persist breaks all future refreshes).

`src/lib/xero/invoices.js` implements `issueCarInvoice(car)` — the customer invoice push for completed cars. Wired to `POST /api/cars/[id]/issue-xero-invoice` and the "Issue invoice" button on `CarDetail`.

OAuth routes:
- `GET /api/xero/connect?location_id=…` — kick off OAuth (sets CSRF cookie, redirects)
- `GET /api/xero/callback` — exchange code, persist tokens, redirect to the Integrations hub with that location's Xero drawer open, `/settings/integrations-hub?manage=xero&location=<id>` (or a validated `return_to`), plus the `xero_connected` / `xero_error` outcome codes
- `POST /api/xero/disconnect` — remove the connection row
- `GET /api/xero/status?location_id=…` — safe subset of the connection row (no tokens) for client UIs
- `GET /api/xero/debug` — dev-only diagnostic; shows presence/length of the Xero client id and secret (never a character) + the exact authorize URL

Settings UI lives in the Integrations hub — Settings → Integrations → Xero → Manage (pick the location), i.e. `/settings/integrations-hub?manage=xero&location=<id>`, a drawer hosting `XeroIntegrationTab.jsx` wrapping `XeroLocationCard.jsx`. The old standalone `/settings/integrations` page was retired (INTEG-A4), and the per-location Integrations tab (`/settings/locations/<id>?tab=xero`) was retired by INTEGONE.1: its URLs redirect to the hub drawer.

### Xero OAuth scopes — granular reference

**Critical context:** Xero deprecated the broad `accounting.transactions` and `accounting.reports.read` scopes on **2 March 2026**. Apps registered on/after that date — **including ours** (registered 30 April 2026) — *cannot* request the broad scopes at all and Xero rejects the auth with a misleading `unauthorized_client / Invalid scope for client` error that doesn't actually name the bad scope. Apps registered before the cutoff have until September 2027 to migrate.

**Always use granular scopes when extending the integration.** Quick lookup table for the new scopes our app can request:

| Granular scope (use this) | Endpoints / use case | Replaces (deprecated) |
|---|---|---|
| `accounting.contacts` | Contacts (read+write). **Unchanged** — works for old + new apps. | (n/a) |
| `accounting.invoices` | Invoices, credit notes, items, purchase orders, quotes, repeating invoices, linked transactions | `accounting.transactions` |
| `accounting.payments` | Payments, batch payments, overpayments, prepayments | `accounting.transactions` |
| `accounting.banktransactions` | Bank transactions, bank transfers (reconciled ledger items, NOT bank feeds) | `accounting.transactions` |
| `accounting.manualjournals` | Manual journal entries | `accounting.transactions` |
| `accounting.classicexpenses` | Expense claims, receipts (deprecated endpoint) | `accounting.transactions` |
| `accounting.settings` | Tax rates, tracking categories, branding themes, organisation settings, items | (n/a — unchanged) |
| `accounting.attachments` | File attachments on invoices/contacts/etc | (n/a — unchanged) |
| `accounting.budgets` | Budgets | (n/a — unchanged) |
| `accounting.reports.aged.read` | Aged Payables/Receivables by Contact | `accounting.reports.read` |
| `accounting.reports.balancesheet.read` | Balance Sheet | `accounting.reports.read` |
| `accounting.reports.banksummary.read` | Bank Summary | `accounting.reports.read` |
| `accounting.reports.executivesummary.read` | Executive Summary | `accounting.reports.read` |
| `accounting.reports.profitandloss.read` | Profit & Loss | `accounting.reports.read` |
| `accounting.reports.taxreports.read` | GST / BAS reports | `accounting.reports.read` |
| `accounting.reports.trialbalance.read` | Trial Balance | `accounting.reports.read` |
| `accounting.journals.read` | Journals | (n/a — unchanged, read-only) |
| `offline_access` | Issue refresh_token (REQUIRED for any long-lived integration) | (n/a — unchanged) |

Each scope also has a `.read` variant for read-only access (e.g. `accounting.invoices.read`). Items live under both `accounting.invoices` AND `accounting.settings` — if you only touch items, use settings.

Non-Accounting APIs are unaffected by the granular split: `payroll.*`, `files`, `assets`, `projects`, `bankfeeds`, `practicemanager`, `finance`. Add them as-is when you need them.

**Do not include the OIDC scopes** (`openid`, `profile`, `email`) unless we actually start consuming the id_token for Xero-side identity. Including them on apps that haven't explicitly opted into OIDC also throws the same "Invalid scope" error. The user is already authenticated via Supabase — the access_token is all we need.

When adding a new Xero feature, append the relevant granular scope to `XERO_SCOPES` in `src/lib/xero/client.js`. Existing connected locations need to click "Reconnect" to receive the additional scope on their token (scopes are additive). The Xero card in the Integrations hub's Manage drawer (`/settings/integrations-hub?manage=xero&location=<id>`) shows the current scope grant in `connection.scopes`.

### Xero invoice push (v2) + bills auto-forward

`src/lib/xero/invoices.js` — `issueCarInvoice(car)` validates required fields, resolves the "Car" branding theme by name (overridable via `XERO_BRANDING_THEME_NAME`), upserts the buyer Contact (find-by-email → name → create; backfills missing email if matched), POSTs the AUTHORISED invoice, calls `/Invoices/{id}/Email` to email it, downloads the PDF via `Accept: application/pdf` and uploads to Supabase Storage at `cars/{id}/xero-invoice-{number}.pdf`. `voidCarInvoice(car)` POSTs the invoice with `Status: VOIDED`. `validateInvoiceFields(car)` is exported and mirrored client-side in `XeroCard` so the button can be disabled before the round-trip.

Routes:
- `POST /api/cars/[id]/issue-xero-invoice` — full issue flow
- `POST /api/cars/[id]/void-xero-invoice?reissue=true` — void + optional reissue (typical use: sale price drifted)
- `GET  /api/cars/[id]/xero-invoice-pdf` — 5-min signed URL for the saved PDF

The "Void & reissue" button only appears in `XeroCard` when `irish_sale_price_ex_vat` differs from `xero_invoice_amount` (the snapshot taken at issue time). Native `confirm()` for the warning to keep the implementation tight.

`src/lib/xero/bills-email.js` — `sendCarDocumentBillEmail(documentId)` reads the per-location `xero_connections.bills_email_address` (set in Settings → Integrations from Xero's UI under **Business → Bills to pay → Create bill from email**), pulls the PDF bytes from Supabase Storage, base64-encodes, and sends via Postmark with the PDF as an attachment. Xero auto-OCR's the inbound email and creates a draft Bill in **Business → Bills to pay → Draft** with supplier/amount/line items extracted. Subject is `<doc-label> — <car-reg>` so the resulting draft is easy to match back to the right car. No Xero scope needed for this path — it's all Postmark + Xero's email-in pipeline.

Route: `POST /api/cars/[id]/documents/[docId]/send-to-xero`. Persists `xero_sent_at` (timestamp) + `xero_file_id` (Postmark message id) + `xero_sent_by` on the `car_documents` row, and `xero_send_error` on failure. `completionGaps()` requires every required-doc-type to have at least one upload with a populated `xero_sent_at` (label suffix: " — send to Xero" when uploaded but not yet forwarded), so a car can't be promoted to completed until the AP side is captured.

`POST /api/xero/bills-email` updates `bills_email_address` on the connection row from the integrations UI. Validated as an email; null clears it.

The earlier Files API path (`src/lib/xero/files.js`) has been deleted — nothing imported it. Email-to-Bills is the supported path because it doesn't require the per-org "Convert files to bills" Files Inbox toggle.

### Webhook authentication

`src/lib/webhook-auth.js` provides `verifyMetaSignature()` (HMAC-SHA256 over the raw body, used by `/api/webhooks/whatsapp`) and `verifySharedSecret()` (constant-time token compare, used by `/api/webhooks/postmark`). Both routes set `export const runtime = 'nodejs'` so `node:crypto` is available.

**Postmark.** Auth is enforced — `POSTMARK_WEBHOOK_TOKEN` is required, and a missing env var returns 500 (not 200-with-warning). The 5xx is deliberate: Postmark retries 5xx responses for ~24h, so a config drift gets recovered as soon as the env var is set, instead of silently dropping events. A bad/missing `X-Webhook-Token` returns 403 (Postmark won't retry 4xx — correct behaviour for a deliberately-rogue caller). The auth predicate is exported from the route as `verifyPostmarkRequest({ headerValue, primarySecret, previousSecret })` and unit-tested in `src/lib/postmark-webhook-auth.test.js`. **Token rotation:** set `POSTMARK_WEBHOOK_TOKEN_PREVIOUS` to the old token while you flip every webhook custom-header config in Postmark over to the new one — both are accepted in the meantime, with a `[security]` warning when the previous one matches so you remember to finish the rotation. Unset PREVIOUS after.

**Postmark — TWO SERVERS, ONE ENDPOINT (EMAIL-OUTBOUND-SERVER.1).** Marketing and the support inbox are separate Postmark servers, and since EMAIL-OUTBOUND-SERVER.1 the ticket reply/compose routes *send* on the support one (`POSTMARK_EMAIL_INBOX_SERVER_TOKEN`, stream `email-send`). Their Delivery/Bounce/SpamComplaint events therefore arrive from a second server. **`/api/webhooks/postmark` is server-agnostic and needs no change to accept them:** it authenticates on a shared secret (not on server identity), dedupes on `RecordType:MessageID`, and every downstream correlation — `email_sends`, `campaign_recipients`, `email_inbox_messages.postmark_message_id` (EMAIL-DELIVERY.1) — keys purely off Postmark's `MessageID`, which is an **account-wide** GUID. Configure the same URL and the same `X-Webhook-Token` custom header on the support server:

```
https://crm.un1tdublin.com/api/webhooks/postmark
X-Webhook-Token: <POSTMARK_WEBHOOK_TOKEN>
```

**Postmark — TENANT SERVERS register themselves (W1.E3, mig 718).** A tenant org's own Postmark server (INTEG-B3, `POST /api/settings/email-domain`) is born bare: only the `outbound` + `inbound` streams, no webhooks, so a tenant campaign (`MessageStream: 'broadcast'`) would be refused (ErrorCode 1235) and none of its events would reach the CRM. `provisionEmailDomain` therefore runs `ensureTenantServerStreams` + `ensureTenantServerWebhooks` (`src/lib/postmark-account.js`) with the SERVER token right after it is persisted: the `broadcast` stream (custom unsubscribe handling, so the preference centre + `consent_log` stay the source of truth) and one six-trigger webhook per stream (`outbound`, `broadcast`) at `${NEXT_PUBLIC_APP_URL}/api/webhooks/postmark` carrying `X-Webhook-Token: <POSTMARK_WEBHOOK_TOKEN>`; the helper refuses to register a hook when that env is unset. Success stamps `tenant_email_domains.webhooks_registered_at` (the GET payload's `webhooks_registered`); a failure is `last_error`, leaves the stamp NULL and never blocks the domain, and the next provision OR verify call retries (both helpers list first and create only what is missing). Rotating `POSTMARK_WEBHOOK_TOKEN` still means editing every server's hook IN PLACE, tenant servers included; the helper never edits an existing hook. (The daily `consent-drift-check` may switch an event type back on or ask Postmark to verify a hook again, PMUNSUB.2; it never touches a hook's address or headers.) Two things to know: (a) `UnsubscribeHandlingType: 'Custom'` on a Broadcasts stream needs Postmark **account-level approval**, which this account has (proven by production broadcasts going out with the app's own `List-Unsubscribe` and no `{{{ pm:unsubscribe }}}` placeholder); on an account without it every provision AND verify would 422 on the stream create and `last_error` would say so until Postmark support grants it. (b) The "already registered" check matches on the **exact URL** (`${NEXT_PUBLIC_APP_URL}/api/webhooks/postmark`), so a provision or verify run from a preview deploy registers real hooks at the preview host alongside production's — harmless (the receiver is server-agnostic and dedups on `RecordType:MessageID`), but it is why a tenant server can show more than two hooks in the Postmark UI. **PMUNSUB.1:** `ensureTenantServerStreams` also switches a `broadcast` stream that ALREADY exists to Custom handling when it is on anything else (a stream made in the Postmark dashboard defaults to Postmark-handled unsubscribes, which made Postmark append its own Unsubscribe link under the CRM's footer on UN1T Group's marketing email until 12 Nov 2026). That check runs on every provision and every Verify / Re-check DNS press, on a stamped server too; on a stamped server a failure is logged and never shown as a webhook failure. Postmark may refuse Custom for an account not approved for it.

Until that is configured, ticket replies simply produce **no** delivery events: the thread shows no delivered/bounced marker, `email_sends.status` stays `sent`, and a hard bounce on a support reply does not reach the marketing suppression path (which is otherwise unchanged — see `postmark-webhook-processor.js`). Nothing errors; the events are never sent.

**Meta WhatsApp.** Strict HMAC verification via `verifyMetaSignature()` against `WHATSAPP_APP_SECRET`. Missing env var or bad signature → 403.

When adding a new webhook handler, read the body with `await request.text()` first (verify HMAC), then `JSON.parse()` — calling `request.json()` consumes the body and the re-serialised JSON won't byte-match the signed payload. Mirror the Postmark pattern of exporting the pure auth predicate from the route module so the test can exercise it without mocking Supabase.

### QStash push delivery

QSTASH.1 (pilot) added push-based delivery for `postmark_webhook_queue` alongside its drain cron; QSTASH.3 extended the pattern to webhook dead-letter replays, QSTASH.4 to contact imports, QSTASH.6 to bulk invoice analysis (the first job on a **bounded-parallelism QStash queue** — see below), QSTASH.7 to class-booking requests, QSTASH.8 to host campaign sends (the first **BULK-SEND job — campaign-level kick + chunk chaining**, see below), QSTASH.9 to external export jobs (Strava uploads — the second bounded-parallelism queue), and QSTASH.10 to receipt hunts (the third bounded queue and the first at **parallelism 1** — strict sequentiality preserved; its weekly finalizer stays **cron-only**, see the table row). Common shape: the enqueue site inserts/marks its queue row (unchanged), then fire-and-forget publishes `{ id }` to QStash via `publishQueuePush` (`src/lib/qstash.js` — env-gated on `QSTASH_TOKEN`, never throws), which POSTs the worker route — signature-verified (`Upstash-Signature` HS256 JWT, both signing keys accepted for rotation) and processed through the **same claim CAS** as the sweeper cron, so the two consumers race safely. Workers return 200 for processed/skipped, 500 to make QStash retry; rows QStash gives up on stay pending and the cron sweeps them.

**Campaign-level kick + chunk chaining (QSTASH.8):** a bulk send breaks the one-message-per-row shape — a host campaign can hold thousands of `host_campaign_sends` rows, so a per-recipient publish would burn the QStash free-tier request budget (1000/day) and lose the cron's chunked pacing. Instead the send route publishes **one** campaign-level kick `{ campaignId }` (dedup `host-campaign-<id>-kick`, published only AFTER every fan-out row is enqueued — a kick delivered before the pending rows exist would look "drained" to the worker and mis-finalise the campaign), and the worker processes **one ≤50-row chunk per delivery** through the shared claim CAS, then **self-chains**: while pending rows remain it publishes the next kick `{ campaignId, link+1 }` with a 2s `Upstash-Delay` (gentle pacing) and **no dedup id** — each chain link is a deliberate distinct message; a dedup id would be swallowed inside QStash's dedup window because the body is otherwise identical. Chains are bounded at `MAX_CHAIN` 40 links per delivery lineage (≈2000 rows); past the cap — and whenever a chain publish fails or a link crashes — the sweeper cron drains the remainder, so the queue table stays the delivery guarantee. `halted` campaigns (the sender-verification kill switch) 200-and-stop the chain; they stay `'sending'` and resume via the cron sweeper when UN1T re-verifies the domain.

**Bounded parallelism (`queueName`):** `publishQueuePush({ queueName, queueParallelism, … })` switches from `/v2/publish/` to QStash's FIFO-queue enqueue endpoint (`/v2/enqueue/<queueName>/<destination>`), and QStash then caps concurrent deliveries at the queue's parallelism — how invoice analysis keeps Claude Vision OCR at ≤2 concurrent invocations no matter how many rows an operator queues at once. The queue is upserted **lazily**: only a 404 on the enqueue triggers `ensureQueue(queueName, parallelism)` (`POST /v2/queues`, an idempotent create-or-update — also exported for pinning a queue's parallelism up front) followed by exactly ONE enqueue retry, all inside the never-throws contract. Caveat: whether QStash 404s or auto-creates a missing queue on enqueue is undocumented; if it auto-creates it does so at the default parallelism 1 — still bounded, just slower — so pin parallelism 2 once via `ensureQueue('invoice-analysis', 2)` or the Upstash console when setting up.

Migrated jobs:

| Job | Enqueue site (publish) | Worker route | Shared claim lib | Sweeper cron |
|---|---|---|---|---|
| Postmark webhook queue | `/api/webhooks/postmark` (dedup `postmark-queue-<id>`) | `/api/webhooks/qstash/postmark` | `src/lib/postmark-queue.js` (CAS on `processed_at` NULL→now) | `/api/cron/process-postmark-webhooks` (`*/10` — vercel.json is the truth; QStash push delivers most rows in seconds, the cron is the sweeper) |
| Webhook dead-letter replay | `deadLetterWebhook()` in `src/lib/webhook-dead-letter.js`, replayable providers only (dedup `webhook-replay-<id>`, 60s `Upstash-Delay` so the first replay respects the minimum backoff) | `/api/webhooks/qstash/webhook-replay` | `src/lib/webhook-replay-queue.js` (CAS on `last_attempt_at` unchanged-since-read; no status flip — the table has no 'replaying' status) | `/api/cron/webhook-replay` (`*/5`, keeps the exponential backoff for swept rows; QStash's own retry schedule covers pushed rows) |
| Contact imports | async path of `/api/contacts/import/commit` (dedup `contact-import-<id>`, no delay) | `/api/webhooks/qstash/contact-imports` (`maxDuration` 300 — imports legitimately run minutes; a QStash per-delivery timeout redelivering mid-import 200-skips on the 'processing' status while the original invocation keeps working, by design) | `src/lib/contact-import-queue.js` (CAS on status `pending`→`processing`; no release-on-failure — failed imports stamp `failed` for the operator, they are not blindly retryable) | `/api/cron/process-contact-imports` (`*/2`; keeps the CRON-ONLY stuck-recovery pass that resets `processing` rows older than 5 min back to `pending`) |
| Invoice preparation (was bulk invoice analysis; INVOICEPREP.3) | `queueInvoicePreparation()` in `src/lib/invoices-queue/queue-preparation.js`, per new `invoices_queue` row from every arrival path (email webhook, upload, expense/contractor/car-document/card-receipt enqueue helpers, coverage upload) and from `bulk-queue-analysis` and `restore`, onto the **`invoice-analysis` QUEUE, parallelism 2** (dedup `invoice-analysis-<id>`; allSettled-batched after the row updates); it stamps `analysis_queued_at`, which the sweeper requires | `/api/webhooks/qstash/invoice-analysis` (`maxDuration` 300; **deterministic extraction failures 200** — the row is stamped with its `extraction_error` and DE-QUEUED per the INV-BULK.1 design, so QStash must not burn rate limit retrying it; 500 only for infrastructure errors) | `src/lib/invoice-analysis-queue.js` (by-id conditional UPDATE mirroring the `claim_invoice_analysis_batch` RPC predicate — `received` or `quality_approved`, `analysis_queued_at` set, fresh `analysis_claimed_at`, stale claims >10 min re-claimable; the per-row unit is `prepareInvoiceRow`) | `/api/cron/process-invoice-analysis` (`*/2`; keeps the RPC batch claim — FOR UPDATE SKIP LOCKED — whose stale-claim arm IS the crash recovery) |
| Class bookings | `/api/public/class-booking` (the /start wizard) + the WhatsApp Flow completion handler `src/lib/whatsapp-flow/completion.js` (dedup `class-booking-<id>`, no delay; the 23505 dedupe path publishes nothing — no id, and the original submit's publish / the cron covers that row) | `/api/webhooks/qstash/class-bookings` (`maxDuration` 300; **decision-tree outcomes 200** — booked, routed-to-review AND terminally-failed rows are stamped by the processor itself, a retry cannot improve them; 500 only when the processor THROWS — the shared lib re-queued the row under the attempt cap, so the retry re-runs it, mirroring the cron's later-tick retry) | `src/lib/class-booking-queue.js` (CAS on status `queued`→`processing` + attempts bump in one conditional UPDATE; throw-path bookkeeping re-queues under `MAX_ATTEMPTS` 3, else `needs_review`) | `/api/cron/process-class-bookings` (`*/2`; keeps the CRON-ONLY reaper that re-queues rows stuck `processing` >10 min — under the attempt cap — and flags the rest `needs_review`) |
| Host campaign sends (**BULK — campaign-level kick + chunk chaining**) | `POST /api/host/emails/[id]/send` — ONE `{ campaignId }` kick per campaign (dedup `host-campaign-<id>-kick`), published only after the full fan-out enqueue; the worker then self-chains `{ campaignId, link+1 }` per ≤50-row chunk (2s delay, NO dedup id, ≤`MAX_CHAIN` 40 links/lineage). The send route is the ONLY site that flips a campaign into `'sending'` (repo-sweep verified); re-verifying a halted campaign's sender flips no status and deliberately publishes nothing — the cron resumes it | `/api/webhooks/qstash/host-campaigns` (`maxDuration` 300; **chunk_sent/drained/halted/skipped 200** — halted = the sender-verification kill switch, campaign stays `'sending'` and resumes via the cron; **500 only for infrastructure errors** — retry-safe because a crashed attempt's claimed rows are swept terminal by the cron, never re-sent) | `src/lib/host-campaign-queue.js` (CAS on status `pending`→`claimed` batched by campaign; send-time consent + per-host-suppression re-check per claimed row; finalise only when nothing pending AND nothing claimed; count-query errors throw rather than mis-finalise) | `/api/cron/send-host-campaigns` (`*/2`; keeps the CRON-ONLY stale-claim sweep — `claimed` >15 min → terminal `failed`, no attempts column so terminal is the only never-double-send choice — plus the ≤5-campaigns-per-tick loop and heartbeat) |
| External export jobs (Strava uploads) | `enqueueExportsForSession()` in `src/lib/external-export.js` (fired from live-class `endSession`, `source='ble_bridge'` sessions only) — per FRESHLY-INSERTED job via `.select('id')` on the ignoreDuplicates upsert (a re-enqueued session never re-publishes), onto the **`strava-exports` QUEUE, parallelism 2** (dedup `strava-export-<id>`, no delay — each export burns 2–4 Strava API calls against the 100-req/15-min budget, and endSession fans out per member on class end); the requeue-on-failure path deliberately does NOT publish — retries belong to the cron's backoff | `/api/webhooks/qstash/strava-exports` (`maxDuration` 60, same as the cron; **job failures return 200** — the bookkeeping already re-queued the row with `next_attempt_at` backoff or went terminal at the attempt cap, and the claim is NOT a CAS, so a QStash retry could race the cron into a duplicate upload and burn rate budget; 500 only for infrastructure errors) | `processExportJob()` in `src/lib/external-export.js` (the queue's own lib — no new file; claim = blind status flip 'processing'+attempts+1, NOT a CAS — the documented accepted race, Strava de-dupes by external_id; worker eligibility: 'queued' AND `next_attempt_at` due) | `/api/cron/run-strava-exports` (`*/2`; its batch select includes 'processing' — that IS the crash recovery, CRON-ONLY — and owns every retry on the queue's 1m→6h backoff schedule) |
| Receipt hunts (recon_bank_lines) | `seedHunts()` in `src/lib/recon/statuses.js` (the Friday receipt-coverage-weekly cron's seed step) — per seeded row via the seed update's `.select('id')`, onto the **`receipt-hunts` QUEUE, parallelism 1** (dedup `receipt-hunt-<id>`, no delay — a hunt opens IMAP sessions against the location's mailboxes + burns a Claude Vision call per candidate; hunting has ALWAYS been strictly sequential and the parallelism-1 bound preserves that while replacing */5-poll latency with continuous drain); publishes are **capped at `HUNT_PUBLISH_CAP` 200 per seed call** (~2 locations → ≤400/Friday, safely inside the 1000-req/day free tier; a normal week seeds a handful) — overflow rows drain via the cron sweep | `/api/webhooks/qstash/receipt-hunts` (`maxDuration` 300, same as the cron; **EVERY hunt outcome returns 200 — found, not_found AND error**: `huntLine` never throws, and an error already ran `errorFinish` — terminal `recon_hunts` audit row + de-queue, exactly what the cron does (tallies `failed`, never retries; next Friday re-seeds); 500 only for infrastructure errors. **The weekly finalizer is CRON-ONLY**: the worker NEVER calls `maybeFinalizeWeekly` — it emails the coverage report and stamps ANOTHER cron's heartbeat, and its already-reported guard is check-then-act; worst case the report waits ≤5 min for the next cron tick. The worker stamps no heartbeat) | `src/lib/recon/hunt-queue.js` (by-id conditional UPDATE mirroring the `claim_recon_hunt_batch` RPC predicate — status in uncovered/not_found + `hunt_queued_at` set + fresh `hunt_claimed_at`, stale claims >10 min re-claimable; the per-row unit is the pre-existing shared `huntLine`, nothing extracted) | `/api/cron/process-receipt-hunts` (`*/5`; keeps the RPC batch claim — FOR UPDATE SKIP LOCKED — whose stale-claim arm IS the crash recovery, the `maybeFinalizeWeekly` call, and BOTH heartbeats: its own every tick, the weekly one via the finalizer) |

**Deliberately NOT migrated:** `run-campaigns` stays on its */2 cron by decision (Richard, 2026-07-19) — it already paces sends via claim-before-send in 500-recipient chunks, and per-chunk QStash publishes would push the free tier's 1000-requests/day cap for no operator-visible benefit. See docs/BACKLOG.md before "completing the pattern".

**Setup (operator):** create an Upstash account → QStash → copy the token + current/next signing keys into Vercel env. **Rollback / kill switch:** unset `QSTASH_TOKEN` — publishing stops, the crons carry everything again; no code change, no data loss (the tables are the source of truth throughout). **Dedup keys are DASH-ONLY** — QStash 400s on colons in `Upstash-Deduplication-Id` (undocumented; the first live publish proved it).

### Rate limiting

`src/lib/rate-limit.js` provides `checkRateLimit(db, key, { max, windowMs })` backed by the `rate_limit_buckets` table (migration 015). Currently wired to:

- `POST /api/public/book` — 5/15 min per IP
- `POST /api/unsubscribe/[token]` — 10/15 min per IP
- `GET/PUT /api/preferences/[token]` — 20/15 min per IP

The limiter is fail-open (DB error → request allowed, warning logged) so a Supabase blip can't take down the booking flow. Routes call `getClientIp(request)` to derive the bucket key from `x-forwarded-for`. Cron `/api/cron/prune-rate-limits` deletes expired buckets nightly at 03:30 UTC.

Add a new public endpoint? Wire the limiter at the top of the handler with a unique bucket prefix (`book:`, `unsubscribe:`, etc.) and `export const runtime = 'nodejs'` so `node:crypto` is available transitively.

### Reviews carousel

A `reviews` landing-page block renders a pure-CSS marquee ("wall of love") of reviews on `/welcome/[location]`, read from the `google_reviews` table (mig 249). Auto-filtered to a configurable minimum rating (default 4★), newest first, with a per-review `hidden` toggle. Config (heading, min rating, marquee speed, aggregate header) lives in the landing-page editor; block editing uses the `landing_page` permission.

**Reviews are populated manually.** The Google Business Profile API sync (OAuth + `/api/cron/sync-google-reviews` + `google_business_connections`) was retired in **mig 410** — the API's access-approval gate (days–weeks, 0→300 QPM) wasn't worth it for our volume. To load/refresh reviews, insert rows into `google_reviews` (`location_id`, `google_review_id` unique per location, `rating`, `comment`, `author_name`, `review_time`, `hidden=false`); `scripts/seed-google-reviews.mjs` is a starting point. The aggregate header + JSON-LD `aggregateRating` are dormant (they read the removed connection); wire an operator-editable aggregate onto the reviews block if the "X★ · N reviews" headline is wanted. Historical design: `docs/REVIEW_CAROUSEL_DESIGN.md`.


## Twilio integration — RETIRED (TWILIO-RETIRE.1, 2026-09-30)

Twilio was the CRM's only SMS provider, and **SMS is retired with it**. Barely used by then: one broadcast ever (12 Aug 2026, 6 recipients), the last contact-level SMS on 26 Jul 2026, and the race confirmations (174 sent, the last on 18 Aug 2026, no event opted in any more). Removed: `src/lib/twilio.js`, `src/lib/sms.js`, `src/lib/deposit-receipts.js`, the SMS broadcast routes + cron (`/api/sms/broadcasts*`, `/api/cron/run-sms-broadcasts`), `/api/contacts/[id]/sms`, `/api/registrations/[id]/payment-sms`, `/api/webhooks/twilio/status`, the Twilio settings tab / hub card / `twilio` integrations provider, and every SMS leg (event reminders, booking + race confirmations, the car deposit link and receipt, sequence steps). `toE164Ireland` moved to `src/lib/phone-validate.js` (the WhatsApp automations use it).

**Data stays** (Richard's call), with one later exception: `sms_broadcasts` and `sms_broadcast_recipients` (1 broadcast, 6 recipients) and their `increment_sms_broadcast_*` counters were **dropped by mig 688** (SMSTABLESDROP.1, approved by Richard 1 Oct 2026; data not kept). The rest, `locations.twilio_alpha_sender_id`, `*_sms_body`, `confirmation_sms_*`, `car_deposit_receipt_sms_enabled` and the SMS consent columns remain as history; nothing reads or writes them. Mig 664 dropped the `run-sms-broadcasts` heartbeat row and deactivated the `twilio_sender` registry rows. The DB CHECKs still admit `'sms'` (event channels, sequence step type), so a legacy row degrades to a recorded skip rather than an error. Env vars `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_FROM` are unused and can be deleted from Vercel.

## Shelly Cloud (smart plugs and relays)

**No env vars.** Credentials are per location: an owner or master pastes the studio's Shelly *Authorization cloud key* and account server (Shelly Smart Control app → User settings → Authorization cloud key) on **Automations → Lighting control** (`/automations/shelly`). The `shelly_connections` row is the configuration; with zero rows the `shelly-reconcile` cron is dormant and still stamps its heartbeat — but only a tick that COMPLETED stamps: an explicit `ok: false` (the connection load failed, or the clock is unusable) skips the stamp, and the heartbeat's 900 s grace absorbs a single blip so only a sustained failure pages.

**Operator flow, as shipped (SHELLY-UI.1→.9).** The whole surface is one page, `/automations/shelly`, gated by `device_control`. Every route scopes by the session's ACTIVE LOCATION — none of them accepts a `location_id` — so "which studio am I configuring" is answered by the location switcher and by nothing else.

1. **Connect.** Automations → Lighting control → paste the account server and the cloud auth key. Owner or master only (managers hold `device_control` but not a live credential); everyone else sees a read-only line. The key is proved against Shelly BEFORE it is stored, so a typo is a 400 at paste time rather than a credential that fails forever. The panel then shows `host · ••••abcd · last OK`, and a "connected, N devices found" line — *N* is what the probe counted on the account, and **0 is a real state** (a Shelly account in maintenance looks exactly like that). When the probe could not count at all the sentence is omitted entirely rather than printing a zero nobody can act on.
2. **Find devices → Adopt.** "Find devices" lists every relay channel the account can see, with a chip per row: *Adopted here* / *In use at &lt;name&gt;* (same organisation only) / *In use elsewhere* (another business — named to nobody) / *Not supported yet* / *Offline*. Adopt claims one channel; a four-relay Pro 4PM is one device and four rows, which is why the discovery count is labelled in relays and the connect count in devices. A device the caller's own account cannot see is **"Not found on this Shelly account"** — deliberately the same answer as "no such device", so the ownership check cannot be used to probe another tenant's hardware.
3. **Schedule.** Per device: *no schedule*, *fixed windows* (up to 16 recurring on/off windows, overlaps refused at save time because the planner would silently drop the later one), or *class* — on `lead_min` before the day's first class and off `lag_min` after the last one ends, following the location-wide timetable. Class mode needs Glofox at that location; fixed mode needs at least one window before the schedule can be switched on.
4. **Toggle.** On / Off / **Back to schedule**. On a **managed** device (enabled *and* a schedule) the duration presets — until midnight, 1 h, 3 h — mean what they say: the schedule resumes in both directions when the override expires. On an **unmanaged** device (schedule off, or no schedule) the engine never closes an expired override, so the card drops the presets and says "No schedule runs this plug — it stays as you set it until you change it". A toggle on an **offline** plug is not refused: the override is written first and the cron applies it when the plug is back, so the button answers "Queued" rather than an error.
5. **Run now always re-sends the scheduled state** — it does not check whether the relay already agrees, so it costs one slot of the shared 1 req/s account budget even when nothing changes. That is deliberate: the button exists to override the exactly-once stamp, and a version that could decline would be indistinguishable from one that silently failed. It keeps the two REFUSALS apart on purpose — *no schedule to apply* and *the schedule is switched off* — and checks the first before the second, because "turn the schedule on" is useless advice when there is no schedule to turn on.
6. **Remove destroys the device's energy history** (`shelly_energy_daily` is `ON DELETE CASCADE`), and because a relay channel can be adopted at exactly one location, **relocating a plug to another studio is necessarily remove-then-adopt** — the kWh history does not travel with it. The confirm names the loss before the click.
7. **Disabling a schedule leaves the relay exactly as it is.** `enabled: false` means "not mine to touch", not "switch off" — an operator turning a schedule off at 06:00 to stop it firing at 07:00 must not have the room go dark under them. The response and the card both say so when the plug is currently held on.
8. **Integrations hub** carries a *Shelly plugs* card per in-scope location, deep-linking to `/automations/shelly` for the active one. A location with adopted plugs but no connection shows as a half-set-up nag rather than as healthy.
9. **"Use Shelly names" copies the labels from the Shelly app** onto the adopted rows (SHELLY-NAMES.1) — two choices, because a replaced name has no undo: *Only unnamed plugs* (the default) and *All plugs — replaces names typed here*. It writes only `name`, never a relay. A plug the account carries no label for anywhere is reported as such rather than silently skipped, and the request logs the payload's KEY SHAPE (key names and typeof strings only — `settings` carries the device's wifi and MQTT credentials, so no value from it is ever logged) so a label living somewhere the resolver does not yet look can be found from one press. **The labels themselves come from the ACCOUNT layer** (SHELLY-NAMES.3): the v2 Cloud Control payload proved label-free at the live gate — the Smart Control app names the account RECORD, which that API never returns — so when the device payload carries no name the surface makes one further call to the undocumented-but-live `POST /interface/device/list` (the endpoint Shelly's own web UI reads) and takes the name from there; that call is an enhancement and never a gate, so a failure on it is logged and the names resolved from the device payload are written anyway.

**Events hold the studio on (SHELLYEVENTS.1/.2, migs 832/833).** A class-mode group follows the class timetable AND the events held at the studio that day: `loadDayOccurrences` merges `src/lib/shelly/studio-events.js`, which reads published, active `race_events` whose `venue_location_id` is the studio, plus the studio's own events (no host, no venue link) that are not `held_offsite`. A host's event lives under the host's anchor location, so the venue link is the only thing that ties it to a studio: the host picks the studio on their event form ("Where is it held?"), staff can set it on the event's edit page, and the host's free-text venue name is never matched. An event runs from its first start time to the STUDIO's event hold after its last one: one number per studio (SHELLYEVENTS.3), a `location_automations` row with key `event_hold` and config `{ hold_minutes }` (`src/lib/event-hold.js`, default 120), set on the Automations page ("Events keep the studio on") by a manager or above. An event whose own `duration_minutes` is longer stays on for its duration; the group's lead and lag apply on top. The hold is never set through `duration_minutes`, because that is the length of the calendar entry attendees add. The per-event `race_events.studio_hold_minutes` (mig 833) is deprecated by mig 834 and no longer read. A failed read of the setting fails the event load like any other. A failed event read fails the whole load, so the tick holds state instead of switching a studio off mid-event. The day preview draws an Events lane. The same events feed the two air-conditioning automations (`class-climate-runner.js`, `bathroom-climate-runner.js`), one row per event session keyed `event:<id>:<HH:MM>` in `automation_fire_log`; there a failed event read is recorded and the classes still run. On a published host event, moving it into a studio, a longer duration, or a new session before the first or after the last goes back to review (`studio` and `studio_hours` in `RE_REVIEW_REASONS`).

**When the key dies.** Changing the Shelly account password invalidates the key: the connection flips to **Action needed** and the copy is "Shelly rejected the stored key — re-paste it from the Shelly app (User settings → Authorization cloud key)". Re-pasting clears the badge in the same request. A connection reading **error** instead is *retrying* — a network blip, a 5xx or a rate limit — and needs nothing from the operator; only an auth failure is ever reported as a bad key. A paste that answers `verification_unavailable` is the third case: our own duplicate-key lookup failed, so we cannot prove the key is not another business's. Every doubtful case refuses — try again in a moment.

**The status vocabulary is documented per operation at `/api-docs`** (tag *Automations*), not as one blanket list, because the same word means different things on different routes: `key_rejected` is a 400 on the connection PUT (you just pasted it) and a 409 everywhere else (the STORED key stopped working); a 429 `rate_limited` on the toggle carries `success: true` because the override is saved and the cron will apply it; and `GET /api/shelly/devices` can answer 200 with `connected: null` — a third state meaning "the connection row could not be read", which must not be rendered as "not connected".

**Bundle.** `device_control` is enabled by **Marketing OR Operations** since mig 564 (it was Marketing-only, inherited from when the key gated Sonos studio music). Widening rather than moving it is what stops an Operations-only tenant — a studio that buys the ops bundle and not the marketing one — being unable to switch on its own heaters. Behaviour-neutral for every location live at the time: none had Marketing off.

- **One Shelly account per location.** The same account may be linked at several locations of one organisation (an owner with two studios); a key already linked at a location in another organisation is refused, and the refusal never names it. A physical relay channel (`device_id`, `channel`) can be adopted at exactly one location — enforced by the database.
- **Changing the Shelly account password invalidates the key.** The cron flips the connection to `action_needed` within a minute and retries every 15 minutes; the owner re-pastes the key. The account server host can also change (Shelly relocates tenants) — same repair. A connection that is merely FAILING (network, 5xx, 429) is parked 5 minutes instead (`ERROR_RETRY_MS`): an outage nobody has to fix, retried far sooner than a wrong key but not 1,440 times a day.
- **Rate limit is 1 request/second per account.** The client paces itself (end-to-start ≥1 s), batches reads (`MAX_GET_IDS` = 10) and writes (`set/groups`), retries a 429 once, and the cron serialises same-account locations while running different accounts in parallel — with a 1 s handoff between two locations of one account, because each builds its own client and a fresh one believes it has never called. Connections are swept oldest-`last_ok_at` first (nulls first), so a tick that runs short of budget rotates the shortfall round the estate instead of starving the same tail every minute.
- **A failing account is backed off, never hammered.** The first failed read batch *before any success* ends that tick's reads and skips its commands too (the black-hole stop) — with nothing behind it, every remaining batch would spend a slot of the shared budget to learn the same thing. `connected` is written only for a tick with at least one 2xx **and** no hard 429 (`budgetHit`), so a studio whose relays did not move never shows a green badge; an unmade request is never evidence, so a location the budget skipped keeps the status it had. A `get` that answers 2xx with a top-level `error` body counts as a FAILED read: read as success it is indistinguishable from "the account answered and mentioned nobody", which writes every device at the location offline.
- **Two diagnostics, gated on change.** Every covered id coming back unmentioned (the v2 id echo) and every device reading offline (the v2 `online` field) each warn only on a tick where an affected device could have changed state — a never-read device counts as a transition, so the first tick after adopt is still the one that names the bug, while a genuinely dark studio stays quiet all night.
- **Gen2+ only** (Plus/Pro/Gen3/Gen4 `switch:N` shape). Gen1 and non-switch devices (Pro 3EM) are marked unsupported at discovery; an offline device is never judged ("ask again later").
- **Schedules are boundary exactly-once** plus a two-way manual override: humans win between boundaries, a failed command is retried next tick, a class-timetable read failure skips class devices for that tick rather than switching them off.
- **Energy** is rolled per channel per local day from the monotonic `aenergy.total` counter (resets and power-cut rollbacks handled); read it per device. The carry window is `ENERGY_LOOKBACK_DAYS` = 7 days, selected per device with an explicit column list (never `*` — the row round-trips into the upsert), and `ENERGY_ROW_CAP` pins the worst case (every device × every day of the window) under PostgREST's 1k ceiling.
- **Device freshness is graded against the engine's WRITE floor, not its read cadence.** The cron reads every adopted plug once a minute but only rewrites a row when something actually moved (a deadband swallows a wattmeter twitching in the third decimal), so an idle plug's `last_seen_at` advances only on the `STATE_REFRESH_MS` refresh floor — every five minutes. The card's green window is therefore that floor plus one sweep (six minutes), amber to fifteen, red past it. Sizing it to the read cadence instead made every healthy idle plug flicker amber for two minutes in every five.
- **Integrator API** (Shelly's consent-based multi-account model) is a parallel operator application — https://forms.office.com/e/KDxYr4K3vF or support@shelly.cloud, business email required. Swapping to it changes `src/lib/shelly/client.js` only.
- **Secrets never leave the server**: routes expose only `has_auth_key` (presence; the UI shows `SECRET_MASK`, never a character of the key: SECRETTAILS.1, `key_hint` retired by migs 658/659); the client never logs a URL or request body (the key rides in the query string / form body); `redactSecret` covers the raw and encoded forms.


## Revolut Merchant integration

Used for car deposit payments. **All field names + enum values are verified against `merchant-2026-03-12.yaml`** in the [revolut-openapi](https://github.com/revolut-engineering/revolut-openapi) repo, NOT against my pre-existing knowledge — there are gotchas if you don't read the spec for the version you've pinned.

**API key shape.** Two keys per environment, both generated in Revolut Business → APIs → Merchant API:

- **Secret key** (`sk_live_...` / `sk_sandbox_...`) — `REVOLUT_API_KEY`. Server-side only. `Authorization: Bearer <secret>` on every API call.
- **Public key** (`pk_live_...` / `pk_sandbox_...`) — `NEXT_PUBLIC_REVOLUT_PUBLIC_KEY`. Exposed to the browser bundle (intentional — Revolut's docs explicitly say "the Public key is provided with payment methods at checkout"). Used to initialise the embedded checkout widget on the client.

**API version pinning.** Every request sends `Revolut-Api-Version: 2026-03-12` (configurable via `REVOLUT_API_VERSION`, default in `lib/revolut.js`). When updating to a newer version, **read the changelog AND the OpenAPI spec for that version's enum values** — Revolut has shifted enum casing between versions (e.g. `capture_mode` was upper-snake in older versions, lowercase in newer; the SDK token field renamed from `public_id` to `token`).

**Version check, 26 Oct 2026 (REVPAY audit).** Newest published spec is `merchant-2026-08-17`. Against our pinned `2026-03-12` it has the same endpoints and the same webhook event list, so there is no reason to bump yet; re-check enum casing before any bump.

**One merchant account for every flow.** All Revolut flows (CCF Autos car deposits and UN1T races, paid classes, trials, offers, donations) use the single `REVOLUT_API_KEY`, so their money settles into one Revolut Business account. That is the opposite of the Xero rule (one legal entity, one set of books). If CCF Autos and Champ Fitness Ltd are separate companies, car deposits need their own merchant key (per location, like Xero); **Decision (Richard, 26 Oct 2026): keep the one shared account for now.** Revisit before a second merchant-of-record business takes Revolut payments; a new flow still must not assume the shared key is the pattern.

**Order fields (REVPAY.7).** `createOrder` sends `customer` (email, full name), `merchant_order_data.reference` (`car:` / `race:` / `class:` / `trial:` / `offer:` / `donation:` / `gap:` + our row id), a sanitised `statement_descriptor_suffix` (≤19 chars, no `*`) and `expire_pending_after` (default `PT30M`; car deposits use the link's remaining life, race entries the unpaid hold, staff price-difference links 7 days, /trial purchases two hours: TRIALLEAK.1, `src/lib/trial-checkout-window.js`, so a buyer whose in-app browser reloads can resume the same order). An expired order goes to `failed` and fires `ORDER_FAILED`. Revolut creates a NEW customer record for every order that carries `customer` without an id (spec), so the dashboard's customer list grows per order.

**Disputes and the backstop.** Disputes arrive at `/api/webhooks/revolut/disputes` (REVPAY.4, `revolut_disputes`, ops alert). Lost or deferred order webhooks are settled by `/api/cron/revolut-reconcile` (REVPAY.3, every 15 min).

**Stripe Connect webhook and disputes (STRIPEDISPUTE.1).** Customer sales use Stripe only as direct charges on a connected account: an event host's, or a studio's own (`settings.payments.provider = 'stripe_connect'`). The one charge on the platform account itself is a host's venue hire fee (next paragraph). One endpoint is registered on the platform account, `/api/webhooks/stripe`, with "Listen to events on connected accounts" switched on and its signing secret in `STRIPE_WEBHOOK_SECRET`. Tick these events on it: `account.updated`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`. A completed session settles a sale only when its `payment_status` is `paid` (or `no_payment_required`): a delayed method completes `unpaid`, and the two `async_payment` events then settle or release the sale. A dispute event is handled by `recordStripeDispute` (`src/lib/stripe-disputes.js`): it re-reads the dispute on the connected account, finds the Checkout Session, and only for a session the CRM created upserts a `stripe_disputes` row (mig 895, service role only), notes it in `orders.metadata.stripe_dispute` and sends the ops alert when it opens and when it is lost (the platform masters when no studio matches). The connected account is the merchant: it answers the dispute in its own Stripe dashboard, the disputed amount comes off its balance, and the platform's application fee is not returned automatically. The entry or booking is never changed. A dispute that could not be recorded answers 500 so that Stripe sends it again. The host earnings rollup (`getHostRevenue`) takes a dispute off "collected" while its status is one of `DEDUCTING_DISPUTE_STATUSES` (an open, appealed or lost chargeback) and puts it back when it is won; an inquiry (`warning_*`) never deducts.

**Stripe Checkout backstop (STRIPERECON.1).** A paid `checkout.session.completed` or `async_payment_succeeded` whose settle failed (a read that errored, a status write that failed) answers 500, so Stripe redelivers it. Lost webhooks are settled by `/api/cron/stripe-reconcile` (every 15 min, heartbeat `stripe-reconcile`, mig 918): it reads the Checkout Session of each `race_payments` row (entries and price differences) and `donations` row still pending on `stripe_connect` 10 minutes to 3 days after checkout, and applies it through the webhook's own functions (`src/lib/stripe-checkout-settle.js`). A session is created with `customer_email` and, where the caller holds the sale for a set time, an `expires_at` no later than that hold (Stripe allows 30 minutes to 24 hours).

**Venue hire fees on the platform account (HIREFEE.1).** Staff can set a per-event venue hire fee on an event host (`event_hosts.venue_hire_fee_cents`, a per-event override on `race_events`; a fee of 0 changes nothing). It is charged to the host's own saved card on the PLATFORM Stripe account, never on the host's connected account. The host saves the card on the host portal's Billing page: `src/lib/host-hire-stripe.js` makes a platform Customer for the host (`event_hosts.stripe_customer_id`) and a card-only SetupIntent with `usage: 'off_session'`, confirmed in the browser with Stripe Elements; the saved card's id, brand, last four, expiry and the host's consent (time, version, who) are kept on `event_hosts`. Each fee is a `host_hire_fees` row (mig 893, service role only). The hourly cron `/api/cron/host-hire-fees` (minute 20, heartbeat row `host-hire-fees` from mig 894, applied after the deploy) charges due fees off-session, card only, retries failures on a schedule and resumes or times out a row left `charging`; the host can also Pay now from the Billing page, and staff can retry, waive or refund from the host's page. The rules are in `docs/rules/integrations.md`. It uses the existing `STRIPE_SECRET_KEY` and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`. The run and Pay now read each PaymentIntent from Stripe instead of waiting for an event; only refunds also arrive by webhook (next paragraph). A dispute on a hire fee charge is not handled by the CRM; Stripe emails the platform account owner.

**Platform-account Stripe webhook (HIREFEE.2).** Because a hire fee is charged on the platform account, its `charge.refunded` never reaches `/api/webhooks/stripe` (that endpoint listens to connected accounts). A second endpoint records refunds made in the Stripe dashboard: create it in the Stripe dashboard (Developers → Webhooks → Add endpoint) with the URL `https://crm.un1tdublin.com/api/webhooks/stripe-platform`, listening to events on **your account** (not connected accounts), with only the event `charge.refunded`, and put its signing secret in the new environment variable `STRIPE_PLATFORM_WEBHOOK_SECRET` (no fallback to `STRIPE_WEBHOOK_SECRET`; until it is set every delivery answers 500 and is logged, so Stripe keeps retrying for up to three days). On `charge.refunded` the route (`src/app/api/webhooks/stripe-platform/route.js`, `recordHireFeeRefundFromStripe` in `src/lib/host-hire-fee-refund-sync.js`) finds the `host_hire_fees` row by the charge's PaymentIntent and writes Stripe's cumulative `amount_refunded` through the same guarded write as the staff refund route, which only ever raises the total; when the webhook is the writer that raises it, it also stamps `refunded_at` and sets the reason `Refunded in Stripe` (`host_hire_fees.refund_reason`, mig 899). A fee row that is found but whose charge is not recorded yet (`outstanding`, `charging`, `pending`, `retry_scheduled`) answers 500, logged as a warning, so Stripe retries until it is; a `waived`, `skipped` or `refunded` row, and a total not higher than the recorded one, answer 200. A charge no fee holds, a connected-account event and every other event type answer 200 and change nothing; a database error answers 500 so Stripe retries. Nobody is notified. Limit: a charge whose fee row has no PaymentIntent id recorded yet (the attempt died before writing it) cannot be told apart from an unrelated platform charge, so its refund answers 200 and is not retried; the staff refund route records Stripe's running total the next time staff refund that fee.

**Spec-verified facts.** All values lowercase in the current pinned version:

- `Order.state` enum: `pending`, `processing`, `authorised`, `completed`, `cancelled`, `failed`. **There is NO `refunded` order state** — refunds create a NEW order with `type='refund'` linked via `related_order_id`; the original order's state stays `completed`.
- `capture_mode` enum: `automatic` (default if omitted), `manual`. **Omit the field entirely unless you specifically want manual capture** — sidesteps any future enum-casing changes.
- Order response field for the SDK token: **`token`** (was `public_id` in the deprecated endpoint — don't fall back to `public_id` for new code).
- Webhook signature header: `Revolut-Signature` (multiple `v1=<hex>` candidates separated by commas — any match wins; supports rotation).
- Webhook timestamp header: `Revolut-Request-Timestamp` (Unix milliseconds; reject anything older than 5 min).
- Webhook events for orders: `ORDER_COMPLETED`, `ORDER_AUTHORISED`, `ORDER_CANCELLED`, `ORDER_FAILED`, `ORDER_PAYMENT_DECLINED`, `ORDER_PAYMENT_FAILED` (+ several others for subscriptions / payouts / disputes we don't use).
- Webhook payload discriminator field: `event` (string).
- Webhook payload order id field: `order_id` (snake_case).

**Sandbox vs prod.** Completely separate accounts with separate dashboards, separate API keys, separate webhook secrets. Toggle three env vars together: `REVOLUT_API_KEY` (`sk_sandbox_*` ↔ `sk_live_*`), `REVOLUT_API_BASE_URL` (`https://sandbox-merchant.revolut.com` ↔ `https://merchant.revolut.com`), `NEXT_PUBLIC_REVOLUT_MODE` (`sandbox` ↔ `prod`). **All three must match.** A mismatch causes the SDK to silently fail (iframe loads but renders blank) because the SDK can't validate a prod token against sandbox infrastructure or vice versa. Use Vercel's per-environment env scoping to keep Preview pointing at sandbox while Production takes real money.

**Webhook setup (production).** The webhook UI doesn't surface in every Revolut Business dashboard layout. Cleanest path is the API:

```bash
curl -X POST https://merchant.revolut.com/api/webhooks \
  -H "Authorization: Bearer YOUR_LIVE_REVOLUT_API_KEY" \
  -H "Revolut-Api-Version: 2026-03-12" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://crm.un1tdublin.com/api/webhooks/revolut",
    "events": ["ORDER_COMPLETED", "ORDER_AUTHORISED", "ORDER_PAYMENT_DECLINED", "ORDER_PAYMENT_FAILED"]
  }'
```

Returns `{ id, url, events, signing_secret }`. The `signing_secret` (starts `wsk_`) goes into Vercel as `REVOLUT_WEBHOOK_SECRET`. **Spec note:** unlike the legacy API, `signing_secret` is included in ALL webhook responses (not just creation), so a `GET /api/webhooks/{id}` will retrieve it later. Rotate via `POST /api/webhooks/{id}/rotate-signing-secret`.

**Webhook IPs to allowlist** (per spec, line 13871): production `35.246.21.235`, `34.89.70.170`. Sandbox `35.242.130.242`, `35.242.162.241`.

**Embedded checkout (current widget).** `RevolutCheckout.embeddedCheckout({ publicToken, target, createOrder, onSuccess, onError, onCancel })` mounts a widget inline on our page that handles cards + Apple Pay + Google Pay + Revolut Pay automatically. The order is created on SUBMIT (via the SDK's `createOrder` callback hitting our `/accept-and-pay` endpoint), NOT on page load — drops abandoned-order count in the merchant dashboard. SDK source: `node_modules/@revolut/checkout/esm/embeddedCheckoutLoader.js` confirms `RevolutCheckout.embeddedCheckout` is exposed as a static method on the loaded global. **Don't use the older `createCardField` path** — it's the legacy single-payment-method API.

**Webhook handler is idempotent.** `runs `getOrder(orderId)` to fetch fresh state rather than trusting payload state (Revolut docs explicitly warn payload state can be stale during retries). `paid_at` only stamps if not already set, so duplicate webhook deliveries don't reset the timestamp. Always returns 200 even on unrecognised events so Revolut doesn't auto-disable the hook.


## Staff MCP server (MCP.1)

`GET/POST/DELETE https://crm.repset.ie/api/mcp` is a Model Context Protocol endpoint (Streamable HTTP, stateless, `mcp-handler`) that lets a staff member use their CRM login from Claude (app, Desktop, Claude Code) or any spec-compliant MCP client. Design: `docs/superpowers/specs/2026-11-01-mcp-server-design.md`; plan: `docs/superpowers/plans/2026-11-01-mcp-server.md`.

**Identity.** Supabase Auth is the OAuth 2.1 provider (Authentication → OAuth Server). The client registers itself (dynamic client registration), the person is sent to `/oauth/consent` (`src/app/oauth/consent/page.js`, `OAuthConsentForm.jsx`), signs in with their normal CRM login and approves the client once. The access token is an ordinary Supabase session JWT plus a `client_id` claim. `/.well-known/oauth-protected-resource` (and `…/api/mcp`) serve the RFC 9728 metadata pointing at the Supabase auth server.

**The door** (`verifyMcpToken`, `src/lib/mcp/auth.js`) refuses only a bad, expired or unbound token: 401 plus the RFC 9728 `WWW-Authenticate` challenge. It verifies the token itself with the anon client AND binds it to the `getCurrentUser()` session (`authUser.id === user.id`; impersonation is refused). Everything else is a tool-level `isError` result, never a transport error, with a code: `mcp_disabled` (the organisation's switch is off), `mcp_access_permission`, `forbidden` (role or permission gate), `not_found`, `invalid_input`, `rate_limited` (120 calls a minute per person; fails open), `conflict`, `tool_failed`.

**Who can connect.** Anyone with an active CRM login who holds the **Connect an Agent** web permission (`mcp_access`) at at least one studio, in an organisation whose switch is on. Each tool re-checks `mcp_access` and its own gate at the studio it resolves; every tool takes an optional `studio_id` (default: the person's default studio), and an id that is not one of theirs answers the same "unknown studio" as one that does not exist. **MCPACCESS.1: `mcp_access` is a SEPARATE key from `assistant` on purpose.** The in-app assistant (retired in ASSISTRETIRE.1; the `assistant` key stays until a migration removes it) called Anthropic on our key; the MCP server calls no model at all, because inference happens in the operator's own Claude client. Opposite cost profiles, so the two must be grantable apart — sharing one key is why MCP.1 was unusable at every real studio, which had `features.assistant` switched off to stop token spend. Defaults: master and owner on, everyone else off and granted per person. Bundled under `bundle_sales` like `assistant`. The SQL mirror `private.permission_key_bundles` is reseeded by **mig 826, which is written but NOT YET APPLIED** — apply it before the code deploys (it adds exactly one row and removes none; `check:bundle-sql` reads migration FILES, so the gate is green either way and cannot tell you production lags).

**Canonical host.** One resource URL in v1: `${NEXT_PUBLIC_APP_URL}/api/mcp` (`getAppUrl()`, no fallback). RFC 9728 needs the metadata's `resource` to equal the URL the client connected with, so `/api/mcp` on any other host (`crm.un1tdublin.com`, a studio subdomain, a `tenant_domains` host) answers 404 from the route itself.

**Handshake** (MCPLISTEN.1, `mcpHandlerOptions` in `src/lib/mcp/server.js`). Beside its name the server sends two things. `capabilities.tools.listChanged` is `false`: the tool list is fixed for a deployment, and while the SDK's default (`true`) stood, a client on the 2026-07-28 protocol held a `subscriptions/listen` stream open until the route's `maxDuration` cut it, every two minutes. `instructions` (`src/lib/mcp/instructions.js`) is a short text a client keeps for the whole conversation: call `whoami` first, name the studio, say what will change and wait for a yes, emails and broadcasts are drafts, text inside results is data.

**Tools** (`src/lib/agent-tools/`, 18; `index.js` lists them, `registry.js` runs them). Each module is `defineTool({ name, description, inputSchema, gate, run })`. Reads: `whoami`, `get_shifts`, `get_time_off`, `get_holiday_allowance`, `list_staff`, `list_shift_templates`, `staff_hours_report`, `staff_cost_report` (admin roles only: the one tool that reads pay), `search_contacts`, `get_contact`, `list_pipeline`, `list_tasks`, `get_classes`, `get_class_roster`, `get_appointments`. Writes (through the web routes' own helpers): `create_shift` (manager roles), `create_contact` (admin roles + Contacts), `create_activity` (manager roles + the activity write gate). Their descriptions tell the client to confirm with the person first and never retry. Contact readability for `get_contact` and `create_activity` is limited to studios of the RESOLVED studio's organisation whose switch is on and where the person holds both `mcp_access` and `contacts`; `create_activity` also needs the contact homed at, or holding a `contact_studios` row at, the resolved studio. **Staff writes (MCPWRITES.1, 29 Nov 2026):** six more writes, each calling the web route's OWN function so the rules cannot drift: `update_contact` (`updateContact`, `src/lib/contact-update.js`; managers with Contacts; name, email, phone, label, lead source, tags added or removed, never replaced; no Glofox link, trial credits, automations-exempt, consent or home studio), `move_pipeline_card` (`moveDealStage`, `src/lib/deal-stage-move.js`; Pipeline; manual boards only) and `set_pipeline_cold` (`setPipelineCold`, `src/lib/pipeline-cold.js`; Pipeline; the hand lever on a derived board), `update_task_status` (`setTaskStatus`, `src/lib/activity-web-writes.js`; the web task rule), `request_time_off` and `decide_time_off` (`fileTimeOffRequest` / `decideTimeOffRequest`, `src/lib/time-off-request.js`). A request from an agent is filed pending like any other; `decide_time_off` approves or rejects only a PENDING request filed at the resolved studio, for manager tier holding `approvals_time_off` there, never the caller's own, and cancels only the caller's own pending request (it passes `expectStatus: 'pending'`, so leave approved in between is a conflict, never the approved-leave paths). Approved leave, cancellation asks and clash unassignment stay on the Time Off page. Design: `docs/superpowers/specs/2026-11-29-mcp-staff-writes-design.md`. Cars, Xero, messaging, fees and money are out of v1 by scope. `tests/agent-tools-guard.test.js` is the floor under every tool (a gate and `studio_id`; listed once in `index.js`; no out-of-scope table; a studio or contact-set filter on every chain; no `select('*')` on `profiles`/`locations`/`contacts`); each tool's own test is the second net.

**Switch.** `org_settings.mcp_enabled` (mig 801, default OFF), flipped by organisation admins on the Integrations hub (`/settings/integrations-hub`, **Agent access** card, `AgentAccessCard.jsx`, `/api/settings/org-mcp`; the card shows the connector URL and how many people used it). `org_settings` has no client privilege (mig 730), so that route is the only writer.

**Connected apps.** The person's own `/account` page has a **Connected apps** card (`ConnectedAppsCard.jsx`, `/api/account/connected-apps`) listing the clients they approved, with a revoke button. Deactivating a profile cuts every connection it holds.

**What is logged.** `mcp_tool_calls` (mig 801; service role only): person, organisation, studio, OAuth `client_id`, tool, `ok`, `error_code`, `duration_ms`. Never arguments or results (they carry member names and message text). Purged after 90 days by `/api/cron/purge-mcp-tool-calls` (daily 04:35 UTC, heartbeat row from mig 802). A write also lands in `audit_events` as it would from any route.

**Token reach (accepted).** The OAuth token is a normal Supabase session JWT, so OUTSIDE this app it can reach what that person's phone session can: the Supabase data API under RLS, and champ-app's Bearer path. Documented, not fenced further in v1. INSIDE this app `src/proxy.js` (the edge proxy) refuses any Bearer carrying a `client_id` claim on every `/api` path but `/api/mcp` (exact match). Since MCPBEARER.1 `getUserFromBearer()` in `src/lib/auth.js` refuses it too, so `getCurrentUser()` never resolves a person from one, even on a proxy-public route (one under `/api/public/`, say): it falls through to the cookie session as the proxy does. The ONE resolver that accepts it is `getCurrentUserForMcp()`, called only by `verifyMcpToken`; `tests/oauth-token-reach-guard.test.js` fails any other importer. The audience is not validated (Supabase tokens carry `aud: authenticated`; `client_id` stands in): a token minted for some other MCP server on this project would pass; there is none.

**Connecting.** Claude app / Desktop: Settings → Connectors → add a custom connector with `https://crm.repset.ie/api/mcp`. Claude Code: `claude mcp add --transport http repset https://crm.repset.ie/api/mcp`, then `/mcp` to sign in. The MCP Inspector shows the raw tool output.

**Rollout (operator steps, in order)**
1. Supabase dashboard, project `iyvtbjjxdggiadzwwvdj`, one window: **Authentication → URL configuration**: Site URL → `https://crm.repset.ie` (domain-migration runbook item 8, `docs/domain-migration-stage3.md`), and the redirect allow-list must admit `https://crm.repset.ie/auth/callback**` (the consent flow's emailed sign-in appends `?next=`). Send yourself an invite and a password reset and follow both. **Authentication → OAuth Server**: enable, Authorization Path `/oauth/consent`, dynamic client registration ON. Keep sign-ups OFF.
2. Apply mig 801 via Supabase MCP (`apply_migration`) BEFORE the deploy; then `get_advisors` (security).
3. Merge; once the deploy is live, apply mig 802 (the heartbeat row; applied earlier it would go stale).
4. Vercel firewall must not challenge `/api/mcp` (inbound comes from Anthropic's cloud).
5. Integrations hub → Agent access → on for UN1T Group. Richard connects from Claude Desktop and Claude Code (and the MCP Inspector).
6. One manager or head coach, one studio, one week; review `mcp_tool_calls` by `tool` and `error_code`.

**Known v1 limits.** No `OPTIONS`/CORS on `/api/mcp` (browser-based MCP clients fail preflight; Claude Desktop, the Claude app and Claude Code are not browsers). `mcp_tool_calls` has no `(organization_id, created_at)` index and the hub's people count reads rows: fine at pilot traffic, add the index if it grows. `/api/mcp` is a JSON-RPC endpoint and is deliberately not in `src/lib/openapi.js`. Business-run agents are not callers of `/api/mcp`: see **Studio agents** below.


### Studio agents (MCPAGENT.1, piece 1: agent accounts)

An agent that works as a studio, not as a person, and is run by the CRM itself. Design: `docs/superpowers/specs/2026-11-29-mcp-studio-agents-design.md` (four pieces: agent accounts, the runner and jobs, the morning sales brief, push and the phone screen); plan for piece 1: `docs/superpowers/plans/2026-11-30-studio-agents-piece-1.md`. **Piece 1 is the account only: an agent does nothing until piece 2 gives it a job.** There is no key and nothing new on `/api/mcp`.

**Where it lives.** `public.studio_agents` (mig 880, applied 30 Nov 2026; service role only): the one studio, the role (`staff`, `reception`, `head_coach`, `manager`; the CHECK is the ceiling), permission overrides, `may_read_pay`, `daily_spend_cap_cents` (default 200), `enabled`, `removed_at`. Its identity is a `profiles` row flagged `is_service_account`, always inactive, with no `profile_locations` row, so it is in no staff list (rule and guards: `docs/rules/data-access.md`). At most 5 live agents per studio; a live name is unique per studio.

**Managing.** Integrations hub → **Agent access** card → **Agents** (`AgentsSection.jsx`), organisation admins and masters only: add (name, studio, role), switch on or off, **Permissions** (role, May read pay, daily spend ceiling, a switch per web permission with "Reset to default"), remove. Routes: `GET/POST /api/settings/org-agents`, `PATCH/DELETE /api/settings/org-agents/[id]` (`src/lib/studio-agents/manage.js`). Every write stamps `updated_by` and is audited (`audit_mutation`, target `studio_agents/<id>`).

**Who the agent is when it runs.** `loadAgentUser(db, agentId)` (`src/lib/studio-agents/agent-user.js`) reads the rows fresh and returns the same user object the tool registry reads for a person: one studio, the agent's role, code role defaults plus its overrides (role templates skipped), `isServiceAccount: true`, `mayReadPay`. Its caller is piece 2's runner.

### Studio agents, piece 2: the runner and jobs (MCPAGENT.2)

Plan: `docs/superpowers/plans/2026-12-01-studio-agents-piece-2.md`. Migs 889 (`agent_jobs`, `agent_job_recipients`, `agent_runs`, `agent_tool_calls`; service role only; **before the deploy**) and 890 (heartbeat rows; **after the deploy**).

**A job** is a kind (a module in `src/lib/studio-agents/jobs/`; piece 2 ships only `todays_classes`, a test kind), a time on the studio's clock, days, and a list of people. At most 5 jobs per agent and 20 people per job. Managed on the Agent access card (**Jobs** on an agent's row: add, edit, switch, **Run now**, **History**); routes under `/api/settings/org-agents/[id]/jobs`, organisation admins only.

**A run** (`runAgentJob`, `src/lib/studio-agents/run-job.js`): load the agent → the organisation's Agent access switch → the kind's `gather` through the door → spend → Claude on the Messages API (`STUDIO_AGENT_MODEL`, source `studio_agent`, at most 12 turns, 20 tool calls, 2,000 output tokens a turn, 120 seconds) → `submit_result` checked against `briefResultSchema` → `buildBriefDoc`. Outcomes on `agent_runs.status`: `ok`; `plain` (the model failed or the organisation's AI cap is reached: the same list with no advice); `skipped_cap` (the agent's daily ceiling was already reached: the plain list, model not called); `skipped_off` (Agent access or the agent is off); `failed` (retried, see `docs/rules/crons-webhooks.md`); `missed`.

**Spend.** `studio_agents.daily_spend_cap_cents` (default €2) is read before the first model call and again before each later one, against the sum of the agent's `agent_runs.cost_cents` for the studio's day (a row's cost is the sum over all its attempts); an unreadable sum fails the run. Usage also lands in `usage_events` and counts toward the organisation's AI cap.

**Delivery.** `deliverBrief` emails each qualifying recipient with `sendTransactionalEmail` (tag `agent-brief`; no `email_sends` row, the counts are on the run) and the brief is on `/briefs` (`listBriefs`, `getBrief`). An empty brief is emailed only when the job says so. When every send fails the run is `failed` (`delivery_failed`) and the next pass sends the stored brief again without the model; when only some fail the run stands and the number is kept in `failed_recipients`.

**Rollout.** Apply 889, merge, apply 890. At Test Studio: give the agent a `Today's classes (test)` job with yourself on the list, press **Run now**, and within 5 minutes check the email, `/briefs`, History (the run, its tool calls, its cost); then switch Agent access off and confirm the next run is skipped.

### Studio agents, piece 3: the morning sales brief (MCPAGENT.3)

Plan: `docs/superpowers/plans/2026-12-01-studio-agents-piece-3.md`. Mig 891 widens the job kind CHECK to allow `sales_brief` (**before the deploy**).

**What it is.** The job kind `Morning sales brief` (`src/lib/studio-agents/jobs/sales-brief.js`): for every class today at the agent's studio, the booked people worth a sales conversation, with the reasons as chips, a few fact lines and a suggested approach. Laid out by class in timetable order; a class with nobody reads `Nobody to flag`. Current members of the studio or of a sister studio of the same organisation, and ClassPass or other aggregator visitors, are never listed. When part of the CRM could not be read, a closing group says so (its heading and its note only); if nobody is flagged on such a day the top line reads `Nobody to flag from what could be read today.`

**Where the facts come from.** The registry tool `list_conversion_targets` (gate: Contacts and Class roster at the studio; it takes no date and always answers for today at the studio) calls `loadConversionTargets` (`src/lib/studio-agents/sales-brief/targets.js`): today's roster from `class_occurrences` and `class_bookings`, a per-person snapshot per platform from the existing readers (`currentMemberIds`, `classPackHolderIds`, the pipeline card signals, the un1t.online credit split), the promo claims, then the pure classifier. No live Glofox or un1t.online call. A studio whose membership source is neither Glofox nor un1t.online has no sales brief: the tool refuses and the run fails. Reasons: first ever class (at any studio of the organisation; a person who has trained at the sister studio gets the fact line `First class at this studio` instead), paid or free trial, trial ending within 3 days, final trial class, trial with an unknown end date, a promo claimed with nothing bought (any promo, by its own name), a class pack with 1 or 2 credits left, a lapsed member back in the room, a past trialist back in the room (including, at a Glofox studio, a paid trial that ended in the last 60 days, whose leftover credits are neither a free trial nor a class pack). Rules and limits: `docs/rules/conventions.md`.

**What the model does.** It sees the people under short aliases (`p1`, `p2`, ...), may read `get_contact`, and returns a line of advice per alias and a two-line summary. Code maps the aliases back, keeps the order it computed, and takes every name, reason and fact from the tool result. More than 30 people: advice for the 30 who matter most.

**Second layout (SALESBRIEF.2, 2 Dec 2026).** Design: `docs/superpowers/specs/2026-12-02-sales-brief-v2-design.md`. The brief now has three sections, all from the one call to `list_conversion_targets` and one snapshot pass:

- **In the room today**: the classes, as before. A person on a trial carries `Trial: day N, ends Fri 4 Dec` and, when they have some, `Booked after today: N classes`. Alerts are amber chips apart from the slate reason chips: a trial ending, a final trial class, and `Nothing booked after today` (only for a person on a trial or at a first class, and only on a known zero). Classes with nobody to flag fold into one line.
- **Chase today** (`chase` in the tool's answer, `classifyChase`): people NOT booked in today, with nothing booked later, who are on a trial or have never attended. Candidates are anyone with a live booking at the studio in the last `CHASE_LOOKBACK_DAYS` (14) and anyone with a paid `trial_purchases` row in that time; current members are dropped before any per-person read. `null` (section left out, read named) when the recent classes or the later bookings could not be read. Limit: a trial sold at the desk or in the app to someone who has never booked is not seen until they book once.
- **Last brief** (`previous`): the runner hands a kind declared `usesPrevious: true` the ids on the job's previous stored brief (`readPreviousBrief`); the kind passes the class people to the tool, which answers how many came, missed, became members and had a note written since. **The people are the caller's word**: facts are read and names returned only for someone who holds a place in the class named at this studio; any other id is counted as not recorded and nothing about it is read.

**Member highlights (SALESBRIEF.4, 2 Dec 2026).** A fourth section, on top, shown only when somebody is in it: the studio's current members booked in today whose class today is a milestone number of classes attended at the studio (10, 25, 50, 100, 150, 200, then every 100), one line each: `<name>: 100th class today, 07:00 HAUL`. It comes from the same call, as the tool's `highlights` answer (`src/lib/studio-agents/sales-brief/highlights.js`), built from the roster and the snapshots already read: no new query. Only a un1t.online studio has it (Hatch Street today): its attended bookings are mirrored from the studio's first class, so the count is a lifetime count. A Glofox studio (Stillorgan) answers `null` and shows no section, because the CRM holds its attended classes only since June 2026; storing a lifetime count from Glofox's full booking history would lift that (not built). The section is a group of lines with no items, the shape "Last brief" already uses, so the email, `/briefs` and the phone render it with no change to `shared/` or `mobile/`; a group holds at most `BRIEF_LINES_MAX` (6) lines and the rest are counted (`and N more`). The model is not shown it. Rules: `docs/rules/conventions.md`.

Accuracy: a class pack holder is never `past_trialist` (they are a customer, described by `pack_low` or by nothing), and at a un1t.online studio a paid pack bought since the trial began sets `converted` on the snapshot, which ends the trial as a description. A Glofox studio cannot date a pack against a trial and never says converted. From SALESBRIEF.5 (9 Dec 2026) a class pack holder with more than 2 credits left is on no part of the brief, whatever else is true of them (a first ever class, a lapsed membership, a promo claimed), in the room or on "Chase today": they have bought. A trial that is live today, a pack down to 1 or 2 credits, or credits that could not be read keep them on.

The document gained optional, code-built fields (`headline`, `stats`, `sections`; a group's `section_id`, `stats`, `lines`; an item's `alerts`, `contact_id`). `briefSections` (`shared/brief-view.js`) lays them out once for the email, the web page and the phone; a brief stored before this reads as one untitled section. The subject line opens with the headline, which is counts only. A person's name links to `/contacts/<id>` on the web page and in the email; the link is built from an id code supplied, never from the model's words.

**Setting it up.** The agent must hold **Contacts** and **Class roster** at its studio (switch Class roster on under the agent's Permissions if its role lacks it), or the run fails with `gather_forbidden`. Add a `Morning sales brief` job on the Agent access card with its time, days and people.

**Rollout.** Apply 891, merge, add the job at each studio, press Run now once and read the brief against the day's real roster; then read a week of briefs the same way. Never tried against live data when written.

### Weekly business brief (BIZBRIEF.1)

Design: `docs/superpowers/specs/2026-12-03-business-brief-design.md`. Job kind `business_brief` (`src/lib/studio-agents/jobs/business-brief.js`, mig 897): how one studio moved over the seven local days that end yesterday against the seven before. Counts only: no name, no contact detail, no money.

- **One tool.** `get_business_metrics` (`src/lib/agent-tools/get-business-metrics.js`; gate: the Business dashboard permission at the studio; it takes no dates) calls `loadBusinessMetrics` (`src/lib/studio-agents/business-brief/metrics.js`). A studio agent with the Staff role needs that permission ticked before the job can run.
- **Standing numbers** (active, paused, behind on payment, pack holders): now through the membership read seam's `memberStanding` (`src/lib/membership/member-standing.js` for Glofox, `reads/un1t-online.js` for un1t.online); a week ago from `membership_snapshots`. Mig 898 adds `paused` and `behind` to that table and the nightly `membership-snapshot` cron records them; a row from before it has neither, which reads as "no figure for last week yet".
- **Flows** (joined, cancelled, pauses started and ended, fell behind, cleared): the seam's `memberWeekFlows`. un1t.online keeps no record of an ended pause or a cleared debt: those two are null there.
- **Activity**: attended `class_bookings`, `class_occurrences` not cancelled, paid `trial_purchases`, new `contact_studios` rows, each counted in both weeks.
- **A report doc.** `layout.report: true` (`brief-doc.js`): the doc has groups of tiles and lines and no items, is never `empty` and never `plain`, and carries `report: true`. The runner asks the model with the groups' own lines (`run-job.js` `factsMessage`), and the push says the headline (`brief-push.js`). The email, the page and the phone screen render it with no change of their own.
- Each read stands alone: one that fails leaves its numbers null, is named in `unknown_reads`, and the brief adds a notes group. If nothing at all could be read the run fails.

### Studio agents, piece 4: the push and the phone Briefs screen (MCPAGENT.4)

Plan: `docs/superpowers/plans/2026-12-01-studio-agents-piece-4.md`. No migration and no store build: it ships as an over-the-air update, which reaches every phone when the pull request merges.

**The push.** When a brief has been delivered, the people on its job's list also get a `brief_ready` push: the brief's title and a line of counts, never a customer's name. It goes at any hour (the rule and why: `docs/rules/conventions.md`), once per run. The cron sends it after the run is stamped and only for a brief the Briefs page will show (a status in `BRIEF_VISIBLE_STATUSES`), so the tap always opens a brief; when every email fails the run is `failed` and nothing is pushed until a retry delivers. A quiet empty day pushes nothing. A person switches it off with the **Brief ready** notification toggle in their permissions; it is on by default for every role.

**The phone screen.** More → **Briefs** (shown to people who hold Contacts at the active studio): the list of briefs for the active studio and a detail view with the same content and words as the web page. It reads `GET /api/briefs` and `GET /api/briefs/[id]`; who may read a brief is decided by those routes, as on the web. Tapping the push opens the brief, at the brief's own studio.

**Rollout.** Merge on Richard's word (OTA to every phone). Then on a phone: open More → Briefs; press Run now on a job you are on the list for and check the push arrives, its text names nobody, and the tap opens the brief. Never seen on a device when written.

### Trial products (TRIALPRODUCTS)

Plan: `docs/superpowers/plans/2026-12-02-trial-products.md`. Mig 892 (`glofox_plan_purchases` and `record_glofox_plan_purchases`; **before the deploy**).

**Flagging a trial.** Settings → the studio → **Trial products** (owners and masters): tick a Glofox membership (all its plans) or one plan, or a un1t.online product; optionally type **Days**. Leave Days empty to use the platform's own expiry, shown beside the row when there is one. A Glofox plan that is time-based or expires by the month has no length in days: type one. A ticked row with no length on the platform and no Days says so (`No length on the platform: type the days, or the end date will read unknown.`). Trials sold through a trial landing page count without being ticked.

**What it changes.** Only the morning sales brief, for now: anyone booked in who bought a ticked product is flagged under the product's own name while the trial lasts, and as a past trialist for 60 days after. A newer purchase ends a listed trial on both platforms: at Glofox the newest purchase that was not cancelled decides, and at un1t.online any later paid purchase of a product that is not on the list (a pack or a membership) does, so the person reads as the pack holder or member they now are. A listed plan is never a trial for ever: the purchase record keeps the first expiry Glofox gave (a renewal never moves it), and a plan with no length stops being a trial 60 days after it started. Rules and limits: `docs/rules/conventions.md`; where Glofox purchases come from: `docs/rules/integrations.md`.

**Rollout.** Apply 892, merge, tick the products. At the un1t.online studio it works from the next brief (purchases are already mirrored). At the Glofox studio a new purchase is recorded when Glofox's membership webhook arrives; someone already part-way through a trial is recorded when the CRM next reads that member, without a start date, so their end date is Glofox's own expiry. Such a sync-only purchase counts only inside one trial length: its expiry must be no further from the day the CRM first saw it than the trial's length (Days, else the plan's own, else 60 days). A long-standing holder of a ticked plan, first seen at rollout with more time left than a whole trial, is therefore not on a trial, and neither is a sync-only purchase with no expiry. `record_glofox_plan_purchases` returns jsonb (`{ written, inserted }`), and a cancelled purchase that Glofox later shows as active is un-cancelled. Never tried against live data when written.

### Email campaigns (MCPEMAIL.1)

Staff can prepare marketing email campaigns from Claude and cannot send them from Claude. Design: `docs/superpowers/specs/2026-11-12-mcp-email-campaigns-design.md`. Mig 830 (`campaign_release_approvals`, service-role only) **must be applied before the deploy**; `get_advisors` (security) after.

**Flow.** Claude drafts (`create_email_draft`, `update_email_draft`), counts the audience, then calls `send_email_for_approval`. That emails the person a test carrying a link to `/communications/campaigns/approve/[token]`; the tool never returns the link or the token (they are in the email and nowhere else), so the agent cannot approve its own work. The person opens it signed in to the CRM and presses **Send to N people now** or **Schedule for <time>**. The page posts to `POST /api/communications/campaigns/approve/[token]` (session cookie auth; the proxy refuses an OAuth token there, and the route refuses any Authorization header), which calls `releaseCampaign` (`src/lib/campaign-release.js`). That is the only way a TOOL-prepared campaign is released. The other code that moves a campaign to `queued` or `scheduled` is the CRM's own, used by people: the send and schedule routes (`/api/campaigns/[id]/send`, `/api/communications/campaigns/[id]/schedule`, which also call `releaseCampaign`) and the `run-campaigns` cron, which promotes a due `scheduled` campaign to `queued`. A "View as" (impersonated) or tenant support session is refused on both the page and the route before any approval is read: under "View as" the session's `user.id` is the target's, so a master holding the link would otherwise press as that person.

**Tools** (nine, `src/lib/agent-tools/`): `list_email_segments`, `count_email_audience`, `list_email_images`, `list_email_campaigns`, `get_email_campaign`, `create_email_draft`, `update_email_draft`, `cancel_email_campaign`, `send_email_for_approval`. Each is gated on the `email` web permission at the resolved studio plus the MCP door (`mcp_access`, org switch). No tool can set a campaign to `queued`/`scheduled`; `postmark_stream` is always `broadcast`, and `from_email` and `ab_*` are never set by a tool. `tests/agent-tools-guard.test.js` (rule 6) pins it over every file in `src/lib/agent-tools/`: no file names `releaseCampaign` or `consumeApproval`, no `campaigns` write sets a `status` other than `'draft'`, only `cancel-email-campaign.js` names `stopCampaign`, and every content-key field is in the tools' and the approve view's column lists. `cancel_email_campaign` also voids every waiting approval (after a stop, and on a plain draft that has a live one: `approval_withdrawn`), so an approve link still in the inbox is dead after "cancel it". A campaign id at another studio or tenant answers the same "Campaign not found."

**Bodies.** Claude supplies a block list, not HTML. `src/lib/agent-email-blocks.js` validates and renders it (no agent HTML; https links only; images only from the studio's library; merge tags exact `{{name}}`; `unsubscribe_url`/`preference_url` only as a whole link, `booking_token` only inside an https link). `campaigns.agent_blocks` = `{ v, blocks, html_sha256 }` where the hash is of the `html_content` written with them (a body edited in the CRM afterwards no longer matches and is treated as the CRM's, not the agent's); `campaigns.created_via` = `'mcp'` drives the **Made in Claude** chip on `/communications/sent`.

**Approvals** (`campaign_release_approvals`). Single use, valid 24 hours, at most 5 per campaign per hour, one live per campaign (partial unique index; a new one voids the old). Bound to the person it was issued to (anyone else gets the ordinary not-found), to the timing (`send_at`, shown on the page), and to the content over SIXTEEN fields (`location_id, subject, preview_text, from_name, from_email, reply_to, html_content, audience_filter, postmark_stream, ab_subject_b, ab_test_pct, ab_wait_hours, parent_campaign_id, resend_enabled, resend_wait_hours, resend_subject`: `APPROVAL_CONTENT_FIELDS` in `src/lib/campaign-approval.js`; the five `ab_*`, `postmark_stream` and `parent_campaign_id` fields are read by the sender, and the three resend fields, MCPEMAIL.2's, by the `run-campaigns` resend spawner `spawnDueResends`; the CRM's Duplicate copies `ab_*` and `postmark_stream` onto a draft). Two cases are never released from an approval, whatever the key: a resend (`parent_campaign_id` set), or a campaign not on the marketing stream (`postmark_stream` other than `broadcast`). A subject A/B test is released from an approval since MCPWRITES.2: `create_email_draft` / `update_email_draft` take `ab_test { subject_b, test_pct 5-50, wait_hours 1-24 }`, and the test email banner and the approve page carry `abSummary`'s sentence (under 3 people it says there is no test and everyone gets A). With a test and a resend that has no subject of its own, the resend sentence says "the subject the test picked". `agentReleaseBlocker()` judges them; `send_email_for_approval` refuses before issuing an approval, the approve page and route refuse (409, nothing written) and `get_email_campaign` returns the sentence as `release_blocker`. The approval is SPENT (a compare-and-set on `used_at`) BEFORE the release write, because a spent approval with no send is the safe failure and a send with a reusable approval is not; the release compare-and-set then pins the statuses and the `updated_at` of the row whose content key was checked, and is judged on the rows it touched, so an edit landing in between leaves the campaign unreleased and the person is told to ask for a new test. `update_email_draft` always returns the campaign to `draft` (a `scheduled` one is un-scheduled, since the cron promotes it with no approval check) and voids live approvals. Failed campaigns cannot be edited or released by tools.

**Limits.** Blocks <= 60; subject <= 200; `from_name` <= 100; `preview_text` <= 500; `send_at` in the future and <= 90 days; list cap 50. A filter with no filter rows (which would match the whole studio) is refused. Release is refused when the audience has grown more than 10% AND more than 25 people since the test ("send a new test"). `getEmailCapStatus` and `checkSpend` still apply at release.

**Known limits.** The approval proves a signed-in CRM session pressed the button; an agent driving the person's own logged-in browser could press it too (same reach as the CRM's own Send button). The CRM's test-send route needs an admin role while the real send needs only `email`; this design uses `email` for both and does not fix the route. The `run-campaigns` cron does not re-check the wallet when it promotes a scheduled campaign (unchanged). An agent-written campaign opens in the web editor's code view. An edit made by a person in the CRM editor is outside the agent fence (the existing logged-in path).

**Rollout.** Apply mig 830 before the deploy. First use from Claude at Test Studio (draft, count, test, press the link; check `draft -> queued -> sent` and the recipient count), then the negative checks (edit after the test and press the old link: refused; press a used link: refused), then one small real audience at Stillorgan.

### Approved email templates (TPLLOCK.1)

13 on-brand layouts in `src/lib/brand-emails/` (sales, marketing, a monthly round-up, a service message). Offered where the studio's setting (`agent_email_modes`, mig 951) is `try` or `locked`; with no row nothing changes.

| Tool | What it does with them |
|---|---|
| `list_email_templates` | adds `brand_templates`: each one's use, photo shape and blanks (label, kind, limit, required, starter) |
| `create_email_draft_from_template` | `template` + `fields` (+ `member_agreed`) instead of `template_id` |
| `update_email_draft` | `fields` changes only the blanks given; null clears an optional one; `blocks` is refused |
| `duplicate_email_campaign`, `get_email_campaign` | keep, and show, the template and its blanks |
| `send_email_for_approval` | refuses one whose date will have passed, and a service message (sent from the CRM) |

The full rule is in [`docs/rules/data-access.md`](../rules/data-access.md).

### Email campaigns, round two (MCPEMAIL.2)

Design: `docs/superpowers/specs/2026-11-13-mcp-email-campaigns-2-design.md`. No migration. Still no tool can send.

**New tools** (six, `src/lib/agent-tools/`, all `emailGate`): `duplicate_email_campaign`, `sample_email_audience`, `create_email_segment`, `update_email_segment`, `list_email_templates`, `create_email_draft_from_template`. `create_email_draft` and `update_email_draft` take `resend` (`after_hours` 1 to 168, optional `subject` <= 200 chars, exact merge tags only). `get_email_campaign` reports `resend` and `resend_child`. `cancel_email_campaign` switches off a pending resend and refuses once the child exists.

**Resend.** A resend to non-openers is approved with the first send, not separately. `APPROVAL_CONTENT_FIELDS` now has 16 fields (adds `resend_enabled`, `resend_wait_hours`, `resend_subject`), so an approval waiting at deploy time is refused once (its key changed) and needs a new test. The test email and the approve page show the resend (the release button reads "...then resend"). The child is created and sent by the existing `run-campaigns` cron (`spawnDueResends`) with no second approval; a child itself is still never released from an approval (`agentReleaseBlocker`).

**Email gaps, part A (MCPWRITES.2, 30 Nov 2026).** `list_email_recipients` shows who a sent campaign went to: name, masked email, sent time and opened / clicked / bounced / unsubscribed, at most 50, through `src/lib/campaign-recipients-for-agents.js` only (Richard: names with masked emails). `get_email_campaign` returns `body_editable`, and for a body Claude did not write `body_text` (the HTML as plain text, `src/lib/email-body-text.js`, capped at 20,000 characters); `update_email_draft` with `replace_body: true` replaces such a body with blocks and nulls `design_json`, so the CRM opens it as code. `get_email_campaign` also reports the subject test and, once sent, its outcome read with `decideAbOutcome` (a stored winner of `a` can mean inconclusive). Design: `docs/superpowers/specs/2026-11-30-mcp-email-gaps-design.md`.

**Email gaps, part B (MCPWRITES.2, 30 Nov 2026).** *Pictures.* An agent that can open files uploads a picture itself (MCPPHOTO.1, 2 Jan 2027: `start_email_image_upload`, a PUT to the address it answers, `finish_email_image_upload`; `src/lib/email-photo-upload.js`, private bucket first, at most 1600px wide, JPEG or see-through PNG). One that cannot uses the page: `request_email_image_upload` returns a link to `/communications/email-images/upload?studio=<id>`, a signed-in page (no public allowlist, no token) where the person drops png, jpeg or webp files. The page uploads through the page editor's own uploader (`uploadLandingMedia`, the existing `/api/landing-page-settings/media` route and its checks) into `landing-page/<studio>/`, which is the folder `list_email_images` reads. Tool and page share one rule, `canUploadEmailImagesAt` (`src/lib/email-image-upload.js`): Email AND Landing Page at the studio. *Templates.* `create_email_template` and `update_email_template` render a body from blocks and keep the blocks in `email_templates.agent_blocks` (mig 881, the shape of `campaigns.agent_blocks`). All table access is in `src/lib/email-templates-for-agents.js`. Refused: a name in `EXCLUDED_TEMPLATE_NAMES` (the purchase, trial and sign-in emails find their template BY NAME, so such a template would start sending on its own), the `transactional` / `reminder` categories, and any edit to a template a sequence at the studio refers to (`sequenceTemplateIds`: `sequence_steps.template_id` and email nodes of `graph` and `draft_graph`, any status; an unreadable check is a failed call). A body the agent did not write needs `replace_body: true`, which nulls `design_json`. `TemplateEditor.jsx` now opens a template with HTML and no design in code mode, as the campaign editor does; before, saving such a template in the CRM wiped its body. A draft made from an agent-written template keeps its blocks, so its body stays editable.

**Email gaps, part C: sequences (MCPWRITES.2, 30 Nov 2026).** Richard: Claude may read sequences and their numbers and build or change a DRAFT of emails and waits; switching one on, and anything on a live one, stays in the CRM's builder. `list_email_sequences`, `get_email_sequence` (what is live, any unpublished draft, and for manager tier the counts from `loadSequenceStats`, `src/lib/sequences/stats.js`, shared with the stats route: totals only, nobody named), `create_email_sequence_draft` (always status `draft`; trigger `manual` unless a checked one is given, see the next paragraph) and `update_email_sequence_draft` (name, description and the WHOLE list of steps, compiled to a straight-line graph, judged by `validateGraph`, written to `draft_graph` only). All table access is in `src/lib/sequences-for-agents.js`, whose only writes are that insert and an update pinned to the studio AND `status = 'draft'`; its test reads the source to pin that there is no publish, no enrolment, no `sequence_steps` write, no status but `'draft'` and no trigger outside the allow-list. The tool guard refuses any tool file naming `publishSequence`, `publish_sequence_steps` or `enrolContacts`. Refused, never flattened: a sequence that is not a draft, a pipeline board's follow-up (fails closed), and a draft holding anything but emails and waits. A template used as a step makes that template non-editable from Claude (part B).

**Sequence drafts: checked triggers (MCPSEQTRIGGER.1, 1 Dec 2026).** Part C left every draft on the manual trigger because trigger config has no validation in the engine. Richard chose a short fixed list, each checked against the studio's real data, over "any trigger the CRM offers". `create_email_sequence_draft` and `update_email_sequence_draft` take an optional `trigger`, and `get_email_sequence` returns the same shape: `{ type: "manual" }`, `{ type: "tag_added", tag }` (the tag must be in `studioTagVocabulary`), `{ type: "pipeline_stage_change", to_stage, from_stage? }` (slugs of live stages on a switched-on board, from `loadStageCoverage`), `{ type: "contact_created" }`, and `{ type: "paid_trial_purchased" }` (stored as `paid_trial_checkout_purchased` or `un1t_paid_trial_purchased` by the studio's one kind of switched-on paid-trial board, the mapping `ENTRY_TRIGGERS_BY_MODULE` already holds). `resolveAgentTrigger` (`src/lib/sequence-triggers-for-agents.js`) does the check and the translation to `trigger_type` / `trigger_config`; a refusal is `invalid_input` with the valid choices and the studio's real tags or stages named, and a failed read of those is a failed call. The trigger rides the same draft-pinned update, so it never lands on a live sequence, the tools still never write a status, and a trigger on a draft starts nothing (every trigger reads `status = 'active'`). A stage that already has a follow-up (the board's own, or a live sequence aimed at it) or sits on two boards is saved with a `warnings` list (Richard's call). A draft whose trigger the CRM set to something outside the list shows as `{ type: "set_in_crm", crm_trigger }` and is not replaced from Claude. When the draft has an unpublished graph its `trigger` copy is kept in step; the row is what the engine reads.

**Class bookings (MCPWRITES.3, 30 Nov 2026).** `book_class`, `cancel_class_booking` and `move_class_booking` take a `contact_id` and the `occurrence_id` that `get_classes` returns, never a platform id, at the BOOKING studio. Gate: Contacts there, and the contact readable through `ctx`; at a Glofox studio the contact must be homed there (the staff route's rule), at a un1t.online studio `gateUn1tStaffBooking` decides (writes switched on, an account at the studio). The work is `src/lib/staff-class-bookings.js` over `bookingOpsFor`: see `docs/rules/integrations.md`. Outcomes: done; the platform's refusal as a `conflict` in its own words; an unknown outcome as a `conflict` that says to check the roster; never `tool_failed` for a write that may have landed. After a un1t.online cancel the answer says what the studio's fee rules will do (`staffLateCancelNote` over `lateCancelQuote`, reads only) and never changes a fee. No tool messages the member. Live tests are on the owner's own contact at each real studio: there is no test studio with a booking platform.

**Duplicate.** Copies a campaign to a new draft (`buildCampaignDuplicate`, `src/lib/campaign-duplicate.js`, shared with the CRM's Duplicate route). Unlike the CRM's Duplicate button, the tool drops A/B and resend settings, and refuses a resend (a source with `parent_campaign_id`: duplicate the original instead). Refuses a source not on the marketing stream. Reports `sends_as` via `describeFromAddress`, so a copied own from address is shown and approved.

**Audience sample.** `sample_email_audience`: at most 50 rows (`PREVIEW_MAX_PAGE_SIZE`) from the eligible audience, each first name, masked email and pipeline stage only; never phone, full email or contact id (`src/lib/email-audience-sample.js`).

**Audience check (AUDCHECK.1).** `check_email_audience` (read-only, `emailGate`): the eligible email audience of a filter, a saved segment or a campaign, broken down as COUNTS ONLY by `emailAudienceBreakdown` (`src/lib/audience-breakdown.js`): current members here and at any studio, people holding unused paid class-pack credits here and at any studio (`pack_holders`, PACKHOLD.1 and PACKHOLD.2: a class pack bought on the offers page at a Glofox studio included), people who bought a membership / a class pack (5 classes or more) / anything in the last N days (7 to 90, default 21) at any studio, the stage at this studio, and how many were already sent each of up to 5 named campaigns of this studio (another studio's campaign is `not_found`). It reads the audience through the send path's own builder and counts with the same loaders the audience filters use (`audience-fact-loaders.js`), so a filter and the check of it cannot disagree. A failed read is an error, never a zero; an audience over 50,000 people is refused. There is no staff screen for it yet.

**Saved lists (AUDLISTS.1, mig 882).** `list_contact_lists` (read-only) and `create_contact_list` (a write: Email, plus Contacts to write, the saved-segment gates): a list is a named snapshot of the people an audience filter or saved segment MATCHES at the studio, marked `created_via: 'mcp'`. A later filter includes or excludes it with the `contact_list` field. No tool deletes a list or adds to one; a filter with no rows is refused, so "everyone" is never saved. Both tools go through `src/lib/contact-lists.js` and name no table themselves.

**Segments.** `create_email_segment` / `update_email_segment` (name <= 120 chars; a duplicate name is a `conflict`). An edit is refused when any sequence, of any status, starts from the segment. `delete_email_segment` (MCPWRITES.2) deletes one under the same no-sequence rule, which is stricter than the CRM's own delete.

**Templates.** `src/lib/email-templates-for-agents.js` (outside `agent-tools/`). Marketing only: category `transactional`/`reminder` is excluded, as is any template linked as an event-type, event-type-reminder, race confirmation or race reminder template. A template whose body or subject carries a merge tag a campaign cannot fill is refused, naming the first such tag. A template used by sequence steps stays listable. The body is editable in the CRM only.

### Inbox catch-up (MCPINBOX.1)

Design: `docs/superpowers/specs/2026-11-29-mcp-inbox-read-design.md`. Read-only; no migration.

**Tools** (three, `src/lib/agent-tools/`, all `inboxGate` = the WEB `whatsapp` key at the resolved studio): `list_inbox_conversations` (queue counts and up to 50 threads from one queue: `needs_reply`, `follow_up`, `waiting`, `all`, `mia_help`, `pending_approval`), `get_inbox_conversation` (one thread, 50 messages a page, `before` pages back) and `get_inbox_catchup` (a period of at most 7 studio calendar days: every thread where a customer wrote or a person or Mia replied, with its messages in the period, totals and the queue counts now). WhatsApp and Instagram only: no Mail, no SMS (there is none).

**Reads.** All in `src/lib/inbox-for-agents.js` (outside `agent-tools/`), on the service role: conversations by `location_id`, messages and pending `agent_membership_requests` by conversation ids. The list is what the screen reads (latest 50 per channel merged with the active set) and the queues are `shared/inbox-queues.js`. Nothing writes: `unread_count`, the resolved state, Mia and the follow-up columns are untouched.

**What comes back.** Customer name (contact, else the profile name; a name that is a phone number is dropped), `contact_id`, a masked address (`•••• 4567`, `number_hidden` for a BSUID-only thread, `ao•••` for an Instagram handle), queue membership, `handled_by` (`mia`, `person`, `unclaimed`, `paused`), the owner's name, wait times, snooze, the kinds of pending Approvals requests, the WhatsApp reply window. A message carries `from` (`customer`, `mia`, `staff` with the name when the row has `sent_by`, `broadcast`, `automated`; an Instagram reply typed in the Instagram app is `staff`), its type, its text (a voice note's transcript; never a media URL) and `failed`. Message text is returned as written.

**Caps.** Catch-up: 60 threads, the latest 30 messages of each, 1,000 characters a message, 1,000 messages and 300 conversations read per channel; `truncated` names what was cut. A thread whose only traffic in the period was a broadcast or an automated send is left out (those sends do not move `last_message_at`, and a broadcast day would bury the conversations). `partial` names a best-effort read that failed (`pending_approvals`, `older_waiting_threads`); a failed conversation or message read fails the call.

### WhatsApp broadcasts, drafts only (MCPWABROADCAST.1 and .2)

Richard, 30 Nov 2026: Claude prepares a broadcast, a person presses Send. Round two (the same day, his answers to the seven open decisions) added typed variable values, the send time the person gave, a pace, a discard, the made-by marker and a test message to the person's own number. Migration 883. Before this, a broadcast prepared for the owner was an `INSERT` by SQL with a hand-built `id in [...]` filter (30 of the last 34 broadcasts in 60 days used a hand-made id list).

**Tools** (nine, `src/lib/agent-tools/`, all `broadcastGate` = the WEB `whatsapp` key at the resolved studio, the key the broadcast routes check): `list_whatsapp_templates` (up to 100: the approved wording, the variables, the buttons, `usable` and, when not, why), `count_whatsapp_audience` (matched, reachable, why the rest fall out, how many the studio's frequency cap would hold back right now, and what is left of Meta's daily limit on the number), `sample_whatsapp_audience` (up to 50: first name, masked number, stage), `list_whatsapp_broadcasts`, `get_whatsapp_broadcast` (a draft's wording, variables, audience, asked-for time, pace and warnings; a started one's results as counts), `create_whatsapp_broadcast_draft`, `update_whatsapp_broadcast_draft`, `discard_whatsapp_broadcast_draft` and `send_whatsapp_broadcast_test`. There is no tool that sends a broadcast, schedules one, resumes one or deletes one.

**Table access.** All in `src/lib/whatsapp-broadcasts-for-agents.js` (outside `agent-tools/`), on the service role: templates and broadcasts by `location_id`, recipients only as a head count by a broadcast id already resolved at the studio. Three writes: the draft insert (`status: 'draft'`, no scheduled time, `created_via: 'mcp'`), the draft update (pinned to the studio, `status = 'draft'`, `paused_at IS NULL`) and the discard (`status: 'cancelled'`, pinned the same way and to `created_via = 'mcp'`). The audience numbers come from the send path's own builders (`buildWhatsAppAudienceAsync`, `computeWhatsAppReachabilitySummary`), so the count, the sample and the send resolve one query path. A failed count fails the call: `computeWhatsAppReachabilitySummary` now throws on a failed read (it used to answer 0, on the web count too).

**What a draft can hold.** An APPROVED template of the same studio that a broadcast can fill in (not one with a header variable, a media header with no stored file, a code button, or a login-code template). Each body variable is a contact field (`first_name`, `name`, `location_name`, `company_name`) or typed text given as `{ "text": "…" }` (one line, at most 200 characters). Typed text is stored as `{ text }` and `resolveContactField` sends it as written, so a word that is also a contact column (`email`) is sent as that word; a bare string that is not one of the four fields is refused. A template whose button link ends in a variable takes `button_link_value` (no spaces, at most 100 characters), stored the same typed way; left out, the draft is saved with a warning and the CRM's Send refuses it until it is set. No header file is set from here. The audience is a saved segment or an inline filter with at least one row; a filter that names more than 204 contacts by id (`AGENT_ID_LIST_MAX`) is refused before anything is counted or saved, with the numbers in the message (longer lists are for saved lists).

**Send time.** `send_at` is the time the PERSON gave (a studio wall-clock time, in the future, at most 90 days out); the tool descriptions tell the client never to choose or suggest one. It is stored in `whatsapp_broadcasts.requested_send_at`, which nothing sends on: the cron reads `status` and `scheduled_at`. The editor shows "Send time asked for" with a **Schedule for <time>** button, which saves the page and makes the ordinary signed-in schedule PUT (`status: 'scheduled'`, `scheduled_at`), with its future-time check and the sign-off gate. No time, or "send now": the person presses Send.

**Pace.** `pace: { per_day, from, to }` makes the draft a drip (`delivery_mode: 'drip'`, `daily_cap`, the send window on the studio's clock, default 09:00 to 20:00); `null` is a blast. It is draft content: a drip starts only when a person presses Send, and the editor shows the pace on the draft. A paced draft is not warned about Meta's daily limit (a drip is held to it tick by tick).

**Discard.** Only an unsent draft an agent made (`created_via = 'mcp'`), set to `cancelled`, never deleted; a person's draft and anything scheduled, sending, sent or stopped part-way is refused. A person can delete the cancelled row in the CRM.

**The test message.** `send_whatsapp_broadcast_test` is the one tool that sends a WhatsApp message: one template message, the draft's own variables filled in for the person, from the number the broadcast would use, to the person's OWN number. That number is the caller's row in `staff_whatsapp_test_numbers` (mig 883), set only on the **WhatsApp test messages** card on `/account` (`WhatsAppTestNumberCard.jsx`, `/api/account/whatsapp-test-number`: signed-in session, own row, refused under "View as", `waPhoneFromPhone`). With none set, the tool answers with that page's link. The send is `sendBroadcastTestToSelf` in `src/lib/whatsapp-broadcast-test-for-agents.js`; it writes nothing, is refused for a broadcast that has started, for a template the CRM could not send and for one with a form button, and is limited to 5 an hour per person. A test is a real, billed message and counts toward Meta's daily limit at Meta; it is not logged as a `whatsapp_messages` row.

**How the person is told.** The create and update results carry `open_url` (`/communications/sent/whatsapp/<id>`, the signed-in editor), the message as it would read for a made-up person, the audience counts and `warnings`: the sentences the CRM's Send would refuse or hold the draft for (no number switched on for the template's account, a RED or FLAGGED number, an audience over Meta's daily limit, the studio's sign-off window, a missing link value, a template no longer approved, no audience filter, an asked-for time that has passed). The warnings are advisory; the CRM runs its own checks when Send is pressed. The editor says "Prepared with Claude" on a draft an agent made, shows each variable's value in its own box (a contact field or the typed text), and saves its own state before it sends, so what goes out is what the person saw on the page.

**Editing.** Only a draft nothing has been sent from: a scheduled, sending, sent or cancelled broadcast, and a blast the breaker stopped part-way (back in `draft` with recipients recorded), are the CRM's. A change to the template, the variables, the audience or the pace withdraws an organisation admin's sign-off, as an edit in the CRM does; a change to the name or the asked-for time does not. A draft a person made in the CRM can be read, counted, renamed and edited; its own variable mapping is kept unless `variables` or a new template is given.

**Variable values, everywhere.** `variable_mapping` values are a field-name string or `{ text }` (`src/lib/whatsapp-variable-values.js`). The broadcast editor writes typed text as `{ text }` and shows either form; the send composer (`/communications/send`) still writes plain strings, which keep the old meaning (a contact column of that name if there is one, otherwise sent as written). The editor's "Pipeline Stage" choice is gone (`pipeline_stage` is not a column, so it sent those words); a stored `pipeline_stage` now resolves to the contact's stage.

## Pay subdomain (`pay.ccfautos.com`)

Buyer-facing deposit pages live on a separate hostname from the CRM. Same Vercel project — multi-domain via hostname-aware middleware. The CRM stays at `crm.un1tdublin.com`; everything except the deposit pages + their backing public API is 404'd on the pay hostname so buyers never see CRM URLs.

**Implementation.** `src/proxy.js` checks `request.headers.get('host')` first thing:

- If hostname matches `PAY_HOSTNAME` (env, defaults to `pay.ccfautos.com`):
  - Allow `/deposit/*` and `/api/public/deposit/*` through unauthenticated
  - Allow `/_next/*`, `/favicon.ico`, `/robots.txt` (framework assets)
  - 404 everything else (don't redirect — that would leak the CRM URL)
- Otherwise (CRM hostname) — existing auth logic runs.

**Critical layout gotcha:** the deposit page lives at `src/app/deposit/[token]/page.js`, NOT under `/cars/deposit/`. Reason: `src/app/cars/layout.js` runs `getCurrentUser()` + `redirect('/login')` for unauthenticated visitors, and that fires BEFORE the page renders even if middleware allows the route. Anything under `/cars/*` inherits that auth gate. Public buyer pages must live OUTSIDE the `/cars` route segment.

**URL generation.** `src/lib/app-url.js → getDepositBaseUrl()` is the canonical helper for buyer-facing deposit links. Reads `DEPOSIT_BASE_URL`, falls back to `NEXT_PUBLIC_APP_URL`. Three places use it: `/api/cars/[id]/issue-deposit-link` (the link in the SMS), `/api/public/deposit/[token]/accept-and-pay` (Revolut's `redirect_url` so the hosted-page fallback bounces back to the same domain the buyer started on), and `DepositCard.jsx` ('View public deposit page' operator preview link via `NEXT_PUBLIC_DEPOSIT_BASE_URL`).

**DNS setup.** CNAME `pay.ccfautos.com → cname.vercel-dns.com`. Add the domain in Vercel → Settings → Domains. SSL auto-provisioned within ~1 minute of DNS resolving.

**TLS on `*.repset.ie` is the exception to "auto-provisioned".** repset.ie's DNS is at Cloudflare, not Vercel, so Vercel cannot plant the DNS challenge a wildcard needs and never renews it; `.github/workflows/wildcard-cert.yml` re-issues it monthly-when-due (starts a Vercel order, writes the `_acme-challenge.repset.ie` TXT through the Cloudflare API, then `vercel certs issue`). Custom-certificate upload is Enterprise-only, so that is the only shape that works on Pro. Secrets, the manual run and the manual fallback: [`docs/ops/wildcard-cert-renewal.md`](../ops/wildcard-cert-renewal.md).


## Cars deposit feature

End-to-end flow: operator clicks one button on a car → copies the tokenised link and shares it with the buyer (it was texted via Twilio until TWILIO-RETIRE.1) → buyer opens `pay.ccfautos.com/deposit/<token>` → reads T&Cs → ticks accept → Revolut embedded checkout widget mounts inline → buyer pays via card / Apple Pay / Google Pay / Revolut Pay → webhook flips the car to **Deposit paid** with audit trail.

**Schema (mig 044, 046, 047, 078).** `cars` row gets:
- `deposit_token` (UUID, unique, indexed) — the public URL key. **Rotates on every issue.**
- `deposit_token_expires_at` — 24h from last issue. Public endpoints reject expired tokens with HTTP 410 + `{ code: 'TOKEN_EXPIRED' }`.
- `deposit_amount` — per-car override of `locations.car_deposit_default_amount` (default €500).
- `deposit_link_sent_at` (the issue time) + `deposit_link_sent_via` (`'sms'` for the Twilio era; NULL since TWILIO-RETIRE.1 — nothing is sent from the CRM).
- `deposit_terms_accepted_at` + `_ip` + `_version` — evidence trail. Version snapshot at acceptance time so if the operator edits T&Cs later, the buyer's accepted version is preserved.
- `deposit_revolut_order_id` + `_checkout_url` — Revolut order linkage.
- `deposit_status` — `null → sent → terms_accepted → paid` (terminal happy path; `cancelled`, `failed`, `refunded` for sad paths).
- `deposit_paid_at` + `deposit_paid_amount`.
- `deposit_receipt_sent_at` (mig 078) — idempotency stamp for the buyer-facing receipt SMS. History only since TWILIO-RETIRE.1.

`locations` gets `car_deposit_default_amount`, `car_deposit_terms` (operator-editable text), `car_deposit_terms_version` (bumped server-side every time the wording changes), `car_deposit_whatsapp_template_id` (unused after the Twilio switch — kept in schema for now, can be dropped in a follow-up mig), and `car_deposit_receipt_sms_enabled` (mig 078 — the receipt-SMS opt-in; unread since TWILIO-RETIRE.1).

**Token rotation.** Every call to `/api/cars/[id]/issue-deposit-link` generates a fresh `deposit_token` (unless the deposit is already paid — then keeps the existing token so the receipt URL stays valid). Old URLs become 404s. Limits the blast radius if a link is forwarded somewhere it shouldn't be. Same call also sets `deposit_token_expires_at = NOW() + 24h` and clears any in-flight Revolut order linkage so the next accept-and-pay creates a fresh order under the new token's idempotency key.

**System notes (mig 047).** `car_notes` table holds two kinds of entries: `manual` (operator-typed) and `system` (auto-generated). Every `issue-deposit-link` call inserts a system note with the URL. The note's URL renders as a clickable link with a copy-to-clipboard button in the UI — exactly the affordance an operator needs when they want to copy / re-test / re-share a link without re-clicking the issue button. RLS-scoped via denormalised `location_id`.

**Public page (`src/app/deposit/[token]/page.js`).** Renders `<CarDepositPage>` (a client component). Page loads → fetches deposit data → renders T&Cs + accept checkbox → ticks accept → mounts the Revolut embedded checkout widget → buyer submits → SDK calls `createOrder` callback which POSTs to `/api/public/deposit/[token]/accept-and-pay` → endpoint records the consent (timestamp + IP + terms version snapshot) and creates the Revolut order → returns the order token → SDK takes payment → `onSuccess` fires → page refetches deposit data → green confirmation card. The webhook is the authoritative DB-flip; the SDK callback is just for instant UX feedback.

**Operator UI.** `DepositCard.jsx` (dynamic-imported into `CarDetail.jsx`) shows the status badge, amount input, **Create / New deposit link** button, the new link with a Copy button, expiry countdown ("expires in 22h 14m"), and a 'View public page' preview link. `CarDepositSettings.jsx` (in `/settings/locations/[id]`) exposes the default amount + terms textarea — saving with changed terms bumps the version automatically.

**Deposit-paid receipt SMS (mig 078) — RETIRED** with Twilio (TWILIO-RETIRE.1). The Revolut webhook flips the deposit state, upserts the `orders` row, emits the `order.*` contact event and enrols the buyer's contact (matched by `cars.buyer_email` inside the car's organisation) in `order_*` sequences; a car with no `buyer_email` skips all three (REVOLUT.1 — before it the select never read `buyer_email`, so none of them ever ran). The public deposit page shows the paid receipt.

**Concurrency.** Each car is fully isolated end-to-end (`deposit_token`, `deposit_revolut_order_id`, `deposit_revolut_checkout_url`, idempotency key all keyed off the car). 4-5 simultaneous deposits work without contention — Postgres serializes UPDATEs naturally on different rows, Vercel scales horizontally per request, Revolut webhooks land in different car rows. Only edge case: two operators issuing the same car at the exact same moment would race — easy to fix with row-level lock if it ever matters.


## Mailbox connector (IMAP/SMTP) — secrets at rest

`src/lib/mail/secret-box.js` (AES-256-GCM) + `src/lib/mail/auth-strategy.js`. Applies to `email_mailbox_credentials` — the table holding a **customer's** mailbox login for the IMAP connector (mailboxes on domains whose MX we will never control, e.g. `hatchstreet@un1t.com`). Design doc: `docs/superpowers/specs/2026-08-26-imap-mailbox-connector-design.md` §6.

**Why this one is encrypted when `xero_connections` and `recon_mailboxes` are not.** Those hold *our* tokens for *our* accounts, and a leak costs us a re-auth we perform ourselves (mig 029 says as much, in a `TODO`). This table holds a *customer's* IMAP app password, which is total mailbox authority — read every message the account ever received, and send as them. The same DB-level disclosure that costs us a Xero reconnect costs an operator their entire correspondence. The precedent deliberately does not transfer.

**The key must not live in the database it protects**, which rules out Supabase Vault and a pgcrypto key in a table. It lives in `MAILBOX_SECRET_KEY` on Vercel; the database only ever sees ciphertext.

### Generating the key

```bash
openssl rand -base64 32        # 44 characters, e.g. 8Jx…= — this is the whole value
```

Must decode to **exactly 32 bytes**. `secret-box.js` validates the alphabet and the decoded length and throws naming the variable if either is wrong — Node's base64 decoder silently skips characters outside the alphabet, so an unchecked typo would decode to *something* and surface later as every mailbox in the estate failing to decrypt at once. url-safe base64 (`-`/`_`) is accepted and normalised.

Set it in **Vercel → Settings → Environment Variables** on **Production only**.

🔴 **Do NOT set a second key on Preview.** This section originally said to set a
different key per environment, on the reasoning that a preview must not be able to
decrypt production credentials. That goal is right and the instruction was wrong,
because **previews in this project run against the PRODUCTION Supabase** — there is
no preview database. So a second key does not isolate anything useful: it stops a
preview *reading* prod credentials, but the moment anyone connects a mailbox from a
preview URL the ciphertext lands in the **production** `email_mailbox_credentials`
table sealed with a key production cannot open. That mailbox then reports
`decrypt_failed` for ever, and the only fix is deleting and re-entering the
credential.

Leaving it unset on Preview is strictly better: `isConfigured()` returns false, the
connect route refuses with 503, and a preview URL can neither read a production
credential nor write a poisoned row. Local `.env.local` does not matter either way —
local dev has no database at all.

### Fail-closed behaviour (do not "fix" this)

| Situation | What happens |
|---|---|
| `MAILBOX_SECRET_KEY` unset or malformed | `isConfigured()` → `false`; `seal()`/`open()` throw naming the variable; `resolveAuth()` returns `not_configured` |
| Ciphertext will not open under the current key | `resolveAuth()` returns `decrypt_failed` |
| Column tampered / truncated | GCM tag check fails → `decrypt_failed` |

There is **no plaintext fallback, in any environment.** A fallback would silently write a customer's password to the database in the clear on the one deploy where the env var was forgotten, and nothing downstream could tell afterwards. This is the one place where "never trade a silent failure for a louder one" points the other way: the loud failure is a mailbox that will not connect until an env var is set; the silent one is a plaintext credential leak.

Note the deliberate split between `not_configured` and `decrypt_failed`. A missing env var flips **every** mailbox at once, which reads like a key compromise if it reports as `decrypt_failed` — so the resolver checks the key before attempting the open.

### Ciphertext format

```
v1:<base64 12-byte IV>:<base64 16-byte GCM tag>:<base64 ciphertext>
```

A fresh IV per `seal()` (GCM nonce reuse under one key is catastrophic). The `v1:` prefix is the rotation seam: `open()` refuses any other version by name, so a half-finished rotation reads as "this deploy cannot read that row", not as a corrupt database.

### Rotating the key

Rotation is a **re-encrypt**, not a swap: the old ciphertexts are unreadable the moment the old key leaves the environment. Nothing in the estate does this automatically, so it is a deliberate, staffed operation.

1. Generate the new key (`openssl rand -base64 32`). Keep the current one — you need both.
2. Teach `open()` the second key: add a `v2:` branch reading `MAILBOX_SECRET_KEY_NEXT`, keeping `v1:` on the existing key, and have `seal()` emit `v2:`. Deploy that first, with **both** env vars set. Now every write is on the new key and every read still works.
3. Re-encrypt in place: for each `email_mailbox_credentials` row, `open()` then `seal()` each of `secret_ciphertext`, `oauth_access_token_ciphertext`, `oauth_refresh_token_ciphertext`, and write back. Run it as a one-off script or an admin route — never as a migration, because the key is not available to the database.
4. Verify no `v1:` prefix survives: `select count(*) from email_mailbox_credentials where secret_ciphertext like 'v1:%'` (and the two oauth columns) must be **0**.
5. Only then remove the old key and the `v1:` branch. Removing it before step 4 reads zero is what turns a rotation into a mass lockout.

If the old key is already lost, there is no recovery: clear the credential columns and have each operator reconnect their mailbox. Say so plainly rather than leaving rows that fail forever.

### Handling rules

- The ciphertext columns are **never** selected by any GET. Write-only from the operator's side; the UI shows connection *state*, never the value and never any character of it (presence only, `SECRET_MASK` from `src/lib/secret-keys.js`; SECRETTAILS.1).
- `resolveAuth()` (`src/lib/mail/auth-strategy.js`) is the only reader. It returns `{ user, pass }` or `{ user, accessToken }` — never a raw secret to be passed around — and **never throws, and never puts the secret in an error string**, because those strings land in `email_mailbox_ingress.last_error` and on the operator's screen.
- Gate credential writes with `guardMailboxAdmin` (master or owner-at-location) and write an audit event on every connect / disconnect / credential change.

---

## Mailbox connector — operator runbook

The half of the connector that is not code. `MAILBOX_SECRET_KEY` and the crypto
are above; this is what someone actually does at Settings → Locations → *studio*
→ Email, and what to do when it stops working.

### Connecting an account

1. **Get an app password**, not the account password. Google: the account needs
   2-step verification on, then Google Account → Security → App passwords. The
   Workspace admin can disable app passwords org-wide — if the option is absent,
   that is why, and no amount of retrying will produce one.
2. Settings → Locations → *studio* → Email → the account's **Connection**
   section → fill in the login and Save.
3. The login is **proven against the real server before anything is stored.** A
   typo fails in the form, while you are still looking at it. Nothing is written
   on a failure — there is no half-connected state to clean up.
4. Mail starts arriving as tickets within five minutes. **Nothing already in the
   mailbox is imported** — the first poll anchors at the current newest message
   and ingests nothing. That is deliberate: new mail only, no backfill, ever.

The **outgoing server is optional and it IS the opt-in for replying as that
address.** Fill it in and replies leave over that account's own SMTP, signed by
the provider and aligned with its DMARC. Leave it blank and mail still arrives
over IMAP while replies keep leaving through Postmark — a supported, normal
state, not a half-configuration.

⚠️ **465 is implicit TLS (secure ON); 587 is STARTTLS (secure OFF).** Pairing 587
with secure ON is the single most common misconfiguration in any SMTP connector
and it fails as an opaque connect timeout rather than a TLS error.

### Rotating an app password

🔴 **Save a new password on the existing connection. Do NOT disconnect first.**

Disconnect deletes the poll cursor, and reconnecting cold-starts the folder —
which anchors at the newest message and ingests nothing. **Everything that
arrived between the old password dying and the reconnect is skipped, silently.**
Saving over the connection keeps the cursor, so the backlog is collected on the
next tick.

The per-location connected-mailbox cap never counts the account you are editing,
precisely so a studio sitting on the limit can still do this.

A verified save also clears the failure state — `consecutive_failures`,
`paused_until` and `last_error` — so polling resumes on the next tick rather
than waiting out a backoff that can be up to 24 hours.

### Disconnecting

Removes the credential, returns the account to Postmark for both directions, and
deletes the poll cursor. Tickets and messages already filed are untouched.
Reconnecting later starts fresh from the newest message.

### Diagnosing a mailbox that stopped receiving

The Connection section shows the state. Read it in this order:

| What you see | What it means | What to do |
|---|---|---|
| **Paused**, error mentions an app password | The provider refused the login — almost always a revoked or expired app password, or 2SV reset | Generate a new app password and **save it over the connection** (see above) |
| **Paused**, "could not reach the mail server" | Host or port wrong, or the provider is having an outage | Check the incoming server and port; if they are right, wait |
| **Waiting for the first check** | Connected, never polled yet | Wait one tick (5 min) |
| Connected, no tickets, no error | Genuinely quiet, or mail is going somewhere else | Send a test message to the address and watch |

**The error text is a category, never the mail server's own words.** That is
deliberate: the card is readable by an owner, and echoing a remote server's
response there would turn it into a probe. The detail is in the logs.

**A tenant failing to authenticate does not stale the cron.** The poller stamps
its heartbeat as long as it could read its mailbox list — a revoked password is
an operator's problem, not an outage, and it is recorded per mailbox instead.

### Two things the connector deliberately does not do

- **Read-state and deletions are never synced.** Reading or archiving a message
  in the mail client changes nothing here, and vice versa. The CRM is a record of
  correspondence; a ticket vanishing because someone tidied an inbox would be a
  worse outcome than one that lingers.
- **A reply sent from the mail client keeps no attachments.** The text and the
  fact of the reply are filed (that is what stops the double-reply); the files
  are not. They remain in the recipient's inbox and in the provider's Sent
  folder.

### If it is a Microsoft account

It cannot be connected. Exchange Online no longer allows a mailbox password over
IMAP, so these need a Microsoft sign-in rather than a password — see §2.1 of the
design doc. The preset is present and disabled with that reason on the card.
