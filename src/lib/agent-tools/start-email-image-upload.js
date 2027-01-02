// MCPPHOTO.1 — `start_email_image_upload`: step one of an agent putting a
// picture in the studio's email library itself. It answers an address the
// agent PUTs the file to; the file is private until finish_email_image_upload
// has checked it (src/lib/email-photo-upload.js). Gate: Email AND Landing Page,
// the same rule as the CRM's own upload page.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { canUploadEmailImagesAt, EMAIL_IMAGE_TYPES } from '@/lib/email-image-upload'
import { HERO_MAX_BYTES, HERO_SIZE_ERROR } from '@/lib/event-hero-upload'
import { startEmailPhoto } from '@/lib/email-photo-upload'

export default defineTool({
  name: 'start_email_image_upload',
  title: 'Start email image upload',
  description: 'Use this to put a picture from the user\'s computer, or any file you can open, into an email yourself. '
    + 'It answers an address and a command: send the file there yourself (the user does nothing), then call '
    + 'finish_email_image_upload to get the url for the email\'s image block. PNG, JPEG or WebP, 10 MB at most; '
    + 'convert or shrink anything else first (an iPhone HEIC to JPEG). At least 1200px wide looks best. '
    + 'Library pictures are public on the web, so upload only the picture the user chose or asked you to choose, one at '
    + 'a time, never a whole folder. If you cannot open files or reach the internet, use request_email_image_upload. '
    + 'Needs the Email and Landing Page permissions.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio. The picture goes into this studio\'s library.'),
    content_type: z.enum(EMAIL_IMAGE_TYPES).describe('The file\'s type.'),
    size_bytes: z.number().int().positive().describe('The file\'s size in bytes.'),
  }),
  gate: (user, studioId) => canUploadEmailImagesAt(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio, nowMs } = ctx
    if (input.size_bytes > HERO_MAX_BYTES) throw new ToolRefusal('invalid_input', HERO_SIZE_ERROR)
    const { uploadId, url } = await startEmailPhoto(db, { studioId: studio.id, profileId: user.id, mime: input.content_type, nowMs })
    return {
      upload_id: uploadId,
      upload: { method: 'PUT', url, headers: { 'Content-Type': input.content_type } },
      command: `curl -sS --fail-with-body -X PUT -H 'Content-Type: ${input.content_type}' --data-binary '@FILE_PATH' '${url}'`,
      studio: { id: studio.id, name: studio.name },
      next: 'Send the file to upload.url (the command does it: replace FILE_PATH), then call finish_email_image_upload '
        + 'with this upload_id and the same studio. The address works for two hours.',
    }
  },
})
