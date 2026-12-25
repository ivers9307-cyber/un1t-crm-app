// @vitest-environment jsdom
// LOOK.6: filing a company card receipt: sign, upload, file.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { stubFetch, LOST, pressTwice } from '../../tests/helpers/fetch-log.js'

const upload = vi.fn()
vi.mock('@/lib/supabase', () => ({ createBrowserClient: () => ({ storage: { from: (b) => ({ uploadToSignedUrl: (...a) => upload(b, ...a) }) } }) }))
import CardReceiptsManager from './CardReceiptsManager'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); upload.mockReset() })
const ROW = { id: 'r1', submitted_at: '2026-12-01T10:00:00Z', card_last4: '4242', notes: 'Bands', location: { name: 'Studio One' } }
const FILE = new File(['x'], 'r.png', { type: 'image/png' })
const mount = async ({ write, list = { success: true, data: [ROW] }, one } = {}) => {
  upload.mockResolvedValue({ error: null })
  const log = stubFetch((m, url) => {
    if (url === '/api/card-receipts/upload-sign') return { success: true, path: 'u/r.png', token: 't' }
    if (m !== 'GET') return write ? write() : { status: 201, json: { success: true, data: { id: 'n' } } }
    if (url === '/api/card-receipts') return list
    return one ?? (url.endsWith('/receipt') ? { success: true, url: 'https://files.example.test/r', mime_type: 'image/png' } : { success: true, data: ROW })
  })
  await act(async () => { render(<CardReceiptsManager />) })
  return log
}
const fill = () => {
  screen.getByLabelText(/^Receipt/).required = false // the fake page never sees a chosen file as filled in
  fireEvent.change(screen.getByLabelText(/^Receipt/), { target: { files: [FILE] } })
  fireEvent.change(screen.getByLabelText(/Card \(last 4\)/), { target: { value: '12a345' } })
  fireEvent.change(screen.getByLabelText(/Note/), { target: { value: ' For the open day ' } })
}
const send = () => pressTwice(act, fireEvent, () => screen.getByRole('button', { name: /File receipt/ }))
const SIGN = ['POST', '/api/card-receipts/upload-sign', { size: 1, mime: 'image/png', file_name: 'r.png' }]
const FINAL = ['POST', '/api/card-receipts', { card_last4: '1234', notes: 'For the open day', receipt_path: 'u/r.png', receipt_name: 'r.png' }]

describe('card receipts', () => {
  it('signs, uploads and files once, clears the form and reads the list again', async () => {
    const { writes, reads } = await mount()
    fill()
    await send()
    expect(writes).toEqual([SIGN, FINAL])
    expect(upload).toHaveBeenCalledTimes(1)
    expect(upload).toHaveBeenCalledWith('company-card-receipts', 'u/r.png', 't', FILE, { contentType: 'image/png' })
    expect(screen.getByText(/Filed with accounts/)).toBeTruthy()
    expect(screen.getByLabelText(/Note/).value).toBe('')
    expect(reads).toHaveLength(2)
  })
  it.each([['refused', () => ({ status: 502, json: { success: false, error: 'Could not file the receipt with accounts.' } }), 'Could not file the receipt with accounts.'], ['no answer', () => LOST, null]])('%s: keeps the note and the card, and never says filed', async (_, write, text) => {
    await mount({ write })
    fill()
    await send()
    if (text) expect(screen.getByText(text)).toBeTruthy()
    expect(screen.queryByText(/Filed with accounts/)).toBeNull()
    expect(screen.getByLabelText(/Note/).value).toBe(' For the open day ')
    expect(screen.getByLabelText(/Card \(last 4\)/).value).toBe('1234')
  })
  it('a failed upload files nothing; a wrong type or a short card number asks nothing', async () => {
    const { writes } = await mount()
    upload.mockResolvedValue({ error: { message: 'gone' } })
    fill()
    await send()
    expect(writes).toEqual([SIGN])
    expect(screen.getByText('The photo did not upload, so nothing was filed: gone')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Card \(last 4\)/), { target: { value: '12' } })
    await send()
    expect(screen.getByText('Card last-4 must be exactly 4 digits.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/^Receipt/), { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } })
    await send()
    expect(screen.getByText(/Only a PDF or photo/)).toBeTruthy()
    expect(writes).toEqual([SIGN])
  })
  it('opens one receipt', async () => {
    const { reads } = await mount()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /4242/ })) })
    expect(reads.slice(1).sort()).toEqual(['/api/card-receipts/r1', '/api/card-receipts/r1/receipt'])
    expect(screen.getByRole('link', { name: /Open in new tab/ }).getAttribute('href')).toBe('https://files.example.test/r')
  })
})
