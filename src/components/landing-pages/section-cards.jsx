'use client'

// One card per section in the page editor: the header (drag, name, delete) and
// the section's edit panel under it.

import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Trash2, GripVertical, ChevronDown, ChevronRight } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { SQUARE } from '@/components/landing-pages/fields'
import { BLOCK_TYPES } from '@/lib/landing-page-blocks'
import { centsToEuros } from '@/lib/price-format'
import { OfferPageHalf } from '@/components/landing-pages/offer-edits'
import {
  HeroEdit, BookingEdit, EventEdit, LeadFormEdit, PillarsEdit, VideoTestimonialsEdit, GalleryEdit,
  EmbedEdit, StatsEdit, TestimonialEdit, ReviewsEdit,
} from '@/components/landing-pages/section-edits'

const CARD = 'overflow-hidden rounded-xl border border-un1t-border bg-un1t-bg green:rounded-[16px]'

// `onRemove` asks before it removes (the page owns the question, so the window
// is drawn outside the card being dragged).
export function SortableBlockCard({
  block, expanded, onToggleExpand, onRemove, onUpdate,
  availableBookingTypes, availableEvents, unreadable, uploadMedia, uploading, uploadErr, progress,
  membershipSource, publicPath, brandName,
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.id })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    // Hide the original while dragging — DragOverlay shows the
    // floating ghost so the page doesn't have two cards mid-drag.
    opacity: isDragging ? 0 : 1,
  }
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={CARD}
    >
      <div className="flex items-center gap-1 p-2">
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Drag ${labelFor(block.type)}`}
          className="grid h-11 w-9 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-un1t-subtle hover:text-un1t-text active:cursor-grabbing"
          title="Drag to reorder"
        >
          <GripVertical size={18} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left"
        >
          {expanded ? <ChevronDown size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" /> : <ChevronRight size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />}
          <span className="shrink-0 text-[15px] font-semibold text-un1t-text">{labelFor(block.type)}</span>
          <span className="truncate text-sm text-un1t-subtle">{summaryFor(block)}</span>
        </button>
        <Button size="icon" variant="ghost" className={SQUARE} icon={Trash2} onClick={onRemove} aria-label="Delete section" title="Delete section" />
      </div>
      {expanded && (
        <div className="space-y-4 border-t border-un1t-border p-4">
          <BlockEditPanel
            block={block}
            onUpdate={onUpdate}
            availableBookingTypes={availableBookingTypes}
            availableEvents={availableEvents}
            unreadable={unreadable}
            brandName={brandName}
            uploadMedia={uploadMedia}
            uploading={uploading}
            uploadErr={uploadErr}
            progress={progress}
            membershipSource={membershipSource}
            publicPath={publicPath}
          />
        </div>
      )}
    </div>
  )
}

// PAGES.1 — the page's offer block in page mode: no drag handle, no delete,
// a "Pinned" label beside the type's label; its body is OfferBlockEditor.
export function PinnedOfferCard({ block, expanded, onToggleExpand, children }) {
  return (
    <div className={CARD}>
      <div className="flex items-center gap-1 p-2">
        <button type="button" onClick={onToggleExpand} aria-expanded={expanded} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 px-2 text-left">
          {expanded ? <ChevronDown size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" /> : <ChevronRight size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />}
          <span className="shrink-0 text-[15px] font-semibold text-un1t-text">{labelFor(block.type)}</span>
          <Tag>Pinned</Tag>
        </button>
      </div>
      {expanded && <div className="space-y-4 border-t border-un1t-border p-4">{children}</div>}
    </div>
  )
}

export function labelFor(type) {
  return BLOCK_TYPES.find((t) => t.type === type)?.label || type
}

// A half-typed address is not a URL yet: show it as typed.
function embedHost(url) {
  if (!url) return 'no URL'
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}

function summaryFor(block) {
  switch (block.type) {
    case 'hero':        return block.headline || ''
    case 'booking':     return block.slug ? `slug: ${block.slug}` : ''
    case 'event':       return block.slug ? `event: ${block.slug}` : 'no event'
    case 'lead_form':   return block.heading || 'Waitlist'
    case 'class_funnel': {
      let base = block.consult_slug ? `consult: ${block.consult_slug}` : 'no consult upsell'
      if (block.trial_membership_id) base = `${base} · trial set`
      if (Number(block.price_cents) > 0) base = `${base} · €${centsToEuros(block.price_cents)}`
      return base
    }
    case 'pillars':     return `${(block.items || []).length} items`
    case 'gallery':     return `${(block.items || []).length} photo${(block.items || []).length === 1 ? '' : 's'}`
    case 'embed':       return embedHost(block.url)
    case 'stats':       return `${(block.items || []).length} stats`
    case 'testimonial': return block.author || ''
    case 'reviews':     return block.title || ''
    case 'video_testimonials': {
      const n = (block.items || []).filter((it) => it && it.video_url).length
      return `${n} video${n === 1 ? '' : 's'}`
    }
    case 'campaign_funnel': return `/${block.campaign || '?'} · ${block.trial_membership_id && block.trial_plan_code ? 'trial set' : 'NO TRIAL SET'}`
    default:            return ''
  }
}

function BlockEditPanel(props) {
  switch (props.block.type) {
    case 'hero':        return <HeroEdit        {...props} />
    case 'booking':     return <BookingEdit     {...props} />
    case 'event':       return <EventEdit       {...props} />
    case 'lead_form':   return <LeadFormEdit    {...props} />
    case 'class_funnel':
    case 'paid_trial':
    case 'campaign_funnel':
    case 'corp_promo':
    case 'sale_offers': return <OfferPageHalf   {...props} />
    case 'pillars':     return <PillarsEdit     {...props} />
    case 'gallery':     return <GalleryEdit     {...props} />
    case 'embed':       return <EmbedEdit       {...props} />
    case 'stats':       return <StatsEdit       {...props} />
    case 'testimonial': return <TestimonialEdit {...props} />
    case 'reviews':     return <ReviewsEdit     {...props} />
    case 'video_testimonials': return <VideoTestimonialsEdit {...props} />
    default:            return <div className="text-sm text-tone-rose-ink">Unknown block type: {props.block.type}</div>
  }
}
