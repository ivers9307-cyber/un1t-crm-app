// MOBILE-INBOX.1 — the phone's side of the WhatsApp attachment rules: what a
// picked file becomes, and what is refused the moment it is picked. That the
// limits and sentences are the SERVER's is a different test, which can import
// both files: tests/mobile-wa-attachment-parity.test.js.

import { describe, it, expect } from 'vitest'
import {
  WA_ATTACHMENT_RULES, WA_ATTACHMENT_TEXT, WA_ATTACHMENT_EXT_MIME, WA_ATTACHMENT_HINT, WA_CAPTION_MAX,
  judgeWaAttachment, judgePickedWaAttachment, pickedPhoto, pickedPdf,
  attachmentSizeLabel, attachmentSendLabel,
} from './wa-attachment-rules'

const MB = 1024 * 1024

describe('judgeWaAttachment', () => {
  it('takes a JPEG or PNG up to 5 MB and a PDF up to 16 MB, to the byte', () => {
    expect(judgeWaAttachment({ mime: 'image/jpeg', size: 5 * MB })).toEqual({ ok: true, contentType: 'image/jpeg', kind: 'image', ext: 'jpg' })
    expect(judgeWaAttachment({ mime: 'image/png', size: 1 })).toEqual({ ok: true, contentType: 'image/png', kind: 'image', ext: 'png' })
    expect(judgeWaAttachment({ mime: 'application/pdf', size: 16 * MB })).toEqual({ ok: true, contentType: 'application/pdf', kind: 'document', ext: 'pdf' })
    expect(judgeWaAttachment({ mime: 'image/jpeg', size: 5 * MB + 1 })).toEqual({ ok: false, error: WA_ATTACHMENT_TEXT.imageTooBig })
    expect(judgeWaAttachment({ mime: 'application/pdf', size: 16 * MB + 1 })).toEqual({ ok: false, error: WA_ATTACHMENT_TEXT.documentTooBig })
  })

  it('refuses every other type, a HEIC and a voice note included', () => {
    for (const mime of ['image/heic', 'image/heif', 'image/webp', 'audio/ogg', 'audio/mp4', 'video/mp4', '', null, undefined]) {
      expect(judgeWaAttachment({ mime, size: 1024 })).toEqual({ ok: false, error: WA_ATTACHMENT_TEXT.type })
    }
  })

  it('reads a type whatever its case or parameters, and calls a sizeless file empty', () => {
    expect(judgeWaAttachment({ mime: ' Image/JPEG; charset=binary ', size: 10 }).ok).toBe(true)
    for (const size of [0, -1, NaN, undefined, null, 'abc']) {
      expect(judgeWaAttachment({ mime: 'image/png', size })).toEqual({ ok: false, error: WA_ATTACHMENT_TEXT.empty })
    }
    expect(judgeWaAttachment()).toEqual({ ok: false, error: WA_ATTACHMENT_TEXT.type })
  })
})

describe('judgePickedWaAttachment (the moment a file is picked)', () => {
  it('an unknown size is not an empty file: the type passes and the size waits for the bytes', () => {
    for (const size of [0, undefined, null, NaN]) {
      expect(judgePickedWaAttachment({ mime: 'image/jpeg', size })).toEqual({ ok: true, contentType: 'image/jpeg', kind: 'image', ext: 'jpg' })
    }
  })

  it('a size the picker reported is judged in full', () => {
    expect(judgePickedWaAttachment({ mime: 'image/png', size: 5 * MB + 1 })).toEqual({ ok: false, error: WA_ATTACHMENT_TEXT.imageTooBig })
    expect(judgePickedWaAttachment({ mime: 'application/pdf', size: 16 * MB + 1 })).toEqual({ ok: false, error: WA_ATTACHMENT_TEXT.documentTooBig })
    expect(judgePickedWaAttachment({ mime: 'application/pdf', size: 6 * MB }).ok).toBe(true)
  })

  it('a wrong type is refused whatever its size', () => {
    expect(judgePickedWaAttachment({ mime: 'image/heic', size: 0 })).toEqual({ ok: false, error: WA_ATTACHMENT_TEXT.type })
    expect(judgePickedWaAttachment({ mime: '', size: 100 })).toEqual({ ok: false, error: WA_ATTACHMENT_TEXT.type })
    expect(judgePickedWaAttachment()).toEqual({ ok: false, error: WA_ATTACHMENT_TEXT.type })
  })
})

