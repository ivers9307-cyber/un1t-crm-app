'use client'

// The page half of each offer block (paid trial, free-class funnel, campaign
// funnel, corp promo, sale): its words and media, saved with the page. Each
// studio's half is its StudioOfferRow.

import { captureVideoPoster } from '@/lib/landing-media-upload'
import { DEFAULT_TIMETABLE_UNAVAILABLE_MESSAGE, DEFAULT_CLASS_FUNNEL_CTA_LABEL } from '@/lib/public-landing'
import { DEFAULT_MANUAL_CONFIRM_EMAIL } from '@/lib/manual-booking-confirm-copy'
import { DEFAULT_FUNNEL_EMAIL_COPY } from '@/lib/un1t-online-funnel-copy'
import { PAID_TRIAL_ACCOUNT_EMAIL_DEFAULT, PAID_TRIAL_REVIEW_BODY, PAID_TRIAL_REFUNDED_BODY } from '@/lib/paid-trial'
import { CAMPAIGN_FUNNEL_COPY_DEFAULTS, CAMPAIGN_FUNNEL_EXPECT_CARDS_DEFAULT } from '@/lib/campaign-funnel'
import { classFirstDefaultsFor } from '@/lib/class-first-copy'
import { Field, FieldGroup, HINT, Input, Select, Textarea, TICK } from '@/components/landing-pages/fields'
import MediaSlot from '@/components/landing-pages/MediaSlot'

// MANUALFUNNEL.1 — for a studio with no Glofox (Hatch Street books on its own
// platform). The operator types the weekly timetable; the funnel lists it,
// and every request lands in Approvals for staff to book by hand. A studio
// WITH Glofox ignores all of this and keeps listing its live classes; a
// un1t.online studio lists its synced classes instead of the typed text
// (HATCHSTART.1) but keeps the notice and the confirmation email.
// PAGES.1 — the timetable, first date and notice are the studio rows'
// (StudioOfferRow); the confirmation email stays here.
function ManualTimetableFields({ block, onUpdate, publicPath }) {
  return (
    <div className="mt-2 space-y-4 border-t border-un1t-border pt-4">
      <p className={HINT}>Each studio&apos;s typed-in timetable, first bookable date and minimum notice are on its row below. The confirmation email is the same for every studio.</p>
      {/* MANUALCONFIRM.1 — the email the customer gets when staff approve. */}
      <Field label="Confirmation email subject" hint="Sent when staff approve a request. You can use {first_name}, {class_name}, {class_time}, {studio_name} and {address}. Blank keeps the default.">
        <Input value={block.confirm_email_subject || ''} onChange={(v) => onUpdate({ confirm_email_subject: v })} maxLength={150} placeholder={DEFAULT_MANUAL_CONFIRM_EMAIL.subject} />
      </Field>
      <Field label="Confirmation email body" hint="Plain text; line breaks are kept. Same placeholders as the subject. Blank keeps the default.">
        <Textarea value={block.confirm_email_body || ''} onChange={(v) => onUpdate({ confirm_email_body: v })} maxLength={2000} rows={8} placeholder={DEFAULT_MANUAL_CONFIRM_EMAIL.body} />
      </Field>
      <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 py-1">
        <input
          type="checkbox"
          checked={block.show_on_landing !== false}
          onChange={(e) => onUpdate({ show_on_landing: e.target.checked })}
          className={TICK}
        />
        <span>
          <span className="block text-sm font-medium text-un1t-text">Show this funnel on the main landing page</span>
          <span className={`mt-0.5 block ${HINT}`}>
            Untick to keep it off this page. It always shows on its own booking page{publicPath ? `: /start/${publicPath}` : ' at /start/ followed by this page’s address'}.
          </span>
        </span>
      </label>
    </div>
  )
}

