// Scoped ESLint flat config — the "guardrails" custom rules against the audit's
// recurring defect classes (1k-row cap, supabase-js thenable misuse). Run via
// `npm run check:guardrails`, wired into Web CI as its own step (like
// eslint.mobile-imports.config.mjs). ERROR-level: the point is to block the bug
// at PR time. Kept OUT of the main eslint.config.mjs so the main lint posture is
// unchanged. Design: docs/superpowers/specs/2026-06-25-guardrails-lint-design.md.

import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import nextPlugin from '@next/eslint-plugin-next'
import guardrails from './eslint-rules/index.mjs'

// HUBDOOR.3 removed the GLOBAL test ignore (a flat-config object carrying only
// `ignores` drops the file from EVERY later block, which would have hidden the
// test-only rule from the very files it exists to lint). The exclusion moved to
// a per-block `ignores` instead — which means it is now something each product
// block must OPT INTO, and a block added later that forgets it silently starts
// linting test files at ERROR. That already nearly happened once: BAREWRITE.1's
// `no-unchecked-supabase-write` block arrived from main with no `ignores` of its
// own (it did not need one then) and auto-merged textually clean.
// ANY product block below MUST carry `ignores: NO_TESTS`.
const NO_TESTS = ['**/*.test.js', '**/*.test.jsx']

