// A press on the Setup tab: POST to /api/staff/<path>. `lost` = what to say when no answer came back.
export async function post(path, body, lost) {
  try {
    const res = await fetch(`/api/staff/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    return res.ok && data.success ? { data: data.data } : { error: data.error || 'That did not work. Try again.' }
  } catch {
    return { error: lost }
  }
}
