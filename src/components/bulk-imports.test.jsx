// @vitest-environment jsdom
//
// LOOK.7.7: the imports that write to many people at once. What a check sends,
// what a run sends, that a run cannot be started twice, and what the counts
// say. Written against the screens as they were before the redesign.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'

vi.mock('@/lib/use-studio-stages', () => ({ useStudioStages: () => ({ bySlug: new Map() }) }))

import GlofoxImportClient from './GlofoxImportClient'
import GlofoxPushReviewTab from './GlofoxPushReviewTab'
import GlofoxInvoiceBackfillTab from './GlofoxInvoiceBackfillTab'
import GlofoxAdminTabs from './GlofoxAdminTabs'
import PipelineReclassifyTab from './PipelineReclassifyTab'
import MarketingPreferencesImportPanel from './MarketingPreferencesImportPanel'

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) })
const never = () => new Promise(() => {})
let calls, read, answer
beforeEach(() => {
  calls = []
  read = () => reply({ success: true, events: [], count: 0 })
  answer = () => reply({ ok: true, success: true })
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (!init.method) return read(String(url))
    const body = init.body instanceof FormData ? Object.fromEntries(init.body.entries()) : init.body ? JSON.parse(init.body) : null
    calls.push([init.method, String(url), body])
    return answer(body)
  }))
  vi.stubGlobal('confirm', () => { throw new Error('the browser pop-up was used') })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const show = async (el) => { let v; await act(async () => { v = render(el) }); return v }
const press = async (el) => { await act(async () => { fireEvent.click(el) }) }
const type = (el, value) => fireEvent.change(el, { target: { value } })
const button = (name) => screen.getByRole('button', { name })
const text = () => document.body.textContent.replace(/\s+/g, ' ')
const CSV = new File(['email,email_marketing\npat@example.test,yes'], 'prefs.csv', { type: 'text/csv' })
const pick = (container, file = CSV) => act(async () => { fireEvent.change(container.querySelector('input[type=file]'), { target: { files: file ? [file] : [] } }) })
/** Presses, then answers the question that press asks; returns the question. */
async function pressAndAnswer(el, yes) {
  let asked = null
  vi.stubGlobal('confirm', (q) => { asked = q; return yes })
  await press(el)
  const dialog = screen.queryByRole('dialog')
  if (!dialog) return asked
  asked = dialog.textContent
  const buttons = within(dialog).getAllByRole('button')
  await press(yes ? buttons.at(-1) : buttons.at(-2))
  return asked
}

