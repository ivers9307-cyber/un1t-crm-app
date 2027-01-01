'use client'
// HANDOVER.2 — /handover: leave a note, the open ones, and the last 30 days.
// The server decides who may do what (src/lib/shift-handovers.js).
import { useState } from 'react'
import { Button, Modal, PageHeader } from '@/components/ui'
import { ActionRow, Notice, Quiet, Row, Rows, Section } from '@/components/dashboard/Report'
import { HANDOVER_EARLIER_DAYS } from '@/lib/handover-earlier'
import { HANDOVER_SHOWN_DAYS, handoverWhen } from '@shared/shift-handover'
import ConfirmNote from './ConfirmNote'
import NoteForm from './NoteForm'
import { useHandovers, writeHandover } from './use-handovers'

const Words = ({ children }) => <span className="whitespace-pre-line">{children}</span>

export default function HandoverPage({ studio, initial }) {
  const { data, failed, load } = useHandovers(studio.id, initial, { earlier: true })
  const [asking, setAsking] = useState(null)
  const [editing, setEditing] = useState(null)

  const left = (n) => `${n.mine ? 'You' : n.author}, ${handoverWhen(n.created_at, data.timezone)}${n.edited ? ', edited' : ''}`
  const fate = (n) => (n.sorted_at ? `Sorted by ${n.sorted_by}, ${handoverWhen(n.sorted_at, data.timezone)}` : 'Not marked as sorted')

  return (
    <div className="mx-auto max-w-5xl px-4 py-5 md:px-7">
      <PageHeader title="Handover" context={`Notes for the next people on at ${studio.name}. A note stays until somebody marks it as sorted, or for ${HANDOVER_SHOWN_DAYS} days.`} />
      {failed && <Notice role="alert" tone="rose" className="mb-6">Could not load the handover notes. Refresh the page to try again.</Notice>}
      {!data && !failed && <Quiet>Loading the notes</Quiet>}
      {data && (
        <div className="space-y-9">
          {data.can_write
            ? <NoteForm id="handover-new" saveLabel="Leave note" onSave={async (body) => { await writeHandover('', 'POST', { location_id: studio.id, body }); await load() }} />
            : data.can_sort && <Quiet className="!py-0">Only people on today’s rota here, or a manager, can leave a note.</Quiet>}

          <Section title="Open" count={data.notes.length}>
            {data.notes.length === 0 ? <Quiet>No notes waiting.</Quiet> : (
              <Rows>
                {data.notes.map((n) => (
                  <ActionRow
                    key={n.id}
                    stack
                    title={<Words>{n.body}</Words>}
                    subtitle={left(n)}
                    actions={data.can_sort ? (
                      <>
                        {n.mine && <Button type="button" variant="ghost" aria-label={`Edit: ${n.body}`} onClick={() => setEditing(n)}>Edit</Button>}
                        {n.mine && <Button type="button" variant="ghost" aria-label={`Delete: ${n.body}`} onClick={() => setAsking({ kind: 'delete', note: n })}>Delete</Button>}
                        <Button type="button" variant="secondary" aria-label={`Mark as sorted: ${n.body}`} onClick={() => setAsking({ kind: 'sort', note: n })}>Sorted</Button>
                      </>
                    ) : null}
                  />
                ))}
              </Rows>
            )}
          </Section>

          <Section title="Earlier" hint={`Last ${HANDOVER_EARLIER_DAYS} days`}>
            {!data.earlier?.length ? <Quiet>Nothing yet. Sorted notes show up here.</Quiet> : (
              <Rows>
                {data.earlier.map((n) => (
                  <Row key={n.id} title={<Words>{n.body}</Words>} subtitle={<>{left(n)}<span className="block">{fate(n)}</span></>} />
                ))}
              </Rows>
            )}
          </Section>
        </div>
      )}
      <ConfirmNote asking={asking} onClose={() => setAsking(null)} onDone={load} />
      <Modal open={!!editing} title="Edit note" onClose={() => setEditing(null)}>
        {editing && (
          <NoteForm
            id="handover-edit" start={editing.body} saveLabel="Save change" onCancel={() => setEditing(null)}
            onSave={async (body) => { await writeHandover(`/${editing.id}`, 'PATCH', { body }); setEditing(null); await load() }}
          />
        )}
      </Modal>
    </div>
  )
}