// UN1TWRITE.21 — the un1t.online funnel's two customer emails. The terms and
// waiver tick's wording is the studio page's (chrome.un1t_terms, edited in
// PageHeaderCard), which every reader takes; a block's own terms keys, if
// stored, are kept but no longer edited here. Blank keeps each default.
function Un1tFunnelCopyFields({ block, onUpdate }) {
  return (
    <>
      <Field label="New account email: subject (un1t.online studios)" hint="Sent when a booking made a new un1t.online account. {first_name} {class_name} {class_time} {studio_name} {address}. Leave blank for the default.">
        <Input value={block.account_email_subject || ''} onChange={(v) => onUpdate({ account_email_subject: v })} maxLength={150} placeholder={DEFAULT_FUNNEL_EMAIL_COPY.account_email_subject} />
      </Field>
      <Field label="New account email: message (un1t.online studios)">
        <Textarea value={block.account_email_body || ''} onChange={(v) => onUpdate({ account_email_body: v })} maxLength={2000} rows={6} placeholder={DEFAULT_FUNNEL_EMAIL_COPY.account_email_body} />
      </Field>
      <Field label="Trial already used email: subject (un1t.online studios)" hint="Sent when someone has had the free trial, so nothing was booked. {options} is the studio's offer list. Leave blank for the default.">
        <Input value={block.trial_used_email_subject || ''} onChange={(v) => onUpdate({ trial_used_email_subject: v })} maxLength={150} placeholder={DEFAULT_FUNNEL_EMAIL_COPY.trial_used_email_subject} />
      </Field>
      <Field label="Trial already used email: message (un1t.online studios)">
        <Textarea value={block.trial_used_email_body || ''} onChange={(v) => onUpdate({ trial_used_email_body: v })} maxLength={2000} rows={6} placeholder={DEFAULT_FUNNEL_EMAIL_COPY.trial_used_email_body} />
      </Field>
    </>
  )
}

// PAIDTRIAL.1 — the paid trial product (/trial). Price in euros as a draft
// string, coerced to cents on write (same reasoning as ClassFunnelEdit). The
// Glofox product is REQUIRED: the page sells nothing until both ids are set.
// Exported for its test (PaidTrialEdit.test.jsx).
// CORPPROMO.1 — the words of a /corp promo. The studio, credits and expiry
// are fixed per promo in src/lib/corp-promos.js; tokens {credits},
// {expires_on}, {first_name} and {studio_name} are filled when shown.
const CORP_PROMO_TEXTS = [
  ['title', 'Title (top of the card)', 80, 1],
  ['eyebrow', 'Eyebrow', 60, 1],
  ['heading', 'Heading', 200, 1],
  ['subhead', 'Sub-copy', 400, 2],
  ['cta_label', 'Button label', 40, 1],
  ['consent_label', 'Consent checkbox text', 400, 3],
  ['done_title', 'Claimed — title', 120, 1],
  ['done_body', 'Claimed — message ({credits}, {expires_on})', 400, 2],
  ['already_claimed_text', 'Already claimed — message', 400, 3],
  ['trained_text', 'Trained here before — message', 400, 3],
  ['trial_used_text', 'Free trial already used — message', 400, 3],
  ['active_member_text', 'Already a member — message', 400, 3],
  ['help_text', 'Needs a check by the team — message', 400, 3],
  ['unavailable_text', 'Offer switched off — message', 200, 2],
  ['email_subject', 'Confirmation email — subject', 200, 1],
  ['email_body', 'Confirmation email — body ({first_name}, {credits}, {expires_on}, {studio_name})', 1200, 4],
]

// PAGES.1 — the page half only; the promo key is the studio row's
// (StudioOfferRow).
// SALEPAGE.1 — the sale card's words. Which offers it lists is each studio's
// choice (its row below the page); the offers themselves are edited in
// Settings > Offers.
const SALE_OFFERS_TEXTS = [
  ['eyebrow', 'Eyebrow', 60, 1],
  ['heading', 'Heading', 120, 1],
  ['subhead', 'Sub-heading', 300, 2],
  ['cta_label', 'Header button', 40, 1],
  ['empty_text', 'When no offer is on', 200, 2],
]
export function SaleOffersEdit({ block, onUpdate }) {
  return (
    <>
      {SALE_OFFERS_TEXTS.map(([key, label, max, rows]) => (
        <Field key={key} label={label}>
          {rows > 1
            ? <Textarea value={block[key] || ''} onChange={(v) => onUpdate({ [key]: v })} maxLength={max} rows={rows} />
            : <Input value={block[key] || ''} onChange={(v) => onUpdate({ [key]: v })} maxLength={max} />}
        </Field>
      ))}
      <p className={HINT}>Each studio picks which of its offers to show in its row below. The offers are edited in Settings &gt; Offers.</p>
    </>
  )
}

