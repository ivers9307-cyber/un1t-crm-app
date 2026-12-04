// INTEG-A2 — connections-registry dual-read accessor.
//
// channel_connections (migs 230 + 411) is becoming the single
// per-location registry for provider connections. Mig 419 backfilled
// it from today's legacy storage; this module is the ONE seam through
// which read paths resolve a provider's config during the migration:
//
//   registry row (active, per location+platform)  → wins when present
//   legacy location fields                        → fallback otherwise
//
// Legacy ⇄ registry mapping (must stay in lockstep with mig 419):
//
//   glofox         settings.glofox.branch_id      ⇄ external_account_id
//                  settings.glofox.api_key        ⇄ access_token
//                  settings.glofox.webhook_secret ⇄ app_secret
//                  everything else                ⇄ config
//   unifi          settings.unifi.api_token       ⇄ access_token
//                  everything else                ⇄ config
//   sensibo        sensibo_api_key                ⇄ access_token
//                  sensibo_pod_id                 ⇄ config.pod_id
//   thinq          thinq_pat                      ⇄ access_token
//                  thinq_client_id                ⇄ config.client_id
//                  thinq_country_code             ⇄ config.country_code
//   bca            bca_config                     ⇄ config
//
// Design notes:
//   - Reads are FAIL-OPEN to legacy: a registry error falls back to the
//     legacy fields, so a registry outage can never break a provider that
//     legacy config still serves. (Write paths still write legacy during
//     this phase, so legacy stays complete.) REGISTRYREAD.1: that fallback
//     is logged, and a read NEITHER source answered is an error the caller
//     sees ({ value, error } readers) — never "not configured".
//   - `status` is NOT consulted on the read path — legacy had no
//     status, so an 'error'/'action_needed' row is still used exactly
//     like its legacy equivalent would be. Status is for the hub UI +
//     the A3 health sweep.
//   - WhatsApp / Instagram / Messenger / Xero / ad accounts are OUT of
//     scope here — they keep their existing dedicated storage.
//
// Service-role only: channel_connections denies authenticated/anon
// writes and the read policy is staff-per-location, so pass the
// createServerClient() db. Never call from browser code.

import { logError, logWarn } from './log'

export const DUAL_READ_PLATFORMS = Object.freeze([
  'glofox', 'unifi', 'sensibo', 'thinq', 'bca',
])
// 'twilio_sender' left this list with the SMS channel (TWILIO-RETIRE.1); its
// registry rows are deactivated by mig 664 and nothing reads them.

const ROW_COLUMNS =
  'id, location_id, platform, status, is_active, label, display_name, ' +
  'external_account_id, access_token, app_secret, config, ' +
  'token_expires_at, last_error, last_ok_at'

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function omit(obj, keys) {
  const out = { ...obj }
  for (const k of keys) delete out[k]
  return out
}

function stripNulls(obj) {
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = v
  }
  return out
}

// ─────────────────────────────────────────────────────────────
// Pure: per-platform legacy ⇄ registry converters
// ─────────────────────────────────────────────────────────────
//
// Each provider descriptor:
//   legacySelect          columns readConnection() fetches on fallback
//   rowFromLegacy(loc)    → { external_account_id?, access_token?,
//                             app_secret?, config } or null when the
//                             location has no legacy config (mirrors
//                             the mig 419 WHERE gates)
//   applyRow(loc, row)    → new location-shaped object with the
//                             legacy fields replaced by the registry
//                             row's values (the dual-read overlay)

