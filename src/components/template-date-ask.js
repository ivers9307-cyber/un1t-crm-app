// TPLLOCK.1 — an email made from an approved template, going out after the date
// it names. The server answers 409 `template_date` with the sentence; the
// person is asked, and a yes sends again saying so. It never blocks them.

/**
 * @param {(q: object) => Promise<boolean>} ask from useAsk()
 * @param {string} confirmLabel
 * @param {(body?: { confirm_template_date: true }) => Promise<{ code?: string, error?: string }>} post
 * @returns what the last request answered, or null when the person said no
 */
export async function askPastDate(ask, confirmLabel, post) {
  const first = await post()
  if (first?.code !== 'template_date') return first
  const yes = await ask({ title: 'The date in this email', body: first.error, confirmLabel, cancelLabel: 'Go back' })
  return yes ? post({ confirm_template_date: true }) : null
}
