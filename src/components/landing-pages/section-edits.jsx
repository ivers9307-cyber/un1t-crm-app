'use client'

// The edit panels of a landing page's own sections, one per block type (the
// offer types are in offer-edits.jsx). Each takes the block and onUpdate(patch).

import { useState } from 'react'
import { captureVideoPoster } from '@/lib/landing-media-upload'
import MediaPicker from '@/components/landing-page/MediaPicker'
import { Loader2, ImagePlus, Trash2, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Plus } from 'lucide-react'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { OFFER_DEFAULT } from '@/lib/landing-page-blocks'
import {
  Field, FieldGroup, HINT, Input, ITEM, Select, SQUARE, Textarea, TICK, TOUCH,
} from '@/components/landing-pages/fields'
import MediaSlot from '@/components/landing-pages/MediaSlot'

const DASHED = 'rounded-lg border border-dashed border-un1t-muted bg-un1t-bg text-center text-sm text-un1t-subtle hover:border-un1t-accent hover:text-un1t-text'
const ITEM_TITLE = 'text-sm font-semibold text-un1t-text'

// Move up, move down and remove, for one item of a list inside a section.
function ItemButtons({ index, count, onMove, onRemove, removeTitle }) {
  return (
    <div className="flex items-center gap-1">
      <Button size="icon" variant="ghost" className={SQUARE} icon={ArrowUp} disabled={index === 0} onClick={() => onMove(index, -1)} title="Move up" aria-label="Move up" />
      <Button size="icon" variant="ghost" className={SQUARE} icon={ArrowDown} disabled={index === count - 1} onClick={() => onMove(index, 1)} title="Move down" aria-label="Move down" />
      <Button size="icon" variant="ghost" className={SQUARE} icon={Trash2} onClick={() => onRemove(index)} title={removeTitle} aria-label={removeTitle} />
    </div>
  )
}

export function HeroEdit({ block, onUpdate, uploadMedia, uploading, uploadErr, progress }) {
  const k = (suffix) => `${block.id}-${suffix}`
  return (
    <>
      <Field label="Eyebrow" hint='Small uppercase line above the headline.'>
        <Input value={block.eyebrow || ''} onChange={(v) => onUpdate({ eyebrow: v })} maxLength={200} />
      </Field>
      <Field label="Headline (line 1)">
        <Input value={block.headline || ''} onChange={(v) => onUpdate({ headline: v })} maxLength={400} />
      </Field>
      <Field label="Headline (line 2)" hint="Renders in muted white for contrast.">
        <Input value={block.subhead || ''} onChange={(v) => onUpdate({ subhead: v })} maxLength={400} />
      </Field>
      <Field label="Subtext" hint="Paragraph under the headline.">
        <Textarea value={block.subtext || ''} onChange={(v) => onUpdate({ subtext: v })} maxLength={2000} rows={3} />
      </Field>
      <Field label="Background image" hint="PNG / JPEG / WebP — large images are auto-optimized on upload. Replaces the dark gradient. The video below takes precedence; the image then becomes its poster (still frame while video loads).">
        <MediaSlot
          url={block.image_url || ''}
          onClear={() => onUpdate({ image_url: null })}
          onUpload={async (file) => { const url = await uploadMedia({ file, kind: 'image', key: k('image') }); if (url) onUpdate({ image_url: url }) }}
          onPickExisting={(item) => onUpdate({ image_url: item.url })}
          uploading={!!uploading[k('image')]}
          error={uploadErr[k('image')]}
          accept="image/png,image/jpeg,image/webp,image/gif"
          label="Add image"
          kind="image"
        />
      </Field>
      <Field label="Background video" hint="MP4 / WebM / MOV, ≤ 50MB — autoplays muted on loop, so keep it short (compressed automatically where supported). Tip: 720p, 5-15 seconds.">
        <MediaSlot
          url={block.video_url || ''}
          onClear={() => onUpdate({ video_url: null })}
          onUpload={async (file) => { const url = await uploadMedia({ file, kind: 'video', key: k('video') }); if (url) onUpdate({ video_url: url }) }}
          onPickExisting={(item) => onUpdate({ video_url: item.url })}
          uploading={!!uploading[k('video')]}
          error={uploadErr[k('video')]}
          accept="video/mp4,video/webm"
          label="Add video"
          kind="video"
          progress={progress[k('video')]}
        />
      </Field>
    </>
  )
}

