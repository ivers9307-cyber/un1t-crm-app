'use client'

// Client wrapper around the contacts table that adds a row-checkbox
// column + a sticky bulk-action bar with "Add to sequence". The table
// rows themselves still link to the contact detail page just like the
// previous server-rendered version.
//
// Why this is a client component: bulk select needs interactive state
// (selected ids, modal open), and the cleanest way to add it without
// touching the parent server page's data fetch was to peel the table
// into its own 'use client' island. The page server component still
// runs the Supabase query and passes the rows in.

import { useState, useMemo } from 'react'
import Link from 'next/link'
import { ChevronRight, Mail, X, GitMerge, Trash2, Tag as TagIcon, Download } from 'lucide-react'
import dynamic from 'next/dynamic'
import { Button, EmptyState, Table, Tag } from '@/components/ui'
import { useStudioStages } from '@/lib/use-studio-stages'

// PERF.3 — three modal components that only render when the operator
// actively picks the matching bulk action. Lazy-loaded so the
// /contacts initial JS bundle doesn't ship the merge / bulk-delete /
// sequence-picker code for users who only ever scroll the list.
// ssr:false because these are pure click-to-open modals.
const SequencePicker = dynamic(() => import('./SequencePicker'), { ssr: false })
const ContactMergeModal = dynamic(() => import('./ContactMergeModal'), { ssr: false })
const ContactBulkDeleteModal = dynamic(() => import('./ContactBulkDeleteModal'), { ssr: false })
// CONTACTTAGS.1 — bulk Add tag / Remove tag (POST /api/contacts/bulk-tags).
const ContactBulkTagModal = dynamic(() => import('./ContactBulkTagModal'), { ssr: false })

// Tag tone keyed by the stage slug (FUNNEL.1 taxonomy). The tag reads
// studio_stage_slug: the stage AT this studio (ORGCONTACTS.4, decision 3).
// apricot: someone to follow up. plum: on a trial. mint: joined or bought.
// neutral: everything else, unmapped slugs included.
export const statusBadge = {
  new_lead:     'apricot',
  rebook:       'apricot',
  first_class:  'plum',
  second_class: 'plum',
  trial_done:   'apricot',
  converted:    'mint',
  member:       'mint',
  pack_member:  'mint',
  classpass:    'neutral',
  gympass:      'neutral',
  cold_lead:    'neutral',
  dormant:      'neutral',
  // PIPE3 — the €39 Trial and Programmes boards (Stillorgan).
  paid_trial_new_lead:    'apricot',
  paid_trial_first_class: 'plum',
  paid_trial_day_7:       'plum',
  paid_trial_done:        'apricot',
  paid_trial_converted:   'mint',
  programme_lead:         'apricot',
  programme_first_class:  'plum',
  programme_converted:    'mint',
}

// PIPEBUILD.2d — known slugs keep their own words; an unknown slug with a
// loaded studio stage shows that stage's name.
function stageText(slug, bySlug) {
  if (statusBadge[slug]) return formatStage(slug)
  const st = slug ? bySlug?.get(slug) : null
  return st ? st.name : formatStage(slug)
}
// inline-block, because ::first-letter does nothing on a flex box.
function StageTag({ slug, bySlug }) {
  if (!slug) return <span className="text-un1t-subtle">—</span>
  return <Tag tone={statusBadge[slug]} className="!inline-block first-letter:uppercase">{stageText(slug, bySlug)}</Tag>
}

function formatStage(slug) {
  return slug ? slug.replaceAll('_', ' ') : '—'
}

// Crossover marker — a primary-studio pill + that contact's tags, shown when
// the contact's primary studio is not the one being viewed. The pill gives no
// reason: a deal, an active membership, a un1t.online client row or a Glofox
// crossover (migs 251, 731, 732, 758) all put the person on this list
// (ORGCONTACTS.0).
function CrossoverMarker({ ctx }) {
  if (!ctx) return null
  return (
    <span className="ml-2 inline-flex flex-wrap items-center gap-1 align-middle">
      <Tag tone="plum" title={`Primary studio: ${ctx.homeStudio}. Shown here because they have a relationship with this studio.`}>
        {ctx.homeStudio}
      </Tag>
      {(ctx.tags || []).slice(0, 6).map((t) => <Tag key={t}>{t}</Tag>)}
    </span>
  )
}

// LISTFLAG.1 — "also on <studio>'s list". Distinct from CrossoverMarker above:
// that one means "primary studio elsewhere, a relationship here", this one means "holds a
// contact_location_preferences row at another studio", which is what actually
// identifies a pre-opening waitlist. Muted styling when that studio's email
// marketing is off, so "on the list" and "on the list but opted out" can never
// read the same to an operator about to hit send.
function ListFlagMarker({ flags }) {
  if (!Array.isArray(flags) || flags.length === 0) return null
  return (
    <span className="ml-2 inline-flex flex-wrap items-center gap-1 align-middle">
      {flags.map((f) => (
        <Tag
          key={f.id}
          tone={f.emailMarketing ? 'mint' : 'neutral'}
          title={
            f.emailMarketing
              ? `Also on the ${f.name} list`
              : `Also on the ${f.name} list, but email marketing is off for that studio`
          }
        >
          {f.name}
        </Tag>
      ))}
    </span>
  )
}

