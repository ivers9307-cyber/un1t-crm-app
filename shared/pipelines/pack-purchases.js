// PACKCONVERT.1 — "this person BOUGHT a class pack", as the boards read it.
//
// `packs_bought_at` is a list of purchase times at the board's studio that the
// placement paths attach to the classifier's input from a dated purchase
// record: the offers page at a Glofox studio
// (src/lib/pipeline-pack-purchases.js), un1t.online's own transactions at a
// un1t.online one (shapePipelineSnapshot). It is never a contacts column and
// never a credit balance, so a paid trial's own credits and free promo credits
// are not in it, and a contact nobody attached a list to has bought nothing as
// far as a board can tell: an unknown never converts anyone.
//
// A leaf module on purpose: the acquisition classifier
// (../pipeline-classifier.js) and the claim boards (./paid-trial.js, which
// imports the classifier) both read it. Pure, no IO, every instant epoch ms.

const parseMs = (v) => {
  if (v == null) return null
  const ms = typeof v === 'number' ? v : Date.parse(v)
  return Number.isFinite(ms) ? ms : null
}

/** The class pack purchase times on a classifier input, as epoch ms, oldest first. An unreadable entry is dropped. */
export function packsBoughtMs(contact) {
  const list = Array.isArray(contact?.packs_bought_at) ? contact.packs_bought_at : []
  return list.map(parseMs).filter((ms) => ms != null).sort((a, b) => a - b)
}

/** The first class pack bought at/after `sinceMs`, as epoch ms, or null. `-Infinity` asks for the first ever. */
export function firstPackBoughtSince(contact, sinceMs) {
  return packsBoughtMs(contact).find((ms) => ms >= sinceMs) ?? null
}
