// HOSTAPP.1 — which events a person has: their studio's, their own as a host,
// both (the list then has a switch), or none (no Events in the menu). Pure.
export const SIDE_LABELS = Object.freeze({ studio: 'Studio', mine: 'My events' })

export function eventSides({ studio, host }) {
  return [studio ? 'studio' : null, host?.id ? 'mine' : null].filter(Boolean)
}
