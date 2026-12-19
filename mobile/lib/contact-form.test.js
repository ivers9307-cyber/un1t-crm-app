// MOBILE-CONTACTS.1 — the add and edit contact forms' rules: what a form
// starts with, what it refuses, and the body it sends to POST /api/contacts
// and PUT /api/contacts/[id]. tests/mobile-contact-form-contract.test.js
// sends these bodies through the real routes' schemas.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  blankContactForm, splitName, contactFormFromSearch, contactFormFromContact,
  validateContactForm, buildContactCreate, buildContactUpdate, contactFormChanged,
  leadSourceChoices, contactSaveError, CONTACT_FORM_ERRORS,
  NAME_PART_MAX, NAME_MAX, EMAIL_MAX, PHONE_MIN, PHONE_MAX,
} from './contact-form'

const LOC = 'a0000000-0000-4000-8000-00000000000a'
const form = (over = {}) => ({ ...blankContactForm(), ...over })
const ALEX = {
  id: 'c0000000-0000-4000-8000-0000000000c1',
  name: 'Alex Example',
  first_name: 'Alex',
  last_name: 'Example',
  email: 'alex@example.test',
  phone: '+353 85 555 0100',
  lead_source: 'walkin',
  location_id: LOC,
}

describe('contactFormFromSearch — the add form opened from a search that found nobody', () => {
  it('a name goes in the name fields, first word first', () => {
    expect(contactFormFromSearch('  alex example  ')).toEqual(form({ firstName: 'alex', lastName: 'example' }))
    expect(contactFormFromSearch('Alex')).toEqual(form({ firstName: 'Alex' }))
    expect(contactFormFromSearch('Alex Example Sample')).toEqual(form({ firstName: 'Alex', lastName: 'Example Sample' }))
  })

  it('a phone number goes in the phone field, as typed', () => {
    expect(contactFormFromSearch('085 555 0100')).toEqual(form({ phone: '085 555 0100' }))
    expect(contactFormFromSearch('+353 (85) 555-0100')).toEqual(form({ phone: '+353 (85) 555-0100' }))
    expect(contactFormFromSearch('5550')).toEqual(form({ phone: '5550' }))
  })

  it('fewer than four digits is not read as a phone number', () => {
    expect(contactFormFromSearch('555')).toEqual(form({ firstName: '555' }))
  })

  it('an email address goes in the email field', () => {
    expect(contactFormFromSearch('alex@example.test')).toEqual(form({ email: 'alex@example.test' }))
  })

  it('nothing typed, or nothing usable, is an empty form', () => {
    expect(contactFormFromSearch('')).toEqual(blankContactForm())
    expect(contactFormFromSearch('   ')).toEqual(blankContactForm())
    expect(contactFormFromSearch(null)).toEqual(blankContactForm())
    expect(contactFormFromSearch(undefined)).toEqual(blankContactForm())
    expect(contactFormFromSearch(['alex'])).toEqual(blankContactForm())
  })
})

describe('contactFormFromContact — the edit form', () => {
  it('opens on the stored fields, trimmed', () => {
    expect(contactFormFromContact({ ...ALEX, first_name: ' Alex ' })).toEqual({
      firstName: 'Alex', lastName: 'Example', phone: '+353 85 555 0100', email: 'alex@example.test', leadSource: 'walkin',
    })
  })

  it('null columns are empty fields', () => {
    expect(contactFormFromContact({ first_name: 'Alex', last_name: null, email: null, phone: null, lead_source: null }))
      .toEqual(form({ firstName: 'Alex' }))
    expect(contactFormFromContact(null)).toEqual(blankContactForm())
  })

  it('a contact with a name but no name parts shows the name split in two', () => {
    expect(contactFormFromContact({ name: 'Alex Example', first_name: null, last_name: null, email: 'alex@example.test' }))
      .toEqual(form({ firstName: 'Alex', lastName: 'Example', email: 'alex@example.test' }))
  })

  it('a stored name that is only the email or the phone is not offered as a name', () => {
    expect(contactFormFromContact({ name: 'alex@example.test', email: 'alex@example.test' })).toEqual(form({ email: 'alex@example.test' }))
    expect(contactFormFromContact({ name: '0855550100', phone: '0855550100' })).toEqual(form({ phone: '0855550100' }))
  })

  it('name parts on file are never overwritten from the name', () => {
    expect(contactFormFromContact({ name: 'Alex Example (PT)', first_name: 'Alex', last_name: null }).lastName).toBe('')
  })
})