const config = [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'public/**',
      'mobile/**',
      'out/**',
      'dist/**',
      'build/**',
      // NOTE: test files are NOT ignored globally any more (HUBDOOR.3). A
      // flat-config object carrying only `ignores` drops the file from EVERY
      // block, which would have made `no-substring-redirect-assertion` — a
      // rule about test assertions — unrunnable. The product rules keep their
      // old scope via a per-block `ignores` instead; only the last block below
      // sees a test file, and only for that one rule.
    ],
  },
  {
    // shared/ is the web/mobile data seam — full of Supabase fetchers, so the
    // same defect classes (1k-row cap, Dublin-time parsing) apply there too.
    files: ['src/**/*.{js,jsx}', 'shared/**/*.js'],
    ignores: NO_TESTS,
    // react-hooks + @next/next are registered with NO rules enabled, only so the
    // inline `// eslint-disable react-hooks/*` / `@next/next/*` comments in the
    // components don't trip "Definition for rule not found" under this standalone
    // config (same trick as eslint.mobile-imports.config.mjs). We run none of
    // their rules — just the two guardrails rules below.
    plugins: { guardrails, 'react-hooks': reactHooks, '@next/next': nextPlugin },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      'guardrails/no-catch-on-supabase-builder': 'error',
      'guardrails/no-uncapped-supabase-limit': 'error',
      'guardrails/no-zulu-template-date': 'error',
      'guardrails/no-utc-today': 'error',
      'guardrails/no-low-contrast-chip': 'error',
      // Repo-wide, unlike its per-path sibling below: a dead token is dead on
      // every surface, light or dark, so there is no area to survey first.
      'guardrails/no-dead-un1t-token': 'error',
      'guardrails/no-unescaped-ilike-pattern': 'error',
      'guardrails/no-untyped-button-in-form': 'error',
      'guardrails/no-discarded-single-error': 'error',
    },
  },
  {
    // COMMSLAYOUT.6 — `guardrails/no-low-contrast-accent-text` is armed
    // PER-PATH, not repo-wide. The rule cannot see what surface a class renders
    // on (see its doc comment), so the only honest scope is "areas whose
    // surfaces have actually been surveyed and cleaned". Repo-wide it would
    // need ~500 sites audited, an unknown share of which are correct
    // dark-surface idiom — and an allowlist of individual violations would rot.
    //
    // This list is the Communications area: its route trees, the components
    // that only ever render inside them, and the ten root-level components its
    // pages import. Every one was scanned to zero at ERROR before this landed,
    // with the two genuine dark islands (the `bg-black` HTML-source textareas
    // in CampaignEditor/TemplateEditor) passing on the rule's same-string
    // escape rather than a disable comment.
    //
    // TO ARM ANOTHER AREA: clean it, then add its path here. One line.
    files: [
      'src/app/communications/**',
      'src/app/email/templates/**',
      'src/app/whatsapp/templates/**',
      'src/components/communications/**',
      'src/components/mail/**',
      // Root-level components rendered by the Communications pages. Named
      // individually because src/components/ as a whole is the entire app.
      'src/components/CampaignDetail.jsx',
      'src/components/CampaignEditor.jsx',
      'src/components/SMSBroadcastEditor.jsx',
      'src/components/SavedSegmentsList.jsx',
      'src/components/SegmentsGrid.jsx',
      'src/components/TemplateEditor.jsx',
      'src/components/UnifiedInbox.jsx',
      'src/components/WABroadcastEditor.jsx',
      'src/components/WATemplateEditor.jsx',
      'src/components/WhatsappTemplatesList.jsx',
      // ROSTER-FIX.6b-8 — the staff schedule. Not a Communications screen, but
      // the same surface: every one of these renders on the white app shell,
      // and their five overlays now render on the Modal primitive's white
      // panel, where the dark-theme -300/-400/-500 ramps they were written in
      // read as washed-out grey. Driven to zero by the sweep in this commit
      // (measure it the same way the gate does: `npm run check:guardrails`),
      // so the list is what stops it coming back — the one-line ratchet the
      // block comment above describes. The colour-blind and greyscale work in
      // 6b is worth nothing if the text carrying it cannot be read at all.
      'src/components/ScheduleCalendar.jsx',
      // ROSTERLOOK.1 — the roster's toolbar, day header, card and month cell
      // moved out of ScheduleCalendar.jsx into this directory; without this
      // line the move would have quietly un-armed them.
      'src/components/schedule/**',
      'src/components/ScheduleReporting.jsx',
      'src/components/ShiftTemplateManager.jsx',
      'src/components/TimeOffManager.jsx',
      // CHANGELOG.1 — born clean, on the Modal primitive's white panel.
      'src/components/schedule/RosterChangeLogDrawer.jsx',
      'src/components/schedule/PublicationStatusChip.jsx',
    ],
    ignores: NO_TESTS,
    plugins: { guardrails },
    rules: {
      'guardrails/no-low-contrast-accent-text': 'error',
    },
  },
  {
    // BAREWRITE.1 — `guardrails/no-unchecked-supabase-write` is armed PER-PATH,
    // for the same reason no-low-contrast-accent-text above is: an ERROR-level
    // repo-wide rule only works on a clean baseline, and this one's baseline is
    // not clean.
    //
    // NO CENSUS FIGURE IS PUBLISHED HERE, AND THAT IS DELIBERATE. Four
    // successive revisions of PR #1472 quoted a repo-wide site count; every one
    // of them was a different number, none survived an independent re-run, and
    // one of them reached CLAUDE.md. A count that a reader cannot reproduce is
    // not evidence, it is folklore that hardens into an invariant — this estate
    // already had one saying "BOTH" when there were four allowlists, and that
    // wording is why the defect it described kept coming back. So the only
    // figure this file will ever state is the one your own run prints.
    //
    // TO MEASURE A PATH (and it is the same command the gate runs, so the two
    // can never disagree): add the path to the `files` list below and run
    //
    //     npm run check:guardrails
    //
    // Every remaining site in that path is then printed, with file and line.
    // Grep is not a substitute — multi-line chains are the house style here, so
    // a regex undercounts this class badly; the rule reads the AST.
    //
    // TO ARM A PATH: measure it as above, drive it to zero, and leave its line
    // in the list. Same one-line ratchet as the accent-text list.
    //
    // ARM BY DANGER, NOT BY CONVENIENCE. The most dangerous remaining sites are
    // the least visible ones: a bare write inside a `try { … } catch { … }`
    // whose catch cannot fire for it, because a supabase builder resolves with
    // `{ data, error }` rather than throwing. Those read as handled, which is
    // how whatsapp-consent.js shipped a STOP path that answered `applied: true`
    // and texted "You've been unsubscribed" on a write that had failed, and
    // survived two audits doing it.
    //
    // Armed at BAREWRITE.1 = the campaign send path and its cron, the
    // event/race comms path, staff creation, the Instagram inbox, and the
    // WhatsApp inbound webhook; later entries carry their own comment.
    //
    // NOT ARMED, stated plainly rather than left as an omission:
    //
    //  • `mobile/**` is outside this config entirely (it has its own linters),
    //    so the member auto-link fix in mobile/lib/member/contact-context.jsx is
    //    protected by a source-scanning test, not by this rule.
    //
    //  • `src/lib/whatsapp.js`. This is the file whose drip path this PR
    //    hardened, so leaving it unarmed is a real gap and worth naming: a new
    //    bare write in sendDripChunk would not be caught. It stays unarmed
    //    because its remaining sites are NOT the mechanical log-it kind the
    //    webhook route's were. The blast sender's promote/park writes on
    //    `whatsapp_broadcast_recipients` need exactly the claim-vs-duplicate
    //    judgement `claimDripRecipient` and race-confirmations' stamp ordering
    //    have now been through twice, and that judgement is a follow-up with
    //    its own tests, not a mechanical sweep stapled to a PR already reviewed
    //    four times for over-correcting. Do it next; the ordering question is
    //    the same one, with the same default: never trade a possible duplicate
    //    for a certain silent loss.
    files: [
      // CHECKEDWRITE.1 — the BCA submission pack (a lost marker re-sends a pack)
      // and the public event register route (the money path for race entries).
      'src/app/api/cars/[[]id]/bca/submit/route.js',
      'src/app/api/public/events/[[]slug]/register/route.js',
      // MCP.1 — the staff MCP server and its agent tools: born clean, and a
      // tool that writes must never answer an agent "done" on a failed write.
      'src/lib/mcp/**', 'src/lib/agent-tools/**',
      // CORPPROMO.1 — the /corp claim path: every write checked from day one.
      'src/lib/corp-promo-*.js', 'src/app/api/public/corp-claims/**', 'src/app/api/corp-promo-claims/**',
      'src/lib/campaign-sender.js',
      'src/lib/un1t-online-account.js',
      // UN1TWELCOME.5 — the welcome sweep: born clean; every stamp reads its error.
      'src/lib/un1t-online-welcome.js',
      'src/app/api/cron/run-campaigns/route.js',
      'src/lib/race-confirmations.js',
      'src/lib/event-comms-location.js',
      'src/lib/event-attendee-reminders.js',
      'src/lib/host-events.js',
      // The WhatsApp STOP/START path — found in the residue sweep, and worse
      // than any of the sites this PR set out to fix. Both of its paths wrote
      // the three consent rows (audience flag, wa_status, consent_log) as bare
      // awaits inside a try/catch that CANNOT fire for a supabase result, so a
      // failed opt-out still answered `applied: true` and told the customer
      // "You've been unsubscribed" while they stayed in every marketing
      // audience.
      'src/lib/whatsapp-consent.js',
      // The inbound WhatsApp webhook — the caller of that consent path, cleaned
      // to zero here. Every one of its writes is LOGGED, never surfaced and
      // never failed on: Meta disables a subscription that stops answering
      // 2xx, so nothing in this handler may refuse, and each of these writes
      // loses a record rather than a message. Logging is the whole win here —
      // the consent bug lived in this file's blast radius for months precisely
      // because its writes looked handled and reported nothing.
      'src/app/api/webhooks/whatsapp/route.js',
      'src/app/api/staff/route.js',
      'src/app/api/instagram/**',
      'src/app/api/registrations/**',
      // SONOSAPPLY.4 — apply.js is the single write site for the open stamp,
      // exactly the class this rule exists for: a stamp that silently fails
      // leaves the music playing with no record, and the cron re-opens it
      // (restarting the playlist) every tick until the write lands.
      'src/lib/sonos/**',
      // SHELLY.9 — new area, clean by construction. The reconcile's
      // last_applied stamps and the (PR 2) toggle/connection writes are
      // exactly the kind that would otherwise report success on a failed
      // write. Armed from day one; PR 2 adds 'src/app/api/shelly/**'.
      'src/lib/shelly/**',
      'src/app/api/cron/shelly-reconcile/route.js',
      // SHELLY-UI.3 — the /api/shelly/* surface, armed with its FIRST route
      // rather than at the end of the PR (Task 9 had scheduled it): a
      // write-side rule that lands after the writes it governs can only ever
      // audit them, and the connection route's upsert is precisely the shape
      // it exists for — a failed link that answers `{ success: true }` and a
      // green "Connected" chip over a studio whose cron has no credential.
      'src/app/api/shelly/**',
      // TPLSYNC.1 — the WhatsApp template sync. Its per-row upsert was the
      // textbook shape: two bare writes inside a try/catch that cannot fire for
      // them, so a refresh that persisted NOTHING still returned a clean list of
      // the stale rows it had just failed to replace. That is how the send
      // preview offered a body and a Flow button months out of date while the
      // approved template said otherwise. Driven to zero here, so armed.
      'src/app/api/whatsapp/templates/route.js',
      // MAILFIX-GUARDRAILS.1 — the Mail area. It absorbed 17 write-heavy PRs
      // with nothing under it armed, and its writes are mostly BOOKKEEPING
      // AFTER A CUSTOMER-FACING SEND (reply/compose/forward file the message,
      // stamp the ticket, log the send) — exactly the shape where a bare write
      // leaves the member with the mail and the thread saying needs-reply,
      // with no log line to explain the stuck flag. Every fix here is
      // log-and-continue: the send already happened, so nothing below may
      // refuse, throw or return early for it (CLAUDE.md, BAREWRITE doctrine).
      // Every /api/email route: tickets (reply/compose/forward/merge/read/
      // participants/link-contact), the mail lane (seen/archive/_writeback),
      // attachments, oauth callback, and the conversations 410-Gone shims
      // (EMAIL-CONV-STOP.1 — no writes, armed by the glob, listed so the next
      // reader does not assume the glob was narrowed).
      'src/app/api/email/**',
      // The inbound webhook. Postmark disables a hook that stops answering
      // 2xx, so nothing here may refuse either — a lost write here loses a
      // record (a thread stamp, a participant row), never the message.
      'src/app/api/webhooks/postmark-inbound/**',
      // IMAP poll/writeback, the sent lane, OAuth token refresh: the ingest
      // side files rows and stamps cursors — a silently failed cursor stamp
      // re-ingests the same mail every tick.
      'src/lib/mail/**',
      // Top-level lib modules that WRITE mail-area tables (email_tickets,
      // email_inbox_messages, email_ticket_attachments, email_storage_usage),
      // found by grep: attachment storage/prune accounting, the delivery
      // status writeback, outbound + forwarded attachment rows. Read-only mail
      // helpers (email-tickets, email-recipients, email-inbox, …) have no
      // writes and are not listed; postmark.js and the postmark-webhook
      // processor are the campaign transport, not this area.
      'src/lib/email-attachments-server.js',
      'src/lib/email-delivery-status.js',
      'src/lib/email-outbound-attachments-server.js',
      'src/lib/email-forward-server.js',
      // MAIL-GDPR.1 — contact erasure's mail scrub. Writes all three mail
      // tables + the storage counter; born clean, armed on arrival.
      'src/lib/contact-mail-erasure.js',
      // WEBHOOK-RETENTION.1 — the 90-day purge of finished webhook payload
      // rows (webhook_dead_letter, postmark_webhook_queue). A silently failed
      // delete is a GDPR residue that reads as a clean run; born clean, armed
      // on arrival.
      'src/app/api/cron/purge-webhook-payloads/route.js',
      // WAITLIST.4 — the public forms' board placement. Both of its writes are
      // best-effort by contract (a lost deal must never cost the lead
      // capture), so they are exactly the shape that reads as handled and is
      // not: the callers' try/catch cannot fire for a supabase builder, which
      // resolves with { data, error } instead of throwing. Born clean, armed
      // on arrival.
      'src/lib/waitlist-entry.js',
      // EVENT-MOVE.5 — the race payment lifecycle: the status write that
      // decides whether a payment completed (and, for a price difference,
      // settles its move) and every write around it. A bare write here
      // reported a completed payment that had not been recorded. Writes after
      // a committed payment log, never throw.
      'src/lib/race-payments.js',
      'src/lib/race-gap-payment.js',
      // CHARITY.3 — the donation payment lifecycle and its receipt: the status
      // write that decides whether a gift was taken, and the stamps that keep
      // the paid side effects send-once. Born clean, armed on arrival.
      'src/lib/donation-payments.js',
      'src/lib/donation-receipt.js',
      // BLOCKEDIT.1 — the shift editor (PUT beside the existing DELETE) and its
      // */5 notice arm. Every write judges its error (and the block UPDATE its
      // rows) from day one. `[[]id]`: files entries are minimatch globs, and a
      // bare `[id]` is a character class.
      'src/app/api/schedule/blocks/[[]id]/route.js',
      'src/lib/block-edit-notify.js',
      // AVAIL.1 — coach availability: the save, the studio read and the
      // notice stamps. Born clean, armed on arrival.
      'src/lib/availability-server.js',
      'src/lib/availability-notify.js',
      'src/app/api/schedule/availability/**',
      // ICSFEED.1 — the calendar link's writes (issue, replace, revoke, the
      // last_fetched_at stamp). The stamp is best-effort by contract, which is
      // exactly the shape that reads as handled and is not. Born clean, armed
      // on arrival.
      'src/lib/staff-calendar-feed-server.js',
      // QUALS.1 — qualification records, the catalogue, template requirements
      // and the digest. Born clean, armed on arrival.
      'src/lib/qualifications-server.js',
      'src/lib/qualification-digest.js',
      'src/app/api/qualifications/**',
      'src/app/api/schedule/template-qualifications/**',
      // SNAPSHOT.1 — the publish snapshot write (best-effort by contract, one
      // retry, logError) and the comparison route. Best-effort writes are
      // exactly the shape that reads as handled and is not. Born clean, armed
      // on arrival. `*` stands for the [id] segment (a bracket is a glob
      // character class).
      'src/lib/roster-snapshot.js',
      'src/app/api/schedule/rosters/*/compare/**',
      // REPLACE.1a — the replace move, the held-notice arm (its silent stamp)
      // and the replace route. Born clean, armed on arrival: every write
      // destructures error and judges its rows. `*` stands for the [id]
      // segment, which a glob would read as a character class.
      'src/lib/shift-replace-server.js',
      'src/lib/shift-replace-notify.js',
      'src/app/api/schedule/assignments/*/replace/**',
      // REPLACE.1b — the offer sender / sweep and the four offer routes. Born
      // clean: every write destructures error; guarded UPDATEs judge rows.
      'src/lib/shift-offer-server.js',
      'src/app/api/schedule/offers/**',
      'src/app/api/schedule/blocks/*/offer/**',
      // REGISTRYREAD.1a — the registry's dual-write sync. Its deactivate was a
      // bare UPDATE answering "deactivated"; now every write judges its error.
      'src/lib/connection-registry.js',
      // DETAILBACKFILL.1 — the detail backfill's due-date stamp is its cursor:
      // a stamp that silently fails re-reads the same contacts every tick
      // (the ~288k-calls-a-day loop this PR removed). Armed clean.
      'src/app/api/cron/glofox-detail-backfill/route.js',
      // ATTHISTORY.1 — the history read's cursor stamp is the same shape:
      // a silently failed stamp re-reads the contact every tick. Born clean.
      'src/app/api/cron/glofox-attendance-history/route.js',
      'src/lib/glofox-attendance-history.js',
      // CRONREADERR.1 — the crons whose failed reads used to pass for a quiet
      // run, plus the class-sync lib and the push-reminder cron (clean on main).
      // Measured: 5 findings in the first three on main (ad-insights ×2,
      // class-bookings ×2, contact-imports ×1), 0 after.
      'src/app/api/cron/ad-insights-sync/route.js',
      'src/app/api/cron/process-contact-imports/route.js',
      'src/app/api/cron/process-class-bookings/route.js',
      'src/app/api/cron/sync-class-occurrences/route.js',
      'src/app/api/cron/send-push-reminders/route.js',
      'src/lib/class-occurrences.js',
      // PUSHREADERR.1 — the staff and customer push pipeline: a failed read
      // here used to pass for "nobody to tell"; the write half is guarded so
      // it cannot come back as a silent failed claim/prune. Measured clean
      // (0 findings on main 12f3d019, 0 after).
      'src/lib/push.js',
      'src/lib/notify.js',
      'src/lib/push-dedup.js',
      'src/lib/customer-push.js',
      // PUSHDONE.1a — the staff callers that record "done" around a push: the
      // stamp now follows the send, so a lost stamp write must be said.
      // Measured on main aea71b1f: approvals-sla 3 (the escalate stamp F6,
      // the expire claim, the funnel-row sync), handoff-sla 2 (the escalate
      // stamp, the auto-resolve write), reminder-runner 2 (F3), WhatsApp
      // health 4, the other three 0; 0 after.
      'src/lib/push-outcome.js',
      'src/lib/agent/approvals-sla.js',
      'src/lib/agent/handoff-sla.js',
      'src/lib/hyrox/reminder-runner.js',
      'src/app/api/cron/refresh-whatsapp-health/route.js',
      'src/app/api/cron/contract-reminders/route.js',
      'src/app/api/cron/checklist-sweep/route.js',
      'src/app/api/cron/equipment-inspection-sweep/route.js',
      // PUSHDONE.1b — the member engagement pushes and their claim helper.
      // Measured on main 4c991179: run-challenge-events 3 (the three
      // announced_* stamps), the four nudge crons 0; 0 after. live-class.js
      // was left out with three bare writes (session patch, strap close,
      // achievement stamp); C31 PUSHNITS.1 judged all three and armed it.
      'src/lib/customer-nudge-claim.js',
      'src/app/api/cron/notify-streak-at-risk/route.js',
      'src/app/api/cron/notify-winback/route.js',
      'src/app/api/cron/notify-onboarding-pace/route.js',
      'src/app/api/cron/send-class-booking-reminders/route.js',
      'src/app/api/cron/run-challenge-events/route.js',
      'src/lib/live-class.js',
      // SETTINGSWIPE.1 — the one writer of locations.settings and the seven
      // routes that used to wipe it (three of them with bare or discarded
      // writes that answered success). Measured on main 6c6775ee: 3 findings
      // (card-sets PUT, conversational-automation POST, status-page PUT); 0 after.
      'src/lib/location-settings.js',
      'src/app/api/whatsapp/card-sets/route.js',
      'src/app/api/whatsapp/conversational-automation/route.js',
      'src/app/api/settings/customer-agent/route.js',
      'src/app/api/settings/scoring/route.js',
      'src/app/api/settings/status-page/route.js',
      'src/app/api/hyrox/settings/route.js',
      'src/app/api/hyrox/sessions/*/exemplar/route.js',
      // WATPLSEND.1 — the inbox send route. Its message insert and conversation
      // update ran AFTER Meta had delivered the message, as bare awaits inside a
      // try whose catch answered 400 "failed": a lost write was either silent or
      // told staff a delivered message had failed (inviting a duplicate). Both
      // are now log-and-warn; nothing after the Meta call may fail the request.
      // `[[]id]`: files entries are minimatch globs, a bare `[id]` is a class.
      'src/app/api/whatsapp/conversations/[[]id]/send/route.js',
      // CHECKINRISKS.1 (C106 e) — the react and send-flow thread rows were
      // inserted inside a try/catch that could never see a resolved { error }.
      // Now log-and-warn, never a failure after Meta has sent.
      'src/app/api/whatsapp/conversations/[[]id]/react/route.js',
      // FLOWTOKENDEDUP.1 (C73) — the inbox booking-Flow send. Its thread-row
      // insert ran after Meta had accepted the Flow, inside a try whose catch
      // could never fire for it: a lost row was silent. Now log-and-warn, like
      // the send route above.
      'src/app/api/whatsapp/conversations/[[]id]/send-flow/route.js',
      // MEMBERWRITESWEEP.1e — the campaign editor's session routes, new in this
      // PR (they replace browser-direct writes on campaigns): born clean, every
      // write reads its error and the rows it touched.
      'src/app/api/communications/campaigns/**',
      'src/lib/campaign-session-access.js',
      // MEMBERWRITESWEEP.1f — the TV admin's session routes, new in this PR
      // (they replace client-session writes on tv_displays / tv_content /
      // tv_templates): born clean, every write reads its error.
      'src/app/api/admin/tv-displays/route.js',
      'src/app/api/admin/tv-displays/[[]id]/**',
      'src/app/api/admin/tv-templates/**',
      'src/lib/tv-admin.js',
      // EVENT-MOVE.1 — the entry move: born clean; the move is one SQL
      // function and every after-effect write reads its error.
      'src/lib/registration-move.js',
      // EVENT-MOVE.1 — the orders projection: an existing order keeps its
      // studio, and the retry-recovery writes now read their error (logged,
      // never thrown: they run after a committed payment).
      'src/lib/orders.js',
      // EVENT-MOVE.3 — the settle route: born clean; its one write is a
      // compare-and-set that reads its error and the rows it touched.
      'src/app/api/event-registrations/[[]id]/moves/**',
      // EVENT-WAITLIST.1 — the waitlist: born clean; every write reads its
      // error and, where the row must exist, the rows it touched.
      'src/lib/event-waitlist.js',
      'src/lib/event-waitlist-access.js',
      'src/app/api/events/[[]id]/waitlist/**',
      'src/app/api/host/events/[[]id]/waitlist/**',
      'src/app/api/public/events/[[]slug]/waitlist/**',
      'src/app/api/cron/event-waitlist-offers/**',
      // TZ.3 — the timezone change: born clean; the locations write reads its
      // error and the rows it touched, the broadcast follow reads its error.
      'src/app/api/locations/[[]id]/timezone/**',
      'src/lib/timezone-change.js',
      // BOOKINGSELF.1 — customer cancel / reschedule: born clean; both writes
      // are compare-and-swaps that read their error and the rows they
      // touched, every after-effect write reads its error. The reminder
      // runner's dedup rows and legacy stamp now read theirs too.
      'src/lib/booking-self-service.js',
      'src/app/api/public/booking-manage/**',
      'src/lib/event-reminders.js',
      // UN1TSYNC.4 — the un1t.online contact resolver: born clean; every
      // contact update/insert reads its error and the rows it touched.
      'src/lib/un1t-online-contacts.js',
      // UN1TSYNC.6 — the un1t.online sync engine: born clean; every upsert,
      // membership end and bookkeeping write reads its error (and the end
      // and connection updates read the rows they touched).
      'src/lib/un1t-online-sync.js',
      // UN1TCLASS.2 — the un1t.online events → class_occurrences projection:
      // born clean; the read and every upsert chunk read their error, which
      // is returned (never thrown) for the sync to record in its counts.
      'src/lib/un1t-online-occurrences.js',
      // UN1TBOOK.3 — the un1t.online bookings → class_bookings projection:
      // born clean; both reads and every upsert chunk read their error, which
      // is returned (never thrown) for the sync to record in its counts.
      'src/lib/un1t-online-bookings.js',
      // UN1TDUAL.3 — the linked-contact Hatch marketing-preferences row: born
      // clean; every read, the insert-if-missing upsert and the consent_log
      // insert read their error, which is returned (never thrown).
      'src/lib/un1t-online-studio-preferences.js',
      // UN1TWRITE.6 — the un1t.online write primitives and the mirror after a
      // write: born clean; every mirror write reads its error (the credits
      // refresh and the contact link the rows they touched), logged, never
      // thrown past the write's verdict.
      'src/lib/un1t-online-write.js',
      'src/lib/un1t-online-write-ops.js',
      'src/lib/un1t-online-mirror-write.js',
      'src/lib/un1t-online-write-ledger.js',
      // MIAHATCH.5 — Mia's book_class at a un1t.online studio: born clean;
      // the write-ahead row, its finalise and every mirror read judge their
      // error (a failed write-ahead row sends nothing).
      'src/lib/agent/un1t-booking.js',
      // TRIALSTUDIO — the /trial page's trial-history eligibility check:
      // born clean; every read judges its error (a failed read is a 503,
      // never a refusal).
      'src/lib/trial-eligibility.js',
      // TRIALSTUDIO.6 — the /trial page's Hatch Street leg: born clean; every
      // trial_purchases stamp reads its error (a un1t_user_id that cannot be
      // stamped stops the checkout).
      'src/lib/trial-purchase-un1t-checkout.js',
      // TRIALSTUDIO.7 — the Hatch Street settle/expiry sweep: born clean; the
      // settle CAS and the expiry stamp read their error and their matched
      // rows (side effects only on a match), the reads judge theirs.
      'src/lib/trial-purchase-un1t-settle.js',
      // TRIALSTUDIO — the /trial studio list and the "I need help" route:
      // born clean; every trial_purchases write reads its error.
      'src/lib/trial-studios.js',
      'src/app/api/public/trial-purchases/help/route.js',
      // SCREENMODE.13 — the Hatch floor screens: born clean. The plan
      // endpoint stamps the heartbeat on every box fetch, the override route
      // writes the state a wall obeys, and the screen health pass writes the
      // grades that alert masters: a write that fails silently in any of them
      // leaves a screen showing the wrong thing, or a dark one ungraded.
      'src/app/api/fleet/**',
      'src/app/api/admin/fleet/**',
      'src/lib/screen-plan.js',
      'src/lib/screen-doorbell.js',
      'src/lib/fleet-screen-health.js',
      // USAGE.1 — app usage: born clean. A silent failed write would show
      // staff as unused (ingest) or freeze the report's totals (rollup).
      'src/lib/app-usage/**',
      'src/app/api/usage/**',
      'src/app/api/admin/app-usage/**',
      'src/app/api/cron/app-usage-rollup/**',
      // REVPAY.13 — the Revolut customer mapping: born clean; every
      // revolut_customers write reads its error (a failure only logs, the
      // order still goes out).
      'src/lib/revolut-customers.js',
      // PIPEBUILD.5d — the board builder: born clean. A silent failed write
      // would report a board switched on (or a stage removed) that was not.
      'src/lib/pipeline-boards.js',
      // STAFFPAYLINK.1 — the payment link paid sweep: born clean.
      'src/lib/staff-payment-link-sweep.js',
      'src/app/api/pipelines/**',
      'src/app/api/locations/[[]id]/pipelines/**',
    ],
    ignores: NO_TESTS,
    plugins: { guardrails },
    rules: {
      'guardrails/no-unchecked-supabase-write': 'error',
    },
  },
  {
    // Genuinely DARK surfaces — TV boards + the presentation screen render on
    // black; low text ramps are the correct idiom there, so the light-theme
    // chip-contrast rule does not apply. The public event booking flow
    // (register / checkout / confirmation / embed) was reskinned to the dark
    // UN1T brand (EVENTS-RESKIN.1), so it joins the same exemption. The host
    // self-serve portal (HOST-PORTAL.3) is styled from its own `host-*` theme
    // tokens (HOSTTHEME.1, light and dark), not the CRM's light palette, so
    // this rule's light-surface judgement does not apply there either;
    // tests/host-theme-raw-colours-guard.test.js polices its colours.
    files: [
      'src/app/tv/**', 'src/app/present/**', 'src/components/RaceDisplayBoard.jsx',
      'src/app/event/**', 'src/app/event-pay/**', 'src/app/embed/event/**',
      'src/components/RaceSignupWidget.jsx',
      // EVENT-WAITLIST.1 — rendered only inside RaceSignupWidget's dark card.
      'src/components/EventWaitlistForm.jsx',
      // EVENTCONFIRM.1 — rendered only inside RaceSignupWidget's dark card.
      'src/components/EventOpensSoon.jsx',
      'src/components/RaceConfirmedPage.jsx',
      'src/components/RaceCheckoutPage.jsx',
      'src/app/host/**', 'src/components/host/**', 'src/lib/host-portal.js',
    ],
    plugins: { guardrails },
    rules: {
      'guardrails/no-low-contrast-chip': 'off',
    },
  },
  {
    // HUBDOOR.3 — the ONE block that lints test files, for the ONE rule that
    // is about a test assertion. `toThrow('NEXT_REDIRECT:/…')` is a substring
    // match against a namespace of prefix-shaped paths, so it goes green
    // against redirects it was never meant to accept — the Operations hub
    // fallback suite passed on '/admin/fleet' for weeks that way. Every
    // product rule above is scoped to exclude tests, so nothing else changes
    // shape by test files becoming visible to this config.
    files: ['**/*.test.js', '**/*.test.jsx'],
    plugins: { guardrails },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      'guardrails/no-substring-redirect-assertion': 'error',
    },
  },
  {
    // D2 EXPECTLINT.1 — `expect(…).resolves/.rejects` and `expect.poll` return a
    // promise, and one nothing waits for races the test's end: it passes
    // without checking, or fails a LATER test. #1762 lost a CI run that way.
    // Test files plus the helpers they import (a helper that asserts is test
    // code too). Measured on main 91ab55bf with this rule: 0 findings, across
    // the 755 lines in 202 test files that use .resolves/.rejects (97 of them
    // multi-line chains a grep would miss). mobile/lib's tests are armed in
    // eslint.mobile.config.mjs, since mobile/** is outside this config.
    files: [
      '**/*.test.js',
      '**/*.test.jsx',
      '**/*.test-helpers.js',
      '**/_test-*.js',
      'tests/helpers/**/*.js',
    ],
    plugins: { guardrails },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      'guardrails/no-unawaited-async-expect': 'error',
    },
  },
]


export default config
