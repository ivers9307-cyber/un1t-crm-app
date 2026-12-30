// One request from a setup step. Returns { data } or { error } in plain words.
export async function send(url, options) {
  try {
    const res = await fetch(url, options)
    const body = await res.json().catch(() => ({}))
    if (res.ok && body.success) return { data: body.data || {} }
    return { error: body.issues?.[0]?.message || body.error || 'That did not work. Try again.' }
  } catch {
    return { error: 'No answer came back. Check your connection and try again.' }
  }
}
export const sendJson = (url, body) => send(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
