# Venue hire fee charged to a host's saved card: design

Date: 2 December 2026. Working ticket name: HIREFEE.1.

## Intent and why

A third-party host runs events in a UN1T studio and owes the studio a flat hire fee per event (150 euro today). The host pays it in cash the day before, which means Richard has to chase for it every time. Richard wants the CRM to collect it without anyone chasing: the host puts a card on their account once, agrees to be charged, and the fee is taken automatically shortly before each event.

## Goals

- A host saves one card in the host portal and gives standing consent to be charged the hire fee for each event they host in the building.
- Two days before each qualifying event, the CRM charges that card the hire fee, on UN1T's own Stripe account (the platform account), so the money lands in UN1T's Stripe balance.
- A failed charge is retried three more times, one hour apart (four attempts in all).
- After the last failure the host is emailed a way to pay, and the studio is alerted. This is the only case that still needs a person.
- The host can see each fee and its state. Staff can see the card state, each fee, and can waive, retry or refund one.
- The feature does nothing for a host whose hire fee is zero (the default), so shipping it changes nothing until staff set a fee.

## Non-goals

- No change to ticket sales, the per-ticket booking fee, payouts or the host's own Stripe account. The fee is never held from ticket money (Richard rejected that approach).
- No card hold ("pre-authorisation" in the card-network sense). A hold lasts about seven days and events are listed weeks ahead.
- No automatic refund. An event cancelled after the fee was taken is refunded by a person.
- The hire fee does not appear on the Orders page or in the `orders` ledger in this version, and the Orders refund route is not extended. (My call: see "Calls made".)
- No VAT invoice. The host gets a plain receipt email. How the income is booked is the accountant's call.
- No blocking: an event can be created and published with no card on file.
- No handling of a dispute on the hire fee charge. Stripe emails the platform account owner.
- Hosts on the Revolut rail are not excluded: the card is saved on UN1T's platform Stripe account whatever rail the host's tickets use.

## Anti-goals

- Never charge twice for one event, whatever is retried, redelivered or re-run.
- Never charge for an event that is not live at the moment of the charge (unpublished, deactivated, deleted) or that has already been waived.
- Never charge a card without a recorded consent, and never charge an amount other than the fee recorded for that event.
- A failed or stuck charge must never stop the event, hide it or cancel it.
- Card numbers never reach the CRM: only Stripe's ids and the brand, last four digits and expiry for display.

## Constraints (from the repo's rules)

- `/api` routes run on the service role: scope every query in code; detail routes answer 404, never 403. New host routes use `withHostAuth` and fence to the host's own rows; new staff routes use `withAuth`.
- A new public table is closed to every client session (`REVOKE ALL … FROM anon, authenticated`, RLS on, no policy) and gets a server-only block in `tests/role-access.test.js`. New functions are `service_role` only.
- Migrations are forward-only, applied with Supabase MCP before the code deploys; run the security advisor after. Next free number is 893 (check again after syncing main). Refresh the schema snapshot, types and `access.json`.
- A new cron is `defineCron({ heartbeat }, run)` with its own `maxDuration`, a `vercel.json` entry and a `cron_heartbeats` row, applied right after the deploy.
- Zone maths only through `@/lib/location-time`; never a zone literal.
- Destructure `error` from every write, or use `checkedWrite`. A zero-row update is not an error.
- A new path that takes money for a new sale calls `notifyNewSale`.
- Host-facing email follows the existing host pattern (pure render and subject builders plus a thin sender, org branding via `resolveHostOrgBrand`).
- Every non-submit `<button>` in a form has `type="button"`.
- The repo is public: no host or customer names in code, docs or the PR.

## How it works today

