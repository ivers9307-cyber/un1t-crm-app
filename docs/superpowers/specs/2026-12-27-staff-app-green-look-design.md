# The staff app in the green look (APPLOOK)

Date: 27 Dec 2026. Status: built and released, 28 Dec 2026 (pull requests #136 to #144). Designs: the private canvas "Repset Studio app redesign" (10 screens, plus the new More and App settings). Build plan: [`2026-12-27-staff-app-green-look.md`](../plans/2026-12-27-staff-app-green-look.md).

## Why

The staff CRM on the web moved to the green look on 25 Dec 2026. The staff side of the phone app still has the old navy and grey, so the two no longer look like one product. It also has faults of its own, counted on `main` on 27 Dec 2026 (staff screens and shared components, about 37,750 lines, 92 screens):

| What | Count | Why it matters |
|---|---|---|
| Uses of text at 12px or smaller | 926 | The web look stops at 13px |
| Typed hex colours | 879 | Changing the shared colours does not reach them |
| Raw palette classes (`text-red-700` and so on) | 1,005 | The same |
| `uppercase` labels | 225 | The web look uses sentence case |
| `#94A3B8` for small text | widespread | About 2.6:1 on white; 4.5:1 is needed |

## Goals

- The staff app and the staff CRM read as one product: same colours, typeface, buttons, tags and words.
- All ordinary text is at least 13px and at least 4.5:1 against its background.
- Every staff screen is covered, not only the ten that were drawn.
- After every release the app is consistent and complete. Nobody meets a half-finished screen.

## Not in this change

- The member side (`mobile/app/(member)`, `mobile/components/member`). It is dark, it is for customers, and it uses none of the `un1t-*` colours. It must look exactly the same afterwards.
- Permissions, what is sent to customers, bookings, payments, approvals' effects, any API route, any database change.
- Anything that needs a store release: app icon, opening screen, home-screen widgets. If wanted, they go with the Expo 58 store release.
- Dark mode for staff.
- New features or new information on any screen.

## What was decided

1. **No on/off switch.** The web had one (`staff_look`), because its screens were restyled over days. Here a switch would mean keeping two copies of Home, More and Messages and making 879 typed colours changeable at run time. Instead, release 1 changes the colours, typeface and shared parts everywhere at once, and later releases improve layouts screen by screen. Undoing a release is one republish of the last good update.
2. **Everything goes out as phone updates.** Figtree is already in the app, so `runtimeVersion` stays 2.5.0.
3. **Before Expo 58, not beside it.** Both touch every staff header. The Expo pull request stays a draft until 2.6.0 is in both stores, and it asks for other `mobile/` work to be merged first. If this work is not finished by 15 Jan 2027, stop after the release in hand and do Expo 58 next: a security exception it removes ends on 31 Jan 2027.
4. **Pictures before each release.** The owner sees before and after pictures and says yes before each merge, because a merge reaches every phone.

## The look

Values are the web's (`src/app/globals.css`). `mobile/tailwind.config.js` and `mobile/lib/colors.js` hold them, and a test compares them with the web's.

| Token | Now | New |
|---|---|---|
| `un1t-bg` | #FFFFFF | #FFFFFF |
| `un1t-surface` | #F7F8FA | #F3F6F4 |
| `un1t-border` | #E2E5E9 | #DDE4E1 |
| `un1t-muted`, `un1t-subtle` | #94A3B8, #64748B | #55625E |
| `un1t-text` | #111827 | #17221F |
| `un1t-accent` | #1E293B | #0F7A5F |
| `un1t-accent-hover` (pressed) | none | #0B6650 |
| `un1t-menu`, `un1t-menu-text` | none | #0F3D35, #BCD6CD |
| `un1t-selected`, `un1t-control` | none | #E9F5EF, #EEF2F0 |
| `un1t-danger`, `un1t-disabled-text` | none | #AD2417, #6B7773 |

Tones, background then text: mint #D3ECE3 / #0C4437, apricot #FDE3C8 / #6B3606, plum #E6DCF5 / #43256F, rose #FBDCD7 / #8A1C11, neutral #EEF2F0 / #3D4A46.

What a tone means: mint is good or live, apricot is waiting, rose is urgent or failed, plum is a category, neutral is finished or off. A tag always carries words, never colour alone.

- **Type:** Figtree 400, 500, 600 and 700. Page title 28, section title 18 (`text-section`), row title 16 (`text-row`), detail 15, smallest 13. Bottom-bar labels are 12. With seven tabs they are 11 or 11.5 on most phones, and 10 on the narrowest (`tabLabelSize`), so the longest label still fits.
- **Shape:** buttons radius 10 and at least 44 high; cards 16; sheets 22 at the top; tags 7.
- **Lists:** flat rows with a thin line between them. A box only where it groups something.
- **Titles:** one large title, left-aligned, in the page. The small centred one goes.
- **Touch:** every target is at least 44 by 44, `hitSlop` included.

## Screens

The canvas is the reference for the ten drawn screens. This section says what the pictures leave out.

**Shared header.** The staff/member switcher shows at the top right for people with both sides; it must stay on every tab, including the two with a dark green top. The "Viewing as" and "contract to sign" banners sit above the header. When one shows, the status bar text stays dark; otherwise it is light over a dark green top.

**Bottom bar.** The race tab can appear by itself on race day, giving seven tabs.

**Home.** Ten states, all kept: profile loading, profile failed, no features enabled, detecting with nothing known, detecting with the last studio shown, at the studio, at the studio with no controls allowed, away, away with no shifts, away with a shifts error. The location card stays. While detecting, it must not say "You're at". Controls lose their descriptions but keep them as the spoken hint for screen readers.

**More.** Three groups in this order, with Approvals and Briefs above them. A group with nothing in it does not show.

| Group | Items, in order |
|---|---|
| Top | Approvals, Briefs |
| Sales and members | Messages, Contacts, Pipeline, Bookings, Email, Radar |
| Team and money | Schedule, Staff, Tasks, Accounting, My plan (its own label), Contracts, Policies |
| Operations | Studio, Events, Hyrox, Reports, Cars, Location features, View as user |
| App settings | Face ID, Customise bar, Widgets, Forget this studio device, Sign out, version |

- Who sees what does not change: the conditions in `more.jsx` are kept word for word.
- An item this table does not name goes at the end of Operations, so a new one can never disappear.
- Counts stay on Approvals, Accounting, Reports and Policies.
- "Return to PIN" is used all day on a shared studio phone, so it stays on More.
- The tile now called "WhatsApp" becomes "Messages", as in the bottom bar and on the web.
- One studio only: the name shows with no arrow and does not open anything.

**Messages.** Tags move to their own line under the message. Every state line and tag that exists now is kept. The list must stay as quick to scroll as it is.

**Conversation.** Staff replies are dark green, Mia's are pale green with her name, customers' are grey. Failed, sending, delivered and read marks, reactions, thumbs, media and the closed-window notice all stay.

**Approvals.** Approve is green; Decline and Clear are grey, Decline with rose words. What each button does, and every confirmation, is unchanged.

**Pipeline.** Four stages or fewer fill the width; more scroll sideways. Stage colours come from the tones by position in the funnel.

**Undrawn screens** (about 80) use the shared parts and the rules above. No new layout ideas are introduced on them. Where a screen would need one, it is drawn on the canvas first.

**Left as they are on purpose:** pictures of what a TV shows, the Hyrox board, the class timer face, signature and contract text, and any colour a studio or template chose itself.

## Risks

| Risk | What we do |
|---|---|
| A bad update reaches every phone at once | The simulator run and pictures before each merge; the last good update's id is written in the pull request before merging, ready to republish |
| Figtree with a weight can look wrong or fall back on Android | Release 1 starts by proving the text part alone, on both systems |
| This Mac has no Android emulator | One Android test build on its own update channel, installed on a real phone, before release 1. Asked for first, because it uses the build allowance |
| A restyle changes what a button does | Logic is not edited in the same change; the tests that read screens' source must pass, and changed ones are listed in the pull request |
| Larger text cuts words off on small phones | Each release is checked at 360 wide and with the phone's text size at its third-largest step |
| Old styling creeps back | A counter in CI that can only go down (`check:mobile-look`) |

## Done means

- The counter reads zero for typed colours, raw palette classes, small text and caps labels, apart from the listed exceptions.
- Every staff screen has been seen in the simulator in the new look.
- The member side matches its "before" pictures.
- The owner has used each release on a real phone.
