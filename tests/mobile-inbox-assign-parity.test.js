// MOBILE-INBOX.1 — the phone says who owns a thread in the web inbox's words,
// and asks the same three routes.
//
// The web's helpers live in src/lib/inbox-owner.js and its control in
// src/components/inbox/AssignControl.jsx; the phone cannot import src/, so
// mobile/lib/inbox-assign.js holds its own. This test imports both sides and
// fails when a route, a sentence or a label drifts.
//
// It also pins, as source, the facts about the three thread screens and the
// shared control that no component test can reach (vitest runs nothing under
// mobile/app or mobile/components). A floor, not proof; a handset is the rest.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

// The phone lib's network half pulls the React Native runtime.
vi.mock('../mobile/lib/api', () => ({ api: vi.fn(), authHeaders: vi.fn(), API_BASE: 'https://crm.example.test' }))
vi.mock('../mobile/lib/supabase', () => ({ supabase: { from: vi.fn(), storage: { from: vi.fn() } } }))
vi.mock('../mobile/lib/upload-bytes', () => ({ readFileAsArrayBuffer: vi.fn() }))

import * as web from '@/lib/inbox-owner'
import { ASSIGN_CHANNELS as SERVER_CHANNELS } from '@/lib/inbox-assignment'
import * as phone from '../mobile/lib/inbox-assign.js'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8')

// Every `<Name ...>` opening tag in a JSX source, whole. A tag ends at the
// first `>` outside braces: an arrow function's `=>` sits inside a `{…}` prop,
// so a plain /<Name[^>]*>/ would cut the tag off at its onPress.
function openingTags(code, name) {
  const tags = []
  const start = new RegExp(`<${name}\\b`, 'g')
  for (let m = start.exec(code); m; m = start.exec(code)) {
    let depth = 0
    for (let i = m.index; i < code.length; i += 1) {
      const ch = code[i]
      if (ch === '{') depth += 1
      else if (ch === '}') depth -= 1
      else if (ch === '>' && depth === 0) { tags.push(code.slice(m.index, i + 1)); break }
    }
  }
  return tags
}

const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const CONV = '22222222-2222-2222-2222-222222222222'