- Hosts are rows in `event_hosts`. They sign in to the host portal (`/host`, `getCurrentHost`, `withHostAuth`). The portal has no settings or billing page; its nav is Overview, Events, Contacts, Emails, Earnings, Your page.
- A host's ticket sales are direct charges on the host's own Stripe account (`src/lib/payments/stripe-connect.js`); UN1T keeps `platform_fee_cents` per ticket.
- The platform Stripe account is used only for wallet top-ups (hosted Checkout, `src/lib/wallet-topup.js`), which are dormant. Nothing creates a Stripe Customer, a SetupIntent, a saved payment method or an off-session charge. The front end only mounts Embedded Checkout.
- A host event is `race_events` with `host_id` set. `race_date` is a date. It is live when `active = true` and `status = 'published'` (`eventIsPublic`). There is no cancelled state: staff set `active = false`, a host unpublishes back to draft.
- `race_events.location_id` on a host event is the host's hidden anchor location, which has no staff. `venue_location_id` is the studio the event is held at; `held_offsite` marks one that is not in a studio.
- `class_fees` (mig 781, cron `src/app/api/cron/class-fees/route.js`) is the closest precedent: an hourly fee charger with a status machine, attempt counters and a staff waive.

## Approaches

1. **Hold the fee from ticket sales.** Raise the fee taken from each ticket on the host's account until the event has paid 150 euro. No card needed, but it fails for free and small events, tangles with refunds, and changes what the host receives per ticket. Richard rejected it.
2. **Card hold placed when the event is listed, captured before the event.** Matches the phrase "pre-authorise", but a card hold expires in about seven days, so it cannot cover an event listed weeks ahead.
3. **Saved card with standing consent, charged two days before (chosen).** The host saves a card once (a Stripe SetupIntent for off-session use), and a scheduled job charges it per event. Works for every event including free ones, is one clean charge with a receipt, and leaves ticket money alone. Trade-offs: a card fee of roughly 2.50 euro per charge falls on UN1T, a card can decline, and it is the first live use of saved cards on the platform Stripe account.

Richard picked approach 3, with the charge two days before the event and three hourly retries.

## The design

### What Richard decided

- Saved card plus consent, charged automatically; not held from sales.
- Charge two days before the event, only if the event is still live.
- On failure, retry three times with one hour between attempts.

### Which events carry a fee

An event carries a hire fee when all of these hold: it has a `host_id`; it has a `venue_location_id` and is not `held_offsite`; and its fee resolves to more than zero. The fee is the event's own override if set, otherwise the host's default.

**Only the studio is locked, and only after publishing (Richard, 2 Dec 2026).** Today a host can remove or change the studio on their own event, which would switch the fee off. Once an event that carries a fee has been published, the host can no longer change or remove its studio: the field is shown read-only with a line saying to ask the studio, and the host event route refuses the change. Every other field (date, times, name, prices, the printed venue name and address) stays editable. The lock holds if the host later unpublishes the event (my call: otherwise unpublish, clear the studio and republish would avoid the fee), so in practice it is "locked once a fee row exists for the event". Staff can still change the studio. An event that has never been published stays freely editable.

- `event_hosts.venue_hire_fee_cents` (integer, not null, default 0): the host's per-event fee. Staff set it on the host's settings screen, beside the booking fee. Zero means the feature is off for that host.
- `race_events.venue_hire_fee_cents` (integer, nullable): a staff-only override for one event. Null means "use the host's fee"; 0 means "no fee for this event".

Hosts cannot edit either.

### Saving the card

- A new host portal page, **Billing**, added to the nav. It shows the hire fee per event, the consent wording, the saved card (brand, last four, expiry) or an "Add a card" form, and the list of fees (see below).
- Adding a card: the server creates a Stripe Customer for the host on the platform account if there is none, then a SetupIntent for off-session use; the browser collects the card with Stripe's Payment Element and confirms it (this is where the bank's approval step happens). The SetupIntent, and every PaymentIntent in this feature, is pinned to `card` only: bank debits and wallets that settle later have no immediate answer and no brand or last four to show. The server then verifies the SetupIntent with Stripe and stores the payment method id and the display details. Stripe.js is loaded with the platform publishable key and no connected account.
- Consent: a required tick box with wording along the lines of "I authorise [organisation] to charge this card the venue hire fee, currently [fee], two days before each event I host at its studios." The time, the wording version and the signed-in host user are stored. Changing the card asks for consent again. A later change to the fee amount does not: the wording covers "the venue hire fee" at its current value, and the receipt states the amount.
- A host can replace the card. Removing it without a replacement is a staff action.
- Saving a card does not charge anything by itself. If the host has outstanding fees, the page shows them with Pay now straight after the save.
- A staff member viewing the portal as the host (`session.impersonatedBy`) can read the Billing page but cannot give consent, save a card or pay: those three routes refuse, so consent always belongs to a real host user.
- New `event_hosts` columns: `stripe_customer_id`, `hire_payment_method_id`, `hire_card_brand`, `hire_card_last4`, `hire_card_exp_month`, `hire_card_exp_year`, `hire_consent_at`, `hire_consent_version`, `hire_consent_by` (the host user). None of these are added to `HOST_PORTAL_COLS` beyond what the Billing page needs to display.