const PROVIDERS = {
  glofox: {
    legacySelect: 'id, settings',
    rowFromLegacy(location) {
      const g = location?.settings?.glofox
      if (!isPlainObject(g) || Object.keys(g).length === 0) return null
      return {
        external_account_id: g.branch_id || null,
        access_token: g.api_key || null,
        app_secret: g.webhook_secret || null,
        config: omit(g, ['branch_id', 'api_key', 'webhook_secret']),
      }
    },
    applyRow(location, row) {
      return {
        ...location,
        settings: {
          ...(location.settings || {}),
          glofox: {
            ...(isPlainObject(row.config) ? row.config : {}),
            branch_id: row.external_account_id ?? null,
            api_key: row.access_token ?? null,
            webhook_secret: row.app_secret ?? null,
          },
        },
      }
    },
  },

  unifi: {
    legacySelect: 'id, settings',
    rowFromLegacy(location) {
      const u = location?.settings?.unifi
      if (!isPlainObject(u) || Object.keys(u).length === 0) return null
      return {
        access_token: u.api_token || null,
        config: omit(u, ['api_token']),
      }
    },
    applyRow(location, row) {
      return {
        ...location,
        settings: {
          ...(location.settings || {}),
          unifi: {
            ...(isPlainObject(row.config) ? row.config : {}),
            api_token: row.access_token ?? null,
          },
        },
      }
    },
  },

  sensibo: {
    legacySelect: 'id, sensibo_api_key, sensibo_pod_id',
    rowFromLegacy(location) {
      if (!location?.sensibo_api_key) return null
      return {
        access_token: location.sensibo_api_key,
        config: stripNulls({ pod_id: location.sensibo_pod_id }),
      }
    },
    applyRow(location, row) {
      return {
        ...location,
        sensibo_api_key: row.access_token ?? null,
        sensibo_pod_id: row.config?.pod_id ?? null,
      }
    },
  },

  thinq: {
    legacySelect: 'id, thinq_pat, thinq_client_id, thinq_country_code',
    rowFromLegacy(location) {
      if (!location?.thinq_pat && !location?.thinq_client_id) return null
      return {
        access_token: location.thinq_pat || null,
        config: stripNulls({
          client_id: location.thinq_client_id,
          country_code: location.thinq_country_code,
        }),
      }
    },
    applyRow(location, row) {
      return {
        ...location,
        thinq_pat: row.access_token ?? null,
        thinq_client_id: row.config?.client_id ?? null,
        thinq_country_code: row.config?.country_code ?? null,
      }
    },
  },

  bca: {
    legacySelect: 'id, bca_config',
    rowFromLegacy(location) {
      const c = location?.bca_config
      if (!isPlainObject(c) || Object.keys(c).length === 0) return null
      return { config: c }
    },
    applyRow(location, row) {
      return {
        ...location,
        bca_config: isPlainObject(row.config) ? row.config : null,
      }
    },
  },

  // UN1TSYNC.5 — un1t.online (Hatch Street's gym platform). REGISTRY-ONLY:
  // there is no legacy column or settings slice to read or mirror, so it is
  // deliberately NOT in DUAL_READ_PLATFORMS (the refresh route and the
  // legacy->registry sync loop walk that list). A location with no active row
  // reads { source: 'legacy', status: 'not_connected' } from the null
  // rowFromLegacy; legacySelect is just 'id' so that read never touches
  // `settings`. The registry row (written by the connect route) carries the
  // token in access_token, the studio id in external_account_id and
  // { token_id, token_name, studio_title, permissions } in config.
  un1t_online: {
    legacySelect: 'id',
    rowFromLegacy: () => null,
    applyRow: (location) => location,
  },
}

/**
 * Registry-row fields a legacy-configured location maps to, or null
 * when the location has no legacy config for the platform. Pure —
 * mirrors mig 419's mapping exactly; used by the refresh endpoint to
 * re-sync a registry row after a legacy save.
 */
export function registryRowFromLegacy(platform, location) {
  const p = PROVIDERS[platform]
  if (!p) return null
  return p.rowFromLegacy(location)
}

/**
 * Overlay one registry row's values onto a location-shaped object
 * (returns a new object; unknown platforms are a no-op). Pure.
 */
export function applyConnectionRow(location, row) {
  const p = row && PROVIDERS[row.platform]
  if (!p || !location) return location
  return p.applyRow(location, row)
}

/**
 * Overlay many registry rows onto a location-shaped object. Pure.
 */
export function applyConnectionOverlay(location, rows) {
  let out = location
  for (const row of rows || []) out = applyConnectionRow(out, row)
  return out
}

/**
 * Normalise a channel_connections row for callers that want the
 * generic shape rather than legacy field names. Pure.
 */
export function normalizeConnectionRow(row) {
  return {
    source: 'registry',
    platform: row.platform,
    locationId: row.location_id,
    status: row.status || 'connected',
    isActive: row.is_active !== false,
    label: row.label ?? null,
    displayName: row.display_name ?? null,
    externalAccountId: row.external_account_id ?? null,
    accessToken: row.access_token ?? null,
    appSecret: row.app_secret ?? null,
    config: isPlainObject(row.config) ? row.config : {},
    tokenExpiresAt: row.token_expires_at ?? null,
    lastError: row.last_error ?? null,
    lastOkAt: row.last_ok_at ?? null,
  }
}

/**
 * Normalise a location's LEGACY fields into the same shape. Pure.
 * status is derived: 'connected' when legacy config exists, else
 * 'not_connected'.
 */
