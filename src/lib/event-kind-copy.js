// event-kind-copy — the ONE kind-keyed copy map for the public event pages.
//
// Every string that differs by event kind (race, workshop, seminar, open day,
// masterclass, lead gen) lives here: the signup widget's labels
// (RaceSignupWidget), the confirmed page's heading and sentence
// (RaceConfirmedPage, `confirmed`) and the "booking opens" block
// (EventOpensSoon, `opensLabel`). Adding a kind = one entry. The 'race' entry
// holds the original strings so a race reads exactly as it did before the
// multi-kind extension. It moved out of RaceSignupWidget.jsx (EVENTCONFIRM.1)
// so the confirmed page reads the same map without importing the widget.
//
// Pure: no React, no IO.

// W1.S1b — the members-only copy names the studio's brand (the payload's
// organization_name, HOST-CONSENT.1), never a literal gym; with no brand it
// reads as plain "member".
export const memberOf = (brand) => (brand ? `${brand} member` : 'member')
export const accountOf = (brand) => (brand ? `${brand} account` : 'member account')

// EVENTCONFIRM.1 — the confirmed page's words, by kind. `places` is how many
// places the entry holds (the team's size); one place is a person, never a
// "team". `sentence` answers three parts so the page can set one in bold:
// { before, strong, after }. `fact` is the pass's "how many" cell.
const plural = (n, one, many) => (n === 1 ? one : many)
const spotsBooked = (verb) => ({
  sentence: ({ eventName, places }) => (places > 1
    ? { before: `${places} spots are ${verb} for `, strong: eventName, after: '.' }
    : { before: `Your spot is ${verb} for `, strong: eventName, after: '.' }),
  fact: ({ places }) => ({ label: 'Places', value: `${places} ${plural(places, 'place', 'places')}` }),
  whatsNext: "We'll send a reminder the day before. Arrive 10-15 minutes before the start.",
})
const CONFIRMED = {
  race: {
    title: "You're in",
    sentence: ({ eventName, teamName, places }) => (places > 1 && teamName
      ? { before: 'Team ', strong: teamName, after: ` is registered for ${eventName}.` }
      : { before: "You're registered for ", strong: eventName, after: '.' }),
    fact: ({ places }) => (places > 1 ? { label: 'Team', value: `${places}-person` } : { label: 'Entry', value: 'Solo' }),
    whatsNext: "We'll email a reminder the day before with parking + check-in details. Arrive 10-15 minutes before your wave. Bring water, a towel, and your race-day energy. See you on the start line.",
  },
  booked: { title: "You're booked", ...spotsBooked('booked') },
  reserved: { title: 'Spot reserved', ...spotsBooked('reserved') },
  lead: {
    title: "You're signed up",
    sentence: ({ eventName }) => ({ before: "You're signed up for ", strong: eventName, after: '.' }),
    fact: () => null,
    whatsNext: "We'll be in touch.",
  },
}

/**
 * The confirmed page's copy for one entry. Pure.
 * @param {string|null|undefined} kind  race_events.kind (unknown = race)
 * @param {{ eventName?: string|null, teamName?: string|null, places?: number|null }} entry
 * @returns {{ title: string, sentence: { before: string, strong: string, after: string }, fact: { label: string, value: string }|null, whatsNext: string }}
 */
export function confirmedCopy(kind, { eventName = '', teamName = '', places = 1 } = {}) {
  const c = copyFor(kind).confirmed
  const n = Number.isInteger(places) && places > 0 ? places : 1
  const args = { eventName: eventName || 'the event', teamName: teamName || '', places: n }
  return { title: c.title, sentence: c.sentence(args), fact: c.fact(args), whatsNext: c.whatsNext }
}

