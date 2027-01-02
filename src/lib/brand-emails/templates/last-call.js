import { defineTemplate, line, datetime, choice, link } from '../define.js'
import { band, lead, huge, button, dim, table, BLACK } from '../layout.js'
import { weekdayLong } from '../day-words.js'

// A weekday has to fit on one line; the longest is Wednesday.
const DAY_SIZE = { 6: [122, 76], 7: [106, 66], 8: [94, 58], 9: [82, 51] }

const column = (head, words, [border, colour]) => `<td width="50%" valign="top" style="width:50%;border-top:2px solid ${border};color:${colour};padding:12px 10px 0 0;font-size:18px;line-height:1.4;"><strong style="font-size:14px;">${head}</strong><br>${words}</td>`

export default defineTemplate({
  id: 'last-call', version: 1, type: 'sales', name: 'Last call', inSequences: false,
  whenToUse: 'The final hours of a deadline that is real. No photo and very few words. It is refused once the deadline has passed.',
  fields: [
    line('offer_name', 'What is ending', 40, { fact: true }),
    datetime('ends_at', 'When it ends'),
    choice('big_word', 'Big word', ['tonight', 'day']),
    line('deal', 'The deal', 40, { fact: true }),
    line('button', 'Button words', 28, { starter: 'Get in before it ends' }),
    link('link', 'Button link'),
    line('note', 'Last line', 90, { optional: true, starter: 'Already booked? Ignore this. We’ll see you in class.' }),
  ],
  body: (b) => {
    const [day, time] = b.ends_at.split('T')
    const weekday = weekdayLong(day)
    const [size, phone] = b.big_word === 'tonight' ? [168, 118] : DAY_SIZE[weekday.length]
    return band(
      lead(`${b.offer_name} closes`)
      + huge(b.big_word === 'tonight' ? 'To-<br>night.' : `${weekday}.`, { size, phone, mb: 40, lh: 0.85 })
      + table(`<tr>${column(time === '23:59' ? 'Until midnight' : `Until ${time}`, b.deal, ['#ffffff', '#ffffff'])}${column('After that', 'Gone', ['#666666', '#bdbdbd'])}</tr>`)
      + button(b.button, b.link, { white: true, mb: 26 })
      + dim(b.note),
      { bg: BLACK, pad: '64px 40px' },
    )
  },
})
