// @vitest-environment jsdom
//
// CRMLOOK 4.2 — the profile's browser pop-ups became dialogs in the page. The
// decision is the same one: nothing is sent until the yes, "Cancel" sends
// nothing at all, and the yes sends the request the pop-up used to allow.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'

const router = { refresh: vi.fn(), push: vi.fn() }
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))

import { ToastProvider } from '@/components/ui'
import ContactGoalsCard from '../ContactGoalsCard'
import ConsultationsList from '../ConsultationsList'
import ProgressPhotos from '../ProgressPhotos'
import ContactDevicesCard from '../ContactDevicesCard'
import LinkedAccountsCard from '../LinkedAccountsCard'
import StartWhatsAppButton from '../StartWhatsAppButton'

const C1 = 'c1000000-0000-4000-8000-000000000001'
const C2 = 'c1000000-0000-4000-8000-000000000002'
const ZONE = 'Europe/Dublin'

let writes
let answer
beforeEach(() => {
  writes = []
  answer = { success: true, ok: true, devices: [{ id: 'd-1', label: 'Strap', identifier: 'AA:BB', is_active: true }] }
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (init?.method) writes.push(`${init.method} ${url}`)
    return { ok: true, status: 200, json: async () => answer }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const click = async (el) => { await act(async () => { fireEvent.click(el) }) }
const dialog = () => screen.getByRole('dialog')

const CASES = [
  ['a goal', () => <ContactGoalsCard contactId={C1} goals={[{ id: 'g-1', title: 'Run 5k', status: 'open' }]} />,
    'Delete', 'Delete this goal?', 'Delete goal', `DELETE /api/contacts/${C1}/goals/g-1`],
  ['a consultation', () => <ConsultationsList contactId={C1} consultations={[{ id: 'k-1', consulted_at: '2026-12-01T12:00:00Z' }]} zone={ZONE} />,
    'Delete', 'Delete this consultation?', 'Delete consultation', `DELETE /api/contacts/${C1}/consultations/k-1`],
  ['a photo', () => <ProgressPhotos contactId={C1} photos={[{ id: 'p-1', url: 'data:,', taken_at: '2026-12-01T12:00:00Z' }]} timezone={ZONE} />,
    'Delete photo', 'Delete this photo?', 'Delete photo', `DELETE /api/contacts/${C1}/consultation-photos/p-1`],
  ['a device', () => <ContactDevicesCard contactId={C1} canEdit />,
    'Remove device', 'Remove this device?', 'Remove device', `DELETE /api/contacts/${C1}/devices/d-1`],
]
const PERSON = { accounts: [{ contactId: C1, name: 'Alex Example', isPrimary: true }, { contactId: C2, name: 'Alex Two' }] }
CASES.push(
  ['an unlink', () => <LinkedAccountsCard contactId={C1} person={PERSON} canManage timezone={ZONE} />,
    'Unlink', 'Unlink Alex Example from this person group?', 'Unlink account', `DELETE /api/contacts/${C1}/link`],
  ['a new primary', () => <LinkedAccountsCard contactId={C1} person={PERSON} canManage timezone={ZONE} />,
    'Make primary', 'Make this the primary account?', 'Make primary', `POST /api/contacts/${C2}/link?action=set-primary`],
)

describe.each(CASES)('%s', (_name, ui, trigger, question, yes, request) => {
  const open = async () => {
    await act(async () => { render(ui()) })
    await click(screen.getAllByRole('button', { name: trigger })[0])
    expect(dialog().textContent).toContain(question)
    expect(writes).toEqual([])
  }

  it('Cancel sends nothing', async () => {
    await open()
    await click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(writes).toEqual([])
    expect(router.refresh).not.toHaveBeenCalled()
  })

  it('yes sends the one request', async () => {
    await open()
    await click(within(dialog()).getByRole('button', { name: yes }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(writes).toEqual([request])
  })
})

describe('Start WhatsApp', () => {
  const show = () => render(<ToastProvider><StartWhatsAppButton contactId={C1} contactPhone="+353000000000" /></ToastProvider>)

  it('says why when the server refuses, and goes nowhere', async () => {
    answer = { success: false, error: 'No WhatsApp number at this studio' }
    show()
    await click(screen.getByRole('button', { name: 'WhatsApp' }))
    expect(screen.getByText('No WhatsApp number at this studio')).toBeTruthy()
    expect(router.push).not.toHaveBeenCalled()
  })

  it('opens the conversation when it started', async () => {
    answer = { success: true, conversation_id: 'v-1' }
    show()
    await click(screen.getByRole('button', { name: 'WhatsApp' }))
    expect(router.push).toHaveBeenCalledWith('/communications/inbox?c=v-1')
  })
})
