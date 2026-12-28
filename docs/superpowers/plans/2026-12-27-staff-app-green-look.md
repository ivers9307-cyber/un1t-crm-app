# Staff App Green Look Implementation Plan (APPLOOK)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move every staff screen of the phone app to the green look the staff CRM already has, with no change to what the app does.

**Architecture:** Release 1 changes the colours, typeface, shared parts, headers and bottom bar, so every screen turns green together. Releases 2 to 8 convert screens in groups, and release 9 closes the gaps. Each release is one pull request and one phone update.

**Tech Stack:** Expo 57, React Native 0.86, NativeWind 4.2, Expo Router 57, Figtree (already installed), vitest.

**Spec:** [`2026-12-27-staff-app-green-look-design.md`](../specs/2026-12-27-staff-app-green-look-design.md)

**Status (28 Dec 2026): built and released, pull requests #136 to #144.** The step boxes below were not ticked as the work went. Not done as written: the Android test build (Task 2, step 3) was not made, so Android waits for a look on a real phone; the later pull requests were stacked; and the bottom bar's label falls to 10 on the narrowest phones with seven tabs.

## Global Constraints

- `runtimeVersion` stays `2.5.0`. No native module, plugin or `app.config.js` change.
- Nothing under `mobile/app/(member)` or `mobile/components/member` changes. `text-xs`, `text-sm` and `font-sans` are not redefined in the Tailwind config, because member screens use them.
- No change to API routes, database, permission checks, message text sent to customers, or the arguments of any API call.
- Smallest text 13px (bottom bar 12, or 11 with seven tabs). Contrast at least 4.5:1. Targets at least 44 by 44.
- Pictures, tests and fixtures use made-up people and `example.test`. The repository is public.
- Each release: branch from fresh `origin/main`, one pull request, one changelog entry, the owner's yes on the pictures, then merge. No stacked branches, so nothing needs rebasing.
- One release at a time: a merge publishes, and publishing takes 30 to 40 minutes.
- Finish before Expo 58 starts. On 15 Jan 2027, stop after the release in hand if work remains.

## Review Focus

1. Bold and semibold names on Android show Figtree in the right weight, not a system font (Task 2).
2. A person with both a staff and a member side can still switch from Home and More (Tasks 4, 6).
3. A new or unknown item in More still shows (Task 7).
4. Home while "detecting" does not claim the person is at the studio (Task 6).
5. With the phone's large text setting, Approve, Decline and Clear are all readable and pressable (Task 9).

## The releases

| # | Release | Tasks | Size now |
|---|---|---|---|
| 1 | The new look everywhere: colours, Figtree, shared parts, headers, bottom bar | 1 to 5 | shared files and 109 text imports |
| 2 | Home, More, App settings, sign in, lock and banners | 6, 7, 8 | about 2,600 lines |
| 3 | Messages, conversations and Approvals | 9 | about 2,600 lines |
| 4 | Email | 10 | about 5,000 lines |
| 5 | Schedule, leave, dashboard, plan, briefs, tasks | 11 | about 7,100 lines |
| 6 | Pipeline, contacts, bookings, radar, staff, contracts, policies | 12 | about 5,400 lines |
| 7 | Money and events | 13 | about 7,500 lines |
| 8 | Studio controls, reports, maintenance and the rest | 14 | about 5,700 lines |
| 9 | Clean-up and the rule that keeps it that way | 15 | what the counter still lists |

## How every release is checked

Tasks call this **the release check**.

- [ ] The CI mirror from `CLAUDE.md`, plus `npm run check:mobile-look`.
- [ ] `npx expo export` for iOS and Android from `mobile/`, so a broken bundle is found before CI.
- [ ] Simulator (iPhone 17) against the local test copy with made-up people: every changed screen, with its empty, loading and error states, as a coach, a manager and an owner.
- [ ] The same screens 360 wide, and with the text size at its third-largest step.
- [ ] VoiceOver labels: read the accessibility tree of each changed screen; no unnamed button.
- [ ] Five member screens (Home, Sessions, Progress, Social, Account) match their "before" pictures.
- [ ] Before and after pictures sent to the owner. Wait for the yes.
- [ ] The current update group id written in the pull request as the way back.
- [ ] After the merge: the publish finished on both systems at 100%.

Way back: `eas update:republish` of the noted group first, then a revert pull request.

---

### Task 1: Colours and the counter

**Files:**
- Modify: `mobile/tailwind.config.js`, `mobile/lib/colors.js`, `mobile/lib/colors.test.js`, `package.json`, `.github/workflows/web-ci.yml`
- Create: `scripts/check-mobile-look.mjs`, `scripts/lib/mobile-look.mjs`, `tests/mobile-look.test.js`, `.mobile-look.json`

