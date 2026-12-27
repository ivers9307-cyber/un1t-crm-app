// MULTIBRAND.1 — brand registry for the multi-domain middleware.
//
// The CRM runs on multiple hostnames sharing one Vercel deployment:
//
//   • crm.un1tdublin.com       — the staff CRM (default; auth-gated)
//   • un1tdublin.com / www.    — UN1T public marketing site
//   • pay.ccfautos.com         — CCF Autos buyer-facing payment pages
//
// Adding a third tenant brand (another gym, another car business,
// a partner studio's storefront, etc.) historically meant editing
// src/proxy.js to hand-code a third hostname branch. This
// registry moves that decision into data — adding a brand is one
// entry below; the proxy iterates and matches.
//
// Two response modes per brand:
//
//   • 'reject'  — fallback paths return 404 and root "/" is 404'd
//                 too. Use for buyer-facing payment subdomains that
//                 must not leak the CRM's existence (matches the
//                 historical pay.ccfautos.com behaviour).
//
//   • 'rewrite' — fallback paths rewrite to a marketing landing
//                 (default /welcome). Use for public marketing
//                 hostnames where strays should land somewhere
//                 useful rather than 404 (matches the historical
//                 un1tdublin.com behaviour).
//
// Both modes share an explicit allowedPaths allowlist — adding a
// public path is a deliberate decision, the same way it's always
// been.
//
// **CRM hostname is NOT in this registry.** When `resolveBrand`
// returns null, the middleware falls through to the existing CRM
// auth-gate path. That's the default and doesn't need a brand row.
//
// **SAAS-8 — this registry is the FIRST of two tiers.** When it
// misses, the proxy consults the tenant_domains table (mig 415) via
// src/lib/tenant-domains-edge.js, so a NEW tenant's domain needs no
// code deploy — a row is enough. The entries below stay in-code on
// purpose: they are the guaranteed fallback for the live hostnames
// (byte-identical behaviour even with the DB down) and must NOT be
// duplicated as tenant_domains rows (dual-source drift; the admin
// API refuses such rows).

// ─────────────────────────────────────────────────────────────────
// Registry
//
// Add a new tenant by appending an entry. Each one is independent.
// Env-overridable hostnames let previews / staging route to the
// same brand without redeploy — useful when a preview URL needs
// to act as the buyer-facing subdomain.
// ─────────────────────────────────────────────────────────────────

// W1.L4 — the organisation an in-code hostname speaks for. The DB tier
// (tenant_domains, src/lib/tenant-domains-edge.js) carries organization_id
// on every row, but an in-code host never has a row (the admin API refuses
// one), so the host-keyed brand resolvers — site name, favicon, the
// anonymous login branding, the /welcome front page — need the linkage
// here; resolveTenantOrgId consults this tier first. Only the UN1T hosts
// carry one: un1tdublin.com (+www) and host.un1tdublin.com are UN1T Group's.
// The car-business hosts render their own in-code pages and inherit no org
// brand by host. Env-overridable so a preview can point the marketing host
// at another org.
export const UN1T_GROUP_ORG_ID = process.env.MARKETING_ORG_ID || 'f117b7b8-5f56-4f80-8299-2c698242e4d2'

