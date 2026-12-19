// MOBILE-INBOX.1 — the phone's copy of the WhatsApp attachment rules is the
// server's.
//
// The phone cannot import src/lib, so mobile/lib/wa-attachment-rules.js holds
// its own copy of the types, the limits and the staff-facing sentences, used
// to refuse a wrong file before any bytes leave the phone. A copy drifts: the
// day the server takes a 10 MB photo and the phone still says "at most 5 MB",
// staff are refused a file the web inbox sends. This test imports BOTH files
// and fails on any difference. Change the server file, then the phone's.
//
// It also pins the few facts about the thread screen and its sheet that no
// component test can reach (vitest runs nothing under mobile/app or
// mobile/components). A floor, not proof; a handset is the rest.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as server from '@/lib/wa-outbound-attachment'
import * as phone from '../mobile/lib/wa-attachment-rules.js'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8')
const MB = 1024 * 1024

describe('the rules', () => {
  it('lists the same types, each with the same kind, extension and limit', () => {
    expect(JSON.parse(JSON.stringify(phone.WA_ATTACHMENT_RULES))).toEqual(JSON.parse(JSON.stringify(server.WA_ATTACHMENT_RULES)))
    expect(Object.keys(phone.WA_ATTACHMENT_RULES)).toEqual(Object.keys(server.WA_ATTACHMENT_RULES))
  })

  it('every sentence the phone holds is the server\'s, word for word', () => {
    const keys = Object.keys(phone.WA_ATTACHMENT_TEXT)
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) {
      expect(server.WA_ATTACHMENT_TEXT[key], `the server has no "${key}" sentence`).toBeTypeOf('string')
      expect(phone.WA_ATTACHMENT_TEXT[key], key).toBe(server.WA_ATTACHMENT_TEXT[key])
    }
  })

  it('holds every sentence the server\'s judge can answer with', () => {
    // judgeWaAttachment answers with one of these four; the phone must be able
    // to say each of them without the server.
    for (const key of ['type', 'empty', 'imageTooBig', 'documentTooBig']) {
      expect(phone.WA_ATTACHMENT_TEXT[key], key).toBe(server.WA_ATTACHMENT_TEXT[key])
    }
  })

  it('judges every file exactly as the server does', () => {
    const mimes = [
      ...Object.keys(server.WA_ATTACHMENT_RULES),
      'IMAGE/JPEG', 'image/jpeg; charset=binary', ' image/png ', 'image/jpg',
      'image/heic', 'image/heif', 'image/webp', 'image/gif',
      'audio/ogg', 'audio/mp4', 'video/mp4', 'application/octet-stream', 'text/plain', '', null, undefined,
    ]
    const sizes = [
      undefined, null, NaN, 'abc', -1, 0, 1, 1024,
      5 * MB - 1, 5 * MB, 5 * MB + 1, 10 * MB,
      16 * MB - 1, 16 * MB, 16 * MB + 1, 100 * MB,
    ]
    let compared = 0
    for (const mime of mimes) {
      for (const size of sizes) {
        expect(phone.judgeWaAttachment({ mime, size }), `${mime} @ ${size}`).toEqual(server.judgeWaAttachment({ mime, size }))
        compared += 1
      }
    }
    expect(compared).toBe(mimes.length * sizes.length)
    expect(phone.judgeWaAttachment()).toEqual(server.judgeWaAttachment())
  })

  it('a picked file with a known size gets the server\'s verdict; without one, only the type is judged', () => {
    for (const mime of Object.keys(server.WA_ATTACHMENT_RULES)) {
      for (const size of [1, 5 * MB, 5 * MB + 1, 16 * MB, 16 * MB + 1]) {
        expect(phone.judgePickedWaAttachment({ mime, size })).toEqual(server.judgeWaAttachment({ mime, size }))
      }
      expect(phone.judgePickedWaAttachment({ mime, size: 0 }).ok).toBe(true)
    }
    expect(phone.judgePickedWaAttachment({ mime: 'image/heic', size: 0 })).toEqual(server.judgeWaAttachment({ mime: 'image/heic', size: 1 }))
  })

  it('offers the picker only extensions the server\'s rules mint a slot for', () => {
    const serverExts = new Set(Object.values(server.WA_ATTACHMENT_RULES).map((r) => r.ext))
    for (const [ext, mime] of Object.entries(phone.WA_ATTACHMENT_EXT_MIME)) {
      expect(server.WA_ATTACHMENT_RULES[mime], `${ext} → ${mime}`).toBeTruthy()
      if (ext !== 'jpeg') expect(serverExts.has(ext), ext).toBe(true)
    }
    for (const ext of serverExts) expect(phone.WA_ATTACHMENT_EXT_MIME[ext], ext).toBeTruthy()
  })

  it('the hint and the caption limit are the web composer\'s and the send route\'s', () => {
    expect(read('src/components/inbox/WAAttachmentComposer.jsx')).toContain(phone.WA_ATTACHMENT_HINT)
    expect(read('src/components/inbox/WAAttachmentComposer.jsx')).toContain(`const CAPTION_MAX = ${phone.WA_CAPTION_MAX}`)
    expect(read('src/app/api/whatsapp/conversations/[id]/send/route.js')).toContain(`caption: z.string().max(${phone.WA_CAPTION_MAX})`)
  })
})