export function BookingEdit({ block, onUpdate, availableBookingTypes, unreadable = {} }) {
  const none = unreadable.bookingTypes
    ? 'We couldn’t load the booking types, so you can’t pick from the list. Reload the page to try again.'
    : 'No active booking types found. Create one under Bookings → Booking types first.'
  return (
    <Field label="Booking type" hint={availableBookingTypes.length === 0 ? none : 'Pick the booking type whose form embeds.'}>
      {availableBookingTypes.length > 0 ? (
        <Select
          value={block.slug || ''}
          onChange={(e) => onUpdate({ slug: e.target.value })}
        >
          <option value="">— Pick a booking type —</option>
          {availableBookingTypes.map((bt) => (
            <option key={bt.id} value={bt.slug}>{bt.name} ({bt.slug})</option>
          ))}
          {block.slug && !availableBookingTypes.some((bt) => bt.slug === block.slug) && (
            <option value={block.slug}>{block.slug} (no longer active)</option>
          )}
        </Select>
      ) : (
        <Input value={block.slug || ''} onChange={(v) => onUpdate({ slug: v })} maxLength={200} placeholder="consultation" />
      )}
    </Field>
  )
}

export function EventEdit({ block, onUpdate, availableEvents, unreadable = {}, brandName = '' }) {
  const events = availableEvents || []
  const none = unreadable.events
    ? 'We couldn’t load the events, so you can’t pick from the list. Reload the page to try again.'
    : 'No active events at this studio. Create one under Events first.'
  const origin = (typeof window !== 'undefined' && window.location?.origin) || 'https://un1tdublin.com'
  const snippet = block.slug
    ? `<iframe src="${origin}/embed/event/${block.slug}" width="100%" height="900" style="border:0;max-width:760px" loading="lazy" title="${escapeAttr(brandName ? `${brandName} event signup` : 'Event signup')}"></iframe>`
    : ''
  return (
    <>
      <Field label="Event" hint={events.length === 0 ? none : "Which event's signup form to embed on this page."}>
        {events.length > 0 ? (
          <Select
            value={block.slug || ''}
            onChange={(e) => onUpdate({ slug: e.target.value })}
          >
            <option value="">— Pick an event —</option>
            {events.map((ev) => (
              <option key={ev.slug} value={ev.slug}>{ev.name}</option>
            ))}
            {block.slug && !events.some((ev) => ev.slug === block.slug) && (
              <option value={block.slug}>{block.slug} (no longer active)</option>
            )}
          </Select>
        ) : (
          <Input value={block.slug || ''} onChange={(v) => onUpdate({ slug: v })} maxLength={200} placeholder="event-slug" />
        )}
      </Field>
      <Field label="Heading" hint="Optional title shown above the signup form.">
        <Input value={block.title || ''} onChange={(v) => onUpdate({ title: v })} maxLength={200} placeholder="Sign up" />
      </Field>
      {block.slug && (
        <Field label="Embed on another website" hint="Paste this into any external site (WordPress, Squarespace, a partner page) to show this event's signup form there.">
          <textarea
            readOnly
            value={snippet}
            onFocus={(e) => e.target.select()}
            rows={3}
            aria-label="Embed on another website"
            className={`${INPUT} w-full font-mono`}
          />
        </Field>
      )}
    </>
  )
}

