# Claude email template lock (TPLLOCK.1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** At a locked studio, the only email Claude can write is one of 13 approved templates with its blanks filled in.

**Architecture:** The 13 layouts are pure render functions in `src/lib/brand-emails/`, each with a declared list of blanks. A per-studio mode (`off` / `try` / `locked`) is read inside each email tool. A filled email carries its mark in `campaigns.brand_template`, and approval at a locked studio needs that mark.

**Tech Stack:** Next.js App Router, Supabase (service role), Zod, sharp, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2027-01-02-claude-email-template-lock-design.md`, with the mockup beside it. The mockup is the source for every layout and for starter wording.

**Two pull requests.** A = tasks 1 to 7 (templates, nothing locked). B = tasks 8 to 11 (the lock and the CRM page). Each ends at an owner stop.

## Global Constraints

- The repository is public: no real person's name, email or phone in code, tests, samples or docs.
- Mode `off` behaves exactly as today. A mode that cannot be read refuses the write; it is never `off`.
- All checks live inside the tool's `run`, so MCP and the studio agents' door are both covered. No tool sends.
- Everything a model supplies is escaped. No HTML, no inline links; only `**bold**` and the tags in `OFFERED_MERGE_TAGS`.
- Links are `https:` only. UN1T's own sites are `un1tdublin.com`, `un1t.online` and their subdomains.
- Rendered HTML is under 100 KB, uses tables and inline styles, and has no script, form, `position`, `object-fit` or web font.
- Studio clock maths only through `shared/zoned-time` / `@/lib/location-time`.
- New tables are `service_role` only. `campaigns.brand_template` gets an explicit grant decision: no client write.
- Migrations go to production only on the owner's yes, before the code that reads them. Use the next free number (951 when this was written).
- Commits are `TPLLOCK.1 — summary`. Run one task's tests with `npx vitest run <file>`; run the CI mirror in `CLAUDE.md` and `npm run build` before each pull request.

## Review Focus

1. A filled word holding `&`, `<`, quotes, an emoji or one very long word: shown as typed, never breaks the layout (Task 2, Task 3).
2. An email a person edited in the CRM, then Claude asked to change a blank: refused, the person's edit kept; a subject change still works (Task 5).
3. A template switched off while a draft uses it: the draft can still be changed and approved; a new one is refused (Task 5).
4. A portrait, small or see-through photo: cropped to shape, refused under 1200px wide, see-through parts on white (Task 4).
5. A Last call saying "Tonight" that goes out on another day, or whose end falls on a clock-change day: refused; the hour is right (Task 4).

## Files

| File | Responsibility |
|---|---|
| `supabase/migrations/951_agent_email_templates.sql` | Mode and settings tables, `campaigns.brand_template` |
| `src/lib/brand-emails/mode.js` | Read and write a studio's mode and the organisation's template settings |
| `src/lib/brand-emails/fields.js` | Blank kinds, validation, escaping |
| `src/lib/brand-emails/layout.js` | Shared pieces: document, logo bar, button, photo, sign-off, footer |
| `src/lib/brand-emails/templates/*.js` | One file per template: metadata, blanks, `body()` |
| `src/lib/brand-emails/index.js` | `BRAND_TEMPLATES`, `fillBrandEmail` |
| `src/lib/brand-emails/photo.js` | Crop a library photo to a template's shape |
| `src/lib/brand-emails/release.js` | Date rules and the locked-studio rule |
| `src/lib/agent-tools/_brand-email.js` | What the tools share: load mode, fill, refuse |
| `src/app/api/communications/claude-templates/route.js` and the page beside segments | The CRM page |

---

# Pull request A: the templates

### Task 1: Modes, settings and the mark

**Files:** Create the migration, `src/lib/brand-emails/mode.js`, `mode.test.js`, `tests/migration-951-agent-email-templates.test.js`. Update the schema snapshot the way migration 948 did.

**Interfaces — Produces:**
- `studioEmailMode(db, locationId): Promise<'off'|'try'|'locked'>` (no row is `off`; a read error throws)
- `setStudioEmailMode(db, { locationId, mode, userId }): Promise<void>`
- `templateSettings(db, organizationId): Promise<Map<string, { enabled: boolean, starter: object }>>`
- `saveTemplateSetting(db, { organizationId, templateId, enabled, starter, userId }): Promise<void>`

**Schema:**
- `agent_email_modes`: `location_id uuid PK → locations ON DELETE CASCADE`, `mode text CHECK IN ('off','try','locked')`, `updated_by`, `updated_at`.
- `agent_email_template_settings`: `(organization_id, template_id) PK`, `enabled boolean DEFAULT true`, `starter jsonb DEFAULT '{}'`, `updated_by`, `updated_at`.
- `campaigns.brand_template jsonb NULL`: `{ v: 1, id, version, fields, html_sha256, ends_at, event_on }` (the last two null unless used).
- RLS on, all rights revoked from `anon` and `authenticated`, as in 948. The migration sets no studio's mode.

- [ ] **Step 1: Write the failing tests**

```js
it('no row is off', async () => expect(await studioEmailMode(db, STUDIO)).toBe('off'))
it('a failed read throws, never off', async () => await expect(studioEmailMode(failingDb, STUDIO)).rejects.toThrow())
it('keeps locked', async () => { await setStudioEmailMode(db, { locationId: STUDIO, mode: 'locked', userId: U }); expect(await studioEmailMode(db, STUDIO)).toBe('locked') })
it('a template with no row is on, with no starter of its own', async () => expect((await templateSettings(db, ORG)).get('big-offer') ?? { enabled: true, starter: {} }).toEqual({ enabled: true, starter: {} }))
```
The migration test asserts both tables have RLS on and no grant to `anon` or `authenticated`.

- [ ] **Step 2:** Run both files. Expected: FAIL, module not found.
- [ ] **Step 3:** Write the migration and `mode.js`.
- [ ] **Step 4:** Run both files, `npm run check:schema-snapshot` and `npm run check:select-columns`. Expected: PASS.
- [ ] **Step 5:** Commit.

### Task 2: Blanks and their rules

**Files:** Create `src/lib/brand-emails/fields.js`, `fields.test.js`.

**Interfaces — Produces:**
- A blank: `{ key, kind, max?, required?, starter?, options?, own?, label }`
- `checkFields(template, fields, { starter }): { ok: true, values, outsideLinks: string[] } | { ok: false, message }`
- `words(raw): string` (escape, then bold, then line breaks) and `EXAMPLE_LEFT_RE`

**Kinds:** `line` (no line breaks), `text` (line breaks kept), `link`, `photo` (`{ url, alt, focus: 'top'|'centre'|'bottom' }`), `price` (`/^€\d{1,4}(\.\d{2})?$/` or `Free`), `date` (real `YYYY-MM-DD`), `time` (`HH:mm`), `datetime` (studio `YYYY-MM-DDTHH:mm`), `choice`.

**Rules:** an unknown key is refused by name. A missing value uses the organisation's starter, then the template's own. Kinds `price`, `date`, `time`, `datetime`, `photo`, `link`, and any blank marked `fact`, never have a starter. An empty optional blank is absent from `values`. `EXAMPLE_LEFT_RE = /€\s?X+|\b00:00\b|\b20XX\b/i` is applied to every value. A `datetime` or `time` of 00:00 is refused with "Write midnight as 23:59 on the day before", so an offer that ends at midnight belongs to the day people think it does. Merge tags go through `mergeTagProblem`; none are allowed in a link except `{{booking_token}}`.

- [ ] **Step 1: Write the failing tests**, one `it` each:

```js
const T = { id: 't', fields: [{ key: 'h', kind: 'line', max: 10, required: true, label: 'Headline' }, { key: 'p', kind: 'price', required: true, label: 'Price' }, { key: 'u', kind: 'link', label: 'Link' }] }
const check = (f) => checkFields(T, { h: 'Hi', p: '€39', ...f }, { starter: {} })
expect(check({}).ok).toBe(true)
expect(check({ h: 'x'.repeat(11) }).message).toMatch(/Headline.*10/)
expect(check({ p: '€XX' }).ok).toBe(false)
expect(check({ p: undefined }).message).toMatch(/Price/)
expect(check({ zz: 'a' }).message).toMatch(/zz/)
expect(check({ u: 'http://un1tdublin.com' }).ok).toBe(false)
expect(check({ u: 'https://example.test/a' }).outsideLinks).toEqual(['example.test'])
expect(check({ u: 'https://un1tdublin.com.example.test' }).outsideLinks).toHaveLength(1)
expect(check({ h: '[a](https://x.test)' }).ok).toBe(false)
expect(words('<b>A & "B"</b> **C**')).toBe('&lt;b&gt;A &amp; &quot;B&quot;&lt;/b&gt; <strong>C</strong>')
```

- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run. Expected: PASS. **Step 5:** Commit.

### Task 3: The 13 layouts

**Files:** Create `layout.js`, `index.js`, `templates/<id>.js` (13), `brand-emails.test.js`, `samples.js` (test values) and `__snapshots__`.

**Interfaces**
- Consumes: `checkFields`, `words`.
- Produces: `BRAND_TEMPLATES` (frozen array of `{ id, version: 1, type: 'sales'|'marketing'|'newsletter'|'update', name, whenToUse, photo: null|'16:9'|'4:3', inSequences: boolean, fields, body(values, ctx) }`), `brandTemplate(id)`, and `fillBrandEmail({ template, values, studio: { name, zone }, logoUrl }): { html, mark }`. Here `values.photo.url` is already the cropped copy.

**Blanks** (`*` required; number = max characters; `F` = fact, no starter; starter wording is the mockup's):

| id | Blanks beyond `from_name*` line 40 F |
|---|---|
| `big-offer` | photo*, offer_name* line 28 F, price*, what* line 90 F, button* line 28, link*, headline* line 40, message* text 500 |
| `last-call` | offer_name* line 40 F, ends_at* datetime, big_word* choice `tonight`/`day`, deal* line 40 F, button* line 28, link*, note line 90. No `from_name`. |
| `three-ways` | headline* line 40; for n = 1..3: wayN_says* line 36, wayN_name* line 24 F, wayN_price*, wayN_button* line 28, wayN_link*; closing text 220 |
| `first-week` | photo*, headline* line 60; for d = 1, 3, 7: dayD_title* line 32, dayD_text* text 160; button* line 28, link*, practical line 90 F |
| `straight-answers` | headline* line 32, intro* line 90; q1*, a1*, q2*, a2*, q3, a3, q4, a4 (q line 44, a text 200; a pair is both or neither); button* line 28, link*, closing text 160 |
| `come-back` | greeting* line 40, message* text 900, button* line 28, link* |
| `event` | photo*, event_name* line 36 F, event_on*, where* line 40 F, start_time*, price*, message* text 500, button* line 28, link*, extra line 90 |
| `bring-a-friend` | photo*, headline* line 40, you_text* line 40, you_button* line 20, you_link*, friend_text* line 40 F, friend_button* line 20, friend_link*, message* text 400, ends line 40 F |
| `member-story` | photo*, quote* line 140 F, member* line 60 F, before* text 400 F, turning* text 400 F, now* text 400 F, button* line 28, link*. No `from_name`. |
| `coach-workout` | headline* line 48, intro* line 90, minutes* line 3, how* line 120; move1..move6 line 28 and reps1..reps6 line 5 (1 to 3 required; a pair is both or neither); tip* text 240, reply text 160, button* line 28, link* |
| `challenge` | classes* choice `8`/`12`/`16`/`20`, days* choice `28`/`30`/`31`, card_note* line 90, how* text 240 F, prize* text 240 F, button* line 28, link* |
| `monthly` | photo*, month* line 12 F, intro* line 60, news_title line 60, news* text 500 F, news_button line 28 and news_link (both or neither); date1_on*, date1_what* line 40 F, and 2, 3 as optional pairs; member* text 300 F, tip* text 300 F, question* line 80, answer1* and answer2* line 18, answer1_link* and answer2_link* (own sites, different addresses) |
| `need-to-know` | headline* line 48 F, old_label* line 24, old_value* line 12 F, new_label* line 32 F, new_value* line 12 F, todo* text 400 F, why text 300 F, button and link (both or neither), help line 120 |

`inSequences` is false for `last-call`, `event`, `member-story` and `need-to-know`.

**Layout rules**
- `big_word`: `tonight` prints "To-/night."; `day` prints the weekday of `ends_at` on the studio's clock. The left column reads "Until midnight" for 23:59, otherwise "Until HH:mm"; the right reads "After that" and "Gone".
- The challenge card draws rows of six, four for 8, 16 and 20.
- Footer: `Champ Champ Fitness Limited, Dublin, Ireland`, then "You're getting this because you asked to hear from <studio>." and a link to `{{unsubscribe_url}}`. `need-to-know` says "This is a service message about your bookings at <studio>." with no unsubscribe link.
- Phone widths use one `<style>` block at `max-width:620px`. Each layout must still read correctly with that block removed. Colours are set as both `bgcolor` and style.

- [ ] **Step 1: Write the failing tests**, run over every template with `it.each`: 13 ids in the table's order; the sample fills; the HTML matches its snapshot; longest-text and only-required samples fill; no `undefined`, `null` or `NaN`; no banned construct from Global Constraints; under 100,000 bytes; exactly one `{{unsubscribe_url}}` (zero for `need-to-know`); every sample word containing `<&"'😀` appears escaped; a 60-letter unbroken word stays inside its cell (`word-break:break-word` present). Plus: equal newsletter links refused; half a pair refused; each `big_word` result.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `layout.js`, then the templates one at a time until each row passes.
- [ ] **Step 4:** Screenshot all 13 at 600px and 375px beside the mockup and compare by eye. Expected: same order, sizes and weights; no sideways scroll.
- [ ] **Step 5:** Commit.

### Task 4: Photos and dates

**Files:** Create `photo.js`, `release.js` and their tests. Modify `tests/branding-bucket-guard.test.js` (`LIB_UPLOADERS`).

**Interfaces — Produces:**
- `cropEmailPhoto(db, { studioId, url, shape, focus }): Promise<{ ok: true, url } | { ok: false, message }>`: reads only an object under `landing-page/<studioId>/` in the `branding` bucket; 1200×675 or 1200×900 JPEG, flattened on white; stored at `email-photos/<studioId>/<sha256 of url|shape|focus>.jpg` with upsert, so it stays out of the library list.
- `dateProblem(mark, { atMs, zone }): string | null`
- `resendMisses(mark, { resendAtMs, zone }): boolean`

**Date rules:** `last-call` is a problem at or after `ends_at`, and when `big_word` is `tonight` and `atMs` is not on `ends_at`'s studio day. `event` is a problem when `atMs`'s studio day is after `event_on`. `resendMisses` is always true for `last-call` and `need-to-know`, and for `event` when the resend's studio day is on or after `event_on`. Any other mark, or null: no problem, false.

- [ ] **Step 1: Write the failing tests:** portrait, landscape and see-through inputs give exactly 1200×675; 1199px wide is refused; another studio's photo is refused; the same input gives the same address. Dates in `Europe/Dublin`: one minute either side of `ends_at`; "tonight" the day before; `ends_at` on 28 March 2027 (clocks go forward) and 31 October 2027 (back); the event's own day is allowed and the day after is not; a resend on the event's day misses.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run with the branding guard. Expected: PASS. **Step 5:** Commit.

### Task 5: The tools, in Try

**Files:** Create `src/lib/agent-tools/_brand-email.js`, `brand-email-tools.test.js`. Modify `list-email-templates.js`, `create-email-draft-from-template.js`, `update-email-draft.js`, `duplicate-email-campaign.js`, `get-email-campaign.js`.

**Interfaces — Produces:**
- `emailMode(ctx): Promise<mode>`
- `fillForStudio(ctx, { templateId, fields, memberAgreed, isNew }): Promise<{ row, notes: string[] }>`, where `row` is `{ html_content, design_json: null, agent_blocks: null, brand_template, template_id: null }` plus `resend_enabled: false` for `last-call` and `need-to-know`. It throws `ToolRefusal('invalid_input', …)` with the `checkFields` sentence.

**Behaviour**
- `list_email_templates`: in `try` and `locked`, adds `brand_templates` (id, name, type, when to use, blanks with label, kind, limit, required, starter), switched-on ones only.
- `create_email_draft_from_template`: takes exactly one of `template_id` (as today) and `template` + `fields`. `template` in `off` is refused. `member-story` needs `member_agreed: true`; without it the refusal tells Claude to ask. `notes` names any outside link host.
- `update_email_draft`: `fields` merges over the stored ones and fills again; an explicit null clears an optional blank. Refused when the stored HTML no longer matches `html_sha256`. `blocks` on a template email is refused. `ab_test` on `last-call`, and `resend` on `last-call` or `need-to-know`, are refused.
- `duplicate_email_campaign`: copies `brand_template` only while the hash matches. `get_email_campaign` returns the template id, its filled blanks and whether they can still be changed.

- [ ] **Step 1: Write the failing tests:** one per sentence above, plus review focus 2 and 3, and: in `off`, each tool's result equals today's; a mode read that fails gives an error and no insert; a photo from another studio is refused; the studio's name comes from `ctx.studio`, whatever the fields say.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run `npx vitest run src/lib/agent-tools tests/agent-tools-guard.test.js`. Expected: PASS. **Step 5:** Commit.

### Task 6: Dates hold until the send

**Files:** Modify `send-email-for-approval.js`, `campaign-approval-view.js`, the approve page and `CampaignApproveForm.jsx`, `src/app/api/campaigns/[id]/send/route.js`, `src/app/api/communications/campaigns/[id]/schedule/route.js`, `CampaignEditor.jsx`, `src/lib/campaign-resend.js`, and their tests.

- `send_email_for_approval`: refuses on `dateProblem` at `send_at` or now; refuses `need-to-know` with a link to open it in the CRM; switches off an event's resend when `resendMisses`, and says so.
- Approve page and route: `dateProblem` again at the press (409, nothing spent). For `member-story`, the tick reads "I have checked the email above, and the member agreed to their words and photo being used."
- CRM send and schedule: on `dateProblem`, 409 with `code: 'template_date'` and the sentence, unless the body has `confirm_template_date: true`. The editor shows it in `ConfirmDialog` and sends again on yes. It never blocks.
- `campaign-resend.js`: no resend is made when `resendMisses`, whatever the row's own switch says.

- [ ] **Step 1: Write the failing tests:** one per bullet, including that an approval tested at 23:50 and pressed at 00:05 is refused and left unspent, and that a campaign with no mark behaves as today.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run the touched tests. Expected: PASS. **Step 5:** Commit.

### Task 7: Ship A and check real inboxes

- [ ] **Step 1:** Add the rule to `docs/rules/data-access.md`, its one line to `CLAUDE.md`, and the tools to `docs/architecture/INTEGRATIONS.md`. Run the full CI mirror and `npm run build`. Expected: all pass.
- [ ] **Step 2: OWNER STOP.** Ask to apply the migration, open and merge the pull request, and set Test Studio to `try`.
- [ ] **Step 3:** After the deploy, fill all 13 at Test Studio through the live connector, including one real photo upload, and send each test to the owner's own address.
- [ ] **Step 4: OWNER STOP.** The owner looks at them in Gmail, Outlook and Apple Mail, light and dark. Fix and resend until they approve all 13. B does not ship before that.

---

# Pull request B: the lock

### Task 8: Lock the writing tools

**Files:** Modify `create-email-draft.js`, `create-email-draft-from-template.js`, `update-email-draft.js`, `create-email-template.js`, `update-email-template.js`, `duplicate-email-campaign.js`, `list-email-templates.js`, `_brand-email.js`, `src/lib/mcp/instructions.js`. Create `src/lib/agent-tools/email-lock.test.js`, `tests/agent-email-lock-guard.test.js`.

**Interfaces — Produces:** `refuseWhenLocked(ctx, what): Promise<void>`, throwing `ToolRefusal('conflict', 'At this studio, emails are made from the approved templates. Choose one with list_email_templates, then use create_email_draft_from_template.')`.

At `locked`: free-form creation, both template-writing tools, `blocks`, and `template_id` are refused; `duplicate` needs a mark whose hash matches; `list` returns only `brand_templates`. Subject, audience and timing of any email can still change.

- [ ] **Step 1: Write the failing tests:** a table of every email-writing tool, called at a locked studio with a free-form body, expecting a refusal and no write; the same table with a failing mode read. The guard lists every tool whose source writes `campaigns`, `email_templates` or `email_sequences` and fails when one is missing from the table.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run. Expected: PASS. **Step 5:** Commit.

### Task 9: Sequences

**Files:** Modify `update-email-sequence-draft.js`, `src/lib/sequences-for-agents.js`, and every place a step's `agent_blocks` is carried (`src/lib/sequences/builder-shape.js`, the clone route). Extend `email-sequence-tools.test.js` and `email-lock.test.js`.

An email step may be `{ type: 'email', subject, template, fields }` in `try` and `locked`, stored with `config.html_content` and `config.brand_template`. A template with `inSequences: false` is refused. At `locked`, `blocks` and `template_id` steps are refused, and a draft holding any email step without a matching mark is refused every change unless the same call replaces all its steps.

- [ ] **Step 1: Write the failing tests:** each sentence above; an old free-form draft refused a rename and a trigger change; the mark survives a save and a clone; the published step sends the filled HTML.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run. Expected: PASS. **Step 5:** Commit.

### Task 10: Lock approval

**Files:** Modify `release.js`, `send-email-for-approval.js`, `campaign-approval-view.js`, and tests.

**Interfaces — Produces:** `lockProblem(mode, mark): string | null`: at `locked` with no mark, 'This studio only approves emails made from the approved templates. Send this one from the CRM.'

Checked when the test is asked for, when the approve page opens, and at the press, before the approval is spent. A marked email a person has since edited is allowed.

- [ ] **Step 1: Write the failing tests:** a link issued before the lock is refused after it and left unspent; a CRM duplicate of a free-form email is refused; a campaign started from an old saved template is refused; a marked and edited one passes; the CRM's own Send ignores the lock; a campaign already scheduled still goes.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run. Expected: PASS. **Step 5:** Commit.

### Task 11: The CRM page, then ship B

**Files:** Create `src/app/api/communications/claude-templates/route.js` (GET, PUT, `withAuth`), `src/app/communications/(marketing-era)/claude-templates/page.js`, `src/components/ClaudeTemplates.jsx`, and tests. Modify the marketing tabs (`src/components/marketing/MarketingHeader.jsx`) to show it to organisation admins only.

GET returns the organisation's studios with their modes, and the 13 with settings and preview HTML from the test samples. PUT takes one change: `{ location_id, mode }` or `{ template_id, enabled, starter }`. Both need `isOrgAdmin(user, organizationId)`; anything outside the organisation is 404. `starter` holds only blanks that may have one, within their limits. Previews use `<iframe sandbox="" srcDoc>`. Choosing Locked asks for a yes in `ConfirmDialog`, saying Claude will only be able to write from the 13. Plain wording, both looks, phone width.

- [ ] **Step 1: Write the failing tests:** an owner who is not an organisation admin gets 403; another organisation's studio is 404; a starter for a price is 400; a mode change is saved with who made it; the page shows a failed read as "Could not check", never Off.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run, then look at the page in both looks at 375px. Expected: PASS, no sideways scroll. **Step 5:** Commit.
- [ ] **Step 6:** Update the rules and docs, run the CI mirror and `npm run build`. Expected: all pass.
- [ ] **Step 7: OWNER STOP.** Ask to open and merge the pull request and lock Test Studio.
- [ ] **Step 8:** On the live connector at Test Studio, try every route in the spec's table. Expected: each refused or allowed as the table says.
- [ ] **Step 9: OWNER STOP.** Ask before locking Stillorgan and Hatch Street. Then draft the team message for the owner to send.
