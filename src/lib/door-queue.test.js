// DOORMODE.1 — the door's unsent check-ins: what is kept, in what order it is
// sent, and what never is. Fictional ids only.
import { describe, it, expect, vi } from 'vitest'
import { queueKey, itemKey, readQueue, writeQueue, enqueue, dequeue, splitQueue, classifyStatus, replayQueue, doorStorage, isStuck, QUEUE_CAP, QUEUE_STALE_MS, MAX_SERVER_FAILURES } from './door-queue.js'

function memoryStorage(seed = {}) {
  const data = { ...seed }
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v) },
    removeItem: (k) => { delete data[k] },
  }
}
const KEY = queueKey('host', 'e1')
const NOW = 1_800_000_000_000

describe('what is stored', () => {
  it('keeps only the row ids and the time: no name, email, phone or ticket code', () => {
    const storage = memoryStorage()
    const { items } = enqueue([], { r: 'r1', m: 'm1', name: 'Zoe Example', email: 'zoe@example.test', phone: '+353000000000', code: 'tok.sig' }, NOW)
    writeQueue(storage, KEY, items)
    expect(JSON.parse(storage.data[KEY])).toEqual([{ r: 'r1', m: 'm1', t: NOW }])
    expect(storage.data[KEY]).not.toMatch(/Zoe|example\.test|353|tok\.sig/)
  })

  it('is one queue per event and door, and survives a reload', () => {
    expect(queueKey('host', 'e1')).not.toBe(queueKey('staff', 'e1'))
    expect(queueKey('host', 'e1')).not.toBe(queueKey('host', 'e2'))
    const storage = memoryStorage()
    writeQueue(storage, KEY, enqueue([], { r: 'r1', m: 'm1' }, NOW).items)
    expect(readQueue(storage, KEY)).toEqual([{ r: 'r1', m: 'm1', t: NOW }])
    expect(readQueue(storage, queueKey('host', 'e2'))).toEqual([])
  })

  it('reads nothing from broken or missing storage, and drops malformed items', () => {
    expect(readQueue(null, KEY)).toEqual([])
    expect(readQueue(memoryStorage({ [KEY]: '{not json' }), KEY)).toEqual([])
    expect(readQueue(memoryStorage({ [KEY]: '{"r":"r1"}' }), KEY)).toEqual([])
    expect(readQueue(memoryStorage({ [KEY]: JSON.stringify([{ r: 'r1', m: 'm1', t: 5 }, { r: 'r2' }, null, { r: 'r3', m: 'm3', t: 'x' }]) }), KEY)).toEqual([{ r: 'r1', m: 'm1', t: 5 }])
    expect(writeQueue({ setItem: () => { throw new Error('quota') }, removeItem: () => {} }, KEY, [{ r: 'r1', m: 'm1', t: 1 }])).toBe(false)
  })

  it('removes the key when the queue empties', () => {
    const storage = memoryStorage({ [KEY]: '[]' })
    writeQueue(storage, KEY, [])
    expect(KEY in storage.data).toBe(false)
  })
})

describe('doorStorage', () => {
  it('answers the page\'s storage, and null when reading it throws or it is not there', () => {
    const storage = memoryStorage()
    expect(doorStorage({ localStorage: storage })).toBe(storage)
    expect(doorStorage({ get localStorage() { throw new DOMException('The operation is insecure.', 'SecurityError') } })).toBeNull()
    expect(doorStorage({ localStorage: null })).toBeNull()
    expect(doorStorage({})).toBeNull()
    expect(doorStorage(undefined)).toBeNull()
    expect(writeQueue(null, KEY, [{ r: 'r1', m: 'm1', t: 1 }])).toBe(false)
  })
})

describe('enqueue', () => {
  it('keeps tap order, and the same person twice is once', () => {
    let items = enqueue([], { r: 'r1', m: 'm1' }, NOW).items
    items = enqueue(items, { r: 'r2', m: 'm2' }, NOW + 1).items
    const again = enqueue(items, { r: 'r1', m: 'm1' }, NOW + 2)
    expect(again.added).toBe(false)
    expect(again.items.map(itemKey)).toEqual(['r1:m1', 'r2:m2'])
    expect(dequeue(again.items, 'r1:m1').map(itemKey)).toEqual(['r2:m2'])
  })

  it(`refuses the next one at ${QUEUE_CAP}`, () => {
    let items = []
    for (let i = 0; i < QUEUE_CAP; i += 1) items = enqueue(items, { r: `r${i}`, m: 'm' }, NOW).items
    const over = enqueue(items, { r: 'one-more', m: 'm' }, NOW)
    expect(over).toMatchObject({ added: false, full: true })
    expect(over.items).toHaveLength(QUEUE_CAP)
  })
})

describe('the day-old rule', () => {
  it('sends nothing older than 24 hours on its own', () => {
    const items = [{ r: 'old', m: 'm', t: NOW - QUEUE_STALE_MS - 1 }, { r: 'edge', m: 'm', t: NOW - QUEUE_STALE_MS }, { r: 'new', m: 'm', t: NOW - 1000 }]
    const { fresh, stale } = splitQueue(items, NOW)
    expect(stale.map((i) => i.r)).toEqual(['old'])
    expect(fresh.map((i) => i.r)).toEqual(['edge', 'new'])
  })
})