export function CorpPromoEdit({ block, onUpdate, uploadMedia, uploading, uploadErr, progress }) {
  const ticks = Array.isArray(block.ticks) ? block.ticks : []
  const setTick = (i, v) => {
    const next = [ticks[0] || '', ticks[1] || '', ticks[2] || '']
    next[i] = v
    onUpdate({ ticks: next })
  }
  return (
    <>
      {CORP_PROMO_TEXTS.slice(0, 4).map(([key, label, max, rows]) => (
        <Field key={key} label={label}>
          {rows > 1
            ? <Textarea value={block[key] || ''} onChange={(v) => onUpdate({ [key]: v })} maxLength={max} rows={rows} />
            : <Input value={block[key] || ''} onChange={(v) => onUpdate({ [key]: v })} maxLength={max} />}
        </Field>
      ))}
      <Field label="What's included" hint="Three ticks on the card. Blank lines are skipped.">
        <div className="space-y-2"><FieldGroup>
          {[0, 1, 2].map((i) => <Input key={i} value={ticks[i] || ''} onChange={(v) => setTick(i, v)} maxLength={120} />)}
        </FieldGroup></div>
      </Field>
      {CORP_PROMO_TEXTS.slice(4).map(([key, label, max, rows]) => (
        <Field key={key} label={label}>
          {rows > 1
            ? <Textarea value={block[key] || ''} onChange={(v) => onUpdate({ [key]: v })} maxLength={max} rows={rows} />
            : <Input value={block[key] || ''} onChange={(v) => onUpdate({ [key]: v })} maxLength={max} />}
        </Field>
      ))}
      {/* CLASSFIRST.1 — the one_class layout: the hero media, the class step, the expect strip. */}
      {uploadMedia && <HeroMediaFields block={block} onUpdate={onUpdate} uploadMedia={uploadMedia} uploading={uploading} uploadErr={uploadErr} progress={progress} posterHint="The still before the video plays; with no video, the picture beside the card. Blank, the page's hero photo is used." />}
      <ClassFirstStepFields block={block} onUpdate={onUpdate} type="corp_promo" />
      <ExpectCardsFields block={block} onUpdate={onUpdate} D={classFirstDefaultsFor('corp_promo')} />
    </>
  )
}

