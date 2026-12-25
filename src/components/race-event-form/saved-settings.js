// The saved event settings as the form edits them, and back again for the save.
import { CHARITY_DEFAULTS, CharitySettingsSchema, formatCents } from '@/lib/charity-donations'
import { ENTRY_POLICY_TEXT_KEYS } from '@/lib/entry-policy'

// CHARITY.9 — "Charity day" copy fields: blank = omitted from the saved object
// (the schema rejects null for text), so CHARITY_DEFAULTS apply.
const CHARITY_TEXT_KEYS = [
  'name', 'heading', 'blurb', 'match_label', 'consent_label',
  'thank_you_title', 'thank_you_body', 'thank_you_body_unmatched',
  'receipt_subject', 'receipt_intro', 'video_url', 'video_file_url',
]
const centsToEuroText = (c) => (Number.isFinite(Number(c)) && c !== null && c !== undefined ? String(Number(c) / 100) : '')

/** race_events.charity (jsonb) -> the form's string state. */
export function charityToForm(saved) {
  const s = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  const f = {}
  for (const k of CHARITY_TEXT_KEYS) f[k] = typeof s[k] === 'string' ? s[k] : ''
  f.presets = Array.isArray(s.presets_cents) ? s.presets_cents.map(centsToEuroText).join(', ') : ''
  f.min = centsToEuroText(s.min_cents)
  f.max = centsToEuroText(s.max_cents)
  f.goal = centsToEuroText(s.goal_cents)
  // CHARITYENTRY.1 — entrants choose their entry amount.
  f.entry_choose_amount = s.entry_choose_amount === true
  f.entry_min = centsToEuroText(s.entry_min_cents)
  f.match_multiplier = s.match_multiplier != null ? String(s.match_multiplier) : ''
  f.custom_allowed = s.custom_allowed ?? CHARITY_DEFAULTS.custom_allowed
  f.show_total = s.show_total ?? CHARITY_DEFAULTS.show_total
  // CHARITYSIGNUPOFF.1 — donate + raffle only.
  f.signup_off = s.signup_off === true
  f.include_entries = s.include_entries ?? CHARITY_DEFAULTS.include_entries
  return f
}

/**
 * The form's string state -> `{ charity }` for the save payload (euros -> cents,
 * presets in the order typed, blank text omitted), or `{ error }` for the form's
 * inline error banner.
 */
export function charityFromForm(f) {
  const out = {}
  for (const k of CHARITY_TEXT_KEYS) {
    const v = f[k].trim()
    if (v) out[k] = v
  }

  const parts = f.presets.split(',').map((p) => p.replace(/€/g, '').trim()).filter(Boolean)
  if (parts.length > 0) {
    const cents = []
    for (const p of parts) {
      const n = Number(p)
      if (!Number.isFinite(n) || Math.round(n * 100) < 1) {
        return { error: `Preset amounts must be positive euro amounts separated by commas, like 10, 25, 50 (got "${p}").` }
      }
      cents.push(Math.round(n * 100))
    }
    out.presets_cents = cents
  }

  for (const [key, field, label] of [['min_cents', 'min', 'Minimum amount'], ['max_cents', 'max', 'Maximum amount'], ['goal_cents', 'goal', 'Goal']]) {
    const raw = f[field].trim()
    if (!raw) continue
    const n = Number(raw)
    if (!Number.isFinite(n) || Math.round(n * 100) < 1) return { error: `${label} must be a positive number of euros (or leave it blank).` }
    out[key] = Math.round(n * 100)
  }

  const multRaw = f.match_multiplier.trim()
  if (multRaw) {
    const m = Number(multRaw)
    if (!Number.isFinite(m) || m < 1 || m > 5) return { error: 'Match multiplier must be a number between 1 and 5.' }
    out.match_multiplier = m
  }

  out.custom_allowed = !!f.custom_allowed
  // CHARITYENTRY.1 — saved whether on or off, so the minimum survives a toggle.
  out.entry_choose_amount = !!f.entry_choose_amount
  const entryMinRaw = String(f.entry_min ?? '').trim()
  if (entryMinRaw) {
    const n = Number(entryMinRaw)
    if (!Number.isFinite(n) || Math.round(n * 100) < 1 || n > 5000) return { error: 'Charity day: the minimum entry amount must be between €0.01 and €5,000 (or leave it blank for €5).' }
    out.entry_min_cents = Math.round(n * 100)
  }
  out.show_total = !!f.show_total
  out.signup_off = !!f.signup_off
  out.include_entries = !!f.include_entries

  // Name the offending amounts (the schema's rule is generic, and with a blank
  // presets field the offender is a default the operator never typed).
  const lo = out.min_cents ?? CHARITY_DEFAULTS.min_cents
  const hi = out.max_cents ?? CHARITY_DEFAULTS.max_cents
  if (lo > hi) return { error: `Charity day: the minimum ${formatCents(lo)} is above the maximum ${formatCents(hi)}.` }
  if (out.custom_allowed) {
    const typed = Array.isArray(out.presets_cents)
    const which = typed ? 'preset' : 'default preset'
    const advice = 'Enter your own presets or change the minimum/maximum.'
    for (const p of typed ? out.presets_cents : CHARITY_DEFAULTS.presets_cents) {
      if (p > hi) return { error: `Charity day: the ${which} ${formatCents(p)} is above your maximum ${formatCents(hi)}. ${advice}` }
      if (p < lo) return { error: `Charity day: the ${which} ${formatCents(p)} is below your minimum ${formatCents(lo)}. ${advice}` }
    }
  }

  const parsed = CharitySettingsSchema.safeParse(out)
  if (!parsed.success) return { error: `Charity day: ${parsed.error.issues[0]?.message || 'check the settings.'}` }
  return { charity: out }
}

