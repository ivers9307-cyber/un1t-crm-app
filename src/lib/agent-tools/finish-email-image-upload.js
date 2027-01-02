// MCPPHOTO.1 — `finish_email_image_upload`: checks the file sent to
// start_email_image_upload's address, stores it in the studio's email library
// and answers its url. Same gate as the start; an upload can be finished only
// by the person who started it, at that studio.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { canUploadEmailImagesAt } from '@/lib/email-image-upload'
import { finishEmailPhoto, EMAIL_PHOTO_GOOD_WIDTH } from '@/lib/email-photo-upload'

export default defineTool({
  name: 'finish_email_image_upload',
  title: 'Finish email image upload',
  description: 'Call this after sending a file to the address start_email_image_upload gave. It checks the file is a '
    + 'picture, turns it upright, removes hidden camera data such as the location, shrinks it for email and adds it to '
    + 'the studio\'s image library. Use the url it returns in an image block of create_email_draft or '
    + 'update_email_draft. Needs the Email and Landing Page permissions.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('The same studio the upload was started for; omit for the default studio.'),
    upload_id: z.string().max(60).describe('The upload_id from start_email_image_upload.'),
  }),
  gate: (user, studioId) => canUploadEmailImagesAt(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const done = await finishEmailPhoto(db, { studioId: studio.id, profileId: user.id, uploadId: input.upload_id })
    if (!done.ok) throw new ToolRefusal('invalid_input', done.message)
    return {
      url: done.url,
      width: done.width,
      height: done.height,
      size_bytes: done.bytes,
      studio: { id: studio.id, name: studio.name },
      ...(done.width < EMAIL_PHOTO_GOOD_WIDTH
        ? { note: `This picture is ${done.width}px wide. Under ${EMAIL_PHOTO_GOOD_WIDTH}px it can look soft across the full width of an email: tell the user.` }
        : {}),
    }
  },
})