**Interfaces:**
- Produces: the `un1t-*` tokens in the spec's table; `tone-<name>` and `tone-<name>-ink` for mint, apricot, plum, rose, neutral; `colors.tone.<name>.{bg,ink}` and `colors.<token>` in camel case (`accentHover`, `menuText`, `disabledText`).
- Produces: `countMobileLook(source: string): { colours, palette, tinyText, caps }` and `npm run check:mobile-look`.

- [ ] **Step 1: "Before" pictures** of every staff screen that opens in the simulator, and the five member screens. Keep them outside the repository.
- [ ] **Step 2: Failing tests.** In `colors.test.js`, every token and tone equals the green value of the matching variable in `src/app/globals.css`, and `contrast(ink, bg) >= 4.5` for each tone, for `muted` on `bg` and on `surface`, and for white on `accent`. In `tests/mobile-look.test.js`: `countMobileLook('<Text className="text-[10px] uppercase text-red-700" style={{color:"#94A3B8"}} />')` equals `{ colours: 1, palette: 1, tinyText: 1, caps: 1 }`; `text-xs` counts as tiny; `text-[13px]` does not; a hex in a comment does not.
- [ ] **Step 3: Run them.** Expected: they fail on the old values and the missing module.
- [ ] **Step 4: Set the tokens and write the counter.** Reuse the parser approach and the "can only go down" rules of `scripts/lib/look-ratchet.mjs`. It covers `mobile/app/(staff)` and `mobile/components` except `member/`. Its exception list starts with `TvTemplateCanvas.jsx`, `HyroxBoardRN.jsx`, the timer face and the contract body, each with a reason.
- [ ] **Step 5: Run the tests, write today's totals to `.mobile-look.json`, add the script to CI beside `check:look`, commit.**

### Task 2: Staff text in Figtree

**Files:**
- Create: `mobile/components/ui/Text.jsx`, `mobile/components/ui/TextInput.jsx`
- Modify: `mobile/lib/ui-styles.js`, `mobile/lib/ui-styles.test.js`, `mobile/app/_layout.jsx` (load `Figtree_700Bold`), `mobile/tailwind.config.js` (`body-bold`), and the 109 staff files that import `Text` from `react-native`

**Interfaces:**
- Produces: `staffTextClasses(className?: string): string`. It removes the weight class and adds the matching family: none or `font-normal` → `font-body`, `font-medium` → `font-body-medium`, `font-semibold` → `font-body-semibold`, `font-bold` and heavier → `font-body-bold`. `font-mono` is left alone.
- Produces: `Text` and `TextInput` from `components/ui`, with the same props and refs as React Native's.

- [ ] **Step 1: Failing tests** for each row above, for the last weight winning when two are given (`'font-medium font-bold'` → `font-body-bold`), and for other classes keeping their order.
- [ ] **Step 2: Write the function and the two parts; tests pass.** An explicit `style.fontFamily` still wins.
- [ ] **Step 3: Prove it on both systems before going further.** A temporary screen shows all four weights beside the system font, on the simulator and on an Android phone (the `preview` build in `mobile/eas.json`, an installable file on its own update channel, so nothing reaches staff). Ask the owner before starting that build. If Android draws a wrong weight, fix the part, not the screens.
- [ ] **Step 4: Swap the imports** with a script. Shared files the member side also uses (`RepsetLoader`, `IdentitySwitcher`) keep React Native's `Text`.
- [ ] **Step 5: Guard.** A test fails when a staff file imports `Text` or `TextInput` from `react-native`, except the listed shared files. Commit.

### Task 3: Shared parts

**Files:**
- Modify: `mobile/lib/ui-styles.js` and its test, `mobile/components/ui/*.jsx`
- Create in `mobile/components/ui/`: `Tag.jsx`, `ListRow.jsx`, `PageTitle.jsx`, `SectionTitle.jsx`, `Avatar.jsx`, `Notice.jsx`

**Interfaces:**
- Produces: `<Tag tone="mint|apricot|plum|rose|neutral">`, `<ListRow title detail right tags onPress first>`, `<PageTitle detail>`, `<SectionTitle>`, `<Avatar name size>`, `<Notice tone title onAction actionLabel>`.
- Produces: `Button` variants `primary`, `secondary`, `ghost`, `danger`; a disabled button uses `un1t-control` with `un1t-disabled-text`, not half opacity.

- [ ] **Step 1: Failing tests** on the class builders: every size of `Button` is at least 44 high (`sm` included), the selected tab has `bg-un1t-selected`, no builder returns `uppercase`, `text-xs` or a raw palette class, and `tagClasses` with an unknown tone gives neutral.
- [ ] **Step 2: Build the parts; tests pass; commit.**

### Task 4: Headers