// CONTACT-DEDUP — the lookup list shows ONE row per linked person (the group
// primary). This chip flags that the row folds in other accounts so the
// operator knows the duplicates aren't lost — they're on the profile.
function LinkedMarker({ contact }) {
  if (!contact?.person_group_id) return null
  const n = contact.linked_count
  return (
    <Tag
      className="ml-2 align-middle"
      title="This profile folds in linked accounts — open it to see all the emails, numbers and Glofox records"
    >
      {n > 0 ? `Linked +${n}` : 'Linked'}
    </Tag>
  )
}

export default function ContactsTable({ contacts, locationId, crossoverContext = {}, listFlags = {}, canMerge = false, canDelete = false, canTag = false, canExport = false }) {
  const { bySlug: stageBySlug } = useStudioStages(locationId)
  // Set<contactId>. Set so toggle is O(1) and resilient to the contact
  // list changing under us (filter / search updates).
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [pickerOpen, setPickerOpen] = useState(false)
  const [mergeOpen, setMergeOpen] = useState(false)
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  // CONTACTTAGS.1 — null, 'add' or 'remove'.
  const [tagAction, setTagAction] = useState(null)

  const allIds = useMemo(() => contacts.map(c => c.id), [contacts])
  const allSelected = allIds.length > 0 && allIds.every(id => selectedIds.has(id))
  const someSelected = selectedIds.size > 0 && !allSelected

  function toggle(id) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setSelectedIds(prev => {
      if (allIds.every(id => prev.has(id))) return new Set()
      return new Set(allIds)
    })
  }

  function clearSelection() {
    setSelectedIds(new Set())
  }

  // CONTACTEXPORT.1 — a CSV of the selected contacts; the route records it.
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(null)
  async function exportSelected() {
    setExporting(true); setExportError(null)
    try {
      const res = await fetch('/api/contacts/export', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_ids: Array.from(selectedIds) }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        setExportError(j.error || `Export failed (${res.status})`)
        return
      }
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = 'contacts.csv'
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setExportError(e.message || 'Network error')
    } finally {
      setExporting(false)
    }
  }

  const selectedCount = selectedIds.size
  const selectedIdsArray = useMemo(() => Array.from(selectedIds), [selectedIds])

  const columns = [
    {
      key: 'select',
      className: 'w-10',
      header: (
        <input
          type="checkbox"
          checked={allSelected}
          ref={el => { if (el) el.indeterminate = someSelected }}
          onChange={toggleAll}
          className="h-4 w-4 cursor-pointer align-middle accent-un1t-accent"
          aria-label={allSelected ? 'Clear selection' : 'Select all'}
        />
      ),
      render: c => (
        <input
          type="checkbox"
          checked={selectedIds.has(c.id)}
          onChange={() => toggle(c.id)}
          className="h-4 w-4 cursor-pointer align-middle accent-un1t-accent"
          aria-label={`Select ${c.name}`}
        />
      ),
    },
    {
      key: 'name',
      header: 'Name',
      render: c => (
        <>
          <Link href={`/contacts/${c.id}`} className="font-semibold hover:underline">{c.name}</Link>
          <CrossoverMarker ctx={crossoverContext[c.id]} />
          <ListFlagMarker flags={listFlags[c.id]} />
          <LinkedMarker contact={c} />
        </>
      ),
    },
    { key: 'email', header: 'Email', accessor: 'email', className: '!text-un1t-subtle' },
    { key: 'phone', header: 'Phone', accessor: 'phone', className: 'whitespace-nowrap !text-un1t-subtle' },
    { key: 'source', header: 'Source', render: c => c.lead_source || '—', className: '!text-un1t-subtle' },
    { key: 'status', header: 'Status', render: c => <StageTag slug={c.studio_stage_slug} bySlug={stageBySlug} /> },
    { key: 'credits', header: 'Credits', align: 'right', render: c => c.trial_credits_remaining ?? '—', className: '!text-un1t-subtle' },
    {
      key: 'open',
      header: <span className="sr-only">Open</span>,
      className: 'w-8',
      render: c => (
        <Link href={`/contacts/${c.id}`} aria-label={`Open ${c.name}`}>
          <ChevronRight size={16} className="text-un1t-muted" aria-hidden="true" />
        </Link>
      ),
    },
  ]
  const empty = (
    <EmptyState padding="md" title="No contacts found." description="Try another search, or take a filter off." />
  )

  return (
    <>
      {/* Sticky action bar — only renders when ≥1 row is selected. */}
      {selectedCount > 0 && (
        <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-un1t-border bg-un1t-bg px-3 py-2 shadow-sm">
          <Button variant="ghost" size="icon" icon={X} onClick={clearSelection} title="Clear selection" aria-label="Clear selection" />
          <span className="mr-auto text-sm font-semibold text-un1t-text">{selectedCount} selected</span>
          <Button size="sm" icon={Mail} onClick={() => setPickerOpen(true)}>Add to sequence</Button>
          {/* CONTACTTAGS.1 — bulk tag: canBulkTagAt (MANAGER_ROLES + Contacts
              at the active studio), the route's own gate. */}
          {canTag && (
            <>
              <Button variant="secondary" size="sm" icon={TagIcon} onClick={() => setTagAction('add')} title="Add one tag to the selected contacts">Add tag</Button>
              <Button variant="secondary" size="sm" icon={TagIcon} onClick={() => setTagAction('remove')} title="Remove one tag from the selected contacts">Remove tag</Button>
            </>
          )}
          {canExport && (
            <Button
              variant="secondary"
              size="sm"
              icon={Download}
              onClick={exportSelected}
              loading={exporting}
              title="Download the selected contacts as a CSV. Each export is recorded in the audit log."
            >
              {exporting ? 'Exporting…' : 'Export'}
            </Button>
          )}
          {/* Merge — owner-only. Visible only when exactly 2 rows
              are selected (the merge API takes survivor + loser). */}
          {canMerge && selectedCount === 2 && (
            <Button variant="secondary" size="sm" icon={GitMerge} onClick={() => setMergeOpen(true)} title="Merge two contacts into one">Merge</Button>
          )}
          {/* Bulk delete — head_coach+ (= MANAGER_ROLES). Same
              cascade rules as the per-contact delete; whatsapp
              history blocks come back as per-row "blocked" entries
              in the response, NOT a hard fail of the whole batch. */}
          {canDelete && (
            <Button variant="danger" size="sm" icon={Trash2} onClick={() => setBulkDeleteOpen(true)} title="Delete selected contacts">Delete</Button>
          )}
          {exportError && <span role="alert" className="w-full text-sm font-medium text-un1t-danger">{exportError}</span>}
        </div>
      )}

      {mergeOpen && (
        <ContactMergeModal
          contactIds={selectedIdsArray}
          contacts={contacts.filter(c => selectedIds.has(c.id))}
          onClose={() => setMergeOpen(false)}
        />
      )}

      {tagAction && (
        <ContactBulkTagModal
          action={tagAction}
          contactIds={selectedIdsArray}
          onClose={() => setTagAction(null)}
        />
      )}

      {bulkDeleteOpen && (
        <ContactBulkDeleteModal
          contacts={contacts.filter(c => selectedIds.has(c.id))}
          onClose={() => setBulkDeleteOpen(false)}
          onDeleted={clearSelection}
        />
      )}

      {/* Desktop / tablet. Hidden below md so phones don't
          horizontal-scroll an 8-column grid. */}
      <Table className="hidden overflow-x-auto md:block" columns={columns} rows={contacts} empty={empty} />

      {/* Phone: the same data as a thin-line list, with the checkbox
          before the name and a generous tap target on both. */}
      <div className="md:hidden">
        {contacts.length === 0 ? empty : (
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            {contacts.map(c => {
              const isSelected = selectedIds.has(c.id)
              return (
                <li key={c.id} className={`flex items-stretch ${isSelected ? 'bg-un1t-selected' : ''}`}>
                  <label className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggle(c.id)}
                      className="h-5 w-5 cursor-pointer accent-un1t-accent"
                      aria-label={`Select ${c.name}`}
                    />
                  </label>
                  <Link href={`/contacts/${c.id}`} className="flex min-w-0 flex-1 items-center gap-2 py-3 pl-1">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="max-w-full truncate font-semibold text-un1t-text">{c.name}</span>
                        <StageTag slug={c.studio_stage_slug} bySlug={stageBySlug} />
                        <CrossoverMarker ctx={crossoverContext[c.id]} />
                        <ListFlagMarker flags={listFlags[c.id]} />
                        <LinkedMarker contact={c} />
                      </div>
                      {(c.email || c.phone) && (
                        <div className="mt-0.5 truncate text-sm text-un1t-subtle">
                          {c.email}
                          {c.email && c.phone ? ' · ' : ''}
                          {c.phone}
                        </div>
                      )}
                      {(c.lead_source || c.trial_credits_remaining != null) && (
                        <div className="mt-0.5 text-sm text-un1t-subtle">
                          {[c.lead_source, c.trial_credits_remaining != null && `${c.trial_credits_remaining} credits`].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </div>
                    <ChevronRight size={18} className="shrink-0 text-un1t-muted" aria-hidden="true" />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* Modal-style picker — fixed overlay so it floats above the table
          and the sticky action bar regardless of scroll position. */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center pt-24 px-4"
          onClick={() => setPickerOpen(false)}
        >
          <div onClick={(e) => e.stopPropagation()}>
            <SequencePicker
              contactIds={selectedIdsArray}
              locationId={locationId}
              variant="modal"
              onClose={() => setPickerOpen(false)}
              onSuccess={() => {
                // Leave the picker open so the operator sees the result
                // toast. They can dismiss to clear selection or pick another
                // sequence. We don't auto-clear because a follow-up enrol
                // (e.g. into a second sequence) is a real workflow.
              }}
            />
          </div>
        </div>
      )}
    </>
  )
}