describe('the phone module', () => {
  it('imports nothing: mobile cannot reach src/, and the rules need no runtime', () => {
    const code = stripComments(read('mobile/lib/wa-attachment-rules.js'))
    expect(code).not.toMatch(/\bimport\b/)
    expect(code).not.toMatch(/\brequire\(/)
  })

  it('the lib that sends takes its rules from it, and its bucket from shared/', () => {
    const code = stripComments(read('mobile/lib/whatsapp-api.js'))
    expect(code).toMatch(/from '\.\/wa-attachment-rules'/)
    expect(code).toMatch(/import \{ WHATSAPP_MEDIA_BUCKET \} from 'shared\/whatsapp-media'/)
    expect(code).not.toMatch(/['"]whatsapp-media['"]/) // never the bucket's name typed again
    expect(code).not.toMatch(/from ['"][^'"]*src\//)
  })
})

describe('the thread screen and its sheet', () => {
  const screen = stripComments(read('mobile/app/(staff)/whatsapp/[conversationId].jsx'))
  const sheet = stripComments(read('mobile/components/WAAttachmentSheet.jsx'))

  it('the paperclip shows only while the 24-hour window is open', () => {
    expect(screen).toMatch(/\{windowOpen && \(\s*<Pressable\s+onPress=\{\(\) => setShowAttach\(true\)\}/)
    expect(screen).toContain('accessibilityLabel="Attach a photo or PDF"')
  })

  it('the sheet sends at the conversation\'s studio, and the screen reloads the thread after', () => {
    expect(screen).toMatch(/<WAAttachmentSheet\s+conversationId=\{conversationId\}\s+locationId=\{locationId\}/)
    expect(screen).toMatch(/function attachmentSent\(res\) \{[\s\S]*?sendWarningsNotice\(res\)[\s\S]*?refresh\(\)\s*\}/)
    expect(screen).toMatch(/function attachmentUnconfirmed\(res\) \{[\s\S]*?refresh\(\)\s*\}/)
    expect(sheet).toMatch(/sendAttachment\(conversationId, \{ file, caption, onStage: setStage \}, locationId\)/)
  })

  it('offers the three ways to pick, and asks the picker for a re-encoded JPEG', () => {
    for (const label of ['Take photo', 'Choose photo', 'Choose PDF']) expect(sheet).toContain(`label="${label}"`)
    // quality < 1 is what makes expo-image-picker re-encode an iPhone HEIC.
    expect(sheet.match(/quality: 0\.7/g)?.length).toBe(2)
    expect(sheet).toContain("type: 'application/pdf'")
    expect(sheet).toContain('requestCameraPermissionsAsync')
    expect(sheet).toContain('requestMediaLibraryPermissionsAsync')
  })

  it('refuses a wrong file when it is picked, with the shared judge', () => {
    expect(sheet).toMatch(/judgePickedWaAttachment\(\{\s*mime: resolveWaAttachmentMime\(picked\.name, picked\.mimeType\),\s*size: picked\.size,?\s*\}\)/)
  })

  it('a double tap cannot send twice: the send runs inside the in-flight guard', () => {
    expect(sheet).toMatch(/const guard = useRef\(createInFlightGuard\(\)\)/)
    expect(sheet).toMatch(/function send\(\) \{\s*guard\.current\.run\(async \(\) => \{/)
    // One call site, and it is the guarded one.
    expect(sheet.match(/sendAttachment\(/g)?.length).toBe(1)
  })

  it('a send with no answer is handed to the screen, never shown as a failure to retry', () => {
    expect(sheet).toMatch(/if \(res\?\.unconfirmed\) \{ onUnconfirmed\?\.\(res\); return \}/)
  })

  it('records no voice note: nothing in the app can, and the server takes none', () => {
    for (const code of [screen, sheet]) expect(code).not.toMatch(/expo-av|expo-audio|Audio\.Recording/)
    expect(Object.keys(server.WA_ATTACHMENT_RULES).some((mime) => mime.startsWith('audio/'))).toBe(false)
  })
})
