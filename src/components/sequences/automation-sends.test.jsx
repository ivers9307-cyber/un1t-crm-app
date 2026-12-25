// @vitest-environment jsdom
//
// LOOK.6: what each automation screen sends, pinned before its layout changed.
// These run by themselves and message real people, so opening one must send
// nothing, and saving one without an edit must send back exactly what was
// loaded. Made-up values only.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, waitFor, screen, within, act } from '@testing-library/react'

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => nav }))
vi.mock('@/components/AudienceBuilder', () => ({ default: () => null }))
vi.mock('@/components/communications/AudienceCount', () => ({ default: () => null }))

import { ToastProvider } from '@/components/ui'
import FlowEditor from './FlowEditor.jsx'
import SequenceSettings from './SequenceSettings.jsx'
import DraftBanner from './DraftBanner.jsx'
import AgentPanel from './AgentPanel.jsx'
import DeleteSequenceButton from './DeleteSequenceButton.jsx'
import NewSequenceButton from './NewSequenceButton.jsx'
import { EmailTestButton } from './nodeEditing.jsx'
import CloneSequenceButton from '@/components/CloneSequenceButton'
import InstallTemplateButton from '@/components/InstallTemplateButton'
import SequenceTemplatePicker from '@/components/SequenceTemplatePicker'
import SequencePicker from '@/components/SequencePicker'
import AutomationPerformance from '@/components/automations/AutomationPerformance'
import AutomationsView from '@/components/automations/AutomationsView'
import ClassClimateCard from '@/components/automations/ClassClimateCard'
import BathroomClimateCard from '@/components/automations/BathroomClimateCard'
import { TRIGGER_TYPES, NODE_TYPES } from '@/lib/sequences/graph/schema'

let calls
let answers
const json = (status, body) => ({ ok: status < 400, status, json: async () => body })
const writes = () => calls.filter((c) => c.method !== 'GET')

