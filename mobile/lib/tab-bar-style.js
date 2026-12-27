// APPLOOK.1: the staff bottom bar. No react-native import, so it is tested in Node.

/** Six labels fit at 12px on a 360-wide phone; race day adds a seventh. */
export function tabLabelSize(count) {
  return count > 6 ? 11 : 12
}

/** The count is a two-digit number in a small circle, not reading text. */
export const TAB_BADGE_SIZE = 11

/** What the count beside a tab says: nothing at zero, 99+ above 99. */
export function tabBadge(count) {
  if (!(count > 0)) return undefined
  return count > 99 ? '99+' : count
}
