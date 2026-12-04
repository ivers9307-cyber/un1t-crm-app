// POST /api/whatsapp/flow — who may ask. The encryption keeps a Flow exchange
// private; it does not say who is asking. Meta signs every Flow request with
// the app secret (X-Hub-Signature-256), as it signs a webhook, and that
// signature is what this route checks before it decrypts or reads anything.
//
// Real crypto throughout (a throwaway key pair made here), the real handler
// and resolver, and a fake database.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import crypto from 'node:crypto'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))

const { createServerClient } = await import('@/lib/supabase')
const { POST } = await import('./route.js')

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})
const APP_SECRET = 'test-app-secret'
const C1 = 'c1000000-0000-4000-8000-000000000001'
const L1 = 'a0000000-0000-4000-8000-00000000000a'

// A Flow request in Meta's envelope: an AES key wrapped for our private key.
function flowRequest(payload) {
  const aesKey = crypto.randomBytes(16)
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-128-gcm', aesKey, iv)
  const enc = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final(), cipher.getAuthTag()])
  const rawBody = JSON.stringify({
    encrypted_flow_data: enc.toString('base64'),
    encrypted_aes_key: crypto.publicEncrypt(
      { key: publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aesKey,
    ).toString('base64'),
    initial_vector: iv.toString('base64'),
  })
  return { rawBody, aesKey, iv }
}

function readAnswer(base64, aesKey, iv) {
  const buf = Buffer.from(base64, 'base64')
  const flipped = Buffer.from(iv.map((b) => ~b & 0xff))
  const decipher = crypto.createDecipheriv('aes-128-gcm', aesKey, flipped)
  decipher.setAuthTag(buf.subarray(buf.length - 16))
  return JSON.parse(Buffer.concat([decipher.update(buf.subarray(0, buf.length - 16)), decipher.final()]).toString('utf8'))
}

const sign = (rawBody, secret = APP_SECRET) =>
  `sha256=${crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')}`

const post = (rawBody, signature) => POST(new Request('http://localhost/api/whatsapp/flow', {
  method: 'POST',
  headers: signature ? { 'x-hub-signature-256': signature } : {},
  body: rawBody,
}))

// The SLOT screen answers with the DETAILS screen, prefilled with the name and
// email of the contact the flow_token names.
const SLOT_REQUEST = {
  action: 'data_exchange', screen: 'SLOT',
  data: { path: 'consult', slot: 'x' },
  flow_token: `${C1}.${L1}`,
}

let db
let errorLog
beforeEach(() => {
  vi.stubEnv('WHATSAPP_FLOW_PRIVATE_KEY', privateKey)
  vi.stubEnv('WHATSAPP_APP_SECRET', APP_SECRET)
  db = createFakeDb({ tables: {
    contacts: [{ id: C1, name: 'Test Person', email: 'c1@example.test', location_id: L1 }],
    locations: [{ id: L1, name: 'Test Studio', settings: {} }],
  } })
  createServerClient.mockReturnValue(db)
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('POST /api/whatsapp/flow — Meta\'s signature', () => {
  it('refuses a request that carries no signature, before reading anything', async () => {
    const { rawBody } = flowRequest(SLOT_REQUEST)
    const res = await post(rawBody, null)
    expect(res.status).toBe(432)
    expect(await res.text()).not.toMatch(/[A-Za-z0-9+/]{40,}/) // no encrypted answer
    expect(db.calls).toEqual([])
  })

  it('refuses a request signed with another secret', async () => {
    const { rawBody } = flowRequest(SLOT_REQUEST)
    const res = await post(rawBody, sign(rawBody, 'not-the-app-secret'))
    expect(res.status).toBe(432)
    expect(db.calls).toEqual([])
  })

  it('refuses a signature made for a different body', async () => {
    const signed = flowRequest({ action: 'ping' })
    const sent = flowRequest(SLOT_REQUEST)
    const res = await post(sent.rawBody, sign(signed.rawBody))
    expect(res.status).toBe(432)
    expect(db.calls).toEqual([])
  })

  it('answers a request Meta signed exactly as before', async () => {
    const { rawBody, aesKey, iv } = flowRequest(SLOT_REQUEST)
    const res = await post(rawBody, sign(rawBody))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/plain')
    const answer = readAnswer(await res.text(), aesKey, iv)
    expect(answer.screen).toBe('DETAILS')
    expect(answer.data).toMatchObject({ name: 'Test Person', email: 'c1@example.test', path: 'consult', slot: 'x' })
  })

  it('answers Meta\'s signed health check', async () => {
    const { rawBody, aesKey, iv } = flowRequest({ action: 'ping' })
    const res = await post(rawBody, sign(rawBody))
    expect(res.status).toBe(200)
    expect(readAnswer(await res.text(), aesKey, iv)).toEqual({ data: { status: 'active' } })
  })

  it('with no app secret set, keeps answering as it did and says so loudly', async () => {
    vi.stubEnv('WHATSAPP_APP_SECRET', '')
    const { rawBody, aesKey, iv } = flowRequest(SLOT_REQUEST)
    const res = await post(rawBody, null)
    expect(res.status).toBe(200)
    expect(readAnswer(await res.text(), aesKey, iv).screen).toBe('DETAILS')
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('WHATSAPP_APP_SECRET'))
  })

  it('still answers 400 to a signed body that is not JSON, and 421 to one it cannot decrypt', async () => {
    expect((await post('not json', sign('not json'))).status).toBe(400)
    const undecryptable = JSON.stringify({ encrypted_flow_data: 'AAAA', encrypted_aes_key: 'AAAA', initial_vector: 'AAAA' })
    expect((await post(undecryptable, sign(undecryptable))).status).toBe(421)
  })
})