// FINDTEAM.6 — "Find me a team" copy fields: blank = omitted from the saved
// object, so FIND_TEAM_DEFAULTS apply (the schema takes no null for text).
const FIND_TEAM_TEXT_KEYS = ['label', 'blurb', 'confirmation_paragraph', 'placed_subject', 'placed_intro', 'closed_note']

/** race_events.find_team (jsonb) -> the form's state: a boolean and strings. */
export function findTeamToForm(saved) {
  const s = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  const f = { enabled: s.enabled === true }
  for (const k of FIND_TEAM_TEXT_KEYS) f[k] = typeof s[k] === 'string' ? s[k] : ''
  f.closed_wave_ids = Array.isArray(s.closed_wave_ids) ? s.closed_wave_ids : []
  return f
}

/** The form's state -> `find_team` for the save payload: `enabled` always, text only when non-blank. */
export function findTeamFromForm(f) {
  const out = { enabled: f.enabled === true }
  for (const k of FIND_TEAM_TEXT_KEYS) {
    const v = String(f[k] ?? '').trim()
    if (v) out[k] = v
  }
  // FINDTEAMWAVE.1 — a save must never reopen a closed time.
  if (f.closed_wave_ids?.length) out.closed_wave_ids = f.closed_wave_ids
  return out
}

// ENTRYPOLICY.1 — the entry policy's form state. Switches are booleans
// (default on); the two hour fields are strings so the operator can clear one
// back to the default; copy is blank = omitted (defaults apply).
/** race_events.entry_policy (jsonb) -> the form's state. */
export function entryPolicyToForm(saved) {
  const s = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  const f = {
    self_cancel_enabled: s.self_cancel_enabled !== false,
    self_reschedule_enabled: s.self_reschedule_enabled !== false,
    cutoff_hours: Number.isInteger(s.cutoff_hours) ? String(s.cutoff_hours) : '',
    unpaid_hold_hours: Number.isInteger(s.unpaid_hold_hours) ? String(s.unpaid_hold_hours) : '',
  }
  for (const k of ENTRY_POLICY_TEXT_KEYS) f[k] = typeof s[k] === 'string' ? s[k] : ''
  return f
}

/** The form's state -> `entry_policy` for the save payload: switches always, hours and text only when set. */
export function entryPolicyFromForm(f) {
  const out = { self_cancel_enabled: f.self_cancel_enabled !== false, self_reschedule_enabled: f.self_reschedule_enabled !== false }
  for (const k of ['cutoff_hours', 'unpaid_hold_hours']) {
    const raw = String(f[k] ?? '').trim()
    if (raw === '') continue
    const n = Number(raw)
    if (Number.isInteger(n)) out[k] = n
  }
  for (const k of ENTRY_POLICY_TEXT_KEYS) {
    const v = String(f[k] ?? '').trim()
    if (v) out[k] = v
  }
  return out
}

// Convert ISO timestamp to the local-datetime input format
// (YYYY-MM-DDTHH:MM, no timezone) the <input type="datetime-local">
// expects.
export function toLocalInput(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
