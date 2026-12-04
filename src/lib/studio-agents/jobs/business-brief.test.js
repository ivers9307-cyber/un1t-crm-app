// BIZBRIEF.1 — the weekly business brief's job kind: what gather builds from
// one answer of get_business_metrics, and the doc the email, page and phone show.
import { describe, it, expect, vi } from 'vitest'
import { jobKind, JOB_KINDS } from './index.js'
import { GatherError } from './define-job-kind.js'
import businessBrief, {
  BUSINESS_UNKNOWN_GROUP, MEMBERS_GROUP_ID, PAUSES_GROUP_ID, PAYMENTS_GROUP_ID, STUDIO_GROUP_ID, direction, shortDay,
} from './business-brief.js'
import { buildBriefDoc } from '../brief-doc.js'
import { briefSections } from '@shared/brief-view'
import { buildBriefPushPayload } from '../brief-push.js'
import { renderBriefEmail } from '../brief-email.js'

vi.mock('@/lib/supabase', () => ({ createServerClient: () => null }))

const TODAY = '2026-12-07'
const pair = (now, last_week) => ({ now, last_week })
const week = (this_week, last_week) => ({ this_week, last_week })
const metrics = (over = {}) => ({
  date: TODAY,
  studio: { id: 's', name: 'Test Studio' },
  this_week: { from: '2026-11-30', to: '2026-12-06' },
  last_week: { from: '2026-11-23', to: '2026-11-29' },
  members: {
    active: pair(1183, 1180), paused: pair(7, 8), behind: pair(14, 14), pack_holders: pair(495, 495),
    trend: [{ date: 'a', active: 1176 }, { date: 'b', active: 1178 }, { date: 'c', active: 1180 }, { date: 'd', active: 1183 }],
    joined: week(6, 4), cancelled: week(3, 5), pauses_started: week(2, 1), pauses_ended: week(3, 0),
    newly_behind: week(8, 5), cleared: week(8, 6),
    ...over.members,
  },
  activity: {
    class_visits: week(1240, 1198), classes_run: week(86, 84), trials_bought: week(11, 8), new_contacts: week(34, 29),
    ...over.activity,
  },
  unknown_reads: over.unknown_reads ?? [],
  ...over.top,
})
const gather = (data, today = TODAY) => businessBrief.gather({ call: vi.fn(async () => ({ ok: true, data })), today })
const linesOf = (out, id) => out.groups.find((g) => g.id === id)?.lines

