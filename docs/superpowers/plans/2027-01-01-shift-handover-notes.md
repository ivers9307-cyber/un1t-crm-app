# Shift handover notes: implementation plan

**Goal:** coaches leave a note at the end of a shift; the next people on see it until it is sorted.
**Spec:** `docs/superpowers/specs/2027-01-01-shift-handover-notes-design.md`
**Architecture:** one service-role table, one server module behind three routes, shared words and limits, a card on phone Home and a section on web Today.

**Constraints:** 500 characters; shown 7 days; kept 90; prompt from 30 minutes before to 120 after. No new permission key, no push, no new cron (the purge rides the staff notifications arm). Migration 948 is applied before the code deploys.

**Review focus:** a stranger's id answers 404; a draft or cancelled shift gives no right to write; two people pressing Sorted together; a failed read is never "no notes"; a late answer for one studio never shows under another.

- [x] **1. Table.** `supabase/migrations/948_shift_handovers.sql`; test `tests/migration-948-shift-handovers.test.js` (limits, client roles closed).
- [x] **2. Shared.** `shared/shift-handover.js`: limits, `normaliseHandover(value)`, `handoverWhen(iso, zone, nowMs)`.
- [x] **3. Server.** `src/lib/shift-handovers.js`: `listHandovers`, `addHandover`, `editHandover`, `deleteHandover`, `sortHandover`. Routes `GET/POST /api/schedule/handovers`, `PATCH/DELETE /api/schedule/handovers/[id]`, `POST /api/schedule/handovers/[id]/sorted`. Purge in `staff-notifications/purge.js`; the privacy page says so.
- [x] **4. Phone.** `mobile/lib/handover.js` (`handoverPrompt`, `handoverStudio`), `HandoverCard` on Home, `handover/index` and `handover/write`, a row on Schedule.
- [x] **5. Website.** `src/components/dashboard/HandoverNotes.jsx` on `/dashboard/today`.
- [ ] **6. Ship.** CI mirror, `npm run build`, changelog entry, pull request.