beforeEach(() => {
  calls = []
  answers = {}
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET'
    calls.push({ method, url: String(url), body: init.body === undefined ? undefined : JSON.parse(init.body) })
    const answer = answers[`${method} ${url}`] ?? answers[method]
    if (answer instanceof Error) throw answer
    return answer || json(200, { success: true })
  }))
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.spyOn(window, 'alert').mockImplementation(() => {})
})
afterEach(async () => { await act(async () => {}); cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const show = async (ui) => {
  const out = render(<ToastProvider>{ui}</ToastProvider>)
  await act(async () => {})
  return out
}
const press = async (name) => {
  fireEvent.click(typeof name === 'string' || name instanceof RegExp ? screen.getByRole('button', { name }) : name)
  await act(async () => {})
}
/** Answers the question: yes is the dialog's last button, no is its first. */
const answer = async (yes) => {
  const dialog = screen.queryByRole('dialog')
  if (!dialog) return
  const buttons = within(dialog).getAllByRole('button')
  fireEvent.click(yes ? buttons[buttons.length - 1] : buttons[0])
  await act(async () => {})
}

const SEQ = { id: 'seq-1', location_id: 'loc-1', name: 'Welcome', status: 'draft' }

// One of every step the runner knows, both retired ones included, with values
// the editor has no control for (extra), and every branch question.
const STEPS = [
  { id: 'n1', type: 'email', config: { subject: 'Hello', html_content: '<p>Hi {{first_name}}</p>', template_id: null, extra: 'kept' } },
  { id: 'n2', type: 'email', config: { template_id: 'tpl-gone', subject: '', html_content: '' } },
  { id: 'n3', type: 'whatsapp', config: { template_id: 'wa-gone', variables: { 1: 'first_name', url_button: 'pay_link_suffix' } } },
  { id: 'n4', type: 'wait', config: { days: 400, hours: 5, minutes: 7 } },
  { id: 'n5', type: 'apply_tag', config: { tag: 'vip' } },
  { id: 'n6', type: 'update_field', config: { field: 'label', value: '' } },
  { id: 'n7', type: 'internal_task', config: { subject: 'Ring them', note: 'x', due_offset_minutes: null } },
  { id: 'n8', type: 'webhook', config: { url: 'https://example.test/hook', method: 'PUT', headers: { a: 'b' } } },
  { id: 'n9', type: 'glofox_provision', config: {} },
]
const RETIRED = [
  { id: 'r1', type: 'sms', config: { body: 'Old text' } },
  { id: 'r2', type: 'move_pipeline_stage', config: { stage_slug: 'member' } },
]
const PREDICATES = [
  { type: 'has_tag', tag: 'vip' },
  { type: 'booked_class_at_studio', within_days: 8 },
  { type: 'has_future_booking_at_studio' },
  { type: 'in_pipeline_stage_at_studio', stages: ['trial_done', 'made_up'] },
  { type: 'whatsapp_reply_since_enrolment' },
  { type: 'field_equals', field: 'label', value: 'hot' },
  { type: 'field_in', field: 'label', values: ['a', 'b'] },
]
function graphOf(steps) {
  const nodes = [...steps]
  const edges = steps.map((n, i) => ({ from: i ? steps[i - 1].id : 'trigger', to: n.id }))
  let from = { id: steps[steps.length - 1].id }
  PREDICATES.forEach((predicate, i) => {
    const b = `b${i}`
    const no = `w${i}`
    nodes.push({ id: b, type: 'branch', config: { predicate } }, { id: no, type: 'wait', config: { days: 0, hours: 1, minutes: 0 } })
    edges.push(from.label ? { from: from.id, to: b, label: from.label } : { from: from.id, to: b }, { from: b, to: no, label: 'no' })
    from = { id: b, label: 'yes' }
  })
  const last = `w${PREDICATES.length}`
  nodes.push({ id: last, type: 'wait', config: { days: 1, hours: 0, minutes: 0 } })
  edges.push({ from: from.id, to: last, label: 'yes' })
  return { version: 1, trigger: { type: 'tag_added', config: { tag: 'vip', extra: 1 } }, nodes, edges }
}
// Order is not part of a flow, so both sides are sorted the same way.
const sorted = (g) => ({
  ...g,
  nodes: [...g.nodes].sort((a, b) => (a.id < b.id ? -1 : 1)),
  edges: g.edges.map((e) => JSON.stringify([e.from, e.to, e.label ?? null])).sort(),
})

// The whole editor is drawn with every step open, which is slow on a busy machine.
vi.setConfig({ testTimeout: 20000 })

describe('the steps', () => {
  it('the example holds every step type there is', () => {
    const types = new Set(graphOf([...STEPS, ...RETIRED]).nodes.map((n) => n.type))
    expect([...types].sort()).toEqual([...NODE_TYPES].sort())
  })

  it('opening one, and opening every step in it, saves nothing', async () => {
    await show(<FlowEditor initialGraph={graphOf([...STEPS, ...RETIRED])} sequence={SEQ} />)
    expect(calls.map((c) => `${c.method} ${c.url}`).sort()).toEqual([
      'GET /api/templates?location_id=loc-1',
      'GET /api/whatsapp/templates?location_id=loc-1&status=APPROVED',
    ])
    for (let i = 0; i < screen.getAllByRole('button', { name: 'Edit' }).length; i++) await press(screen.getAllByRole('button', { name: 'Edit' })[i])
    expect(writes()).toEqual([])
    expect(screen.getByRole('button', { name: 'Save draft' }).disabled).toBe(true)
  })

  it('a draft saved with nothing different sends back every step, delay, condition and template as loaded', async () => {
    const graph = graphOf([...STEPS, ...RETIRED])
    await show(<FlowEditor initialGraph={graph} sequence={SEQ} />)
    await press(screen.getAllByRole('button', { name: 'Move down' })[0])
    await press(screen.getAllByRole('button', { name: 'Move up' })[1])
    await press('Save draft')
    expect(writes()).toEqual([{ method: 'PUT', url: '/api/sequences/seq-1/graph', body: { graph: expect.any(Object) } }])
    expect(Object.keys(writes()[0].body)).toEqual(['graph'])
    expect(sorted(writes()[0].body.graph)).toEqual(sorted(graph))
    expect(nav.refresh).not.toHaveBeenCalled()
  })

  it('publishing without an edit sends the same flow, once, then reloads the page', async () => {
    const graph = graphOf(STEPS)
    answers.POST = json(200, { success: true, steps: 24 })
    await show(<FlowEditor initialGraph={graph} sequence={SEQ} />)
    await press('Publish')
    expect(writes()).toHaveLength(1)
    expect(writes()[0]).toMatchObject({ method: 'POST', url: '/api/sequences/seq-1/graph/publish' })
    expect(Object.keys(writes()[0].body)).toEqual(['graph'])
    expect(sorted(writes()[0].body.graph)).toEqual(sorted(graph))
    expect(nav.refresh).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).toContain('Published. 24 steps live.')
  })

  it('pause and resume send only the state', async () => {
    const { rerender } = await show(<FlowEditor initialGraph={graphOf(STEPS)} sequence={{ ...SEQ, status: 'active' }} />)
    expect(screen.getByRole('button', { name: 'Republish' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
    await press('Pause')
    rerender(<ToastProvider><FlowEditor initialGraph={graphOf(STEPS)} sequence={{ ...SEQ, status: 'paused' }} /></ToastProvider>)
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()
    await press('Resume')
    expect(writes()).toEqual([
      { method: 'PUT', url: '/api/sequences/seq-1', body: { status: 'paused' } },
      { method: 'PUT', url: '/api/sequences/seq-1', body: { status: 'active' } },
    ])
  })

  it('a draft that could not be saved keeps the edit and can be saved again', async () => {
    answers.PUT = json(500, { success: false, error: 'Database unavailable' })
    await show(<FlowEditor initialGraph={graphOf(STEPS)} sequence={SEQ} />)
    await press(screen.getAllByRole('button', { name: 'Edit' })[0])
    fireEvent.change(screen.getByLabelText(/^Subject/), { target: { value: 'New words' } })
    expect(document.body.textContent).toContain('Unsaved changes')
    await press('Save draft')
    expect(document.body.textContent).toContain('Database unavailable')
    expect(screen.getByLabelText(/^Subject/).value).toBe('New words')
    expect(screen.getByRole('button', { name: 'Save draft' }).disabled).toBe(false)
  })

  it('a refused publish says why and keeps the flow', async () => {
    answers.POST = json(422, { success: false, error: 'Not published', issues: [{ message: 'Template not approved' }] })
    await show(<FlowEditor initialGraph={graphOf(STEPS)} sequence={SEQ} />)
    await press('Publish')
    expect(document.body.textContent).toContain('Not published')
    expect(document.body.textContent).toContain('Template not approved')
    expect(nav.refresh).not.toHaveBeenCalled()
  })
})

describe('settings and trigger', () => {
  const STORED = {
    ...SEQ, status: 'paused', description: 'Memo', goal_config: { type: 'tag_added', tag: 'done', extra: 2 },
    send_window: { start_hour: 8, end_hour: 21, skip_days: [0, 6], tz: 'Europe/Dublin' }, re_enrolment_cooldown_days: 30,
    trigger_config: { tag: 'vip', from_status: 'made_up', to_status: 'gone', segment_id: 'seg-gone', hours_before: 48, days_after: 90, from_field: 'joined_at', signal: 'last_booking_at', days_inactive: 12, unknown_key: true },
    audience_filter: { logic: 'or', filters: [{ field: 'tags', op: 'contains', value: 'vip' }] },
    webhook_token: 'c'.repeat(32), has_webhook_secret: true,
  }
  const openSettings = async (sequence) => {
    await show(<SequenceSettings sequence={sequence} locationTimeZone="Europe/Dublin" />)
    await press(/Settings & trigger/)
  }
  const saveUnchanged = async (sequence) => {
    await openSettings(sequence)
    const name = screen.getByLabelText('Name')
    fireEvent.change(name, { target: { value: 'x' } })
    fireEvent.change(name, { target: { value: sequence.name } })
    await press('Save settings')
    return writes()
  }

  it('opening the panel saves nothing', async () => {
    await openSettings(STORED)
    expect(calls.map((c) => `${c.method} ${c.url}`).sort()).toEqual([
      'GET /api/contacts/segments?location_id=loc-1', 'GET /api/locations/loc-1/stage-coverage',
    ])
  })

  it.each([...TRIGGER_TYPES, 'status_change'])('trigger "%s" and everything beside it goes back as loaded', async (trigger_type) => {
    expect(await saveUnchanged({ ...STORED, trigger_type })).toEqual([{
      method: 'PUT', url: '/api/sequences/seq-1',
      body: {
        name: 'Welcome', status: 'paused', description: 'Memo', goal_config: STORED.goal_config, send_window: STORED.send_window,
        re_enrolment_cooldown_days: 30, trigger_type, trigger_config: STORED.trigger_config, audience_filter: STORED.audience_filter,
      },
    }])
  })

  it.each([
    { type: 'pipeline_stage', value: 'made_up' }, { type: 'membership_state', value: 'locked' }, { type: 'booked_since_enrolment' }, { type: 'booking_made' }, null,
  ])('goal %j goes back as loaded', async (goal_config) => {
    const [{ body }] = await saveUnchanged({ ...STORED, trigger_type: 'manual', goal_config, send_window: null, audience_filter: null, description: null })
    expect(body).toMatchObject({ goal_config, send_window: null, audience_filter: null, description: null })
  })

  it('archiving is a settings save with that status', async () => {
    await openSettings({ ...STORED, trigger_type: 'manual' })
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'archived' } })
    await press('Save settings')
    expect(writes()).toHaveLength(1)
    expect(writes()[0].body.status).toBe('archived')
  })

  it('a new webhook address is asked for once, by its button only', async () => {
    answers.PUT = json(200, { success: true, sequence: { webhook_token: 'd'.repeat(32) } })
    await openSettings({ ...STORED, trigger_type: 'webhook' })
    expect(document.body.textContent).toContain(`/api/webhooks/sequence/${'c'.repeat(32)}`)
    await press(/Regenerate/)
    await answer(true)
    expect(writes()).toEqual([{ method: 'PUT', url: '/api/sequences/seq-1', body: { trigger_type: 'webhook', rotate_webhook_token: true } }])
    expect(document.body.textContent).toContain(`/api/webhooks/sequence/${'d'.repeat(32)}`)
  })

  it('settings that could not be saved keep every edit', async () => {
    answers.PUT = json(500, { success: false, error: 'Database unavailable' })
    await openSettings({ ...STORED, trigger_type: 'tag_added' })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed' } })
    await press('Save settings')
    expect(document.body.textContent).toContain('Database unavailable')
    expect(screen.getByLabelText('Name').value).toBe('Renamed')
    expect(screen.getByRole('button', { name: 'Save settings' }).disabled).toBe(false)
  })
})

describe('the draft', () => {
  const banner = <DraftBanner sequenceId="seq-1" isDraft isPublished />
  it('discarding asks first, then deletes the draft once', async () => {
    await show(banner)
    await press('Discard draft')
    await answer(true)
    expect(calls).toEqual([{ method: 'DELETE', url: '/api/sequences/seq-1/graph', body: undefined }])
    expect(nav.refresh).toHaveBeenCalledTimes(1)
  })
  it('saying no keeps it', async () => {
    window.confirm.mockReturnValue(false)
    await show(banner)
    await press('Discard draft')
    await answer(false)
    expect(calls).toEqual([])
  })
  it('the assistant is asked with the typed words only', async () => {
    await show(<AgentPanel sequenceId="seq-1" />)
    await press(/Build with AI/)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'A short welcome' } })
    await press('Generate draft')
    expect(calls).toEqual([{ method: 'POST', url: '/api/sequences/seq-1/graph/agent', body: { prompt: 'A short welcome' } }])
    expect(nav.refresh).toHaveBeenCalledTimes(1)
  })
  it('a test email carries the step as it stands', async () => {
    answers.POST = json(200, { success: true, data: { to: 'me@example.test' } })
    await show(<EmailTestButton sequenceId="seq-1" config={{ subject: 'Hi', html_content: '', template_id: 'tpl-1', extra: 1 }} />)
    await press(/Send me a test/)
    expect(calls).toEqual([{ method: 'POST', url: '/api/sequences/seq-1/test-email', body: { subject: 'Hi', html_content: null, template_id: 'tpl-1' } }])
    expect(document.body.textContent).toContain('Sent to me@example.test.')
  })
})