describe('business_brief', () => {
  it('is a registered kind that reads one tool, writes nothing and asks for no previous brief', () => {
    expect(JOB_KINDS).toContain(businessBrief)
    expect(jobKind('business_brief')).toBe(businessBrief)
    expect(businessBrief).toMatchObject({ label: 'Weekly business brief', tools: ['get_business_metrics'], allowWrites: false, usesPrevious: false })
    expect(businessBrief.title({ studio: {}, localDate: TODAY })).toBe('Weekly business brief')
  })

  it('tells the model to summarise the lines only: no cause, advice, money or name, and no items', () => {
    expect(businessBrief.instructions).toMatch(/at most three short plain sentences/)
    expect(businessBrief.instructions).toMatch(/Never a cause, a guess at why, a forecast, a target, advice, a price or money/)
    expect(businessBrief.instructions).toMatch(/no figure for last week yet is not a change/)
    expect(businessBrief.instructions).toMatch(/empty list of items/)
    expect([businessBrief.label, businessBrief.description, businessBrief.instructions].join(' ')).not.toMatch(/—/)
  })

  it('direction and shortDay', () => {
    expect(direction(5, 3)).toBe('up 2')
    expect(direction(3, 5)).toBe('down 2')
    expect(direction(4, 4)).toBe('no change')
    expect(direction(4, null)).toBeNull()
    expect(direction(null, 4)).toBeNull()
    expect(shortDay('2026-11-30')).toBe('Mon 30 Nov')
    expect(shortDay('nope')).toBe('nope')
  })

  it('builds a report: no facts, four groups of lines, tiles that say up or down, a headline of counts', async () => {
    const out = await gather(metrics())
    expect(out.facts).toEqual([])
    expect(out.groups.map((g) => g.id)).toEqual([MEMBERS_GROUP_ID, PAUSES_GROUP_ID, PAYMENTS_GROUP_ID, STUDIO_GROUP_ID])
    expect(linesOf(out, MEMBERS_GROUP_ID)).toEqual([
      'Active members: 1,183, up 3 on last week (1,180)',
      'Net this week: up 3 (6 joined, 3 cancelled)',
      'Active members, last 4 weeks: 1,176, 1,178, 1,180, 1,183',
      'On a membership in all: 1,204 (active, paused and behind on payment)',
      'Class pack holders: 495, no change on last week',
    ])
    expect(out.groups[0].stats).toEqual([
      { value: 6, label: 'joined this week, up 2' },
      { value: 3, label: 'cancelled this week, down 2' },
    ])
    expect(linesOf(out, PAUSES_GROUP_ID)).toEqual([
      'Paused now: 7, down 1 on last week (8)',
      'Pauses started this week: 2 (1 the week before)',
      'Back from a pause this week: 3 (0 the week before)',
    ])
    expect(linesOf(out, PAYMENTS_GROUP_ID)).toEqual([
      'Behind on payment now: 14, no change on last week',
      'Fell behind this week: 8 (5 the week before)',
      'Cleared this week: 8 (6 the week before)',
    ])
    expect(linesOf(out, STUDIO_GROUP_ID)).toEqual([
      'Class visits: 1,240 (1,198 the week before)',
      'Classes run: 86 (84 the week before)',
      'Trials bought on the website: 11 (8 the week before)',
      'New contacts: 34 (29 the week before)',
    ])
    expect(out.layout).toEqual({
      report: true,
      headline: '1,183 active members, up 3',
      stats: [
        { value: 1183, label: 'active members, up 3' },
        { value: 7, label: 'paused, down 1' },
        { value: 14, label: 'behind on payment, no change' },
        { value: 1240, label: 'class visits this week, up 42' },
      ],
      sections: [{ id: 'week', title: 'Week of Mon 30 Nov to Sun 6 Dec', sub: 'Each number against the week before.' }],
    })
  })

  it('a net loss reads "down"', async () => {
    const out = await gather(metrics({ members: { joined: week(1, 0), cancelled: week(4, 0) } }))
    expect(linesOf(out, MEMBERS_GROUP_ID)).toContain('Net this week: down 3 (1 joined, 4 cancelled)')
  })

  it('nothing to compare with yet: the figure stands alone and is never called up or down', async () => {
    const out = await gather(metrics({ members: { paused: pair(7, null), behind: pair(14, null) } }))
    expect(linesOf(out, PAUSES_GROUP_ID)[0]).toBe('Paused now: 7 (no figure for last week yet)')
    expect(out.layout.stats).toContainEqual({ value: 7, label: 'paused' })
    expect(out.layout.stats).toContainEqual({ value: 14, label: 'behind on payment' })
  })

  it('what the platform keeps no record of has no line; an unknown is never a zero', async () => {
    const out = await gather(metrics({
      members: { pauses_ended: week(null, null), cleared: week(null, null), behind: pair(null, 3), trend: [{ active: null }, { active: 5 }] },
    }))
    expect(linesOf(out, PAUSES_GROUP_ID)).toEqual(['Paused now: 7, down 1 on last week (8)', 'Pauses started this week: 2 (1 the week before)'])
    expect(linesOf(out, PAYMENTS_GROUP_ID)).toEqual(['Fell behind this week: 8 (5 the week before)'])
    expect(out.layout.stats.map((s) => s.label)).not.toContain('behind on payment')
    const members = linesOf(out, MEMBERS_GROUP_ID).join('\n')
    expect(members).not.toMatch(/last \d weeks|On a membership in all/)
    expect(JSON.stringify(out)).not.toMatch(/: 0 \(|unknown/)
  })

  it('a failed read adds the notes group, and names no reader', async () => {
    const out = await gather(metrics({ activity: { class_visits: week(null, null) }, unknown_reads: ['class_visits'] }))
    expect(out.groups.at(-1)).toEqual({ ...BUSINESS_UNKNOWN_GROUP })
    expect(JSON.stringify(out)).not.toContain('class_visits')
    expect(linesOf(out, STUDIO_GROUP_ID)[0]).toBe('Classes run: 86 (84 the week before)')
  })

  it('fails the gather, never an empty brief: a refused tool, a missing block, another day, nothing readable', async () => {
    await expect(businessBrief.gather({ call: async () => ({ ok: false, code: 'forbidden', message: 'no' }), today: TODAY }))
      .rejects.toMatchObject({ code: 'forbidden' })
    await expect(gather({ date: TODAY, members: null, activity: {} })).rejects.toMatchObject({ code: 'bad_tool_result' })
    await expect(gather(metrics(), '2026-12-08')).rejects.toMatchObject({ code: 'wrong_day' })
    const blank = { date: TODAY, members: {}, activity: {}, unknown_reads: ['member_standing'] }
    await expect(gather(blank)).rejects.toBeInstanceOf(GatherError)
    await expect(gather(blank)).rejects.toMatchObject({ code: 'nothing_read' })
  })

  describe('the doc', () => {
    const kind = businessBrief
    const studio = { id: 's', name: 'Test Studio' }
    const agent = { name: 'Test Studio Agent' }
    const docOf = async (modelResult, data = metrics()) => {
      const { facts, groups, layout } = await gather(data)
      return buildBriefDoc({ kind, studio, agent, localDate: TODAY, facts, groups, layout, modelResult })
    }

    it('is a report: never empty, never the plain list, with the model\'s summary when there is one', async () => {
      const doc = await docOf({ summary: 'Active members are up 3 to 1,183.', items: [] })
      expect(doc).toMatchObject({ kind: 'business_brief', report: true, empty: false, plain: false, items: [], summary: 'Active members are up 3 to 1,183.' })
      const view = briefSections(doc)
      expect(view.emptyBody).toBeNull()
      expect(view.notice).toBeNull()
      expect(view.summary).toBe('Active members are up 3 to 1,183.')
      expect(view.sections).toHaveLength(1)
      expect(view.sections[0].title).toBe('Week of Mon 30 Nov to Sun 6 Dec')
      expect(view.sections[0].quietLine).toBeNull()
      expect(view.sections[0].groups.map((g) => g.title)).toEqual(['Members', 'Pauses', 'Behind on payment', 'In the studio'])
      expect(view.sections[0].groups.every((g) => g.emptyLine === null)).toBe(true)
    })

    it('without the model it is the same numbers, no summary and no "plain list" notice', async () => {
      const doc = await docOf(null)
      expect(doc).toMatchObject({ report: true, empty: false, plain: false, summary: null })
      const view = briefSections(doc)
      expect(view.notice).toBeNull()
      expect(view.emptyBody).toBeNull()
      expect(view.stats).toHaveLength(4)
    })

    it('the email subject and the push carry counts, never a name', async () => {
      const doc = await docOf(null)
      const { subject, htmlBody } = renderBriefEmail(doc, { briefUrl: 'https://crm.example/briefs/1' })
      expect(subject).toBe('1,183 active members, up 3: Test Studio, Monday 7 December')
      expect(htmlBody).toContain('Behind on payment now: 14, no change on last week')
      expect(htmlBody).not.toContain('Nobody to flag')
      const push = buildBriefPushPayload({ doc, run: { id: 'r' }, studio })
      expect(push.title).toBe('Weekly business brief')
      expect(push.body).toBe('Test Studio: 1,183 active members, up 3.')
    })

    it('a report with no headline still gets a push that is not "nobody to flag"', async () => {
      const doc = await docOf(null, metrics({ members: { active: pair(null, null) } }))
      expect(buildBriefPushPayload({ doc, run: { id: 'r' }, studio }).body).toBe('Test Studio: ready to read.')
    })
  })
})

// The numbers come through a tool gated on the Business dashboard, so the
// brief's readers are held to the same permission (briefs.js, recipients.js).
describe('who may read it', () => {
  it('asks its readers for the permission its tool is gated on', async () => {
    const { BUSINESS_METRICS_PERMISSION } = await import('@/lib/agent-tools/get-business-metrics.js')
    const { kindReaderPermission } = await import('./index.js')
    expect(BUSINESS_METRICS_PERMISSION).toBe('dashboard_business')
    expect(businessBrief.readerPermission).toBe(BUSINESS_METRICS_PERMISSION)
    expect(kindReaderPermission('business_brief')).toBe(BUSINESS_METRICS_PERMISSION)
  })

  it('the people briefs ask for nothing more than Contacts', async () => {
    const { kindReaderPermission } = await import('./index.js')
    expect(kindReaderPermission('sales_brief')).toBeNull()
    expect(kindReaderPermission('todays_classes')).toBeNull()
    expect(kindReaderPermission('no_such_kind')).toBeNull()
    expect(kindReaderPermission(null)).toBeNull()
  })

  it('a kind cannot name a permission that does not exist', async () => {
    const { defineJobKind } = await import('./define-job-kind.js')
    const base = { key: 'k', label: 'K', description: 'd', instructions: 'i', tools: [], title: () => 't', gather: async () => [] }
    expect(() => defineJobKind({ ...base, readerPermission: 'no_such_permission' })).toThrow(/readerPermission/)
    expect(defineJobKind(base).readerPermission).toBeNull()
  })
})
