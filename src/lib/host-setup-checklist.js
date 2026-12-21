// HOSTSETUP.1 — the "Get set up" list on the host portal home.
//
// A new host had no list of what stands between them and a first sale: the
// home page warned about Stripe (with nothing to press) and said nothing else.
// `hostSetupChecklist` maps the state the home page has already read to a
// short list, each item saying whether it is done and where it is fixed. Pure:
// no reads, no clock.
//
// What counts:
//   - payments   only for a host on the Stripe rail (a Revolut host never
//                sees the word Stripe). Done is hostPaymentsState 'ready':
//                the stored row, never a return address.
//   - event      the host has made an event.
//   - on_sale    one of their events is, or has been, published. Not done, it
//                names the event the host would publish next and what the
//                publish checks say is stopping it (loadHostPublishBlockers,
//                the same judgement the Publish button makes).
// What only informs:
//   - sender     whether email to the host's list can be sent. Staff set the
//                sending address up; the host can do nothing about it, so it
//                never keeps the list open and is not counted.
// The list hides itself (`show: false`) once every item that counts is done.
// Whether a share link was copied cannot be known, so it is not an item.

import { hostPaymentsState } from './host-stripe-setup'

const PUBLISHED = 'published'
const HOST_CAN_ACT = new Set(['draft', 'rejected'])

/**
 * The event the host would put on sale next: one they can act on (a draft, or
 * one sent back for changes) before one waiting on review; the soonest dated
 * first, an undated one last. null when every event is published or there are
 * none. Pure.
 * @param {Array<{ id: string, status?: string, race_date?: string|null }>|null} events
 */
export function nextEventToPublish(events) {
  const open = (events || []).filter((e) => e && e.status !== PUBLISHED)
  if (open.length === 0) return null
  const rank = (e) => (HOST_CAN_ACT.has(e.status) ? 0 : 1)
  const date = (e) => e.race_date || '9999-12-31'
  return [...open].sort((a, b) => rank(a) - rank(b) || date(a).localeCompare(date(b)) || String(a.id).localeCompare(String(b.id)))[0]
}

function paymentsItem(host) {
  const state = hostPaymentsState(host)
  if (state === 'not_applicable') return null
  const base = { key: 'payments', title: 'Set up payments', state, counts: true }
  if (state === 'ready') return { ...base, done: true, detail: 'Card payments are ready.' }
  if (state === 'none') {
    return {
      ...base, done: false, action: 'stripe', actionLabel: 'Set up payments',
      detail: 'Connect a Stripe account so your events can take card payments. Stripe asks for your business and bank details; it takes about ten minutes.',
    }
  }
  return {
    ...base, done: false, action: 'stripe', actionLabel: 'Finish setting up payments',
    detail: host.details_submitted
      ? 'Stripe has your details and is checking them. If Stripe has asked you for anything more, finish it here.'
      : 'Your Stripe account is started but not finished, so card payments cannot be taken yet.',
  }
}

function onSaleItem(events, blockers, brandName) {
  const base = { key: 'on_sale', title: 'Put your first event on sale', counts: true }
  if (events.some((e) => e.status === PUBLISHED)) return { ...base, done: true, detail: 'You have put an event on sale.' }
  const next = nextEventToPublish(events)
  if (!next) return { ...base, done: false, detail: 'Create an event first.' }
  const name = next.name || 'Your event'
  if (next.status === 'pending_review') {
    return { ...base, done: false, detail: `${name} is waiting for ${brandName || 'the team'} to approve it. You do not need to do anything.`, href: `/host/events/${next.id}`, hrefLabel: 'Open the event' }
  }
  const href = `/host/events/${next.id}/setup`
  // undefined: the checks could not be read. Say nothing rather than "nothing is stopping it".
  if (blockers === undefined || blockers === null) {
    return { ...base, done: false, detail: `${name} is not on sale yet.`, href, hrefLabel: 'Open the event' }
  }
  if (blockers.length === 0) {
    return { ...base, done: false, detail: `${name} is ready. Open it and press Publish.`, href, hrefLabel: 'Open the event' }
  }
  return {
    ...base, done: false, href, hrefLabel: 'Open the event',
    detail: `${name} cannot go on sale yet:`,
    reasons: blockers.filter((b) => b?.message).map((b) => ({ code: b.code || 'blocker', message: b.message })),
  }
}

function senderItem(sender, brandName) {
  if (!sender) return null
  const base = { key: 'sender', title: 'Email to your list', counts: false, info: true }
  if (sender.verified && sender.email) return { ...base, done: true, detail: `Your emails are sent from ${sender.email}.` }
  return { ...base, done: false, detail: `Not set up yet. ${brandName || 'The team'} sets up your sending address for you; there is nothing for you to do.` }
}

/**
 * @param {object} args
 * @param {object} args.host  the stored host row (payment_provider, stripe_connected_account_id, charges_enabled, details_submitted)
 * @param {Array<object>|null} args.events  the host's events (id, name, status, race_date); null when they could not be read
 * @param {Array<{ message: string }>|null} [args.blockers]  the publish blockers of nextEventToPublish(events); null/undefined when not read
 * @param {{ verified: boolean, email: string|null }|null} [args.sender]  null when not read: the item is left out
 * @param {string} [args.brandName]  the organisation the host runs events through
 * @returns {{ show: boolean, items: Array<object>, done: number, total: number }}
 */
export function hostSetupChecklist({ host, events, blockers = null, sender = null, brandName = '' }) {
  const items = []
  const payments = paymentsItem(host)
  if (payments) items.push(payments)
  if (Array.isArray(events)) {
    items.push(events.length > 0
      ? { key: 'event', title: 'Create your first event', counts: true, done: true, detail: 'You have created an event.' }
      : { key: 'event', title: 'Create your first event', counts: true, done: false, detail: 'Name it, pick a date and add a session.', href: '/host/events/new', hrefLabel: 'Create an event' })
    items.push(onSaleItem(events, blockers, brandName))
  }
  const counted = items.filter((i) => i.counts)
  const done = counted.filter((i) => i.done).length
  const show = counted.length > 0 && done < counted.length
  // The sending address only informs, and only while the list is open.
  const info = show ? senderItem(sender, brandName) : null
  if (info) items.push(info)
  return { show, items, done, total: counted.length }
}