describe('splitName', () => {
  it('splits on the first run of spaces', () => {
    expect(splitName('Alex   Example')).toEqual({ firstName: 'Alex', lastName: 'Example' })
    expect(splitName('')).toEqual({ firstName: '', lastName: '' })
    expect(splitName(null)).toEqual({ firstName: '', lastName: '' })
  })
})

describe('validateContactForm', () => {
  const E = CONTACT_FORM_ERRORS
  const ok = form({ firstName: 'Alex', lastName: 'Example', phone: '0855550100', email: 'alex@example.test' })

  it('passes a filled form', () => {
    expect(validateContactForm(ok)).toBeNull()
  })

  it('a name is required: either part will do, spaces are not a name', () => {
    expect(validateContactForm({ ...ok, firstName: '', lastName: '' })).toBe(E.name)
    expect(validateContactForm({ ...ok, firstName: '   ', lastName: ' ' })).toBe(E.name)
    expect(validateContactForm({ ...ok, lastName: '' })).toBeNull()
    expect(validateContactForm({ ...ok, firstName: '' })).toBeNull()
  })

  it('an email or a phone number is required: either will do', () => {
    expect(validateContactForm({ ...ok, email: '', phone: '' })).toBe(E.reach)
    expect(validateContactForm({ ...ok, email: ' ', phone: ' ' })).toBe(E.reach)
    expect(validateContactForm({ ...ok, email: '' })).toBeNull()
    expect(validateContactForm({ ...ok, phone: '' })).toBeNull()
  })

  it('the name comes before the way to reach them, as on the web form', () => {
    expect(validateContactForm(blankContactForm())).toBe(E.name)
  })

  it('refuses an address that is plainly not one, and leaves the rest to the server', () => {
    for (const bad of ['alex', 'alex@', '@example.test', 'alex@example', 'alex example@example.test']) {
      expect(validateContactForm({ ...ok, email: bad }), bad).toBe(E.email)
    }
    for (const fine of ['alex@example.test', "al.ex+tag@mail.example.test", ' alex@example.test ']) {
      expect(validateContactForm({ ...ok, email: fine }), fine).toBeNull()
    }
  })

  it('holds the lengths the routes hold', () => {
    expect(validateContactForm({ ...ok, firstName: 'a'.repeat(NAME_PART_MAX) })).toBeNull()
    expect(validateContactForm({ ...ok, firstName: 'a'.repeat(NAME_PART_MAX + 1) })).toBe(E.namePartTooLong)
    expect(validateContactForm({ ...ok, lastName: 'a'.repeat(NAME_PART_MAX + 1) })).toBe(E.namePartTooLong)
    // Two full-length parts and the space between them are one over the name's limit.
    expect(validateContactForm({ ...ok, firstName: 'a'.repeat(NAME_PART_MAX), lastName: 'b'.repeat(NAME_PART_MAX) })).toBe(E.nameTooLong)
    expect(validateContactForm({ ...ok, phone: '12' })).toBe(E.phoneTooShort)
    expect(validateContactForm({ ...ok, phone: '1'.repeat(PHONE_MIN) })).toBeNull()
    expect(validateContactForm({ ...ok, phone: '1'.repeat(PHONE_MAX + 1) })).toBe(E.phoneTooLong)
    expect(validateContactForm({ ...ok, email: `${'a'.repeat(EMAIL_MAX)}@example.test` })).toBe(E.emailTooLong)
  })

  it('editing: an email on file cannot be blanked; a contact with none may stay without', () => {
    expect(validateContactForm({ ...ok, email: '' }, { original: ALEX })).toBe(E.emailOnFile)
    expect(validateContactForm({ ...ok, email: '' }, { original: { ...ALEX, email: null } })).toBeNull()
    expect(validateContactForm({ ...ok, email: 'new@example.test' }, { original: ALEX })).toBeNull()
  })

  it('editing: a stored value the form would refuse today does not block a different change', () => {
    // Not sent, so not judged: the person is correcting the phone, and cannot
    // be made to fix an old address first (they could not blank it either).
    const legacy = { ...ALEX, email: 'not-an-address', first_name: 'a'.repeat(NAME_PART_MAX + 5) }
    const start = contactFormFromContact(legacy)
    expect(validateContactForm({ ...start, phone: '0855550199' }, { original: legacy })).toBeNull()
    // Touch the field and it is judged like any other.
    expect(validateContactForm({ ...start, email: 'still-not-one' }, { original: legacy })).toBe(E.email)
    expect(validateContactForm({ ...start, lastName: 'Sample' }, { original: legacy })).toBe(E.namePartTooLong)
    const shortPhone = { ...ALEX, phone: '12' }
    expect(validateContactForm({ ...contactFormFromContact(shortPhone), lastName: 'Sample' }, { original: shortPhone })).toBeNull()
    expect(validateContactForm({ ...contactFormFromContact(shortPhone), phone: '1' }, { original: shortPhone })).toBe(E.phoneTooShort)
  })

  it('editing: a contact still needs a name, even when the name is not what changed', () => {
    const nameless = { ...ALEX, name: 'alex@example.test', first_name: null, last_name: null }
    const start = contactFormFromContact(nameless)
    expect(validateContactForm({ ...start, phone: '0855550199' }, { original: nameless })).toBe(E.name)
  })

  it('editing: the phone may be removed while an email remains, but not both', () => {
    expect(validateContactForm({ ...ok, phone: '' }, { original: ALEX })).toBeNull()
    expect(validateContactForm({ ...ok, phone: '', email: '' }, { original: { ...ALEX, email: null } })).toBe(E.reach)
  })
})