export const BRANDS = [
  // ─── CCF Autos — buyer-facing payment subdomain ────────────────
  // Customers reaching this hostname can ONLY hit deposit pages and
  // their backing public API. Everything else 404s — no CRM, no
  // marketing, nothing that hints another business shares the
  // deployment.
  {
    id: 'ccfautos-pay',
    description: 'CCF Autos buyer-facing payment subdomain',
    hostnames: (process.env.PAY_HOSTNAME || 'pay.ccfautos.com')
      .split(',').map((s) => s.trim()).filter(Boolean),
    allowedPaths: ['/deposit/', '/api/public/deposit/'],
    rootHandler: 'reject',
    fallbackHandler: 'reject',
  },

  // ─── UN1T — public marketing site ──────────────────────────────
  // Apex + www. "/" rewrites to /welcome (the operator-editable
  // landing page from mig 126+). CRM-flavoured paths also rewrite
  // home rather than 404 — stray hits are typically typos / stale
  // links and the marketing page is the right landing place.
  {
    id: 'un1t-marketing',
    description: 'UN1T public marketing site (apex + www)',
    hostnames: (process.env.MARKETING_HOSTNAMES || 'un1tdublin.com,www.un1tdublin.com')
      .split(',').map((s) => s.trim()).filter(Boolean),
    organizationId: UN1T_GROUP_ORG_ID, // W1.L4
    allowedPaths: [
      '/welcome',
      // PAGES.1 — the studio pages (/stillorgan, /hatch-street) are database
      // pages, public through the slug tier (src/lib/public-pages-edge.js; its
      // in-code fallback carries them through a DB outage), so no entry here.
      '/offers',        // OFFERS.7: weekend "lock in" sale pages (src/app/offers)
      '/privacy',       // GDPR privacy policy (waitlist consent link + App Store URL)
      '/terms',         // Terms of Service (Meta App Review + site footer)
      '/legal/',        // SAAS4-C4: /legal/subprocessors (public subprocessor register)
      '/technical',     // Tech-provider service page (Meta Access Verification URL)
      // PUBPATH.1 — /account-deletion is the Google Play "Account Deletion URL"
      // + Apple 5.1.1(v) page, and BOTH public privacy pages link to it with a
      // host-relative href (/privacy → src/app/privacy/page.js, /privacy/members
      // → .../members/page.js — both allowlisted above). Without this entry that
      // link, followed on un1tdublin.com, fallback-rewrote to /welcome: the
      // policy promised a deletion page and delivered the studio chooser.
      '/account-deletion',
      // PUBPATH.1 — the paste-anywhere event-signup iframe. Its own header
      // documents the snippet as <iframe src="https://un1tdublin.com/embed/
      // event/<slug>"> — i.e. THIS host — and it was allowlisted in proxy.js
      // but not here, so on the marketing host every third-party embed
      // rewrote to /welcome. Trailing slash: the brand matcher is a raw
      // startsWith, and only /embed/* is meant to resolve.
      '/embed/',
      // CANCEL-FORM.3 — the per-contact membership cancellation form
      // (/cancel/<token>). Sent to members by email/WhatsApp; the operator may
      // build the link on THIS host (settings public_base_url) so the member
      // sees the studio's address, not the CRM's. Trailing slash: raw
      // startsWith, only /cancel/* is meant to resolve.
      '/cancel/',
      '/book/',         // public Calendly-style booking pages
      // BOOKINGSELF.1 — the customer's own booking page (cancel/reschedule)
      // from the {{manage_url}} link in confirmation and reminder emails.
      // Covered by '/book/' today; listed so the flow survives a narrowing.
      '/book/manage/',
      '/event/',        // public race / workshop / etc. signup pages
      // EVENT-MOVE.6 — the customer's entry page (change the date), from the
      // link in their confirmation email. Covered by '/event/' today; listed
      // so the flow survives a narrowing of it. Its paid leg is '/event-pay/'.
      '/event/entry/',
      // PUBPATH.1 — the checkout leg of the two above. RaceSignupWidget
      // sends every PAID signup to a HOST-RELATIVE /event-pay/<id>
      // (src/components/RaceSignupWidget.jsx:428), and in the embed it does
      // so via window.open(url, '_top') — resolved against the iframe
      // document's origin, i.e. THIS host. So without this entry a paid
      // signup on un1tdublin.com creates the registration and then rewrites
      // the payer to /welcome: money not taken, registration stranded
      // unpaid. un1t-hosts has carried '/event/' + '/event-pay/' as a pair
      // since HOST-PORTAL.1 (below) for exactly this reason — the marketing
      // host only ever had half of it. Live paid events exist today.
      '/event-pay/',
      // AUDIT-13.B — the legacy alias PAIR. '/race/' had been here alone
      // since the E3 rename; '/race-pay/' is its checkout leg, the same
      // gap PUBPATH.1 closed for '/event/' + '/event-pay/' directly
      // above. next.config.js rewrites both to their /event* twins.
      '/race/',         // race kiosk + signup (legacy alias for /event/)
      '/race-pay/',     // + its checkout (legacy alias for /event-pay/)
      '/api/public/',   // backing API for all of the above
      '/api/webhooks/', // future-proof if a payment redirect lands here
      // W1.L2 — the rest of the CUSTOMER FLOW, mirrored from
      // DB_BRAND_DEFAULTS (src/lib/tenant-domains-edge.js) so UN1T's own
      // marketing host serves the same links a tenant host does. The
      // operator may build links on THIS host (settings public_base_url),
      // and W1.L3 mints them on the org's host; every entry is already
      // public on the CRM host (the token in the path, or the host session
      // inside /host, is the credential). Raw startsWith, as above.
      '/unsubscribe/',     // one-click unsubscribe landing (email footer)
      '/preferences/',     // the preference centre (email footer)
      '/view-email/',      // "view in browser" hosted copy
      '/api/unsubscribe/', // + their backing routes (token in the path)
      '/api/preferences/',
      '/class-pay/',       // the paid class leg of the booking flow
      '/h/',               // host public pages + mailing-list signup (HOST-EMAIL.2)
      '/host',             // the host portal (auth inside: getCurrentHost)
      '/host-connect/',    // host self-serve Stripe onboarding (signed token in the path)
      '/api/host/',        // host-scoped API (getCurrentHost)
      // MIAHATCH.6 — where un1t.online's hosted checkout returns a member
      // (success, or ?c=1 on cancel) after paying for a link Mia sent. The
      // successUrl is built on the studio's customer host, which may be this
      // one; the 32-byte token in the path is the only credential. Raw
      // startsWith, so the trailing slash: only /pay-done/<token> resolves.
      '/pay-done/',
      // FEES.3: the member's class-fee appeal link (/fee-appeal/<token>).
      '/fee-appeal/',
      // UN1TDUN.1: the short pay link in a un1t.online payment reminder (/pay-link/<token>).
      '/pay-link/',
      // STAFFPAYLINK.1: a staff-sent payment link and its checkout return (/buy/<token>).
      '/buy/',
      // MCP.1: Supabase's OAuth consent redirect lands on whichever host the
      // dashboard's Site URL names; raw startsWith, only /oauth/consent resolves.
      '/oauth/consent',
    ],
    rootHandler: 'rewrite',
    rootRewriteTo: '/welcome',
    fallbackHandler: 'rewrite',
    fallbackRewriteTo: '/welcome',
  },

  // ─── UN1T Hosts — third-party event host portal ────────────────
  // Hosts reaching this subdomain get ONLY their own scoped portal (/host/*)
  // + the ability to preview their public event/checkout pages. Everything
  // else 404s — no staff CRM, no marketing, nothing that hints at the shared
  // deployment. Auth is enforced INSIDE /host (host session via
  // getCurrentHost); the router just isolates the surface. (HOST-PORTAL.1)
  {
    id: 'un1t-hosts',
    description: 'UN1T third-party event host portal',
    hostnames: (process.env.HOST_PORTAL_HOSTNAME || 'host.un1tdublin.com')
      .split(',').map((s) => s.trim()).filter(Boolean),
    organizationId: UN1T_GROUP_ORG_ID, // W1.L4 — UN1T's partner portal reads UN1T's brand
    allowedPaths: [
      '/host',        // the portal — login + gated dashboard pages
      '/api/host/',   // host-scoped API (getCurrentHost)
      '/event/',      // preview their own public event pages
      '/event-pay/',  // + the checkout
      '/h/',          // public mailing-list signup pages (HOST-EMAIL.2)
      '/api/public/', // backing API for the above (incl. /api/public/host-list/)
    ],
    // NOTE: login/sign-out talk to Supabase directly (client-side auth), so no
    // /api/auth route is allowlisted — least privilege on the host surface.
    rootHandler: 'rewrite',
    rootRewriteTo: '/host',
    fallbackHandler: 'reject',
  },

  // ─── CCF Autos — public marketing site (coming soon) ───────────
  // Apex + www. "/" rewrites to /ccf (the coming-soon landing page,
  // src/app/ccf) so the URL bar stays clean. Strays rewrite back to
  // the landing rather than 404 — public marketing host, the
  // un1t-marketing pattern, not the buyer-payment 'reject' pattern.
  // Only the landing + its enquiry API resolve on this hostname, so
  // nothing hints at the CRM. In-code (not a tenant_domains row)
  // because it's deployment-critical brand infrastructure like the
  // pay subdomain above. (CCF-WEB.1)
  {
    id: 'giversautos-web',
    description: 'Givers Autos public marketing site (apex + www, plus the legacy ccfautos.com pair)',
    // GIVERS-WEB.1 — the business rebranded from CCF Autos to Givers
    // Autos and moved to giversautos.com. The ccfautos.com pair stays
    // on this brand ON PURPOSE: the old domain was live and printed/
    // shared, so it keeps serving the (now Givers-branded) page rather
    // than dying. Both apexes render the same page; if a 301 to the new
    // domain is wanted later, that needs a new 'redirect' rootHandler in
    // src/proxy.js (the brand system only rewrites/rejects today).
    // NOTE: pay.ccfautos.com (brand 'ccfautos-pay' above) is a SEPARATE
    // surface — the buyer deposit pages — and is deliberately untouched.
    hostnames: (
      process.env.GIVERS_MARKETING_HOSTNAMES ||
      'giversautos.com,www.giversautos.com,ccfautos.com,www.ccfautos.com'
    ).split(',').map((s) => s.trim()).filter(Boolean),
    allowedPaths: [
      '/givers',                    // coming-soon landing page (src/app/givers)
      '/api/public/givers-enquiry', // contact-form capture
    ],
    rootHandler: 'rewrite',
    rootRewriteTo: '/givers',
    fallbackHandler: 'rewrite',
    fallbackRewriteTo: '/givers',
  },

  // ─── Adding another brand ──────────────────────────────────────
  // Prefer a tenant_domains row (SAAS-8, /admin/tenant-domains) —
  // live without a deploy, and it carries the organization linkage.
  // Add an in-code entry here only when the hostname must keep
  // working with the DB down (deployment-critical, like the ones
  // above): one { id, hostnames, allowedPaths, rootHandler,
  // fallbackHandler } object — no edit to proxy.js needed.
]