describe('the routes', () => {
  it('the phone knows the server\'s three channels and no other', () => {
    expect([...phone.ASSIGN_CHANNELS]).toEqual([...SERVER_CHANNELS])
  })

  it('each channel\'s assign route is the one the web control calls', () => {
    for (const channel of SERVER_CHANNELS) {
      expect(phone.assignEndpoint(channel, CONV), channel).toBe(web.assignEndpoint(channel, CONV))
      expect(phone.assignEndpoint(channel, 'a/b c'), channel).toBe(web.assignEndpoint(channel, 'a/b c'))
      // And the route file exists where the path says.
      const dir = phone.assignEndpoint(channel, '[id]').replace(/^\/api\//, 'src/app/api/').replace('%5Bid%5D', '[id]')
      expect(() => read(`${dir}/route.js`), dir).not.toThrow()
    }
    expect(phone.assignEndpoint('sms', CONV)).toBe(web.assignEndpoint('sms', CONV))
    expect(phone.assignEndpoint('mail', '')).toBe(web.assignEndpoint('mail', ''))
  })
})

describe('the words', () => {
  const cases = [
    { assignedTo: null, assigneeName: null, viewerId: ME },
    { assignedTo: ME, assigneeName: 'Me Example', viewerId: ME },
    { assignedTo: SAM, assigneeName: 'Sam Example', viewerId: ME },
    { assignedTo: SAM, assigneeName: '  Sam   Example ', viewerId: ME },
    { assignedTo: SAM, assigneeName: null, viewerId: ME },
    { assignedTo: SAM, assigneeName: 'Sam Example', viewerId: null },
    { assignedTo: ME, assigneeName: null, viewerId: null },
  ]

  it('the sheet\'s sentence is the web thread header\'s', () => {
    for (const c of cases) expect(phone.ownerSentence(c), JSON.stringify(c)).toBe(web.ownerSentence(c))
  })

  it('the header label is the web list tag\'s, and says "Unassigned" where the web shows nothing', () => {
    for (const c of cases) {
      const tag = web.ownerShortLabel({ assigned_to: c.assignedTo, assignee_name: c.assigneeName }, c.viewerId)
      expect(phone.ownerChipLabel(c), JSON.stringify(c)).toBe(tag ?? 'Unassigned')
    }
  })

  it('the failure sentences and the unnamed and stranded rows are the web control\'s', () => {
    const control = read('src/components/inbox/AssignControl.jsx')
    expect(control).toContain(`'${phone.ASSIGN_LOAD_FAILED}'`)
    expect(control).toContain(`'${phone.ASSIGN_SAVE_FAILED}'`)
    expect(control).toContain(`'${phone.UNNAMED_STAFF}'`)
    const gone = phone.assignSheetRows({ staff: [], viewerId: ME, assignedTo: SAM, assigneeName: 'Sam Example' }).stranded
    expect(gone).toBe('Sam Example (cannot work this thread now)')
    expect(control).toContain('(cannot work this thread now)')
    const unnamed = phone.assignSheetRows({ staff: [], viewerId: ME, assignedTo: SAM, assigneeName: null }).stranded
    expect(control).toContain(`'${unnamed}'`)
  })

  it('the viewer\'s own row is sent as "me", as the web control sends it', () => {
    expect(phone.assigneeFor(ME, ME)).toBe('me')
    expect(read('src/components/inbox/AssignControl.jsx')).toContain("next === viewerId ? 'me' : next")
  })
})

describe('the shared control and the three thread screens', () => {
  const control = stripComments(read('mobile/components/AssignControl.jsx'))
  const screens = {
    whatsapp: stripComments(read('mobile/app/(staff)/whatsapp/[conversationId].jsx')),
    instagram: stripComments(read('mobile/app/(staff)/instagram/[conversationId].jsx')),
    mail: stripComments(read('mobile/app/(staff)/email/[conversationId].jsx')),
  }

  it.each(Object.keys(screens))('the %s thread draws the one control, for its own channel', (channel) => {
    const code = screens[channel]
    expect(code).toMatch(/import AssignControl from '\.\.\/\.\.\/\.\.\/components\/AssignControl'/)
    expect(code.match(/<AssignControl\b/g)?.length).toBe(1)
    expect(code).toMatch(new RegExp(`<AssignControl[^>]*?channel="${channel}"`))
    expect(code).toMatch(/<AssignControl[\s\S]*?assignedTo=\{conv(?:ersation)?\.assigned_to \|\| null\}/)
    // No screen talks to the assign routes itself.
    expect(code).not.toMatch(/\/assign\b/)
    expect(code).not.toMatch(/assignConversation|getAssignPicker/)
  })

  it('the WhatsApp thread assigns at the conversation\'s studio, like every call on that screen', () => {
    expect(screens.whatsapp).toMatch(/<AssignControl\s+channel="whatsapp"\s+conversationId=\{conversationId\}\s+locationId=\{locationId\}/)
  })

  it('the mail thread names the owner from its own read, and shows no control on a merged-away thread', () => {
    expect(screens.mail).toMatch(/\{conversation && !tombstone \? \(\s*<AssignControl/)
    expect(screens.mail).toMatch(/assigneeName=\{conversation\.assignee_name \|\| null\}/)
  })

  it('reads the picker every time the sheet opens, and takes its words from the lib', () => {
    expect(control).toMatch(/function openSheet\(\) \{\s*setOpen\(true\)\s*load\(\)\s*\}/)
    for (const fn of ['getAssignPicker(', 'assignConversation(', 'assigneeFor(', 'assignSheetRows(', 'ownerChipLabel(', 'ownerSentence(']) {
      expect(control).toContain(fn)
    }
    for (const label of ['"Assign to me"', '"Unassign"']) expect(control).toContain(`label=${label}`)
  })

  it('a double tap cannot write twice: every write runs inside the in-flight guard', () => {
    expect(control).toMatch(/const guard = useRef\(createInFlightGuard\(\)\)/)
    expect(control).toMatch(/function choose\(target, mark\) \{\s*guard\.current\.run\(async \(\) => \{/)
    expect(control.match(/assignConversation\(/g)?.length).toBe(1)
  })

  it('nothing is assumed saved: the label changes only from what a route answered', () => {
    // The owner state is set from props (the thread read), the picker's answer
    // and the write's answer. Never from the row that was pressed.
    const setters = control.match(/setOwner\([^)]*\)/g) || []
    expect(setters.sort()).toEqual(['setOwner(id)', 'setOwner(res.data.assigned_to)', 'setOwner(res.data.assigned_to)'])
  })

  it('every pressable in the control and the file sheet has an accessibility label', () => {
    for (const rel of ['mobile/components/AssignControl.jsx', 'mobile/components/WAAttachmentSheet.jsx']) {
      const code = stripComments(read(rel))
      const opens = openingTags(code, 'Pressable')
      expect(opens.length, rel).toBeGreaterThan(0)
      // Every opening tag was read to its end, not cut at an arrow function.
      expect(opens.length, rel).toBe(code.match(/<Pressable\b/g).length)
      for (const tag of opens) {
        expect(tag, `${rel}: ${tag.slice(0, 60)}`).toMatch(/onPress=/)
        expect(tag, `${rel}: ${tag.slice(0, 60)}`).toMatch(/accessibilityLabel=/)
      }
    }
  })
})