export function LeadFormEdit({ block, onUpdate }) {
  // The offer group is nested, and updateBlock() shallow-merges the
  // patch into the block — so every offer edit must spread the whole
  // current group or it would drop the other fields.
  const offer = (block.offer && typeof block.offer === 'object' && !Array.isArray(block.offer)) ? block.offer : {}
  const setOffer = (patch) => onUpdate({ offer: { ...offer, ...patch } })
  const ticks = Array.isArray(offer.ticks) ? offer.ticks : []
  const setTick = (i, v) => {
    const next = [ticks[0] || '', ticks[1] || '', ticks[2] || '']
    next[i] = v
    setOffer({ ticks: next })
  }
  return (
    <>
      <Field label="Heading">
        <Input value={block.heading || ''} onChange={(v) => onUpdate({ heading: v })} maxLength={200} placeholder="Keep me posted" />
      </Field>
      <Field label="Sub-copy" hint="Paragraph under the heading.">
        <Textarea value={block.subtext || ''} onChange={(v) => onUpdate({ subtext: v })} maxLength={600} rows={3} />
      </Field>
      <Field label="Button label">
        <Input value={block.button_label || ''} onChange={(v) => onUpdate({ button_label: v })} maxLength={60} placeholder="Keep me posted" />
      </Field>
      <Field label="Success message" hint="Shown after a successful submit.">
        <Textarea value={block.success_message || ''} onChange={(v) => onUpdate({ success_message: v })} maxLength={300} rows={2} />
      </Field>
      <Field label="Consent checkbox text" hint="Shown beside the opt-in checkbox. Keep it explicit for GDPR — name the channels (email/SMS/WhatsApp).">
        <Textarea value={block.consent_label || ''} onChange={(v) => onUpdate({ consent_label: v })} maxLength={400} rows={3} />
      </Field>
      <Field
        label="Panel beside the offer"
        hint="Only applies while the offer below is on. The class-funnel button needs that funnel shown on this page; if it is hidden, the form stays."
      >
        <Select
          value={block.second_path === 'class_funnel' ? 'class_funnel' : 'form'}
          onChange={(e) => onUpdate({ second_path: e.target.value })}
        >
          <option value="form">This form (heading, sub-copy, button)</option>
          <option value="class_funnel">Button to the class booking funnel (heading and sub-copy still show)</option>
        </Select>
      </Field>

      <div className="mt-2 border-t border-un1t-border pt-4">
        <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 py-1">
          <input
            type="checkbox"
            checked={offer.enabled === true}
            onChange={(e) => setOffer(
              // Seed the defaults on the way ON, so a block saved
              // before this group existed doesn't open a blank panel.
              // The operator's own values win over the defaults, and
              // turning it OFF keeps their copy for next time.
              e.target.checked ? { ...OFFER_DEFAULT(), ...offer, enabled: true } : { enabled: false }
            )}
            className={TICK}
          />
          <span>
            <span className="block text-sm font-medium text-un1t-text">Show a membership offer beside this form</span>
            <span className={`mt-0.5 block ${HINT}`}>Adds a price panel to the left of the form and points the hero&apos;s main button at it. Untick when the offer closes and the section goes back to the form on its own.</span>
          </span>
        </label>
      </div>

      {offer.enabled === true && (
        <>
          <Field label="Section eyebrow">
            <Input value={offer.section_eyebrow || ''} onChange={(v) => setOffer({ section_eyebrow: v })} maxLength={60} placeholder="Two ways in" />
          </Field>
          <Field label="Section heading" hint="Line breaks are kept exactly as you type them.">
            <Textarea value={offer.section_heading || ''} onChange={(v) => setOffer({ section_heading: v })} maxLength={200} rows={2} placeholder={'Fix your rate\nbefore we open'} />
          </Field>
          <Field label="Offer label">
            <Input value={offer.eyebrow || ''} onChange={(v) => setOffer({ eyebrow: v })} maxLength={60} placeholder="Foundation membership" />
          </Field>
          <Field label="Price">
            <Input value={offer.price || ''} onChange={(v) => setOffer({ price: v })} maxLength={20} placeholder="€189" />
          </Field>
          <Field label="Struck-out price" hint="Shown with a red line through it, left of the price. Leave empty for no strike.">
            <Input value={offer.was_price || ''} onChange={(v) => setOffer({ was_price: v })} maxLength={20} placeholder="€219" />
          </Field>
          <Field label="Struck-out price, spoken" hint="Screen readers only. A struck price on its own is heard as “it used to be €219”, so say which way it goes.">
            <Input value={offer.was_price_note || ''} onChange={(v) => setOffer({ was_price_note: v })} maxLength={120} placeholder="a month from 19 September" />
          </Field>
          <Field label="Price caption" hint="Line breaks are kept exactly as you type them.">
            <Textarea value={offer.unit || ''} onChange={(v) => setOffer({ unit: v })} maxLength={80} rows={2} placeholder={'per month\nfixed for life'} />
          </Field>
          <Field label="Deadline chip" hint="Small pill in the corner of the panel. Leave empty to hide it.">
            <Input value={offer.deadline || ''} onChange={(v) => setOffer({ deadline: v })} maxLength={60} placeholder="Offer ends 19 September" />
          </Field>
          <Field label="What's included — line 1">
            <Input value={ticks[0] || ''} onChange={(v) => setTick(0, v)} maxLength={120} placeholder="Unlimited classes, full access from day one" />
          </Field>
          <Field label="What's included — line 2">
            <Input value={ticks[1] || ''} onChange={(v) => setTick(1, v)} maxLength={120} placeholder="Your rate never rises while your membership stays active" />
          </Field>
          <Field label="What's included — line 3">
            <Input value={ticks[2] || ''} onChange={(v) => setTick(2, v)} maxLength={120} placeholder="Pay today, next payment October" />
          </Field>
          <Field label="Offer button label">
            <Input value={offer.cta_label || ''} onChange={(v) => setOffer({ cta_label: v })} maxLength={60} placeholder="Claim your rate" />
          </Field>
          <Field label="Offer button label — short" hint="Used by the sticky header only, where a long label gets cut off on phones. Leave empty to reuse the full label.">
            <Input value={offer.cta_label_short || ''} onChange={(v) => setOffer({ cta_label_short: v })} maxLength={30} placeholder="Foundation Offer" />
          </Field>
          <Field label="Offer button link" hint="Where the button sends people to pay. Leave empty and the button is hidden rather than dead.">
            <Input value={offer.cta_url || ''} onChange={(v) => setOffer({ cta_url: v })} maxLength={500} placeholder="https://hatchstreet.un1t.online/#join" />
          </Field>
        </>
      )}
    </>
  )
}

