'use client'

// PAGES.1 — one studio's half of a page's offer (a landing_page_studios row):
// whether the page is switched on there, the type's studio fields
// (studio-offer-fields.jsx), the tag and lead source, a readiness chip and its
// own Save: PUT /api/landing-pages/<page.id>/studios/<location_id> with
// { enabled, offer, attribution }. Independent of the page form's Save.
//
// The chip starts as the server's readiness when the page carries it
// (row.readiness), else a local hint (offerConfigured on the merged block,
// which cannot know the studio's path or its un1t.online product); after an
// edit it is the local hint, and after each save the API's readiness until
// the next edit: the server's answer wins. onSave(location_id, { row, readiness }) lets the page keep `studios`
// current. canEdit false: every control disabled, no Save, no catalogue fetch.

import { useMemo, useState } from 'react'
import { Button, Tag } from '@/components/ui'
import {
  OFFER_BLOCK_TYPE, mergeOfferBlock, offerConfigured, defaultAttribution,
} from '@/lib/landing-page-offers'
import {
  pageSaveMessage, attributionDraft, attributionToSend, studioRowSaveBody,
} from '@/components/landing-pages/page-save'
import { Field, Input, TICK, TOUCH } from '@/components/landing-pages/fields'
import { StudioOfferFields, fieldsFromOffer, offerFromFields, useStudioCorpPromos } from '@/components/landing-pages/studio-offer-fields'

const CHIPS = {
  ready: ['Ready', 'mint'],
  needs_plan: ['Needs a plan', 'apricot'],
  no_platform: ['No platform', 'neutral'],
}

function swallowEnter(e) {
  if (e.key === 'Enter' && e.target?.tagName === 'INPUT') e.preventDefault()
}

export default function StudioOfferRow({ page, row, onSave, canEdit }) {
  const blockType = OFFER_BLOCK_TYPE[page?.offer_type] || null
  const pageBlock = (Array.isArray(page?.blocks) ? page.blocks : []).find((b) => b?.type === blockType) || { type: blockType }
  const name = row.name || 'This studio'

  const [enabled, setEnabled] = useState(Boolean(row.enabled))
  const [fields, setFields] = useState(() => fieldsFromOffer(blockType, row.offer))
  const [attr, setAttr] = useState(() => attributionDraft(row.attribution))
  const [stored, setStored] = useState(row.attribution || {})
  // Seeded from the server's answer when the page carries one (row.readiness),
  // so a un1t.online row the local hint cannot judge starts right.
  const [serverReadiness, setServerReadiness] = useState(() => (row.readiness?.reason ? row.readiness : null))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [savedAt, setSavedAt] = useState(null)

  const edited = () => { setServerReadiness(null); setSavedAt(null) }
  const setField = (patch) => { setFields((prev) => ({ ...prev, ...patch })); edited() }
  const setAttrField = (patch) => { setAttr((prev) => ({ ...prev, ...patch })); edited() }

  // WAYSIN.4: the studio's own live promo rows, loaded once for the picker and the hint.
  const corpPromos = useStudioCorpPromos(row.location_id, blockType === 'corp_promo' && Boolean(canEdit))
  const offer = useMemo(() => offerFromFields(blockType, fields), [blockType, fields])
  const attribution = attributionToSend(attr, stored)
  const localReady = blockType
    ? offerConfigured(blockType, mergeOfferBlock(pageBlock, { offer, attribution }), {
      landingPath: null,
      product: null,
      // The studio's live promo rows (corp-promos?live=1); none while they load.
      promos: corpPromos.promos || [],
    })
    : false
  const reason = serverReadiness?.reason || (localReady ? 'ready' : 'needs_plan')
  const [chipLabel, chipTone] = CHIPS[reason] || CHIPS.needs_plan

  // The server's default is named for the studio's public path: shown only
  // when the row knows it (studioRowView's public_path). A studio page has no
  // such default: a blank key keeps each form's own default (studioAttribution).
  const defaults = row.public_path && page?.kind !== 'studio'
    ? defaultAttribution({ publicPath: row.public_path, slug: page?.slug || '' })
    : null
  const blankHint = defaults ? 'Blank uses the default shown.' : 'Blank uses the default for this studio.'

  async function save() {
    if (!canEdit) return
    setError(null)
    setSaving(true)
    try {
      const r = await fetch(`/api/landing-pages/${page.id}/studios/${row.location_id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(studioRowSaveBody({ enabled, offer, attribution: attr, storedAttribution: stored })),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success === false) { setError(pageSaveMessage(j, r.status)); return }
      const saved = j.data?.row || { ...row, enabled, offer, attribution }
      setEnabled(Boolean(saved.enabled))
      setFields(fieldsFromOffer(blockType, saved.offer))
      setAttr(attributionDraft(saved.attribution))
      setStored(saved.attribution || {})
      setServerReadiness(j.data?.readiness || null)
      setSavedAt(new Date())
      onSave?.(row.location_id, { row: saved, readiness: j.data?.readiness || null })
    } catch {
      setError('Save failed. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="space-y-4 rounded-lg bg-un1t-surface p-3 sm:p-4">
      {/* Enter in a row's text input would submit the page form around it. */}
      <fieldset disabled={!canEdit} onKeyDown={swallowEnter} className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-un1t-text">{name}</h4>
          <Tag tone={chipTone}>{chipLabel}</Tag>
        </div>
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm font-medium text-un1t-text md:min-h-[32px]">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => { setEnabled(e.target.checked); edited() }}
            aria-label={`Switched on at ${name}`}
            className={TICK}
          />
          Switched on at this studio
        </label>
        <StudioOfferFields blockType={blockType} row={row} load={Boolean(canEdit)} fields={fields} set={setField} corpPromos={blockType === 'corp_promo' ? corpPromos : undefined} />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Field label="Tag" hint={`On every lead from this studio. ${blankHint}`}>
            <Input ariaLabel="Tag" value={attr.tag} onChange={(v) => setAttrField({ tag: v })} maxLength={80} placeholder={defaults?.tag} />
          </Field>
          <Field label="Lead source" hint={`What the reports and the server Lead carry. ${blankHint}`}>
            <Input ariaLabel="Lead source" value={attr.lead_source} onChange={(v) => setAttrField({ lead_source: v })} maxLength={80} placeholder={defaults?.lead_source} />
          </Field>
        </div>
      </fieldset>
      {error && <p role="alert" className="text-sm text-tone-rose-ink">{error}</p>}
      {canEdit && (
        <div className="flex items-center justify-end gap-2">
          {savedAt && !saving && <span role="status" className="text-sm font-medium text-tone-mint-ink">Saved {savedAt.toLocaleTimeString('en-IE')}</span>}
          <Button size="sm" variant="secondary" className={TOUCH} onClick={save} loading={saving} aria-label={`Save ${name}`}>
            {saving ? 'Saving…' : 'Save studio'}
          </Button>
        </div>
      )}
    </section>
  )
}
