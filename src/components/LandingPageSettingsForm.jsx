'use client'

// LandingPageSettingsForm — the block-based editor of one landing page (a
// landing_pages row, PAGES.1), at /settings/landing-page/<id>. Every page, a
// studio page (kind 'studio') included, is edited here.
//
// Structure:
//   - blocks state (array of { id, type, ...content }), seeded from
//     page.blocks; the logo and Instagram fields seed from page.chrome
//   - DndContext + SortableContext wraps the list so blocks can be
//     dragged into any order
//   - Each block renders inside a SortableBlockCard with: drag
//     handle, type label, collapse/expand toggle, delete button,
//     and a per-type BlockEditPanel for the content fields
//   - "+ Add section" button at the bottom opens a picker over
//     BLOCK_TYPES (never an offer type); clicking a type appends a block
//   - The page's offer block is pinned (no drag, move, copy or delete) and
//     edited through OfferBlockEditor: the page half here, each studio's half
//     in its StudioOfferRow (its own Save). On a campaign page it is
//     blocks[0]; on a studio page it stays wherever it sits (mig 792 kept each
//     studio's own order), and a save never moves it.
//   - Save = PUT /api/landing-pages/<id> with pageSaveBody's { title, blocks,
//     chrome }: the stored chrome with the form's fields over it, never
//     was_live, and on a studio page the un1t.online terms copy as
//     chrome.un1t_terms (PageHeaderCard edits it).
//   - The preview iframe is /<slug>?edit=1 (&studio=<path> for a chosen
//     studio on an all-studios page). With canEdit false every control is
//     disabled and there is no Save.
//
// Adding a new block type: register in src/lib/landing-page-blocks.js,
// add a case to BlockEditPanel below, and a renderer to
// src/components/landing-page/BlockRenderers.jsx.