export function PillarsEdit({ block, onUpdate, uploadMedia, uploading, uploadErr }) {
  const items = Array.isArray(block.items) ? block.items : []
  const setItem = (i, patch) => onUpdate({ items: items.map((x, j) => j === i ? { ...x, ...patch } : x) })
  const addItem = () => onUpdate({ items: [...items, { number: '', title: '', body: '', photo_url: null }] })
  const removeItem = (i) => onUpdate({ items: items.filter((_, j) => j !== i) })
  const move = (i, dir) => {
    const j = i + dir
    if (j < 0 || j >= items.length) return
    const next = [...items]
    ;[next[i], next[j]] = [next[j], next[i]]
    onUpdate({ items: next })
  }
  return (
    <>
      {items.slice(0, 6).map((p, i) => {
        const k = (suffix) => `${block.id}-pillar-${i}-${suffix}`
        return (
          <div key={i} className={ITEM}>
            <div className="flex items-center justify-between gap-2">
              <div className={ITEM_TITLE}>Pillar {i + 1}</div>
              <ItemButtons index={i} count={items.length} onMove={move} onRemove={removeItem} removeTitle="Remove pillar" />
            </div>
            <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-[80px_minmax(0,1fr)]">
              <Input value={p.number || ''} onChange={(v) => setItem(i, { number: v })} maxLength={20} placeholder={`0${i + 1}`} />
              <div className="space-y-2">
                <Input value={p.title || ''} onChange={(v) => setItem(i, { title: v })} maxLength={200} placeholder="Title" />
                <Textarea value={p.body || ''} onChange={(v) => setItem(i, { body: v })} maxLength={1000} rows={2} placeholder="Description" />
              </div>
            </div>
            <div>
              <p className={`mb-2 ${HINT}`}>Optional photo above this pillar</p>
              <MediaSlot
                url={p.photo_url || ''}
                onClear={() => setItem(i, { photo_url: null })}
                onUpload={async (file) => { const url = await uploadMedia({ file, kind: 'image', key: k('photo') }); if (url) setItem(i, { photo_url: url }) }}
                onPickExisting={(item) => setItem(i, { photo_url: item.url })}
                uploading={!!uploading[k('photo')]}
                error={uploadErr[k('photo')]}
                accept="image/png,image/jpeg,image/webp,image/gif"
                label="Add photo"
                kind="image"
              />
            </div>
          </div>
        )
      })}
      {items.length < 6 && (
        <Button size="sm" variant="secondary" className={TOUCH} icon={Plus} onClick={addItem}>Add pillar</Button>
      )}
    </>
  )
}

