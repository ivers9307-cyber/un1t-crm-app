// MCPPHOTO.1 — an agent puts a picture in the email library itself: an address
// to send the file to, then a check that makes it a library picture.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import sharp from 'sharp'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { runTool } from './registry.js'
import start from './start-email-image-upload.js'
import finish from './finish-email-image-upload.js'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const OTHER = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a02'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const SOMEONE = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b02'
const NOW_MS = Date.UTC(2031, 6, 15, 12)
const PRIVATE = 'event-photo-uploads'

function auth({ perms = { email: true, landing_page: true }, id = ME } = {}) {
  const loc = (lid, name) => ({ id: lid, name, timezone: 'Europe/Dublin', organization_id: 'org-1' })
  const locations = [loc(DUB, 'Dublin Studio'), loc(OTHER, 'Other Studio')]
  const held = { role: 'manager', permissions: { mcp_access: true, ...perms } }
  return {
    clientId: 'client-1',
    extra: {
      user: {
        id, role: 'manager', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [DUB]: 'manager', [OTHER]: 'manager' }, assignmentsByLocation: { [DUB]: held, [OTHER]: held },
      },
      enabledOrgIds: ['org-1'], mcpAccessAnywhere: true,
    },
  }
}

let files, db, failStore
beforeEach(() => {
  files = new Map()
  failStore = false
  const table = { insert: async () => ({ error: null }) }
  db = {
    rpc: vi.fn(async () => ({ data: [], error: null })),
    from: () => table,
    storage: {
      from: (bucket) => ({
        list: async (folder) => ({ data: [...files].filter(([k]) => k.startsWith(`${bucket}:${folder}/`)).map(([k, v]) => ({ name: k.split('/').pop(), created_at: v.at })), error: null }),
        createSignedUploadUrl: async (path) => ({ data: { path, token: 'tok', signedUrl: `https://storage.test/${bucket}/${path}?token=tok` }, error: null }),
        download: async (path) => (files.has(`${bucket}:${path}`) ? { data: new Blob([files.get(`${bucket}:${path}`).bytes]), error: null } : { data: null, error: { message: 'not found' } }),
        upload: async (path, bytes, opts) => {
          if (failStore) return { error: { message: 'down' } }
          files.set(`${bucket}:${path}`, { bytes, type: opts.contentType })
          return { error: null }
        },
        remove: async (paths) => { for (const p of paths) files.delete(`${bucket}:${p}`); return { error: null } },
        getPublicUrl: (path) => ({ data: { publicUrl: `https://storage.test/public/${bucket}/${path}` } }),
      }),
    },
  }
})

const run = (tool, input, who) => runTool(tool, input, auth(who), { db, nowMs: NOW_MS })
const inBucket = (b) => [...files.keys()].filter((k) => k.startsWith(`${b}:`))
const picture = (width, height, channels = 3) => sharp({ create: { width, height, channels, background: channels === 4 ? { r: 1, g: 2, b: 3, alpha: 0.4 } : '#345' } })

/** Start, then put the bytes where the answer's address points. */
async function send(bytes, { who, studio } = {}) {
  const r = await run(start, { content_type: 'image/jpeg', size_bytes: bytes.length, ...(studio ? { studio_id: studio } : {}) }, who)
  expect(r.ok).toBe(true)
  const path = new URL(r.data.upload.url).pathname.slice(`/${PRIVATE}/`.length)
  files.set(`${PRIVATE}:${path}`, { bytes, at: new Date(NOW_MS).toISOString() })
  return r.data
}