describe('the picked file', () => {
  it('a photo keeps the picker\'s own type and a size only when one was given', () => {
    expect(pickedPhoto({ uri: 'file:///a.jpg', fileName: 'IMG_1.HEIC', mimeType: 'image/jpeg', fileSize: 2048 }))
      .toEqual({ uri: 'file:///a.jpg', name: 'IMG_1.HEIC', mimeType: 'image/jpeg', size: 2048 })
    // The picker's word wins even over the file it wrote: a HEIC is a HEIC.
    expect(pickedPhoto({ uri: 'file:///c.jpg', fileName: 'c.jpg', mimeType: 'image/heic' }).mimeType).toBe('image/heic')
  })

  it('with no type from the picker, the file it wrote decides before the name it reports', () => {
    // Re-encoded to JPEG, still carrying the original's name.
    expect(pickedPhoto({ uri: 'file:///cache/ImagePicker/9f.JPG?x=1', fileName: 'IMG_1.HEIC' }).mimeType).toBe('image/jpeg')
    expect(pickedPhoto({ uri: 'file:///cache/ImagePicker/9f.png', fileName: 'IMG_1.HEIC' }).mimeType).toBe('image/png')
    // The file itself is a HEIC: no type, and the name (HEIC too) refuses it later.
    expect(pickedPhoto({ uri: 'file:///cache/9f.heic', fileName: 'IMG_1.HEIC' }).mimeType).toBeNull()
    // Nothing known at all: a .jpg name, which is what the camera writes.
    expect(pickedPhoto({ uri: 'file:///b' })).toEqual({ uri: 'file:///b', name: 'photo.jpg', mimeType: null, size: 0 })
    expect(pickedPhoto()).toEqual({ uri: undefined, name: 'photo.jpg', mimeType: null, size: 0 })
  })

  it('a PDF keeps its own name, the one WhatsApp shows on the document', () => {
    expect(pickedPdf({ uri: 'file:///t.pdf', name: 'Timetable.pdf', mimeType: 'application/pdf', size: 4096 }))
      .toEqual({ uri: 'file:///t.pdf', name: 'Timetable.pdf', mimeType: 'application/pdf', size: 4096 })
  })

  it('a document with no real type is left to its name, never assumed to be a PDF', () => {
    // "octet-stream" is a provider saying it does not know.
    expect(pickedPdf({ uri: 'content://x/1', name: 'Timetable.pdf', mimeType: 'application/octet-stream' }).mimeType).toBeNull()
    expect(pickedPdf({ uri: 'content://x/2', name: 'Scan' }).mimeType).toBeNull()
    expect(pickedPdf({ uri: 'file:///u' })).toEqual({ uri: 'file:///u', name: 'document.pdf', mimeType: null, size: 0 })
    // A type the picker did give is kept, to be refused if it cannot be sent.
    expect(pickedPdf({ uri: 'file:///d.docx', name: 'd.docx', mimeType: 'Application/MSWord' }).mimeType).toBe('application/msword')
  })
})

describe('the sheet\'s words', () => {
  it('names only the extensions of types that can be sent', () => {
    expect(WA_ATTACHMENT_EXT_MIME).toEqual({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' })
    for (const mime of Object.values(WA_ATTACHMENT_EXT_MIME)) expect(WA_ATTACHMENT_RULES[mime]).toBeTruthy()
  })

  it('the hint states the limits the rules hold', () => {
    const image = WA_ATTACHMENT_RULES['image/jpeg'].maxBytes / MB
    const pdf = WA_ATTACHMENT_RULES['application/pdf'].maxBytes / MB
    expect(WA_ATTACHMENT_HINT).toBe(`Photos (JPEG or PNG) up to ${image} MB, PDFs up to ${pdf} MB.`)
    expect(WA_CAPTION_MAX).toBe(1024)
  })

  it('writes a size as the web composer does, and nothing for an unknown one', () => {
    expect(attachmentSizeLabel(2.34 * MB)).toBe('2.3 MB')
    expect(attachmentSizeLabel(MB)).toBe('1.0 MB')
    expect(attachmentSizeLabel(340 * 1024)).toBe('340 KB')
    expect(attachmentSizeLabel(10)).toBe('1 KB')
    for (const size of [0, undefined, null, NaN, -5]) expect(attachmentSizeLabel(size)).toBe('')
  })

  it('the Send button says which step is running', () => {
    expect(['idle', 'preparing', 'uploading', 'sending'].map(attachmentSendLabel))
      .toEqual(['Send', 'Preparing…', 'Uploading…', 'Sending…'])
  })
})