import { useState, useMemo, useRef, useEffect, useCallback } from 'react'
import { uploadLandingMedia } from '@/lib/landing-media-upload'
import {
  DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors,
  closestCenter, DragOverlay,
} from '@dnd-kit/core'
import {
  arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { Save, ExternalLink, GripVertical, Plus, Layers, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui'
import { INPUT, TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { BLOCK_TYPES, blocksOrDefault, newBlockOfType, setByPath, newBlockId } from '@/lib/landing-page-blocks'
import PageHeaderCard from '@/components/landing-pages/PageHeaderCard'
import OfferBlockEditor from '@/components/landing-pages/OfferBlockEditor'
import { OFFER_BLOCK_TYPE, isStudioOwnedPath } from '@/lib/landing-page-offers'
import {
  Field, GROUP, GROUP_HEADING, HINT, Input, Select, SQUARE, TICK, TOUCH,
} from '@/components/landing-pages/fields'
import MediaSlot from '@/components/landing-pages/MediaSlot'
import PreviewStudioBar from '@/components/landing-pages/PreviewStudioBar'
import { OfferPageHalf } from '@/components/landing-pages/offer-edits'
import { SortableBlockCard, PinnedOfferCard, labelFor } from '@/components/landing-pages/section-cards'
import { pageSaveBody, logoWidthForSave, pageEditSnapshot, pageSaveMessage, MIA_PRIORITY_OPTIONS, MIA_NOTE_MAX } from '@/components/landing-pages/page-save'

export { SaleOffersEdit, CorpPromoEdit, PaidTrialEdit, CampaignFunnelEdit } from '@/components/landing-pages/offer-edits'

// PostMessage namespace shared with src/components/landing-page/
// EditModeOverlay.jsx so the iframe and the parent only react to
// each other and ignore the noise from extensions / dev tools.
const MESSAGE_NAMESPACE = 'lp-editor'

// The index of a page's pinned offer block in `list`, -1 when there is none:
// the first block of the offer's block type, which on a campaign page must be
// blocks[0] (`anywhere` false) and on a studio page may sit anywhere.
function pinnedOfferIndex(list, offerBlockType, anywhere) {
  if (!offerBlockType || !Array.isArray(list)) return -1
  if (anywhere) return list.findIndex((b) => b?.type === offerBlockType)
  return list[0]?.type === offerBlockType ? 0 : -1
}

// W1.S1b — `brand` is the studio's resolved brand ({ companyName, shortName },
// getLocationBranding on the server page): new blocks' consent defaults, the
// logo hints and the embed snippet's title name it, never a literal gym.
export default function LandingPageSettingsForm({
  page, studios = [], canEdit = true, availableBookingTypes, availableEvents = [], brand = null,
  // Lists the server could not read ({ bookingTypes, events }): said, never shown as empty.
  unreadable = {},
}) {
  // currentPage follows every answer the API returns (save, rename, publish)
  // so the slug and chrome stay fresh.
  const [currentPage, setCurrentPage] = useState(page)
  const [title, setTitle] = useState(page?.title || '')
  const [terms, setTerms] = useState(() => ({ ...(page?.chrome?.un1t_terms || {}) }))
  const readOnly = !canEdit
  const locationId = page.primary_location_id || null
  const primaryRow = studios.find((s) => s.location_id === page.primary_location_id) || null
  const membershipSource = primaryRow?.membership_source || null
  // The studio's public path, for the free-class funnel's /start/<path> hint.
  const publicPath = primaryRow?.public_path || null
  const pageId = currentPage.id
  const seed = page.chrome || {}

  const brandName = (brand?.companyName || '').trim()
  const wordmarkText = (brand?.shortName || '').trim() || brandName
  // The page previews and links at its own slug. The studio an all-studios
  // page previews as (its public path, '' = the page's own picker) is not
  // page content: never saved, never dirty.
  const [previewStudio, setPreviewStudio] = useState('')
  const previewSrc = `/${currentPage.slug}?edit=1${previewStudio ? `&studio=${encodeURIComponent(previewStudio)}` : ''}`
  const liveUrl = `/${currentPage.slug}`
  // Seed from saved blocks; if none, blocksOrDefault returns the
  // starter set so the form is never blank on first open.
  const [blocks, setBlocks] = useState(() => blocksOrDefault(page.blocks))
  // The page's offer block, pinned (no drag, move, copy or delete; edited
  // through OfferBlockEditor): of the page's own offer type (a none page has
  // none), blocks[0] on a campaign page, wherever it sits on a studio page. A
  // page with an offer and no such block gets a notice instead.
  const offerBlockType = OFFER_BLOCK_TYPE[page.offer_type] || null
  const offerAnywhere = page.kind === 'studio'
  const pinnedIndex = pinnedOfferIndex(blocks, offerBlockType, offerAnywhere)
  const pinnedOffer = pinnedIndex >= 0 ? blocks[pinnedIndex] : null
  const offerMissing = !pinnedOffer && Boolean(offerBlockType)
  const sortableBlocks = useMemo(() => (pinnedIndex >= 0 ? blocks.filter((_, i) => i !== pinnedIndex) : blocks), [blocks, pinnedIndex])
  // The studio rows, kept current by each row's own save (Task 17's preview
  // select reads `enabled` from them).
  const [studioRows, setStudioRows] = useState(studios)
  const onSaveStudio = useCallback((locId, { row }) => {
    setStudioRows((prev) => prev.map((s) => (s.location_id === locId ? { ...s, ...row } : s)))
  }, [])
  // The un1t.online copy fields (paid trial) show when any studio is on it.
  const pageHalfSource = studioRows.some((s) => s.membership_source === 'un1t_online') ? 'un1t_online' : membershipSource
  const [expanded, setExpanded] = useState(() => new Set(blocks.map((b) => b.id)))
  const [activeDragId, setActiveDragId] = useState(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [ask, askDialog] = useAsk()

  // Site chrome (mig 129) — logo lives outside the blocks array
  // because it always renders regardless of section ordering.
  // Width stored as string so the operator can clear/edit the
  // input mid-typing without it snapping to a default; coerced
  // on save (same pattern Staff required + Booking type forms use).
  const [logoUrl,     setLogoUrl]     = useState(seed?.logo_url || '')
  const [logoAlt,     setLogoAlt]     = useState(seed?.logo_alt || '')
  const [logoWidthPx, setLogoWidthPx] = useState(String(seed?.logo_width_px || ''))

  // EVENTS-IG.1 (mig 382) — flat column outside the blocks list, like the logo.
  // Absent → default ON; only an explicit false hides the events-page IG strip.
  const [showInstagramFeed, setShowInstagramFeed] = useState(seed?.show_instagram_feed !== false)

  // MIAPAGES.1 — what Mia reads about this page: who to suggest it to, and
  // its place in her order ('' = Automatic).
  const [miaNote, setMiaNote] = useState(seed?.mia_note || '')
  const [miaPriority, setMiaPriority] = useState(seed?.mia_priority || '')

  const [saving, setSaving] = useState(false)
  const [error,  setError]  = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  // Unsaved edits: everything Save sends, against what was last saved (the
  // first render's values until a save lands). The header card holds the
  // publish buttons back while it differs.
  const editSnapshot = pageEditSnapshot({ title, blocks, logoUrl, logoAlt, logoWidthPx, showInstagramFeed, terms, miaNote, miaPriority })
  const [savedSnapshot, setSavedSnapshot] = useState(editSnapshot)
  const dirty = editSnapshot !== savedSnapshot

  // Per-key upload spinner / error so multiple file inputs across
  // multiple blocks can show their own status without trampling.
  const [uploading, setUploading] = useState({}) // { key: bool }
  const [uploadErr, setUploadErr] = useState({}) // { key: string }
  const [progress, setProgress] = useState({}) // { key: { phase, percent } | null }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const blockIds = useMemo(() => sortableBlocks.map((b) => b.id), [sortableBlocks])
  const activeBlock = blocks.find((b) => b.id === activeDragId)

  // ── Live preview iframe (Phase 3c) ────────────────────────
  // Right-pane iframe loads /<slug>?edit=1, which mounts the
  // EditModeOverlay client component. The overlay posts a 'ready'
  // message on mount; we respond with the current state and then
  // push every subsequent state change so typing in the form
  // updates the preview in near-realtime. The iframe also posts
  // 'block-clicked' when the operator clicks a block in the
  // preview — we expand + scroll-to that block's edit panel.
  const iframeRef = useRef(null)
  const cardRefs = useRef({})

  const buildState = useCallback(() => {
    return {
      namespace: MESSAGE_NAMESPACE,
      type: 'state',
      blocks,
      logoUrl: logoUrl.trim() || null,
      logoAlt: logoAlt.trim() || null,
      logoWidthPx: logoWidthForSave(logoWidthPx),
      // The page's studio (none on an all-studios page) and the page id its
      // uploads attribute to (EditableImage / HeroMediaTools post page_id).
      locationId,
      pageId,
    }
  }, [blocks, logoUrl, logoAlt, logoWidthPx, locationId, pageId])

  // Push state to the iframe whenever it changes. The iframe also
  // sends a 'ready' message on mount which we respond to immediately
  // (handled in the message listener below) — this useEffect covers
  // every keystroke after that.
  useEffect(() => {
    const win = iframeRef.current?.contentWindow
    if (!win) return
    try { win.postMessage(buildState(), window.location.origin) } catch { /* not loaded yet */ }
  }, [buildState])

  // Listen for messages from the iframe (block click → select).
  useEffect(() => {
    function onMessage(event) {
      if (event.origin !== window.location.origin) return
      const msg = event.data
      if (!msg || typeof msg !== 'object' || msg.namespace !== MESSAGE_NAMESPACE) return
      // PAGES.1 — read-only: the preview may be clicked, never edited.
      if (readOnly && msg.type !== 'ready' && msg.type !== 'block-clicked') return
      // PAGES.1 — the pinned offer block is never moved, copied or deleted
      // from the preview; on a campaign page nothing goes above it.
      const pinnedAt = (list) => pinnedOfferIndex(list, offerBlockType, offerAnywhere)
      const pinnedIn = (list) => list[pinnedAt(list)]?.id ?? null
      if (msg.type === 'ready') {
        // Send initial state right away.
        const win = iframeRef.current?.contentWindow
        if (win) try { win.postMessage(buildState(), window.location.origin) } catch { /* ignore */ }
      } else if (msg.type === 'block-clicked' && msg.blockId) {
        // Expand the clicked block + scroll its card into view.
        setExpanded((prev) => new Set(prev).add(msg.blockId))
        // Defer the scroll so the expanded panel has measured by the
        // time we ask the browser to scroll to it.
        setTimeout(() => {
          const el = cardRefs.current[msg.blockId]
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' })
          }
        }, 50)
      } else if (msg.type === 'edit-field' && msg.blockId && Array.isArray(msg.path)) {
        // Inline contentEditable in the iframe → apply the patch
        // to the corresponding block via setByPath. Each keystroke
        // arrives here; React's batched updates + EditableText's
        // focus-aware DOM write keep the cursor stable.
        // PAGES.1 — never the pinned offer block's studio half (the iframe is a message boundary).
        setBlocks((prev) => {
          if (msg.blockId === pinnedIn(prev) && isStudioOwnedPath(offerBlockType, msg.path)) return prev
          return prev.map((b) => (b.id === msg.blockId ? setByPath(b, msg.path, msg.value) : b))
        })
      } else if (msg.type === 'move-block' && msg.blockId && (msg.direction === 'up' || msg.direction === 'down')) {
        // LP3c.4 — toolbar move arrow on a block in the iframe.
        setBlocks((prev) => {
          const i = prev.findIndex((b) => b.id === msg.blockId)
          if (i < 0) return prev
          const j = msg.direction === 'up' ? i - 1 : i + 1
          if (j < 0 || j >= prev.length) return prev
          // The pinned block never moves itself; a studio page's other blocks
          // may pass it, but nothing passes above a campaign page's.
          const at = pinnedAt(prev)
          if (at >= 0 && (i === at || (j === at && !offerAnywhere))) return prev
          const next = prev.slice()
          ;[next[i], next[j]] = [next[j], next[i]]
          return next
        })
      } else if (msg.type === 'duplicate-block' && msg.blockId) {
        // LP3c.4 — duplicate inserts a copy directly after the
        // source. Fresh id so React keys + future drag don't
        // collide; copy everything else verbatim.
        setBlocks((prev) => {
          const i = prev.findIndex((b) => b.id === msg.blockId)
          if (i < 0 || msg.blockId === pinnedIn(prev)) return prev
          const copy = JSON.parse(JSON.stringify(prev[i]))
          copy.id = newBlockId()
          const next = prev.slice()
          next.splice(i + 1, 0, copy)
          return next
        })
      } else if (msg.type === 'delete-block' && msg.blockId) {
        // LP3c.4 — toolbar trash on a block in the iframe.
        // Confirmation already happened in the iframe.
        setBlocks((prev) => (msg.blockId === pinnedIn(prev) ? prev : prev.filter((b) => b.id !== msg.blockId)))
        setExpanded((prev) => {
          const next = new Set(prev)
          next.delete(msg.blockId)
          return next
        })
      } else if (msg.type === 'add-block' && typeof msg.blockType === 'string' && typeof msg.atIndex === 'number') {
        // LP3c.4 — InsertGap pick from the iframe. atIndex is the
        // position the new block should occupy AFTER insertion
        // (0 = at top; blocks.length = at bottom; n = between
        // existing[n-1] and existing[n]).
        let added = null
        try { added = newBlockOfType(msg.blockType, { brand: brandName }) } catch { return }
        if (BLOCK_TYPES.some((t) => t.offer && t.type === added.type)) return
        setBlocks((prev) => {
          const floor = !offerAnywhere && pinnedAt(prev) === 0 ? 1 : 0
          const idx = Math.max(floor, Math.min(prev.length, msg.atIndex))
          const next = prev.slice()
          next.splice(idx, 0, added)
          return next
        })
        // Auto-expand the freshly-added block in the form list so
        // the operator can immediately edit its content.
        setExpanded((prev) => new Set(prev).add(added.id))
      } else if (msg.type === 'edit-chrome' && typeof msg.field === 'string') {
        // LP3c.5 — site chrome (logo) swap from the iframe. Logo
        // isn't a block; it lives on the page's chrome. For now only
        // the logoUrl field is editable from the iframe; alt text and
        // width still go through the form on the left.
        if (msg.field === 'logoUrl')          setLogoUrl(msg.value || '')
        else if (msg.field === 'logoAlt')     setLogoAlt(msg.value || '')
        else if (msg.field === 'logoWidthPx') setLogoWidthPx(String(msg.value || ''))
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [buildState, brandName, readOnly, offerBlockType, offerAnywhere])

  // ── Block ops ─────────────────────────────────────────────
  function updateBlock(id, patch) {
    setBlocks((prev) => prev.map((b) => b.id === id ? { ...b, ...patch } : b))
  }
  function removeBlock(id) {
    setBlocks((prev) => prev.filter((b) => b.id !== id))
    setExpanded((prev) => { const next = new Set(prev); next.delete(id); return next })
  }
  async function askRemoveBlock(block) {
    const label = labelFor(block.type)
    const yes = await ask({
      title: `Remove this ${label} section?`,
      body: 'It leaves the page when you save your changes.',
      confirmLabel: 'Remove section',
      cancelLabel: 'Keep it',
      danger: true,
    })
    if (yes) removeBlock(block.id)
  }
  function addBlock(type) {
    const block = newBlockOfType(type, { brand: brandName })
    setBlocks((prev) => [...prev, block])
    setExpanded((prev) => new Set(prev).add(block.id))
    setPickerOpen(false)
  }
  function toggleExpanded(id) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  // ── DnD handlers ──────────────────────────────────────────
  function handleDragStart(event) {
    setActiveDragId(event.active.id)
  }
  function handleDragEnd(event) {
    const { active, over } = event
    setActiveDragId(null)
    if (!over || active.id === over.id) return
    setBlocks((prev) => {
      const oldIndex = prev.findIndex((b) => b.id === active.id)
      const newIndex = prev.findIndex((b) => b.id === over.id)
      if (oldIndex === -1 || newIndex === -1) return prev
      return arrayMove(prev, oldIndex, newIndex)
    })
  }
  function handleDragCancel() { setActiveDragId(null) }

  // ── Uploads ───────────────────────────────────────────────
  function setUploadState(key, isUploading, err) {
    setUploading((prev) => ({ ...prev, [key]: isUploading }))
    setUploadErr((prev) => ({ ...prev, [key]: err || null }))
  }
  async function uploadMedia({ file, kind, key, autoplay = true }) {
    setUploadState(key, true, null)
    setProgress((prev) => ({ ...prev, [key]: null }))
    const res = await uploadLandingMedia({
      file,
      // A page's uploads attribute to the page (a scope='all' page has no studio).
      pageId,
      kind,
      autoplay,
      onProgress: (p) => setProgress((prev) => ({ ...prev, [key]: p })),
    })
    setProgress((prev) => ({ ...prev, [key]: null }))
    if (!res.success) {
      setUploadState(key, false, res.error || 'Upload failed')
      return null
    }
    setUploadState(key, false, null)
    return res.url
  }

  // ── Save ──────────────────────────────────────────────────
  // The stored chrome goes back with the form's fields over it (pageSaveBody:
  // was_live is the server's, never sent; a studio page adds its terms copy).
  async function handleSave(e) {
    e?.preventDefault?.()
    if (readOnly) return
    setError(null)
    setSaving(true)
    try {
      const sent = editSnapshot
      const body = pageSaveBody({ page: currentPage, title, blocks, logoUrl, logoAlt, logoWidthPx, showInstagramFeed, terms, miaNote, miaPriority })
      if (!body.title) throw new Error('Give the page a title.')
      const r = await fetch(`/api/landing-pages/${currentPage.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success === false) throw new Error(pageSaveMessage(j, r.status))
      if (j.data) setCurrentPage(j.data)
      setSavedSnapshot(sent)
      setSavedAt(new Date())
    } catch (err) {
      setError(err.message || 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const formEl = (
    <form onSubmit={handleSave} className="xl:grid xl:grid-cols-[minmax(0,520px)_minmax(0,1fr)] xl:gap-6 xl:items-start">
      {/* Left pane — block editor (the original form). On <xl
          screens this is the entire form; on xl+ it sits beside
          the live preview iframe. */}
      {/* PAGES.1 — a fieldset so read-only disables every control at once. */}
      <fieldset disabled={readOnly} className="min-w-0 space-y-4 xl:max-h-[calc(100vh-160px)] xl:overflow-y-auto xl:pr-2">
      {error && (
        <NoteStrip>{error}</NoteStrip>
      )}

      {/* Header — studio picker (multi-page) + preview + collapse/expand */}
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <div className="flex flex-wrap items-center gap-x-4">
          <a
            href={liveUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`${TEXT_LINK} inline-flex min-h-[44px] items-center gap-1.5 text-sm md:min-h-[32px]`}
          >
            <ExternalLink size={16} aria-hidden="true" /> Preview public page
          </a>
          <Button
            size="sm"
            variant="ghost"
            className={TOUCH}
            icon={Layers}
            onClick={() => setExpanded((prev) => prev.size === blocks.length ? new Set() : new Set(blocks.map(b => b.id)))}
          >
            {expanded.size === blocks.length ? 'Collapse all' : 'Expand all'}
          </Button>
        </div>
        {savedAt && !saving && (
          <span role="status" className="text-sm font-medium text-tone-mint-ink">Saved {savedAt.toLocaleTimeString('en-IE')}</span>
        )}
      </div>

      {/* Site header (mig 129) — chrome that always renders, lives
          OUTSIDE the blocks list because it doesn't move and the
          operator can't have more than one. */}
      <section className={GROUP}>
        <div>
          <h2 className={GROUP_HEADING}>Site header</h2>
          <p className={`mt-1 ${HINT}`}>Logo for the top nav. Renders on every page state regardless of section ordering.{wordmarkText
            ? <> Leave the logo blank to fall back to the &ldquo;{wordmarkText}&rdquo; wordmark text.</>
            : ' Leave the logo blank to fall back to the brand wordmark text.'}</p>
        </div>
        <Field label="Logo image" hint="PNG / JPEG / WebP — large images are auto-optimized on upload. Transparent PNG works best on the dark nav background.">
          <MediaSlot
            url={logoUrl}
            onClear={() => setLogoUrl('')}
            onUpload={async (file) => { const url = await uploadMedia({ file, kind: 'image', key: 'site-logo' }); if (url) setLogoUrl(url) }}
            onPickExisting={(item) => setLogoUrl(item.url)}
            uploading={!!uploading['site-logo']}
            error={uploadErr['site-logo']}
            accept="image/png,image/jpeg,image/webp,image/gif"
            label="Add logo"
            kind="image"
          />
        </Field>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Alt text" hint={brandName ? `What screen readers announce. Defaults to “${brandName}” if blank.` : 'What screen readers announce. Defaults to the brand name if blank.'}>
            <Input value={logoAlt} onChange={setLogoAlt} maxLength={200} placeholder={brandName} />
          </Field>
          <Field label="Logo width (px)" hint="40-600. Defaults to 200px. Width drives the rendered size — height auto-follows the image's aspect ratio. Bump it up for a chunky wordmark, down for a square brand mark.">
            <input
              type="number"
              min={40}
              max={600}
              step={10}
              value={logoWidthPx}
              onChange={(e) => setLogoWidthPx(e.target.value)}
              placeholder="200"
              aria-label="Logo width (px)"
              className={`${INPUT} w-full`}
            />
          </Field>
        </div>
      </section>

      {/* Instagram strip (EVENTS-IG.1) — flat toggle outside the blocks list,
          gating the carousel of latest posts on the public events page. */}
      <section className={GROUP}>
        <div>
          <h2 className={GROUP_HEADING}>Instagram</h2>
        </div>
        <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 py-1">
          <input
            type="checkbox"
            checked={showInstagramFeed}
            onChange={(e) => setShowInstagramFeed(e.target.checked)}
            className={TICK}
          />
          <span>
            <span className="block text-sm font-medium text-un1t-text">Show Instagram posts on the events page</span>
            <span className={`mt-0.5 block ${HINT}`}>Latest posts from your connected Instagram account. Turn off to hide the strip.</span>
          </span>
        </label>
      </section>

      {/* MIAPAGES.1 — what Mia (the customer agent) reads about this page. */}
      <section className={GROUP}>
        <div>
          <h2 className={GROUP_HEADING}>Mia</h2>
          <p className={`mt-1 ${HINT}`}>Mia reads this page live once it is switched on, with its current price and dates.</p>
        </div>
        <Field label="Who is this for? (Mia reads this)" hint="Optional. One line telling Mia who to suggest this page to. Left blank, she works it out from the page.">
          <Input value={miaNote} onChange={setMiaNote} maxLength={MIA_NOTE_MAX} placeholder="For example: people new to the studio" ariaLabel="Who is this for? (Mia reads this)" />
        </Field>
        <Field label="Mia's priority" hint="Automatic: an offer with an end date leads while it runs, then the trial leads again.">
          <Select
            aria-label="Mia's priority"
            value={miaPriority}
            onChange={(e) => setMiaPriority(e.target.value)}
          >
            {MIA_PRIORITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
      </section>

      {/* The pinned offer block, above the sortable list. */}
      {offerMissing && (
        <p role="note" className="rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink">This page&apos;s offer block is missing. Ask the team.</p>
      )}
      {pinnedOffer && (
        <div ref={(el) => { if (el) cardRefs.current[pinnedOffer.id] = el }}>
          <PinnedOfferCard
            block={pinnedOffer}
            expanded={expanded.has(pinnedOffer.id)}
            onToggleExpand={() => toggleExpanded(pinnedOffer.id)}
          >
            <OfferBlockEditor
              page={currentPage}
              block={pinnedOffer}
              studios={studioRows}
              onUpdateBlock={(patch) => updateBlock(pinnedOffer.id, patch)}
              onSaveStudio={onSaveStudio}
              canEdit={canEdit}
              renderPageHalf={(b, onUpdate) => (
                <OfferPageHalf
                  block={b} onUpdate={onUpdate} membershipSource={pageHalfSource} publicPath={publicPath}
                  uploadMedia={uploadMedia} uploading={uploading} uploadErr={uploadErr} progress={progress}
                />
              )}
            />
          </PinnedOfferCard>
        </div>
      )}

      {/* Sortable block list */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <SortableContext items={blockIds} strategy={verticalListSortingStrategy}>
          <div className="space-y-3">
            {sortableBlocks.map((block) => (
              // The wrapper div carries the cardRef target so the
              // iframe-click → scroll-to-card behaviour can find it.
              // SortableBlockCard's own outer div is the @dnd-kit
              // setNodeRef target, so we wrap it rather than thread
              // a second ref through.
              <div
                key={block.id}
                ref={(el) => { if (el) cardRefs.current[block.id] = el }}
              >
                <SortableBlockCard
                  block={block}
                  expanded={expanded.has(block.id)}
                  onToggleExpand={() => toggleExpanded(block.id)}
                  onRemove={() => askRemoveBlock(block)}
                  onUpdate={(patch) => updateBlock(block.id, patch)}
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
            ))}
          </div>
        </SortableContext>
        <DragOverlay>
          {activeBlock ? (
            <div className="rounded-xl border border-un1t-accent bg-un1t-bg p-4 shadow-xl">
              <div className="flex items-center gap-2 text-[15px] font-semibold text-un1t-text">
                <GripVertical size={18} aria-hidden="true" /> {labelFor(activeBlock.type)}
              </div>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* Add-section picker */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setPickerOpen((v) => !v)}
          aria-expanded={pickerOpen}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-un1t-muted bg-un1t-bg text-sm font-semibold text-un1t-text hover:border-un1t-accent hover:bg-un1t-surface"
        >
          <Plus size={16} aria-hidden="true" /> Add section
        </button>
        {pickerOpen && (
          <div className="absolute left-0 right-0 z-30 mt-2 grid grid-cols-1 gap-1 rounded-xl border border-un1t-border bg-un1t-bg p-2 shadow-xl md:grid-cols-2">
            {BLOCK_TYPES.filter((t) => !t.offer).map((t) => (
              <button
                key={t.type}
                type="button"
                onClick={() => addBlock(t.type)}
                className="rounded-lg p-3 text-left transition-colors hover:bg-un1t-control"
              >
                <div className="text-sm font-semibold text-un1t-text">{t.label}</div>
                <div className={`mt-0.5 ${HINT}`}>{t.description}</div>
              </button>
            ))}
            <Button variant="ghost" className="max-md:h-11 md:col-span-2" onClick={() => setPickerOpen(false)}>Cancel</Button>
          </div>
        )}
      </div>

      {/* Sticky save bar (lives inside the left pane so it sits
          under the form scroll, not the iframe). */}
      <div className="sticky bottom-4 z-20 flex items-center justify-end gap-3 rounded-xl border border-un1t-border bg-un1t-bg p-3 shadow-sm">
        <a
          href={liveUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`${TEXT_LINK} inline-flex min-h-[44px] items-center gap-1.5 text-sm md:min-h-[32px]`}
        >
          <ExternalLink size={16} aria-hidden="true" /> Preview
        </a>
        {!readOnly && (
        <Button type="submit" className={TOUCH} icon={Save} loading={saving}>{saving ? 'Saving…' : 'Save changes'}</Button>
        )}
      </div>
      </fieldset>
      {/* ── Right pane — live preview iframe (xl+ screens only) ─
          Loads /<slug>?edit=1, which mounts EditModeOverlay and
          re-renders from the postMessage state we push from
          buildState() above. Click any block in the iframe →
          its edit panel auto-expands + scrolls into view in the
          left pane. */}
      <aside className="hidden xl:block xl:sticky xl:top-4">
        <div className="overflow-hidden rounded-xl border border-un1t-border bg-un1t-bg green:rounded-[16px]">
          <div className="flex items-center justify-between border-b border-un1t-border bg-un1t-surface py-1.5 pl-3 pr-1.5 text-sm text-un1t-subtle">
            <span className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-tone-mint-ink" aria-hidden="true" />
              Live preview · click a section to edit
            </span>
            <Button
              size="icon"
              variant="ghost"
              className={SQUARE}
              icon={RotateCw}
              onClick={() => { try { iframeRef.current?.contentWindow?.location?.reload() } catch { /* cross-origin guard */ } }}
              title="Reload preview"
              aria-label="Reload preview"
            />
          </div>
          <PreviewStudioBar page={currentPage} studios={studioRows} value={previewStudio} onChange={setPreviewStudio} />
          <iframe
            ref={iframeRef}
            src={previewSrc}
            title="Welcome page live preview"
            className="w-full"
            style={{ height: 'calc(100vh - 200px)', minHeight: '600px' }}
          />
        </div>
      </aside>
    </form>
  )

  return (
    <div className="space-y-4">
      <PageHeaderCard
        page={currentPage} studios={studioRows} canEdit={canEdit}
        title={title} onTitleChange={setTitle} onPageChange={setCurrentPage}
        terms={terms} onTermsChange={setTerms} dirty={dirty}
      />
      {formEl}
      {/* Outside the form, so its buttons never submit the page. */}
      {askDialog}
    </div>
  )
}