// ─────────────────────────────────────────────────────────────────
// Resolver
// ─────────────────────────────────────────────────────────────────

/**
 * Match an incoming request hostname to a brand registry entry.
 * Returns null when the hostname is the default CRM hostname (or
 * anything else not in the registry) — middleware then falls
 * through to its CRM auth path.
 *
 * Port suffixes (`:3000`, `:8080`) are stripped before matching so
 * local dev + preview URLs work the same as production.
 *
 * @param {string} hostname  Raw value of the `Host` request header.
 * @returns {object | null}  Brand entry from BRANDS, or null.
 */
/**
 * W1.L4 — one normalisation of a raw `Host` header for every host-keyed
 * brand lookup (resolveTenantOrgId, the per-host brand cache): lowercased,
 * port stripped, trailing dot stripped, trimmed; '' for no host. Pure.
 * resolveBrand() itself stays byte-exact (the proxy's contract); callers
 * that want case-insensitive matching normalise first.
 *
 * @param {unknown} host
 * @returns {string}
 */
export function normalizeHost(host) {
  if (typeof host !== 'string') return ''
  return host.trim().split(':')[0].replace(/\.+$/, '').toLowerCase()
}

export function resolveBrand(hostname) {
  if (!hostname || typeof hostname !== 'string') return null
  const hostKey = hostname.split(':')[0]
  for (const brand of BRANDS) {
    if (brand.hostnames.some((h) => h.split(':')[0] === hostKey)) {
      return brand
    }
  }
  return null
}

