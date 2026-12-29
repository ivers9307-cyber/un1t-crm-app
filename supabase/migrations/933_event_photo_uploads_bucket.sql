-- EVENTFORM.APP — where the staff app puts an event's photo first.
--
-- A photo from a phone goes straight to Storage. It must not land in the public
-- 'branding' bucket before anyone has looked at it, so it lands here: private,
-- photos only, 10 MB at most. POST /api/events/[id]/hero with { path } checks
-- the bytes, writes the event's photo to 'branding' and removes the upload
-- (src/lib/event-hero-upload.js).
--
-- No storage.objects policy admits this bucket, so no client session can read
-- or write it; the phone uploads with a token the server mints.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-photo-uploads', 'event-photo-uploads', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