### The fee ledger

A new table `host_hire_fees`, one row per event (`race_event_id` unique), service role only. It records `host_id`, `venue_location_id`, `organization_id`, `amount_cents`, `currency`, `status`, `charge_due_at`, `attempts`, `next_attempt_at`, `charge_started_at`, `charged_at`, the Stripe PaymentIntent id, `failure_code`, `failure_message`, waive columns (who, when, why), refund columns (amount, when, who, Stripe refund id) and `paid_via` (`auto` or `host_paid`).

Statuses: `pending` → `charging` → `charged`, or → `retry_scheduled` → … → `outstanding`; plus `waived`, `refunded` and `skipped` (the event date passed while the event was never live).

The amount and the payment method id are frozen on the row when the first attempt starts, so a fee edited or a card replaced mid-retry cannot change what an attempt in flight is charging. A later attempt (after a recorded decline) uses the card on file at that time.

### The charge run

A new hourly cron, `host-hire-fees`.

1. **Ensure rows.** For each qualifying event with no row, insert one with `charge_due_at` = 09:00 in the venue studio's zone, two calendar days before `race_date`. An event that first qualifies inside that window (created or published late) is due at once. A row whose event date or fee changed while still `pending` is re-timed and re-priced.
2. **Claim due rows.** Rows that are `pending` or `retry_scheduled` and due are claimed with a compare-and-set to `charging`.
3. **Re-check at the moment of charge.** If the event is no longer live, the row goes back to `pending` and is not charged; it is charged later only if the event goes live again before its date. If the event date has passed, it becomes `skipped`, unless a decline is already recorded for it and the event is still live (a retry that crossed the date): that fee is owed, so it becomes `outstanding` and the host is told. If the fee now resolves to zero, the row is removed or marked `skipped`.
4. **No card or no consent.** No attempt is made. The row goes straight to `outstanding`, the host gets the "please pay" email, and the studio is alerted.
5. **Charge.** One off-session PaymentIntent on the platform account for the host's customer and saved payment method, created and confirmed in one call, with a Stripe idempotency key built from the fee id and the attempt number. The description names the event and its date.
6. **Record the answer.** Success: `charged`, receipt email to the host, sale alert to the venue studio. Decline: `attempts` + 1 and, while fewer than four attempts have been made, `retry_scheduled` with `next_attempt_at` one hour on; after the fourth, `outstanding`. Two kinds of decline are not retried and go straight to `outstanding`: one that needs the cardholder's approval (`authentication_required`), and a hard decline that cannot succeed on a retry (a lost, stolen, expired or picked-up card, or a card the issuer says not to try again). Retrying those does nothing and counts against the account with the card networks.
7. **Stuck rows and "never twice".** The idempotency key is a first defence only: Stripe keeps a key for about a day, replays a stored error as readily as a success, and refuses a replay whose parameters changed. So every PaymentIntent carries the fee id in its metadata, and before any attempt on a row (a retry, a stuck `charging` row picked up after a timeout, Retry now, or Pay now) the server first asks Stripe for the PaymentIntents of that customer for that fee. One that succeeded settles the row as `charged` with no new attempt; one still processing leaves the row alone until the next run.

No new webhook is added. Every result is read from Stripe by the server in the same request or by the next run.

### When a charge finally fails

