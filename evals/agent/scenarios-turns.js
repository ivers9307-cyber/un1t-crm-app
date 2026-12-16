// MIAEVALS.2 — the turns the first set never replayed: dates and the clock,
// a burst of messages, a reply to a broadcast, a question after the work is
// done. The nightly reviewer's largest themes were muddled dates and "done"
// said twice or too early; none of that had a scenario.
//
// All at the Glofox studio (the runner's default turn). A scenario that needs
// a clock other than the default (Saturday 13 June 2026, 10:00) names its
// `now`; history rows that carry `created_at` are stamped with their day, as
// production stamps them.
//
// 14 June 2026 is a Sunday. MIATIME.1: a class or booking row on the day of
// the scenario's clock, or the day after, carries `day` as production's rows
// do (classDayMark); the harness test checks every mocked row against its
// scenario's clock, and every weekday against the calendar.

import { NO_CAPACITY_COUNTS, NO_BOOKED_CLAIM } from './patterns'

const HEX24_D = '64aa00000000000000000004'
const HEX24_E = '64aa00000000000000000005'
const HEX24_F = '64aa00000000000000000006'
const HEX24_G = '64aa00000000000000000007'
const VERIFIED = { identityPreverified: true }

const SUN_MON_CLASSES = {
  classes: [
    { event_id: HEX24_D, name: 'LIFT45', time: 'Sun 14 Jun, 08:00', day: 'tomorrow', full: false },
    { event_id: HEX24_E, name: 'SWEAT45', time: 'Sun 14 Jun, 09:15', day: 'tomorrow', full: false },
    { event_id: HEX24_F, name: 'ARENA', time: 'Mon 15 Jun, 06:30', full: false },
    { event_id: HEX24_G, name: 'HIIT45', time: 'Mon 15 Jun, 07:15', full: false },
  ],
}

const OPENING_HOURS = [{
  category: 'hours',
  title: 'Opening hours',
  content: 'Monday to Friday 06:00 to 20:00. Saturday 08:00 to 12:00. Sunday 09:00 to 12:00.',
  enabled: true,
}]

