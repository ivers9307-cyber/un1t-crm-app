// CROSSGAP.1 — copy week / copy month never put a coach on two studios at
// once. A copied coach whose target window would overlap a shift they already
// have at ANOTHER studio of the organisation that day, or leave less than
// STUDIO_TRAVEL_MINUTES between two classes there and here, is SKIPPED and
// counted (the toast says so): a copy has nobody to ask "anyway?", and the
// manager fills the slot by hand if they mean it.
//
// Only another studio's shifts count. This studio's target week is the copy's
// own business (the writer inserts only, and a coach already on the target
// block keeps it), and two rows of one copy are both at this studio.
//
// Server only (src/lib/roster-copy.js is also loaded by the browser, for the
// dialog's words; this file reads the database).

import { findShiftClashes } from './shift-overlaps'

/**
 * @param {object} db  service-role client
 * @param {{ locationId: string, rows: object[], sourceBlocks: object[] }} args
 *   rows: buildCopyPlan rows ({ profileId, shiftTemplateId, shiftDate,
 *   startTime, endTime, ... }); sourceBlocks: fetchSourceBlocks rows, for each
 *   template's kind (class / admin).
 * @returns {Promise<{ rows: object[], skippedClash: number, checked: boolean }>}
 *   `checked` false = the other studio's shifts could not be read: every row
 *   is kept and the caller says the copy was not checked.
 */
export async function dropOtherStudioClashes(db, { locationId, rows = [], sourceBlocks = [] }) {
  if (!rows || rows.length === 0) return { rows: rows || [], skippedClash: 0, checked: true }
  const kindByTemplate = new Map()
  for (const b of sourceBlocks || []) {
    if (b?.template_id && !kindByTemplate.has(b.template_id)) kindByTemplate.set(b.template_id, b.shift_templates?.kind ?? null)
  }
  const items = rows.map((r, i) => ({
    key: String(i),
    profileId: r.profileId,
    locationId,
    blockDate: r.shiftDate,
    start_time: r.startTime,
    end_time: r.endTime,
    kind: kindByTemplate.get(r.shiftTemplateId) ?? null,
  }))
  const { byKey, checked } = await findShiftClashes(db, items, { logTag: 'roster-copy' })
  const kept = []
  let skippedClash = 0
  rows.forEach((r, i) => {
    const elsewhere = (byKey.get(String(i)) || []).some((c) => !c.other?.pending && c.other?.location_id && c.other.location_id !== locationId)
    if (elsewhere) skippedClash++
    else kept.push(r)
  })
  return { rows: kept, skippedClash, checked }
}
