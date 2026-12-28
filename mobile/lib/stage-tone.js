// APPLOOK.6: the label tone of a pipeline stage, from its place on the board.
// The first stage is grey and the last plum; those between take turns, so two
// stages side by side never look the same. Never rose, which means urgent.
const MIDDLE = ['mint', 'apricot']

/**
 * @param {number} index  the stage's position, from 0
 * @param {number} total  how many stages the board shows
 * @returns {'neutral'|'mint'|'apricot'|'plum'} a TAG_TONES key
 */
export function stageTone(index, total) {
  if (!(index > 0 && index < total)) return 'neutral'
  if (index === total - 1) return 'plum'
  return MIDDLE[(index - 1) % MIDDLE.length]
}