describe('start_email_image_upload', () => {
  it('answers an address in the private bucket and the command that sends the file', async () => {
    const r = await run(start, { content_type: 'image/png', size_bytes: 1000 })
    expect(r.ok).toBe(true)
    expect(r.data.upload).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/png' } })
    expect(r.data.upload.url).toContain(`/${PRIVATE}/email-${DUB}-${ME}/${r.data.upload_id}?token=`)
    expect(r.data.command).toContain(r.data.upload.url)
    expect(r.data.upload_id).toMatch(/^[0-9a-f-]{36}\.png$/)
  })

  it('needs Email AND Landing Page, as the upload page does', async () => {
    for (const perms of [{ email: true, landing_page: false }, { email: false, landing_page: true }]) {
      expect(await run(start, { content_type: 'image/png', size_bytes: 1 }, { perms })).toMatchObject({ ok: false, code: 'forbidden' })
      expect(await run(finish, { upload_id: 'x' }, { perms })).toMatchObject({ ok: false, code: 'forbidden' })
    }
  })

  it('refuses another type and a file over 10 MB', async () => {
    expect(await run(start, { content_type: 'image/heic', size_bytes: 1 })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(start, { content_type: 'image/png', size_bytes: 10 * 1024 * 1024 + 1 })).toMatchObject({ ok: false, code: 'invalid_input', message: expect.stringContaining('10 MB') })
  })

  it('sweeps this person\'s uploads older than two hours, and no newer one', async () => {
    const at = (h) => ({ bytes: Buffer.from('x'), at: new Date(NOW_MS - h * 3_600_000).toISOString() })
    files.set(`${PRIVATE}:email-${DUB}-${ME}/old.jpg`, at(3))
    files.set(`${PRIVATE}:email-${DUB}-${ME}/new.jpg`, at(1))
    await run(start, { content_type: 'image/png', size_bytes: 1 })
    expect(inBucket(PRIVATE)).toEqual([`${PRIVATE}:email-${DUB}-${ME}/new.jpg`])
  })
})

describe('finish_email_image_upload', () => {
  it('puts an upright, smaller picture with no camera data in the studio\'s library', async () => {
    const sent = await send(await picture(3000, 2000).withExif({ IFD0: { Copyright: 'secret place' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer())
    const r = await run(finish, { upload_id: sent.upload_id })
    expect(r).toMatchObject({ ok: true, data: { width: 1600, height: 2400 } })
    expect(r.data.note).toBeUndefined()
    const [key] = inBucket('branding')
    expect(key).toMatch(new RegExp(`^branding:landing-page/${DUB}/[0-9a-f-]{36}\\.jpg$`))
    expect(r.data.url).toBe(`https://storage.test/public/branding/${key.slice('branding:'.length)}`)
    const meta = await sharp(files.get(key).bytes).metadata()
    expect(meta.exif).toBeUndefined()
    expect(meta.orientation).toBeUndefined()
    expect(inBucket(PRIVATE)).toEqual([])
  })

  it('keeps see-through parts as PNG and turns WebP into JPEG', async () => {
    const clear = await send(await picture(1300, 400, 4).webp().toBuffer())
    expect((await run(finish, { upload_id: clear.upload_id })).data.url).toMatch(/\.png$/)
    const webp = await send(await picture(1300, 400).webp().toBuffer())
    expect((await run(finish, { upload_id: webp.upload_id })).data.url).toMatch(/\.jpg$/)
  })

  it('says when a picture is small, and never enlarges it', async () => {
    const sent = await send(await picture(600, 400).jpeg().toBuffer())
    expect((await run(finish, { upload_id: sent.upload_id })).data).toMatchObject({ width: 600, note: expect.stringContaining('600px') })
  })

  it('refuses what is not a picture, stores nothing public and removes it', async () => {
    for (const bytes of [Buffer.from('<html>not a picture</html>'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')]) {
      const sent = await send(bytes)
      expect(await run(finish, { upload_id: sent.upload_id })).toMatchObject({ ok: false, code: 'invalid_input' })
    }
    expect(files.size).toBe(0)
  })

  it('cannot finish another person\'s upload, another studio\'s, or a made-up path', async () => {
    const sent = await send(await picture(1300, 700).jpeg().toBuffer())
    expect(await run(finish, { upload_id: sent.upload_id }, { id: SOMEONE })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(finish, { upload_id: sent.upload_id, studio_id: OTHER })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(finish, { upload_id: '../x/a.jpg' })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(inBucket('branding')).toEqual([])
    expect((await run(finish, { upload_id: sent.upload_id })).ok).toBe(true)
  })

  it('a failed store keeps the upload, so it can be finished again', async () => {
    const sent = await send(await picture(1300, 700).jpeg().toBuffer())
    failStore = true
    expect(await run(finish, { upload_id: sent.upload_id })).toMatchObject({ ok: false, code: 'tool_failed' })
    failStore = false
    expect((await run(finish, { upload_id: sent.upload_id })).ok).toBe(true)
    expect(await run(finish, { upload_id: sent.upload_id })).toMatchObject({ ok: false, message: expect.stringContaining('list_email_images') })
  })
})
