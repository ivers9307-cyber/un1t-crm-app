# A refund cancels the booking, and hosts refund their own events: design

Date: 1 December 2026. Working ticket name: REFUNDCANCEL.1.

## Intent and why

When someone is refunded for an event entry or a paid class, the booking stays live today. The entry keeps its place in the wave, the person stays on the attendee list, and staff have to remember to cancel it separately. Richard wants the refund to do both: money back, booking cancelled.

Hosts run their own events and are paid on their own Stripe account, but only UN1T owners and masters can refund, from the Orders page. Richard wants the host to be the one who issues refunds for their events, from the host portal.

A refund is always a person's decision. A customer who cancels or moves their own booking is never refunded automatically.

## Goals

- A **full** refund issued in the CRM or the host portal cancels the booking the order paid for, when that booking is still upcoming.
- On a **partial** refund, the person refunding chooses: cancel the booking, or keep it. They must pick; nothing is pre-selected.
- A host can refund the orders for their own events from the host portal, with the same amount, reason and partial-refund choice.
- UN1T owners and masters keep the Orders page refund for every order, host events included, as a backstop.
- The person refunding is told plainly what happened to the booking.

## Non-goals

- No automatic refund anywhere. A customer's own cancel or move (the public entry page, Mia) never offers or makes a refund. This is how it works today (a cheaper move says "not refunded"; a paid cancel through Mia goes to staff as an approval) and it stays so.
- No message to the customer about the cancel. Staff or the host tell them, as now.
- No change to who may refund on the Orders page (owners and masters).
- A refund made outside the CRM (the host's own Stripe dashboard, arriving by the `charge.refunded` webhook) cancels nothing. Nobody made the choice, so the booking is left.
- Trials, offers, payment links, class fees, donations, car deposits and raffle orders are unchanged: a refund moves money only.
- un1t.online orders are unchanged: the CRM files the record-only refund card and never refunds or cancels there.
- A host cannot refund a donation, or an order on another host's event or on a UN1T event.

## Anti-goals

- A refund must never fail, be held up or be reversed because the cancel failed. Money first; the cancel is a best-effort follow-on, reported honestly.
- A cancel or a move must never cause a refund. The link runs one way.
- A booking must never be cancelled by a refund of a move's price difference (`race_payments.kind = 'move_gap'`).
- A refund confirmed later by the reconcile cron must not forget the choice made when it was requested.

## Constraints (from the repo's rules)

- `/api` routes run on the service role: scope every query in code; detail routes answer 404, never 403. Staff routes use `withAuth`; host routes use `withHostAuth` and fence to the host's own rows (another host's order is 404).
- Migrations are forward-only, applied through Supabase MCP before the code deploys; a new function is `service_role` only; run the security advisor after DDL. Next free number is 884 (check again after syncing main).
- Destructure `error` from every write. A zero-row update is not an error.
- "Never trade a rare wrong value for a certain lost customer message": log loudly, fail closed only when proceeding is harmful and irreversible.
- Glofox answers 200 with a failure body; un1t.online writes live only in the two write modules.
- Customer-facing copy is operator-editable (none is added here).
- Every non-submit `<button>` in a form has `type="button"`.

## How it works today

