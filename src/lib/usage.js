// SAAS4-M1 — per-tenant usage metering (design: SaaS machinery plan §3).
//
// usage_events (mig 411) is the ledger for consumption that has NO
// existing per-send table — today that's Anthropic tokens. Email, SMS
// and WhatsApp volumes are derived from their existing location-tagged
// tables (email_sends / activities / whatsapp_messages) by the rollup
// cron instead of double-writing here.
//
// recordUsage is a fire-and-forget side effect per repo convention: it
// swallows every error (a metering failure must never break a customer
// reply or an OCR run) and callers do not await-and-branch on it.

import { createServerClient } from '@/lib/supabase'
import { logError } from '@/lib/log'
import { modelPrice } from '@/lib/ai-models'

// An ESTIMATE for operator visibility and caps — Anthropic's invoice is the
// billing truth. AIMODELS.1 — the price is the exact model's, from the model
// list (@/lib/ai-models). It used to be one price per family, so every
// "sonnet" cost $3 in and $15 out: Mia and the briefs run on models that cost
// $2 and $10, and their spend read 50% high against the caps and the wallet.
// Rows already written keep the figure they were written with.
// Cache writes: 1.25x input (5-min TTL), 2x input (1-hour TTL). Cache reads:
// the model's own listed price (a tenth of input, or less on newer models).
export function estimateAnthropicCostCents(model, usage) {
  if (!usage) return 0
  const price = modelPrice(model)
  const M = 1_000_000
  const input = (usage.input_tokens || 0) / M
  const output = (usage.output_tokens || 0) / M
  const cacheRead = (usage.cache_read_input_tokens || 0) / M
  // MIACOST.1 (audit 2026-11-15, item 10): a 1-hour cache write bills 2x
  // input, a 5-minute one 1.25x. Mia writes her prompt with the 1h TTL
  // (prompt.js buildCachedSystem), so pricing every write at 1.25x under-
  // counted her spend against the org AI cap. The API's usage.cache_creation
  // splits the two; without it the 5-minute price stands, as before.
  const split = usage.cache_creation || null
  const write1h = (split?.ephemeral_1h_input_tokens || 0) / M
  const write5m = split
    ? (split.ephemeral_5m_input_tokens || 0) / M
    : (usage.cache_creation_input_tokens || 0) / M
  return (
    input * price.inputCents +
    output * price.outputCents +
    cacheRead * price.cacheReadCents +
    write5m * price.inputCents * 1.25 +
    write1h * price.inputCents * 2
  )
}

/**
 * Append one usage event. Never throws; never blocks the caller's
 * primary work (callers fire it without awaiting on hot paths).
 *
 * @param {{ locationId?: string|null, organizationId?: string|null,
 *           source: string, model: string,
 *           usage: { input_tokens?: number, output_tokens?: number,
 *                    cache_read_input_tokens?: number,
 *                    cache_creation_input_tokens?: number } | null }} evt
 * @param {{ db?: object }} [deps] - injectable for tests; defaults to the service-role client
 */
export async function recordUsage(evt, { db } = {}) {
  try {
    if (!evt?.usage) return
    const client = db || createServerClient()
    const { error } = await client.from('usage_events').insert({
      organization_id: evt.organizationId ?? null,
      location_id: evt.locationId ?? null,
      meter: 'anthropic_tokens',
      source: evt.source,
      quantity: (evt.usage.input_tokens || 0) + (evt.usage.output_tokens || 0),
      cost_estimate_cents: estimateAnthropicCostCents(evt.model, evt.usage),
      meta: {
        model: evt.model,
        input_tokens: evt.usage.input_tokens || 0,
        output_tokens: evt.usage.output_tokens || 0,
        cache_read_input_tokens: evt.usage.cache_read_input_tokens || 0,
        cache_creation_input_tokens: evt.usage.cache_creation_input_tokens || 0,
        ...(evt.usage.cache_creation ? { cache_creation_1h_input_tokens: evt.usage.cache_creation.ephemeral_1h_input_tokens || 0 } : {}),
      },
    })
    // AIDOOR.1 — logged in production too. The spend caps and the wallet read
    // this table and fail open, so a write that is refused under-counts spend
    // and nothing else says so.
    if (error) logError('usage', 'token usage insert failed', { source: evt.source, model: evt.model, error: error.message })
  } catch (e) {
    logError('usage', 'recordUsage swallowed', { source: evt?.source, error: e?.message || String(e) })
  }
}

/**
 * VOICENOTE.1 — append one usage_events row for a meter other than
 * Anthropic tokens (today: 'elevenlabs_stt_seconds'). Awaitable, but never
 * throws: a metering failure must never cost a customer their reply.
 *
 * @param {{ organizationId?: string|null, locationId?: string|null, meter: string,
 *           source: string, quantity: number, costCents?: number, meta?: object }} evt
 * @param {{ db?: object }} [deps]
 */
export async function recordMeterUsage(evt, { db } = {}) {
  try {
    const client = db || createServerClient()
    const { error } = await client.from('usage_events').insert({
      organization_id: evt.organizationId ?? null,
      location_id: evt.locationId ?? null,
      meter: evt.meter,
      source: evt.source,
      quantity: Number(evt.quantity) || 0,
      cost_estimate_cents: Number(evt.costCents) || 0,
      meta: evt.meta || {},
    })
    if (error) logError('usage', 'meter usage insert failed', { meter: evt.meter, source: evt.source, error: error.message })
  } catch (e) {
    logError('usage', 'recordMeterUsage swallowed', { meter: evt?.meter, error: e?.message || String(e) })
  }
}
