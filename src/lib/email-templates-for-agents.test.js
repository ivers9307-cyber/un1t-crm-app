import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import {
  EXCLUDED_TEMPLATE_CATEGORIES, usedTemplateIds, listMarketingTemplates, loadMarketingTemplate,
  sequenceTemplateIds, isReservedTemplateName, isExcludedTemplateCategory, templateBodyIsAgents,
} from './email-templates-for-agents.js'

const LOC = 'loc-1'

// tables: { table: { rows: [...] | error } }; supports eq/in/not/order/range/limit/maybeSingle.
function makeDb(tables) {
  const calls = []
  return {
    calls,
    from(table) {
      const q = { table, filters: [], range: null, limit: null }
      calls.push(q)
      const def = tables[table] ?? { rows: [] }
      const run = () => {
        if (def.error) return { data: null, error: { message: def.error } }
        let rows = def.rows.filter((r) => q.filters.every(([k, op, v]) => (op === 'eq' ? r[k] === v : op === 'in' ? v.includes(r[k]) : r[k] != null)))
        if (q.range) rows = rows.slice(q.range[0], q.range[1] + 1)
        if (q.limit != null) rows = rows.slice(0, q.limit)
        return { data: rows, error: null }
      }
      const b = {
        select: () => b,
        eq: (k, v) => { q.filters.push([k, 'eq', v]); return b },
        in: (k, v) => { q.filters.push([k, 'in', v]); return b },
        not: (k) => { q.filters.push([k, 'notnull']); return b },
        order: () => b,
        range: (a, z) => { q.range = [a, z]; return b },
        limit: (n) => { q.limit = n; return b },
        maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error } },
        then: (res, rej) => Promise.resolve(run()).then(res, rej),
      }
      return b
    },
  }
}

const T = (id, name, category = 'marketing', extra = {}) => ({
  id, location_id: LOC, name, subject: `${name} subject`, category, description: null,
  html_content: '<p>Hi {{first_name}}</p>', design_json: { a: 1 }, ...extra,
})

function fixture(over = {}) {
  return {
    email_templates: { rows: [
      T('t-promo', 'Promo'), T('t-news', 'Newsletter', null),
      T('t-trans', 'Booking confirmed', 'transactional'), T('t-rem', 'Reminder', 'reminder'),
      T('t-conf', 'Event confirmation'), T('t-evrem', 'Event reminder'), T('t-race', 'Race confirmation'),
      T('t-other', 'Other studio', 'marketing', { location_id: 'loc-2' }),
    ] },
    event_types: { rows: [{ id: 'et1', location_id: LOC, confirmation_email_template_id: 't-conf' }] },
    event_type_reminders: { rows: [{ event_type_id: 'et1', email_template_id: 't-evrem' }] },
    race_events: { rows: [{ id: 'r1', location_id: LOC, confirmation_email_template_id: 't-race', reminder_email_template_id: null }] },
    ...over,
  }
}