describe('buildContactCreate — the body for POST /api/contacts', () => {
  it('a full form: trimmed fields, the name built from the parts, the studio named', () => {
    expect(buildContactCreate(
      { firstName: ' Alex ', lastName: ' Example ', phone: ' 0855550100 ', email: ' alex@example.test ', leadSource: 'walkin' },
      { locationId: LOC },
    )).toEqual({
      name: 'Alex Example',
      first_name: 'Alex',
      last_name: 'Example',
      email: 'alex@example.test',
      phone: '0855550100',
      lead_source: 'walkin',
      location_id: LOC,
    })
  })

  it('a blank name part is absent, never null or an empty string', () => {
    const body = buildContactCreate(form({ firstName: 'Alex', phone: '0855550100' }), { locationId: LOC })
    expect(body.first_name).toBe('Alex')
    expect('last_name' in body).toBe(false)
    const other = buildContactCreate(form({ lastName: 'Example', phone: '0855550100' }), { locationId: LOC })
    expect('first_name' in other).toBe(false)
    expect(other.name).toBe('Example')
  })

  it('a blank email or phone is null; no lead source is absent', () => {
    const phoneOnly = buildContactCreate(form({ firstName: 'Alex', phone: '0855550100' }), { locationId: LOC })
    expect(phoneOnly.email).toBeNull()
    expect(phoneOnly.phone).toBe('0855550100')
    expect('lead_source' in phoneOnly).toBe(false)
    const emailOnly = buildContactCreate(form({ firstName: 'Alex', email: 'alex@example.test' }), { locationId: LOC })
    expect(emailOnly.phone).toBeNull()
  })

  it('carries nothing but the five fields, the name and the studio', () => {
    const body = buildContactCreate(
      { ...form({ firstName: 'Alex', email: 'alex@example.test' }), tags: ['vip'], automations_exempt: true, glofox_member_id: 'x', label: 'VIP' },
      { locationId: LOC },
    )
    expect(Object.keys(body).sort()).toEqual(['email', 'first_name', 'location_id', 'name', 'phone'])
  })
})

