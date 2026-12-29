// HOSTAPP.1 guard: the staff app's way in as a host (src/lib/app-host-auth.js)
// opens the event routes the app draws, and nothing else of the host portal.
// A new entry here is a decision: money, email, statement, settings, delete and
// refund routes stay on the portal's own cookie session.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { stripComments } from './helpers/js-code.js'

const API = path.resolve(import.meta.dirname, '../src/app/api')
const OPEN = {
  'host/events/route.js': ['POST'],
  'host/events/[id]/route.js': ['PATCH'],
  'host/events/[id]/submit/route.js': ['POST'],
  'host/events/[id]/hero/route.js': ['DELETE', 'POST'],
  'host/events/[id]/hero/upload-sign/route.js': ['POST'],
  'host/events/[id]/checkin/route.js': ['DELETE', 'GET', 'POST'],
  'host/events/[id]/checkin/all/route.js': ['POST'],
  'mobile/host-events/route.js': ['GET'],
  'mobile/host-events/[id]/route.js': ['GET'],
}
// Names the host for the app's menu; opens nothing.
const NAMES_ONLY = ['mobile/me/route.js']

const files = readdirSync(API, { recursive: true }).map(String).filter((f) => path.basename(f) === 'route.js')
const code = (f) => stripComments(readFileSync(path.join(API, f), 'utf8'), 'route.js')

describe('the app reaches only the host routes it draws', () => {
  it('the list is exact', () => {
    const asks = files.filter((f) => /getHostSession|getAppHost|app: true/.test(code(f))).map((f) => f.split(path.sep).join('/'))
    expect(asks.sort()).toEqual([...Object.keys(OPEN), ...NAMES_ONLY].sort())
  })
  it('in each file, only the listed methods', () => {
    for (const [f, methods] of Object.entries(OPEN)) {
      const src = code(f)
      const parts = src.split(/(?=export (?:async function|const) (?:GET|POST|PUT|PATCH|DELETE)\b)/).slice(1)
        .map((p) => /^[^]*?\n\}.*/.exec(p)[0]) // the handler alone, not the helpers after it
      const open = parts.filter((p) => /getHostSession\(\)|\{ app: true \}/.test(p)).map((p) => /(GET|POST|PUT|PATCH|DELETE)/.exec(p)[1])
      expect([...new Set(open)].sort(), f).toEqual(methods)
    }
  })
  it('an event is deleted, and the portal\'s own reads are made, with the cookie session only', () => {
    expect(code('host/events/[id]/route.js')).toMatch(/export async function DELETE[^]*?await getCurrentHost\(\)/)
  })
})
