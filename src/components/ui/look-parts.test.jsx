// @vitest-environment jsdom
//
// LOOK.1: behaviour and axe checks for the parts added with the green look.
// jsdom has no layout, so the slide, the breakpoints and the scroll fades are
// not proved here beyond the measuring logic.
import { useState } from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, act, within } from '@testing-library/react'
import { axe, toHaveNoViolations } from 'jest-axe'
import {
  Button, ConfirmDialog, Loading, PageHeader, SidePanel, Stat, Table, Tabs, Tag,
  ToastProvider, TOAST_MS, useToast,
} from '@/components/ui'

expect.extend(toHaveNoViolations)
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const AXE_OPTS = {
  rules: {
    region: { enabled: false },
    'landmark-one-main': { enabled: false },
    'page-has-heading-one': { enabled: false },
  },
}
const expectNoViolations = async () => expect(await axe(document.body, AXE_OPTS)).toHaveNoViolations()

const TABS = [
  { id: 'bookings', label: 'Bookings', href: '/bookings' },
  { id: 'events', label: 'Events', href: '/bookings/events', badge: 4 },
  { id: 'site', label: 'Website', href: '/welcome', newTab: true },
]

describe('PageHeader', () => {
  it('has one h1, the context, and every slot', async () => {
    render(
      <PageHeader title="Members" context="Example Studio" search={<Button>Search</Button>} action={<Button>New booking</Button>}>
        <Tabs tabs={TABS} pathname="/bookings" />
      </PageHeader>
    )
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Members')
    expect(screen.getByText('Example Studio')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'New booking' })).toBeTruthy()
    expect(screen.getByRole('navigation')).toBeTruthy()
    await expectNoViolations()
  })
})

describe('Tabs', () => {
  it('marks only the longest match as the current page', () => {
    render(<Tabs tabs={TABS} pathname="/bookings/events/12" />)
    const current = screen.getAllByRole('link').filter((l) => l.getAttribute('aria-current') === 'page')
    expect(current).toHaveLength(1)
    expect(current[0].getAttribute('href')).toBe('/bookings/events')
  })
  it('shows a count, or the node it was given instead', () => {
    render(<Tabs tabs={[TABS[1], { ...TABS[0], badge: 9, badgeNode: <b>live</b> }]} activeId="events" />)
    expect(screen.getByRole('link', { name: /Events/ }).textContent).toBe('Events4')
    expect(screen.getByRole('link', { name: /Bookings/ }).textContent).toBe('Bookingslive')
  })
  it('a newTab tab opens outside and says so', () => {
    render(<Tabs tabs={TABS} pathname="/welcome" />)
    const link = screen.getByRole('link', { name: /Website.*opens in a new tab/ })
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toContain('noopener')
    expect(link.getAttribute('aria-current')).toBeNull()
  })
  it('renders nothing with fewer than 2 tabs', () => {
    const { container } = render(<Tabs tabs={[TABS[0]]} pathname="/bookings" />)
    expect(container.firstChild).toBeNull()
  })
  it('fades the side that has more to scroll to', () => {
    render(<Tabs tabs={TABS} pathname="/bookings" />)
    const scroller = screen.getByTestId('tabs-scroller')
    expect(screen.queryByTestId('tabs-fade-end')).toBeNull()
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 500 })
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 200 })
    fireEvent.scroll(scroller)
    expect(screen.queryByTestId('tabs-fade-start')).toBeNull()
    expect(screen.getByTestId('tabs-fade-end')).toBeTruthy()
    scroller.scrollLeft = 300
    fireEvent.scroll(scroller)
    expect(screen.getByTestId('tabs-fade-start')).toBeTruthy()
    expect(screen.queryByTestId('tabs-fade-end')).toBeNull()
  })
})

describe('Tag', () => {
  it('shows its words', async () => {
    render(<Tag tone="rose">Late</Tag>)
    expect(screen.getByText('Late')).toBeTruthy()
    await expectNoViolations()
  })
  it('renders nothing without words, so colour never stands alone', () => {
    const Icon = () => <svg />
    const { container } = render(<Tag tone="rose" icon={Icon} />)
    expect(container.firstChild).toBeNull()
  })
})