// PAIDTRIAL.1 / PAGES.1 — the page half of the paid trial: its words. The
// plan or product, price, length, product name and picker label are the
// studio rows' (StudioOfferRow); `membershipSource` only says whether to show
// the un1t.online copy fields. Exported for its test (PaidTrialEdit.test.jsx).
export function PaidTrialEdit({ block, onUpdate, membershipSource, uploadMedia, uploading, uploadErr, progress }) {
  const isUn1tOnline = membershipSource === 'un1t_online'
  const ticks = Array.isArray(block.ticks) ? block.ticks : []
  const setTick = (i, v) => {
    const next = [ticks[0] || '', ticks[1] || '', ticks[2] || '']
    next[i] = v
    onUpdate({ ticks: next })
  }
  return (
    <>
      <Field label="Eyebrow" hint="Small line above the heading on the price panel.">
        <Input value={block.eyebrow || ''} onChange={(v) => onUpdate({ eyebrow: v })} maxLength={60} placeholder="14 day reset" />
      </Field>
      {/* A new block starts on Stillorgan's words (the factory does not know the studio). */}
      <p className={HINT}>Check the heading, button and paid messages name this studio&apos;s product.</p>
      <Field label="Heading">
        <Input value={block.heading || ''} onChange={(v) => onUpdate({ heading: v })} maxLength={200} placeholder="The 14 Day Reset" />
      </Field>
      <Field label="Short button label (sticky header)" hint="Used by the sticky header only, which adds its own arrow. e.g. “€39”. Blank uses the full button label.">
        <Input value={block.cta_label_short || ''} onChange={(v) => onUpdate({ cta_label_short: v })} maxLength={24} />
      </Field>
      <Field label="Sub-copy">
        <Textarea value={block.subhead || ''} onChange={(v) => onUpdate({ subhead: v })} maxLength={400} rows={2} />
      </Field>
      <Field label="Sub-copy on a phone" hint="One short line at the top on phones, so the class times fit on the first screen. The full sub-copy shows under the pay button there.">
        <Input value={block.subhead_short || ''} onChange={(v) => onUpdate({ subhead_short: v })} maxLength={60} placeholder={classFirstDefaultsFor('paid_trial').subhead_short} />
      </Field>
      <Field label="What's included" hint="Three ticks on the price panel. Blank lines are skipped.">
        <div className="space-y-2"><FieldGroup>
          <Input value={ticks[0] || ''} onChange={(v) => setTick(0, v)} maxLength={120} placeholder="Unlimited classes for 14 days" />
          <Input value={ticks[1] || ''} onChange={(v) => setTick(1, v)} maxLength={120} placeholder="Every session coach-led" />
          <Input value={ticks[2] || ''} onChange={(v) => setTick(2, v)} maxLength={120} placeholder="Book straight after you pay" />
        </FieldGroup></div>
      </Field>
      <Field label="Button label">
        <Input value={block.cta_label || ''} onChange={(v) => onUpdate({ cta_label: v })} maxLength={40} placeholder="Start my 14 Day Reset" />
      </Field>
      <Field label="Consent checkbox text" hint="Beside the opt-in checkbox. Name the channels (email/SMS/WhatsApp).">
        <Textarea value={block.consent_label || ''} onChange={(v) => onUpdate({ consent_label: v })} maxLength={400} rows={3} />
      </Field>
      <Field label="Paid — title" hint="Shown once the plan is on their account.">
        <Input value={block.done_title || ''} onChange={(v) => onUpdate({ done_title: v })} maxLength={120} placeholder="You're in 🎉" />
      </Field>
      <Field label="Paid — message">
        <Textarea value={block.done_body || ''} onChange={(v) => onUpdate({ done_body: v })} maxLength={400} rows={2} />
      </Field>
      {isUn1tOnline && (
        <Field label="Being confirmed — message" hint="Shown after un1t.online's checkout until the purchase is confirmed (up to about 15 minutes).">
          <Textarea value={block.pending_body || ''} onChange={(v) => onUpdate({ pending_body: v })} maxLength={400} rows={2} />
        </Field>
      )}
      {/* TRIALHAND.1 — paid, but the plan could not be put on the account. */}
      <Field label="Could not be added — message" hint="Shown when the payment is in but the trial could not be added to their account automatically. A person finishes it, and no class is booked until then.">
        <Textarea value={block.review_body || ''} onChange={(v) => onUpdate({ review_body: v })} maxLength={400} rows={3} placeholder={PAID_TRIAL_REVIEW_BODY} />
      </Field>
      <Field label="Refunded — message" hint="Shown when the team refunded that purchase instead of adding the trial.">
        <Textarea value={block.refunded_body || ''} onChange={(v) => onUpdate({ refunded_body: v })} maxLength={400} rows={2} placeholder={PAID_TRIAL_REFUNDED_BODY} />
      </Field>
      <Field label="Already had a trial — message" hint="Shown when the buyer's email has had a trial at this studio.">
        <Textarea value={block.trial_used_text || ''} onChange={(v) => onUpdate({ trial_used_text: v })} maxLength={500} rows={3} />
      </Field>
      <Field label="Already a member — message" hint="Shown when the buyer is already an active member.">
        <Textarea value={block.active_member_text || ''} onChange={(v) => onUpdate({ active_member_text: v })} maxLength={500} rows={3} />
      </Field>
      <Field label="Help button label">
        <Input value={block.help_cta_label || ''} onChange={(v) => onUpdate({ help_cta_label: v })} maxLength={40} placeholder="I need help" />
      </Field>
      <Field label="Help sent — message" hint="Shown after the buyer taps the help button.">
        <Textarea value={block.help_sent_text || ''} onChange={(v) => onUpdate({ help_sent_text: v })} maxLength={400} rows={2} />
      </Field>
      {/* CLASSFIRST.1 — the one_class layout: the hero media, the class step, the expect strip. */}
      {uploadMedia && <HeroMediaFields block={block} onUpdate={onUpdate} uploadMedia={uploadMedia} uploading={uploading} uploadErr={uploadErr} progress={progress} posterHint="The still before the video plays; with no video, the picture beside the card. Blank, the page's hero photo is used." />}
      <ClassFirstStepFields block={block} onUpdate={onUpdate} type="paid_trial" />
      <ExpectCardsFields block={block} onUpdate={onUpdate} D={classFirstDefaultsFor('paid_trial')} />
      {isUn1tOnline && (
        <>
          <Field
            label="New account email — subject"
            hint="Sent once the purchase is confirmed to a buyer whose un1t.online account we made, before un1t.online's set-password code. Blank uses the default."
          >
            <Input
              value={block.account_email_subject || ''}
              onChange={(v) => onUpdate({ account_email_subject: v })}
              maxLength={200}
              placeholder={PAID_TRIAL_ACCOUNT_EMAIL_DEFAULT.account_email_subject}
            />
          </Field>
          <Field label="New account email — message" hint="Placeholders: {first_name}, {product_name}, {studio_name}.">
            <Textarea
              value={block.account_email_body || ''}
              onChange={(v) => onUpdate({ account_email_body: v })}
              maxLength={1000}
              rows={4}
            />
          </Field>
        </>
      )}
    </>
  )
}

