// MCPWRITES.2 — `request_email_image_upload`: a picture that is not in the
// studio's library yet, when the agent cannot send the file itself (a chat
// with no file access; otherwise start_email_image_upload, MCPPHOTO.1). It
// returns a link to a signed-in CRM page (src/app/communications/email-images/
// upload) where the PERSON drops the file; it lands in the studio's library
// through the CRM's own upload route and its checks, and list_email_images
// then returns it. The tool takes no file and returns none.
// Gate: Email AND Landing Page at the studio (canUploadEmailImagesAt): the
// email picture library is the landing-page media folder, and this is never
// wider than who can use that library today.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { getAppUrl } from '@/lib/app-url'
import { canUploadEmailImagesAt, emailImageUploadHref } from '@/lib/email-image-upload'

export default defineTool({
  name: 'request_email_image_upload',
  title: 'Request email image upload',
  description: 'The fallback for a picture that is not in list_email_images yet, only when you cannot open the file or '
    + 'reach the internet yourself; if you can, use start_email_image_upload and the user does nothing. This returns a '
    + 'link to a page in the CRM: give the user the link, they sign in, drop the picture there (PNG, JPEG or WebP) from '
    + 'their computer or phone, and tell you when it is done. Then call list_email_images again to get the new '
    + 'picture\'s url. Needs the Email and Landing Page permissions.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio. The picture goes into this studio\'s library.'),
  }),
  gate: (user, studioId) => canUploadEmailImagesAt(user, studioId),
  run: async (_input, ctx) => {
    const { studio } = ctx
    return {
      upload_url: `${getAppUrl()}${emailImageUploadHref(studio.id)}`,
      studio: { id: studio.id, name: studio.name },
      next: 'Give the user this link. When they say the picture is uploaded, call list_email_images to find it.',
    }
  },
})