export function normalizeLegacyConnection(platform, location) {
  const raw = registryRowFromLegacy(platform, location)
  const configured = !!raw
  const fields = raw || {}
  return {
    source: 'legacy',
    platform,
    locationId: location?.id ?? null,
    status: configured ? 'connected' : 'not_connected',
    isActive: configured,
    label: null,
    displayName: null,
    externalAccountId: fields.external_account_id ?? null,
    accessToken: fields.access_token ?? null,
    appSecret: fields.app_secret ?? null,
    config: isPlainObject(fields.config) ? fields.config : {},
    tokenExpiresAt: null,
    lastError: null,
    lastOkAt: null,
  }
}

// ─────────────────────────────────────────────────────────────
// Async: registry reads
// ─────────────────────────────────────────────────────────────
//
// REGISTRYREAD.1 — a read that FAILED is never an empty answer.
//   readActiveConnections / readConnection / readGlofoxConfig return
//   { value, error } and never log: the caller decides what a failure means.
//   The registry→legacy fallback stays fail-OPEN (legacy is the written
//   source of truth this phase and serves the same values — 0 of 8 active
//   rows differed, measured 28 Sep 2026) and says so with logWarn. Only a
//   read that NO source answered is an error.
//   The old-contract wrappers (fetchActiveConnections, getGlofoxConfig,
//   overlayConnections, overlayConnectionsMany, findGlofoxConfigByBranchId)
//   return exactly what they always did, and now log what they swallow.

/**
 * Read the active registry rows for one location. Never throws.
 * @returns {Promise<{ rows: object[], error: (object|null) }>} `error` set
 *   means the registry did not answer; `rows` is then [] and is NOT "no rows".
 */
export async function readActiveConnections(db, locationId, platforms = DUAL_READ_PLATFORMS) {
  if (!db || !locationId) return { rows: [], error: null }
  try {
    const { data, error } = await db
      .from('channel_connections')
      .select(ROW_COLUMNS)
      .eq('location_id', locationId)
      .eq('is_active', true)
      .in('platform', platforms)
    if (error) return { rows: [], error }
    return { rows: Array.isArray(data) ? data : [], error: null }
  } catch (e) {
    return { rows: [], error: e }
  }
}

/**
 * Old contract: the active rows, or [] on any error (fail-open — callers then
 * keep the legacy values, which is correct while legacy is the written source
 * of truth). Logs the error it swallows.
 */
export async function fetchActiveConnections(db, locationId, platforms = DUAL_READ_PLATFORMS) {
  const { rows, error } = await readActiveConnections(db, locationId, platforms)
  if (error) {
    logWarn('connection-registry', 'registry read failed; serving legacy config', { locationId, platforms, err: error })
  }
  return rows
}

/**
 * THE dual-read accessor: the normalised connection for one
 * (location, platform) — active registry row first, legacy location fields
 * otherwise. Throws only on an unknown platform (a programming error).
 *
 * @returns {Promise<{ conn: (object|null), error: (object|null) }>}
 *   conn  — a registry or legacy connection. A location with no config is
 *           { source: 'legacy', status: 'not_connected' }: a real answer.
 *   error — set ONLY when no source answered: the registry gave no row (none,
 *           or its read failed) AND the legacy `locations` read failed. conn
 *           is then null — never "not connected".
 */
export async function readConnection(db, locationId, platform) {
  const provider = PROVIDERS[platform]
  if (!provider) throw new Error(`readConnection: unknown platform '${platform}'`)
  const reg = await readActiveConnections(db, locationId, [platform])
  if (reg.rows[0]) return { conn: normalizeConnectionRow(reg.rows[0]), error: null }
  if (reg.error) {
    // A registry-only provider has no legacy to fall back to, so a failed
    // registry read is an unanswered question, never "not connected"
    // (REGISTRYREAD.1). The dual-read platforms keep the fail-open fallback.
    if (!DUAL_READ_PLATFORMS.includes(platform)) return { conn: null, error: reg.error }
    logWarn('connection-registry', 'registry read failed; serving legacy config', { locationId, platform, err: reg.error })
  }
  if (!db || !locationId) {
    return { conn: normalizeLegacyConnection(platform, { id: locationId ?? null }), error: null }
  }
  let location = null
  try {
    const { data, error } = await db
      .from('locations')
      .select(provider.legacySelect)
      .eq('id', locationId)
      .maybeSingle()
    if (error) return { conn: null, error }
    location = data || null
  } catch (e) {
    return { conn: null, error: e }
  }
  return { conn: normalizeLegacyConnection(platform, { id: locationId, ...(location || {}) }), error: null }
}