export function VideoTestimonialsEdit({ block, onUpdate, uploadMedia, uploading, uploadErr, progress }) {
  const items = Array.isArray(block.items) ? block.items : []
  const setItem = (i, patch) => onUpdate({ items: items.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
  const addItem = () => onUpdate({ items: [...items, { video_url: '', poster_url: '', name: '' }] })
  const removeItem = (i) => onUpdate({ items: items.filter((_, j) => j !== i) })
  const move = (i, dir) => {
    const j = i + dir
    if (j < 0 || j >= items.length) return
    const next = [...items]
    ;[next[i], next[j]] = [next[j], next[i]]
    onUpdate({ items: next })
  }

  // On clip upload: capture the poster from the LOCAL file first (no
  // CORS), upload it via the image path, then upload the video. Store
  // both URLs on the item. A failed poster capture is non-fatal — the
  // clip still saves and the tile falls back to a placeholder.
  const onUploadClip = async (i, file, posterKey, videoKey) => {
    const posterFile = await captureVideoPoster(file)
    let poster_url = ''
    if (posterFile) {
      poster_url = (await uploadMedia({ file: posterFile, kind: 'image', key: posterKey })) || ''
    }
    // Testimonial clips are tap-to-play (poster shown until tapped), so a larger
    // stored file is fine — only the visitor who taps one downloads it.
    const video_url = await uploadMedia({ file, kind: 'video', key: videoKey, autoplay: false })
    if (video_url) setItem(i, { video_url, poster_url })
  }

  return (
    <>
      <Field label="Section heading">
        <Input value={block.title || ''} onChange={(v) => onUpdate({ title: v })} maxLength={200} placeholder="Hear from our members" />
      </Field>
      {items.slice(0, 3).map((it, i) => {
        const posterKey = `${block.id}-vt-${i}-poster`
        const videoKey = `${block.id}-vt-${i}-video`
        return (
          <div key={i} className={ITEM}>
            <div className="flex items-center justify-between gap-2">
              <div className={ITEM_TITLE}>Video {i + 1}</div>
              <ItemButtons index={i} count={items.length} onMove={move} onRemove={removeItem} removeTitle="Remove video" />
            </div>
            <MediaSlot
              url={it.video_url || ''}
              onClear={() => setItem(i, { video_url: '', poster_url: '' })}
              onUpload={(file) => onUploadClip(i, file, posterKey, videoKey)}
              onPickExisting={(item) => setItem(i, { video_url: item.url, poster_url: item.poster_url || '' })}
              uploading={!!uploading[videoKey] || !!uploading[posterKey]}
              error={uploadErr[videoKey] || uploadErr[posterKey]}
              accept="video/mp4,video/webm"
              label="Add video"
              kind="video"
              progress={progress[videoKey]}
            />
            <Input value={it.name || ''} onChange={(v) => setItem(i, { name: v })} maxLength={120} placeholder="Member name (e.g. Sarah)" />
          </div>
        )
      })}
      {items.length < 3 && (
        <Button size="sm" variant="secondary" className={TOUCH} icon={Plus} onClick={addItem}>Add video</Button>
      )}
      <p className={HINT}>MP4 / WebM / MOV, up to 200MB each — large clips are compressed automatically where your browser supports it. Portrait clips work best. We grab the first frame as the still image automatically. Tip: 720p, 15–30 seconds.</p>
    </>
  )
}

export function GalleryEdit({ block, onUpdate, uploadMedia, uploading, uploadErr }) {
  const items = Array.isArray(block.items) ? block.items : []
  const setItem = (i, patch) => onUpdate({ items: items.map((x, j) => j === i ? { ...x, ...patch } : x) })
  const removeItem = (i) => onUpdate({ items: items.filter((_, j) => j !== i) })
  const move = (i, dir) => {
    const j = i + dir
    if (j < 0 || j >= items.length) return
    const next = [...items]
    ;[next[i], next[j]] = [next[j], next[i]]
    onUpdate({ items: next })
  }
  const addPhoto = async (file) => {
    const url = await uploadMedia({ file, kind: 'image', key: `${block.id}-gallery` })
    if (url) onUpdate({ items: [...items, { url, alt: '', caption: '' }] })
  }
  const addExisting = (item) => onUpdate({ items: [...items, { url: item.url, alt: '', caption: '' }] })
  const [picking, setPicking] = useState(false)
  const k = `${block.id}-gallery`
  return (
    <>
      <Field label="Section heading">
        <Input value={block.title || ''} onChange={(v) => onUpdate({ title: v })} maxLength={200} placeholder="Inside the studio" />
      </Field>
      <Field label={`Photos (${items.length}/24)`} hint="PNG/JPEG/WebP — auto-optimized on upload. Choose existing reuses a photo already uploaded for your pages.">
        <FieldGroup>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {items.map((g, i) => (
            <div key={i} className="overflow-hidden rounded-lg bg-un1t-surface">
              { }
              <img src={g.url} alt={g.alt || ''} className="w-full aspect-square object-cover" />
              <div className="space-y-2 p-2">
                <input
                  type="text"
                  value={g.caption || ''}
                  onChange={(e) => setItem(i, { caption: e.target.value })}
                  placeholder="Caption (optional)"
                  aria-label={`Caption for photo ${i + 1}`}
                  maxLength={400}
                  className={`${INPUT} w-full`}
                />
                <input
                  type="text"
                  value={g.alt || ''}
                  onChange={(e) => setItem(i, { alt: e.target.value })}
                  placeholder="Alt text (a11y)"
                  aria-label={`Alt text for photo ${i + 1}`}
                  maxLength={400}
                  className={`${INPUT} w-full`}
                />
              </div>
              <div className="flex justify-between px-1 pb-1">
                <Button size="icon" variant="ghost" className={SQUARE} icon={ArrowLeft} onClick={() => move(i, -1)} disabled={i === 0} title="Move left" aria-label="Move left" />
                <Button size="icon" variant="ghost" className={SQUARE} icon={ArrowRight} onClick={() => move(i, 1)} disabled={i === items.length - 1} title="Move right" aria-label="Move right" />
                <Button size="icon" variant="ghost" className={SQUARE} icon={Trash2} onClick={() => removeItem(i)} title="Remove photo" aria-label="Remove photo" />
              </div>
            </div>
          ))}
          {items.length < 24 && (
            <label className={`flex aspect-square cursor-pointer flex-col items-center justify-center gap-2 p-2 focus-within:ring-2 focus-within:ring-un1t-accent ${DASHED} ${uploading[k] ? 'pointer-events-none opacity-50' : ''}`}>
              {uploading[k] ? <Loader2 size={20} className="animate-spin" /> : <ImagePlus size={20} />}
              <span>{uploading[k] ? 'Uploading…' : 'Add photo'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) addPhoto(f); e.target.value = '' }}
              />
            </label>
          )}
          {items.length < 24 && (
            <button
              type="button"
              onClick={() => setPicking(true)}
              className={`flex aspect-square flex-col items-center justify-center gap-2 p-2 ${DASHED}`}
            >
              <ImagePlus size={20} />
              <span>Choose existing</span>
            </button>
          )}
        </div>
        <MediaPicker open={picking} kind="image" onClose={() => setPicking(false)} onPick={addExisting} />
        {uploadErr[k] && <p role="alert" className="mt-2 text-sm text-tone-rose-ink">{uploadErr[k]}</p>}
        </FieldGroup>
      </Field>
    </>
  )
}