// PAGES.1 — the page half of the free-class funnel: its words. The trial
// plan, price, consult and typed timetable are the studio rows'
// (StudioOfferRow).
function ClassFunnelEdit({ block, onUpdate, publicPath }) {
  return (
    <>
      <Field label="Heading">
        <Input value={block.heading || ''} onChange={(v) => onUpdate({ heading: v })} maxLength={200} placeholder="Your first 3 classes are free" />
      </Field>
      <Field label="Sub-copy" hint="Line under the heading on the details step.">
        <Textarea value={block.subhead || ''} onChange={(v) => onUpdate({ subhead: v })} maxLength={400} rows={2} />
      </Field>
      <Field label="Consent checkbox text" hint="Beside the opt-in checkbox. Keep it explicit for GDPR — name the channels (email/SMS/WhatsApp).">
        <Textarea value={block.consent_label || ''} onChange={(v) => onUpdate({ consent_label: v })} maxLength={400} rows={3} />
      </Field>
      <Field label="Class booked — title">
        <Input value={block.class_done_title || ''} onChange={(v) => onUpdate({ class_done_title: v })} maxLength={120} placeholder="You're being booked in 🎉" />
      </Field>
      <Field label="Class booked — message">
        <Textarea value={block.class_done_body || ''} onChange={(v) => onUpdate({ class_done_body: v })} maxLength={400} rows={2} />
      </Field>
      {/* REGISTRYREAD.1a — shown when the timetable could not be read at the
          moment someone books (the booking is not taken; their details stay
          in the form). Blank keeps the default. */}
      <Field label="Timetable unavailable — message" hint="Shown if we can't check the timetable when someone books. Leave blank for the default.">
        <Textarea value={block.timetable_unavailable_message || ''} onChange={(v) => onUpdate({ timetable_unavailable_message: v })} maxLength={300} rows={2} placeholder={DEFAULT_TIMETABLE_UNAVAILABLE_MESSAGE} />
      </Field>
      <Field label="Button label" hint="On the buttons that scroll to this funnel (page header, sections, footer). Leave blank for the default.">
        <Input value={block.cta_label || ''} onChange={(v) => onUpdate({ cta_label: v })} maxLength={40} placeholder={DEFAULT_CLASS_FUNNEL_CTA_LABEL} />
      </Field>
      <Un1tFunnelCopyFields block={block} onUpdate={onUpdate} />
      <ManualTimetableFields block={block} onUpdate={onUpdate} publicPath={publicPath} />
      <Field label="Consult booked — title">
        <Input value={block.consult_done_title || ''} onChange={(v) => onUpdate({ consult_done_title: v })} maxLength={120} placeholder="You're booked 🎉" />
      </Field>
      <Field label="Consult booked — message">
        <Textarea value={block.consult_done_body || ''} onChange={(v) => onUpdate({ consult_done_body: v })} maxLength={400} rows={2} />
      </Field>
    </>
  )
}