describe('members from Glofox', () => {
  const PROPS = { activeLocationId: 'L1', activeLocationName: 'Riverside', crmContactsLinked: 12, crmContactsTotal: 340, recentRuns: [] }
  const PAGE = { ok: true, fetched: 50, total_available: 120, has_more: true, summary: { create: 3, update: 40, leave: 6, ambiguous: 1, invalid: 0, error: 0 }, processed: [{ glofox_member_id: 'abcdefghijklmnop', name: 'Pat Example', action: 'create', deal: { action: 'created', stage_slug: 'new_lead' }, interactions: { synced: 2 } }] }
  const sent = (over = {}) => ({ location_id: 'L1', mode: 'glofox_pull', filters: {}, pagination: { skip: 0, limit: 50 }, dry_run: true, ...over })
  const bodies = () => calls.map(([, , b]) => b)

  it('opening it sends nothing, and Apply waits for a preview', async () => {
    await show(<GlofoxImportClient {...PROPS} />)
    expect(calls).toEqual([])
    expect(button('Apply this batch').disabled).toBe(true)
    await press(button('Apply this batch'))
    expect(calls).toEqual([])
  })

  it('Apply sends exactly the page that was previewed, written this time, and moves on by what was fetched', async () => {
    await show(<GlofoxImportClient {...PROPS} />)
    await press(button('TRIAL'))
    await press(button('MEMBER'))
    type(document.querySelector('input[type=date]'), '2026-12-01')
    answer = () => reply(PAGE)
    await press(button('Preview batch'))
    const filters = { lead_status: ['TRIAL', 'MEMBER'], modified: { start: 1796083200 } }
    expect(calls[0]).toEqual(['POST', '/api/glofox/bulk-sync', sent({ filters })])
    expect(text()).toContain('Preview (no DB writes)')
    await press(button('Apply this batch'))
    expect(bodies()[1]).toEqual(sent({ filters, dry_run: false }))
    expect(text()).toMatch(/1 page · 50 members · of ~120 total/)
    // The next page needs its own preview.
    expect(button('Apply this batch').disabled).toBe(true)
    await press(button('Preview batch'))
    expect(bodies()[2]).toEqual(sent({ filters, pagination: { skip: 50, limit: 50 } }))
  })

  it('while one is running nothing else can start', async () => {
    await show(<GlofoxImportClient {...PROPS} />)
    answer = never
    await press(button('Auto-paginate (apply all)'))
    for (const name of [/Preview batch/, /Apply this batch/, /Paginating|Auto-paginate/, 'Reset']) {
      expect(button(name).disabled).toBe(true)
      await press(button(name))
    }
    expect(calls).toHaveLength(1)
  })

  it('all pages: one after another from the start, until there are no more, adding up what was done', async () => {
    await show(<GlofoxImportClient {...PROPS} />)
    let page = 0
    answer = () => reply({ ...PAGE, fetched: page < 2 ? 50 : 20, has_more: ++page < 3 })
    await press(button('Auto-paginate (apply all)'))
    expect(bodies()).toEqual([0, 50, 100].map((skip) => sent({ dry_run: false, pagination: { skip, limit: 50 } })))
    expect(text()).toMatch(/3 pages · 120 members/)
    expect(text()).toMatch(/Create ?9/)
    expect(text()).toMatch(/Update ?120/)
  })

  it('a page that fails part way stops there and says why; what was done still counts', async () => {
    await show(<GlofoxImportClient {...PROPS} />)
    let page = 0
    answer = () => (++page === 1 ? reply(PAGE) : reply({ ok: false, error: 'Glofox said no.' }, 502))
    await press(button('Auto-paginate (apply all)'))
    expect(calls).toHaveLength(2)
    expect(text()).toContain('Glofox said no.')
    expect(text()).toMatch(/1 page · 50 members/)
    expect(document.querySelector('input[type=number]').value).toBe('50')
  })

  it('cut off by the clock says so in words', async () => {
    await show(<GlofoxImportClient {...PROPS} />)
    answer = () => ({ ok: false, status: 504, json: async () => { throw new SyntaxError('x') } })
    await press(button('Preview batch'))
    expect(text()).toContain('The page took too long and was cut off (HTTP 504).')
  })

  it('re-sync goes through the people already linked, with no filter; nobody linked means it cannot be chosen', async () => {
    await show(<GlofoxImportClient {...PROPS} />)
    await press(button(/Re-sync linked CRM contacts \(12\)/))
    expect(document.querySelector('input[type=date]')).toBeNull()
    answer = () => reply(PAGE)
    await press(button('Preview batch'))
    expect(bodies()).toEqual([sent({ mode: 'crm_resync' })])
    cleanup()
    await show(<GlofoxImportClient {...PROPS} crmContactsLinked={0} />)
    expect(button(/Re-sync linked CRM contacts \(0\)/).disabled).toBe(true)
  })

  it('shows the last runs with what each did', async () => {
    await show(<GlofoxImportClient {...PROPS} recentRuns={[{ id: 'r1', started_at: '2026-12-20T03:00:00Z', status: 'failed', duration_ms: 12300, leads_processed: 80, pages_fetched: 2, summary: { create: 1, update: 0 }, first_error: 'Glofox timed out' }]} />)
    for (const t of ['failed', '12.3s', '80', 'Glofox timed out']) expect(text()).toContain(t)
  })
})

describe('re-placing every contact on the boards', () => {
  const RESULT = { ok: true, contacts_seen: 200, deals_moved: 5, deals_unchanged: 190, deals_created: 2, errors: 1, movement_matrix: { new_lead: { first_class: 4 }, '': { new_lead: 1 } }, samples: [{ contact_name: 'Pat Example', from_slug: 'new_lead', to_slug: 'first_class' }], run_id: 'run-1' }

  it('Preview only looks', async () => {
    await show(<PipelineReclassifyTab locationId="L1" />)
    answer = () => reply(RESULT)
    await press(button('Preview moves'))
    expect(calls).toEqual([['POST', '/api/admin/pipeline-reclassify', { dry_run: true, source: 'manual' }]])
    for (const t of ['200 contacts seen', 'New Leads', '1st Class Completed', '(no deal yet)', 'Pat Example']) expect(text()).toContain(t)
  })

  it('Commit asks first; no sends nothing, yes runs once', async () => {
    await show(<PipelineReclassifyTab locationId="L1" />)
    const asked = await pressAndAnswer(button('Commit re-classification'), false)
    expect(asked).toMatch(/move every out-of-place deal to its classifier-recommended stage/)
    expect(calls).toEqual([])
    answer = never
    await pressAndAnswer(button('Commit re-classification'), true)
    expect(button('Commit re-classification').disabled).toBe(true)
    await press(button('Commit re-classification'))
    await press(button('Preview moves'))
    expect(calls).toEqual([['POST', '/api/admin/pipeline-reclassify', { dry_run: false, source: 'backfill' }]])
  })

  it('a failure says why', async () => {
    await show(<PipelineReclassifyTab locationId="L1" />)
    answer = () => reply({ ok: false, error: 'Master only' }, 403)
    await press(button('Preview moves'))
    expect(text()).toContain('Master only')
  })
})

