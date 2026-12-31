import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'
import { resolveBrand, isFrameworkAsset } from '@/lib/brands'
import { resolveTenantDomainBrand } from '@/lib/tenant-domains-edge'
import {
  publicOrgIdForHost,
  listPublicPageSlugs,
  isPublicPagePath,
  withPublicPageHeader,
  PUBLIC_PAGE_HEADER,
} from '@/lib/public-pages-edge'
import { isApiKeyToken, sha256HexEdge } from '@/lib/api-keys-edge'
import { isWidgetToken, isWidgetRequest } from '@/lib/widget-gate-edge'
import { jwtClientId, cookieSessionUser } from '@/lib/oauth-token-edge'
import { readSupportModeEdge, decideSupportWriteBlock } from '@/lib/support-session-edge'
import { decideLegacyHostRedirect } from '@/lib/legacy-host-redirect'
import { decideStaffWebLock, STUDIO_SESSION_COOKIE } from '@/lib/staff-web-lock'
import { RESERVED_PAGE_SLUGS } from '@/lib/page-slug'

// PROXY.1 — renamed from middleware → proxy for the Next.js 16 "proxy"
// file convention (the old "middleware" name is deprecated and the
// Vercel build pipeline now hard-fails on it). Behaviour is unchanged.
// REDEPLOY 2026-05-30 — force a fresh middleware bundle. The edge
// proxy chunk on production had gone stale: /event-pay/ (added to
// publicPaths in #212) was still being gated to /login while older
// entries like /studio-login resolved public, proving the deployed
// middleware predated #212. Touching this file changes its content
// hash so Next re-emits the middleware on the next build.
export async function proxy(request) {
  const hostname = request.headers.get('host') || ''

  // ── x-public-page is OURS (PAGES.1) ──────────────────────────────
  // The proxy stamps it on a request it admitted as a database-driven public
  // page, and AppShellServer trusts it to render that page bare. A client must
  // never be able to send it, so a copy arriving on the wire is deleted before
  // any gate runs, and every pass-through below re-states the request headers
  // (without it) so the downstream request really loses it: a bare
  // NextResponse.next() forwards the original headers untouched.
  const hadForgedPageHeader = request.headers.has(PUBLIC_PAGE_HEADER)
  if (hadForgedPageHeader) request.headers.delete(PUBLIC_PAGE_HEADER)
  const pass = () => (hadForgedPageHeader
    ? NextResponse.next({ request: { headers: request.headers } })
    : NextResponse.next())

  // ── Legacy CRM host → canonical repset host (REPSET-P6.S2) ───────
  // Env-gated safety valve, default OFF. When REDIRECT_LEGACY_CRM_HOST=1,
  // GET/HEAD page requests arriving on the exact legacy host
  // (crm.un1tdublin.com) 308 to https://crm.repset.ie preserving the full
  // path + query. The decision table — flag, exact-host match, method,
  // the /api/* + /auth/callback + /reset-password exclusions — is pure
  // and unit-tested in src/lib/legacy-host-redirect.test.js. Because it
  // matches ONLY the exact CRM host it cannot interfere with the brand
  // hosts resolved below (marketing un1tdublin.com, pay.ccfautos.com,
  // DB-tier tenant domains all fall straight through).
  {
    const legacy = decideLegacyHostRedirect({
      enabled: process.env.REDIRECT_LEGACY_CRM_HOST === '1',
      host: hostname,
      method: request.method,
      pathname: request.nextUrl.pathname,
      search: request.nextUrl.search,
    })
    if (legacy) {
      return NextResponse.redirect(legacy.location, legacy.status)
    }
  }

  // ── Multi-brand routing (MULTIBRAND.1) ───────────────────────────
  // Tenant brands sharing this deployment (pay.ccfautos.com, the
  // un1tdublin.com marketing site, future partner studios, etc.)
  // are declared as data in src/lib/brands.js. resolveBrand() returns
  // null on the default CRM hostname so we fall through to the CRM
  // auth path below; otherwise it returns a brand entry and we apply
  // the per-brand allowlist + handler.
  //
  // Two handlers per brand:
  //   • 'reject'   — disallowed paths 404 (buyer-facing payment
  //                   hostnames that must not hint at the CRM's
  //                   existence)
  //   • 'rewrite'  — disallowed paths rewrite to a marketing
  //                   landing (public marketing hosts)
  //
  // Adding a third brand is one entry in src/lib/brands.js — no
  // edit to this file required.
  let brand = resolveBrand(hostname)

  // ── DB tier (SAAS-8, tenant_domains — mig 415) ───────────────────
  // Consulted ONLY when the in-code registry misses, so the live
  // hostnames above never pay the lookup and behave identically even
  // with the DB slow/down/empty. The module holds a ~5-min in-memory
  // cache of the active rows (failures cached too), so per-request
  // cost here is an in-memory scan; any error resolves null and the
  // request falls through to the CRM auth gate below exactly as an
  // unknown hostname does today. A DB brand returns the same shape as
  // resolveBrand (+ organizationId) and rides the identical handler
  // block — including the in-proxy root "/" rewrite, which DB brands
  // depend on outright (the next.config host rewrites are build-baked
  // and only cover un1tdublin.com).
  if (!brand) {
    brand = await resolveTenantDomainBrand(hostname)
  }
  if (brand) {
    const path = request.nextUrl.pathname
    // Framework assets pass through unconditionally — the brand
    // landing page itself can't render without them.
    if (isFrameworkAsset(path)) return pass()

    // Root path handling. 'rewrite' brands map "/" to a landing
    // (e.g. /welcome) so the URL bar stays clean; 'reject' brands
    // 404 "/" to keep the brand isolation tight.
    if (path === '/') {
      if (brand.rootHandler === 'rewrite') {
        return NextResponse.rewrite(new URL(brand.rootRewriteTo, request.url))
      }
      if (brand.rootHandler === 'reject') {
        return new NextResponse('Not found', { status: 404 })
      }
    }

    // Per-brand allowlist. Anything outside it gets the fallback
    // treatment for the brand (404 or rewrite home).
    let allowed = brand.allowedPaths.some((p) => path.startsWith(p))
    // PAGES.1 — a landing_pages row is a public page on this host too. The
    // brand carries its organisation (in-code UN1T brands and tenant_domains
    // rows both do; the car-business hosts have none and so no pages), and the
    // organisation's page slugs decide whether a path the brand's own list
    // misses is a page, and a DB outage answers the fallback list, so the
    // in-code admit/reject behaviour is exactly as it was. A path the brand
    // list DOES allow is checked too (one cached read, rewrite brands only):
    // when it is also a page it must carry the x-public-page header, or
    // AppShell renders it and then blanks it to /login (a tenant_domains
    // brand can list /trial, /start or /free-class, which have left
    // PUBLIC_PATHS since they became pages; /stillorgan and /hatch-street left the
    // lists the same way, studio pages being database pages). Only a 'rewrite' brand
    // (the marketing-site shape, whose strays go to a landing) serves pages: a
    // 'reject' brand is an isolated surface (host.un1tdublin.com serves the
    // host portal and 404s everything else, pay.* serves payments), and it can
    // carry an organizationId too, so the slug tier must not open it.
    let isDbPage = false
    if (brand.organizationId && brand.fallbackHandler === 'rewrite' && !path.startsWith('/api/')) {
      isDbPage = isPublicPagePath(path, await listPublicPageSlugs(brand.organizationId))
      allowed = allowed || isDbPage
    }
    if (isDbPage) {
      return NextResponse.next({ request: { headers: withPublicPageHeader(request.headers) } })
    }
    if (!allowed) {
      if (brand.fallbackHandler === 'reject') {
        return new NextResponse('Not found', { status: 404 })
      }
      if (brand.fallbackHandler === 'rewrite') {
        return NextResponse.rewrite(new URL(brand.fallbackRewriteTo, request.url))
      }
    }
    // Allowlisted brand path — let it through, no CRM auth gate.
    return pass()
  }

  // ── CRM hostname (default) — existing behaviour ──────────────────

  // ── SUPPORT-ACCESS — read-only support-session write block ───────
  // THE SECURITY CRUX (Repset Phase 3). A master helping a tenant can
  // open a READ-ONLY support session (mode=read_only, carried in the
  // signed `un1t_support` cookie). While that session is read-only,
  // EVERY state-changing request is rejected HERE — the single central
  // chokepoint that already runs on every request — so enforcement
  // never relies on hiding UI buttons. This deliberately runs BEFORE the
  // public-path / Bearer gates so nothing mutating can slip past it, and
  // it covers BOTH `/api/*` mutations AND Next.js server-action POSTs to
  // page routes (both arrive here as POST/PUT/PATCH/DELETE).
  //
  // FAIL CLOSED (see decideSupportWriteBlock): a write is allowed ONLY
  // when the mode is EXACTLY 'act_on_behalf'; a present-but-unverifiable
  // (tampered/corrupt) cookie resolves to read_only and blocks. GET/HEAD/
  // OPTIONS are always allowed. The ONLY mutating exceptions are the
  // support-session control routes (exit / switch-mode) + the
  // impersonation stop escape-hatch — a master must always be able to
  // leave or upgrade the session.
  {
    const support = await readSupportModeEdge(request)
    const decision = decideSupportWriteBlock(support, request.method, request.nextUrl.pathname)
    if (decision.block) {
      return NextResponse.json(
        {
          success: false,
          error: 'read_only_support_mode',
          message: 'Read-only support mode — writes are disabled. Switch to “Act on behalf” to make changes.',
        },
        { status: 403 }
      )
    }
  }

  // Public routes that don't require auth.
  // /tv/ — big-screen kiosk displays: /tv/live/[token] (HR live board +
  // its /challenges twin) and /tv/cast/[token] (UC Cast). Every board is
  // token-gated since W0.9c (the location-keyed /tv/[locationId] is gone);
  // the token in the URL is the bearer secret. TV browsers don't have CRM
  // accounts and shouldn't need them; the API endpoints under /api/public/
  // expose only display-safe data.
  // /ffmpeg/ — the self-hosted ffmpeg.wasm worker + core/wasm (landing-
  // page in-browser video compression). ffmpeg fetches these like a
  // public CDN asset; behind the auth gate the worker's subresource
  // fetches get a 307→/login (HTML) instead of the binary and ffmpeg
  // fails to load. They're non-sensitive open-source binaries — public.
  // /embed/ — the paste-anywhere iframe widgets (event signup). The
  // whole point is third-party sites iframing them for anonymous
  // visitors; without this entry the iframe showed a login redirect
  // (found in the 2026-06-10 audit — the page itself documents the
  // public-embed intent). Data access stays via /api/public/*.
  // /api/bridge/ — heart-rate bridge endpoints (heartbeat / samples /
  // scan). Pi devices running champ-bridge authenticate per-request with
  // their own `bbr_` bearer token, verified in-handler by verifyBridgeToken
  // (sha256 match against ble_bridges.api_token_hash) — same self-guarding
  // pattern as /api/webhooks/ (HMAC) and /api/cron/ (CRON_SECRET). Without
  // this entry every bridge call 307s to /login and never reaches the handler.
  // /api/fleet/ — the Pi fleet agent (FLEET-CMD.1). Exactly the /api/bridge/
  // case: the agent authenticates per-request with its own `fdv_` bearer,
  // verified in-handler by verifyFleetDeviceToken (sha256 match against
  // fleet_devices.api_token_hash), and both routes scope every read and write
  // to the device that token resolves to. Without this entry every agent call
  // 307s to /login — which is precisely how it failed on stillorgan-tv2 on
  // 2026-08-02: the agent received the login PAGE, tried to JSON.parse the
  // HTML, and crash-looped. NOTE the admin side (/api/admin/fleet/*) is
  // deliberately NOT here — that is session-authenticated staff surface.
  // /h/ — public host mailing-list signup pages (HOST-EMAIL.2); their backing
  // API (/api/public/host-list/) rides the existing /api/public/ prefix. The
  // per-host unsubscribe page (/unsubscribe/host/[token]) rides /unsubscribe/.
  // /view-email/ — WEBVIEW.1, the hosted "view in browser" copy of a campaign
  // (Gmail clips a message over ~102KB, taking the footer and its unsubscribe
  // link with it). Authorised by an HMAC token that names one campaign and no
  // contact, so there is no session to gate on and nothing personal behind it.
  // /race/ + /race-pay/ — AUDIT-13.B. next.config.js forever-rewrites
  // these to /event/ + /event-pay/ ("the critical ones — shared
  // externally"), but middleware runs BEFORE afterFiles rewrites, so the
  // proxy only ever sees the LEGACY path — and it was in no allowlist, so
  // every anonymous visitor 307'd to /login before the rewrite could fire.
  // Not dead config: Mia still MINTS these URLs today
  // (src/lib/agent/event-tools.js signup_url, `${appUrl}/race/<slug>`) and
  // both event register paths set the post-payment Revolut returnUrl to
  // `${baseUrl}/race/<slug>/confirmed`. So the audience is a customer in
  // WhatsApp and a payer coming back from a card form — neither can ever
  // have a session.
  // /oauth/consent — MCP.1. Supabase's OAuth server (Authorization Path) sends
  // a person here from an MCP client (Claude, Claude Code) with
  // ?authorization_id=…. They may have no session yet: the page itself sends
  // them to /login?redirect=<this path> and back, so the gate must let the
  // first hit through. The page approves nothing on its own.
  // /pay-link/ — UN1TDUN.1. The short pay link in a un1t.online payment
  // reminder (WhatsApp URL button). The member has no session; the random
  // token in the path is the only credential, and the page only redirects to
  // the invoice's hosted payment page. Trailing slash: /pay/<other> stays gated.
  // /buy/ — STAFFPAYLINK.1. A staff-sent payment link (WhatsApp "Pay now" after a
  // call) and where un1t.online's hosted checkout returns the customer
  // (?paid=1 / ?cancelled=1). No session; the 32-byte token in the path is the
  // only credential (only its sha256 is stored). Trailing slash: /buyers stays gated.
  // /pay-done/ — MIAHATCH.6. Where un1t.online's hosted checkout returns a
  // member after paying for a link Mia sent (?c=1 on cancel). The member has
  // no session; the 32-byte token in the path is the only credential, and the
  // page only triggers a payment check, it never proves one.
  // /account-deletion — PUBPATH.1. App-store compliance surface: it is the URL
  // registered in the Google Play Console's "Account Deletion URL" field
  // (docs/architecture/MOBILE.md — https://crm.un1tdublin.com/account-deletion,
  // i.e. THIS host) and the Apple Guideline 5.1.1(v) deletion page, so a store
  // reviewer with no session must reach it. It shipped auth-walled: the page's
  // own header says "Must be publicly accessible (no auth) so reviewers can
  // verify" while every anonymous hit 307'd to /login. Nothing personal is
  // behind it — it is static copy naming an email address.
  // /event/entry/ — EVENT-MOVE.6. The customer's own entry page (change
  // the date) from the link in their confirmation email; the signed token in
  // the path is its only credential. Already under '/event/', listed on its
  // own so narrowing '/event/' can never take it down (and with /event-pay/,
  // where a dearer change pays, the whole flow is public).
  // /book/manage/ — BOOKINGSELF.1. The customer's own booking page (cancel or
  // reschedule) from the {{manage_url}} link in booking confirmation and
  // reminder emails; the signed token in the path is its only credential.
  // Already under '/book/', listed on its own for the same reason.
  const publicPaths = ['/login', '/auth/callback', '/reset-password', '/book/', '/book/manage/', '/event/', '/event/entry/', '/event-pay/', '/race/', '/race-pay/', '/class-pay/', '/tv/', '/present/', '/api/public/', '/unsubscribe/', '/preferences/', '/view-email/', '/api/unsubscribe/', '/api/preferences/', '/api/webhooks/', '/api/whatsapp/flow', '/api/cron/', '/api/bridge/', '/api/fleet/', '/deposit/', '/welcome', '/offers', '/.well-known/', '/privacy', '/terms', '/legal/', '/technical', '/account-deletion', '/givers', '/studio-login', '/api/auth/pin-login', '/api/auth/studio-heartbeat', '/api/auth/studio-signout', '/ffmpeg/', '/embed/', '/bca/', '/host-connect/', '/host', '/api/host/', '/h/', '/use-the-app', '/cancel/', '/pay-done/', '/fee-appeal/', '/pay-link/', '/buy/', '/oauth/consent']

  // Public paths matched EXACTLY (or as a parent segment), not as a bare
  // prefix — for entries where a same-stem sibling route must NOT inherit the
  // exemption. The list above is bare-prefix matched on purpose (`/welcome`
  // has to cover `/welcome/<location>`), but that shape is wrong for a single
  // named endpoint: it would quietly hand the exemption to whatever someone
  // names next with the same stem.
  //
  // /api/mobile/review-login — REPSET-PUB.3A, the App Store reviewer login
  // gate (ported from champ-app's July hardening). It is called BEFORE the
  // reviewer has a session — minting one is its entire job — so behind the
  // gate every attempt 401s and Apple can never sign in (Guideline 2.1).
  // Exactly the /api/bridge/ + /api/fleet/ shape: the route self-guards, with
  // the env-only gate code as the credential, a DB-backed per-IP limiter
  // consulted BEFORE the credential check, a runtime not-staff assertion on
  // the demo account, and a 404 when REVIEW_LOGIN_CODE is unset — which is its
  // DEFAULT state, so this entry normally admits requests to a route that
  // answers 404. Exact-matched (REPSET-PUB.3A-b) so a future
  // /api/mobile/review-login-debug or -status is NOT public by inheritance:
  // nobody adding such a route would think to check this allowlist. Not a
  // public PAGE, so the other three allowlists (AppShell, brands,
  // tenant-domains) don't apply — nothing renders a shell, and the mobile app
  // calls the canonical CRM host, never a brand hostname.
  //
  // /api/calendar-feed — ICSFEED.1, a person's own published shifts as an
  // iCalendar feed. Apple, Google and Outlook poll it with no session, so the
  // rcf_ token in the path is the credential; the route self-guards (sha256
  // lookup, refuses an inactive or deleted profile, per-token rate limit) and
  // is in check:route-guards EXEMPT. Segment-matched here, not a bare prefix,
  // so a future /api/calendar-feeds or /api/calendar-feed-admin is NOT public
  // by inheritance. Like review-login it is not a PAGE, and the URL is always
  // minted on the CRM host (getAppUrl), so AppShell, brands and tenant-domains
  // do not list it: on a brand host it SHOULD fall back
  // (src/calendar-feed-path.test.js pins both directions).
  //
  // /api/mcp — MCP.1. The staff MCP server. An MCP client arrives with no
  // session, and the route must answer its own 401 + WWW-Authenticate
  // challenge (the OAuth discovery hint) rather than a 307 to /login. It
  // verifies the OAuth-issued bearer itself; the same token is refused on
  // every other /api path by the Bearer gate below. Segment-matched, so a
  // same-stem sibling (/api/mcp-admin, /api/mcpfoo) is NOT public.
  const publicExactPaths = ['/api/mobile/review-login', '/api/calendar-feed', '/api/mcp']

  const pathname = request.nextUrl.pathname
  const isPublic =
    publicPaths.some(p => pathname.startsWith(p)) ||
    publicExactPaths.some(p => pathname === p || pathname.startsWith(p + '/'))
  if (isPublic) return pass()

  // PAGES.1 — a landing_pages row makes /<slug> public with no deploy. Asked
  // only after the in-code list misses (a listed page never pays for it), never
  // for /api/ (a page is not an API route), and a DB outage answers the
  // in-code fallback slugs, so /trial and friends stay public through one.
  if (!pathname.startsWith('/api/')) {
    const slugs = await listPublicPageSlugs(await publicOrgIdForHost(hostname))
    if (isPublicPagePath(pathname, slugs)) {
      return NextResponse.next({ request: { headers: withPublicPageHeader(request.headers) } })
    }
  }

  // Allow API requests authenticated with a valid Bearer token. Three paths
  // (APIKEYS.4 removed the legacy shared-key path; any other Bearer value
  // falls through to the cookie gate and is rejected there):
  //   1. Per-org API key (SAAS-3) — `unitk_…` keys from mig 217, issued at
  //      /settings/api-keys. REAL validation here (SHA-256 via Web Crypto +
  //      an active-row lookup in api_keys), not just a format sniff: a few
  //      routes behind this gate (e.g. /api/openapi.json) have no in-route
  //      auth of their own, so format-only admission would open them to
  //      any `unitk_`-shaped string. Routes that carry data re-resolve the
  //      key via authenticateApiKey()/requireApiKeyOrManager() and scope
  //      every query to the key's organization — defense in depth.
  //   2. Supabase JWT — used by the iOS mobile app. The JWT is the
  //      `access_token` from a successful Supabase auth session on the
  //      device. We validate it via `supabase.auth.getUser(token)`, which
  //      verifies the signature against the project's JWT secret over the
  //      network (no node:crypto needed — Edge-runtime safe).
  //   3. Widget credential — `rwt_…`, on the widget's own requests only
  //      (src/lib/widget-gate-edge.js). The route validates it.
  //
  // Routes without their own key check will still see the request as
  // authenticated and can call getCurrentUser() — which itself tries the
  // Bearer header (mobile) before falling back to cookies (web).
  if (request.nextUrl.pathname.startsWith('/api/')) {
    const auth = request.headers.get('authorization') || ''
    const token = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : ''

    if (token) {
      if (isApiKeyToken(token)) {
        // Path 1: per-org API key (SAAS-3). One PostgREST lookup by hash
        // (unique partial index on active key_hash) — comparable edge cost
        // to the JWT path's auth.getUser() network call, and only paid by
        // `unitk_` traffic. No last_used_at stamp here: middleware stays
        // read-only; authenticateApiKey() stamps it in-route.
        if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
          try {
            const admin = createServerClient(
              process.env.NEXT_PUBLIC_SUPABASE_URL,
              process.env.SUPABASE_SERVICE_ROLE_KEY,
              { cookies: { getAll: () => [], setAll: () => {} } }
            )
            const { data: keyRow } = await admin
              .from('api_keys')
              .select('id')
              .eq('key_hash', await sha256HexEdge(token))
              .is('revoked_at', null)
              .maybeSingle()
            if (keyRow) return pass()
          } catch {
            // Lookup failure — fail closed, fall through to the cookie gate.
          }
        }
        // Unknown/revoked per-org key. A `unitk_` token is never a valid
        // Supabase JWT — skip Path 2's network round-trip and fall through
        // to the cookie gate below (which rejects keyless callers).
      } else if (isWidgetToken(token)) {
        // Path 3: an iPhone widget's credential (WIDGET.4). Admitted on the
        // widget's own requests only; the route looks the token up and judges
        // the person and the studio. Anywhere else it falls through to the
        // cookie gate. Never a Supabase JWT, so Path 2 is skipped.
        if (isWidgetRequest(request.method, pathname)) return pass()
      } else if (jwtClientId(token)) {
        // MCP.1: an OAuth-issued token (payload carries `client_id`) opens
        // /api/mcp ONLY, and /api/mcp is a public path so it never reaches
        // this branch. Everywhere else it is refused: skip getUser() and fall
        // through to the cookie gate, which rejects a keyless caller. An OAuth
        // token is scoped to the MCP server; honouring it here would let a
        // connector client call any session-authenticated route.
      } else {
        // Path 2: Supabase JWT (mobile app). Use a stripped client (no
        // cookies) since the JWT is the source of truth. If the token is
        // malformed or expired, getUser() returns { user: null } and we
        // fall through to the cookie-session check below.
        try {
          const supabaseJwt = createServerClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL,
            process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
            { cookies: { getAll: () => [], setAll: () => {} } }
          )
          const { data: { user: jwtUser } } = await supabaseJwt.auth.getUser(token)
          if (jwtUser) return pass()
        } catch {
          // Network blip or malformed token — fall through.
        }
      }
    }
  }

  // PAGES.1 — the page editor's preview iframe loads /<slug>?edit=1, DRAFT
  // pages included, and a draft is not in the public slug list. A request that
  // reaches the response below has either passed the Bearer gates or is about
  // to be redirected (no session), so the stamp only ever rides a RESOLVED
  // session. It only decides whether AppShell draws the staff shell around the
  // preview; the [slug] route still answers 404 for a page the session cannot
  // view. Reserved app segments (/settings, /cars …) and /api/ never qualify.
  // Lowercased: /Settings is the settings segment too, never a page slug.
  const editSegment = pathname.slice(1).split('/')[0].toLowerCase()
  const isEditPreview =
    request.nextUrl.searchParams?.get('edit') === '1' &&
    !pathname.startsWith('/api/') &&
    Boolean(editSegment) &&
    !editSegment.startsWith('_') &&
    !RESERVED_PAGE_SLUGS.has(editSegment)
  // Re-read per call: a refreshed session cookie is written onto
  // request.cookies before the response is rebuilt.
  const downstreamHeaders = () => (isEditPreview ? withPublicPageHeader(request.headers) : request.headers)

  let response = NextResponse.next({
    request: { headers: downstreamHeaders() },
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            request.cookies.set(name, value)
            response = NextResponse.next({
              request: { headers: downstreamHeaders() },
            })
            response.cookies.set(name, value, options)
          })
        },
      },
    }
  )

  // MCPBEARER.1 — the cookie gate holds the Bearer gate's rule: a session
  // whose access token is OAuth-issued (`client_id`) is no session here.
  const user = await cookieSessionUser(supabase)

  if (!user) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('redirect', request.nextUrl.pathname)
    return NextResponse.redirect(url)
  }

  // STAFF-WEB-LOCK — with the flag on, an authenticated page request from a
  // staff session is walled off to /use-the-app (every resolved profile on
  // this host is a staff role, so no profiles lookup is needed). Studio
  // devices ride the studio_session cookie exemption; TVs/present/cast and
  // /api/* returned earlier and never reach this. Decision + full rationale
  // in src/lib/staff-web-lock.js.
  const lock = decideStaffWebLock({
    enabled: process.env.STAFF_WEB_LOCK === '1',
    pathname: request.nextUrl.pathname,
    hasStudioSession: Boolean(request.cookies.get(STUDIO_SESSION_COOKIE)?.value),
  })
  if (lock) {
    const url = request.nextUrl.clone()
    url.pathname = lock.redirect
    url.search = ''
    return NextResponse.redirect(url)
  }

  return response
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico
     * - public assets
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
