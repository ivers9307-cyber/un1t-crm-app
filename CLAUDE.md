# CLAUDE.md

Guidance for Claude Code working in **un1t-crm**: the staff and admin CRM (Next.js 16 App Router + Supabase) for UN1T gyms and CCF Autos, deployed to `crm.un1tdublin.com` (and `pay.ccfautos.com`).

> **This is the always-loaded brief: one line per rule.** Each section links to a file in `docs/rules/` that holds the full rule, its reason and its guard. **Open that file before you change code in its area.** When you learn a durable rule, add it to the rules file and a one-liner here; the story goes in `docs/LESSONS.md`, what shipped in `docs/changelog/entries/`.

---

## Invariants

**Data access and security**: full text in [`docs/rules/data-access.md`](docs/rules/data-access.md).
- Every `/api` route runs on the service role, so **RLS does nothing for it**: scope every query in code (`assertLocationAccess`, org filters, owner checks), and detail routes answer 404, never 403.
- Membership of a studio is not a permission there: a route that reads contacts asks for the screen's permission at the request's studio (`canReadAudienceAt`, the contact search picker rule), and a device or template named by id is judged at its own studio.
- Integrations authenticate only with a per-organisation `unitk_` API key; never add a shared or global key.
- A GRANT/REVOKE binds only browser and phone sessions. Name your columns on any read that reaches a client component, use `redactLocationSecrets` on a `locations` row, and give every new column on a column-granted table an explicit grant decision.
- An OAuth token (a JWT with `client_id`) opens `/api/mcp` only, as a Bearer or in the session cookie: read a cookie session only through `cookieSessionUser()`. Every MCP tool lives in `src/lib/agent-tools/`, declares a gate and a studio, and scopes its own queries.
- The staff app reaches a host's events only through `withHostAuth(handler, { app: true })` (`app-host-auth.js`: the token's own active staff person, never one being viewed as), on the fixed list `tests/app-host-reach-guard.test.js` holds; every query keeps `host_id`.
- MCP email tools prepare campaigns and never release one; release is only through the signed-in approve page (`releaseCampaign`), which shows the finished email (`loadApprovalPreview`) and takes no press until the person says they checked it.
- The approved email templates live in code (`src/lib/brand-emails/`), and an email made from one carries its mark (`campaigns.brand_template`): Claude fills checked blanks (`checkFields`, `fillForStudio`), never the layout; a body a person edited since is never filled again; the date it names is judged at the test, the approval press, the CRM's Send and Schedule, and the resend (`src/lib/brand-emails/release.js`); what a studio lets Claude use is `studioEmailMode`, and a setting that could not be read is never "off".
- MCP sequence tools read and write drafts only, through `sequences-for-agents.js`; no tool publishes or enrols anyone, and a draft's trigger is set only from the fixed checked list (`resolveAgentTrigger`, `sequence-triggers-for-agents.js`).
- An agent never edits an email template a sequence refers to (`sequenceTemplateIds`) and never names one after an automatic email (`EXCLUDED_TEMPLATE_NAMES`); it adds a picture only through `start_email_image_upload` / `finish_email_image_upload` (`email-photo-upload.js`: the file waits in a private bucket and is drawn again before it is public) or by handing the person the upload page's link.
- An agent sees email recipients only as a name and a masked address, through `campaign-recipients-for-agents.js`; a body it did not write is replaced whole (`replace_body`, which nulls `design_json`), never edited in place.
- No agent tool returns a whole phone number: a contact-shaped result goes through `maskContactForAgent` / `agentContactName` (`src/lib/agent-tools/_contact-mask.js`), at both doors.
- MCP inbox tools only read: every agent query on the WhatsApp and Instagram tables lives in `src/lib/inbox-for-agents.js`, addresses leave masked, and no tool sends a message or changes a thread.
- MCP WhatsApp broadcast tools prepare a draft and never send one to customers: every agent query on the template and broadcast tables lives in `src/lib/whatsapp-broadcasts-for-agents.js`, a draft holds only an APPROVED template of the studio whose variables are a contact field or typed text (`{ text }`), an `id in` list over `AGENT_ID_LIST_MAX` is refused, a send time is only the one the person gave (`requested_send_at`, which nothing sends on), and a person presses Send or Schedule in the CRM; an agent discards only an unsent draft it made (`created_via = 'mcp'`).
- One agent tool sends a WhatsApp message: a broadcast test to the signed-in person's own number (`whatsapp-broadcast-test-for-agents.js`), read from `staff_whatsapp_test_numbers`, which only the signed-in `/api/account/whatsapp-test-number` route writes; never a contact's phone, never a second sending tool.
- A WhatsApp template variable is a contact field name or a typed value `{ text }` (`whatsapp-variable-values.js`); typed text is never read as a contact column.
- Tool bodies have two doors (MCP's `runTool`, the studio agents' `tool-door.js`): take the studio and contact reach from `ctx`, keep `mcp_tool_calls` MCP-only and `agent_tool_calls` door-only, and never let a door widen access.
- A staff MCP write tool calls the web route's own lib function (`contact-update.js`, `deal-stage-move.js`, `pipeline-cold.js`, `time-off-request.js`), never a copy of its rules; a tool may narrow who or what, never widen.
- An iPhone widget's `rwt_` credential passes the proxy only on the requests in `WIDGET_ROUTES` (`src/lib/widget-gate-edge.js`): a route that sets `allowWidgetToken` is listed there too, and a path whose route does not is never listed.
- The MCP server offers nothing a client can subscribe to (`tools.listChanged: false`, in `mcpHandlerOptions`): a subscription is a stream held open until the function is cut off. Its instructions to clients live in `src/lib/mcp/instructions.js`.
- A new `public` function is executable by `service_role` only; grant `authenticated` explicitly when a client calls it.
- A new `public` table, view or sequence is closed to every client session; grant named privileges to `authenticated` only when a client reads it.
- `getCurrentUser()` carries only `USER_PROFILE_COLUMNS` and `CLIENT_LOCATION_COLUMNS`; read anything else fresh by id.
- `contacts` and many other tables are read-only for client sessions; every write goes through a service-role route. A table that stores its own copy of contact details is read directly only with Contacts at the studio (mig 902). Never write a policy that tests only membership (`auth_is_in_location`), `auth_is_owner()` or `auth_role()`.
- `enabled=true` + `test_mode=true` is **live for everyone**; a test allowlist needs `enabled=false`.
- A studio with no WhatsApp number switched on cannot send WhatsApp (`WhatsAppNumberMissingError`); numbers belong to an organisation and are switched on per studio.
- Migrations are forward-only, applied with Supabase MCP to project `iyvtbjjxdggiadzwwvdj` before the code deploys; run the security advisor after DDL.
- User metadata never decides access: `invited_for: 'staff'` mints an inactive, role-less profile, and project sign-ups stay off.
- A studio PIN attempt is written before its PIN is matched (`reserveAttempt`) and the lockout is read again with it in place; a PIN change is limited by a limiter that refuses when it cannot be read (`failClosed`) and answers one generic refusal.
- A staff profile and its auth user are **never deleted**; use `tombstone_staff_profile()`, and list profiles through `excludeNonPeople()`.
- A stored door flag (`profile_locations.unifi_door_access`) is what UniFi agreed to, never what was asked for: a failed call keeps the earlier state and says so, and door settings that could not be read are never "off" (`syncStaffAssignments`).
- Someone who leaves one studio is archived there (`staff_studio_archive`, mig 934; `archive_staff_at_studio` / `restore_staff_at_studio`), never deleted: code that deletes a `profile_locations` row because a person left calls `recordStudioDeparture` first, and a restore never brings back door access or shifts. Their CRM access goes at once even when the door system is down: the archived `link` keeps `unifi_door_access: true` ("doors may still be on") until `closeDoorsAfterLeaving` turns them off, and code that adds a link reads `doorsStillOnFrom` first.
- Deactivating someone ends their CRM access first, whatever the door system answers (`closeDoorsOfInactive`): a door it did not confirm stays recorded as maybe on, and reactivating never gives a door back.
- A staff position (`profile_locations.position`, mig 935, `src/lib/job-positions.js`) fills in the form and the contract's job title and never decides access; the role and permissions do.
- When doors may go on, and who is leaving, is judged only in `src/lib/staff-start-leave.js`; after a last day the hourly `staff-leaving` arm turns the doors off, and everything else waits for a person to press Finish leaving. Staff arrival records are deleted at three years (`staff-arrivals-purge.js`), as `/privacy` says.
- A shift handover note (`shift_handovers`, mig 948) is read and written only through `src/lib/shift-handovers.js`: it belongs to a studio and never to a shift, anybody who works there reads and sorts it, only today's published rota or a manager leaves one, and only its writer changes it.
- A password the server makes up for a Supabase login comes only from `generateStrongPassword()` (`src/lib/strong-password.js`): one that breaks the policy loses the whole auth update, ban included.
- A host's contact list shows the name the person gave that host (`host_contacts.submitted_name`) and a blocked mailbox only when the host's own send met it (`fetchHostContactRows`), never the organisation's stored contact facts.
- The morning sales brief reads promo claimers from `corp_promos` and `corp_promo_claims` by whatever promos exist: a new promo or claim page writes its claims there (or is added to `promoClaimersWithoutPurchase`), and nothing in the brief names a promo.
- A trial, for the sales brief, is whatever the studio's **Trial products** list (`locations.settings.trial_products`), a paid-trial landing page sale or the platform's own free trial says; the brief names no product, price or promo, and the chip is the product's own name.
- `glofox_plan_purchases` is the only dated record of which Glofox plan a person bought: it is written by the membership webhook (with the purchase time) and by single-member reads (without one), never by the nightly list sync.
- A Glofox membership's contract end (`glofox_plan_purchases.contract_end_at`) has three states: a null `contract_end_seen_at` is unknown, never "no end date". Only a membership webhook that said something about the contract (`contract_end_known`) writes it, and the latest word wins.
- `list_conversion_targets` reads and names only people the studio's own rows put on its answer: an id in its `previous` input counts only when it holds a place in the class named (`heldPlace`). A class pack holder or a trialist who has since bought a pack is never a trial lead.
- A class pack holder with credits to spare (more than `PACK_LOW_MAX_CREDITS`) is on no part of the sales brief, whatever else is true of them (`classifyTarget` answers null first): only a trial that is live today, a low pack or credits that could not be read keep them on.
- The sales brief judges each studio from that studio's own platform data (`loadSnapshots`): a fact that could not be read is `unknown`, never a guess, and a membership that could not be read stops the brief. A member of a sister studio is never listed, "first ever class" is organisation-wide, an ended paid trial is never a free trial or a pack, a studio with no membership platform has no brief, and `list_conversion_targets` takes no date.
- The sales brief's member highlights (`highlights`, `sales-brief/highlights.js`) are a separate answer that never relaxes the membership floor, and are made only where the class count is a lifetime count (`LIFETIME_COUNT_PLATFORMS`: un1t.online); a Glofox studio answers null, never a guess.
- A studio agent's job is a fixed kind in `src/lib/studio-agents/jobs/`: its facts come from the kind's `gather`, its recipients from `agent_job_recipients`, and the model supplies only an order and advice; a tool that returns pay declares `readsPay`, one that needs a named person `needsPerson`.
- A studio agent (`studio_agents`) is never staff: its `profiles` row is identity only (`is_service_account`, always inactive, no `profile_locations` row), by-id staff code refuses `isServiceAccount()`, and only organisation admins manage agents.
- A table that refuses a change of `contact_id` needs its own fold in `merge_contacts` (`c_folded`), or every contact merge rolls back.
- The daily member record (`member_days`, written only by `writeMemberDay` and, for days from before the cron began, by `backfillMemberDays`, whose days are marked `backfilled`) is read only on a day whose `member_day_runs` row is `ok`: a count named in the row's `unknown` is unknown, never zero, a failed read writes no rows, and a join or a leave is believed only after two `ok` days running (`diffMemberDays`). A rebuilt day names what it cannot know in `unknown` (`next_booking_on`, `leaving_on`, `period_end`; at a un1t.online studio `standing` too). A new membership platform adds `memberDayRows` to its adapter, never a second writer.
- A new member of staff's login is made by `POST /api/staff` with no password, and the welcome email (`src/lib/staff-welcome.js`) carries no sign-in link and no address: they sign in with an emailed code. `staff_setups` holds only the latest email's state, and an address is corrected only while the person has never signed in.
- Which contract a new person gets is decided only by `contractPlan` (`src/lib/contract-rules.js`, from the template's `auto_for`): no contract row exists until an organisation admin opens it, signs and sends, and what is missing is named, never guessed.
- A new person's setup (`/setup`) is read only through `mySetup` (`src/lib/my-setup.js`) and holds the CRM back only for people in `staff_setups`; a policy agreement is written once with the words shown (`policy_agreements`), by the person themselves, never while viewed as, and a privacy notice is "read", never "agreed". A staff photo is stored only through `saveStaffPhoto`, and a new person's doors go on only once an owner has accepted it as a clear headshot (`photo_state`, refused in `syncStaffAssignments`).
- The staff Setup list (`src/lib/staff-setup.js`) shows a failed read as "Could not check", never "not yet", and the phone step to organisation admins only; the whole-team table under it (`src/lib/staff-overview.js`) only reads, by the same rules, and a phone never recorded is "Not seen", never "no app".
- Views use `WITH (security_invoker = on)`; policies wrap `auth.uid()` as `(SELECT auth.uid())`.
- A role's default permissions are in `shared/permissions.js`; Contacts and four phone keys are also in SQL and change only with a migration. A coach starts with no customer screens. Before lowering a default, write down what current staff hold through it (`location_role_permissions`, mig 944).
- Phone-direct RLS uses the `(SELECT …)::uuid[]` permission form, never a per-row function call.
- A restrictive `FOR ALL` policy denies SELECT too; deny writes per command. Keep one permissive policy per table and command.

**supabase-js and PostgREST traps** (they fail silently): full text in [`docs/rules/supabase-traps.md`](docs/rules/supabase-traps.md).
- Builders are thenables with no `.catch`; a write must be awaited; `auth.signOut()` deletes the PKCE verifier.
- A select returns at most 1,000 rows: paginate with `.range()` and an `.order()`. A backfill cursor advances on every attempt.
- Disambiguate `contacts!contact_id(...)` on tables with two FKs to contacts; embedded filters and late `.select()` options break count queries.
- `.ilike()` is a pattern match: wrap an equality value in `escapeLikePattern()`.
- Destructure `error` from every `.single()` and every write, or run the write through `checkedWrite()` (`src/lib/checked-write.js`); a zero-row update is not an error.
- **Never trade a rare wrong value for a certain lost customer message**: log loudly, accept a duplicate or retry, and fail closed only when proceeding is harmful and irreversible.
- A column in a `.select()` and a name in `.rpc()` are claims about the schema: `check:select-columns` and `check:rpc-names` verify them.

**Glofox, Xero and un1t.online**: full text in [`docs/rules/integrations.md`](docs/rules/integrations.md).
- Glofox answers 200 with a failure body on bookings, member reads, registration and purchases: judge with the `interpret*Result()` helpers in `src/lib/glofox.js`.
- A failed Glofox credits or membership read is "unknown", never "no packs".
- `glofoxFetch` never blind-retries a write; every write call declares a `retry:` policy.
- Class bookings reach Glofox one at a time: publish a `class_booking_requests` row only through `publishClassBookingJob`.
- A staff MCP class booking goes through `staff-class-bookings.js` to `bookingOpsFor`: no policy of its own, no grant or charge, a Glofox 5xx is "unknown" (never failed), and a Glofox move is refused, never chained.
- Glofox's bookings read drops a booking once it is cancelled (and spells it `CANCELED`): a cancellation reaches `class_bookings` only through `markClassBookingCancelled` (webhook) and `cancelClassBookingsMissingFromRead` (member sync).
- `glofox_webhook_events.event_id` is the entity id (one row per booking); per-delivery history is `glofox_webhook_attempts`.
- Glofox mints a new `invoice_id` per payment attempt, and `glofox_invoices` is stale: never compute amounts owed from it.
- **One location = one Xero organisation**, enforced by a unique index; changing the org invalidates every cached Xero id.
- Only Stillorgan is on Glofox; Hatch Street's members come from un1t.online.
- A Glofox lookup is per studio but a contact's email is unique per organisation: resolve misses with `findGlofoxCrossoverContact`.
- An id an inbound webhook finds its studio by (an Instagram account id, a Glofox branch id) is active at one studio only: a save that would give it a second holder answers 409, and a resolver that finds two routes the event to neither (`{ ambiguous: true }`).
- An Instagram connection is judged by what its webhook delivers: the daily `connection-health` cron flags and emails after 5 days with no delivery (`instagram-quiet.js`; a CRM-sent reply never counts), and a Facebook token (`EAA`) is refused for Instagram on save.
- An Instagram message the CRM or Mia sends is saved only through `recordOwnInstagramSend`, and the webhook waits for that save (`isOwnInstagramSend`) before it takes an echo for a person's reply from the Instagram app.
- A row keyed by a bare Glofox id (`glofox_invoices`, `glofox_services`) is written only through `writeGlofoxRowForStudio`; an InBody backfill takes its person from the server's own pending request, never from the bridge.
- The CRM never reminds, rewards or pushes for un1t.online bookings (`crmMayActOnClassBooking`).
- `/offers` sells through one rule, `offerRail()`; un1t.online purchases are recorded only by `sweepUn1tOfferPurchases`.
- An offer with no end date is a standing offer (`isStandingOffer`), not a sale: the sweep settles only its own page checkouts, its buyer gets no sale tag, and nothing promises a bonus.
- un1t.online writes live only in `un1t-online-write.js` and `un1t-online-write-ops.js`, with a fixed, guarded set of credit and charge functions; never a refund.
- A un1t.online class's coach is set only by `syncClassCoaches` (from the published roster, behind the studio's `class_coaches_enabled` switch) and only while the class still holds what the CRM last set (`decideClassCoach`, read live just before): a coach a person set is never changed, and `setClassCoaches` sends `coachIds` and nothing else about a class.
- A un1t.online member's renewal price is changed only by `setRenewalPrice`, from the `renewal_price` automation (`renewal-price-sweep.js`): once per member, only for someone who joined after it was switched on, never without the studio's "buyers are told" tick (`clientAgreed`), never over a price a person set; the mirror's `price_cents` is the product's price, so read the membership live (`readRenewal`).
- A Glofox member's password is never stored.
- A Stripe call puts `{ stripeAccount }` in its LAST argument (`retrieve(id, undefined, { stripeAccount })`): as the second argument of an id-first call Stripe refuses it.
- A host's Stripe connected account is made only by `ensureHostConnectedAccount` (`host-stripe-setup.js`: an idempotency key from the host id and the parameters sent, one retry under a fixed second key, a write only where the row holds none); what is ready is the stored row (`hostPaymentsState`), never a return address.
- A host's venue hire fee is charged only by `host-hire-stripe.js`, on the platform account, and every attempt first asks Stripe for the fee's PaymentIntents, so a host is never charged twice.