export function EmbedEdit({ block, onUpdate }) {
  return (
    <>
      <Field label="Section heading">
        <Input value={block.title || ''} onChange={(v) => onUpdate({ title: v })} maxLength={200} placeholder="See it in motion" />
      </Field>
      <Field label="YouTube or Instagram URL" hint="Examples: https://youtu.be/abc123, https://www.instagram.com/reel/xyz/">
        <Input value={block.url || ''} onChange={(v) => onUpdate({ url: v })} maxLength={2000} placeholder="https://" />
      </Field>
      <Field label="Caption (optional)" hint="Small text under the embed.">
        <Input value={block.caption || ''} onChange={(v) => onUpdate({ caption: v })} maxLength={400} />
      </Field>
    </>
  )
}

export function StatsEdit({ block, onUpdate }) {
  const items = Array.isArray(block.items) ? block.items : []
  const setItem = (i, patch) => onUpdate({ items: items.map((x, j) => j === i ? { ...x, ...patch } : x) })
  const addItem = () => onUpdate({ items: [...items, { number: '', label: '' }] })
  const removeItem = (i) => onUpdate({ items: items.filter((_, j) => j !== i) })
  const move = (i, dir) => {
    const j = i + dir
    if (j < 0 || j >= items.length) return
    const next = [...items]
    ;[next[i], next[j]] = [next[j], next[i]]
    onUpdate({ items: next })
  }
  return (
    <>
      {items.slice(0, 6).map((s, i) => (
        <div key={i} className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2 max-md:border-b max-md:border-un1t-border max-md:pb-2 md:grid-cols-[120px_minmax(0,1fr)_auto] md:gap-3">
          <Input value={s.number || ''} onChange={(v) => setItem(i, { number: v })} maxLength={20} placeholder="200+" />
          <Input value={s.label || ''} onChange={(v) => setItem(i, { label: v })} maxLength={200} placeholder="Label" />
          <ItemButtons index={i} count={items.length} onMove={move} onRemove={removeItem} removeTitle="Remove stat" />
        </div>
      ))}
      {items.length < 6 && (
        <Button size="sm" variant="secondary" className={TOUCH} icon={Plus} onClick={addItem}>Add stat</Button>
      )}
    </>
  )
}