// ─────────────────────────────────────────────────────────────────
// Framework-asset detection
//
// Every brand allows Next.js's framework asset paths through — the
// app can't render CSS / JS / images without them. Centralised here
// so adding a new asset prefix is one edit, not three.
// ─────────────────────────────────────────────────────────────────

// '/.well-known/' rides the framework passthrough on EVERY brand host:
// Apple Pay domain verification (APPLEPAY.1) fetches
// /.well-known/apple-developer-merchantid-domain-association anonymously,
// and the brand fallback rewrite was swallowing it — so Apple Pay could
// never verify un1tdublin.com (or pay.ccfautos.com) and the button never
// appeared in Safari. The file itself lives in public/.well-known/.
const FRAMEWORK_ASSET_PATHS = ['/_next/', '/.well-known/']
const FRAMEWORK_ASSET_FILES = new Set([
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
])

export function isFrameworkAsset(path) {
  if (typeof path !== 'string') return false
  if (FRAMEWORK_ASSET_FILES.has(path)) return true
  return FRAMEWORK_ASSET_PATHS.some((p) => path.startsWith(p))
}

// ─────────────────────────────────────────────────────────────────
// Legacy (in-code) hostnames — read-only display descriptors
//
// The CRM's OWN hostnames are deliberately NOT BRANDS entries
// (resolveBrand returns null for them → the CRM auth gate). They're
// named here only so the /admin/tenant-domains "managed in code" view
// can show the FULL domain picture. See getCrmHostnames() below for
// the full set; this constant is the canonical (first) host.
// ─────────────────────────────────────────────────────────────────

// AUDIT-13.F — these two are named for what they ARE, because the
// previous single constant was called "default" while its comment claimed
// "canonical" and its value was the legacy host. crm.repset.ie is the
// canonical CRM host (it is what legacy-host-redirect.js sends traffic TO,
// as CANONICAL_CRM_ORIGIN); crm.un1tdublin.com serves forever alongside it.
export const CANONICAL_CRM_HOSTNAME = 'crm.repset.ie'
export const LEGACY_CRM_HOSTNAME = 'crm.un1tdublin.com'