describe('Stat', () => {
  it('zero is shown as zero', () => {
    render(<Stat label="owed" value={0} />)
    expect(screen.getByText('0')).toBeTruthy()
  })
  it('an unknown figure is never shown as zero', () => {
    render(<Stat label="owed" value={null} />)
    expect(screen.getByText('Not known')).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
  })
  it('says the trend in words', () => {
    render(<Stat label="members" value="148" hint="all studios" trend={{ direction: 'up', tone: 'good', label: '6 more than last month' }} />)
    expect(screen.getByText('6 more than last month')).toBeTruthy()
    expect(screen.getByText('all studios')).toBeTruthy()
  })
})

describe('Loading', () => {
  it('keeps its label for screen readers and hides the placeholder rows from them', () => {
    render(<Loading label="Loading contacts" />)
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('Loading contacts')
    expect(status.querySelector('div[aria-hidden="true"]')).toBeTruthy()
  })
})

describe('Table with onRowClick', () => {
  const columns = [
    { key: 'name', header: 'Name', accessor: 'name' },
    { key: 'more', header: 'Actions', render: () => <button type="button">More</button> },
  ]
  const rows = [{ id: 1, name: 'Ann Lee' }]

  it('rows answer to Enter and Space and are still table rows', async () => {
    const onRowClick = vi.fn()
    render(<Table columns={columns} rows={rows} onRowClick={onRowClick} />)
    const row = screen.getAllByRole('row')[1]
    expect(row.tabIndex).toBe(0)
    fireEvent.keyDown(row, { key: 'Enter' })
    fireEvent.keyDown(row, { key: ' ' })
    expect(onRowClick).toHaveBeenCalledTimes(2)
    expect(onRowClick).toHaveBeenCalledWith(rows[0])
    await expectNoViolations()
  })
  it('Enter on a button inside the row does not also open the row', () => {
    const onRowClick = vi.fn()
    render(<Table columns={columns} rows={rows} onRowClick={onRowClick} />)
    fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' })
    expect(onRowClick).not.toHaveBeenCalled()
  })
  it('rows are not Tab stops without onRowClick', () => {
    render(<Table columns={columns} rows={rows} />)
    expect(screen.getAllByRole('row')[1].hasAttribute('tabindex')).toBe(false)
  })
})

function PanelHarness({ nested = false, ...props }) {
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState(false)
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>Open details</button>
      <SidePanel open={open} onClose={() => setOpen(false)} title="Orla Finch" footer={<Button onClick={() => setAsking(true)}>Remove</Button>} {...props}>
        <input aria-label="Note" />
        {nested && (
          <ConfirmDialog open={asking} title="Remove this note?" confirmLabel="Remove note" onConfirm={() => {}} onClose={() => setAsking(false)} />
        )}
      </SidePanel>
    </div>
  )
}

