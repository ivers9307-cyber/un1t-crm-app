# Claude writes UN1T emails only from approved templates (TPLLOCK.1)

**Status:** approved by the owner, 2 January 2027. Nothing here is built.

## What was asked for, and why

The owner wants every email Claude prepares for UN1T to follow the brand. Today Claude can write a body in any order
and any layout. It should instead fill in one of 13 approved templates, chosen for being interesting to read.

**Decided by the owner**
- The 13 templates in `2027-01-02-claude-email-templates-mockup.html` (photos removed: this repository is public).
- Fill in the blanks: Claude supplies words, a photo and links; layout, colours, fonts, logo and footer are fixed.
- People can use their own photo. Button links can be changed.
- Claude cannot create or change a template. That happens in the CRM.
- A person sees the finished email and approves it before it is sent or scheduled (live, APPROVESEE.1).
- The templates are live before the lock is switched on.

**Not included:** emails people build in the CRM's own editor, event hosts' emails, the CRM's automatic emails,
sequences that are already running, WhatsApp, and studios other than UN1T's.

**This has failed if** an email in another layout can still be written by Claude at a locked studio, or if the lock
stops a person doing something in the CRM.

## What people will notice

1. Someone asks Claude for an email. Claude suggests a template from the 13 and asks for what it needs (price, date,
   photo, link).
2. Claude fills it in. Anything too long, missing or left as example text is refused with a plain sentence.
3. The person gets the test email and the approval page, as now.
4. Asked for something no template fits, Claude says so and offers the nearest one, or the CRM's editor.

## Approaches

1. **Layouts in the code, switches and starter wording in the CRM (recommended).** Each layout is tested in real mail
   apps and cannot be broken by a slip. A new CRM page shows all 13, switches each on or off and edits its starter
   wording. Changing a layout means a release.
2. **Ordinary saved templates with marked blanks.** Layouts could be edited in the CRM, but only as raw email code, and
   one wrong character could break an email or open a blank that should be fixed.
3. **Tell Claude to use the templates.** Nearly no work, but it is a request and not a lock.

## How it works

**Templates.** One module holds the 13: id, name, type, when to use it, its blanks and its renderer. Each blank has a
name, a kind (text, long text, link, photo, date, price), a length limit, whether it is required, and starter wording.
The renderer escapes everything, uses tables and inline styles, and works at phone width, in dark mode and in Outlook.
It draws
the whole footer in the mockup: company address, why the person is getting it, and the unsubscribe link through the
existing `{{unsubscribe_url}}` tag. The shared send path adds only a small unsubscribe link, and is not changed. Need to
know has the address and no unsubscribe link. The studio's name is filled in by the server, never by Claude.

**Words.** Plain text with bold, and the merge tags already allowed. No inline links or HTML. An optional blank left
empty disappears with its heading.

**Starter wording is an example, never a fact.** A required price, date, time, quote or name has no default, and text
that still reads `€XX`, `00:00` or `20XX` is refused.

**Links.** `https` only. A link outside UN1T's own sites is allowed, and the result tells Claude to point it out.

**Photos.** From the studio's library, which `finish_email_image_upload` adds to. The server crops a copy to the
template's shape (16:9, or 4:3 for Member story) with a choice of focus: top, centre or bottom. At least 1200px wide,
with a description. Last call, Three ways in, Straight answers, Come back, Coach's workout, The challenge and Need to
know take no photo.

**Three templates with their own rules**
- *Last call* needs the real end date and time. It is refused if it would go out after that, and its next-day resend is
  off, because that would arrive after the offer had ended.
  "Tonight" is allowed only when it goes out on the day the offer ends; otherwise it names the day. (Added while planning.)
- *The event* needs the event's date, is refused after it, and has its resend switched off when that would land on or
  after the event.
- *Need to know* is a service message. Claude prepares it but, as now, cannot put a service email up for approval: a
  person opens it in the CRM, sets it to utility and sends it. Its resend is off.