**Files:**
- Create: `mobile/components/StaffStackHeader.jsx`, `mobile/components/StaffTabHeader.jsx`
- Modify: `mobile/components/BackHeaderLeft.jsx`, `mobile/app/(staff)/_layout.jsx`, the folder `_layout.jsx` files, `mobile/app/(staff)/(tabs)/_layout.jsx`

**Interfaces:**
- Produces: `staffStackOptions` and `staffChatOptions` (compact, for conversations), spread into each staff layout, and `<StaffTabHeader title />`, which draws the large title and `IdentitySwitcher side="staff"`.

**Changed while building (27 Dec 2026).** The plan had every page draw its own `PageTitle`. One header component does it instead: it draws the back link, the actions and the large left title from the `title` each screen already sets, so no screen can show two titles or none, and titles set while a screen runs still work.

- [ ] **Step 1: Failing test** that every staff folder layout uses `staffStackOptions` and none sets its own header colour.
- [ ] **Step 2: Build and apply. Every screen shows exactly one title, with the words it had before**, including titles set while the screen runs.
- [ ] **Step 3: Check the keyboard** on the screens that use `useHeaderHeight` (WhatsApp, Instagram and email conversations, time off, availability): the message box is not covered. Commit.

### Task 5: Bottom bar, then release 1

**Files:** Modify `mobile/app/(staff)/(tabs)/_layout.jsx`. Create `mobile/lib/tab-bar-style.js` and its test.

- [ ] **Step 1: Failing test:** `tabLabelSize(6)` is 12, `tabLabelSize(7)` is 11.
- [ ] **Step 2: Restyle** with the pale green shape behind the active icon and green counts. Which tabs show, their order and the race-day logic are not touched.
- [ ] **Step 3: Replace the most visible typed colours app-wide with a script:** the old token values (`#94A3B8`, `#64748B`, `#111827`, `#1E293B`, `#E2E5E9`, `#F7F8FA`) become `colors.*`. Read the whole diff; colours inside the exception files stay.
- [ ] **Step 4: Run the release check. Release 1.**

### Task 6: Home

**Files:** Modify `mobile/app/(staff)/(tabs)/index.jsx`, `mobile/components/ChoiceCard.jsx`, `mobile/components/LocationPill.jsx`, `mobile/components/EnableLocationCard.jsx`. Create `mobile/components/StaffTopBlock.jsx`.

**Interfaces:**
- Produces: `<StaffTopBlock title detail right>`: the dark green top, safe-area aware, with `IdentitySwitcher`. It sets light status bar text only while its screen is in front and no banner is above it.

- [ ] **Step 1: Failing test** on a pure `homeTopDetail({ physStatus, studioName })`: `at_studio` → "You’re at Hatch Street"; `loading` with a remembered studio → "Checking where you are"; otherwise "Your next 7 days".
- [ ] **Step 2: Restyle all ten states** in the spec. Loading, permission and tile logic is not touched.
- [ ] **Step 3: See each state in the simulator. Commit.**

### Task 7: More and App settings

**Files:** Modify `mobile/app/(staff)/(tabs)/more.jsx`. Create `mobile/lib/more-groups.js`, `mobile/lib/more-groups.test.js`, `mobile/app/(staff)/settings/app.jsx`.

**Interfaces:**
- Produces: `groupMoreItems(tiles: {key}[]): { top: [], groups: { title, items }[], settings: [] }`.

- [ ] **Step 1: Failing tests:** the spec's order for a full list; an unknown key lands last in Operations; an empty group is left out; `customise` and `widgets` go to `settings`; every tile put in comes out exactly once.
- [ ] **Step 2: Failing guard** that every tile condition in `more.jsx` on `main` is still there. Copy the conditions into the test as text.
- [ ] **Step 3: Build both screens.** Move Face ID, sign out and "Forget this studio device" with their confirmations unchanged. "Return to PIN" stays on More.
- [ ] **Step 4: Check as** a coach, a manager, an owner, a paired studio phone, and while viewing as another person. Commit.

### Task 8: Sign in and the gates, then release 2

**Files:** Modify `(auth)/login.jsx`, `LockScreen.jsx`, `StudioPinPad.jsx`, `LocationGate.jsx`, `ImpersonateBanner.jsx`, `PendingContractsBanner.jsx`, `IdentitySwitcher.jsx` (staff side only), `RootErrorBoundary.jsx`, `customise-bar.jsx`, `settings/widgets.jsx`.

- [ ] **Step 1: Restyle.** Sign-in code length, autofill and error wording do not change.
- [ ] **Step 2: See** wrong code, expired code, password sign-in, lock, PIN and both banners together.
- [ ] **Step 3: Run the release check. Release 2.**

### Task 9: Messages, conversations and Approvals. Release 3