describe('the list', () => {
  it('deleting asks first and names it, then deletes once', async () => {
    await show(<DeleteSequenceButton sequenceId="seq-1" sequenceName="Welcome" />)
    await press(/^Delete/)
    await answer(true)
    expect(calls).toEqual([{ method: 'DELETE', url: '/api/sequences/seq-1', body: undefined }])
    expect(nav.refresh).toHaveBeenCalledTimes(1)
  })
  it('saying no deletes nothing', async () => {
    window.confirm.mockReturnValue(false)
    await show(<DeleteSequenceButton sequenceId="seq-1" sequenceName="Welcome" />)
    await press(/^Delete/)
    await answer(false)
    expect(calls).toEqual([])
  })
  it('a new one is a blank draft, opened once made', async () => {
    answers.POST = json(200, { success: true, sequence: { id: 'seq-9' } })
    await show(<NewSequenceButton />)
    await press('New automation')
    expect(calls).toEqual([{ method: 'POST', url: '/api/sequences', body: { name: 'Untitled Sequence' } }])
    expect(nav.push).toHaveBeenCalledWith('/automations/seq-9')
  })
  it('cloning posts once and opens the copy', async () => {
    answers.POST = json(200, { success: true, data: { sequence_id: 'seq-8' } })
    await show(<CloneSequenceButton sequenceId="seq-1" sequenceName="Welcome" />)
    await press('Clone Welcome')
    expect(calls).toEqual([{ method: 'POST', url: '/api/sequences/seq-1/clone', body: undefined }])
    expect(nav.push).toHaveBeenCalledWith('/automations/seq-8')
  })
  it('installing a recipe sends its id and opens the draft', async () => {
    answers.POST = json(200, { success: true, data: { sequence_id: 'seq-7' } })
    await show(<InstallTemplateButton templateId="welcome" templateName="Welcome" />)
    await press('Install Welcome')
    expect(calls).toEqual([{ method: 'POST', url: '/api/sequences/from-template', body: { template_id: 'welcome' } }])
    expect(nav.push).toHaveBeenCalledWith('/automations/seq-7')
  })
  it('the recipe window reads the list when first opened, and sends the one picked', async () => {
    answers.GET = json(200, { success: true, data: [{ id: 'r1', name: 'Win back', description: 'x', category: 'Leads', trigger_type: 'tag_added', step_count: 2 }] })
    answers.POST = json(200, { success: true, data: { sequence_id: 'seq-6' } })
    await show(<SequenceTemplatePicker />)
    expect(calls).toEqual([])
    await press(/Use a recipe/)
    await press(/Win back/)
    expect(calls).toEqual([
      { method: 'GET', url: '/api/sequences/from-template', body: undefined },
      { method: 'POST', url: '/api/sequences/from-template', body: { template_id: 'r1' } },
    ])
    expect(nav.push).toHaveBeenCalledWith('/automations/seq-6')
  })
})

