// MCPWRITES.2 part C — what the sequence tools share. Not a tool
// (tests/agent-tools-guard.test.js NOT_TOOLS). All table access is in
// src/lib/sequences-for-agents.js (the guard forbids those tables here).

import { ToolRefusal } from './registry.js'
import { emailGate } from './_email-campaign.js'
import { canBuildSequencesAt } from '@/lib/sequence-access'
import { loadSequenceForAgent } from '@/lib/sequences-for-agents'
import { resolveAgentTrigger } from '@/lib/sequence-triggers-for-agents'

/** Email at the studio AND the CRM's sequence-builder rule there. */
export const sequenceGate = (user, studioId) => emailGate(user, studioId) && canBuildSequencesAt(user, studioId)

export const IN_THE_BUILDER = 'It is switched on in the CRM\'s sequence builder (Automations), where a person checks what starts it and presses Publish.'

/**
 * MCPSEQTRIGGER.1 — an agent's trigger, checked against this studio and
 * translated to the engine's columns. Anything not on the fixed list, or not
 * real at this studio, is the person's to fix: invalid_input with the valid
 * choices named. A studio read that fails throws (a failed call).
 */
export async function checkedTrigger(db, studio, trigger) {
  const resolved = await resolveAgentTrigger(db, studio.id, trigger)
  if (!resolved.ok) throw new ToolRefusal('invalid_input', resolved.message)
  return resolved
}

/** One sequence at this studio; another studio's id and a random uuid are one not_found. */
export async function sequenceAtStudio(db, studio, sequenceId) {
  const sequence = await loadSequenceForAgent(db, studio.id, sequenceId)
  if (!sequence) throw new ToolRefusal('not_found', 'Sequence not found.')
  return sequence
}