// FIFTYPLUS.1 / PAGES.1 — the page half of the campaign funnel: the coach
// video, poster, words, steps and the three expect cards. The trial plan, the
// class keywords and the tracking are the studio rows' (StudioOfferRow); the
// page's slug stands for the campaign key and its own blocks are its
// sections. Exported for its test (CampaignFunnelEdit.test.jsx).
// CLASSFIRST.1 — the hero media of a one_class page (the coach video, how it
// is framed and starts, the poster), shared by the campaign funnel, the paid
// trial and the corp promo editors. HEROVIDEO.1's choices live here.
function HeroMediaFields({ block, onUpdate, uploadMedia, uploading = {}, uploadErr = {}, progress = {}, posterHint = 'The still before the video plays. Captured from the clip when you upload one; replace it here.' }) {
  const k = (suffix) => `${block.id}-${suffix}`
  // The video's poster: captured from the clip when none was uploaded.
  const onUploadVideo = async (file) => {
    let poster_url = block.poster_url || ''
    if (!poster_url) {
      try {
        const posterFile = await captureVideoPoster(file)
        poster_url = (await uploadMedia({ file: posterFile, kind: 'image', key: k('poster') })) || ''
      } catch { /* a clip the browser cannot decode: no poster */ }
    }
    const video_url = await uploadMedia({ file, kind: 'video', key: k('video'), autoplay: true })
    if (video_url) onUpdate({ video_url, poster_url: poster_url || null })
  }
  // MEDIALIB.1 — an existing clip: the poster stays if there is one, else the
  // poster stored next to the chosen clip (the same shape an upload leaves).
  const onPickVideo = (item) => onUpdate({ video_url: item.url, poster_url: block.poster_url || item.poster_url || null })
  return (
    <>
      <Field label="Coach video" hint="MP4 / WebM, up to 50MB. Loops on the page; browsers only allow sound after a tap, so burn the captions in. Tip: 720p, 20 to 40 seconds.">
        <MediaSlot
          url={block.video_url || ''}
          onClear={() => onUpdate({ video_url: null })}
          onUpload={onUploadVideo}
          onPickExisting={onPickVideo}
          uploading={!!uploading[k('video')] || !!uploading[k('poster')]}
          error={uploadErr[k('video')] || uploadErr[k('poster')]}
          accept="video/mp4,video/webm"
          label="Add video"
          kind="video"
          progress={progress[k('video')]}
        />
      </Field>
      {/* HEROVIDEO.1 — how the hero frames and starts the clip. */}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Video framing" hint="Which part of the clip stays in view when the box crops it. Top keeps the coach's face.">
          <Select aria-label="Video framing" value={block.video_focus || 'top'} onChange={(e) => onUpdate({ video_focus: e.target.value })}>
            <option value="top">Top of the clip</option>
            <option value="center">Centre of the clip</option>
            <option value="bottom">Bottom of the clip</option>
          </Select>
        </Field>
        <Field label="Sound" hint="Sound on starts with sound wherever the browser allows it and falls back to muted with the Tap for sound button.">
          <Select aria-label="Sound" value={block.sound_default || 'on'} onChange={(e) => onUpdate({ sound_default: e.target.value })}>
            <option value="on">Sound on</option>
            <option value="muted">Start muted</option>
          </Select>
        </Field>
      </div>
      <Field label="Poster image" hint={posterHint}>
        <MediaSlot
          url={block.poster_url || ''}
          onClear={() => onUpdate({ poster_url: null })}
          onUpload={async (file) => { const url = await uploadMedia({ file, kind: 'image', key: k('poster') }); if (url) onUpdate({ poster_url: url }) }}
          onPickExisting={(item) => onUpdate({ poster_url: item.url })}
          uploading={!!uploading[k('poster')]}
          error={uploadErr[k('poster')]}
          accept="image/png,image/jpeg,image/webp,image/gif"
          label="Add image"
          kind="image"
        />
      </Field>
    </>
  )
}