describe('people in it', () => {
  it('adding people shows a preview first, then adds them once', async () => {
    const onSuccess = vi.fn()
    answers.GET = json(200, { success: true, sequences: [
      { id: 'seq-2', name: 'Paused one', status: 'paused', trigger_type: 'manual' }, { id: 'seq-1', name: 'Welcome', status: 'active', trigger_type: 'tag_added' },
    ] })
    answers.POST = json(200, { success: true, would_enrol: 1, already_active: 1, ignored_invalid: 0, total_requested: 2, sample: [], enrolled: 1, skipped: 1 })
    await show(<SequencePicker contactIds={['c1', 'c2']} locationId="loc 1" onSuccess={onSuccess} />)
    expect(screen.queryByText('Paused one')).toBeNull()
    await press(/Welcome/)
    await press('Enrol 1 contact')
    expect(calls).toEqual([
      { method: 'GET', url: '/api/sequences?location_id=loc%201', body: undefined },
      { method: 'POST', url: '/api/sequences/seq-1/enrol', body: { contact_ids: ['c1', 'c2'], source_ref: 'ui', dry_run: true } },
      { method: 'POST', url: '/api/sequences/seq-1/enrol', body: { contact_ids: ['c1', 'c2'], source_ref: 'ui' } },
    ])
    expect(onSuccess).toHaveBeenCalledWith({ enrolled: 1, skipped: 1, ignored_invalid: 0, sequence: expect.objectContaining({ id: 'seq-1' }) })
  })

  it('resuming a stopped run posts once for that run', async () => {
    answers['GET /api/sequences/seq-1/stats'] = json(200, { success: true, data: { enrolments: { total: 1, active: 0, completed: 0, exited: 0, paused: 1 }, exit_reasons: {}, per_step: {} } })
    answers['GET /api/sequences/seq-1/runs'] = json(200, { success: true, data: { runs: [{ id: 'run-1', contact_id: 'c1', contact_name: 'Ada Example', state: 'paused', outcome: 'Paused: error', enrolled_at: '2026-12-01T10:00:00Z' }] } })
    await show(<AutomationPerformance sequenceId="seq-1" steps={[]} canManageEnrolments />)
    await waitFor(() => expect(screen.getByText('Ada Example')).toBeTruthy())
    await press(/Resume/)
    expect(writes()).toEqual([{ method: 'POST', url: '/api/sequences/seq-1/enrollments/run-1/resume', body: undefined }])
  })
})