- The host's recipients (as `assembleHostRecipients`) get an email saying the hire fee for the named event could not be taken, with a link to the Billing page.
- The Billing page shows the outstanding fee with **Pay now**: the host pays on the page with the saved card or a new one, with the bank approval step available because they are present. The server verifies the payment with Stripe before marking the fee `charged` (`paid_via = host_paid`). The hourly run also re-checks any `outstanding` row that has a payment in flight, so a closed browser tab cannot lose a payment.
- The studio's organisation gets an ops alert (`sendOpsAlert`, with the venue studio as the location), stating the event, the amount and the decline reason.
- The event carries on. Nothing is hidden or cancelled.

### What people see

Host portal, Billing page:

```
Billing
Venue hire: €150.00 per event, charged two days before.

Card on file    Visa ···· 4242   exp 08/28        [Replace card]

Venue hire fees
  Sat 12 Dec  Winter Throwdown     €150.00   Due Thu 10 Dec
  Sat 28 Nov  Autumn Open          €150.00   Paid 26 Nov
  Sat 14 Nov  Team Relay           €150.00   Could not be taken   [Pay now]
```

Host portal, Overview: an attention item when a fee is outstanding, and one when the host has an upcoming fee-bearing event and no card.

Staff, host settings screen: the hire fee field beside the booking fee; a card status line (on file with last four, or none, and the consent date); the same fee list with **Waive** (with a reason), **Retry now** and **Refund** on each row. The event edit screen gets the per-event override for staff.

### Staff actions

- **Waive**: owners and managers. Allowed while the fee is not `charged`. Records who, when and why.
- **Retry now**: owners and managers. Runs one more attempt on an `outstanding` fee.
- **Refund**: owners and masters, matching who may refund an order. Full or partial, with a reason, refunded on the platform PaymentIntent with an idempotency key. The row records the amount; a full refund sets `refunded`.

### Notifications

- Success rings `notifyNewSale` for owners and managers at the venue studio (source `venue_hire`, item "Venue hire: [event]").
- The receipt, "could not be taken" and "add a card" emails follow the existing host email pattern and carry the organisation's branding.

## Calls made (mine, for Richard to check)

1. **"Retry three times"** is read as one first attempt plus three retries: four attempts over three hours.
2. **A decline that needs the bank's approval is not retried**; the host gets the pay link at once.
3. **The charge is due at 09:00 studio time**, two calendar days before the event date, so the retries finish by midday.
4. **An event listed or published inside the two days is charged at the next hourly run.**
5. **"Still active" means published and active at the moment of the charge.** An event unpublished at that moment is not charged; if it goes live again before its date, it is charged then.
6. **A fee applies only to events held in one of the organisation's studios** (a venue set, not off-site).
7. **No card on file does not block publishing.** The host and staff are warned, and the fee goes to outstanding with a pay link.
8. **The hire fee stays out of the Orders page in this version.** Orders rows need a customer contact and the refund route only knows Revolut and connected-account refunds. Staff see and refund hire fees on the host's settings screen.
9. **A successful charge rings the sale alert** at the venue studio.
10. **The consent survives a change of fee amount** but not a change of card.
11. **Waive and Retry are for owners and managers; Refund for owners and masters.**

12. **A hard decline (lost, stolen or expired card) is not retried**, for the same reason as call 2. This shortens the three retries for those cases only.
13. **Saving a card never charges an outstanding fee by itself**; the host presses Pay now.
14. **Staff viewing as the host cannot consent, save a card or pay.**

## Left to the builder

- Exact column types, indexes, the claim function or compare-and-set shape, and the stuck-row timeout.
- Route paths and file layout, following the class-fees and host portal patterns.
- Whether Pay now reuses the failed PaymentIntent or creates a new one, provided one event can never be paid twice.
- The cron minute, `maxDuration`, heartbeat interval and grace.
- Email copy and the consent wording (plain, in the organisation's voice), with a version string.
- Tests: the status machine, the "never twice" and "never when not live" anti-goals, the zone maths for the due time, host fencing on every host route, and the server-only role-access block.

## Before it is switched on

- The platform Stripe account has not taken a live charge. The first real charge should be watched.
- The host must agree to the arrangement before staff set a fee on their account.
- Staff set the host's fee (15000 cents) on the host settings screen; nothing is seeded by the migration.