// CLASSFIRST.1 — the expect strip under a one_class hero: eyebrow, heading,
// three cards. `D` holds the placeholders (the block type's defaults).
function ExpectCardsFields({ block, onUpdate, D }) {
  const cards = Array.isArray(block.expect_cards) ? block.expect_cards : []
  const setCard = (i, patch) => {
    const next = [0, 1, 2].map((j) => ({ title: '', body: '', ...(cards[j] || {}) }))
    next[i] = { ...next[i], ...patch }
    onUpdate({ expect_cards: next })
  }
  return (
    <>
      <Field label="What to expect — eyebrow"><Input value={block.expect_eyebrow || ''} onChange={(v) => onUpdate({ expect_eyebrow: v })} maxLength={80} placeholder={D.expect_eyebrow} /></Field>
      <Field label="What to expect — heading"><Input value={block.expect_heading || ''} onChange={(v) => onUpdate({ expect_heading: v })} maxLength={200} placeholder={D.expect_heading} /></Field>
      <Field label="What to expect — three cards">
        <div className="space-y-2"><FieldGroup>
          {[0, 1, 2].map((i) => (
            <div key={i} className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-2">
              <Input value={cards[i]?.title || ''} onChange={(v) => setCard(i, { title: v })} maxLength={80} placeholder={`Card ${i + 1} title`} />
              <Input value={cards[i]?.body || ''} onChange={(v) => setCard(i, { body: v })} maxLength={240} placeholder={`Card ${i + 1} text`} />
            </div>
          ))}
        </FieldGroup></div>
      </Field>
    </>
  )
}

// CLASSFIRST.1 — the class step's words on a paid_trial or corp_promo block
// (class-first-copy.js): the pick step, its button, the details step, the
// empty states, the continue-without-a-class button and the done screen's
// class line.
function ClassFirstStepFields({ block, onUpdate, type }) {
  const D = classFirstDefaultsFor(type)
  return (
    <>
      <Field label="Pick a class — title"><Input value={block.pick_title || ''} onChange={(v) => onUpdate({ pick_title: v })} maxLength={120} placeholder={D.pick_title} /></Field>
      <Field label="Pick a class — message"><Input value={block.pick_body || ''} onChange={(v) => onUpdate({ pick_body: v })} maxLength={200} placeholder={D.pick_body} /></Field>
      <Field label="Pick a class — button" hint="{day} is the weekday, {time} the class time."><Input value={block.pick_cta_label || ''} onChange={(v) => onUpdate({ pick_cta_label: v })} maxLength={60} placeholder={D.pick_cta_label} /></Field>
      <Field label="Details step — title"><Input value={block.details_title || ''} onChange={(v) => onUpdate({ details_title: v })} maxLength={120} placeholder={D.details_title} /></Field>
      <Field label="Details step — message"><Input value={block.details_body || ''} onChange={(v) => onUpdate({ details_body: v })} maxLength={200} placeholder={D.details_body} /></Field>
      <Field label="No classes — message" hint="Shown when no class is open to book in the next two weeks; the visitor can still continue."><Textarea value={block.no_classes_text || ''} onChange={(v) => onUpdate({ no_classes_text: v })} maxLength={400} rows={2} placeholder={D.no_classes_text} /></Field>
      <Field label="Timetable unavailable — message"><Textarea value={block.timetable_unavailable_text || ''} onChange={(v) => onUpdate({ timetable_unavailable_text: v })} maxLength={400} rows={2} placeholder={D.timetable_unavailable_text} /></Field>
      <Field label="Continue without a class — button"><Input value={block.skip_class_label || ''} onChange={(v) => onUpdate({ skip_class_label: v })} maxLength={60} placeholder={D.skip_class_label} /></Field>
      <Field label="Done — class line" hint="{class} the class, {day} its day, {time} its start."><Input value={block.done_class_body || ''} onChange={(v) => onUpdate({ done_class_body: v })} maxLength={200} placeholder={D.done_class_body} /></Field>
    </>
  )
}