- `POST /api/orders/[id]/refund`: claims the refund in `order_refunds` (`claim_order_refund`, mig 853), calls the provider (Revolut, or Stripe Connect on the host's account), records the answer (`finish_order_refund`), then calls `applyRefundToSource` (`src/lib/order-refund-cascade.js`).
- `applyRefundToSource` is the single place a recorded refund touches its source row. For `race_registration` it updates `race_payments` only. The registration keeps its status.
- The reconcile cron (`src/lib/revolut-refund-confirm.js`) calls the same `applyRefundToSource` for a refund the route never heard back about.
- `cancelRaceRegistration` (`src/lib/race-cancel.js`) is the one cancel primitive for an entry. It is idempotent, and refuses a placed solo's own row (`not_active`) and a team that solos were placed into (`has_placed_solos`).
- An order's `source_id` for `race_registration` is a `race_payments.id`. One registration can have several payments (the entry, a move's price difference, placed solos' own payments).
- The refund form is an inline row in `src/components/OrdersTable.jsx`. The host's attendee list is `src/components/host/HostAttendeeTable.jsx`, with a Move action per paid entry.
- A paid class booking is an order with `source_type = 'class_booking'` whose `source_id` is a `class_booking_requests.id`.

## Approaches

1. **Extend the one cascade (chosen).** Save the cancel choice on the refund row when it is claimed. `applyRefundToSource` reads it and cancels the booking after the money is recorded. Both callers (the route and the reconcile cron) get the behaviour from the same place, and a host refund route reuses the same core. Trade-off: one migration, and the refund route's core has to be pulled into a shared function so two routes can call it.
2. **A separate "cancel booking" step after the refund.** The screen calls refund, then calls cancel. Simple, but it is today's problem with a button on it: a closed tab or a refund the cron confirms later leaves the booking live.
3. **Cancel on every refund, full or partial.** Richard ruled it out: a partial refund is often goodwill, and the person keeps their place.

Richard picked approach 1's behaviour in conversation (full always cancels; partial is a choice; hosts refund their own events; owners and masters as backstop). How it is built is Claude's call.

## Design

### Phases

Three PRs, each shippable on its own, in this order:

1. **Events: cancel on refund, staff side.** The migration, the cascade, the Orders page choice.
2. **Hosts refund their own events.** The host route and the host attendee list action.
3. **Paid class bookings.** Held until the open question below is answered.

### Migration (phase 1)

On `order_refunds`:

- `cancel_booking boolean` (nullable). The choice saved at claim time. `true` for a full refund of a booking order; the chosen value for a partial; `null` when the order is not for a booking.
- `booking_outcome text` (nullable), one of `cancelled`, `already_cancelled`, `kept`, `not_upcoming`, `not_applicable`, `team_blocked`, `failed`, with `booking_error text` for the reason when `failed`.
- `actor_type text NOT NULL DEFAULT 'staff'` (`staff` or `host`) and `actor_label text`, so a host's refund is told apart from a staff one (`actor_id` holds the host id for a host, as the move audit does).

`claim_order_refund` gains `p_cancel_booking`, `p_actor_type` and `p_actor_label`. The old four-argument signature is dropped in the same migration and the route moves to the new one in the same deploy window (apply the migration, then deploy; the new signature gives the new arguments defaults so the old code's call still resolves between the two). A **resumed** refund keeps the choice that was first saved; a different choice on the retry is ignored and the answer says which applied.

### The cascade (phase 1)

`applyRefundToSource` takes the refund row's `cancel_booking`. After the `race_payments` update, for a `race_registration` order:

- Skip when the payment's kind is `move_gap`, when `cancel_booking` is not `true`, or when the event's day has passed in the studio's zone (use the existing event-day helpers, never a zone literal).
- Otherwise call `cancelRaceRegistration` for the payment's registration.
- Write `booking_outcome` (and `booking_error`) on the refund row and return it to the caller.
- Every failure is logged with `logError` and returned as `failed`; nothing throws.

A full refund always sends `cancel_booking = true` for a booking order; the server decides this, not the client. A partial refund of a booking order with no choice in the body is refused with 400 before anything is claimed.

### Three cases the first draft left open (settled after review)

**A Stripe refund whose answer was lost.** Every host event is paid by Stripe Connect, and the reconcile cron only confirms Revolut refunds. So in phase 1 the `charge.refunded` webhook also looks for a held refund (`requested` or `unknown`) on the same order. A refund the CRM creates carries its refund row's id as Stripe metadata; the webhook finishes the held row (`finish_order_refund`, idempotent) and runs the cascade with the saved choice only when the charge's refunds in Stripe include one carrying that id. Amounts are not compared (changed after code review: a dashboard refund of the same size must never stand in for a held row). With no held claim the webhook behaves as today and cancels nothing. Because the webhook now closes a held row within seconds, a retry of the same amount must not claim a new refund: the core answers "already confirmed" for a completed refund of the same amount with no provider refund id in the last 24 hours.

**An entry with two payments (the entry and a move's price difference).** A refund is always of ONE order. The cancel choice belongs to the entry's own payment; a refund of a `move_gap` order never cancels and offers no choice. On the host attendee list the Refund dialog lists each refundable payment for the entry (for example "Entry €40.00" and "Date change €10.00") and the host refunds them one at a time. Staff see them as separate rows on the Orders page already. The host route's fence allows both kinds.

**A cancel that is certain to be refused.** A placed solo's own row, and a team that solos were placed into, cannot be cancelled from the CRM. The list routes work this out per row (one grouped read, not one per row). For these orders the form shows "The booking will not be cancelled: this entry is part of a team. Ask the studio to sort the team." in place of the choice, the refund still goes ahead, and the outcome is saved as `team_blocked` (added to the outcome list above), not `failed`. A refunded placed solo stays in their team until staff change it.

### Orders page (phase 1)

In the inline refund row, for an order whose source is an upcoming event entry:

```
Refund € [ 20.00 ]  [ Reason        ]
( ) Cancel the booking   ( ) Keep the booking      ← partial amount only
[ Confirm ]  Cancel
```

At the full amount the row reads "This also cancels the booking." After the refund the row shows one of: "Refunded and booking cancelled", "Refunded. Booking kept", or "Refunded, but the booking could not be cancelled: cancel it by hand", with the reason for a team that solos were placed into. The order detail page's source card says the same from the saved outcome.

The orders list needs to know, per row, whether the order is for an upcoming booking. That comes from the list route, not a second request per row.

### Host refund (phase 2)

- `POST /api/host/orders/[id]/refund` under `withHostAuth`. The order must be `source_type = 'race_registration'`, paid by `stripe_connect`, on an event whose `host_id` is the session's host; anything else is 404.
- It calls the same core as the staff route (claim, provider, finish, cascade, `ORDER_REFUNDED` event), pulled out of the staff route into a shared module so the two cannot drift. The actor is recorded as `host`, with the "admin as host" label under view-as, like host moves.
- Fees follow today's rule unchanged: a full refund returns UN1T's booking fee; a partial keeps it and comes out of the host's portion.
- In `HostAttendeeTable`, each paid entry gets a **Refund** action beside Move, opening a small dialog with the amount (defaulting to what is left), the reason, and the cancel/keep choice on a partial. Styled with the host portal's own tokens, light and dark.
- A past event's order can still be refunded by the host; nothing is cancelled (`not_upcoming`).
- The attendee list needs each entry's order id and refundable balance. An entry with no refundable order (free, promo, already refunded) shows no Refund action.

### Paid class bookings (phase 3)

A full refund of a `class_booking` order, or a partial with "cancel" chosen, cancels the booking on the class's platform through the same code the staff cancel uses, when the class has not started. The outcome is reported the same way. The order page's "cancel the booking in the booking system" note is replaced by the saved outcome.

**Open question for Richard before this phase is planned:** cancelling a class on the platform normally hands the credit back to the member, and a late cancel can trigger the studio's fee rules. For a refunded class, should the returned credit be left with the member, and should the CRM's late-fee rules skip a cancel that came from a refund? (Claude's proposal: skip the late fee; flag the returned credit on the order page for staff to remove by hand, since the CRM never removes credits on Glofox.)

## Calls Claude made (not yet confirmed by Richard)

- "Upcoming" means the event's day has not passed in the studio's zone; on the day itself the booking is still cancelled.
- A refund from the Stripe dashboard cancels nothing.
- A resumed refund keeps its first saved choice.
- Hosts can refund entries only, not donations.
- A host may refund a past event's order; staff may too.
- No customer message about the cancel.
- Three PRs in the order above.
- A Stripe refund whose answer was lost is finished by the `charge.refunded` webhook and then honours the saved choice.
- Refunds stay one order at a time; a move's price difference is refunded separately and never cancels.
- A team entry or a placed solo is refunded without cancelling, and the screen says so before the refund is sent.

## Left to the builder

- The shape of the shared refund core and its file name.
- How the orders list and host attendee list carry "upcoming booking" and the refundable balance.
- Exact outcome copy, within the meanings above.
- Test layout. At minimum: the cascade for each outcome, the 400 for a partial with no choice, the host fence (another host's order is 404, a Revolut order is 404), the cron path honouring the saved choice, and guard tests that the public move and Mia's cancel paths never call the refund core.
- Rules-file and changelog entries: a one-liner in `CLAUDE.md` and the full rule in `docs/rules/conventions.md`.