describe('buildContactUpdate — the body for PUT /api/contacts/[id]', () => {
  const opened = contactFormFromContact(ALEX)

  it('nothing changed: nothing to send', () => {
    expect(buildContactUpdate(opened, ALEX)).toEqual({})
    expect(contactFormChanged(opened, ALEX)).toBe(false)
    // Stray spaces are not a change.
    expect(buildContactUpdate({ ...opened, firstName: ' Alex ' }, ALEX)).toEqual({})
  })

  it('a corrected phone number sends the phone and nothing else', () => {
    expect(buildContactUpdate({ ...opened, phone: ' 0855550199 ' }, ALEX)).toEqual({ phone: '0855550199' })
    expect(contactFormChanged({ ...opened, phone: '0855550199' }, ALEX)).toBe(true)
  })

  it('a removed phone number is null', () => {
    expect(buildContactUpdate({ ...opened, phone: '' }, ALEX)).toEqual({ phone: null })
  })

  it('a changed name part sends both parts and the rebuilt name; a blanked part is null', () => {
    expect(buildContactUpdate({ ...opened, lastName: 'Sample' }, ALEX)).toEqual({ name: 'Alex Sample', first_name: 'Alex', last_name: 'Sample' })
    expect(buildContactUpdate({ ...opened, lastName: '' }, ALEX)).toEqual({ name: 'Alex', first_name: 'Alex', last_name: null })
  })

  it('a changed email is sent; a blank one never is', () => {
    expect(buildContactUpdate({ ...opened, email: 'new@example.test' }, ALEX)).toEqual({ email: 'new@example.test' })
    expect('email' in buildContactUpdate({ ...opened, email: '' }, { ...ALEX, email: null })).toBe(false)
    expect('email' in buildContactUpdate({ ...opened, email: '' }, ALEX)).toBe(false)
  })

  it('a changed lead source is sent; "None" cannot remove one', () => {
    expect(buildContactUpdate({ ...opened, leadSource: 'referral' }, ALEX)).toEqual({ lead_source: 'referral' })
    expect(buildContactUpdate({ ...opened, leadSource: '' }, ALEX)).toEqual({})
  })

  it('a legacy lead source the server would now refuse is never re-sent by another edit', () => {
    const legacy = { ...ALEX, lead_source: 'Old Source' }
    expect(buildContactUpdate({ ...contactFormFromContact(legacy), phone: '0855550199' }, legacy)).toEqual({ phone: '0855550199' })
  })

  it('a contact with no name parts: the name shown from `name` is written only when it is changed', () => {
    const nameOnly = { ...ALEX, first_name: null, last_name: null }
    const start = contactFormFromContact(nameOnly)
    expect(start.firstName).toBe('Alex')
    expect(buildContactUpdate({ ...start, phone: '0855550199' }, nameOnly)).toEqual({ phone: '0855550199' })
    expect(buildContactUpdate({ ...start, lastName: 'Sample' }, nameOnly)).toEqual({ name: 'Alex Sample', first_name: 'Alex', last_name: 'Sample' })
  })

  it('carries nothing but the fields the form owns', () => {
    const body = buildContactUpdate(
      { firstName: 'Sam', lastName: 'Sample', phone: '0855550199', email: 'sam@example.test', leadSource: 'referral', tags: ['vip'], automations_exempt: true },
      { ...ALEX, tags: ['old'], automations_exempt: false, glofox_member_id: 'g1', label: 'VIP' },
    )
    expect(Object.keys(body).sort()).toEqual(['email', 'first_name', 'last_name', 'lead_source', 'name', 'phone'])
  })
})

describe('leadSourceChoices', () => {
  const values = (list) => list.map((o) => o.value)

  it('no studio vocabulary: None, then the nine defaults with their labels', () => {
    const list = leadSourceChoices()
    expect(values(list)).toEqual(['', 'booking', 'meta', 'tiktok', 'walkin', 'referral', 'website', 'whatsapp', 'classpass', 'other'])
    expect(list[0].label).toBe('None')
    expect(list.find((o) => o.value === 'walkin').label).toBe('Walk-in')
  })

  it("the studio's vocabulary replaces the defaults, in the server's order, with its labels", () => {
    const list = leadSourceChoices({ sources: [{ value: 'booking', label: 'Booking' }, { value: 'corp_promo', label: 'corp_promo' }] })
    expect(list).toEqual([{ value: '', label: 'None' }, { value: 'booking', label: 'Booking' }, { value: 'corp_promo', label: 'corp_promo' }])
  })

  it("always offers the contact's current value, once", () => {
    expect(values(leadSourceChoices({ current: 'hatch_launch' })).at(-1)).toBe('hatch_launch')
    expect(values(leadSourceChoices({ current: 'walkin' })).filter((v) => v === 'walkin')).toHaveLength(1)
    expect(values(leadSourceChoices({ sources: [{ value: 'booking' }], current: 'Old Source' }))).toEqual(['', 'booking', 'Old Source'])
  })

  it('allowNone false leaves None out (a lead source on file cannot be removed)', () => {
    expect(values(leadSourceChoices({ current: 'walkin', allowNone: false }))[0]).toBe('booking')
  })

  it('ignores rows that are not a value, and a repeated value', () => {
    const list = leadSourceChoices({ sources: [null, { value: '' }, { label: 'x' }, { value: 'booking' }, { value: 'booking', label: 'Again' }, 7] })
    expect(list).toEqual([{ value: '', label: 'None' }, { value: 'booking', label: 'Booking' }])
  })

  it('an empty vocabulary is an empty list, not the defaults: the server answered', () => {
    expect(leadSourceChoices({ sources: [] })).toEqual([{ value: '', label: 'None' }])
  })
})

