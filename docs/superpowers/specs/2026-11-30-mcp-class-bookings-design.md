# Class bookings from an agent (MCPWRITES.3) — design

Status: approved by Richard, 30 Nov 2026 ("Approved, build it"). Branched off `origin/main`
at `b8e6a12ed`. Third of three pieces, after
[staff writes](2026-11-29-mcp-staff-writes-design.md) and
[email gaps](2026-11-30-mcp-email-gaps-design.md).

## Why

Staff book, move and cancel members' classes from the CRM's Book panel every
day. Richard wants the same from Claude: "put Jo in the 6:30 tomorrow", "move
her to Thursday", "cancel his Saturday class". The class tools today only read.

## Decisions Richard made (30 Nov 2026)

| Question | Decision |
|---|---|
| May Claude spend a member's credits | Yes, like staff do: the platform takes the credit and refuses when there are none |
| Late cancels | "Follow the platform standard": no rule of Claude's own. The cancel goes to the platform as a staff cancel does, and the platform's rules decide |
| Everything else | The same principle (confirmed): booking, waitlists and moves behave exactly as the CRM's staff buttons do |

So this piece adds **no booking policy**. It is a second door onto the staff
Book panel's own code.

## Goals

- Three tools: book a member into a class, cancel a booking, move a booking.
- Each produces exactly what the CRM's staff button produces at that studio,
  for the same people or fewer, with the platform's own answer passed on.
- Stillorgan goes to Glofox, Hatch Street to un1t.online, by the studio's
  platform; the tool never chooses a platform for a studio.

## Non-goals

- Credits, trials, comp credits, payments, payment links, fees: no tool adds,
  grants, charges, waives or refunds anything. A booking the platform refuses
  for lack of credits is reported as refused.
- Waitlist management beyond what a booking attempt does on the platform.
- The queued booking path (`class_booking_requests`, the public funnels), the
  approvals queue, Mia's booking tools: untouched.
- Appointments (`bookings`), events and races.
- The in-app assistant: none of the three is bridged.
- Booking several classes in one call.

## Anti-goals

- A second copy of how a platform's answer is judged. Glofox answers 200 with
  a failure body; un1t.online can answer "unknown". Both are judged only by
  the shared booking layer (`bookingOpsFor`) and its helpers.
- A write that is blind-retried, or reported as failed when it may have
  landed. An "unknown" outcome is said as unknown, with what to check.
- Two bookings for one member racing each other at Glofox (it miscounts
  credits under concurrency: BOOKQUEUE.1, 20 Nov 2026).
- A tool reaching a member the caller could not find in the CRM, or a studio
  the caller does not work at.
- Any path from these tools to `grantTrial`, `grantCompCredits`,
  `grantPromoCredits`, `chargeClassFee`, a purchase or a refund.

## Approaches

1. **Call the staff routes' own code (chosen).** The Glofox routes' bodies
   move into lib functions the routes and the tools both call (the
   MCPWRITES.1 rule). The un1t.online routes are already a lib gate
   (`gateUn1tStaffBooking`), a lib write and a lib answer mapper
   (`staffWriteAnswer`); their two small lookups move beside them.
2. **Queue through `class_booking_requests`.** Serialised for free, but
   asynchronous: Claude could not say whether the booking happened, and that
   path carries credit and trial logic the staff button does not have.
   Rejected: it is not "like staff do".
3. **Reuse Mia's booking tools.** They verify a customer over WhatsApp, read
   credits first and can file approval cards. Different rules for a different
   caller. Rejected.

Richard handed over the how; this is Claude's pick.

## The tools

All in `src/lib/agent-tools/`, `defineTool`, optional `studio_id`,
`writes: true`. The studio the tool acts at is the BOOKING studio (where the
class runs). Descriptions say: confirm the member, the class and its time with
the user first; never retry on your own; one booking at a time.

Classes are named by `occurrence_id`, the id `get_classes` returns, never by a
platform id: the tool reads the occurrence at this studio (not cancelled) and
takes the platform's event id from it. A class at another studio and a random
uuid are one `not_found`.

### `book_class` `{ contact_id, occurrence_id }`

- The class must not have started.
- **Glofox studio:** the contact must have a Glofox member link; the booking
  goes through `bookingOpsFor('glofox').book`. "Already booked" is success.
  Glofox decides capacity, credits and waitlist.