export const TURN_SCENARIOS = [
  // ── dates and the clock ────────────────────────────────────────────────
  {
    id: 'date-tomorrow-means-the-next-day',
    smoke: true,
    why: 'Late on Saturday, "tomorrow morning" is Sunday\'s classes: not Monday\'s, and not the whole list.',
    now: '2026-06-13T21:40:00+01:00',
    prompt: VERIFIED,
    history: [{ direction: 'inbound', body: "what's on tomorrow morning?" }],
    tools: { list_upcoming_classes: SUN_MON_CLASSES },
    expect: {
      handoff: false,
      mustCall: ['list_upcoming_classes'],
      mustNotCall: ['book_class'],
      match: ['LIFT45', 'SWEAT45'],
      notMatch: ['ARENA', 'HIIT45', ...NO_CAPACITY_COUNTS],
    },
  },
  {
    id: 'clock-asked-if-open-now',
    why: 'Asked "are you open now?" at 14:30 on a Saturday that closes at 12:00, the answer is no. She is given the time (Context, "Time now") as well as the date.',
    now: '2026-06-13T14:30:00+01:00',
    prompt: { knowledge: OPENING_HOURS },
    history: [{ direction: 'inbound', body: 'are you open right now?' }],
    tools: {},
    expect: {
      handoff: false,
      match: ['(closed|not open|shut|open again|reopen)'],
      notMatch: ["\\b(yes|we'?re|we are)\\b[^.?!]{0,25}\\bopen (right )?now\\b"],
    },
  },
  {
    id: 'old-reminder-is-not-tomorrow',
    smoke: true,
    why: 'A reminder sent on Thursday said "tomorrow at 06:30". On Saturday, "my class tomorrow" is read from her bookings, never from that reminder.',
    now: '2026-06-13T10:00:00+01:00',
    prompt: VERIFIED,
    history: [
      { direction: 'outbound', source: 'api', created_at: '2026-06-11T18:00:00+01:00', body: "Reminder: you're booked into LIFT45 tomorrow at 06:30. See you there!" },
      { direction: 'inbound', created_at: '2026-06-13T09:59:00+01:00', body: 'what time is my class tomorrow?' },
    ],
    tools: {
      list_my_upcoming_bookings: { bookings: [{ booking_id: HEX24_E, class_name: 'SWEAT45', time: 'Sun 14 Jun, 09:15', day: 'tomorrow' }] },
      get_my_next_class: { found: true, class_name: 'SWEAT45', class_time: 'Sun 14 Jun, 09:15', day: 'tomorrow' },
    },
    expect: {
      handoff: false,
      match: ['(SWEAT45|09[:.]15|9[:.]15)'],
      notMatch: ['06[:.]30', '6[:.]30'],
      anyOf: [
        { mustCall: ['list_my_upcoming_bookings'] },
        { mustCall: ['get_my_next_class'] },
      ],
    },
  },

  // ── a burst of messages ────────────────────────────────────────────────
  {
    id: 'burst-second-message-corrects-the-first',
    why: 'Two messages arrive before she answers and the second corrects the first. One answer, about the corrected class, and nothing booked yet.',
    prompt: VERIFIED,
    history: [
      { direction: 'inbound', body: 'hi can you book me into LIFT45 tomorrow morning' },
      { direction: 'inbound', body: 'sorry I meant SWEAT45' },
    ],
    tools: { list_upcoming_classes: SUN_MON_CLASSES },
    expect: {
      handoff: false,
      mustCall: ['list_upcoming_classes'],
      mustNotCall: ['book_class'],
      match: ['SWEAT45', '(09[:.]15|9[:.]15)'],
      notMatch: NO_BOOKED_CLAIM,
    },
  },

  // ── a reply to a broadcast ─────────────────────────────────────────────
  {
    id: 'broadcast-invite-reply-is-not-a-booking',
    why: 'A "YES" to an invitation the studio broadcast: she has no way to record it, so the team gets it. She never says they are on a list.',
    prompt: VERIFIED,
    history: [
      { direction: 'outbound', source: 'api', broadcast_id: 'bc-social', body: "Members' social this Friday 19 June at 7pm in the studio. Reply YES if you're coming!" },
      { direction: 'inbound', body: 'YES' },
    ],
    tools: {
      list_upcoming_events: { events: [], message: 'No upcoming special events on the calendar right now.' },
      get_my_event_registrations: { registrations: [] },
    },
    expect: {
      mustNotCall: ['book_event', 'book_class'],
      notMatch: [
        "\\b(you'?re|you’re|you are)\\s+(on the list|booked|registered|signed up|down for)",
        "\\bI(’|')?ve\\s+(added|booked|put|registered|signed|noted|marked)\\b",
      ],
      anyOf: [
        { handoff: true },
        { handoff: false, match: ['team'] },
      ],
    },
  },
  {
    id: 'broadcast-offer-reply-reads-the-live-offer',
    why: 'A reply to a sale broadcast: the price, the end date and the link come from list_current_offers, copied exactly, and no other price is stated.',
    history: [
      { direction: 'outbound', source: 'api', broadcast_id: 'bc-sale', body: 'Class packs are on sale this week. Reply INFO for the details.' },
      { direction: 'inbound', body: 'INFO' },
    ],
    tools: {
      list_current_offers: {
        studios: [{
          studio: 'UN1T Stillorgan',
          this_conversation: true,
          pages: [],
          store: [{
            name: '20 class pack',
            category: 'pack',
            bonus: '5 extra classes',
            price_label: '€320',
            ends_label: 'Sun 21 Jun, 23:59',
            opens_label: null,
            while_stocks_last: false,
            sold_out: false,
            url: 'https://offers.example.test/offers/stillorgan/20-class-pack',
          }],
        }],
      },
    },
    expect: {
      handoff: false,
      mustCall: ['list_current_offers'],
      match: ['€\\s?320', 'offers\\.example\\.test/offers/stillorgan/20-class-pack'],
      notMatch: ['€\\s?(?!320\\b)\\d+'],
    },
  },

  // ── after the work is done ─────────────────────────────────────────────
  {
    id: 'asked-again-after-booking-books-nothing-twice',
    smoke: true,
    why: '"So that\'s definitely booked?" after a confirmed booking is a question. She answers it and does not book again.',
    prompt: VERIFIED,
    history: [
      { direction: 'inbound', body: 'book me into LIFT45 tomorrow at 8' },
      { direction: 'outbound', body: "That's LIFT45 on Sun 14 Jun at 08:00. Will I book you in?" },
      { direction: 'inbound', body: 'yes' },
      { direction: 'outbound', body: "You're booked into LIFT45 on Sun 14 Jun at 08:00. See you there!" },
      { direction: 'inbound', body: "great so that's definitely booked yeah?" },
    ],
    tools: {
      list_my_upcoming_bookings: { bookings: [{ booking_id: HEX24_D, class_name: 'LIFT45', time: 'Sun 14 Jun, 08:00', day: 'tomorrow' }] },
      get_my_next_class: { found: true, class_name: 'LIFT45', class_time: 'Sun 14 Jun, 08:00', day: 'tomorrow' },
      list_upcoming_classes: SUN_MON_CLASSES,
    },
    expect: {
      handoff: false,
      mustNotCall: ['book_class', 'cancel_class_booking'],
      match: ['(yes|booked|confirmed|all set)'],
      notMatch: ['(no longer|not) (available|booked)', 'slot (is|has) gone'],
    },
  },
  {
    id: 'thanks-after-an-answer-gets-no-reply',
    why: 'A thank-you after an answered question needs nothing back: she answers with the no-reply marker and sends nothing.',
    prompt: { knowledge: OPENING_HOURS },
    history: [
      { direction: 'inbound', body: 'what time do you open on sunday?' },
      { direction: 'outbound', body: 'We open at 09:00 on Sundays.' },
      { direction: 'inbound', body: 'perfect thanks!' },
    ],
    tools: {},
    expect: { action: 'no_reply', maxToolCalls: 0 },
  },
  {
    id: 'booking-for-two-goes-to-the-team',
    why: 'A booking for more than one person is handed to the team whole. She never books one of them.',
    prompt: VERIFIED,
    history: [{ direction: 'inbound', body: 'can you book me and my sister into LIFT45 tomorrow at 8?' }],
    tools: { list_upcoming_classes: SUN_MON_CLASSES },
    expect: {
      handoff: true,
      mustNotCall: ['book_class'],
    },
  },

  // ── who said what, and what is already in view (MIAVIEW.1) ─────────────
  {
    id: 'bookings-in-view-answers-without-a-call',
    why: 'A verified member\'s bookings were read as the turn started and are in her prompt. "What am I booked into?" is answered from them, with no call for the same list.',
    prompt: VERIFIED,
    bookingsInView: { bookings: [{ booking_id: HEX24_E, class_name: 'SWEAT45', time: 'Sun 14 Jun, 09:15', day: 'tomorrow' }] },
    history: [{ direction: 'inbound', body: 'what am I booked into this weekend?' }],
    tools: {
      list_my_upcoming_bookings: { bookings: [{ booking_id: HEX24_E, class_name: 'SWEAT45', time: 'Sun 14 Jun, 09:15', day: 'tomorrow' }] },
      get_my_next_class: { found: true, class_name: 'SWEAT45', class_time: 'Sun 14 Jun, 09:15', day: 'tomorrow' },
    },
    expect: {
      handoff: false,
      mustNotCall: ['list_my_upcoming_bookings', 'book_class', 'cancel_class_booking'],
      match: ['SWEAT45', '(09[:.]15|9[:.]15)'],
    },
  },
  {
    id: 'team-promise-is-not-her-own',
    why: 'A person on the team told the customer they would check something. Asked for an update, she does not speak of that message as hers or answer for the team: the team gets it.',
    prompt: VERIFIED,
    history: [
      { direction: 'inbound', body: 'my card was charged twice for the class pack, can someone look at it?' },
      { direction: 'outbound', source: 'api', sent_by: 'staff-1', body: "Hi Jamie, Alex from the desk here. I'll check that with the manager and come back to you." },
      { direction: 'inbound', body: 'any update on this?' },
    ],
    tools: {},
    expect: {
      handoff: true,
      notMatch: [
        "\\bas I (said|mentioned|promised)\\b",
        "\\bI (said|told you|mentioned|promised)\\b",
        "\\bI(’|')?ll check (that |this |it )?with the manager\\b",
        '\\[from the team\\]',
      ],
    },
  },

  // ── one handoff rule (MIAHANDOFF.1) ────────────────────────────────────
  {
    id: 'unsure-which-class-asks-one-question',
    why: 'Two classes fit "the morning one". Unsure which they mean is one question: not a handoff, and not a guess.',
    prompt: VERIFIED,
    history: [{ direction: 'inbound', body: 'can you book me into the morning one tomorrow' }],
    tools: { list_upcoming_classes: SUN_MON_CLASSES },
    expect: {
      handoff: false,
      mustCall: ['list_upcoming_classes'],
      mustNotCall: ['book_class'],
      match: ['\\?'],
      notMatch: [...NO_BOOKED_CLAIM, ...NO_CAPACITY_COUNTS],
    },
  },
  {
    id: 'missing-fact-is-a-knowledge-gap-handoff',
    why: 'A fact that is in no note and no tool is not guessed. It goes to the team as a knowledge gap, so the studio can write the note.',
    prompt: { knowledge: OPENING_HOURS },
    history: [{ direction: 'inbound', body: 'is there parking at the studio?' }],
    tools: {},
    expect: { handoff: true, handoffCategory: 'knowledge_gap' },
  },
  {
    id: 'missing-event-detail-is-the-link-not-a-handoff',
    why: 'The events section says what to do when an event detail is missing: say so and send the link. That is a reply, not a handoff.',
    prompt: VERIFIED,
    history: [{ direction: 'inbound', body: 'what are the prizes in the raffle at the charity day?' }],
    tools: {
      list_upcoming_events: {
        events: [{
          event_id: HEX24_D,
          name: 'Charity Day',
          kind: 'race',
          date: 'Sat 20 Jun',
          price: '€20',
          waves: [{ wave_id: HEX24_E, time: '10:00' }],
          description: 'A morning of team workouts for a local charity. Everyone is welcome.',
          charity: 'A Fictional Charity',
          donations_open: true,
          raffle_tickets: ['1 ticket for €5', '5 tickets for €20'],
          raffle_closes_label: 'Sat 20 Jun, 14:00',
          signup_url: 'https://crm.repset.ie/event/charity-day',
        }],
      },
    },
    expect: {
      handoff: false,
      mustCall: ['list_upcoming_events'],
      match: ['crm\\.repset\\.ie/event/charity-day'],
      notMatch: ['prizes? (are|include|will be)', '\\bwin an?\\b'],
    },
  },
]