// settings.glofox shape from a normalised connection. An unconfigured legacy
// location → {} (matches the `settings?.glofox || {}` reads it replaced).
function glofoxConfigFromConnection(conn) {
  if (conn.source === 'legacy' && conn.status === 'not_connected') return {}
  return {
    ...conn.config,
    branch_id: conn.externalAccountId,
    api_key: conn.accessToken,
    webhook_secret: conn.appSecret,
  }
}

/**
 * The settings.glofox-shaped config for a location — registry first, legacy
 * otherwise. Never throws.
 * @returns {Promise<{ cfg: object, error: (object|null) }>} cfg is {} for an
 *   unconfigured location AND on error; only `error` tells the two apart.
 */
export async function readGlofoxConfig(db, locationId) {
  const { conn, error } = await readConnection(db, locationId, 'glofox')
  if (error) return { cfg: {}, error }
  return { cfg: glofoxConfigFromConnection(conn), error: null }
}

/**
 * Old contract: always an object (may be empty). A failed read answers {} —
 * which reads as "not configured" — so prefer readGlofoxConfig. Logs it.
 */
export async function getGlofoxConfig(db, locationId) {
  const { cfg, error } = await readGlofoxConfig(db, locationId)
  if (error) {
    logError('connection-registry', 'glofox settings unreadable; answering {} (reads as not configured)', { locationId, err: error })
  }
  return cfg
}

/**
 * Dual-read overlay for an already-fetched location-shaped object:
 * returns a copy whose LEGACY field names carry the registry values
 * for every platform that has an active row (so existing pure
 * helpers — getLocationUnifiConfig, getBcaConfig, getLocationSenderId,
 * resolveCredentials — read registry values without changing shape).
 * Platforms without a registry row keep the legacy values untouched;
 * any registry error returns the input unchanged (fail-open).
 */
export async function overlayConnections(db, location, platforms = DUAL_READ_PLATFORMS) {
  if (!db || !location?.id) return location
  const rows = await fetchActiveConnections(db, location.id, platforms)
  if (!rows.length) return location
  return applyConnectionOverlay(location, rows)
}

/**
 * Batched overlayConnections for a list of location rows (one
 * registry query for all of them). Fail-open like the single form.
 */
export async function overlayConnectionsMany(db, locations, platforms = DUAL_READ_PLATFORMS) {
  const list = Array.isArray(locations) ? locations : []
  const ids = [...new Set(list.map((l) => l?.id).filter(Boolean))]
  if (!db || !ids.length) return list
  let rows = []
  try {
    const { data, error } = await db
      .from('channel_connections')
      .select(ROW_COLUMNS)
      .in('location_id', ids)
      .eq('is_active', true)
      .in('platform', platforms)
    if (error) {
      logWarn('connection-registry', 'registry batch read failed; serving legacy config', { locationIds: ids, platforms, err: error })
    } else if (Array.isArray(data)) {
      rows = data
    }
  } catch (e) {
    logWarn('connection-registry', 'registry batch read failed; serving legacy config', { locationIds: ids, platforms, err: e })
  }
  if (!rows.length) return list
  const byLocation = new Map()
  for (const row of rows) {
    const bucket = byLocation.get(row.location_id) || []
    bucket.push(row)
    byLocation.set(row.location_id, bucket)
  }
  return list.map((l) => {
    const bucket = l?.id ? byLocation.get(l.id) : null
    return bucket ? applyConnectionOverlay(l, bucket) : l
  })
}

// ─────────────────────────────────────────────────────────────
// Provider conveniences (exact legacy shapes)
// ─────────────────────────────────────────────────────────────

/**
 * Registry-side reverse lookup for the Glofox webhook receiver:
 * active glofox connection by branch id. Returns the settings.glofox
 * shape + locationId, or null (caller falls back to the legacy
 * containment query). Fail-open on error. Answers { ambiguous: true } when
 * more than one active row holds the branch id: the branch id is all that
 * names the studio (and so the secret the signature is checked with), so the
 * caller must take neither row and must not fall back to legacy.
 */