export const KIND_COPY = {
  race: {
    sidebarTimeOne: (t) => `Wave at ${t}`,
    showWavePicker: true,
    showTeamName: true,
    headingTitle: 'Register your team',
    headingSubtitle: "You're registering as the team captain. Add your teammates below.",
    captainSectionLabel: 'You (team captain)',
    membersSectionLabel: 'Your teammates',
    sizeLabel: 'Team size *',
    sizeButtonSuffix: 'person',
    submitFreeLabel: 'Register team',
    submitPaidLabel: (price) => `Register and pay ${price}`,
    closedFull: 'This race is full.',
    opensLabel: 'Registration opens',
    confirmed: CONFIRMED.race,
    closedNotYet: "Registration hasn't opened yet for this race.",
    closedClosed: 'Registration has closed for this race.',
    membersOnlyExtra: (brand) => ` This race is members-only: every team member must be a verified ${memberOf(brand)}.`,
    membersOnlyBlock: (n, brand) =>
      `This is a members-only race. We couldn't verify membership for ${n} team member(s). Make sure everyone uses the email on their ${accountOf(brand)}.`,
  },
  workshop: {
    sidebarTimeOne: (t) => `Starts at ${t}`,
    showWavePicker: false,
    showTeamName: false,
    headingTitle: 'Book your spot',
    headingSubtitle: "Add anyone joining you below — every spot captures a name and email.",
    captainSectionLabel: 'Your details',
    membersSectionLabel: 'Other attendees',
    sizeLabel: 'How many spots? *',
    sizeButtonSuffix: 'spot',
    submitFreeLabel: 'Book spot',
    submitPaidLabel: (price) => `Book and pay ${price}`,
    closedFull: 'This workshop is full.',
    opensLabel: 'Booking opens',
    confirmed: CONFIRMED.booked,
    closedNotYet: "Bookings haven't opened yet for this workshop.",
    closedClosed: 'Bookings have closed for this workshop.',
    membersOnlyExtra: (brand) => ` This workshop is members-only: every attendee must be a verified ${memberOf(brand)}.`,
    membersOnlyBlock: (n, brand) =>
      `This is a members-only workshop. We couldn't verify membership for ${n} attendee(s). Make sure everyone uses the email on their ${accountOf(brand)}.`,
  },
  seminar: {
    sidebarTimeOne: (t) => `Starts at ${t}`,
    showWavePicker: false,
    showTeamName: false,
    headingTitle: 'Book your spot',
    headingSubtitle: "Add anyone joining you below — every spot captures a name and email.",
    captainSectionLabel: 'Your details',
    membersSectionLabel: 'Other attendees',
    sizeLabel: 'How many spots? *',
    sizeButtonSuffix: 'spot',
    submitFreeLabel: 'Book spot',
    submitPaidLabel: (price) => `Book and pay ${price}`,
    closedFull: 'This seminar is full.',
    opensLabel: 'Booking opens',
    confirmed: CONFIRMED.booked,
    closedNotYet: "Bookings haven't opened yet for this seminar.",
    closedClosed: 'Bookings have closed for this seminar.',
    membersOnlyExtra: (brand) => ` This seminar is members-only: every attendee must be a verified ${memberOf(brand)}.`,
    membersOnlyBlock: (n, brand) =>
      `This is a members-only seminar. We couldn't verify membership for ${n} attendee(s). Make sure everyone uses the email on their ${accountOf(brand)}.`,
  },
  open_day: {
    sidebarTimeOne: (t) => `Starts at ${t}`,
    showWavePicker: false,
    showTeamName: false,
    headingTitle: 'Reserve your spot',
    headingSubtitle: "Add anyone joining you below — every spot captures a name and email.",
    captainSectionLabel: 'Your details',
    membersSectionLabel: 'Other attendees',
    sizeLabel: 'How many spots? *',
    sizeButtonSuffix: 'spot',
    submitFreeLabel: 'Reserve spot',
    submitPaidLabel: (price) => `Reserve and pay ${price}`,
    closedFull: 'This open day is full.',
    opensLabel: 'Reservations open',
    confirmed: CONFIRMED.reserved,
    closedNotYet: "Reservations haven't opened yet for this open day.",
    closedClosed: 'Reservations have closed for this open day.',
    membersOnlyExtra: (brand) => ` This open day is members-only: every attendee must be a verified ${memberOf(brand)}.`,
    membersOnlyBlock: (n, brand) =>
      `This is a members-only open day. We couldn't verify membership for ${n} attendee(s). Make sure everyone uses the email on their ${accountOf(brand)}.`,
  },
  masterclass: {
    sidebarTimeOne: (t) => `Starts at ${t}`,
    showWavePicker: false,
    showTeamName: false,
    headingTitle: 'Book your spot',
    headingSubtitle: "Add anyone joining you below — every spot captures a name and email.",
    captainSectionLabel: 'Your details',
    membersSectionLabel: 'Other attendees',
    sizeLabel: 'How many spots? *',
    sizeButtonSuffix: 'spot',
    submitFreeLabel: 'Book spot',
    submitPaidLabel: (price) => `Book and pay ${price}`,
    closedFull: 'This masterclass is full.',
    opensLabel: 'Booking opens',
    confirmed: CONFIRMED.booked,
    closedNotYet: "Bookings haven't opened yet for this masterclass.",
    closedClosed: 'Bookings have closed for this masterclass.',
    membersOnlyExtra: (brand) => ` This masterclass is members-only: every attendee must be a verified ${memberOf(brand)}.`,
    membersOnlyBlock: (n, brand) =>
      `This is a members-only masterclass. We couldn't verify membership for ${n} attendee(s). Make sure everyone uses the email on their ${accountOf(brand)}.`,
  },
  // Lead Gen — a pure name/email/phone capture form. No team, no wave,
  // no pricing. The size selector hides itself (allowed_team_sizes is
  // [1]); team-name + wave picker are off; isLeadGen tells the submit
  // handler to skip the wave requirement.
  lead_gen: {
    sidebarTimeOne: () => '',
    showWavePicker: false,
    showTeamName: false,
    isLeadGen: true,
    headingTitle: 'Sign up',
    headingSubtitle: "Pop your details in below and we'll be in touch.",
    captainSectionLabel: 'Your details',
    membersSectionLabel: '',
    sizeLabel: '',
    sizeButtonSuffix: '',
    submitFreeLabel: 'Sign up',
    submitPaidLabel: () => 'Sign up',
    closedFull: 'This form is closed.',
    opensLabel: 'Opens',
    confirmed: CONFIRMED.lead,
    closedNotYet: "This form isn't open yet.",
    closedClosed: 'This form is closed.',
    membersOnlyExtra: () => '',
    membersOnlyBlock: () => '',
  },
}

export const copyFor = (k) => KIND_COPY[k] || KIND_COPY.race
