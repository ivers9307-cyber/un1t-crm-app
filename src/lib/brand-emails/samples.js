// TPLLOCK.1 — filled-in examples of every template, for the tests and the
// preview. Invented: no real person, offer or date.

const link = 'https://un1tdublin.com/start'
const photo = { url: 'https://cdn.example.test/photo.jpg', alt: 'Members training in a class', focus: 'centre' }

export const SAMPLES = Object.freeze({
  'big-offer': { photo, offer_name: '14 Day Reset', price: '€39', what: 'Two full weeks of unlimited coached classes.', button: 'Claim my 14 Day Reset', link, headline: '2027 starts now.', message: 'You don’t need to be fit to start. You need a time, a place and a coach who knows your name.', from_name: 'Alex' },
  'last-call': { offer_name: 'The 14 Day Reset', ends_at: '2027-01-17T23:59', big_word: 'tonight', deal: '14 days for €39', button: 'Get in before midnight', link, note: 'Already booked? Ignore this. We’ll see you in class.' },
  'three-ways': {
    headline: 'Which one sounds like you?',
    way1_says: '“I want to try it first.”', way1_name: '14 Day Reset', way1_price: '€39', way1_button: 'Start with 14 days', way1_link: link,
    way2_says: '“I train when I can.”', way2_name: 'Class pack', way2_price: '€150', way2_button: 'See class packs', way2_link: link,
    way3_says: '“I’m ready to commit.”', way3_name: 'Membership', way3_price: '€189', way3_button: 'See memberships', way3_link: link,
    closing: 'Not sure? Reply and tell us how often you’d like to train.', from_name: 'Alex',
  },
  'first-week': {
    photo, headline: 'Your first week, before you’ve booked it.',
    day1_title: 'You walk in', day1_text: 'A coach meets you, shows you around and sets your weights.',
    day3_title: 'You know the room', day3_text: 'The warm-up makes sense, and somebody remembers your name.',
    day7_title: 'You’ve got a routine', day7_text: 'You’ve found the class time that suits your week. Now keep it.',
    button: 'Book day one', link, practical: '14 days, €39. Bring water and a towel.', from_name: 'Alex',
  },
  'straight-answers': {
    headline: '“I’m not fit enough.”', intro: 'We hear it every week. Here’s what we say back.',
    q1: 'Will I be the slowest?', a1: 'Maybe, for a week. Nobody is watching.',
    q2: 'What if I can’t do a move?', a2: 'Your coach gives you another one.',
    q3: 'Do I need to get fit first?', a3: 'No. That’s the bit we do together.',
    q4: 'What if I hate it?', a4: 'Tell us. We’d rather know.',
    button: 'Book a first class', link, closing: 'Got a different question? Reply to this email.', from_name: 'Alex',
  },
  'come-back': { greeting: 'Hi {{first_name}},', message: 'You used to train with us, and then you stopped. Life does that.\n\nI’d just like to know: was it us?', button: 'Book a class', link, from_name: 'Alex' },
  event: { photo, event_name: 'HYROX & TRYKA Sim', event_on: '2027-01-16', where: 'The main studio', start_time: '09:30', price: '€25', message: 'The full race, in your own gym, with people you know shouting at you.', button: 'Get my start time', link, extra: 'Not racing? Come and make noise.', from_name: 'Alex' },
  'bring-a-friend': { photo, headline: 'You’ve got a plus one.', you_text: 'Your usual spot.', you_button: 'Book mine', you_link: link, friend_text: 'First class free.', friend_button: 'Book theirs', friend_link: 'https://un1tdublin.com/friend', message: 'You know who it is. Forward them this.', ends: 'Offer ends Sunday.', from_name: 'Alex' },
  'member-story': { photo, quote: '“I nearly didn’t walk in.”', member: 'Sam, training since 2025', before: 'I hadn’t exercised in years and I was nervous.', turning: 'The coach learned my name on day one.', now: 'I train three times a week, and I look forward to it.', button: 'Start your own', link },
  'coach-workout': { headline: 'Can’t get in today? Do this.', intro: 'No kit, and no more space than a yoga mat.', minutes: '12', how: 'Go round as many times as you can. Write down your score.', reps1: '10', move1: 'Squats', reps2: '8', move2: 'Press-ups', reps3: '12', move3: 'Lunges', reps4: '20', move4: 'Mountain climbers', reps5: '30s', move5: 'Plank', reps6: '5', move6: 'Burpees', tip: 'Go slower than you want to for the first three minutes.', reply: 'Reply with your score.', button: 'Do the next one with us', link, from_name: 'Alex' },
  challenge: { classes: '12', days: '30', card_note: 'Screenshot this. Cross one off every time you train.', how: 'Train 12 times between 1 and 30 of the month. Any class counts.', prize: 'Your name on the wall.', button: 'I’m in', link, from_name: 'Alex' },
  monthly: {
    photo, month: 'January', intro: 'Two minutes, then back to your day.', news_title: 'The one thing to know', news: 'We’ve added a 6am class on Tuesdays.', news_button: 'Read more', news_link: link,
    date1_on: '2027-01-16', date1_what: 'HYROX & TRYKA Sim', date2_on: '2027-01-23', date2_what: 'Mobility workshop', date3_on: '2027-01-30', date3_what: 'Open day',
    member: 'Sam rowed 2k without stopping for the first time.', tip: 'Breathe out on the hard part.', question: 'What should we run more of?',
    answer1: 'Strength', answer1_link: 'https://un1tdublin.com/strength', answer2: 'Conditioning', answer2_link: 'https://un1tdublin.com/conditioning', from_name: 'Alex',
  },
  'need-to-know': { headline: 'Your Monday class is moving.', old_label: 'Now', old_value: '18:00', new_label: 'From Monday 18 January', new_value: '18:30', todo: 'If you’re already booked, we’ve moved your booking.', why: 'More of you asked for a later start.', button: 'Check my booking', link, help: 'Any trouble, reply to this email and we’ll sort it.', from_name: 'Alex' },
})
