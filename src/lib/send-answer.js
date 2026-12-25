// What to say when a press on a sending screen got no answer. The request may
// have gone through, so it is never called failed and never called sent: a
// second press could message the same people twice.

/**
 * @param {string} what   finishes "it is not known whether …"
 * @param {string} where  the place that tells: Sent, unless the thing never gets there
 */
export const notKnown = (what, where = 'Sent') =>
  `No answer came back, so it is not known whether ${what}. Check ${where} before trying again.`

/** A save that got no answer. Saving the same draft again is safe. */
export const SAVE_NOT_KNOWN =
  'No answer came back, so it is not known whether your changes were saved. Everything you typed is still here. Saving does not send anything.'

/**
 * Read a request that answers JSON. A lost connection, or a gateway's own page
 * in place of our JSON, throws `unknown`; anything our server said comes back.
 */
export async function readAnswer(request, unknown) {
  try {
    const res = await request
    return { res, body: await res.json() }
  } catch {
    throw new Error(unknown)
  }
}

/** True when a campaignRequest() result never carried our server's answer. */
export const neverAnswered = (result) =>
  !result.ok && (result.status === 0 || /^Request failed \(5\d\d\)$/.test(result.error || ''))
