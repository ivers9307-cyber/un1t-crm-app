# IPLOG.1 — a contact's IP addresses, recorded and shown on their profile

**Why (14 Dec 2026):** Richard asked for a record of the IP address a person used whenever they submit a form, make a payment or otherwise act on the site, kept on their contact profile. Today the site reads the address on almost every public request, but only for the abuse limits. It is saved for consent changes (`consent_log`), contract signatures and, for a short time, on trial and offer checkouts. No screen shows one.

## Design (approved by Richard, 14 Dec 2026)
- **One table, `contact_ip_log`** (mig 915): the contact, the studio, what they did (`action`, a fixed list), a short label (`detail`: a product or form name the operator wrote, never anything the customer typed), the IP address, the browser, an optional link to the row it belongs to (`source_type`, `source_id`) and the time. Closed to every client session: written and read only by service-role code.
- **One writer, `recordContactIp`** (`src/lib/contact-ip-log.js`). It takes the address from `getClientIp()` like every other public reader, writes nothing when the address or the contact is unknown, and never fails the request it rides on.
- **What is recorded.** A public request in which the person is known:
  - a form: the lead form, a consultation booking, a class booking, an event entry, a host's mailing list sign-up, a promo claim, a trial help request;
  - their own preference change or unsubscribe;
  - a payment: the trial and an offer bought through un1t.online are recorded when checkout starts (the person is known then), and the card says "Paid" once the purchase row it points at is paid, "Started checkout" until then; an offer bought through Revolut and a donation are recorded when they are paid, because that is when the buyer is first linked to a contact. For the Revolut offer the address is the one the purchase row already holds for the Meta Purchase, read before that step takes it off the row. A paid class booking and a paid event entry are covered by their form's row.
- **Shown on the profile** as an "IP addresses" card on the contact page: the latest address, then date, what they did and the address, newest first, 50 rows.
- **Who sees it:** a master, or an owner or manager (`ADMIN_ROLES`) at the studio the row belongs to (every row names one). Nobody else is sent the rows at all. No agent tool returns them, and the phone app does not show them.
- **Kept for 12 months.** A daily cron, `purge-contact-ip-log`, deletes rows older than 365 days.
- **Starts from launch.** Nothing is copied in from the past.

## Changes after the review (14 Dec 2026)
An independent review of the finished branch found six things worth changing. Each is in the rule (`docs/rules/conventions.md`, IPLOG.1) and pinned by a test.
- **Only the person's own browser is recorded.** A mail provider's one-click unsubscribe is sent from the provider's servers, so it writes no row (the studio unsubscribe's `header` path; a host unsubscribe without `redirect=1`).
- **A label says what the person did, not how it turned out.** A form route records as soon as it knows who sent the form, before it decides, so a refused attempt is on the log too: "Submitted a class booking form", "Submitted an event entry form", "Submitted a promo claim form".
- **A donation is recorded whoever confirms the payment.** The donor's own read of the donation's status records it, even when a webhook linked the contact first. One row per donation (a unique index on `source_type, source_id`), and only for a read within 30 minutes of the payment, because the status link carries no secret and a later reader must never be recorded as the donor.
- **More public forms are covered:** the membership cancel or pause form, a class fee appeal, an event waitlist, a customer's own booking cancel or move, an event entry change, a host mailing-list unsubscribe and the heart-rate email opt-out.
- **The subject-access export carries the log** as an `ip_log` section, behind the card's own gate: an owner or manager gets the rows (and a count of any held at studios they cannot read), anyone else gets a section that says it was withheld.
- **The consent history follows the same rule** (Richard, 14 Dec 2026: "hide consent-history IPs from non-managers"). The address recorded with each consent change used to be sent to any staff member who could open the contact, in the history feed and its CSV download. It is now sent only to a master, or to an owner or manager at the contact's studio. Everyone else still reads the history; the CSV keeps its address column and says `withheld (owner or manager only)` where an address is held, so the file never reads as "none recorded".

## Approaches
- **Chosen: a separate log with its own card.** It keeps the history, has one retention rule, and can be shown to owners and managers only.
- **A "last IP" column on the contact:** it loses the history, and `contacts` is read by many screens and by the phone, so the address would travel far further than intended.
- **Rows on the timeline (`activities`):** every member of staff who can open a contact would see the addresses, and timeline rows have no retention rule.

## What changes for the rule on checkout addresses
HATCHTRACK.1 says the buyer's IP address and user agent in `trial_purchases.attribution` (and `offer_purchases.attribution`) are read only by the Meta Purchase and leave the row in the write that settles it. They still leave the row in that write, and the trial's settle code is not touched. The one change: when a Revolut offer purchase turns paid, the address is read from the row before the Purchase step strips it and handed to `recordContactIp` once the buyer is linked, so the IP log is a second reader of `offer_purchases.attribution`. The rules file says so.

## Out of scope
- **Plain browsing.** A page view has a session and no person, so it is not recorded against anyone.
- **Enquiries with no contact** (the CCF Autos enquiry form and deposit page): there is no profile to put it on.
- **Staff actions.** An address on a staff member's request is the staff member's, not the contact's.
- **Copying past consent-change addresses into the log**, a CSV export, and a search for "who else used this address". Each can follow if wanted.

## Left to the builder
The exact list of actions and their labels, the card's layout inside the existing contact page, and the cron's time of day.