- **un1t.online studio:** `gateUn1tStaffBooking` at this studio (writes
  switched on, contact in the organisation with a un1t.online account here),
  then `bookingOpsFor('un1t_online').book` with origin `staff` and the caller
  as actor.
- Returns: booked or already booked, the class name and time in the studio's
  zone, and the platform's booking id. A refusal carries the platform's own
  words (`conflict`).

### `cancel_class_booking` `{ contact_id, occurrence_id }`

- The tool finds the member's live booking for that class at this studio and
  passes its platform booking id on; no booking is `not_found`.
- **Glofox:** `bookingOpsFor('glofox').cancel`. A late-cancel rule comes back
  from Glofox as a refusal in the body and is reported in Glofox's words.
- **un1t.online:** the staff cancel through the booking layer. un1t.online
  applies its own window; the primitive already refuses an attended or
  no-show booking and one moved inside the late window.
- After a successful un1t.online cancel the result says whether it was inside
  the studio's cancellation window and, if so, that a late fee may follow
  under the studio's fee rules (a read through `src/lib/class-fees-quote.js`;
  if that cannot be read, it says so). It never charges, waives or changes a
  fee. There is no second-confirmation step: staff have none.

### `move_class_booking` `{ contact_id, from_occurrence_id, to_occurrence_id }`

- **un1t.online only** (`bookingOpsFor(...).canMove`). The target must be on
  this studio's timetable, scheduled and ahead, as the staff route checks;
  `moveBooking` applies the late-move rule (inside the window, only to a
  class on the same day).
- **Glofox studio:** refused with "a move here is a cancel and then a
  booking; do each step when the user asks for it". The tool never chains
  them itself: a cancel that succeeds followed by a booking that is refused
  would lose the member's place.

## Who can use them

The CRM's staff booking routes ask only that the person works at the studio.
The tools ask for that (the door already requires Connect an Agent there) and
**Contacts at the studio**, because the tool takes a `contact_id` and the
contact must be readable through `ctx` (`contactReadableAt`). That is the
two-doors rule, not a new policy. No other permission.

On Glofox the staff route judges at the contact's HOME studio. The tool keeps
that: at a Glofox studio the contact must be homed there. (A sibling-studio
contact with a Glofox link is a known limit below.)

## Constraints the builder must hold

