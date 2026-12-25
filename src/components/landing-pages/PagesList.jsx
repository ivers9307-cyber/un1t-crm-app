'use client'
// PAGES.1 — Settings → Landing pages: every page the caller can view, one row
// each (Page · Path · Studios · Offer · Status · Updated · Edit), and the
// "+ New page" button that opens NewPageDialog. The rows are
// listPagesForUser's, handed down by the server page.
//
// Every row, a studio page (kind 'studio') included, opens the page editor at
// /settings/landing-page/<id>. A row the caller cannot edit says "View" (the
// editor renders it read-only).
//
// Client bundle: pure modules only, never @/lib/landing-pages or @/lib/auth.

import { useState } from 'react'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { Button, EmptyState, PageHeader, Table, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import { formatInZone, PLATFORM_TZ } from '@shared/zoned-time'
import NewPageDialog from './NewPageDialog'

const STATUS_CHIPS = Object.freeze({
  live: { label: 'Live', tone: 'mint' },
  draft: { label: 'Draft', tone: 'neutral' },
  coming_soon: { label: 'Coming soon', tone: 'apricot' },
  retired: { label: 'Retired', tone: 'neutral' },
})

// On a phone each row stacks: the title, its details in a line, then Edit.
const STACKED = 'relative max-md:[&_thead]:hidden max-md:[&_tbody_tr]:flex max-md:[&_tbody_tr]:flex-wrap max-md:[&_tbody_tr]:items-center max-md:[&_tbody_tr]:gap-x-3 max-md:[&_tbody_tr]:gap-y-1 max-md:[&_tbody_tr]:py-3 max-md:[&_td]:!p-0 max-md:[&_td:first-child]:w-full max-md:[&_td:last-child]:ml-auto'

/** Where a row's Edit (or View) link goes. */
const editorHref = (page) => `/settings/landing-page/${page.id}`

function StudiosCell({ page }) {
  const studios = page.studios || []
  if (page.scope === 'all') {
    const on = studios.filter((s) => s.enabled).length
    return (
      <Tag tone="plum" className="whitespace-normal">All studios · {on} of {studios.length} on</Tag>
    )
  }
  const one = studios.find((s) => s.location_id === page.primary_location_id) || studios[0]
  return <span>{one?.name || 'No studio'}</span>
}

function StatusChip({ state }) {
  const chip = STATUS_CHIPS[state] || STATUS_CHIPS.draft
  return <Tag tone={chip.tone}>{chip.label}</Tag>
}

function updatedLabel(iso) {
  const ms = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(ms)) return ''
  return formatInZone(ms, PLATFORM_TZ, { day: 'numeric', month: 'short', year: 'numeric' })
}

const COLUMNS = [
  { key: 'title', header: 'Page', render: (p) => <span className="break-words font-semibold">{p.title}</span> },
  { key: 'slug', header: 'Path', render: (p) => <code className="break-all text-sm text-un1t-subtle">/{p.slug}</code> },
  { key: 'studios', header: 'Studios', render: (p) => <StudiosCell page={p} /> },
  { key: 'offer', header: 'Offer', render: (p) => <span className="text-un1t-subtle">{p.offer_summary}</span> },
  { key: 'status', header: 'Status', render: (p) => <StatusChip state={p.publish_state} /> },
  { key: 'updated', header: 'Updated', render: (p) => <span className="text-un1t-subtle whitespace-nowrap">{updatedLabel(p.updated_at)}</span> },
  {
    key: 'edit',
    header: <span className="sr-only">Edit</span>,
    align: 'right',
    render: (p) => (
      <Link href={editorHref(p)} className={`${TEXT_LINK} inline-flex min-h-[44px] items-center text-sm md:min-h-0`}>
        {p.can_edit ? 'Edit' : 'View'}
      </Link>
    ),
  },
]

/**
 * @param {object} props
 * @param {object[]} props.pages        listPagesForUser rows
 * @param {boolean} props.canCreate     show "+ New page"
 * @param {boolean} [props.canCreateAll] the caller may make an all-studios page
 * @param {{id:string,name:string}[]} props.studios  studios the caller may make a page for
 * @param {boolean} [props.showFrontPage] link the front-page (chooser) editor
 */
export default function PagesList({ pages = [], canCreate = false, canCreateAll = false, studios = [], showFrontPage = false }) {
  const [creating, setCreating] = useState(false)
  const newButton = canCreate ? (
    <Button className="max-md:h-11" icon={Plus} onClick={() => setCreating(true)}>New page</Button>
  ) : null

  return (
    <div>
      <PageHeader
        title="Landing pages"
        context="Every public page: the studio pages and the campaign pages. Open one to edit it."
        action={(
          <div className="flex flex-wrap items-center gap-2">
            {showFrontPage && (
              <Button as={Link} href="/settings/landing-page?page=chooser" variant="secondary" className="max-md:h-11">Front page</Button>
            )}
            {pages.length > 0 && newButton}
          </div>
        )}
      />

      {pages.length === 0 ? (
        <EmptyState title="No pages yet." action={newButton} />
      ) : (
        <Table columns={COLUMNS} rows={pages} className={STACKED} />
      )}

      {creating && (
        <NewPageDialog
          open
          onClose={() => setCreating(false)}
          pages={pages}
          studios={studios}
          canCreateAll={canCreateAll}
        />
      )}
    </div>
  )
}
