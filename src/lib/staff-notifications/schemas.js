// NOTIFCENTRE.1 — what the notification routes accept.
import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { MESSAGE_TITLE_MAX, MESSAGE_BODY_MAX } from '@shared/staff-notifications'

const instant = z.string().max(40).refine((v) => /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v)), 'Use a full date and time')

/** ?before= as given; null for the first page, undefined when it is not a time. */
export function readBefore(request) {
  const before = new URL(request.url).searchParams.get('before')
  if (!before) return null
  return instant.safeParse(before).success ? before : undefined
}

export const MarkReadSchema = z.union([
  z.object({ id: uuidLike }).strict(),
  z.object({ key: z.string().regex(/^[a-z0-9:-]{8,80}$/) }).strict(),
  z.object({ up_to: instant }).strict(),
])

// One line, and no invisible characters that could hide what is being sent.
const HIDDEN = /[\u0000-\u0009\u000B-\u001F\u007F\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/g
const words = (max, clean) => z.string().transform(clean).pipe(z.string().min(1, 'Write something first.').max(max, `Keep it to ${max} characters.`))

export const SendMessageSchema = z.object({
  location_id: uuidLike,
  audience: z.enum(['one', 'everyone']),
  profile_id: uuidLike.optional(),
  title: words(MESSAGE_TITLE_MAX, (v) => v.replace(/\s+/g, ' ').replace(HIDDEN, '').trim()),
  body: words(MESSAGE_BODY_MAX, (v) => v.replace(/\r\n?/g, '\n').replace(HIDDEN, '').trim()),
  client_key: uuidLike, // made once per written message: a second press sends nothing new
}).refine((v) => v.audience === 'everyone' || v.profile_id, { path: ['profile_id'], message: 'Choose who gets it.' })
