// MIAKEEP.1 — a parked inbound WhatsApp message is replayed through the
// webhook's own handler, and the studio's managers are told when replay gives
// up on it. Fictional ids only.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/app/api/webhooks/whatsapp/route', () => ({ replayWhatsappInbound: vi.fn() }))
vi.mock('@/lib/whatsapp-inbound-keep', () => ({
  WHATSAPP_INBOUND_PROVIDER: 'whatsapp_inbound',
  alertInboundGivenUp: vi.fn(async () => {}),
}))

import { replayDeadLetter, replayWhatsapp, isReplayable, REPLAYABLE_PROVIDERS } from './webhook-replay'
import { replayWhatsappInbound } from '@/app/api/webhooks/whatsapp/route'
import { alertInboundGivenUp } from '@/lib/whatsapp-inbound-keep'

const PAYLOAD = { message: { id: 'wamid.in.1', type: 'text' }, contacts: null, locationId: 'loc-1', numberId: 'wn-1' }

function makeDb() {
  const updates = []
  const db = {
    updates,
    from: () => ({
      update: (patch) => ({ eq: async () => { updates.push(patch); return { error: null } } }),
    }),
  }
  return db
}
const row = (attempts) => ({ id: 'dl-1', provider: 'whatsapp_inbound', payload: PAYLOAD, attempts, status: 'pending' })

beforeEach(() => {
  vi.clearAllMocks()
  replayWhatsappInbound.mockResolvedValue({ recorded: true })
})

describe('the WhatsApp inbound re-driver', () => {
  it('is replayed by the sweep and the worker on their own', () => {
    expect(isReplayable('whatsapp_inbound')).toBe(true)
    expect(REPLAYABLE_PROVIDERS).toContain('whatsapp_inbound')
  })

  it('hands the parked payload to the webhook handler and passes its answer on', async () => {
    const db = makeDb()
    replayWhatsappInbound.mockResolvedValue({ recorded: true, result: 'already_saved' })

    expect(await replayWhatsapp(db, PAYLOAD)).toEqual({ recorded: true, result: 'already_saved' })
    expect(replayWhatsappInbound).toHaveBeenCalledWith(db, PAYLOAD)
  })

  it('a saved message resolves the row and alerts nobody', async () => {
    const db = makeDb()
    const out = await replayDeadLetter(db, row(1))

    expect(out).toMatchObject({ ok: true, status: 'resolved' })
    expect(db.updates[0]).toMatchObject({ status: 'resolved', attempts: 2 })
    expect(alertInboundGivenUp).not.toHaveBeenCalled()
  })

  it('a failed try below the limit stays pending and alerts nobody yet', async () => {
    replayWhatsappInbound.mockRejectedValue(new Error('insert_failed: disk full'))
    const out = await replayDeadLetter(makeDb(), row(2))

    expect(out).toMatchObject({ ok: false, status: 'pending' })
    expect(alertInboundGivenUp).not.toHaveBeenCalled()
  })

  it('the try that gives up tells the studio managers, once', async () => {
    replayWhatsappInbound.mockRejectedValue(new Error('insert_failed: disk full'))
    const db = makeDb()
    const out = await replayDeadLetter(db, row(4))

    expect(out).toMatchObject({ ok: false, status: 'failed' })
    expect(db.updates[0]).toMatchObject({ status: 'failed', attempts: 5 })
    expect(alertInboundGivenUp).toHaveBeenCalledTimes(1)
    expect(alertInboundGivenUp).toHaveBeenCalledWith(PAYLOAD)
  })

  it('an alert that throws never changes the outcome of the replay', async () => {
    replayWhatsappInbound.mockRejectedValue(new Error('still failing'))
    alertInboundGivenUp.mockRejectedValueOnce(new Error('push down'))
    const out = await replayDeadLetter(makeDb(), row(4))
    expect(out).toMatchObject({ ok: false, status: 'failed' })
  })

  it('giving up on another provider alerts nobody about WhatsApp', async () => {
    const out = await replayDeadLetter(makeDb(), { id: 'dl-2', provider: 'inbody', payload: {}, attempts: 4 }, {
      replayer: async () => { throw new Error('nope') },
    })
    expect(out).toMatchObject({ ok: false, status: 'failed' })
    expect(alertInboundGivenUp).not.toHaveBeenCalled()
  })
})