The end time and event date are stored with the draft and checked again when a person approves. The CRM's own Send and
Schedule buttons warn and ask for a second yes, but never block. Last call takes no subject A/B test, which could hold
most of the send past the deadline.

**In sequences** these three and Member story are refused: a sequence's emails go out at dates nobody can check, and it
has no approval page.

**Member story** needs Claude to ask whether the member agreed to their words and photo being used. The approval page
repeats the question.

**The newsletter question** uses two links to UN1T's own pages, which must be different addresses (an ending such as
`?answer=strength` is enough). Clicks are already recorded by address, so the answers can be counted. No new page.

**The stored email** keeps the template id, its version and the filled blanks beside the HTML, with the same
fingerprint used today to tell whether a person has since edited it. A later layout change never alters a stored email.

## The lock

One setting per studio, changed only by an organisation admin: **Off** (as today), **Try** (the 13 are offered beside
today's tools) or **Locked** (only the 13). Everyone starts Off. Stillorgan, Hatch Street and Test Studio will end up
Locked. If the setting cannot be read, Claude's email writing is refused, never allowed.

It is checked inside the tools, so it covers both ways in (Claude's connector and the studio agents).

| Tool | At a locked studio |
|---|---|
| `list_email_templates` | Lists the switched-on templates with their blanks and limits |
| `create_email_draft_from_template` | The only way to start an email; takes a template and its blanks |
| `create_email_draft` | Refused, naming the tool to use |
| `update_email_draft` | Changes blanks, subject, audience and timing; free-form `blocks` refused |
| `create_email_template`, `update_email_template` | Refused |
| `update_email_sequence_draft` | Each email step is a template with its blanks; anything else refused |
| `duplicate_email_campaign` | Only a campaign made from one of the 13 and not edited since |
| `send_email_for_approval` | Only an email made from one of the 13 |
| `create_email_sequence_draft` | Unchanged: it makes an empty draft |

- **Any other email is sent by a person from the CRM**, including one a person designed there. Claude can still change
  its subject and audience, but cannot put it up for approval. This is stricter than today on purpose: a copied or
  lightly edited email carries no reliable sign of who wrote it, so judging authorship would leave ways round the lock.
- A template email a person then edits in the CRM keeps its template mark and can still go for approval. Claude can no
  longer change its body.
- The approve page checks the same rule at the press, so a link issued before the lock for a free-form email stops
  working and says to send it from the CRM. An email already approved or scheduled is sent as planned.
- A draft sequence that already holds free-form emails is refused any change by Claude until those steps are replaced
  with templates. A person can still finish and switch it on in the CRM.
- The studio's existing saved templates stay in the CRM for people to use. Claude no longer offers them there.

## The CRM page

Under Communications, for organisation admins: the setting for each studio, and the 13 templates with a preview, an
on/off switch and starter wording, shared by all the organisation's studios. A change affects new emails only. A template switched off is refused, not hidden
from drafts that already use it.

## Order of work

1. Templates, renderer and the blanks in the tools, with Test Studio set to Try.
2. Check all 13 in Gmail, Outlook and Apple Mail, light and dark, by sending tests to the owner. The owner approves.
3. The CRM page and the lock, covering every route at once. Lock Test Studio and try every route in the table.
4. Switch on at Stillorgan and Hatch Street, on the owner's yes, and tell the team.

## How we will know it works

- A test runs every email-writing tool at a locked studio with a free-form body and expects a refusal. A new
  email-writing tool that is not on its list fails the build. Copies, old saved templates, old approval links and old
  sequence drafts are each tested too.
- Each template has a stored sample that must not change by accident, a longest-text and an empty-optionals case, and
  stays under 100 KB so Gmail does not cut it off.
- The end-date rules are tested across a clock change.

## Left to the builder

Table and column names, where the switch is stored, module layout, exact length limits (from what fits in the mockup),
and the wording of refusals.