describe('the quick automations', () => {
  const card = { key: 'glofox_lead_provisioning', label: 'New leads', description: 'x', enabled: false, supportsBackfill: true, reviewBase: '/review', status: { available: true, trialConfigured: true } }

  it('the switch sends only on or off, and goes back when it was refused', async () => {
    await show(<AutomationsView locationId="loc-1" cards={[card]} />)
    await press('Turn automation on')
    expect(calls).toEqual([{ method: 'PUT', url: '/api/automations/glofox_lead_provisioning', body: { location_id: 'loc-1', enabled: true } }])
    answers.PUT = json(500, { success: false, error: 'Not saved' })
    await press('Turn automation off')
    expect(calls[1].body).toEqual({ location_id: 'loc-1', enabled: false })
    expect(document.body.textContent).toContain('Not saved')
    expect(screen.getByRole('button', { name: 'Turn automation off' })).toBeTruthy()
  })

  it('existing leads are counted, then pushed in batches until none are left', async () => {
    answers.GET = json(200, { success: true, data: { eligible: 25 } })
    await show(<AutomationsView locationId="loc-1" cards={[card]} />)
    await press(/Push existing/)
    expect(document.body.textContent).toContain('This will create 25 Glofox accounts')
    const batch = (processed, remaining) => json(200, { success: true, data: { processed, remaining, created: processed, linked: 0, needs_review: 0, failed: 0 } })
    const queue = [batch(20, 5), batch(5, 0)]
    Object.defineProperty(answers, 'POST', { get: () => queue.shift(), configurable: true })
    await press('Run now')
    await waitFor(() => expect(document.body.textContent).toContain('25 created'))
    const one = { method: 'POST', url: '/api/automations/glofox_lead_provisioning/backfill', body: { location_id: 'loc-1' } }
    expect(calls).toEqual([{ method: 'GET', url: '/api/automations/glofox_lead_provisioning/backfill?location_id=loc-1', body: undefined }, one, one])
  })

  const DEVICES = [{ id: 'ac-1', label: 'Main hall', enabled: true }, { id: 'ac-2', label: 'Old unit', enabled: false }]
  it.each([
    [ClassClimateCard, 'class_climate', { offset_on_min: 0, offset_off_min: 7 }],
    [BathroomClimateCard, 'bathroom_climate', { delay_after_start_min: 0, run_duration_min: 12 }],
  ])('%s: saved without an edit, the settings go back as loaded', async (Climate, key, minutes) => {
    const config = { device_ids: ['ac-1', 'ac-2'], ...minutes, class_filter: ['Power', 'Tempo'], excluded_slots: ['Thu 06:00'] }
    await show(<Climate locationId="loc-1" timezone="Europe/Dublin" glofoxConnected devices={DEVICES} initialEnabled initialConfig={config} />)
    expect(writes()).toEqual([])
    await press('Save settings')
    await press('Turn automation off')
    await press(/Run schedule check now/)
    await press('Preview only')
    await press(/Test AC now/)
    await waitFor(() => expect(writes()).toHaveLength(6))
    expect(writes()).toEqual([
      { method: 'PUT', url: `/api/automations/${key}`, body: { location_id: 'loc-1', enabled: true, config } },
      { method: 'PUT', url: `/api/automations/${key}`, body: { location_id: 'loc-1', enabled: false, config } },
      { method: 'POST', url: `/api/automations/${key}/run-now`, body: { location_id: 'loc-1', dry_run: false } },
      { method: 'POST', url: `/api/automations/${key}/run-now`, body: { location_id: 'loc-1', dry_run: true } },
      { method: 'POST', url: '/api/studio-management/ac/devices/ac-1/turn-on', body: undefined },
      { method: 'POST', url: '/api/studio-management/ac/devices/ac-2/turn-on', body: undefined },
    ])
  })
})
