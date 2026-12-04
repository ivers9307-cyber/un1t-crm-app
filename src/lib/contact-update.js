// MCPWRITES.1 — the one write behind "edit a contact": PUT /api/contacts/[id]
// and the staff MCP tool `update_contact` both call it, so the address-change
// reset, the duplicate-email answer, the tag-added sequence trigger and the
// Glofox duplicate check cannot drift apart. Moved here from the route, word
// for word. The CALLER has already decided who may edit this contact (the
// route: canEditContact / the API key's organisation; the tool: its gate, the
// contact's studio and canEditContact) and which fields it accepts.

import { triggerSequencesForTagsAdded } from '@/lib/sequences'
import { findOrCreateGlofoxMember } from '@/lib/glofox-push'
import { emailStatusResetForAddressChange } from '@/lib/email-reputation'
import { logWarn } from '@/lib/log'

/**
 * @param {object} db service-role client
 * @param {{ id: string,
 *   oldRow: { tags?: string[]|null, email?: string|null, email_status?: string|null },
 *   updates: Record<string, unknown> }} args `updates` holds only the keys to write
 * @returns {Promise<{ ok: true, data: object } | { ok: false, code: 'duplicate_email' | 'update_failed' }>}
 */
export async function updateContact(db, { id, oldRow, updates: requested }) {
  const updates = { ...requested }

  // EMAILREP.1 — contacts.email_status is reputation for a specific
  // MAILBOX. Correcting a typo'd address here used to leave the old
  // address's `bounced` stamp on the row, and every send path (marketing,
  // transactional, manual staff email, booking + event reminders) blocks
  // on it — so the contact stayed permanently unmailable on an address
  // that had been fixed, with no symptom but a greyed-out button. Folded
  // into THIS update rather than a follow-up write: the reset cannot
  // land without the address change that justifies it. Reputation only —
  // marketing still needs per-location consent, which the hard-bounce
  // handler revoked and nothing here restores.
  //
  // EMAILREP.3 — mig 528 now enforces the SAME rule as a BEFORE UPDATE OF
  // email trigger, covering the three write paths this one never reached
  // (merge, import rollback, the agent's fill-when-empty tools). This call is
  // KEPT rather than deleted:
  //   • the trigger is a migration, and migrations land before the code that
  //     depends on them — deleting this would make correctness on the busiest
  //     write path conditional on a deploy ordering nobody would notice
  //     getting wrong;
  //   • it costs nothing. When it fires it sets email_status='active' in this
  //     same UPDATE, so the trigger's NEW.email_status guard is already false
  //     and the trigger does nothing. One row write either way.
  //   • the two cannot drift silently: src/lib/email-status-reset-trigger.test
  //     pins mig 528's status list to ADDRESS_BOUND_EMAIL_STATUSES, and
  //     email_status is in no Zod schema, so no request body can reach one
  //     implementation with a value the other would judge differently.
  const emailStatusReset = emailStatusResetForAddressChange({
    oldEmail: oldRow?.email,
    newEmail: requested.email,
    currentStatus: oldRow?.email_status,
  })
  if (emailStatusReset) updates.email_status = emailStatusReset

  const { data, error } = await db.from('contacts').update(updates).eq('id', id).select().single()

  if (error) {
    // W0.6 — a duplicate email (contacts_email_org_unique, mig 712, is per
    // organisation) is its own answer; anything else is generic. The database
    // text goes to the logs, never to the caller (it named the index and
    // confirmed the address existed).
    if (error.code === '23505') return { ok: false, code: 'duplicate_email' }
    logWarn('contacts.PUT', `update failed for ${id}`, { err: error })
    return { ok: false, code: 'update_failed' }
  }

  // Fire sequence triggers AFTER the update lands. The helper is
  // best-effort and swallows its own errors so a sequence misconfig
  // can't fail a legit contact mutation. We don't await — the
  // response can ship while the trigger runs; enrolments land in
  // sequence_enrollments and the next cron tick picks them up.
  if (oldRow && Array.isArray(requested.tags)) {
    const oldTags = new Set(oldRow.tags || [])
    const added = requested.tags.filter(t => !oldTags.has(t))
    if (added.length > 0) {
      triggerSequencesForTagsAdded(id, added)
        .catch(e => logWarn('contacts.PUT', `tag_added trigger error for ${id}`, { err: e }))
    }
  }

  // GLOFOX3.1 — dup-prevention on update. Only fires when the
  // contact has just acquired (or changed) an email AND we don't
  // already have a glofox link. Skips when the operator manually
  // pasted in a glofox_member_id (the update itself) — that's already a link.
  // Search-only, never creates. Best-effort.
  const emailChanged = typeof requested.email !== 'undefined' && requested.email && requested.email !== oldRow?.email
  const stillUnlinked = !data.glofox_member_id && !requested.glofox_member_id
  if (emailChanged && stillUnlinked && data.location_id) {
    findOrCreateGlofoxMember({
      db,
      locationId: data.location_id,
      contact: data,
      source: 'dup_check',
      createIfMissing: false,
      attachTrial: false,
    }).catch(e => logWarn('contacts.PUT', `glofox dup_check failed for ${id}`, { err: e }))
  }

  return { ok: true, data }
}
