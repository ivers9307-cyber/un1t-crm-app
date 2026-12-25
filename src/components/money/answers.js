// What to say when a request threw. Our own `throw new Error(json.error)` has
// the server's words in it. Anything else (the connection dropped, the answer
// was not one we can read) says nothing about what the server did, so a change
// is "not known", never "failed" and never "done".

const isOurs = (e) => e?.name === 'Error' && !!e.message

export const NOT_KNOWN = 'No answer came back, so it is not known whether this went through. Check before trying again.'

/** After a change was asked for. */
export const changeProblem = (e, fallback = NOT_KNOWN) => (isOurs(e) ? e.message : fallback)

/** After a list or a figure was asked for. */
export const readProblem = (e, what) => (isOurs(e) ? e.message : `Could not load ${what}. Try again.`)