**Files:** `(tabs)/whatsapp.jsx`, `whatsapp/[conversationId].jsx`, `instagram/[conversationId].jsx`, `MessageBubble.jsx`, `ThreadFollowupBar.jsx`, `ThreadApprovalCard.jsx`, `WAMediaThumb.jsx`, `approvals.jsx`, `components/approvals/*`.

- [ ] **Step 1: Failing test** on a pure `bubbleLook({ direction, byMia })`: customer grey, Mia mint, staff accent.
- [ ] **Step 2: Restyle.** No handler, confirmation or request body changes; the diff of those files must show none.
- [ ] **Step 3: Check** every tag and state line in the spec, a 200-row list, media, a failed message, the closed-window notice, and Approve, Decline and Clear with large text. Send and approve only against the test copy.
- [ ] **Step 4: Run the release check. Release 3.**

### Task 10: Email. Release 4

**Files:** `(tabs)/email.jsx`, `email/*` (5 files, 3,625 lines), `MailRow.jsx`, `components/mail/*`.

- [ ] **Step 1: Restyle** lists, reader, compose, forward and search. The email body keeps the sender's own styling.
- [ ] **Step 2: Check** drafts, attachments, long threads and the keyboard.
- [ ] **Step 3: Run the release check. Release 4.**

### Task 11: The working day. Release 5

**Files:** `(tabs)/schedule.jsx`, `schedule/*`, `components/schedule/*`, `LeaveFloatingButtons.jsx`, `(tabs)/dashboard.jsx`, `components/dashboard/*`, `plan/*`, `briefs/*`, `tasks/*`, `MonthCalendar.jsx`.

- [ ] **Step 1: Restyle.** In Schedule, Me, Team and Manage, swaps, arrivals and notes all stay. A figure that is not known still shows as not known, never zero.
- [ ] **Step 2: Check** a clash warning, a draft week, a swap waiting, a day off, and an ended plan.
- [ ] **Step 3: Run the release check. Release 5.**

### Task 12: Sales, members and team. Release 6

**Files:** `(tabs)/pipeline.jsx`, `pipeline/*`, `contacts/*`, `Contact*.jsx`, `SendKudosCard.jsx`, `(tabs)/bookings.jsx`, `bookings/*`, `radar/*`, `staff/*`, `impersonate/*`, `contracts/*`, `policies/*`.

**Interfaces:**
- Produces: `stageTone(index: number, total: number): tone` in `mobile/lib/stage-tone.js`, tested for boards of 3, 4 and 7 stages.

- [ ] **Step 1: Restyle.** Contract and policy text keeps its own typeface.
- [ ] **Step 2: Check** a board with seven stages, a contact at each studio type, and signing a contract on the test copy.
- [ ] **Step 3: Run the release check. Release 6.**

### Task 13: Money and events. Release 7

**Files:** `accounting.jsx`, `orders.jsx`, `invoices/*`, `expenses/*`, `card-receipts/*`, their tabs, `components/invoices/*`; `events/*`, `races/*`, `(tabs)/race.jsx`, `Event*.jsx`, `RaceControlBoard.jsx`, `hyrox/*`.

- [ ] **Step 1: Restyle in two commits:** money, then events.
- [ ] **Step 2: Check** approving and declining an invoice on the test copy, ticket scanning, the offline door list and race control. The door and race screens keep strong contrast, because they are used in bright halls.
- [ ] **Step 3: Run the release check. Release 7.**

### Task 14: The studio and the rest. Release 8

**Files:** `(tabs)/studio.jsx`, `controls/*`, `sonos/*`, `shelly/*`, `ac/*`, `doors/*`, `timer/*`, `tv/*`, `checklists/*`, `maintenance/*`, `issues/*`, `cars/*`, `location-features.jsx`, `SonosControlCard.jsx`, `AcDeviceList.jsx`, `Tv*.jsx`, `StudioRoutineCard.jsx`.

- [ ] **Step 1: Restyle.** On and off are shown by words as well as colour.
- [ ] **Step 2: Check** on the test copy only. Do not operate real doors, plugs, music, heating or TVs.
- [ ] **Step 3: Run the release check. Release 8.**

### Task 15: Close it off. Release 9

- [ ] **Step 1: Bring every counter to zero** outside the exception list, and make the check fail on any new one.
- [ ] **Step 2: Remove** styles and tokens nothing uses.
- [ ] **Step 3: Write the rule** in `docs/rules/mobile.md` with one line in `CLAUDE.md`, and update `docs/architecture/MOBILE.md`.
- [ ] **Step 4: Walk every staff screen once more, then run the release check. Release 9.**

## What is needed from the owner

1. A yes to this plan.
2. A yes before one Android test build, which uses the monthly build allowance, and an Android phone to install it on. Later releases can be tried on it without another build.
3. A yes on the pictures before each release.
4. A few minutes using each release on a real phone.
