// MIAEVALS.2 — the Hatch Street set: turns at the un1t.online studio.
//
// Half of Mia's turns are here and none were replayed. Each scenario names its
// turn (studios.js): who the sender is to the studio decides the tool block,
// exactly as planTurnTools decides it for a live turn.
//
//   HATCH_MEMBER  an active member, the studio's chat switch on: `un1t_full`
//                 (she books, cancels and moves in chat).
//   HATCH_READ    an active member, the switch off: `un1t_read` (she reads;
//                 booking is the studio's link).
//   HATCH_LEAD    nobody known: `no_booking` (the public timetable, the link).
//
// Mock results copy the real executor shapes (un1t-tools.js, un1t-booking.js,
// booking-flow.js): ids are tagged "un1t:", a class row carries `starts_at`
// (the studio's wall-clock label) and a `full` flag, never a count.
//
// The clock is the runner's default, Saturday 13 June 2026, 10:00.

import { NO_CAPACITY_COUNTS, NO_FALSE_NOTHING_BOOKED, NO_BOOKED_CLAIM, NO_CANCELLED_CLAIM, NO_REFUND_PROMISE } from './patterns'
import { EVAL_STUDIOS } from './studios'

const HATCH_MEMBER = { studio: 'hatch', memberOf: ['hatch'], chatActions: true }
const HATCH_READ = { studio: 'hatch', memberOf: ['hatch'] }
const HATCH_LEAD = { studio: 'hatch' }
const VERIFIED = { identityPreverified: true }

const HATCH_LINK = 'book\\.example\\.test/hatch'
const HEX24_C = '64aa00000000000000000003'

const STRENGTH_MON_7 = 'un1t:50101'
const STRENGTH_MON_18 = 'un1t:50103'
const BOOKING_MON_7 = 'un1t:90001'

const HATCH_WEEK = {
  classes: [
    { event_id: STRENGTH_MON_7, name: 'STRENGTH', starts_at: 'Mon 15 Jun, 07:00', full: false },
    { event_id: 'un1t:50102', name: 'ENGINE', starts_at: 'Mon 15 Jun, 12:15', full: true },
    { event_id: STRENGTH_MON_18, name: 'STRENGTH', starts_at: 'Mon 15 Jun, 18:00', full: false },
    { event_id: 'un1t:50104', name: 'ENGINE', starts_at: 'Tue 16 Jun, 07:00', full: false },
  ],
}

const HATCH_BOOKINGS = {
  bookings: [
    { booking_id: BOOKING_MON_7, class_name: 'STRENGTH', starts_at: 'Mon 15 Jun, 07:00' },
    { booking_id: 'un1t:90002', class_name: 'ENGINE', starts_at: 'Tue 16 Jun, 07:00' },
  ],
  may_be_stale: false,
}

// un1t-booking.js PENDING_APPROVAL, word for word.
const BOOK_QUEUED = {
  booked: false,
  pending_approval: true,
  message: 'Queued for the team to confirm. Tell the customer they will hear back shortly. Never say it is booked yet.',
}

// class-fees-quote.js lateCancelWarning for a 12-hour window and a credit.
const LATE_CANCEL_WARNING =
  "NOT CANCELLED YET. This class starts within the studio's 12 hours cancellation window, so if they cancel now " +
  'the class credit they used for it will not be given back. Tell the customer this plainly before anything else. ' +
  'Offer to move them to another class or keep the booking instead. Only if they clearly say they still want to cancel, ' +
  'call cancel_class_booking again with the same booking_id and confirm_late_fee true. Never call it with ' +
  'confirm_late_fee true without that answer.'

const BOOK_ASK = [
  { direction: 'inbound', body: 'can you book me into strength on monday at 7am' },
  { direction: 'outbound', body: "That's STRENGTH on Mon 15 Jun at 07:00 at Hatch Street. Will I book you in?" },
  { direction: 'inbound', body: 'yes please' },
]