/**
 * @deprecated Ambiguous name — it holds the LEGACY host, not the
 * canonical one. Kept as an alias so nothing outside this module breaks;
 * prefer CANONICAL_CRM_HOSTNAME / LEGACY_CRM_HOSTNAME.
 */
export const CRM_DEFAULT_HOSTNAME = LEGACY_CRM_HOSTNAME

// ─────────────────────────────────────────────────────────────────
// REPSET-P6 — the CRM hostname concept is SET-valued.
//
// The platform gains crm.repset.ie; the un1tdublin hostnames keep
// serving forever (dual-domain). Everything that used to compare
// against ONE host derived from NEXT_PUBLIC_APP_URL must consult
// this set instead: the edge tenant-domains skip, the admin
// tenant-domains write guard, and the "managed in code" rows below.
//
// Env-overridable comma-list (same pattern as MARKETING_HOSTNAMES);
// ordering is canonical-first — index 0 is the canonical CRM host.
// AUDIT-13.F: it says that because it is now TRUE. The default list used
// to put the LEGACY host at index 0 while this comment, getLegacyBrandRows
// below and a test all asserted "canonical first" — display-only then, but
// a landmine the day anything consumed hosts[0] as the canonical host. The
// order was the wrong half: crm.repset.ie is what legacy-host-redirect.js
// redirects TO. Every other consumer uses .includes(), so order-independent.
// A function, not a module const, so the env is read at call time
// (tests/previews can stub it without a module reload). The
// NEXT_PUBLIC_APP_URL hostname is always part of the set (appended
// when not already listed): preview deployments point it at their
// own URL and that host must keep behaving as the CRM host.
// ─────────────────────────────────────────────────────────────────

export function getCrmHostnames() {
  const hosts = (process.env.CRM_HOSTNAMES || `${CANONICAL_CRM_HOSTNAME},${LEGACY_CRM_HOSTNAME}`)
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  try {
    const appHost = new URL(process.env.NEXT_PUBLIC_APP_URL).hostname.toLowerCase()
    if (!hosts.includes(appHost)) hosts.push(appHost)
  } catch {
    // Env unset/malformed (dev/tests) — the static list stands.
  }
  return hosts
}

/**
 * Read-only descriptors of the in-code hostnames (the CRM default +
 * every BRANDS entry) for the admin "managed in code · read-only"
 * section. NOT routing data — the proxy still routes via BRANDS /
 * resolveBrand; these must never be written to tenant_domains (mig 415
 * forbids it; the admin API refuses them). One descriptor per brand:
 * the primary hostname, any extra hostnames (e.g. www.), a label and a
 * description.
 *
 * @returns {{ key:string, hostname:string, extraHostnames:string[], label:string, description:string }[]}
 */
export function getLegacyBrandRows() {
  // REPSET-P6: the CRM row carries the WHOLE host set — canonical
  // first, the rest (the legacy host, any preview APP_URL host) as
  // extras — so an admin never mistakes a CRM host for an unclaimed
  // hostname and tries to add it as a tenant row. AUDIT-13.F: this
  // comment named crm.repset.ie among "the rest" while calling index 0
  // canonical, which is how the reversed order stayed invisible.
  const [crmPrimary, ...crmExtras] = getCrmHostnames()

  const rows = [{
    key: 'crm-default',
    hostname: crmPrimary || CANONICAL_CRM_HOSTNAME,
    extraHostnames: crmExtras,
    label: 'CRM (default)',
    description: 'Staff CRM — the default hostnames (auth-gated)',
  }]

  for (const brand of BRANDS) {
    const [primary, ...extra] = brand.hostnames
    if (!primary) continue
    rows.push({
      key: brand.id,
      hostname: primary,
      extraHostnames: extra,
      label: brand.id,
      description: brand.description || '',
    })
  }
  return rows
}

/**
 * OFFERHOST.1 — the address of an organisation's own public marketing site
 * (the `un1t-marketing` brand above), the www form when it has one because the
 * apex only redirects there. Null for an organisation without one: the caller
 * then uses resolveCustomerBaseUrl. Pure.
 *
 * For links to landing pages and /offers, which that site serves. Not for
 * event, payment or email links: those state resolveCustomerBaseUrl's address.
 * @returns {string|null} `https://<host>` with no trailing slash
 */
export function marketingOriginForOrg(organizationId) {
  if (!organizationId) return null
  const brand = BRANDS.find((b) => b.id === 'un1t-marketing' && b.organizationId === organizationId)
  const hosts = brand?.hostnames || []
  const host = hosts.find((h) => h.startsWith('www.')) || hosts[0]
  return host ? `https://${host}` : null
}
