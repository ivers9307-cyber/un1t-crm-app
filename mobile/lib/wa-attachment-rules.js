// MOBILE-INBOX.1 — the phone's copy of the WhatsApp attachment rules.
//
// The server owns these rules (src/lib/wa-outbound-attachment.js) and applies
// them twice, at sign and at send. The phone cannot import src/lib, so the
// limits and the staff-facing texts are mirrored here for ONE reason: to
// refuse a wrong or oversized file before any bytes leave the phone, in the
// words the server would use. The server still decides.
//
// A MIRROR, kept honest by tests/mobile-wa-attachment-parity.test.js, which
// imports this file and the server's and fails when a type, a limit or a
// sentence differs. Change the server file first, then this one.
//
// Pure: no React Native, no network, no `src/` import.

const MB = 1024 * 1024

export const WA_ATTACHMENT_RULES = Object.freeze({
  'image/jpeg': Object.freeze({ kind: 'image', ext: 'jpg', maxBytes: 5 * MB }),
  'image/png': Object.freeze({ kind: 'image', ext: 'png', maxBytes: 5 * MB }),
  'application/pdf': Object.freeze({ kind: 'document', ext: 'pdf', maxBytes: 16 * MB }),
})

// The sentences the phone can reach before or without the server. Each is the
// server's own, word for word.
export const WA_ATTACHMENT_TEXT = Object.freeze({
  type: 'Only a photo (JPEG or PNG) or a PDF can be sent.',
  empty: 'The file is empty. Pick it again.',
  imageTooBig: 'Photos can be at most 5 MB.',
  documentTooBig: 'PDFs can be at most 16 MB.',
  windowClosed: 'The 24-hour messaging window has closed, so files cannot be sent. Send an approved template instead.',
})

/** The send route's caption limit (its schema: `caption: z.string().max(1024)`). */
export const WA_CAPTION_MAX = 1024

/** The line under the sheet's title, the web composer's own sentence. */
export const WA_ATTACHMENT_HINT = 'Photos (JPEG or PNG) up to 5 MB, PDFs up to 16 MB.'

/**
 * File extension to type, for a picked file whose picker reported no type.
 * Only the types that can be sent: anything else resolves to nothing and is
 * refused with `WA_ATTACHMENT_TEXT.type`.
 */
export const WA_ATTACHMENT_EXT_MIME = Object.freeze({
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf',
})

const normaliseMime = (mime) => String(mime || '').split(';')[0].trim().toLowerCase()

/**
 * Judge a file whose type and size are known. The server's judgeWaAttachment,
 * line for line: { ok: true, contentType, kind, ext } or { ok: false, error }.
 *
 * @param {{ mime: string, size: number }} file
 */
export function judgeWaAttachment({ mime, size } = {}) {
  const contentType = normaliseMime(mime)
  const rule = WA_ATTACHMENT_RULES[contentType]
  if (!rule) return { ok: false, error: WA_ATTACHMENT_TEXT.type }
  const bytes = Number(size)
  if (!Number.isFinite(bytes) || bytes <= 0) return { ok: false, error: WA_ATTACHMENT_TEXT.empty }
  if (bytes > rule.maxBytes) {
    return { ok: false, error: rule.kind === 'image' ? WA_ATTACHMENT_TEXT.imageTooBig : WA_ATTACHMENT_TEXT.documentTooBig }
  }
  return { ok: true, contentType, kind: rule.kind, ext: rule.ext }
}

/**
 * Judge a file the moment it is picked. A picker does not always report a
 * size (0 or nothing), and an unknown size is not an empty file: the type is
 * judged now and the size when the bytes are read, in sendAttachment. A size
 * the picker did report is judged in full.
 *
 * @param {{ mime: string, size?: number }} file
 */
export function judgePickedWaAttachment({ mime, size } = {}) {
  const contentType = normaliseMime(mime)
  const rule = WA_ATTACHMENT_RULES[contentType]
  if (!rule) return { ok: false, error: WA_ATTACHMENT_TEXT.type }
  const bytes = Number(size)
  if (Number.isFinite(bytes) && bytes > 0) return judgeWaAttachment({ mime: contentType, size: bytes })
  return { ok: true, contentType, kind: rule.kind, ext: rule.ext }
}

// The extension of a path or URI, lower case, without a query string.
function extensionOf(path) {
  const m = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(String(path || ''))
  return m ? m[1].toLowerCase() : ''
}

/**
 * An expo-image-picker asset (camera or library) as the file the sheet holds.
 * The type is the picker's own word. When it gives none, the file it WROTE
 * says more than the name it reports: a photo re-encoded to JPEG can still
 * carry the original's name (IMG_1.HEIC), so the URI's extension is read
 * first and the name is the resolver's last resort.
 */
export function pickedPhoto(asset) {
  return {
    uri: asset?.uri,
    name: asset?.fileName || 'photo.jpg',
    mimeType: asset?.mimeType || WA_ATTACHMENT_EXT_MIME[extensionOf(asset?.uri)] || null,
    size: Number(asset?.fileSize) > 0 ? Number(asset.fileSize) : 0,
  }
}

/**
 * An expo-document-picker asset as the file the sheet holds. A file provider
 * that does not know a type says "application/octet-stream": that is no
 * answer, so the name decides (the resolver reads it when the type is null).
 */
export function pickedPdf(asset) {
  const declared = String(asset?.mimeType || '').trim().toLowerCase()
  return {
    uri: asset?.uri,
    name: asset?.name || 'document.pdf',
    mimeType: declared && declared !== 'application/octet-stream' ? declared : null,
    size: Number(asset?.size) > 0 ? Number(asset.size) : 0,
  }
}

/** "1.2 MB" / "340 KB", as the web composer writes it. Nothing for an unknown size. */
export function attachmentSizeLabel(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return ''
  return n >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

/** The Send button's words while sendAttachment works through its steps. */
export const WA_ATTACHMENT_STAGE_LABEL = Object.freeze({
  preparing: 'Preparing…',
  uploading: 'Uploading…',
  sending: 'Sending…',
})

export function attachmentSendLabel(stage) {
  return WA_ATTACHMENT_STAGE_LABEL[stage] || 'Send'
}
