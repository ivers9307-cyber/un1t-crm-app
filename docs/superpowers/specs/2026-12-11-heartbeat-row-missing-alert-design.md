# HBROW.1 — the stale-job watchdog names a cron with no heartbeat row

**Why (11 Dec 2026):** a cron whose `cron_heartbeats` row is missing is invisible to the stale-job watchdog and to the health check. `stampHeartbeat()` only updates, so the stamp matches nothing and leaves a log warning that Vercel keeps for one day. It has happened twice. In July 2026 four crons had no seed migration at all (CRON-HB-AUDIT.1, mig 406). From 19 Oct 2026 `mia-purchase-intents` ran every 5 minutes with no row, because mig 755 was written but never applied. Only a check against the live table catches both.

## Design (approved by Richard, 11 Dec 2026)
- **A list in the code** of every row name the crons stamp: `STAMPED_HEARTBEATS` in `src/lib/stamped-heartbeats.js`, 115 names today.
- **A test keeps the list in step** (`tests/stamped-heartbeats.test.js`). It reads every name `src/` stamps: `defineCron({ heartbeat })`, an arm's `{ heartbeat }` and a direct `stampHeartbeat()`. A constant is resolved in its own file or in the module it is imported from, and a shape the test cannot read fails it. The test fails when the code stamps a name that is not on the list, or the list keeps a name that nothing stamps. `ad-insights-backfill` and `health-check` never stamp (`stamp: false`, not scheduled), so they stay off the list, and the test fails if either is ever put in `vercel.json`.
- **The stale-job watchdog compares** the list with the rows it already reads every 15 minutes (`cron_health`). A listed name with no row is missing.
- **The alert** is the daily 08:00 Dublin digest (one claim a day, as now), sent while anything is stale or missing. It names each job with no row and says its seed migration needs applying. One `error_events` row per missing name (`route_type: 'cron_unseeded'`) lets Sentinel's error watcher see it too. It is not sent at the first tick that sees a gap: a row seeded just after a deploy (as 755 and the arm rows are meant to be) would otherwise raise a false alarm in that window.
- **Unchanged:** `stampHeartbeat()` still never creates a row, so a mistyped name cannot make one. The health-check endpoint, Sentinel's cron-health check and the Admin → Health card are as they were.

## Approaches
- **Chosen: a list in the code, compared with live by the watchdog.** It catches a seed never written, a seed never applied, and a cron that fails before it ever stamps. No database change.
- **A test alone:** it cannot see live, so it misses a seed that was written but not applied (the 755 case).
- **Record each failed stamp** in a new table the watchdog reads: it needs a migration, and it misses a cron that fails before it stamps.
- **Let the stamp create its own row:** ruled out, because a mistyped name would create a row that nothing stamps.

## Out of scope
Showing missing rows on Admin → Health; making the health check answer 503 for them; applying mig 755 (Richard's call, asked separately).
