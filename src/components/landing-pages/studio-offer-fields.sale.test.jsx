// @vitest-environment jsdom
// SALEPAGE.1 — a studio's chosen offers survive the editor's string fields.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { StudioOfferFields, fieldsFromOffer, offerFromFields } from './studio-offer-fields.jsx'

describe('sale_offers studio fields', () => {
  it('round-trips the chosen offer ids', () => {
    const fields = fieldsFromOffer('sale_offers', { offer_ids: ['a', 'b'] })
    expect(fields).toEqual({ offer_ids: 'a,b' })
    expect(offerFromFields('sale_offers', fields)).toEqual({ offer_ids: ['a', 'b'] })
  })
  it('none chosen saves no key', () => {
    expect(offerFromFields('sale_offers', { offer_ids: '' })).toEqual({})
  })
})

describe('a studio list that could not be read', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })
  const draw = (blockType, source, reply) => {
    vi.stubGlobal('fetch', vi.fn(reply))
    render(<StudioOfferFields blockType={blockType} row={{ location_id: 'l1', membership_source: source }} load fields={{ offer_ids: 'a', membership_id: 'm', plan_code: 'p', un1t_product_id: 'u' }} set={vi.fn()} />)
  }
  const refused = async () => ({ ok: false, status: 502, json: async () => ({ success: false }) })
  const offline = async () => { throw new TypeError('offline') }

  it.each([
    ['sale_offers', 'glofox', refused, /couldn.t load this studio.s offers/],
    ['sale_offers', 'glofox', offline, /couldn.t load this studio.s offers/],
    ['paid_trial', 'glofox', refused, /couldn.t load this studio.s Glofox plans/],
    ['paid_trial', 'un1t_online', refused, /couldn.t load this studio.s un1t.online products/],
  ])('%s at a %s studio says so', async (blockType, source, reply, text) => {
    draw(blockType, source, reply)
    expect(await screen.findByText(text)).toBeTruthy()
    expect(screen.queryByText(/No offers at this studio yet/)).toBeNull()
  })

  it('a list that is really empty still says there are none', async () => {
    draw('sale_offers', 'glofox', async () => ({ ok: true, json: async () => ({ success: true, data: { offers: [] } }) }))
    expect(await screen.findByText(/No offers at this studio yet/)).toBeTruthy()
  })
})
