// REVOLUTFIT.1 — Revolut's embed.js writes `min-width: 400px` on the iframe it
// puts in the mount point, wider than any phone card, so the pay button ran
// off the side of the screen. The page inside the frame is fluid, so the
// minimum is lifted. `!` because theirs is an inline style. Goes on the mount
// point itself (the iframe's direct parent).
export const REVOLUT_FIT_CLS = '[&>iframe]:!min-w-0'