describe('marketing preferences', () => {
  const URL_ = '/api/admin/marketing-preferences-import'
  const PREVIEW = { success: true, mode: 'preview', mapping: { email_marketing: 'Subscribed' }, stats: { total_rows: 10, matched_contacts: 6, matched_by_email: 5, matched_by_phone: 1, unmatched: 3, unmatched_email: 3, classpass_skipped: 1 }, contacts_to_change: 6, samples: { matched: [{ email: 'pat@example.test', matched_by: 'email', prefs: { email_marketing: false } }], unmatched: ['no@example.test'], classpass: ['cp@example.test'] } }

  it('no file, nothing to press', async () => {
    await show(<MarketingPreferencesImportPanel />)
    expect(button('Preview').disabled).toBe(true)
    expect(button('Commit import').disabled).toBe(true)
  })

  it('Preview sends the file with preview=1 and shows what would change', async () => {
    const { container } = await show(<MarketingPreferencesImportPanel />)
    await pick(container)
    answer = () => reply(PREVIEW)
    await press(button('Preview'))
    expect(calls).toHaveLength(1)
    expect(calls[0].slice(0, 2)).toEqual(['POST', `${URL_}?preview=1`])
    expect(calls[0][2].file.name).toBe('prefs.csv')
    expect(text()).toMatch(/6 contacts will change/)
    for (const t of ['Subscribed', 'pat@example.test', 'Unmatched emails (3 total', 'ClassPass skipped (1 total']) expect(text()).toContain(t)
  })

  it('Commit asks first, then sends the same file once', async () => {
    const { container } = await show(<MarketingPreferencesImportPanel />)
    await pick(container)
    answer = () => reply(PREVIEW)
    await press(button('Preview'))
    const asked = await pressAndAnswer(button('Commit import'), false)
    expect(asked).toMatch(/write the imported preferences to every matched contact/)
    expect(calls).toHaveLength(1)
    answer = never
    await pressAndAnswer(button('Commit import'), true)
    expect(button('Commit import').disabled).toBe(true)
    await press(button('Commit import'))
    await press(button('Preview'))
    expect(calls).toHaveLength(2)
    expect(calls[1][1]).toBe(URL_)
    expect(calls[1][2].file).toEqual(calls[0][2].file)
  })

  it('after a commit the counts are the server\'s', async () => {
    const { container } = await show(<MarketingPreferencesImportPanel />)
    await pick(container)
    answer = () => reply({ ...PREVIEW, mode: 'commit', contacts_to_change: undefined, contacts_changed: 1, contacts_unchanged: 5, errors: 1, error_sample: [{ id: 'c9' }] })
    await pressAndAnswer(button('Commit import'), true)
    expect(text()).toMatch(/1 contact updated/)
    expect(text()).toMatch(/Errors \(1\)/)
    expect(text()).toContain('c9')
  })

  it('a new file takes the last answer away', async () => {
    const { container } = await show(<MarketingPreferencesImportPanel />)
    await pick(container)
    answer = () => reply(PREVIEW)
    await press(button('Preview'))
    await pick(container, new File(['x'], 'other.csv'))
    expect(text()).not.toMatch(/will change/)
  })

  it('a refusal says why and lists the columns it saw', async () => {
    const { container } = await show(<MarketingPreferencesImportPanel />)
    await pick(container)
    answer = () => reply({ success: false, error: 'No preference columns.', headers: ['Name', 'Town'] }, 400)
    await press(button('Preview'))
    expect(text()).toContain('No preference columns.')
    expect(text()).toContain('Name · Town')
    expect(button('Preview').disabled).toBe(false)
  })
})

describe('old invoices from a file', () => {
  it('sends the file once and shows the four counts', async () => {
    const { container } = await show(<GlofoxInvoiceBackfillTab />)
    expect(button('Import CSV').disabled).toBe(true)
    await pick(container)
    answer = () => reply({ ok: true, fetched: 40, upserted: 31, contacts_updated: 22, skipped: 9, detected_columns: { invoice_id: 'Invoice No', email: null }, failed_sample: [{ row: 3, reason: 'no_invoice_id' }] })
    await act(async () => { fireEvent.submit(button('Import CSV').closest('form')) })
    expect(calls).toHaveLength(1)
    expect(calls[0].slice(0, 2)).toEqual(['POST', '/api/admin/glofox-invoice-csv-import'])
    expect(calls[0][2].file.name).toBe('prefs.csv')
    for (const t of ['40', '31', '22', '9', 'Invoice No', 'no_invoice_id', 'Failed sample (1)']) expect(text()).toContain(t)
  })

  it('a refusal lists the columns it saw', async () => {
    const { container } = await show(<GlofoxInvoiceBackfillTab />)
    await pick(container)
    answer = () => reply({ ok: false, error: 'No invoice column.', headers: ['Name'] }, 400)
    await act(async () => { fireEvent.submit(button('Import CSV').closest('form')) })
    expect(text()).toContain('No invoice column.')
    expect(text()).toContain('Headers seen: Name')
  })
})