describe('which failures are kept', () => {
  it('a refusal (4xx) is never queued; no answer, a 5xx, 408 and 429 are; 401 waits for a sign-in', () => {
    for (const s of [400, 403, 404, 409, 422]) expect(classifyStatus(s)).toBe('refused')
    for (const s of [408, 429, 500, 502, 503, 504]) expect(classifyStatus(s)).toBe('retry')
    expect(classifyStatus(401)).toBe('auth')
    expect(classifyStatus(200)).toBe('ok')
  })
})

describe('replayQueue', () => {
  const items = [{ r: 'r1', m: 'm1', t: 1 }, { r: 'r2', m: 'm2', t: 2 }, { r: 'r3', m: 'm3', t: 3 }]

  it('sends in the order tapped, one at a time', async () => {
    const order = []
    let open = 0
    const send = vi.fn(async (item) => {
      open += 1
      expect(open).toBe(1)
      order.push(item.r)
      await Promise.resolve()
      open -= 1
      return { status: 200, json: { success: true, data: { already_checked_in: item.r === 'r2' } } }
    })
    const out = await replayQueue(items, send)
    expect(order).toEqual(['r1', 'r2', 'r3'])
    expect(out).toMatchObject({ remaining: [], refused: [], stopped: null })
    expect(out.sent).toHaveLength(3)
  })

  it('hands a refusal back instead of dropping it, and carries on', async () => {
    const send = async (item) => (item.r === 'r2'
      ? { status: 409, json: { success: false, code: 'not_checkable', status: 'cancelled' } }
      : { status: 200, json: { success: true } })
    const out = await replayQueue(items, send)
    expect(out.sent.map((s) => s.item.r)).toEqual(['r1', 'r3'])
    expect(out.refused).toEqual([{ item: items[1], status: 409, json: { success: false, code: 'not_checkable', status: 'cancelled' } }])
    expect(out.remaining).toEqual([])
  })

  it('stops at the first one that still cannot be sent, keeping it and the rest in order', async () => {
    const send = vi.fn(async (item) => { if (item.r === 'r2') throw new TypeError('Failed to fetch'); return { status: 200, json: { success: true } } })
    const out = await replayQueue(items, send)
    expect(out.stopped).toBe('network')
    expect(out.remaining.map((i) => i.r)).toEqual(['r2', 'r3'])
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('says a server error apart from no connection', async () => {
    const bad = await replayQueue(items, async () => ({ status: 503, json: {} }))
    expect(bad).toMatchObject({ stopped: 'server', remaining: items, sent: [], refused: [] })
    const none = await replayQueue(items, async () => { throw new TypeError('Failed to fetch') })
    expect(none.stopped).toBe('network')
  })

  it(`one item the server fails on ${MAX_SERVER_FAILURES} times running is passed over, kept, and the rest are sent`, async () => {
    const failures = new Map()
    const send = vi.fn(async (item) => (item.r === 'r1' ? { status: 500, json: {} } : { status: 200, json: { success: true } }))
    const first = await replayQueue(items, send, { failures })
    const second = await replayQueue(items, send, { failures })
    expect([first.stopped, second.stopped]).toEqual(['server', 'server'])
    expect(second.sent).toEqual([])
    const third = await replayQueue(items, send, { failures })
    expect(third.stopped).toBeNull()
    expect(third.sent.map((x) => x.item.r)).toEqual(['r2', 'r3'])
    expect(third.remaining).toEqual([items[0]])
    expect(isStuck(failures, items[0])).toBe(true)
    // It is not tried again on its own…
    send.mockClear()
    const fourth = await replayQueue([items[0]], send, { failures })
    expect(send).not.toHaveBeenCalled()
    expect(fourth.remaining).toEqual([items[0]])
    // …only when a person sends it, and a success clears its history.
    const forced = await replayQueue([items[0]], async () => ({ status: 200, json: { success: true } }), { failures, force: true })
    expect(forced.sent).toHaveLength(1)
    expect(isStuck(failures, items[0])).toBe(false)
  })

  it('a success between failures starts the count again, and a lost connection is not a server failure', async () => {
    const failures = new Map()
    await replayQueue([items[0]], async () => ({ status: 500, json: {} }), { failures })
    await replayQueue([items[0]], async () => { throw new TypeError('Failed to fetch') }, { failures })
    expect(failures.get('r1:m1')).toBe(1)
    await replayQueue([items[0]], async () => ({ status: 200, json: { success: true } }), { failures })
    expect(failures.has('r1:m1')).toBe(false)
  })

  it('an item taken back while the pass was running is not sent and not reported', async () => {
    const out = await replayQueue(items, async (item) => (item.r === 'r2' ? { skip: true } : { status: 200, json: { success: true } }))
    expect(out.sent.map((x) => x.item.r)).toEqual(['r1', 'r3'])
    expect(out).toMatchObject({ refused: [], remaining: [], stopped: null })
  })

  it('a signed-out answer keeps everything', async () => {
    const out = await replayQueue(items, async () => ({ status: 401, json: { success: false } }))
    expect(out).toMatchObject({ stopped: 'auth', remaining: items, refused: [] })
  })
})