export function TestimonialEdit({ block, onUpdate }) {
  return (
    <>
      <Field label="Quote">
        <Textarea value={block.quote || ''} onChange={(v) => onUpdate({ quote: v })} maxLength={2000} rows={3} placeholder="Member quote" />
      </Field>
      <Field label="Author" hint='How the quote is attributed.'>
        <Input value={block.author || ''} onChange={(v) => onUpdate({ author: v })} maxLength={200} placeholder="Member, joined 2024" />
      </Field>
    </>
  )
}

export function ReviewsEdit({ block, onUpdate }) {
  return (
    <>
      <Field label="Heading">
        <Input value={block.title || ''} onChange={(v) => onUpdate({ title: v })} maxLength={200} placeholder="What our members say" />
      </Field>
      <Field label="Minimum star rating to show">
        <Select
          value={block.min_rating ?? 4}
          onChange={(e) => onUpdate({ min_rating: Number(e.target.value) })}
        >
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>{n}★ and up</option>
          ))}
        </Select>
      </Field>
      <Field label="Marquee speed">
        <Select
          value={block.speed || 'normal'}
          onChange={(e) => onUpdate({ speed: e.target.value })}
        >
          <option value="slow">Slow</option>
          <option value="normal">Normal</option>
          <option value="fast">Fast</option>
        </Select>
      </Field>
      <p className={HINT}>
        Reviews are curated per location — the marquee shows the stored Google
        reviews that match the minimum rating above.
      </p>
    </>
  )
}

// W1.S1b — the embed snippet is HTML an operator pastes elsewhere; the brand
// is operator text, so it is attribute-escaped.
function escapeAttr(v) {
  return String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}
