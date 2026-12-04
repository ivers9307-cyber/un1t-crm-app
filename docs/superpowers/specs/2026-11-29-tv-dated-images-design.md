# TV dated images and short cast address: design

Date: 29 November 2026. Working ticket name: TVDATE.1.

## Intent and why

Studio staff put images on the lobby and floor TVs through a UniFi Cast Pro that is pointed, once, at a CRM page (`/tv/cast/<token>`). Three things make that clumsy today:

1. The address is long (a UUID), which is awkward to get into the Cast Pro.
2. The phone screen leads with templates, which nobody uses. Staff only upload images.
3. An image can only be pushed "now". HYROX runs twice a week with a new workout each session, so someone has to remember to push the right image on the day.

Richard wants a shorter address, an image-first phone flow, and the ability to load several images in advance against dates, so each one appears on its day without anyone touching it.

UniFi Connect has no usable API (probed 29 November 2026; the cloud connector answers 403 for Connect). UniFi's own scheduler decides *when* a screen shows the web page. The CRM therefore only has to decide *which image belongs to today*.

## Goals

- A TV can hold a list of dated images. On a given date, in the studio's own timezone, the cast page shows that date's image all day.
- Several dates can be queued for one TV.
- Each TV has a short address that can be typed by hand.
- On the phone, pushing is "pick an image, then Now or a date".

## Non-goals

- No start or end times, and no tie to a class on the timetable. Richard ruled both out: UniFi schedules the screen.
- No rotation of several images on one day.
- No "send to all TVs at once".
- No control of the Cast Pro itself (power, source, volume).
- No change to `/tv/live` (the heart-rate board) or to the Android screen-plan boxes, beyond what they inherit from showing a `/tv/cast` page.
- Templates are not deleted. They stay on the CRM web page.

## Anti-goals

- A TV must never go blank or show a broken image because of this work. Any failure to read the schedule falls back to today's behaviour (last pushed content, then idle), with a loud server log.
- An existing long cast address already typed into a Cast Pro must keep working unchanged.

## Constraints (from the repo's rules)

- `/api` routes run on the service role, so every query is scoped in code; detail routes answer 404, never 403. New routes use `withAuth`.
- A new `public` table is closed to client sessions. All writes go through service-role routes. The existing TV tables are already closed this way (migrations 671 and 685); follow them.
- A new column on `tv_displays` needs an explicit grant decision, in line with migration 685.
- "Today" is worked out only through `@/lib/location-time` (or `shared/zoned-time`), from `locations.timezone`. No `'Europe/Dublin'` literal. The feed route already resolves the studio's zone with `boardZoneForLocation`.
- Mobile cannot import `src/lib`; shared logic goes in `shared/`. A change under a mobile bundle path publishes an OTA to every phone on merge.
- Uploads keep using the existing TV upload path (`src/lib/tv-upload.js`, `uploadTvImage` on mobile). No new bucket.
- Migrations are forward-only and applied before the code deploys; run the security advisor after the DDL. Check the next free migration number against a fresh `origin/main`.
- The public allowlist in `src/proxy.js` already covers `/tv/`. Confirm a new `/tv/<code>` page is covered there and on the other three allowlists the rules name.

## Approaches considered

**A. Work out what is due when the TV asks (chosen).** Dated images are rows with a date. The feed the cast page polls answers: today's dated image if there is one, otherwise whatever was last pushed, otherwise idle. Nothing runs on a timer. The day's image appears at local midnight on the next poll and falls away the same way.

**B. A timer job swaps the content.** A cron copies a dated image into `tv_content` in the morning and removes it at night. It reuses today's push mechanism but needs a new cron and heartbeat, has to remember what was on before, and would fight the HYROX board job (`publish-hyrox-board`), which writes and deletes the same `tv_content` row.

**C. Tie the image to a class.** Pick a class from the timetable instead of a date. Rejected by Richard: not needed, because UniFi schedules the screen.

Richard picked A, with a date only ("just a date and it's on all day").

## The design

### 1. Dated images

New table, for example `tv_scheduled_content`:

