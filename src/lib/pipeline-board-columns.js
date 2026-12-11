// COLDMOVE.1 — how the pipeline board's columns take a fresh server page.
//
// The pipeline page is a server component. It hands the board (KanbanBoard, a
// client component) a page of cards per column and each column's total, and it
// hands the SAME board instance a new page every time it renders again: after
// router.refresh() (the Cold button, a task, "Log a contact", a drag on a
// manual board) and after every URL change that keeps the board's key (the
// "Not contacted" filter, opening and closing the contact panel).
//
// The board used to seed its columns from the first page and never look at a
// later one, so a lead marked Cold stayed drawn in its column until a reload:
// the press was saved, the column's count (a prop) dropped, the card (state)
// did not move. This is the one rule for taking the later pages.
//
//   - A column the server sent WHOLE (the funnel view, a manual board) is the
//     server's list, in the server's order. What a reload would show.
//   - A column the server sent the FIRST PAGE of (the Off funnel piles, 50
//     cards and a total) cannot be rebuilt from that page: the cards fetched
//     with "Load more" are not in it. So:
//       · the server reports the column unchanged (same first page, same
//         total) → keep what was loaded beyond the first page, and take the
//         first page's cards fresh;
//       · anything else → start again from the server's first page. The pages
//         loaded beyond it are dropped, because nothing here can say which of
//         those cards is still in the column, and "Load more" pages by the
//         number of cards loaded, which only lines up again from a known page.
//
// Pure: no React, no IO. Deals are compared by id only.

const byStage = (deals) => {
  const m = new Map()
  for (const d of deals || []) {
    if (!d) continue
    const list = m.get(d.stage_id)
    if (list) list.push(d)
    else m.set(d.stage_id, [d])
  }
  return m
}

const sameIds = (a, b) => a.length === b.length && a.every((d, i) => d.id === b[i].id)

/**
 * The columns to draw once the server has delivered `next`.
 *
 * @param {Record<string, object[]>|null} shown  stage id → the cards drawn now
 * @param {{ deals: object[], counts: Record<string, number> }|null} prev
 *   the server page the board adopted last (what `shown` was built from)
 * @param {{ stages: Array<{ id: string }>, deals: object[], counts: Record<string, number> }} next
 *   the server page just delivered
 * @returns {Record<string, object[]>} stage id → cards, one entry per stage of `next`
 */
export function adoptServerPage(shown, prev, next) {
  const nextPages = byStage(next.deals)
  const prevPages = byStage(prev?.deals)
  const columns = {}
  for (const stage of next.stages || []) {
    const page = nextPages.get(stage.id) || []
    const total = next.counts?.[stage.id] ?? page.length
    const drawn = shown?.[stage.id]
    // The whole column, or a column never drawn: the server's list is it.
    if (page.length >= total || !drawn) { columns[stage.id] = page; continue }

    const was = prevPages.get(stage.id) || []
    const wasTotal = prev?.counts?.[stage.id] ?? was.length
    if (wasTotal !== total || !sameIds(was, page)) { columns[stage.id] = page; continue }

    // Unchanged on the server: its first page, fresh, then whatever was
    // loaded beyond it.
    const inPage = new Set(page.map((d) => d.id))
    columns[stage.id] = [...page, ...drawn.filter((d) => !inPage.has(d.id))]
  }
  return columns
}