export function CampaignFunnelEdit({ block, onUpdate, uploadMedia, uploading, uploadErr, progress }) {
  const D = CAMPAIGN_FUNNEL_COPY_DEFAULTS
  return (
    <>
      <HeroMediaFields block={block} onUpdate={onUpdate} uploadMedia={uploadMedia} uploading={uploading} uploadErr={uploadErr} progress={progress} />
      <Field label="Eyebrow"><Input value={block.eyebrow || ''} onChange={(v) => onUpdate({ eyebrow: v })} maxLength={80} placeholder={D.eyebrow} /></Field>
      <Field label="Heading"><Input value={block.heading || ''} onChange={(v) => onUpdate({ heading: v })} maxLength={200} placeholder={D.heading} /></Field>
      <Field label="Sub-copy"><Textarea value={block.subhead || ''} onChange={(v) => onUpdate({ subhead: v })} maxLength={400} rows={2} placeholder={D.subhead} /></Field>
      <Field label="Sound button label"><Input value={block.sound_label || ''} onChange={(v) => onUpdate({ sound_label: v })} maxLength={40} placeholder={D.sound_label} /></Field>
      <Field label="Pick step — title"><Input value={block.pick_title || ''} onChange={(v) => onUpdate({ pick_title: v })} maxLength={120} placeholder={D.pick_title} /></Field>
      <Field label="Pick step — message"><Input value={block.pick_body || ''} onChange={(v) => onUpdate({ pick_body: v })} maxLength={200} placeholder={D.pick_body} /></Field>
      <Field label="Button label" hint="{day} is the weekday, {time} the class time."><Input value={block.cta_label || ''} onChange={(v) => onUpdate({ cta_label: v })} maxLength={60} placeholder={D.cta_label} /></Field>
      <Field label="Reassurance line" hint="Under the button."><Input value={block.reassurance || ''} onChange={(v) => onUpdate({ reassurance: v })} maxLength={120} placeholder={D.reassurance} /></Field>
      <Field label="Details step — title"><Input value={block.details_title || ''} onChange={(v) => onUpdate({ details_title: v })} maxLength={120} placeholder={D.details_title} /></Field>
      <Field label="Details step — message"><Input value={block.details_body || ''} onChange={(v) => onUpdate({ details_body: v })} maxLength={200} placeholder={D.details_body} /></Field>
      <Field label="Consent checkbox text"><Textarea value={block.consent_label || ''} onChange={(v) => onUpdate({ consent_label: v })} maxLength={400} rows={2} /></Field>
      <Field label="Booked — title"><Input value={block.done_title || ''} onChange={(v) => onUpdate({ done_title: v })} maxLength={120} placeholder={D.done_title} /></Field>
      <Field label="Booked — message"><Textarea value={block.done_body || ''} onChange={(v) => onUpdate({ done_body: v })} maxLength={400} rows={2} placeholder={D.done_body} /></Field>
      <Field label="No classes — message" hint="Shown when no class is open to book in the next two weeks."><Textarea value={block.no_classes_text || ''} onChange={(v) => onUpdate({ no_classes_text: v })} maxLength={400} rows={2} placeholder={D.no_classes_text} /></Field>
      <Field label="Not configured — message" hint="Shown at a studio with no trial plan set on its row."><Textarea value={block.not_configured_text || ''} onChange={(v) => onUpdate({ not_configured_text: v })} maxLength={400} rows={2} placeholder={D.not_configured_text} /></Field>
      <Field label="Timetable unavailable — message"><Textarea value={block.timetable_unavailable_text || ''} onChange={(v) => onUpdate({ timetable_unavailable_text: v })} maxLength={400} rows={2} placeholder={D.timetable_unavailable_text} /></Field>
      <ExpectCardsFields block={block} onUpdate={onUpdate} D={{ ...D, expect_cards: CAMPAIGN_FUNNEL_EXPECT_CARDS_DEFAULT }} />
    </>
  )
}

// PAGES.1 — the page half of an offer block: the type's own editor
// (OfferBlockEditor's renderPageHalf for the pinned block; BlockEditPanel for
// any other offer block, whose studio half a save would drop anyway).
export function OfferPageHalf({ block, ...props }) {
  switch (block?.type) {
    case 'paid_trial': return <PaidTrialEdit block={block} {...props} />
    case 'class_funnel': return <ClassFunnelEdit block={block} {...props} />
    case 'campaign_funnel': return <CampaignFunnelEdit block={block} {...props} />
    case 'corp_promo': return <CorpPromoEdit block={block} {...props} />
    case 'sale_offers': return <SaleOffersEdit block={block} {...props} />
    default: return null
  }
}