describe('pushes that need a look', () => {
  const EVENTS = [
    { id: 'p1', status: 'failed', source: 'booking_form', contact_id: 'c1', created_at: new Date().toISOString(), error_message: 'No such plan', contacts: { name: 'Pat Example', email: 'pat@example.test' } },
    { id: 'p2', status: 'needs_review', source: 'cron', contact_id: 'c2', created_at: new Date().toISOString(), contacts: null },
  ]

  it('Retry and Mark reviewed act on their own row, once, and read the list again', async () => {
    read = () => reply({ success: true, events: EVENTS })
    await show(<GlofoxPushReviewTab />)
    expect(screen.getAllByRole('link', { name: /Contact/ })[0].getAttribute('href')).toBe('/contacts/c1')
    answer = () => reply({ success: true, result: { status: 'success' } })
    await press(screen.getAllByRole('button', { name: /Retry/ })[0])
    expect(text()).toContain('Retry → success')
    await press(screen.getAllByRole('button', { name: /Mark reviewed/ })[1])
    expect(calls).toEqual([
      ['POST', '/api/admin/glofox-push-events/p1/retry', null],
      ['POST', '/api/admin/glofox-push-events/p2/dismiss', null],
    ])
    expect(fetch.mock.calls.filter(([, o]) => !o?.method)).toHaveLength(3)
  })

  it('unread is a problem, not "All clear"', async () => {
    read = () => reply({ success: false, error: 'Could not load the push events.' }, 500)
    await show(<GlofoxPushReviewTab />)
    expect(text()).toContain('Could not load the push events.')
    expect(text()).not.toContain('All clear')
  })
})

describe('the four tabs', () => {
  it('opens on Import and counts what is waiting for review', async () => {
    read = () => reply({ success: true, count: 7, events: [] })
    await show(<GlofoxAdminTabs activeLocationId="L1" activeLocationName="Riverside" crmContactsLinked={1} crmContactsTotal={2} recentRuns={[]} />)
    expect(button('Preview batch')).toBeTruthy()
    const names = screen.getAllByRole('button').slice(0, 4).map((b) => b.textContent.trim())
    expect(names).toEqual(['Import', 'Review7', 'Invoice backfill', 'Re-classify'])
    await press(button(/Re-classify/))
    expect(button('Commit re-classification')).toBeTruthy()
    expect(calls).toEqual([])
  })
})

describe('what could not be read, and answers that never came', () => {
  const PROPS = { activeLocationId: 'L1', activeLocationName: 'Riverside', crmContactsLinked: 12, crmContactsTotal: 340, recentRuns: [] }
  const lost = () => { throw new TypeError('Failed to fetch') }

  it('counts and runs that could not be read are never 0 or "No runs yet"', async () => {
    await show(<GlofoxImportClient {...PROPS} crmContactsLinked={null} crmContactsTotal={null} recentRuns={null} />)
    expect(screen.getAllByText('Not known')).toHaveLength(3)
    expect(text()).toContain('The recent runs could not be read')
    expect(text()).not.toMatch(/No runs yet|never/)
    expect(button(/Re-sync linked CRM contacts/).disabled).toBe(true)
  })

  it('a run whose answer never came is "not known"; a check is only not loaded', async () => {
    const { container } = await show(<MarketingPreferencesImportPanel />)
    await pick(container)
    answer = lost
    await press(button('Preview'))
    expect(text()).toContain('Could not load the preview')
    await pressAndAnswer(button('Commit import'), true)
    expect(text()).toContain('not known which preferences were saved')
    cleanup()
    await show(<PipelineReclassifyTab locationId="L1" />)
    await pressAndAnswer(button('Commit re-classification'), true)
    expect(text()).toContain('not known whether the deals were moved')
    cleanup()
    const invoices = await show(<GlofoxInvoiceBackfillTab />)
    await pick(invoices.container)
    await act(async () => { fireEvent.submit(invoices.container.querySelector('form')) })
    expect(text()).toContain('not known whether the invoices were saved')
  })
})