describe('email-templates-for-agents', () => {
  it('excludes templates the automatic emails look up by name, in the list and by id', async () => {
    const db = makeDb(fixture({ email_templates: { rows: [
      T('t-promo', 'Promo'), T('t-a', 'trial-purchase-granted'), T('t-b', 'offer-purchase-paid'),
      T('t-c', 'offer-purchase-ready'), T('t-d', 'member-app-sign-in'),
    ] } }))
    expect((await listMarketingTemplates(db, LOC)).templates.map((t) => t.id)).toEqual(['t-promo'])
    for (const id of ['t-a', 't-b', 't-c', 't-d']) expect(await loadMarketingTemplate(db, LOC, id)).toBeNull()
  })

  it('excludes a category regardless of case', async () => {
    const db = makeDb(fixture({ email_templates: { rows: [T('t-x', 'X', 'Transactional'), T('t-y', 'Y', 'REMINDER'), T('t-promo', 'Promo')] } }))
    expect((await listMarketingTemplates(db, LOC)).templates.map((t) => t.id)).toEqual(['t-promo'])
    expect(await loadMarketingTemplate(db, LOC, 't-x')).toBeNull()
  })

  it('reports whether the list was truncated: exactly 50 is not capped, 51 is', async () => {
    const mk = (n) => makeDb(fixture({ email_templates: { rows: Array.from({ length: n }, (_, i) => T(`t${String(i).padStart(3, '0')}`, `n${String(i).padStart(3, '0')}`)) } }))
    let out = await listMarketingTemplates(mk(50), LOC)
    expect(out.templates).toHaveLength(50)
    expect(out.capped).toBe(false)
    out = await listMarketingTemplates(mk(51), LOC)
    expect(out.templates).toHaveLength(50)
    expect(out.capped).toBe(true)
  })

  it('excludes the transactional and reminder categories', () => {
    expect(EXCLUDED_TEMPLATE_CATEGORIES).toEqual(['transactional', 'reminder'])
  })

  it('lists the studio\'s templates without transactional, reminder or confirmation/reminder-linked ones', async () => {
    const out = (await listMarketingTemplates(makeDb(fixture()), LOC)).templates
    expect(out.map((t) => t.id)).toEqual(['t-news', 't-promo'])
    expect(Object.keys(out[0]).sort()).toEqual(['body_written_by_claude', 'category', 'description', 'editable_from_claude', 'id', 'name', 'subject'])
    // Never the stored HTML or the blocks.
    expect(JSON.stringify(out)).not.toMatch(/html_content|agent_blocks|<p>/)
  })

  it('refuses by id a template an event type uses as its reminder', async () => {
    const db = makeDb(fixture())
    expect(await loadMarketingTemplate(db, LOC, 't-evrem')).toBeNull()
    expect(await loadMarketingTemplate(db, LOC, 't-conf')).toBeNull()
    expect(await loadMarketingTemplate(db, LOC, 't-race')).toBeNull()
    expect(await loadMarketingTemplate(db, LOC, 't-trans')).toBeNull()
    expect(await loadMarketingTemplate(db, LOC, 't-other')).toBeNull()
    expect(await loadMarketingTemplate(db, LOC, 't-promo')).toMatchObject({ id: 't-promo', html_content: '<p>Hi {{first_name}}</p>', design_json: { a: 1 } })
  })

  it('throws when the linked-template read fails, never listing everything', async () => {
    for (const table of ['event_types', 'event_type_reminders', 'race_events']) {
      const db = makeDb(fixture({ [table]: { error: 'boom' } }))
      await expect(listMarketingTemplates(db, LOC)).rejects.toThrow(/boom/)
      await expect(loadMarketingTemplate(db, LOC, 't-promo')).rejects.toThrow(/boom/)
    }
    await expect(usedTemplateIds(makeDb(fixture({ race_events: { error: 'x' } })), LOC)).rejects.toThrow()
  })

  it('collects every linked id', async () => {
    const used = await usedTemplateIds(makeDb(fixture()), LOC)
    expect([...used].sort()).toEqual(['t-conf', 't-evrem', 't-race'])
  })

  // MCPWRITES.2
  const sha = (h) => createHash('sha256').update(h, 'utf8').digest('hex')
  const sequences = (over = {}) => fixture({
    email_sequences: { rows: [
      { id: 's-live', location_id: LOC, graph: { nodes: [{ id: 'n1', type: 'email', config: { template_id: 't-promo' } }] }, draft_graph: null },
      { id: 's-draft', location_id: LOC, graph: null, draft_graph: { nodes: [{ id: 'n1', type: 'wait', config: {} }, { id: 'n2', type: 'email', config: { template_id: 't-draft' } }] } },
      { id: 's-elsewhere', location_id: 'loc-2', graph: { nodes: [{ id: 'n1', type: 'email', config: { template_id: 't-news' } }] }, draft_graph: null },
    ] },
    sequence_steps: { rows: [
      { id: 'st1', sequence_id: 's-live', template_id: 't-step' },
      { id: 'st2', sequence_id: 's-live', template_id: null },
      { id: 'st3', sequence_id: 's-elsewhere', template_id: 't-news' },
    ] },
    ...over,
  })

  it('finds every template a sequence at the studio refers to: a step, the live graph and the draft graph', async () => {
    const used = await sequenceTemplateIds(makeDb(sequences()), LOC)
    expect([...used].sort()).toEqual(['t-draft', 't-promo', 't-step'])
  })

  it('throws when the sequences or their steps cannot be read (never "not in use")', async () => {
    await expect(sequenceTemplateIds(makeDb(sequences({ email_sequences: { error: 'down' } })), LOC)).rejects.toThrow(/down/)
    await expect(sequenceTemplateIds(makeDb(sequences({ sequence_steps: { error: 'down' } })), LOC)).rejects.toThrow(/down/)
  })

  it('the list says which templates an agent may change and whose body it wrote', async () => {
    const html = '<p>Agent body</p>'
    const db = makeDb(sequences({ email_templates: { rows: [
      T('t-promo', 'Promo'),
      T('t-mine', 'Mine', 'general', { html_content: html, design_json: null, agent_blocks: { v: 1, blocks: [], html_sha256: sha(html) } }),
      T('t-touched', 'Touched', 'general', { html_content: html + '<!-- crm -->', agent_blocks: { v: 1, blocks: [], html_sha256: sha(html) } }),
    ] } }))
    const byId = Object.fromEntries((await listMarketingTemplates(db, LOC)).templates.map((t) => [t.id, t]))
    expect(byId['t-promo']).toMatchObject({ editable_from_claude: false, body_written_by_claude: false })
    expect(byId['t-promo'].not_editable_because).toMatch(/sequence uses this template/)
    expect(byId['t-mine']).toMatchObject({ editable_from_claude: true, body_written_by_claude: true })
    expect(byId['t-touched']).toMatchObject({ editable_from_claude: true, body_written_by_claude: false })
    // By id: the blocks come back only while they still describe the body.
    expect((await loadMarketingTemplate(db, LOC, 't-mine')).agent_blocks).not.toBeNull()
    expect((await loadMarketingTemplate(db, LOC, 't-touched')).agent_blocks).toBeNull()
    expect(templateBodyIsAgents({ html_content: html, agent_blocks: null })).toBe(false)
  })

  it('knows the names the automatic emails look templates up by, and the categories an agent never makes', () => {
    expect(isReservedTemplateName('trial-purchase-granted')).toBe(true)
    expect(isReservedTemplateName('  Trial-Purchase-Granted ')).toBe(true)
    expect(isReservedTemplateName('Autumn newsletter')).toBe(false)
    expect(isExcludedTemplateCategory(' Reminder')).toBe(true)
    expect(isExcludedTemplateCategory('general')).toBe(false)
  })
})
