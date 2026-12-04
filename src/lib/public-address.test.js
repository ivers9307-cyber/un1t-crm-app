// Which addresses the server may dial for a tenant, and the lookup that keeps
// a socket on the addresses that were judged.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import http from 'node:http'
import { Agent, fetch as undiciFetch } from 'undici'

vi.mock('node:dns/promises', async (orig) => ({ ...(await orig()), lookup: vi.fn() }))
const { lookup: dnsLookup } = await import('node:dns/promises')
const { classifyHost, resolvePublicHost, pinnedLookup } = await import('./public-address.js')

const PUBLIC_V4 = { address: '93.184.215.14', family: 4 }
const PUBLIC_V6 = { address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', family: 6 }
const ask = (lookup, options) => new Promise((resolve, reject) => {
  lookup('hooks.example.com', options, (err, address, family) => (err ? reject(err) : resolve({ address, family })))
})

beforeEach(() => { dnsLookup.mockReset() })

describe('resolvePublicHost', () => {
  it('answers the judged addresses of a name whose every address is public', async () => {
    dnsLookup.mockResolvedValue([PUBLIC_V4, PUBLIC_V6])
    expect(await resolvePublicHost('Hooks.Example.com.')).toEqual({ state: 'public', addresses: [PUBLIC_V4, PUBLIC_V6] })
    expect(dnsLookup).toHaveBeenCalledWith('hooks.example.com', { all: true })
  })

  it('gives no address for a name with one private answer, or none, or no lookup', async () => {
    dnsLookup.mockResolvedValue([PUBLIC_V4, { address: '10.0.0.5', family: 4 }])
    expect(await resolvePublicHost('hooks.example.com')).toEqual({ state: 'blocked', addresses: [] })
    dnsLookup.mockResolvedValue([])
    expect(await resolvePublicHost('hooks.example.com')).toEqual({ state: 'blocked', addresses: [] })
    dnsLookup.mockRejectedValue(new Error('ENOTFOUND'))
    expect(await resolvePublicHost('hooks.example.com')).toEqual({ state: 'unresolved', addresses: [] })
  })

  it('judges an address literal without asking DNS', async () => {
    expect(await resolvePublicHost('93.184.215.14')).toEqual({ state: 'public', addresses: [PUBLIC_V4] })
    expect(await resolvePublicHost('[::1]')).toEqual({ state: 'blocked', addresses: [] })
    expect(await resolvePublicHost('169.254.169.254')).toEqual({ state: 'blocked', addresses: [] })
    expect(dnsLookup).not.toHaveBeenCalled()
  })

  it('classifyHost is the same judgement, as a word', async () => {
    dnsLookup.mockResolvedValue([PUBLIC_V4])
    expect(await classifyHost('hooks.example.com')).toBe('public')
    expect(await classifyHost('127.0.0.1')).toBe('blocked')
  })
})

describe('pinnedLookup', () => {
  it('answers only the judged addresses, in both shapes a socket asks in, and never asks DNS', async () => {
    const lookup = pinnedLookup([PUBLIC_V4, PUBLIC_V6])
    expect(await ask(lookup, { all: true })).toEqual({ address: [PUBLIC_V4, PUBLIC_V6], family: undefined })
    expect(await ask(lookup, {})).toEqual(PUBLIC_V4)
    expect(await ask(lookup, { family: 6 })).toEqual(PUBLIC_V6)
    expect(await ask(lookup, { family: 6, all: true })).toEqual({ address: [PUBLIC_V6], family: undefined })
    // The callback-only form.
    expect(await new Promise((resolve) => lookup('hooks.example.com', (err, address, family) => resolve({ address, family })))).toEqual(PUBLIC_V4)
    expect(dnsLookup).not.toHaveBeenCalled()
  })

  it('answers an error, not another address, when no judged address fits', async () => {
    const lookup = pinnedLookup([PUBLIC_V4])
    await expect(ask(lookup, { family: 6 })).rejects.toMatchObject({ code: 'ENOTFOUND' })
    await expect(ask(pinnedLookup([]), { all: true })).rejects.toMatchObject({ code: 'ENOTFOUND' })
  })

  it('keeps its own copy of the addresses', async () => {
    const judged = [{ ...PUBLIC_V4 }]
    const lookup = pinnedLookup(judged)
    judged[0].address = '10.0.0.5'
    expect(await ask(lookup, {})).toEqual(PUBLIC_V4)
  })
})

describe('pinnedLookup on a real socket', () => {
  // Loopback only. The name below resolves nowhere, so the request can arrive
  // only if the socket connected where the pinned lookup said.
  it('a connection goes to the pinned address and nowhere else', async () => {
    const server = http.createServer((req, res) => { res.end(`host:${req.headers.host}`) })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address()
    const dialler = new Agent({ connect: { lookup: pinnedLookup([{ address: '127.0.0.1', family: 4 }]) } })
    try {
      const res = await undiciFetch(`http://never-resolves.invalid:${port}/x`, { dispatcher: dialler, redirect: 'manual' })
      expect(res.status).toBe(200)
      // The request still names the host it was sent for.
      expect(await res.text()).toBe(`host:never-resolves.invalid:${port}`)
      expect(dnsLookup).not.toHaveBeenCalled()
    } finally {
      await dialler.destroy()
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
