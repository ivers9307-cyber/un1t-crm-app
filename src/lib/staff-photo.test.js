// ONBOARD.5 — the photo a person adds of themselves.
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
import { loadPhotoReason, photoStateOf, saveStaffPhoto, squarePhoto } from './staff-photo.js'

const picture = () => sharp({ create: { width: 900, height: 600, channels: 3, background: '#345' } })
  .withExif({ IFD0: { Copyright: 'hidden words' } }).jpeg().toBuffer()

function dbWith(files = []) {
  const db = createFakeDb({ tables: { profiles: [{ id: 'me', avatar_url: 'before' }, { id: 'other', avatar_url: 'theirs' }], staff_setups: [{ profile_id: 'me', photo_state: 'ok', photo_at: null }] } })
  const bucket = {
    upload: vi.fn(async () => ({ error: null })),
    remove: vi.fn(async () => ({ error: null })),
    list: vi.fn(async () => ({ data: files.map((name) => ({ name })), error: null })),
    getPublicUrl: (path) => ({ data: { publicUrl: `https://files.example.test/${path}` } }),
  }
  db.storage = { from: () => bucket }
  return { db, bucket }
}

describe('squarePhoto', () => {
  it('draws a square again, without what was hidden in the file', async () => {
    const source = await picture()
    expect((await sharp(source).metadata()).exif).toBeTruthy()
    const meta = await sharp(await squarePhoto(source)).metadata()
    expect(meta).toMatchObject({ format: 'jpeg', width: 512, height: 512 })
    expect(meta.exif).toBeUndefined()
  })
  it('refuses what is not a photo', async () => {
    expect(await squarePhoto(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'))).toBeNull()
    expect(await squarePhoto(Buffer.from('hello'))).toBeNull()
  })
})

describe('saving and removing', () => {
  it('points their own profile at a new address and removes the old file', async () => {
    const { db, bucket } = dbWith(['old.jpg'])
    const r = await saveStaffPhoto(db, 'me', await picture())
    expect(r.ok).toBe(true)
    expect(db.tables.profiles.map((p) => p.avatar_url)).toEqual([r.url, 'theirs'])
    expect(bucket.remove).toHaveBeenCalledWith(['me/old.jpg'])
  })
  it('a failed upload leaves the photo they had', async () => {
    const { db, bucket } = dbWith()
    bucket.upload.mockResolvedValue({ error: { message: 'down' } })
    expect((await saveStaffPhoto(db, 'me', await picture())).ok).toBe(false)
    expect(db.tables.profiles[0].avatar_url).toBe('before')
  })
  it('a new photo has to be checked again, whatever was said of the last', async () => {
    const { db } = dbWith()
    expect(await loadPhotoReason(db, 'me')).toBeNull()
    await saveStaffPhoto(db, 'me', await picture())
    expect(db.tables.staff_setups[0].photo_state).toBe('waiting')
    expect(await loadPhotoReason(db, 'me')).toMatch(/not been checked/)
  })
  it('nobody who was here before setup is asked for one, and a failed read makes doors wait', async () => {
    const { db } = dbWith()
    expect(await loadPhotoReason(db, 'other')).toBeNull()
    const down = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'down' } }) }) }) }) }
    expect(await loadPhotoReason(down, 'me')).toMatch(/could not check/)
  })
})

describe('photoStateOf', () => {
  it('somebody who already works here owes a photo only once asked for one', () => {
    expect(photoStateOf({ here_before: true, asked_step: 'details', photo_state: null })).toBeUndefined()
    expect(photoStateOf({ here_before: true, asked_step: 'photo', photo_state: null })).toBeNull()
    expect(photoStateOf({ here_before: true, asked_step: 'details', photo_state: 'again' })).toBe('again')
    expect(photoStateOf({ here_before: false, photo_state: null })).toBeNull()
  })
})
