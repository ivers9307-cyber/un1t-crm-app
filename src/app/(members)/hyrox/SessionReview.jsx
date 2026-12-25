'use client'
// One session, for a coach to read, change and approve. The planner holds the
// edits and sends them.

import { Check, RefreshCw, Star, Tv, Cast } from 'lucide-react'
import { Button, Modal, Field, Table } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { INPUT } from '@/components/field-classes'
import { StatusChip } from './session-status'

export default function SessionReview({ session, canManage, focus, onFocusText, stations, onStation, busy, error, exemplarNote, pushNote, onClose, onSubmit, onRegenerate, onSaveExample, onPreview, onPush }) {
  const isPublished = session?.status === 'published'
  const canPush = session?.board && (session?.status === 'approved' || session?.status === 'published')

  const stationRows = stations.map((st, i) => ({ ...st, _i: i }))
  const stationColumns = [
    { key: 'name', header: 'Station', accessor: 'name' },
    {
      key: 'target',
      header: 'Target',
      render: (row) => (
        <input
          type="text"
          value={row.target ?? row.performance ?? ''}
          disabled={isPublished}
          onChange={(e) => onStation(row._i, 'target', e.target.value)}
          aria-label={`Target for ${row.name}`}
          className={`${INPUT} w-full`}
        />
      ),
    },
  ]

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={`Week ${session.week_no} · session ${session.slot}${session.is_benchmark ? ' · benchmark' : ''}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Close</Button>
          {!isPublished && (
            <Button variant="secondary" loading={busy === 'save'} onClick={() => onSubmit()}>Save changes</Button>
          )}
          {!isPublished && session.status === 'approved' && (
            <Button variant="secondary" loading={busy === 'draft'} onClick={() => onSubmit('draft')}>Send back to draft</Button>
          )}
          {!isPublished && session.status !== 'approved' && (
            <Button icon={Check} loading={busy === 'approved'} onClick={() => onSubmit('approved')}>Approve</Button>
          )}
        </>
      }
    >
      <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-un1t-subtle">
        <StatusChip status={session.status} />
        {session.phase && <span className="inline-block first-letter:uppercase">{session.phase} phase</span>}
      </p>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {session.board && (
          <Button variant="secondary" size="sm" className="max-md:h-11" icon={Tv} onClick={onPreview}>Preview on TV</Button>
        )}
        {canPush && (
          <Button variant="secondary" size="sm" className="max-md:h-11" icon={Cast} loading={busy === 'push'} onClick={onPush}>Push to TV</Button>
        )}
        {canManage && session.full_session?.main && (
          <Button variant="secondary" size="sm" className="max-md:h-11" icon={Star} loading={busy === 'exemplar'} onClick={onSaveExample}>Save as style example</Button>
        )}
        {!isPublished && (
          <Button variant="secondary" size="sm" className="max-md:h-11" icon={RefreshCw} loading={busy === 'regenerate'} onClick={onRegenerate}>Regenerate</Button>
        )}
        {[pushNote, exemplarNote].filter(Boolean).map((note) => (
          <span key={note} role="status" className="inline-flex items-center gap-1 text-sm font-medium text-tone-mint-ink">
            <Check size={16} aria-hidden="true" /> <span>{note}</span>
          </span>
        ))}
      </div>

      {error && <NoteStrip className="mb-4">{error}</NoteStrip>}

      <Field id="hyrox-session-focus" label="Focus" className="mb-4">
        {(props) => (
          <input
            {...props}
            type="text"
            value={focus}
            disabled={isPublished}
            onChange={(e) => onFocusText(e.target.value)}
            className={`${INPUT} w-full`}
          />
        )}
      </Field>

      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <h3 className="mb-2 text-base font-semibold text-un1t-text">Coach session</h3>
          <dl className="space-y-2 text-sm">
            {session.full_session?.strength && (
              <div>
                <dt className="text-sm text-un1t-subtle">Strength</dt>
                <dd className="text-un1t-text whitespace-pre-wrap">{session.full_session.strength}</dd>
              </div>
            )}
            <div>
              <dt className="text-sm text-un1t-subtle">Main</dt>
              <dd className="text-un1t-text whitespace-pre-wrap">{session.full_session?.main || '—'}</dd>
            </div>
            {session.full_session?.finisher && (
              <div>
                <dt className="text-sm text-un1t-subtle">Finisher</dt>
                <dd className="text-un1t-text whitespace-pre-wrap">{session.full_session.finisher}</dd>
              </div>
            )}
            {Array.isArray(session.full_session?.cues) && session.full_session.cues.length > 0 && (
              <div>
                <dt className="text-sm text-un1t-subtle">Cues</dt>
                <dd>
                  <ul className="list-disc list-inside text-un1t-text">
                    {session.full_session.cues.map((c, i) => <li key={i}>{c}</li>)}
                  </ul>
                </dd>
              </div>
            )}
            <div>
              <dt className="text-sm text-un1t-subtle">Why</dt>
              <dd className="text-un1t-text whitespace-pre-wrap">{session.full_session?.why || '—'}</dd>
            </div>
          </dl>
        </div>

        <div>
          <h3 className="mb-2 text-base font-semibold text-un1t-text">TV board</h3>
          <dl className="space-y-1.5 text-sm mb-3">
            <div className="flex justify-between"><dt className="text-un1t-subtle">Format</dt><dd className="text-un1t-text">{session.board?.format || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-un1t-subtle">Cap</dt><dd className="text-un1t-text">{session.board?.cap_minutes ? `${session.board.cap_minutes} min` : '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-un1t-subtle">Target</dt><dd className="text-un1t-text">{session.board?.target || '—'}</dd></div>
          </dl>
          <Table
            columns={stationColumns}
            rows={stationRows}
            rowKey={(row) => row._i}
            empty="No stations."
          />
        </div>
      </div>
    </Modal>
  )
}
