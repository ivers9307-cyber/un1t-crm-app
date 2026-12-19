// ROLEUI.1 — the phone's contact screen never judges an action at the ACTIVE
// studio. Its buttons read contactActionFlags (mobile/lib/contact-actions.js)
// over the server's per-contact `permissions`, and its Supabase-direct reads
// (event bookings) are left to RLS, which decides at the row's location. So
// the screen calls no canDashboard( and no canMobile( (comments ignored). The
// WhatsApp thread row kept an active-studio canMobile until INBOXLOC.1 (C37)
// moved the thread screen and its routes to the conversation's studio; the
// row now shows whatever thread RLS returns (wa_conv_select judges mobile
// `whatsapp` at the conversation's studio). There is no RN component test runner, so the
// decision is pinned in mobile/lib and this pins the screen's use of it.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const SCREEN = path.join(ROOT, 'mobile/app/(staff)/contacts/[id].jsx')

describe('ROLEUI.1 — phone contact screen', () => {
  const code = stripComments(readFileSync(SCREEN, 'utf8'))

  it('has no active-studio permission check at all (INBOXLOC.1 removed the last, on the thread row)', () => {
    expect(code.match(/\bcanDashboard\(/g) || []).toEqual([])
    expect(code.match(/\bcanMobile\(/g) || []).toEqual([])
  })

  // CARDLENS-M.3 — the reader lists the latest thread per studio now.
  it('reads the contact\'s WhatsApp threads with no client gate (RLS decides at the thread\'s studio)', () => {
    expect(code).toMatch(/listWhatsAppThreadsForContact\(id\)/)
    expect(code).not.toMatch(/canOpenWhatsAppThread/)
  })

  it('reads its button flags from the bundle through contactActionFlags', () => {
    expect(code).toMatch(/contactActionFlags\(/)
    expect(code).toMatch(/res\.permissions/)
  })
})

// MOBILE-CONTACTS.1 — add and edit. The same rule, for the two new buttons and
// the two new screens: none of them works out who may from the profile. They
// read the two flags the server sends (`can_create`, `permissions.edit`), each
// the write route's own decision, and show nothing to fill in without one.
const read = (rel) => stripComments(readFileSync(path.join(ROOT, rel), 'utf8'))
const LIST = 'mobile/app/(staff)/contacts/index.jsx'
const NEW = 'mobile/app/(staff)/contacts/new.jsx'
const EDIT = 'mobile/app/(staff)/contacts/edit/[id].jsx'
const FIELDS = 'mobile/components/ContactFormFields.jsx'

describe('MOBILE-CONTACTS.1 — the contact screen\'s Edit button', () => {
  const code = stripComments(readFileSync(SCREEN, 'utf8'))

  it('shows only on the bundle\'s edit flag, and opens the edit screen', () => {
    expect(code).toMatch(/headerRight: \(\) => \(actions\.edit && contact \?/)
    expect(code).toMatch(/router\.push\(`\/contacts\/edit\/\$\{id\}`\)/)
    expect(code).toMatch(/accessibilityLabel="Edit contact"/)
  })

  it('opens the edit screen from nowhere else', () => {
    expect(code.match(/\/contacts\/edit\//g)).toHaveLength(1)
  })
})

describe('MOBILE-CONTACTS.1 — the list\'s two ways to add a contact', () => {
  const code = read(LIST)

  it('takes canCreate from the search answer, and only an explicit true', () => {
    expect(code).toMatch(/setCanCreate\(res\.canCreate === true\)/)
    // Every other write of it is "no".
    const writes = code.match(/setCanCreate\([^)]*\)/g) || []
    expect(writes.filter((w) => w !== 'setCanCreate(res.canCreate === true)')).toEqual(['setCanCreate(false)'])
  })

  it('shows the header add button only when canCreate', () => {
    expect(code).toMatch(/headerRight: \(\) => \(canView && canCreate \?/)
    expect(code).toMatch(/accessibilityLabel="Add a contact"/)
  })

  it('offers "Add as a new contact" only under a typed search that answered nobody, when canCreate', () => {
    expect(code).toMatch(/const offerAdd = canCreate && !loading && !refreshing && !error && rows\.length === 0 && term\.length > 0/)
    expect(code).toMatch(/\{offerAdd && \(/)
    expect(code).toMatch(/Add as a new contact/)
    // The term goes with it, so the form opens prefilled.
    expect(code).toMatch(/pathname: '\/contacts\/new', params: \{ q: term \}/)
  })

  it('opens the add screen only from those two places', () => {
    expect(code.match(/\/contacts\/new/g)).toHaveLength(2)
  })

  it('judges adding with no role or permission check of its own', () => {
    // The one canMobile( is the screen's own "may open Contacts" gate (W1).
    expect(code.match(/\bcanMobile\(/g)).toEqual(['canMobile('])
    expect(code).not.toMatch(/\bcanDashboard\(|MANAGER_ROLES|\.role\b/)
  })
})

describe('MOBILE-CONTACTS.1 — the add screen', () => {
  const code = read(NEW)

  it('asks the server before it shows a form, and shows one only on a yes', () => {
    expect(code).toMatch(/contactCreateAccess\(locationId\)/)
    expect(code).toMatch(/setAccess\(res\.canCreate \? 'allowed' : 'denied'\)/)
    // The form is the last branch: every other state renders something else.
    expect(code).toMatch(/access !== 'allowed' \? \(/)
    expect(code.indexOf("access !== 'allowed' ? (")).toBeLessThan(code.indexOf('<ContactFormFields'))
  })

  it('judges nothing from the profile', () => {
    expect(code).not.toMatch(/\bcanMobile\(|\bcanDashboard\(|MANAGER_ROLES|\.role\b|\bprofile\b/)
  })

  it('creates through the library, at the active studio, with the pure module\'s body', () => {
    expect(code).toMatch(/createContact\(buildContactCreate\(values, \{ locationId \}\), \{ locationId \}\)/)
    expect(code).toMatch(/validateContactForm\(values\)/)
    expect(code).not.toMatch(/\bsupabase\b|\bfetch\(/)
  })

  it('cannot create two contacts from a double tap, or a second after a success', () => {
    expect(code).toMatch(/createInFlightGuard\(\)/)
    expect(code).toMatch(/if \(sent\.current\) return undefined\s+return submitGuard\.current\.run\(save\)/)
    expect(code).toMatch(/sent\.current = true/)
    // The button calls the guarded function, never the save itself.
    expect(code).toMatch(/onPress=\{submit\}/)
    expect(code).not.toMatch(/onPress=\{save\}/)
  })

  it('shows the server\'s own refusal, and goes to the new contact on success', () => {
    expect(code).toMatch(/setError\(contactSaveError\(res,/)
    expect(code).toMatch(/router\.replace\(`\/contacts\/\$\{newId\}`\)/)
  })

  it('prefills from the search term it was opened with', () => {
    expect(code).toMatch(/useState\(\(\) => contactFormFromSearch\(searched\)\)/)
  })
})

describe('MOBILE-CONTACTS.1 — the edit screen', () => {
  const code = read(EDIT)

  it('shows the form only when the bundle\'s edit flag is true, read from the same answer as the contact', () => {
    expect(code).toMatch(/getContactCommandCentre\(id\)/)
    expect(code).toMatch(/if \(!contactActionFlags\(res\.permissions, res\.contact\)\.edit\) \{ setState\('denied'\); return \}/)
    // 'ready' is set in one place, after that check.
    expect(code.match(/setState\('ready'\)/g)).toHaveLength(1)
    expect(code.indexOf('contactActionFlags(res.permissions, res.contact).edit')).toBeLessThan(code.indexOf("setState('ready')"))
    expect(code.indexOf("state === 'denied' ? (")).toBeLessThan(code.indexOf('<ContactFormFields'))
  })

  it('judges nothing from the profile', () => {
    expect(code).not.toMatch(/\bcanMobile\(|\bcanDashboard\(|MANAGER_ROLES|\.role\b|\bprofile\b|useAuth/)
  })

  it('saves through the library, sending only what changed', () => {
    expect(code).toMatch(/updateContact\(id, body\)/)
    expect(code).toMatch(/const body = buildContactUpdate\(values, contact\)/)
    expect(code).toMatch(/validateContactForm\(values, \{ original: contact \}\)/)
    expect(code).not.toMatch(/\bsupabase\b|\bfetch\(/)
  })

  it('cannot save twice from a double tap', () => {
    expect(code).toMatch(/createInFlightGuard\(\)/)
    expect(code).toMatch(/if \(sent\.current\) return undefined\s+return submitGuard\.current\.run\(save\)/)
    expect(code).toMatch(/onPress=\{submit\}/)
    expect(code).not.toMatch(/onPress=\{save\}/)
  })
})

describe('MOBILE-CONTACTS.1 — only the five basic fields can be typed or sent', () => {
  it('the shared fields are first name, last name, phone, email and lead source, and nothing else', () => {
    const code = read(FIELDS)
    const keys = [...code.matchAll(/set\('([A-Za-z]+)'\)/g)].map((m) => m[1])
    expect([...new Set(keys)].sort()).toEqual(['email', 'firstName', 'lastName', 'leadSource', 'phone'])
    expect(code.match(/<TextInput/g)).toHaveLength(4)
  })

  it('neither screen nor the fields names a field beyond the five (tags, the automations flag, a Glofox id, a stage)', () => {
    // Field names, not words: the form's hint may say "Glofox" to a person.
    for (const rel of [NEW, EDIT, FIELDS]) {
      expect(read(rel), rel).not.toMatch(/\btags\b|automations?_|glofox_|glofoxId|label_ids|pipeline_stage|\bstatus\b|\bnotes\b/)
    }
  })

  // The opening tag of each <Name …>, read to the `>` that closes it: a `>`
  // inside a `{…}` prop (an arrow function) does not end the tag.
  function openingTags(code, names) {
    const tags = []
    const start = new RegExp(`<(${names.join('|')})\\b`, 'g')
    for (let m = start.exec(code); m; m = start.exec(code)) {
      let depth = 0
      let end = m.index
      for (; end < code.length; end += 1) {
        const ch = code[end]
        if (ch === '{') depth += 1
        else if (ch === '}') depth -= 1
        else if (ch === '>' && depth === 0) break
      }
      tags.push(code.slice(m.index, end + 1))
    }
    return tags
  }

  it('every pressable and input on the three files carries an accessibility label', () => {
    for (const rel of [NEW, EDIT, FIELDS]) {
      const tags = openingTags(read(rel), ['Pressable', 'TextInput', 'Button'])
      expect(tags.length, rel).toBeGreaterThan(0)
      for (const tag of tags) {
        expect(tag, rel).toMatch(/accessibilityLabel=/)
      }
    }
  })

  it('the contact screen\'s Edit button and the list\'s add controls carry one too', () => {
    for (const rel of ['mobile/app/(staff)/contacts/[id].jsx', LIST]) {
      for (const tag of openingTags(read(rel), ['Pressable'])) {
        if (!/\/contacts\/(new|edit)/.test(tag)) continue
        expect(tag, rel).toMatch(/accessibilityRole="button"/)
        expect(tag, rel).toMatch(/accessibilityLabel=/)
      }
    }
  })
})
