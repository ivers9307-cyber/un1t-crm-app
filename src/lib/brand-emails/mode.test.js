import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { studioEmailMode, setStudioEmailMode, templateSettings, saveTemplateSetting } from './mode.js'

const STUDIO = 's1', ORG = 'o1', U = 'u1'
const make = (tables = {}) => createFakeDb({ tables: { agent_email_modes: [], agent_email_template_settings: [], ...tables } })
const broken = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'down' } }), then: (r) => r({ data: null, error: { message: 'down' } }) }) }) }) }

describe('studioEmailMode', () => {
  it('no row is off', async () => expect(await studioEmailMode(make(), STUDIO)).toBe('off'))
  it('a failed read throws, never off', async () => { await expect(studioEmailMode(broken, STUDIO)).rejects.toThrow(/down/) })
  it('a value the code does not know throws, never off', async () => {
    await expect(studioEmailMode(make({ agent_email_modes: [{ location_id: STUDIO, mode: 'later' }] }), STUDIO)).rejects.toThrow(/later/)
  })
  it('keeps what was set, and who set it', async () => {
    const db = make()
    await setStudioEmailMode(db, { locationId: STUDIO, mode: 'try', userId: U })
    await setStudioEmailMode(db, { locationId: STUDIO, mode: 'locked', userId: U })
    expect(await studioEmailMode(db, STUDIO)).toBe('locked')
    const { data } = await db.from('agent_email_modes').select('mode, updated_by')
    expect(data).toEqual([{ mode: 'locked', updated_by: U }])
  })
  it('refuses to set anything else', async () => {
    await expect(setStudioEmailMode(make(), { locationId: STUDIO, mode: 'on', userId: U })).rejects.toThrow(/on/)
  })
})

describe('templateSettings', () => {
  it('has no entry for a template nobody has changed', async () => expect((await templateSettings(make(), ORG)).size).toBe(0))
  it('a failed read throws', async () => { await expect(templateSettings(broken, ORG)).rejects.toThrow(/down/) })
  it('keeps a change, for that organisation only', async () => {
    const db = make()
    await saveTemplateSetting(db, { organizationId: ORG, templateId: 'big-offer', enabled: false, starter: { button: 'GO' }, userId: U })
    expect((await templateSettings(db, ORG)).get('big-offer')).toEqual({ enabled: false, starter: { button: 'GO' } })
    expect((await templateSettings(db, 'o2')).size).toBe(0)
  })
})
