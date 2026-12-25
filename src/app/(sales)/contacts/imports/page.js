// /contacts/imports — list of past CSV import batches.
//
// Manager+ to read, master to roll back (button hidden / locked
// for non-master). Newest first, capped at 100.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft, FileText } from 'lucide-react'
import { EmptyState, PageHeader, Table, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { MANAGER_ROLES } from '@/lib/schemas'

export const dynamic = 'force-dynamic'

const STATUS = {
  completed:    ['mint', 'Completed'],
  rolling_back: ['apricot', 'Rolling back…'],
  rolled_back:  ['neutral', 'Rolled back'],
  failed:       ['rose', 'Failed'],
}

const when = (b) => new Date(b.created_at).toLocaleString('en-IE', { dateStyle: 'short', timeStyle: 'short' })
const who = (b) => b.actor?.full_name || b.actor?.email || '—'
const fileName = (b) => b.source_filename || '(no filename)'
const StatusTag = ({ status }) => (STATUS[status] ? <Tag tone={STATUS[status][0]}>{STATUS[status][1]}</Tag> : null)

const COLUMNS = [
  { key: 'when', header: 'When', render: when, className: 'whitespace-nowrap !text-un1t-subtle' },
  { key: 'file', header: 'File', render: (b) => <Link href={`/contacts/imports/${b.id}`} className="block max-w-[260px] truncate font-semibold hover:underline" title={fileName(b)}>{fileName(b)}</Link> },
  { key: 'by', header: 'By', render: who, className: '!text-un1t-subtle' },
  { key: 'created', header: 'Created', align: 'right', accessor: 'created_count', className: 'tabular-nums' },
  { key: 'updated', header: 'Updated', align: 'right', accessor: 'updated_count', className: 'tabular-nums' },
  { key: 'skipped', header: 'Skipped', align: 'right', accessor: 'skipped_count', className: 'tabular-nums' },
  { key: 'errored', header: 'Errored', align: 'right', className: 'tabular-nums', render: (b) => (b.errored_count > 0 ? <span className="font-semibold text-un1t-danger">{b.errored_count}</span> : b.errored_count) },
  { key: 'status', header: 'Status', render: (b) => <StatusTag status={b.status} /> },
]

export default async function ImportsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!MANAGER_ROLES.includes(user.role)) redirect('/contacts')
  const locationId = user.activeLocation?.id

  const db = createServerClient()
  const { data: batches } = locationId ? await db
    .from('contact_imports')
    .select('*, actor:profiles!contact_imports_actor_user_id_fkey(full_name, email)')
    .eq('location_id', locationId)
    .order('created_at', { ascending: false })
    .limit(100) : { data: [] }

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <Link href="/contacts" className={`${TEXT_LINK} mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm md:min-h-0`}>
        <ArrowLeft size={16} aria-hidden="true" /> Back to contacts
      </Link>
      <PageHeader title="Import history" context={`Every CSV import at ${user.activeLocation?.name || 'this location'}, newest first.`} />

      {(!batches || batches.length === 0) ? (
        <EmptyState
          icon={<FileText size={28} aria-hidden="true" />}
          title="No imports yet"
          description="Use the Import contacts button on the Contacts page (master-only)."
        />
      ) : (
        <>
          <Table className="hidden overflow-x-auto md:block" columns={COLUMNS} rows={batches} />
          <ul className="divide-y divide-un1t-border border-y border-un1t-border md:hidden">
            {batches.map(b => (
              <li key={b.id}>
                <Link href={`/contacts/imports/${b.id}`} className="block py-3">
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0 break-words font-semibold text-un1t-text">{fileName(b)}</span>
                    <StatusTag status={b.status} />
                  </span>
                  <span className="mt-0.5 block text-sm text-un1t-subtle">{when(b)} · {who(b)}</span>
                  <span className="block text-sm text-un1t-subtle">
                    {b.created_count} created · {b.updated_count} updated · {b.skipped_count} skipped ·{' '}
                    <span className={b.errored_count > 0 ? 'font-semibold text-un1t-danger' : undefined}>{b.errored_count} errored</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