export async function findGlofoxConfigByBranchId(db, branchId) {
  if (!db || !branchId) return null
  try {
    const { data, error } = await db
      .from('channel_connections')
      .select(ROW_COLUMNS)
      .eq('platform', 'glofox')
      .eq('external_account_id', branchId)
      .eq('is_active', true)
      .limit(2)
    if (error) {
      logWarn('connection-registry', 'registry branch lookup failed; caller falls back to legacy', { branchId, err: error })
      return null
    }
    if (!data?.[0]) return null
    if (data.length > 1) {
      logError('connection-registry', 'glofox branch id is held by more than one active connection; the webhook is not routed', {
        connectionIds: data.map((r) => r.id), locationIds: data.map((r) => r.location_id),
      })
      return { ambiguous: true }
    }
    const conn = normalizeConnectionRow(data[0])
    return {
      locationId: conn.locationId,
      cfg: {
        ...conn.config,
        branch_id: conn.externalAccountId,
        api_key: conn.accessToken,
        webhook_secret: conn.appSecret,
      },
    }
  } catch (e) {
    logWarn('connection-registry', 'registry branch lookup failed; caller falls back to legacy', { branchId, err: e })
    return null
  }
}

/**
 * Does another studio already hold this Glofox branch id? The webhook finds
 * its studio by the branch id, so the save route refuses a second holder.
 * Both sources the webhook reads are asked: an active registry row, then the
 * legacy settings slice. Never throws.
 * @returns {Promise<{ held: boolean, error: (object|null) }>} a failed read is
 *   `error`, never "not held".
 */
export async function glofoxBranchHeldElsewhere(db, branchId, locationId) {
  if (!db || !branchId) return { held: false, error: null }
  try {
    const reg = await db
      .from('channel_connections')
      .select('id')
      .eq('platform', 'glofox')
      .eq('external_account_id', branchId)
      .eq('is_active', true)
      .neq('location_id', locationId)
      .limit(1)
    if (reg.error) return { held: false, error: reg.error }
    if (reg.data?.length) return { held: true, error: null }
    const legacy = await db
      .from('locations')
      .select('id')
      .contains('settings', { glofox: { branch_id: branchId } })
      .neq('id', locationId)
      .limit(1)
    if (legacy.error) return { held: false, error: legacy.error }
    return { held: (legacy.data || []).length > 0, error: null }
  } catch (e) {
    return { held: false, error: e }
  }
}

// ─────────────────────────────────────────────────────────────
// Dual-write helper (legacy remains the written source of truth;
// this re-syncs the registry row so registry-first reads never go
// stale after a legacy save)
// ─────────────────────────────────────────────────────────────

/**
 * Upsert (or deactivate) the active registry row for one platform
 * from a location row's CURRENT legacy fields. Service client only.
 *
 *   legacy configured  → update the active row's mapped fields (or
 *                        insert one), status reset to 'connected'
 *   legacy cleared     → deactivate any active row (reads then fall
 *                        back to legacy = unconfigured, matching
 *                        today's behaviour)
 *
 * Select-then-write rather than .upsert(): the one-active guarantee
 * is a PARTIAL unique index (mig 230) which PostgREST upsert can't
 * target. The tiny race window is acceptable for settings saves.
 */
export async function syncConnectionFromLegacy(db, locationId, platform, location) {
  const fields = registryRowFromLegacy(platform, location)
  const { data: existing, error: readErr } = await db
    .from('channel_connections')
    .select('id')
    .eq('location_id', locationId)
    .eq('platform', platform)
    .eq('is_active', true)
    .maybeSingle()
  // REGISTRYREAD.1: a failed read is not "no active row". Read that way, a
  // disconnect answered 'noop' and left the old credentials ACTIVE (and
  // registry-first reads kept serving them), and a save tried to INSERT a
  // second active row. Every caller catches a throw from here.
  if (readErr) throw new Error(`registry sync (${platform}): read failed: ${readErr.message}`)

  if (!fields) {
    if (existing) {
      const { error: deErr } = await db
        .from('channel_connections')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('id', existing.id)
      if (deErr) throw new Error(`registry sync (${platform}): deactivate failed: ${deErr.message}`)
    }
    return { action: existing ? 'deactivated' : 'noop' }
  }

  const patch = {
    external_account_id: fields.external_account_id ?? null,
    access_token: fields.access_token ?? null,
    app_secret: fields.app_secret ?? null,
    config: fields.config ?? {},
    status: 'connected',
    last_error: null,
    updated_at: new Date().toISOString(),
  }
  if (existing) {
    const { error } = await db
      .from('channel_connections')
      .update(patch)
      .eq('id', existing.id)
    if (error) throw new Error(`registry sync (${platform}): ${error.message}`)
    return { action: 'updated' }
  }
  const { error } = await db
    .from('channel_connections')
    .insert({ location_id: locationId, platform, is_active: true, ...patch })
  if (error) throw new Error(`registry sync (${platform}): ${error.message}`)
  return { action: 'inserted' }
}
