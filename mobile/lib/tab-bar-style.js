// APPLOOK.1: the staff bottom bar. No react-native import, so it is tested in Node.

// "Dashboard", the longest label, is 4.86 times the text size in Figtree Medium.
const LONGEST_LABEL = 4.86

/**
 * 12px, or the largest half size at which the longest label still fits one
 * tab: 11 or 11.5 with seven tabs on most phones, 10 on the narrowest. The label
 * may use the tab's whole width (TAB_LABEL_MARGIN), or six would not fit at 12.
 */
export function tabLabelSize(count, width) {
  const fits = (width / count - 1) / LONGEST_LABEL
  return Math.max(10, Math.min(12, Math.floor(fits * 2) / 2))
}

/** React Navigation pads the button inside each tab by 5, which no option
 * removes, so the label is drawn over that padding. */
export const TAB_LABEL_MARGIN = -5

/** The count is a two-digit number in a small circle, not reading text. */
export const TAB_BADGE_SIZE = 11

/** What the count beside a tab says: nothing at zero, 99+ above 99. */
export function tabBadge(count) {
  if (!(count > 0)) return undefined
  return count > 99 ? '99+' : count
}

/**
 * What a screen reader says for a tab: its name, the count beside it, and its
 * place among the tabs on the bar. The library also counts the hidden ones.
 * @param {string} title
 * @param {string} name     the tab's route name
 * @param {string[]} visible the route names on the bar, in order
 * @param {number} [count]
 */
export function tabSpokenLabel(title, name, visible, count) {
  const place = visible.indexOf(name)
  if (place < 0) return undefined
  const badge = tabBadge(count)
  return `${title}${badge ? `, ${badge} waiting` : ''}, tab, ${place + 1} of ${visible.length}`
}