describe('SidePanel keeps the Modal contract', () => {
  const openPanel = (props) => {
    render(<PanelHarness {...props} />)
    const trigger = screen.getByRole('button', { name: 'Open details' })
    trigger.focus()
    fireEvent.click(trigger)
    return trigger
  }

  it('is a named dialog, takes focus, and has no axe violations', async () => {
    openPanel()
    const panel = screen.getByRole('dialog', { name: 'Orla Finch' })
    expect(panel.getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement).toBe(panel)
    await expectNoViolations()
  })
  it('Escape closes it, returns focus and gives page scroll back', () => {
    const trigger = openPanel()
    expect(document.body.style.overflow).toBe('hidden')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(document.body.style.overflow).not.toBe('hidden')
  })
  it('Tab wraps inside the panel, both ways', () => {
    openPanel()
    const first = screen.getByRole('button', { name: 'Close' })
    const last = screen.getByRole('button', { name: 'Remove' })
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })
  it('a backdrop press closes it unless dismissOnBackdrop is off', () => {
    openPanel()
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement)
    expect(screen.queryByRole('dialog')).toBeNull()
    cleanup()
    openPanel({ dismissOnBackdrop: false })
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement)
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
  it('Escape closes a confirm on top first, and the panel stays', () => {
    openPanel({ nested: true })
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByRole('dialog', { name: 'Orla Finch' })).toBeTruthy()
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('Tab stays in the confirm on top', () => {
    openPanel({ nested: true })
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    const confirm = screen.getByRole('button', { name: 'Remove note' })
    confirm.focus()
    fireEvent.keyDown(confirm, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
  })
})

describe('ConfirmDialog', () => {
  const setup = (props) => {
    const onConfirm = vi.fn()
    const onClose = vi.fn()
    render(
      <ConfirmDialog open danger title="Delete the event?" confirmLabel="Delete event" cancelLabel="Keep it" onConfirm={onConfirm} onClose={onClose} {...props}>
        This cannot be undone.
      </ConfirmDialog>
    )
    return { onConfirm, onClose }
  }

  it('each button does its own thing', async () => {
    const { onConfirm, onClose } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Delete event' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    await expectNoViolations()
  })
  it('cannot be pressed twice or closed while busy', () => {
    const { onConfirm, onClose } = setup({ busy: true })
    fireEvent.click(screen.getByRole('button', { name: 'Delete event' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement)
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
  it('says why it did not work', () => {
    setup({ error: 'The event was not deleted. Try again.' })
    expect(screen.getByRole('alert').textContent).toContain('not deleted')
  })
  it('complains about an OK button', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    setup({ confirmLabel: 'OK' })
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('does not say what the button does'))
  })
})

describe('toasts', () => {
  let toast
  function Grab() {
    const api = useToast()
    return <button type="button" onClick={() => { toast = api }}>grab</button>
  }
  const setup = () => {
    vi.useFakeTimers()
    render(<ToastProvider><Grab /></ToastProvider>)
    fireEvent.click(screen.getByText('grab'))
  }

  it('has both live regions before any message', () => {
    setup()
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite')
    expect(screen.getByRole('alert').getAttribute('aria-live')).toBe('assertive')
  })
  it('good news leaves by itself, a problem stays until dismissed', () => {
    setup()
    act(() => { toast.success('Time off approved'); toast.error('Message not sent') })
    expect(within(screen.getByRole('status')).getByText('Time off approved')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(TOAST_MS * 10) })
    expect(screen.queryByText('Time off approved')).toBeNull()
    const alert = within(screen.getByRole('alert'))
    expect(alert.getByText('Message not sent')).toBeTruthy()
    fireEvent.click(alert.getByRole('button', { name: 'Dismiss message' }))
    expect(screen.queryByText('Message not sent')).toBeNull()
  })
  it('waits while the keyboard is on it', () => {
    setup()
    act(() => { toast.success('Moved', { action: { label: 'Undo', onClick: () => {} } }) })
    act(() => { screen.getByRole('button', { name: 'Undo' }).focus() })
    act(() => { vi.advanceTimersByTime(TOAST_MS * 2) })
    expect(screen.getByText('Moved')).toBeTruthy()
    act(() => { screen.getByRole('button', { name: 'Undo' }).blur() })
    act(() => { vi.advanceTimersByTime(TOAST_MS) })
    expect(screen.queryByText('Moved')).toBeNull()
  })
  it('the action runs once and clears the message', () => {
    setup()
    const undo = vi.fn()
    act(() => { toast.success('Moved', { action: { label: 'Undo', onClick: undo } }) })
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(undo).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Moved')).toBeNull()
  })
  it('the same problem twice is one message', () => {
    setup()
    act(() => { toast.error('Message not sent') })
    act(() => { toast.error('Message not sent') })
    expect(screen.getAllByText('Message not sent')).toHaveLength(1)
  })
  it('useToast outside the provider is an error, not silence', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Grab />)).toThrow(/ToastProvider/)
  })
})