**Web and mobile boundary**: full text in [`docs/rules/mobile.md`](docs/rules/mobile.md).
- Mobile cannot import `src/lib`; `shared/` is the seam (`import … from 'shared/…'`).
- The emailed login code is 8 digits (`EMAIL_OTP_LENGTH`); never hard-code a length.
- Never embed `profiles` in a phone-direct select; mobile API calls build headers with `authHeaders()`/`api()`.
- A new `WEB_PERMISSIONS` key needs a mobile decision (`check:mobile-parity`).
- A push to `main` touching a bundle path publishes an OTA to every phone at 100%; an un-ramped staged rollout blocks the next publish.
- Install mobile dependencies with a plain `npm ci`, never `--legacy-peer-deps`.
- There is one iPhone app, Repset Studio (`com.un1tdublin.crm`, unlisted, reached by its direct link); the App Group its widget reads is a fixed name, never taken from the over-the-air config (`tests/one-iphone-app.test.js`).
- A Studio Controls widget button is a `Toggle` that every tap really flips (`TapSide`), so it answers at once; its command goes through `WidgetAction.send`, which never drops an answer; and a redraw reads device names from the phone (`WidgetDeviceStore`), never the server first (`tests/widget-buttons.test.js`). Widget Swift ships only in an App Store release.
- The iOS app adopts the UIScene life cycle (Expo SDK 58 does it; our delegate is named by the whole manifest in `ios.infoPlist`, never by a plugin), so the store profile in `mobile/eas.json` names a full Xcode 27 image, never an alias (`tests/eas-ios-image.test.js`). `mobile/modules/scene-start` keeps gym arrivals and Apple Health working when iOS wakes the closed app (`tests/ios-scene-start.test.js`); prove a change to app start on a real iPhone, since the simulator has no geofencing.
- The staff app's look is shared: colours from `mobile/lib/colors.js`, words from `components/ui/Text`, headers from `StaffStackHeader`/`StaffTabHeader` (never add the header height to a keyboard offset), `check:mobile-look` allows no typed colour, raw palette class, text under 13px or capital label outside its short list of exceptions; sheets are declared in `_layout.jsx`; the member side keeps its own look.
- A phone photo that ends up public is uploaded to a private bucket and checked by the server first (`event-photo-uploads`, `event-hero-upload.js`); a photo picker is opened once at a time, behind a ref, because two lock the phone.
- The event screens both sides share ask `useEventSide()` whose events they show and pass `mine` on every call; a form's change is a function of the newest form (`set((f) => ({ ...f, x }))`), never a copy of the one on screen.
- Somebody who already works here (`staff_setups.here_before`) is asked by an owner for one step at a time (`asked_step`, `ASK_STEPS` in `my-setup.js`) and is shown only that: no list, no lock, no reminder of its own, nothing once it is done, and no photo owed for their doors unless a photo was asked for.
- `ReanimatedSwipeable` names the way the finger went, not the panel that opened: `onSwipeableOpen('right')` means the LEFT actions are showing (`tests/mobile-mail-swipe.test.js`).
- An open chat updates itself on web and phone: a phone screen showing rows other people write uses `useLiveRows` (`mobile/lib/use-live-rows.js`), both sides refuse an older load that finishes late (`shared/live-rows.js`), and "You" on a WhatsApp message is only ever the reader (`sender_name`).
- The staff app holds a new person at `/setup` only through `setupHolds` (`mobile/lib/setup.js`), with the server's answer (`GET /api/me/setup`), never a rule of its own; setup comes before the location screen and the notification question, a failed read holds nobody, and a photo is picked without asking for the whole library.
- Location is asked only of somebody on a published rota at a studio that records arrivals (`src/lib/location-rule.js`), and the page that asks always offers "I can't or don't want to use this", which opens the app before anybody answers; an arrival that matches no shift is never stored, a failed read blocks nobody, and the note is never in a push and is erased when answered (`mobile/lib/location-wall.js`, `src/lib/location-excuses.js`).
- The colour of the clock and battery is set only with `AppStatusBar`, never `expo-status-bar` itself, which iOS ignores (`tests/mobile-status-bar.test.js`).
- The opening screen is set in the `expo-splash-screen` plugin entry, never a top-level `splash` key, which SDK 57 ignores (`tests/mobile-opening-screen.test.js`); `SplashGate` hides it only once a real screen is up (`mobile/lib/splash-gate.js`).

