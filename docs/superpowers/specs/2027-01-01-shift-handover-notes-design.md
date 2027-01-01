# Shift handover notes (HANDOVER.1)

Approved by Richard, 1 Jan 2027.

**Why.** A coach finishing a shift has no way to tell the next people on what they need to know ("rower 4 is down"). A manager can brief a shift; coaches cannot pass anything to each other.

**What it does.** Whoever is finishing leaves a short note, and the next people on at that studio see it until someone marks it sorted.

- **Prompt:** on the phone's Home, from 30 minutes before the person's last shift of the day at that studio ends until 2 hours after. "Leave a note" or "Nothing". It goes once they have left a note that day.
- **Writing:** anyone on that day's published rota at the studio, and its managers. Text only, 500 characters. Also reached from Schedule at any time that day. People edit and delete their own, while it is open.
- **Reading:** staff at that studio only, on phone Home and the website's Today page.
- **Clearing:** any of them marks it sorted, after a yes; who and when is recorded. An unsorted note drops off after 7 days. Every note is deleted after 90.
- **Customer details:** the box asks people to leave out health and payment details.
- **Alerts:** none for now.

**Not in this.** Photos, replies, push notifications, writing from the website, a history of sorted notes.

## Approaches

1. **A table of its own (chosen).** Several people can write, and each note carries over until it is sorted.
2. **Reuse `shift_blocks.briefing`.** One per shift, managers only, and it goes when the shift is deleted.
3. **Staff messages or tasks.** Messages are for owners and managers; a task is too heavy for "towels at 5".

## Calls made while building

- A note belongs to a studio and a time, never to a shift: removing a shift must not remove what somebody wrote.
- On Home, the studio is the one the person is standing in; otherwise the one they are on shift at, then the one they have just finished at, then the next one today.
- The prompt and the right to write both stop at midnight, so a shift ending after 22:00 has a shorter window than 2 hours.
- Nobody writes, edits, deletes or sorts while viewing as somebody else.

## HANDOVER.2: a page of its own (1 January 2027)

Richard asked for Handover to have its own page on the website, with Today keeping a short version.

- `/handover`, in the menu under Notifications, for everybody who works at the active studio. No new permission key.
- It leaves, changes, deletes and sorts notes by the same rules as the phone, and looks back 30 days: who sorted a note and when, or "Not marked as sorted" when it dropped off after 7 days.
- Today shows the newest three at the top of the page, with "View all".
- The phone's own Handover screen is unchanged.