describe('contactSaveError — the server\'s own words', () => {
  it('a duplicate (409) is shown as the route worded it', () => {
    const msg = 'A contact with this phone number already exists in your organisation'
    expect(contactSaveError({ success: false, status: 409, error: msg })).toBe(msg)
  })

  it('a validation refusal shows each issue beside its field', () => {
    expect(contactSaveError({
      success: false, status: 400, error: 'Invalid request body',
      issues: [{ path: 'email', message: 'Invalid email address' }, { path: 'phone', message: 'Too small' }, { path: 'other', message: 'Odd' }],
    })).toBe('Email: Invalid email address\nPhone: Too small\nOdd')
  })

  it('a refusal with no issues is its message; a dropped connection is api()\'s', () => {
    expect(contactSaveError({ success: false, status: 401, error: 'Unauthorized' })).toBe('Unauthorized')
    expect(contactSaveError({ success: false, transport: true, error: 'Network error: timed out' })).toBe('Network error: timed out')
    expect(contactSaveError({ success: false, error: 'Invalid request body', issues: [] })).toBe('Invalid request body')
  })

  it('the edit route\'s bare not_found becomes a sentence', () => {
    expect(contactSaveError({ success: false, status: 404, error: 'not_found' })).toBe('This contact could not be found, or you cannot edit it.')
  })

  it('no message at all falls back', () => {
    expect(contactSaveError(null)).toBe('Could not save the contact. Please try again.')
    expect(contactSaveError({ success: false }, 'Could not add the contact.')).toBe('Could not add the contact.')
  })
})

// The phone cannot import the routes' schemas, so the limits above are typed
// here a second time. These read the schema lines themselves and fail when one
// moves, so the form never refuses what the server takes or the reverse.
describe('the limits are the routes\' own', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const read = (rel) => readFileSync(join(root, rel), 'utf8')
  const schemas = read('src/lib/schemas.js')
  const create = read('src/app/api/contacts/route.js')
  const update = read('src/app/api/contacts/[id]/route.js')

  it('email and phone (src/lib/schemas.js)', () => {
    expect(schemas).toContain(`export const email = z.string().email().max(${EMAIL_MAX})`)
    expect(schemas).toContain(`export const phone = z.string().min(${PHONE_MIN}).max(${PHONE_MAX})`)
  })

  it('the name and its parts on create: a part is a string or absent, never null', () => {
    expect(create).toContain(`name: z.string().min(1).max(${NAME_MAX}),`)
    expect(create).toContain(`first_name: z.string().max(${NAME_PART_MAX}).optional(),`)
    expect(create).toContain(`last_name: z.string().max(${NAME_PART_MAX}).optional(),`)
    expect(create).toContain('email: email.optional().nullable(),')
    expect(create).toContain('phone: phone.optional().nullable(),')
    expect(create).toContain('lead_source: leadSourceSchema.optional(),')
  })

  it('the name and its parts on edit: a part or the phone may be null, an email or a lead source may not', () => {
    expect(update).toContain(`name: z.string().min(1).max(${NAME_MAX}).optional(),`)
    expect(update).toContain(`first_name: z.string().max(${NAME_PART_MAX}).nullable().optional(),`)
    expect(update).toContain(`last_name: z.string().max(${NAME_PART_MAX}).nullable().optional(),`)
    expect(update).toContain('email: email.optional(),')
    expect(update).toContain('phone: phone.nullable().optional(),')
    expect(update).toContain('lead_source: leadSourceSchema.optional(),')
  })
})