**Timezones, routing and forms**: full text in [`docs/rules/time-routing-forms.md`](docs/rules/time-routing-forms.md).
- A studio's clock is `locations.timezone`: do zone maths only through `@/lib/location-time` or `shared/zoned-time`, never with a `'Europe/Dublin'` literal.
- A time in a component both the server and the browser render goes through `formatRecordTime` with `useViewerZone()`, in the record's studio zone; `toLocale…` with no zone is a hydration error.
- A day on a staff screen goes through `formatRecordDay` in the record's studio zone (`zoneForStudio`); a `date` column is a calendar day and is never re-zoned.
- A public page lives outside auth-gated segments and goes on **four** allowlists (proxy, AppShell, brands, tenant domains), for its whole flow.
- A public event, host or series page states one address, built on `resolveCustomerBaseUrl` (canonical, `og:url`, structured data, the sitemap), never on the request's host; every reader of `tenant_domains` orders by `created_at`, then `id`.
- `?edit=1` on `/welcome` is a staff preview; hand blocks to a client only through `clientSafeBlocks()`.
- Every non-submit `<button>` in a `<form>` has `type="button"`.

**Scheduled jobs and webhooks**: full text in [`docs/rules/crons-webhooks.md`](docs/rules/crons-webhooks.md).
- A new cron is `export const GET = defineCron({ heartbeat }, run)` with its own `maxDuration`, a `vercel.json` entry, a `cron_heartbeats` row and its row name on `STAMPED_HEARTBEATS`; it stamps only a run that did not fail.
- Vercel refuses a deploy with more than 100 cron jobs, after a build that passes (`tests/vercel-crons.test.js`): near the limit a new job rides an existing cron as an arm with its own heartbeat row. A cron nothing uses is paused, not left running: off `vercel.json`, its name on `PAUSED_CRONS`, its row deleted, its route kept.
- Webhooks are idempotent and answer 200 for unknown events; high-volume ones queue.
- A new Revolut payment table needs a reconcile domain in `src/lib/revolut-reconcile.js`.
- A new sale table on the Stripe Checkout rail needs a reconcile domain in `src/lib/stripe-reconcile.js`; a paid session whose settle failed answers Stripe non-2xx, and the webhook and the cron settle only through `src/lib/stripe-checkout-settle.js`.
- A Stripe dispute that was not recorded answers non-2xx so Stripe retries (`recordStripeDispute`); a new sale table on the Stripe rail goes in its `SOURCES`, and only `DEDUCTING_DISPUTE_STATUSES` says when a dispute comes off host earnings.
- A Stripe Checkout Session settles a sale only when Stripe calls it paid (`SETTLED_PAYMENT_STATUSES`); a delayed method is decided by the `async_payment_succeeded`/`_failed` events.
- A queued webhook event is never marked processed when it recorded nothing.
- A Postmark hook that exists may have one event type paused: the daily `consent-drift-check` asks `checkServerWebhooks` and turns it back on, or goes stale. It switches off only a person's own unsubscribe on Postmark's list (`ManualSuppression` + `Recipient`, no later opt-in), at that server's studios; everything else there is reported.
- An automatic open (a mail app's privacy proxy, `isMachineOpen`) is never counted; it is kept only as `campaign_recipients.auto_opened_at`, and every read of who did not open a campaign leaves those people out.
- A marketing campaign resends to non-openers at 11:00 the next day on the studio's clock by default (`resend_enabled` with `resend_wait_hours` NULL, `src/lib/campaign-resend-time.js`), never within 24 hours of a person's last marketing message; a utility campaign (`outbound`) and a resend itself are written with `resend_enabled: false`.
- A dead-lettered inbound email is given only to a mail account that already existed when it arrived (`mailboxesRegisteredBy`); the invoice reader never sets a Xero supplier or account.
- A webhook that claims a dedup key before it writes must release it on failure and store idempotently, so a retry can finish the job.
- An inbound WhatsApp message that could not be saved is parked (`keepUnsavedInbound`) and replayed through the webhook's own handler, saved once; the route answers Meta non-2xx only when the message could not be parked. A replayed message more than 15 minutes old goes to a person, never to Mia, and managers are told when replay gives up.
- The WhatsApp webhook saves a message, answers Meta, then answers the customer (`answerAfterResponse`); a message nobody answered is found by `mia-unanswered` (one retry, then a staff alert), and a turn of Mia's ends in a handoff at `TURN_DEADLINE_MS`.
- A scheduled agent run is claimed by inserting its `agent_runs` row (one per job and studio day); a failed or stale run is retried only through `claimRetry`, at most three attempts inside the three-hour window.
- A new path that inserts into `invoices_queue` must call `queueInvoicePreparation`; the sweeper claims only rows stamped `analysis_queued_at`.

**Conventions that bite**: full text in [`docs/rules/conventions.md`](docs/rules/conventions.md).
- No silent env fallbacks, no `x-api-key`; responses are `{ success, data?, error?, issues? }`.
- Consent has two families (`_administrative`, `_marketing`); every change goes through a route that writes `consent_log`, and per-studio changes through `applyStudioPreferenceChange`.
- A `whatsapp_marketing` opt-out in `consent_log` is the person's own act in WhatsApp only for the sources in `WA_OPT_OUT_SOURCES` (`src/lib/whatsapp-broadcast-replies.js`); a form with the box left unticked writes one too. A broadcast's replies and opt-outs are counted only there, when its page is opened, from columns that hold no message text.
- A public form's tick never overturns a person's own opt-out: `applyFormMarketingConsent` holds the channel unless the caller proves who is acting (`identityVerified`, the WhatsApp Flow only); a new consent source gets a verdict in `PROTECTED_OPT_OUT_SOURCE`.
- A public budget reads the client address only through `getClientIp()` and is keyed on the tenant as the route resolves it; a public booking passes `publicBookingRefusal`, and every public limit fails open.
- A host's forgotten password is reset only through `/api/public/host-password-reset` (`host-password-reset.js`): one answer for every address, sent after the response, only to a login with a `host_users` row and no `profiles` row.
- An unregistered `sendPush` category fails closed; pass the bare category name.
- A "customer needs a person" push (Mia's handoff, the SLA escalation) rides `AGENT_HANDOFF_PUSH_CATEGORY`, never the `whatsapp` or `instagram` chat category.
- Mia's 60-second soft-handoff gap holds back only the customer's holding message: the thread still goes in the staff queue and staff are alerted, once a minute per thread (`claimStaffAlert`).
- A refund reaches its booking only through `applyRefundToSource`, by the choice saved on `order_refunds` when the refund is claimed (`runOrderRefund`); a cancel or a move never refunds.
- An event promo code's use is taken by `claimPromoRedemption` before the discounted entry exists and given back if the entry is not kept: an unpaid entry abandoned, cleared, cancelled or deleted goes through `releasePromoForEntry` or, once deleted, `releasePromoForDeletedEntry` (once per entry; a paid entry keeps its use); nothing else writes `redeemed_count`.
- The event promo preview (`/api/public/events/[slug]/promo-check`) never takes or counts a use, prices only through `src/lib/event-entry-pricing.js` (the register route's own functions) and answers one sentence (`PROMO_CHECK_REFUSAL`) for every code that does not apply.
- Whether an event signup needs a phone is the event's own `phone_required` (mig 920), read only through `eventPhoneRequired` and judged by `judgeEntryPhone` (`src/lib/event-entry-phone.js`); an entrant's phone may be null everywhere it is stored.
- An attendee a host adds by hand is made by `createManualEntry` (`src/lib/manual-entry.js`, the staff "Add team" core) plus a `free` payment row flagged `metadata.manual_entry` (`host-manual-entry.js`): no promo, fee, sale alert, marketing consent or attribution, over capacity only with `confirm_over_capacity`, and only at an event that has been on sale (`everPublished`). With the email box off there is no ticket email and no sequence at add time; the event's later mail to everyone booked still reaches them.
- A scanned ticket checks someone in only through the event's own check-in route (`POST …/checkin` with `{ code }`), after `readDoorCode` has verified its signature and that it names THIS event; anything else is 404 `not_a_ticket` with no read or write, a repeat is one row and one `race.checked_in` (`writeCheckin`), and an admin viewing as a host is refused every check-in write.
- The door's offline queue (`src/lib/door-queue.js`) stores a registration id, a member id and a time only, per event, in `localStorage`: never a name, email, phone or ticket code. A refusal on replay is shown, never dropped; an entry over 24 hours old or failed three times by the server waits for a person.
- The camera is allowed (`Permissions-Policy: camera=(self)`) on the two check-in pages only (`next.config.js`, `tests/door-camera-policy.test.js`); every other page keeps `camera=()`, and the door reads a QR with the browser's own `BarcodeDetector`, or with `jsqr` where there is none, loaded only then and only when Scan is pressed (`src/lib/door-scan.js`).
- A class-pack customer with credits left who trained in the last 30 days gets the event member price (`trainingPacks`, `member-validation.js`), never a members-only place.
- A customer's own entry move passes `customer: true` (the target's booking window and members-only gate apply); a host's test email goes only to the signed-in person's own address; a decided class-fee appeal stays closed (`appealDecided`).
- Everything that waits on `/approvals` sends a push: a new approvals provider goes in one of the maps in `src/lib/approvals/waiting-notice.js` (swept, notified at source, or quiet with a reason); a stuck paid trial pushes always, never only by email.
- A contractor sees their invoice only through `contractorView` (Waiting, Approved, Rejected; never our hours, rate, Xero progress or "already paid") and hears a decision only through `tellContractor`; an accounts rejection goes back through `returnInvoiceFromAccounts`, an already-paid invoice makes no bill, and a waiting one rings weekly per studio (`invoice-reminder.js`), counts only.
- A staff push never carries words a stranger typed on a public page: a paying buyer is named by one word (`typedFirstNameForPush`), never by email address, and an approval anyone can file without paying (a trial help request) pushes only from the sweep, in fixed words, inside staff push hours.
- Every staff push is kept in the person's own list (`staff_notifications`, written by `sendPush`), never with a customer's name or words: a new push type goes in `AS_SENT` or `FIXED` in `src/lib/staff-notifications/words.js` and gets its page in `src/lib/notification-web-nav.js`. Only its owner reads a list, and nobody while viewing as.
- A message to staff is sent only by an owner or manager at the chosen studio (`sendRefusal`, never a permission key), to one person or everyone there, through `create_staff_message()`; phones ring only 07:00 to 22:00 studio time, once, and the sender is told "sent", never "read".
- A `brief_ready` push (a studio agent's brief is ready) goes to the job's list at any hour, once per run, and never carries a customer's name: counts only.
- A new path that takes money for a new sale calls `notifyNewSale` (`src/lib/sale-alert.js`); sale alerts go to owners and managers only and ring at any hour by the owner's choice.
- Stillorgan's and Hatch's pipeline boards are placed by one router, `routeContact()`; a paid trial is never a pack.
- A free offer's credits never stamp a Class Pack customer while the offer's claim is live: before `applyMemberSync` writes `pack_customer_at` it asks `loadOfferPackGuardForContact`, an unreadable read makes no stamp, and a migration that clears stamps is applied only after the guard is deployed.
- Every open card on a un1t.online studio's running boards is placed on every pass: the pass hands `pipelineInputs` its card holders (`cardHolders`), one with no account is an enquiry dated from the card, one whose account has been missing from the completed pulls for a day (`dayAgoPullMs`, the sync's run log, never a clock) is judged from its last mirrored rows and its moves start no follow-up (`account_gone`), one the mirror cannot be sure about is left as it is (`card_waiting`), and nobody is added without an open card.
- The un1t.online freshness line (`freshCutoff`) for `un1t_clients` never runs ahead of the last completed pull (`un1t_sync_runs`, status `ok`): its clock is the earlier of that pull's start and the newest stamp, so an account the CRM creates (`mirrorCreate`) or a half-written pull hides nobody; a freshness table the CRM also writes goes in `PULL_CLOCK_TABLES`, and a new reader of "which rows are current" calls `freshCutoff`, never a newest stamp of its own.
- An account the CRM has just made or linked is signed up when the CRM wrote its mirror row, until a pull brings un1t.online's date: the board read dates a CRM-written `un1t_clients` row with no `remote_created_at` from its `first_seen_at` (`signedUpAt`), never from `crm_written_at`, which every later CRM write moves.
- A un1t.online client whose contact lookup failed keeps, on every mirror row, the contact its `un1t_clients` row already names (`failedUserIds`, `readStoredLinks`, `mirrorContactIdOf` in the sync), read before any contact or mirror row is written: a failed read stops the run there, a decided conflict or ambiguous email still writes none, and memberships and relationship rows act only on the run's own answers (`contactIdOf`).
- A class pack BOUGHT moves the buyer to Converted on every board: "bought" is the dated `packs_bought_at` list (`pipeline-pack-purchases.js`, `isClassPackPurchase`), never a credit balance; a paid trial or free credits move nobody, and an unreadable purchases read places nobody.
- A Cold press on a claim board's card (€39, Programmes, an offer board) is judged by the router against that claim (`dismissalLive`, `claimConverted`, `programmeConverted`): the acquisition classifier reads a trial's credits as a class pack and cannot see it. A new claim board gives the router its "converted on this claim" test.
- The pipeline board takes every later server page through `adoptServerPage` (`src/lib/pipeline-board-columns.js`); a client component that copies server rows into state adopts the next page or is remounted by key, or `router.refresh()` changes nothing on screen.
- A contact note says who wrote it (`notes.author`, `NOTE_AUTHOR`): every writer of `notes` passes one, only a door a signed-in person types into says `staff`, and the orange highlight (the Timeline, the inbox panel's Notes block) reads `noteLeftByPerson` alone; a note with no recorded author is never a person's.
- `contacts.wa_phone` is derived by one rule in two twins; an inbound WhatsApp message may carry no phone number (use `inboundSender()`, `conversationAddress()`).
- Abandoned `/trial` checkouts have one sweep; funded class bookings never grant a trial; a buyer's IP leaves `attribution` in the same write that settles the row.
- A paid trial waiting on a person (`needs_review`, paid) is told to staff by `alertTrialPurchaseStaff` alone (its push is STUCKTRIAL.1's: never add a second sender) and closed by a person as granted or `refunded`: "Mark refunded" moves no money and keeps `last_error`, and Glofox's once-per-person refusal is read only by `isBoughtOnceRefusal`. A `refunded` trial is not a sale (`trials_bought`, the board's offer revenue), and how much of an order has gone back is read only through `orderRefundedCents`.
- The paid trial card saves every step it reports as a `funnel_events` row (funnel `trial`) through `saveStep`, which names each key: nothing that says who the visitor is (no name, email, phone, click id or purchase id), and the tab's id never goes on a purchase. Read `/trial`'s counts by `page_id` and in visits (`count(distinct session_id)`): the card also sits in the studio pages' heroes, `picker_view` is filed under each studio on offer, and sales come from `trial_purchases`, never the `paid` step.
- `/trial`'s step counts are read only through `trial_page_step_counts` (mig 928; `loadTrialSteps`, `src/lib/ads/trial-steps.js`), for one studio its caller has judged (`dashboard_ads` at that studio): counted from the studio's first recorded step, sales by `paid_at` on the same page, counts only, and an ad tag is public input shown as text.
- A step posted to `/api/public/funnel-event` from a server network is Meta checking an ad's page, not a person, and is not stored: `serverNetworkOf` (`src/lib/server-networks.js`; Meta's own network and Amazon's Oregon servers) is the one judge, asked after the limiter, and its log line never holds the address. Look a block up before adding it to a list (a registry entry under Meta's number can be someone else's), and widen a list only on evidence that its addresses are loads and not people, never to all of Amazon; rows from before the rule stay.
- The address a person used on a public form or payment is recorded only by `recordContactIp` (`src/lib/contact-ip-log.js`), only from the person's own browser (never a mail provider's one-click unsubscribe, a webhook, or a roster member someone else typed), and leaves the module only for an owner or manager at the row's own studio: the contact page (`loadContactIpLogFor`) and the subject-access export (`ipLogExportSection`); the consent history's own `consent_log.ip_address` follows the same gate (`mayReadAddressesAt`), as must any new screen or file that carries a person's IP address. A label says what the person did, never the outcome; `detail` holds operator copy only; a sourced row (a purchase, a donation) is written once; rows are kept 365 days; no agent tool or phone screen reads `contact_ip_log`; a new public form or payment adds one call and its line in `tests/contact-ip-log-wiring-guard.test.js`.
- Customer-facing copy is operator-editable.
- `applyMergeTags()` HTML-escapes the person tags; a subject, preheader or plain-text caller passes `{ html: false }`. A path a model chose is opened only through `appPagePath()`, and the hosted campaign copy keeps its sandbox Content-Security-Policy.
- A membership, a recent purchase, attendance between dates and "already sent" are audience filters with one definition each (`src/lib/audience-fact-loaders.js`), never a hand-built id list; a sample or preview shows the stage at the audience's studio.
- "Has class credits left" (`class_pack_holder`) at a Glofox studio also counts a person who paid for a class pack on the offers page, holds credits and is not called a member by Glofox: every audience asks `classPackHolderIds` for it with `offerPagePacks`, the purchases are read only through `loadPackPurchasesForLocation`, and a purchases read that fails fails the filter, never falls back to the status rule.
- An audience filter on Last Attended, Attended (30d) or No-shows (30d) reads the studio columns (`studio_last_attended_at` …, migs 884/886) on both audience views, per platform: `un1t_clients` at a un1t.online studio, the contact's Glofox columns at a Glofox studio, nothing at a studio on neither; never join `un1t_clients` into a view (aggregate in a subquery: it is not unique per contact).
- A fixed set of people is a saved list (`src/lib/contact-lists.js`, the `contact_list` audience field), made by snapshot and deleted only by a person when nothing unsent still names it; a caller that builds one audience several times resolves its virtual fields once (`virtualSets`).
- Uploads over ~4.5 MB go direct to Storage; bucket limits and their route constants change together.
- A host a tenant typed is dialled only after `src/lib/public-address.js` calls it public, on a socket pinned to the judged addresses (`pinnedLookup`), with no redirect followed and a deadline; a sequence email step reads only its own studio's template, and a sequence's webhook address stops working when its trigger leaves `webhook`.
- An event's share card (`event-share-image.js`) draws only text `cardText` keeps (the bundled font's own glyphs, proved by its test) and fetches only a logo in this project's own Storage (`ownStorageUrl`); nothing else is requested while it draws.
- A manual TV push or clear stamps today's dated image overridden; the automatic HYROX board never does.
- Branding lives on `company_settings`, read with `getLocationBranding()`.
- `AppShell.jsx` statically imports nothing staff-only (the signed-in shell is `StaffShell.jsx`, reached only through `next/dynamic`), and landing-page widgets and edit tools are reached only through `src/components/landing-page/lazy.jsx`; guards `tests/public-shell-weight.test.js` and `tests/landing-page-weight.test.js`.
- A landing-page picture is drawn through `landingImageProps` / `landingImageUrl` (`src/lib/landing-image.js`), which sends only a raster file in this project's `branding` bucket to the image optimiser, at a width and quality `next.config.js` allows (`tests/landing-image-config.test.js`); nothing else in the app uses `/_next/image`.
- A Claude model name is typed only in `src/lib/ai-models.js` (its price, retirement date and what it refuses live there too); a call site imports its job's entry from `MODEL_FOR`. Read `refuses` before moving a job to another model.
- Background watchers never `git checkout` or `pull`.
- This repository is public: never write a real customer's or staff member's name, email address or phone number into code, comments, tests, migrations, docs, commits or pull request text; refer to a contact by id and use `example.test` stand-ins (`tests/fixture-pii.test.js`).
- Tests: move a fake clock inside `act()`, await every async assertion, use `createFakeDb` for a database, and add a `role-access` case for a table a client reads.
- Mia stays on the Anthropic Messages API; no OpenAI anywhere.
- Every call to Claude goes through `anthropicMessages` (`src/lib/anthropic.js`): it sets the time limit and records each failed call on the `anthropic_error` meter. A caller retries either with `meta.retry` or with its own loop over `anthropic-retry.js`, never both.
- The weekly business brief (`business_brief`, `get_business_metrics`) is counts only: no name, no money, no dates in; a number that could not be read or compared has no line, never a zero; "behind on payment" at a Glofox studio is the `locked` state, never `glofox_invoices`.
- A job kind whose tool is gated on more than Contacts declares `readerPermission`: its brief is listed for, sent to and read by only people who hold that permission too (`kindReaderPermission`, in `briefs.js` and `recipients.js`).
- A brief is shared to WhatsApp only by a person's own tap, and only a report brief (`briefShareText`, null for any brief that names people); the CRM never posts a brief into a chat itself.
- A stored brief is sent again only to one person on its job's list, judged as the scheduled send judges them (`sendBriefToOne`, `resendBrief`); never to a typed address, never the whole list, and the run is not changed.
- Mia states an offer's price, end date and link only from `list_current_offers`; a new public surface that sells something is added to `readCurrentOffers`.
- An event's booking window is decided only in `src/lib/event-booking-window.js`: empty opens now, empty closes when the event starts; never compare `registration_opens_at`/`registration_closes_at` yourself.
- An event is put on sale only after `publishChecks` (`src/lib/event-publish-checks.js`) finds no blocker: every door that makes one published and active asks it at that moment (host Publish, staff approve, staff create, staff switching Active on); a blocked one answers 409 with the reasons in `error` and `issues` and writes nothing. The time findings (`TIME_BLOCKERS`: date passed, session started, booking closed) block only a host's FIRST publish; on a re-publish and on every staff door they are `warnings`, so an event that has been on sale can always come back.
- An event already on sale is not re-judged by an edit, except for Stripe when the save makes it chargeable where it was not (`saveMakesChargeable`: a free event given a price, a paid one given another host), on both the host and staff PUT; a paid event left paid with the same host is never judged.
- Once an event has been on sale its slug never changes by itself (`everPublished`, `shouldRederiveSlug` in `src/lib/event-slug.js`): taking it off sale makes it a draft again, and its link is out. No app route renames a slug; only a data fix would, and it must write the old slug to `race_event_slug_aliases`.
- The confirmed page's read (`/api/public/event-registrations/[id]`) is keyed by an id that is not a secret: it never returns an entry-manage token, link or payment id, and says an email was sent only from the entry payment's send-once stamp (`email.sent`). A "tell me when booking opens" ask is one `event_open_notices` row (no contact, no consent, never an audience), sent once by `runOpenNotices`, which claims the row before it sends; a failed send goes back to `waiting` (there is no `failed`), the email prints nothing a visitor typed, and the step never fails the offers.
- A past event's raffle or donation link reaches Mia only through `still_giving` (`readStillGiving`), organisation wide; upcoming events and bookings stay studio-scoped.
- Mia says about an event only what `list_upcoming_events` gives her (`EVENT_FACTS_RULE`); a new thing an event page shows is added to that result, or she will not know it.
- Mia's history stamps every earlier-day message with its date (`formatHistoryForClaude` with `zone`); she reads a member's bookings with her tools, never from an old reminder.
- A Mia turn has one clock, read once (`turnClockMs` in `auto-reply.js`): the prompt's date, time and tomorrow are rendered from it, and a tool that lists or labels classes reads it through `turnNowMs(ctx)` (`dublin-format.js`), never `Date.now()`. A row that names a class says its `day` (`classDayMark`: today, tomorrow, or nothing for a later day); the model never works out a day from a label.
- A Mia booking or cancellation result names the class from the booking system's own record (`class-readback.js`), or says `read_back: false`; an id whose class is not the one the model described books or cancels nothing (`class_mismatch`). Every action result reaches the model through `withActionOutcome` (`action-status.js`: done, queued, refused, failed), and a new tool is listed there as an action or as unstamped. Requests still with the team reach the prompt only through `openRequestsBlockFor`, by conversation, never with a customer's free text.
- A Mia reply overtaken by a newer customer message is not sent, and the turn answers both at once, only when `mayDropDraft` agrees (`src/lib/agent/draft-drop.js`): once a turn, only after a pass whose every tool is in `REDOABLE_TOOLS`, only with time left; a handoff, a chosen silence and a reply that reports an action are always sent. A new tool that only reads is added to that list, or its pass is never redone.
- The nightly reviewer files only the thirteen flags in `src/lib/agent/review-flags.js` (the request's schema and `cleanReviewFlags` both hold it to them), judges only the day's lines labelled MIA in the transcript `review-transcript.js` builds (times, real senders, each turn's tools and how they ended), and runs on `MODEL_FOR.miaReview`, never the model Mia runs on. A new kind of outbound message gets a label in `senderLabel`, or it reads as hers or as staff.
- A pending class booking request gets one more staff alert while there is still time (`approvals-soon.js`, `soonAlertDueMs`): three hours before the class, never in the studio's night (21:00 to 07:00 on its own clock), once per person by the push ledger (`agent_request_soon:<id>`), naming the class and never the customer. An expired request still sends the customer nothing.
- Mia answers a closing message (a thank-you after an answered question) with `[[NO_REPLY]]` and sends nothing; the silent turn clears the customer's wait only when `noReplyIsSafe` agrees, and is never counted as "Mia engaged".
- A class note is shared across an organisation's studios only by `readSharedClassNotes`: a sibling's note for a class on this studio's own timetable, when this studio has none. No other knowledge note crosses studios.
- An unanswered Mia handoff stays in the staff queue until a person replies or resolves it; the stale auto-resolve clears only threads nobody is waiting on (`classifyAutoResolve`).
- A thread is in "Needs reply" only for a message that asks something of a person (`inboundStartsWait`: not a reaction, an opened chat, an acknowledged booking Flow or an applied STOP); an automated send goes through `stampAutomatedSend` and never takes a waiting customer out of the queue.
- The Messages list has four tabs (Needs reply, Follow up, Waiting, All) and at most one label a row, on both screens from `shared/inbox-queues.js` and `shared/inbox-row-text.js` (`rowLabel`: a new state is a line there, never a second chip); the badge counts customers waiting on a person, never Follow up. Done or Snooze from a swiped phone row is held five seconds before it is sent (`held-action.js`), because a chat marked done cannot be put back as it was.
- Every Mia handoff carries one of nine fixed categories (`src/lib/agent/handoff-category.js`, stored in `agent_decisions.meta.handoff_category`): a new coded handoff reason goes in `CODE_REASON_CATEGORY`, the "could not answer" list is the `knowledge_gap` ones, a push about it carries a count only, and "Write a note" makes a Knowledge entry that is switched off.
- A Mia eval scenario names its turn (`turn`: studio, who the sender is, the studio's switches) and the runner sends what production sends for it: tools from `toolsForPlan`, prompt options from `threadPromptOptions` and `planPromptOptions`, the same three the live turn calls. Never restate a tool block or a prompt option in `evals/`; a behaviour a later change will deliver is a scenario marked `pending`, not a skipped one.
- Mia watches an overdue Glofox payment only through `watch_my_payment` (`src/lib/agent/payment-watch.js`, settled by `payment-watch-runner.js` on the `agent-followups` cron): she tells a member it is paid only when the invoice itself is `PAID`, never because it left the overdue list, and a refused watch is always a handoff.
- A Mia turn that called the model records its measure on its decision row (`meta.measure`, `turn-measure.js`): numbers, the model and one message id, never anything a customer wrote. `agent_decisions` is kept 180 days (`purgeAgentDecisions`); nothing reads it further back.
- A coach clash (an overlap anywhere in the organisation, or two classes at two studios under 30 min apart) is held for a person's yes on every shift write (`findShiftClashes`, `confirm_clashes`); copy skips it, and a confirmed one tells the other studio (`shift_clash_notices`).
- An employee (`fte`) has a salary or an hourly rate, never both; read a person's rate through `implicitHourlyRate()`, never your own sum.
- A staff incentive plan is seen by an organisation admin (all, and the only editor), an owner only when owner at every studio it covers, and an employee for their own plan; a contractor sees none and a plan you may not see answers 404 (`incentive-access.js`, `incentive-plan-detail.js`). A figure that could not be read is null and shows "Not tracked yet", never zero or base-only pay; member counts come from `member_days`, combined KPIs are pooled, terms versions are never backdated, and `incentive_inputs` is never audited (INCPLAN.1, [`docs/rules/conventions.md`](docs/rules/conventions.md)); one lock covers a period for every plan, months lock in order, only the latest locked period reopens (with a reason), a lock stores what pay was, and the phone screen is read-only (INCPLAN.3).

---

## Build, test and ship

Full detail, including what each check catches: [`docs/rules/build-and-ship.md`](docs/rules/build-and-ship.md).

```bash
npm run dev          # localhost:3000
npm run build        # the only check for import resolution and Turbopack
npm test             # vitest
npm run lint         # eslint for src/
```

**CI mirror, run before pushing:**
```bash
npm test && npm run lint && npm run check:mobile-parity && npm run check:mobile-imports && npm run check:mobile-lint && npm run check:route-guards && npm run check:location-scoping && npm run check:rls-restrictive && npm run check:guardrails && npm run check:select-columns && npm run check:rpc-names && npm run check:schema-snapshot && npm run check:types && npm run check:bundle-sql && npm run check:ota-paths && npm run check:look && npm run check:mobile-look
```

- `main` is protected: a PR is required, **Test & lint** and **Next build** must pass, and the branch must be up to date.
- Every change branches off a fresh `origin/main`, never a local `main`; a follow-up after a merge is a new branch.
- Each PR adds one changelog file, `docs/changelog/entries/<PR>.md`.
- This repository began on 4 Dec 2026 as one commit of `ivers9307-cyber/un1t-crm` (private, kept as the archive), and PR numbers restarted at #1: a PR number from before that date, in the docs, `docs/changelog/archive/` or memory, is a PR on the old repository.
- Run `npm run build` locally for a change that adds an import, route or page. `check:mobile-lint` lints `mobile/`; `npm run lint` does not.
- `check:dependency-audit` runs on its own workflow, not in the mirror.
- A fixable advisory in `mobile/` is fixed, not accepted: when the app does not import the package, take the lockfile-only bump once the bundle exports byte-identical before and after it.

```bash
git fetch origin main && git checkout -b descriptive-kebab-branch origin/main
git commit -am "TICKET.X — summary"
git push -u origin HEAD
gh pr create --base main --fill
```

---

## Architecture (overview)

**Companion deployments sharing the same Supabase project** (`iyvtbjjxdggiadzwwvdj`):
- **un1t-crm** (this repo): the staff, admin and operator surface.
- **champ-app** (`~/code/champ-app`): the customer portal (`app.champfitness.ie`). Its shared modules are mirrored here: see [`docs/rules/champ-app-sync.md`](docs/rules/champ-app-sync.md) before editing `shared/`.
- **champ-bridge** (`~/code/champ-bridge`): a Node service on a Pi per gym that posts heart-rate straps to `/api/bridge/*`.
- **un1t-platform** (older admin dashboard) and **un1t-sentinel** (monitoring).

**Key patterns** (detail in [`docs/architecture/REFERENCE.md`](docs/architecture/REFERENCE.md)):
- Multi-tenant by `location_id`, with `organizations` above locations. Roles are per location on `profile_locations`.
- Two Supabase clients (`src/lib/supabase.js`): the browser's (RLS-bound) and the server's (service role).
- Auth in `src/proxy.js`. **A new route uses `withAuth`** (`src/lib/with-auth.js`; `location: 'param'` for a studio in the URL, judged at that studio); `tests/route-wrapper-guard.test.js` requires it.
- Roles `owner`/`manager`/`head_coach`/`staff` (`MANAGER_ROLES`, `ADMIN_ROLES` in `src/lib/schemas.js`); per-location permissions via `hasPermission()`.
- Input validation with `validateBody()` and the Zod schemas in `src/lib/schemas.js`; use `uuidLike`, never `z.string().uuid()`.
- Every send goes through `applyAudienceFilter()`.

## Coding and extending

Full list in [`docs/rules/conventions.md`](docs/rules/conventions.md).
- UI primitives come from `@/components/ui`, coloured with the light-theme `un1t-*` tokens; status chips are `Tag` (a chip not yet moved over is `bg-<c>-500/10 text-<c>-700`).
- The staff CRM has two looks: colours are CSS variables (`globals.css`), `resolveLook()` picks classic or green, and only `LookScope` writes `data-look` (StaffShell, the `/setup` layout, and `HostLook` on the staff sign-in pages), never a customer, host or TV page; check a changed screen in both.
- The menu and the phone bar show an entry only through `canSeeNavItem` (`src/lib/nav-visibility.js`); anything a page fixes to the bottom of the window sits above the bar with `var(--phone-bar,0px)`.
- No new `console.log` in production paths; fire-and-forget side effects never fail the main response.
- Deprecated columns stay on disk until a later migration drops them.
- Quote bracketed paths (`[id]`) in zsh.
- New module, route, cron, credential, approval surface, role or audience field: follow the checklist in the conventions file.

## Deep reference (read on demand)

| Doc | When to open |
|---|---|
| [`docs/rules/`](docs/rules/) | The full rules behind every line above |
| [`docs/architecture/REFERENCE.md`](docs/architecture/REFERENCE.md) | Module map, helper catalogue, schema and RLS, email/WhatsApp/audience internals, RBAC, orgs |
| [`docs/architecture/INTEGRATIONS.md`](docs/architecture/INTEGRATIONS.md) | Env vars, Xero, Revolut, Pay subdomain, Cars deposit, the MCP server |
| [`docs/glofox-api-reference.md`](docs/glofox-api-reference.md) | Every Glofox call and how its answer is judged |
| [`docs/architecture/MOBILE.md`](docs/architecture/MOBILE.md) | The Expo app in `mobile/` |
| [`docs/LESSONS.md`](docs/LESSONS.md) | The war stories behind the rules |
| [`docs/BACKLOG.md`](docs/BACKLOG.md) | Do-not-build decisions and design-doc pointers |
| [`docs/changelog/entries/`](docs/changelog/entries/README.md) + [`docs/changelog/archive/`](docs/changelog/archive/README.md) + [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | What shipped; `npm run changelog` prints all three |

The OpenAPI spec (`src/lib/openapi.js`, served at `/api/openapi.json` and `/api-docs`) documents only the routes that accept a `unitk_` API key; register a route there when it gains the API-key path.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
