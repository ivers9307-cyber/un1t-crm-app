// MOBILE-CONTACTS.1 — the staff phone's add and edit contact forms send bodies
// the real routes take. The phone cannot import the routes' Zod schemas, so
// mobile/lib/contact-form.js shapes each body by reading them; this sends
// those bodies through POST /api/contacts and PUT /api/contacts/[id]
// themselves. A body the schema refuses answers 400 before the route touches
// the database; one it takes reaches the write, which is the tripwire.
//
// The shapes that matter are the ones where create and edit disagree: a blank
// name part is ABSENT on create (null is refused) and null on edit; a blank
// email is null on create and absent on edit.
// Harness: tests/helpers/role-gate-probe.js.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {} }),
  headers: async () => ({ get: () => null }),
}))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(), createBrowserClient: vi.fn() }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { gateProbe, runProbed } from './helpers/role-gate-probe.js'
import { MANAGER_A_STAFF_B, LOC_A } from './helpers/role-sweep-callers.js'
import * as contacts from '@/app/api/contacts/route.js'
import * as contact from '@/app/api/contacts/[id]/route.js'
import {
  blankContactForm, contactFormFromContact, validateContactForm, buildContactCreate, buildContactUpdate,
} from '../mobile/lib/contact-form.js'

const CONTACT_ID = 'c0000000-0000-4000-8000-0000000000c1'
const json = (method, body) => new Request('http://localhost/api/x', {
  method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const form = (over) => ({ ...blankContactForm(), ...over })

beforeEach(() => {
  vi.clearAllMocks()
  // A manager at the studio the phone is acting at: the gate is not the
  // subject here, the schema is.
  getCurrentUser.mockResolvedValue(MANAGER_A_STAFF_B)
})

describe('POST /api/contacts takes every body the add form builds', () => {
  const FORMS = [
    ['every field', form({ firstName: 'Alex', lastName: 'Example', phone: '+353 85 555 0100', email: 'alex@example.test', leadSource: 'walkin' })],
    ['a first name and a phone only', form({ firstName: 'Alex', phone: '0855550100' })],
    ['a last name and an email only', form({ lastName: 'Example', email: 'alex@example.test' })],
    ['a studio\'s own lead source', form({ firstName: 'Alex', phone: '0855550100', leadSource: 'corp_promo' })],
    ['fields typed with stray spaces', form({ firstName: ' Alex ', lastName: ' Example ', phone: ' 0855550100 ', email: ' alex@example.test ' })],
  ]

  it.each(FORMS)('%s', async (_label, values) => {
    expect(validateContactForm(values)).toBeNull()
    const body = buildContactCreate(values, { locationId: LOC_A })
    const probe = gateProbe()
    createServerClient.mockReturnValue(probe.db)
    const { status, body: answer } = await runProbed(probe, () => contacts.POST(json('POST', body)))
    expect(probe.passed, `refused: ${status} ${JSON.stringify(answer)}`).toBe(true)
  })

  it('creates at the studio the form named, not wherever the session points', async () => {
    const values = form({ firstName: 'Alex', email: 'alex@example.test' })
    const probe = gateProbe()
    createServerClient.mockReturnValue(probe.db)
    await runProbed(probe, () => contacts.POST(json('POST', buildContactCreate(values, { locationId: LOC_A }))))
    const insert = probe.tripped.chain.find((c) => c[0] === 'insert')
    expect(insert[1]).toMatchObject({ location_id: LOC_A, name: 'Alex', first_name: 'Alex', email: 'alex@example.test', phone: null })
  })

  it('the shape the form avoids really is refused: a null name part answers 400', async () => {
    // Why buildContactCreate leaves a blank part out. If the create schema
    // ever takes null, this fails and the comment there can go.
    const probe = gateProbe()
    createServerClient.mockReturnValue(probe.db)
    const { status, body } = await runProbed(probe, () => contacts.POST(json('POST', {
      name: 'Alex', first_name: 'Alex', last_name: null, email: 'alex@example.test', phone: null, location_id: LOC_A,
    })))
    expect(probe.passed).toBe(false)
    expect(status).toBe(400)
    expect(body.issues.map((i) => i.path)).toEqual(['last_name'])
  })
})

describe('PUT /api/contacts/[id] takes every body the edit form builds', () => {
  const STORED = {
    id: CONTACT_ID, name: 'Alex Example', first_name: 'Alex', last_name: 'Example',
    email: 'alex@example.test', phone: '0855550100', lead_source: 'walkin', location_id: LOC_A,
  }
  const OLD_ROW = { data: { tags: [], location_id: LOC_A, email: STORED.email, email_status: 'active', glofox_member_id: null }, error: null }
  const NO_STUDIO_ROWS = { data: [], error: null }
  const opened = contactFormFromContact(STORED)

  const EDITS = [
    ['a corrected phone number', { ...opened, phone: '0855550199' }, STORED],
    ['a removed phone number', { ...opened, phone: '' }, STORED],
    ['a blanked last name', { ...opened, lastName: '' }, STORED],
    ['a changed email', { ...opened, email: 'alex.new@example.test' }, STORED],
    ['a changed lead source', { ...opened, leadSource: 'referral' }, STORED],
    ['every field at once', { firstName: 'Sam', lastName: 'Sample', phone: '0855550199', email: 'sam@example.test', leadSource: 'referral' }, STORED],
    ['an email added to a phone-only contact', { ...opened, email: 'alex@example.test' }, { ...STORED, email: null }],
  ]

  it.each(EDITS)('%s', async (_label, values, original) => {
    expect(validateContactForm(values, { original })).toBeNull()
    const body = buildContactUpdate(values, original)
    expect(Object.keys(body).length).toBeGreaterThan(0)
    const probe = gateProbe([OLD_ROW, NO_STUDIO_ROWS])
    createServerClient.mockReturnValue(probe.db)
    const { status, body: answer } = await runProbed(probe, () => contact.PUT(json('PUT', body), { params: Promise.resolve({ id: CONTACT_ID }) }))
    expect(probe.passed, `refused: ${status} ${JSON.stringify(answer)}`).toBe(true)
    // The write carries exactly what the form sent: nothing the form does not own.
    const update = probe.tripped.chain.find((c) => c[0] === 'update')
    expect(Object.keys(update[1]).sort()).toEqual(Object.keys(body).sort())
  })

  it('the shape the form avoids really is refused: a null email answers 400', async () => {
    const probe = gateProbe([OLD_ROW, NO_STUDIO_ROWS])
    createServerClient.mockReturnValue(probe.db)
    const { status, body } = await runProbed(probe, () => contact.PUT(json('PUT', { email: null }), { params: Promise.resolve({ id: CONTACT_ID }) }))
    expect(probe.passed).toBe(false)
    expect(status).toBe(400)
    expect(body.issues.map((i) => i.path)).toEqual(['email'])
  })
})