- `id`, `tv_display_id` (FK to `tv_displays`, cascade delete), `show_on DATE`, `source_ref` (a path in the `tv-content` bucket; dated images are uploads only), `label`, `created_by`, `created_at`, `updated_at`, and the "overridden" stamp described under Precedence.
- Unique on (`tv_display_id`, `show_on`): one image per TV per day. Scheduling a second image for the same date replaces the first (builder's call how: upsert).
- RLS on, closed to client sessions, written only through routes.

Feed (`src/app/api/public/tv/[token]/content/route.js`): after resolving the display and the studio's zone, look up the row for today's date in that zone. If found, it is the content, in the same response shape as a pushed `storage`/`url` image. If not found, behave exactly as today.

**Precedence: the last thing a person did wins** (Richard's decision, 29 November 2026).

- Today's dated image shows from local midnight.
- If a person pushes or clears by hand that day, their action takes over until the day ends. This covers every manual control: Clear and Push on the phone and the web (photo, link or web template), and a coach's manual HYROX board push (`/api/hyrox/sessions/[id]/push`). After a manual push the TV shows the pushed content; after a Clear it shows idle.
- If a person then schedules or replaces today's dated image, that newer action wins again.
- The automatic HYROX board job (`publish-hyrox-board`) is not a person. It never beats a dated image. It keeps writing `tv_content` underneath as it does today, and its content shows only when no dated image is in force.

One way to build this (builder may choose another that gives the same behaviour): the dated row carries an "overridden" stamp. Every manual push or clear for a TV stamps today's dated row for that TV, if there is one; adding or replacing today's dated image clears the stamp. The feed shows today's dated row only when it is not stamped, and otherwise behaves exactly as it does now. Because Clear deletes the `tv_content` row and leaves no timestamp behind, comparing timestamps alone is not enough.

No warning prompts are needed: every button does what it says.

The cast page re-renders only when `content.pushed_at` changes, and uses it to bust the image cache. A dated image must therefore carry a `pushed_at` that differs from the previous content's and changes if the row is replaced (the row's `updated_at` does this). Add a field saying the content came from the schedule, so the admin screens can label it.

If the schedule lookup errors, log it loudly and fall through to the existing behaviour.

### 2. Managing the list

Routes under the existing admin TV API (same auth and scoping as `src/app/api/admin/tv-displays/[id]/content/route.js`, which uses `withAuth` plus `loadTvDisplayForUser`):

- list a TV's upcoming dated images (today and later, ordered by date);
- add or replace one for a date (image reference plus date; reject a date before today in the studio's zone);
- remove one.

Validate with Zod schemas in `src/lib/schemas.js` (`uuidLike`, not `z.string().uuid()`).

Both admin surfaces get the list:

- phone: `mobile/app/(staff)/tv/index.jsx`, `mobile/lib/tv-api.js`, `mobile/components/TvPushModal`;
- web: `src/app/(operations)/tv-displays/TVAdmin.jsx`.

Per TV, the card shows what is on now (and whether it is today's dated image or a manual push) and a "Coming up" list:

```
Hatch Studio TV                      [Push image]
On now:  hyrox-week-9a.png  (scheduled for today)
Coming up
  Thu 4 Dec    hyrox-week-9b.png    ✕
  Tue 9 Dec    hyrox-week-10a.png   ✕
```

### 3. Image-first phone flow

"Push image" opens: choose or take an image, then a single choice between **Now** (today's existing push) and **On a date** (date picker). No template step.

The Templates section and the template option in the push modal come off the phone screen. Template code in `mobile/lib/tv-api.js` and the template components may stay in the bundle if removing them is not trivial; they must simply not be reachable. The web page keeps templates as they are.

"Now" keeps both of today's ways to supply an image, a photo and a pasted image link, so nothing that works today is removed. "On a date" is upload-only, on the phone and on the web; the new table therefore only needs the `storage` source type.

If "Now" is used on a day that already has a dated image, the push takes over for the rest of that day (see Precedence). The "On now" line on the card shows which is in force.

### 4. Short address

- New column on `tv_displays`: a short code, unique across all TVs, generated by the server when a TV is registered and backfilled for existing TVs. Six characters from an unambiguous uppercase set (no 0/O, 1/I/L).
- New public page `/tv/<code>` that resolves the code to the display and renders the same cast display as `/tv/cast/<token>`. `cast` and `live` are existing static segments and must not be issued as codes.
- `/tv/cast/<token>` keeps working. The admin screens show the short address as the one to use, in large text that is easy to read off and type; the long one is no longer shown on the phone.
- A short code is easier to guess than a UUID. The page it opens is read-only and shows only what is already on a public screen. Keep the feed's existing per-token-and-IP rate limit and apply an equivalent limit to code lookups, before the lookup, so guessing is capped.
- `?kiosk=1` and rotation behave on the short address as they do on the long one.

## Decisions made by the designer (Richard to check)

1. One image per TV per day; a second upload for the same date replaces the first.
2. Scheduling for a date is upload-only; pasting an image link stays for "Now".
3. The day runs midnight to midnight in the studio's own timezone.
4. Past dated images drop out of the list. Their rows and files are left in place; cleanup is not part of this work.
5. Short codes are random six-character codes, not chosen names, and existing TVs get one automatically.
6. The web TV page gets the dated list too, not only the phone.
7. The "Coming up" list shows a thumbnail of each image, since phone photo filenames say nothing.
8. A typed short code is accepted in either case.
9. Guessing of short codes is rate-limited per IP address (a per-code limit would not cap guessing).
10. When today's dated image is added, replaced, removed or overridden, the linked Android screen boxes are "rung" to reload, as a manual push does today, so they do not wait for their 60-second poll.

## Left to the builder

- Table and column names, migration number, and the exact grant statements.
- Whether the short page passes the token to the existing client component or the feed learns to accept a code.
- How the date picker is built on mobile without adding a native module (a new native module would need a store build, not an OTA).
- Test coverage: the feed's precedence and day boundary across a timezone edge (use `createFakeDb` and a fake clock inside `act()` where a component is involved), the routes' scoping and 404s, code generation and reserved words, and a `role-access` case for the new table.
- The changelog entry and the PR split, if the work is better shipped as more than one PR (for example: schema and feed first, then the two admin screens).
