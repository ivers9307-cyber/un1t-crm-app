'use client'

// LOOK.1: every shared part in one place, in whichever look you are using.
// Add a new part here when it joins @/components/ui. All names are made up.
import { useState } from 'react'
import { CalendarDays, Plus } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import {
  Button, Card, ConfirmDialog, EmptyState, Field, Loading, Modal, SidePanel, Stat, Table, Tabs, Tag, ToastProvider, useToast,
} from '@/components/ui'
import { chartSeries, chartTheme } from '@/lib/chart-theme'

const ROWS = [
  { id: 1, name: 'Avery Ashdown', status: ['mint', 'Booked'], studio: 'Riverside' },
  { id: 2, name: 'Casey Copperfield-Hawthorne', status: ['apricot', 'Waiting'], studio: 'Harbour' },
  { id: 3, name: 'Quinn Everly', status: ['rose', 'Payment failed'], studio: 'Riverside' },
]
const COLUMNS = [
  { key: 'name', header: 'Name', accessor: 'name' },
  { key: 'status', header: 'Status', render: (r) => <Tag tone={r.status[0]}>{r.status[1]}</Tag> },
  { key: 'studio', header: 'Studio', accessor: 'studio' },
]
const TABS = ['Buttons', 'Labels', 'Lists', 'Pop-ups'].map((label) => ({ id: label, label, href: `#${label.toLowerCase()}` }))
const CHART = [12, 18, 15, 24, 28, 26].map((classes, i) => ({ week: `Week ${i + 1}`, classes }))
const INPUT = 'h-11 w-full rounded-lg border border-un1t-border bg-un1t-bg px-3 text-sm text-un1t-text'

function Section({ id, title, children }) {
  return (
    <section id={id} className="mb-8">
      <h2 className="mb-3 text-lg font-bold text-un1t-text">{title}</h2>
      {children}
    </section>
  )
}

function Samples() {
  const toast = useToast()
  const [open, setOpen] = useState(null)
  const close = () => setOpen(null)
  return (
    <>
      <Tabs tabs={TABS} activeId="Buttons" label="Sample tabs" className="mb-6" />
      <Section id="buttons" title="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={Plus}>New booking</Button>
          <Button variant="secondary">Choose a time</Button>
          <Button variant="ghost">See all</Button>
          <Button variant="danger">Delete event</Button>
          <Button loading>Saving</Button>
          <Button disabled>New booking</Button>
          <Button size="sm" variant="secondary">Small</Button>
        </div>
      </Section>
      <Section id="labels" title="Labels and figures">
        <div className="mb-4 flex flex-wrap gap-2">
          <Tag tone="mint">Booked</Tag>
          <Tag tone="apricot">Waiting</Tag>
          <Tag tone="plum">Trial</Tag>
          <Tag tone="rose">Payment failed</Tag>
          <Tag tone="neutral">Draft</Tag>
        </div>
        <div className="grid gap-6 sm:grid-cols-3">
          <Stat label="Classes this week" value="28" trend={{ direction: 'up', label: '4 more than last week', tone: 'good' }} />
          <Stat label="Payments to chase" value="3" danger />
          <Stat label="Visits today" value={null} hint="Not loaded yet" />
        </div>
      </Section>
      <Section id="lists" title="Lists, forms and charts">
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="People"><Table columns={COLUMNS} rows={ROWS} /></Card>
          <Card title="A form">
            <Field id="sample-name" label="Event name" hint="Members see this." required>{(p) => <input {...p} className={INPUT} />}</Field>
            <Field id="sample-places" label="Places" error="Enter a number above 0." className="mt-3">{(p) => <input {...p} className={INPUT} defaultValue="0" />}</Field>
          </Card>
          <Card title="Classes">
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={CHART}>
                  <CartesianGrid {...chartTheme.grid} />
                  <XAxis dataKey="week" {...chartTheme.axis} />
                  <YAxis {...chartTheme.axis} width={32} />
                  <Tooltip {...chartTheme.tooltip} />
                  <Line dataKey="classes" name="Classes" stroke={chartSeries(0)} {...chartTheme.line} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>
          <Card title="Nothing here, and loading">
            <EmptyState padding="sm" icon={<CalendarDays className="h-6 w-6" />} title="No events yet" description="Add your first event and it will show here." action={<Button variant="secondary">Add an event</Button>} />
            <Loading label="Loading events" className="py-4" />
          </Card>
        </div>
      </Section>
      <Section id="pop-ups" title="Pop-ups and messages">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setOpen('modal')}>Open a window</Button>
          <Button variant="secondary" onClick={() => setOpen('panel')}>Open a side panel</Button>
          <Button variant="secondary" onClick={() => setOpen('confirm')}>Ask before deleting</Button>
          <Button variant="secondary" onClick={() => toast.success('Time off approved', { action: { label: 'Undo', onClick: () => {} } })}>Show a message</Button>
          <Button variant="secondary" onClick={() => toast.error('Message not sent')}>Show a problem</Button>
        </div>
      </Section>
      <Modal open={open === 'modal'} onClose={close} title="Move booking" footer={<><Button variant="secondary" onClick={close}>Cancel</Button><Button onClick={close}>Move booking</Button></>}>
        <p className="text-sm text-un1t-text">Avery Ashdown moves from Monday 07:00 to Tuesday 07:00.</p>
      </Modal>
      <SidePanel open={open === 'panel'} onClose={close} title="Avery Ashdown" footer={<Button onClick={close}>Send a message</Button>}>
        <Tag tone="plum">Trial</Tag>
        <p className="mt-3 text-sm text-un1t-subtle">Riverside, three visits so far.</p>
      </SidePanel>
      <ConfirmDialog open={open === 'confirm'} danger title="Delete this event?" confirmLabel="Delete event" cancelLabel="Keep it" onConfirm={close} onClose={close}>
        This sample deletes nothing.
      </ConfirmDialog>
    </>
  )
}

export default function DesignSamples() {
  return <ToastProvider><Samples /></ToastProvider>
}
