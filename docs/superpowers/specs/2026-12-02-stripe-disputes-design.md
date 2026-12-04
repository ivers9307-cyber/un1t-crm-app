# Stripe chargebacks are recorded, alerted and taken off host earnings: design

Date: 2 December 2026. Working ticket name: STRIPEDISPUTE.1.

## Intent and why

When a customer disputes a card payment taken through Stripe, nobody at the studio hears about it and the host portal keeps showing the money as earned. The Stripe webhook ignored disputes on purpose; the handling was deferred when the events platform shipped. Revolut disputes have been recorded and alerted since REVPAY.4. Richard asked for the same on the Stripe rail.

Stripe is used only for direct charges on a connected account: a third-party event host's (tickets and donations), or a studio's own account for the class funnel. That account is the merchant. Stripe emails it about the dispute, takes the disputed amount off its balance when a formal dispute opens, and it answers in its own Stripe dashboard. The platform's booking fee is not clawed back. So the gap is on the CRM's side only.

## Goals

- A dispute on a payment the CRM took is recorded, once, whatever order Stripe's events arrive in.
- Staff are told when a dispute opens and when it is lost.
- The host's earnings figure matches what their Stripe balance shows: the disputed amount comes off while Stripe holds it or after a loss, and goes back if the dispute is won.

## Non-goals

- Answering a dispute from the CRM, or uploading evidence. The connected account does that in Stripe.
- Cancelling the entry or booking, or refunding anything. Removing the entrant stays a staff decision.
- Emailing the host. Stripe already does.
- Returning the platform booking fee on a lost dispute.
- A staff screen that lists disputes. The alert and the order note are the surface for now.

## Anti-goals

- A dispute lost in silence because a database or Stripe call failed once.
- A host seeing another host's dispute in their figures.
- The same money taken off twice (a payment that is both refunded and disputed).

## Approaches

1. **Record and alert only.** One table, one alert. Smaller, but the host earnings figure stays overstated, which was half the reason for the work.
2. **Record, alert, and deduct while open or lost, restore if won.** The earnings rollup also reads the disputes. Chosen by Richard on 2 December 2026 ("deduct and restore").

## Design

- **Table** `stripe_disputes` (migration 895), shaped like `revolut_disputes`: one row per Stripe dispute id, with the charge, payment intent, Checkout Session and connected account ids, the studio, the sale it belongs to (`source_type`, `source_id`), status, reason, amount, currency, the evidence deadline, and the dispute object without its evidence or payment method details (no payer name, email, address, IP or card). Row level security on, no client privilege.
- **Module** `src/lib/stripe-disputes.js`. `recordStripeDispute(db, event, stripe)` re-reads the dispute from Stripe on the connected account (so the row holds the current status even when events arrive out of order; the payload is the fallback), finds the Checkout Session by payment intent, resolves the sale (`race_payments`, `donations`, `class_booking_requests`, Stripe rail only), upserts by dispute id, notes it in `orders.metadata.stripe_dispute`, and alerts.
- **Not ours.** A dispute with no Checkout Session is a charge the account took outside the CRM: nothing is recorded. A session that matches no sale row is recorded with no source and the platform masters are told.
- **Alerts** go to the studio organisation's ops recipients (`sendOpsAlert`), or the masters when no studio matches (the fallback shared with Revolut, now `src/lib/dispute-master-alert.js`). One when the dispute is first seen and still open, worded as an inquiry when Stripe has not withdrawn money; one when it becomes lost. Each is decided from the stored status, so a redelivered event alerts nobody twice. The copy says the connected account answers in its own Stripe dashboard and that the booking fee is not returned automatically.
- **Webhook.** `charge.dispute.created`, `.updated`, `.closed`, `.funds_withdrawn` and `.funds_reinstated` all go to the recorder. If it throws, the route logs at error level and answers 500 so that Stripe retries; every write can be repeated. This is the one deliberate exception to "the Stripe webhook always answers 200": no later event repairs a missed dispute.
- **Earnings.** `DEDUCTING_DISPUTE_STATUSES` (`needs_response`, `under_review`, `appeal_needs_response`, `appeal_under_review`, `lost`) are the statuses in which Stripe holds or has kept the money. `aggregateHostRevenue` takes those disputes off `net_collected_cents` and reports `disputed_cents` in the totals and per event, capped per payment at the amount left after refunds. `won`, `prevented` and every inquiry status (`warning_*`) deduct nothing. `getHostRevenue` reads the deducting disputes for event entries and the aggregation matches them to the host's own payments by id, so no other host's dispute can reach the figure.
- **Screens.** The host earnings page and the staff host page show a "Disputed" figure only when it is above zero, and the summary line then reads "collected after refunds and disputes".

## Calls made while building (mine, not Richard's)

- Appeal statuses count as money withheld. Stripe's pages do not say so status by status; an appeal follows a decision against the merchant, so the money is still out.
- A status the list does not know never deducts.
- The 500 answer for an unrecorded dispute, described above.
- "Net to you" on the host page is unchanged; only the collected figure and the new Disputed figure move.
- Donations and class-funnel payments are recorded and alerted but do not feed an earnings figure: the rollup only sums event entries.

## One step outside the code

The dispute events must be ticked on the Connect webhook endpoint in the Stripe dashboard (the list is in `docs/architecture/INTEGRATIONS.md`). Until then Stripe sends none of them.

## Not verified

Nothing here was tried against a real dispute. The Stripe calls are checked at the request level against the real Stripe library with a fake network.
