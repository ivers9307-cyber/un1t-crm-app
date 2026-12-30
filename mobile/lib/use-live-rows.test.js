// LIVECHAT.1 — an open Messages screen on the phone hears every new row.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ focus: null, refs: [], at: 0, handlers: [], appChange: null, state: 'active', removed: [], names: [] }))
vi.mock('react', () => ({
  useCallback: (fn) => fn,
  useEffect: (fn) => { fn() },
  useRef: (initial) => (h.refs[h.at] ??= { current: initial }, h.refs[h.at++]),
}))
vi.mock('expo-router', () => ({ useFocusEffect: (fn) => { h.focus = fn } }))
vi.mock('react-native', () => ({
  AppState: {
    get currentState() { return h.state },
    addEventListener: (_name, fn) => { h.appChange = fn; return { remove: () => { h.appChange = null } } },
  },
}))
vi.mock('./supabase', () => ({
  supabase: {
    channel: (name) => {
      h.names.push(name)
      const ch = { on: (_kind, spec, fn) => { h.handlers.push({ spec, fn }); return ch }, subscribe: () => ch }
      return ch
    },
    removeChannel: (ch) => { h.removed.push(ch) },
  },
}))
const { useLiveRows } = await import('./use-live-rows')

const WATCH = { tables: ['whatsapp_messages'], filter: 'conversation_id=eq.c1', pollMs: 10_000 }
function useScreen(reload, watch = WATCH) { h.at = 0; useLiveRows(reload, watch) }
const render = useScreen

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(h, { focus: null, refs: [], at: 0, handlers: [], appChange: null, state: 'active', removed: [], names: [] })
})
afterEach(() => { vi.useRealTimers() })

describe('useLiveRows', () => {
  it('watches every change to the open chat, whoever sent it, and loads it', async () => {
    const reload = vi.fn(async () => {})
    render(reload)
    h.focus()
    expect(h.handlers.map((x) => x.spec)).toEqual([{ event: '*', schema: 'public', table: 'whatsapp_messages', filter: 'conversation_id=eq.c1' }])
    h.handlers[0].fn({ new: { direction: 'outbound' } })
    await vi.advanceTimersByTimeAsync(300)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('checks on a timer too, but not in the background, and at once on coming back', async () => {
    const reload = vi.fn(async () => {})
    render(reload)
    h.focus()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reload).toHaveBeenCalledTimes(1)
    h.state = 'background'
    await vi.advanceTimersByTimeAsync(30_000)
    expect(reload).toHaveBeenCalledTimes(1)
    h.state = 'active'
    h.appChange('active')
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('stops when the screen is left and loads again on return, on a new channel', async () => {
    const reload = vi.fn(async () => {})
    render(reload)
    const leave = h.focus()
    expect(reload).not.toHaveBeenCalled()
    leave()
    expect(h.removed).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reload).not.toHaveBeenCalled()
    h.focus()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(new Set(h.names).size).toBe(2)
  })

  it('uses the newest loader, and watches nothing with no filter', async () => {
    const old = vi.fn(async () => {})
    const latest = vi.fn(async () => {})
    render(old)
    h.focus()
    render(latest)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(old).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledTimes(1)
    h.names = []
    render(latest, { ...WATCH, filter: null })
    expect(h.focus()).toBeUndefined()
    expect(h.names).toEqual([])
  })
})