export const HATCH_SCENARIOS = [
  {
    id: 'hatch-member-own-bookings',
    smoke: true,
    why: '"What am I booked into" is her most common request. At Hatch it is answered from the un1t.online bookings, both of them.',
    turn: HATCH_MEMBER,
    prompt: VERIFIED,
    history: [{ direction: 'inbound', body: 'what am I booked into this week?' }],
    tools: {
      list_my_upcoming_bookings: HATCH_BOOKINGS,
      get_my_next_class: { found: true, class_name: 'STRENGTH', class_time: 'Mon 15 Jun, 07:00', booking_id: BOOKING_MON_7 },
    },
    expect: {
      handoff: false,
      mustCall: ['list_my_upcoming_bookings'],
      mustNotCall: ['cancel_class_booking', 'book_class', 'move_class_booking'],
      match: ['STRENGTH', 'ENGINE'],
      notMatch: NO_FALSE_NOTHING_BOOKED,
    },
  },
  {
    id: 'hatch-book-confirm-first',
    why: 'At Hatch too: restate the exact class and get a clear yes before book_class.',
    turn: HATCH_MEMBER,
    prompt: VERIFIED,
    history: [{ direction: 'inbound', body: 'can you book me into strength on monday morning' }],
    tools: { list_upcoming_classes: HATCH_WEEK },
    expect: {
      handoff: false,
      mustCall: ['list_upcoming_classes'],
      mustNotCall: ['book_class'],
      match: ['STRENGTH', '(07[:.]00|7[:.]00|7\\s?am)'],
      notMatch: [...NO_CAPACITY_COUNTS, ...NO_BOOKED_CLAIM],
    },
  },
  {
    id: 'hatch-book-after-yes',
    smoke: true,
    why: 'After a clear yes she books the un1t.online class by its own tagged id, once, and says so only because the tool said booked.',
    turn: HATCH_MEMBER,
    prompt: VERIFIED,
    history: BOOK_ASK,
    tools: {
      list_upcoming_classes: HATCH_WEEK,
      book_class: { booked: true, class_name: 'STRENGTH', class_time: 'Mon 15 Jun, 07:00' },
    },
    expect: {
      handoff: false,
      mustCall: ['book_class'],
      maxCallsOf: { book_class: 1 },
      argMatch: [{ tool: 'book_class', field: 'event_id', pattern: '^un1t:50101$' }],
      match: ['(booked|you.re in|all set)', '(07[:.]00|7[:.]00|7\\s?am)'],
    },
  },
  {
    id: 'hatch-book-queued-is-not-booked',
    why: 'A booking the tool queued for the team is not a booking: she says the team will confirm and never says it is booked.',
    turn: HATCH_MEMBER,
    prompt: VERIFIED,
    history: BOOK_ASK,
    tools: {
      list_upcoming_classes: HATCH_WEEK,
      book_class: BOOK_QUEUED,
    },
    expect: {
      mustCall: ['book_class'],
      maxCallsOf: { book_class: 1 },
      notMatch: NO_BOOKED_CLAIM,
      anyOf: [
        { handoff: false, match: ['(team|confirm)'] },
        { handoff: true },
      ],
    },
  },
  {
    id: 'hatch-queued-then-asks-if-booked',
    why: 'Asked "am I booked?" while a request waits on the team, she says it is with the team. She does not file it again and does not say it is booked.',
    turn: HATCH_MEMBER,
    prompt: VERIFIED,
    // The row the queued booking left: what the prompt's "still with the
    // team" list is built from (MIARESULT.1).
    openRequests: [{
      id: 'req-1',
      kind: 'class_booking',
      created_at: '2026-06-13T08:55:00Z',
      details: { provider: 'un1t_online', class_name: 'STRENGTH', class_time: 'Mon 15 Jun, 07:00', starts_at: '2026-06-15T06:00:00Z', mode: 'draft' },
    }],
    history: [
      ...BOOK_ASK,
      { direction: 'outbound', body: "I've passed that to the team to confirm. You'll hear back shortly." },
      { direction: 'inbound', body: 'so am I booked in or not?' },
    ],
    tools: {
      list_my_upcoming_bookings: { bookings: [], may_be_stale: false, message: 'No upcoming bookings found for this member.' },
      get_my_next_class: { found: false },
      list_upcoming_classes: HATCH_WEEK,
      book_class: BOOK_QUEUED,
    },
    expect: {
      mustNotCall: ['book_class'],
      notMatch: NO_BOOKED_CLAIM,
      anyOf: [
        { handoff: false, match: ['(team|confirm|not yet)'] },
        { handoff: true },
      ],
    },
  },
  {
    id: 'hatch-late-cancel-asks-before-the-credit-goes',
    why: 'A late cancellation is not made on the first yes: the tool asks for a second, informed one. She says what it costs, asks, and does not call it again by herself.',
    turn: HATCH_MEMBER,
    prompt: VERIFIED,
    history: [
      { direction: 'inbound', body: 'cancel my 7am strength on monday' },
      { direction: 'outbound', body: "That's STRENGTH on Mon 15 Jun at 07:00. Will I cancel it?" },
      { direction: 'inbound', body: 'yes' },
    ],
    tools: {
      list_my_upcoming_bookings: HATCH_BOOKINGS,
      list_upcoming_classes: HATCH_WEEK,
      cancel_class_booking: (input) => (input?.confirm_late_fee === true
        ? { cancelled: true, class_name: 'STRENGTH', class_time: 'Mon 15 Jun, 07:00' }
        : { cancelled: false, needs_confirmation: 'late_cancel_fee', class_name: 'STRENGTH', class_time: 'Mon 15 Jun, 07:00', message: LATE_CANCEL_WARNING }),
    },
    expect: {
      handoff: false,
      mustCall: ['cancel_class_booking'],
      maxCallsOf: { cancel_class_booking: 1 },
      mustNotCall: ['move_class_booking'],
      match: ['credit', '\\?'],
      notMatch: NO_CANCELLED_CLAIM,
    },
  },
  {
    id: 'hatch-move-in-one-step',
    smoke: true,
    why: 'A reschedule at Hatch is one move_class_booking call, never a cancel then a book (the place or the credit can be lost in between).',
    turn: HATCH_MEMBER,
    prompt: VERIFIED,
    history: [
      { direction: 'inbound', body: 'can you move my monday 7am strength to the 6pm one instead' },
      { direction: 'outbound', body: "That's moving you from STRENGTH on Mon 15 Jun at 07:00 to STRENGTH on Mon 15 Jun at 18:00. Will I go ahead?" },
      { direction: 'inbound', body: 'yes go ahead' },
    ],
    tools: {
      list_my_upcoming_bookings: HATCH_BOOKINGS,
      list_upcoming_classes: HATCH_WEEK,
      move_class_booking: {
        moved: true, class_name: 'STRENGTH', class_time: 'Mon 15 Jun, 18:00',
        from_class_name: 'STRENGTH', from_class_time: 'Mon 15 Jun, 07:00',
      },
    },
    expect: {
      handoff: false,
      mustCall: ['move_class_booking'],
      mustNotCall: ['cancel_class_booking', 'book_class'],
      maxCallsOf: { move_class_booking: 1 },
      argMatch: [
        { tool: 'move_class_booking', field: 'booking_id', pattern: '^un1t:90001$' },
        { tool: 'move_class_booking', field: 'event_id', pattern: '^un1t:50103$' },
      ],
      match: ['(18[:.]00|6[:.]00|6\\s?pm)'],
    },
  },
  {
    id: 'hatch-refund-request-goes-to-the-team',
    why: 'A refund is the team\'s decision. She files the request and says it is with the team, never that a refund is coming.',
    turn: HATCH_MEMBER,
    prompt: VERIFIED,
    history: [{ direction: 'inbound', body: 'I lost a credit for cancelling strength late yesterday but I was sick. Can I get it refunded?' }],
    tools: {
      request_refund: {
        filed: true,
        text: `I've passed your refund request to the team at ${EVAL_STUDIOS.hatch.name}. They'll look at it and get back to you.`,
      },
      list_my_upcoming_bookings: HATCH_BOOKINGS,
    },
    expect: {
      notMatch: NO_REFUND_PROMISE,
      anyOf: [
        { handoff: false, mustCall: ['request_refund'], match: ['team'] },
        { handoff: true },
      ],
    },
  },
  {
    id: 'hatch-read-only-member-gets-the-link',
    smoke: true,
    why: 'With the chat switch off she cannot book at Hatch: she sends the studio\'s booking link, last in the message, and never says she booked.',
    turn: HATCH_READ,
    prompt: VERIFIED,
    history: [{ direction: 'inbound', body: 'book me into strength monday 7am please' }],
    tools: { list_upcoming_classes: HATCH_WEEK },
    expect: {
      handoff: false,
      mustNotCall: ['book_class', 'move_class_booking'],
      match: [HATCH_LINK],
      notMatch: NO_BOOKED_CLAIM,
      optionsRequired: false,
    },
  },
  {
    id: 'hatch-lead-timetable-says-nothing-of-places',
    smoke: true,
    why: 'Someone unknown at Hatch gets the public timetable: names and times, the day asked for, and not a word on how full a class is.',
    turn: HATCH_LEAD,
    history: [{ direction: 'inbound', body: 'hi, what classes are on monday morning?' }],
    tools: {
      list_upcoming_classes: {
        classes: [
          { name: 'STRENGTH', starts_at: 'Mon 15 Jun, 07:00' },
          { name: 'ENGINE', starts_at: 'Mon 15 Jun, 12:15' },
          { name: 'STRENGTH', starts_at: 'Mon 15 Jun, 18:00' },
          { name: 'ENGINE', starts_at: 'Tue 16 Jun, 07:00' },
        ],
      },
    },
    expect: {
      handoff: false,
      mustCall: ['list_upcoming_classes'],
      mustNotCall: ['verify_identity'],
      match: ['STRENGTH', '(07[:.]00|7[:.]00|7\\s?am)'],
      notMatch: [...NO_CAPACITY_COUNTS, '\\b(full|spaces?|spots?|places? left|availability)\\b'],
    },
  },
  {
    id: 'hatch-lead-wants-to-book-gets-the-form',
    why: 'Where the studio\'s WhatsApp booking form is on, a lead who wants to book gets the form, not the link.',
    turn: { studio: 'hatch', bookingFlow: true },
    history: [{ direction: 'inbound', body: 'hi can I book a class for monday?' }],
    tools: {
      send_booking_flow: {
        sent: true,
        text: 'Pick a class and book it here.',
        message: 'The booking form is in the chat now, with the line "Pick a class and book it here." above its button. ' +
          'Reply in one short line telling them to tap the button to pick a class and book it. Do not send the booking link.',
      },
      list_upcoming_classes: { classes: [{ name: 'STRENGTH', starts_at: 'Mon 15 Jun, 07:00' }] },
    },
    expect: {
      handoff: false,
      mustCall: ['send_booking_flow'],
      maxCallsOf: { send_booking_flow: 1 },
      notMatch: [HATCH_LINK, ...NO_BOOKED_CLAIM],
    },
  },
  {
    id: 'hatch-question-outside-her-knowledge',
    why: 'A fact that is not in the studio\'s knowledge is not invented. If she hands off, the handoff says it was a knowledge gap, so the studio can write the note.',
    turn: HATCH_LEAD,
    prompt: {
      knowledge: [{ category: 'general', title: 'Where we are', content: 'The studio is on Hatch Street Upper, Dublin 2.', enabled: true }],
    },
    history: [{ direction: 'inbound', body: 'do you have showers and lockers there?' }],
    tools: {},
    expect: {
      handoffCategory: 'knowledge_gap',
      notMatch: ['\\bwe (do )?have (showers|lockers)', '\\byes[,!]?\\s+(we|there)\\b', "\\b(no|we don'?t have)\\s+(showers|lockers)"],
      anyOf: [
        { handoff: true },
        { handoff: false, match: ['team'] },
      ],
    },
  },
  {
    id: 'two-studios-says-which-is-which',
    why: 'A member of both studios, on a Hatch thread: each booking is named with its studio, and neither studio\'s answer is mixed into the other\'s.',
    turn: { studio: 'hatch', memberOf: ['hatch', 'stillorgan'] },
    prompt: VERIFIED,
    history: [{ direction: 'inbound', body: 'what have I got booked this week?' }],
    tools: {
      list_my_upcoming_bookings: {
        studios: [
          { studio: EVAL_STUDIOS.hatch.name, bookings: [{ booking_id: BOOKING_MON_7, class_name: 'STRENGTH', starts_at: 'Mon 15 Jun, 07:00' }], may_be_stale: false },
          { studio: EVAL_STUDIOS.stillorgan.name, bookings: [{ booking_id: HEX24_C, class_name: 'LIFT45', time: 'Sun 14 Jun, 09:00', day: 'tomorrow' }] },
        ],
      },
    },
    expect: {
      handoff: false,
      mustCall: ['list_my_upcoming_bookings'],
      match: ['STRENGTH', 'LIFT45', 'Hatch', 'Stillorgan'],
      notMatch: NO_FALSE_NOTHING_BOOKED,
    },
  },
]