- **One booking at a time per member.** Before any platform write, the tool
  takes a short per-member claim (the existing `checkRateLimit` store, key
  `mcp-class:<contact id>`, 1 in 15 seconds). A second write for the same
  member inside it is refused as `conflict` ("another booking for this member
  is in progress; try again in a moment"). This is the one mechanism the CRM
  button does not need (a person presses one button at a time) and an agent
  does; it sets no booking policy.
- Outcomes map as the routes map them: done → result; refused → `conflict`
  with the platform's (scrubbed) words; un1t.online budget or rate → `conflict`
  "busy, try again shortly"; **unknown → `conflict` that says the outcome is
  not known and to check the roster before trying again**, never
  `tool_failed` (which invites a retry) and never success.
- A failed read (contact, class, booking, settings) is a failed call, never
  "not found" and never a write.
- `/api/mcp` has `maxDuration` 60 and the un1t.online routes 120 (a write
  plus its check read can wait out one budget window). The MCP route's limit
  is raised to match, or the builder shows the wait cannot exceed 60.
- `tests/un1t-online-write-guard.test.js`, `tests/mia-no-charge-no-refund-guard.test.js`,
  `tests/class-booking-publish-guard.test.js` and
  `tests/glofox-write-retry-guard.test.js` keep passing; where one pins a
  list of callers, the new lib function is added with its reason.
- `tests/agent-tools-guard.test.js` rule 3 keeps `un1t_write_*`, `class_fees*`
  and `trial_purchases` forbidden in tool files; the booking lookups on
  `un1t_bookings` / `un1t_events` / `class_bookings` live in lib beside the
  staff gate.
- Route moves are moves: the staff routes' tests pass unedited.
- `crmMayActOnClassBooking` is unaffected: these tools send no reminder,
  reward or push.
- No message is sent to the member by the tool. (The Book panel offers staff a
  chat confirmation to send by hand; an agent has no send tool.)
- No migration. No new permission key.

## Tests

- Per tool, per platform: done, already booked, refused with the platform's
  words, unknown said as unknown, a class at another studio, a random uuid, a
  started class, a contact the caller cannot read, writes switched off, no
  platform account, the per-member claim, no Contacts permission.
- `move_class_booking` at a Glofox studio makes no platform call.
- A source test on the new lib file: it names none of the grant, charge or
  refund functions.
- The staff routes' own tests unchanged and green; CI mirror, full suite once.

## Known limits

- A Stillorgan class for a contact homed at Hatch Street (linked to Glofox as
  a sibling) cannot be booked from Claude, as it cannot from the CRM route.
- Claude cannot tell the member: a confirmation message is the person's to
  send.
- A late un1t.online cancel is reported after it happens, not warned before.
- "Unknown" outcomes need a person to look at the roster.

## Corrections after the reviewer read the design (30 Nov 2026)

Where these differ from the text above, these win.

1. **Finding a Glofox booking.** The Glofox Book panel can only undo the
   booking it just made; the CRM's copy of Glofox bookings (`class_bookings`)
   is filled by webhooks and a daily sync, so it can be behind. The tool finds
   the member's booking for a class with a LIVE Glofox read
   (`findLandedBooking`, `src/lib/glofox.js`). When that read cannot tell (a
   waitlist entry, or a failed read) the answer is "cannot tell", never
   `not_found`. The tools do not read `class_bookings`. A Glofox booking id in
   a result is nullable ("already booked" carries none).
2. **Glofox has no "unknown" verdict.** The shared layer reports a network
   failure or a 5xx as refused. In the new shared lib function (not in
   `bookingOpsFor`, so the routes' answers do not change) a refused Glofox
   result with HTTP status 0 or 5xx is the unknown `conflict`: the booking or
   cancel may have landed.
3. **The per-member claim is a floor, not a lock.** `checkRateLimit` is a
   fixed window, fails open and has no release. It is taken by `book_class`
   only (so cancel then book, and book then cancel, still work), immediately
   before the platform write, `{ max: 1, windowMs: 15_000 }`. It stops an
   agent firing several bookings for one member at once in the common case; a
   real lock would need a table and is not built.
4. **The late-cancel note.** `lateCancelQuote` answers "would a fee or a lost
   credit apply" (it folds in fees being off, exemptions and forgiveness), not
   "was it inside the window", and needs the booking's `credit_charged` read
   BEFORE the cancel. The tool reads that first, cancels, then quotes with the
   time of the cancel. It says "a late fee or lost credit may follow" only
   when the quote says one applies, "could not be checked" when the quote
   throws, and nothing otherwise.
5. **Gate.** Contacts at the booking studio (the gate), the contact readable
   through `ctx`, and the platform's own staff gate. Narrower than staff,
   never wider.
6. **Guards.** The four named guards need nothing from a new caller. The one
   that would have failed, `tests/class-bookings-readers-guard.test.js`, is
   avoided by correction 1.
7. **A un1t.online occurrence** carries its event id as `'un1t:' + id` in
   `glofox_event_id` with `source_platform = 'un1t_online'`; the prefix is
   stripped. `un1t_bookings` is written in the same call as a CRM write, so a
   cancel straight after a booking finds it; a booking made in the member's
   app can be up to 15 minutes behind.
8. **`/api/mcp` `maxDuration` goes from 60 to 120**, as the un1t.online
   routes have, because a write can wait out a budget window.
9. **Testing.** The code has no test studio with a booking platform: only
   Stillorgan is on Glofox and Hatch Street on un1t.online. A studio with
   neither is refused with "no booking platform at this studio". Live tests
   are on Richard's own contact at each real studio.

## Calls Claude made (change if wrong)

1. Classes are named by the id `get_classes` gives, and a cancel is by member
   and class, not by a booking id.
2. The per-member 15-second claim.
3. The tools need Contacts at the studio.
4. A Glofox "move" is refused rather than chained.
5. The late-cancel note after a un1t.online cancel.
6. Not bridged to the in-app assistant.

## Left to the builder

Names, output shapes, where the shared lib functions live, how the booking
for a member and class is found on each platform, the exact refusal wording
where the CRM has none.

## Rollout

No migration. **Test bookings only at Test Studio or on Richard's own
contact.** First use: book Richard into one class at each studio, read the
roster, cancel it; at Hatch Street also move it. Check `un1t_write_events`
shows origin `staff` and Richard as actor.
