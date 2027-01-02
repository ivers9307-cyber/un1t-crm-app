import { defineTemplate, photo, line, text, date, time, price, link, fromName } from '../define.js'
import { band, h1, p, button, sign, table, photo as picture, BLACK } from '../layout.js'
import { weekdayShort, dayNumber, monthShort } from '../day-words.js'

const small = (words, align) => `<td width="24%" align="${align}" valign="bottom" class="f26" style="width:24%;text-align:${align};font-size:38px;line-height:1.1;font-weight:800;text-transform:uppercase;">${words}</td>`
const fact = (label, words, width, last) => `<td width="${width}" valign="top" style="width:${width};padding:18px 8px 18px 20px;border-bottom:1px solid #cccccc;${last ? '' : 'border-right:1px solid #cccccc;'}font-size:16px;line-height:1.4;"><strong style="font-size:14px;">${label}</strong><br>${words}</td>`

export default defineTemplate({
  id: 'event', version: 1, type: 'marketing', name: 'The event', photo: '16:9', inSequences: false,
  whenToUse: 'A race day, workshop or open day with a date. Laid out like a poster. It is refused once the day has passed.',
  fields: [
    photo('photo', 'Photo'),
    line('event_name', 'Event name', 36, { fact: true }),
    date('event_on', 'Event date'),
    line('where', 'Where', 40, { fact: true }),
    time('start_time', 'Start time'),
    price('price', 'Price'),
    text('message', 'Message', 500, { fact: true }),
    line('button', 'Button words', 28, { starter: 'Get my place' }),
    link('link', 'Button link'),
    line('extra', 'Last line', 90, { optional: true, fact: true }),
    fromName,
  ],
  body: (b, { studio }) => band(
    h1(b.event_name)
    + table(`<tr>${small(weekdayShort(b.event_on), 'left')}<td width="52%" align="center" valign="bottom" class="f150" style="width:52%;text-align:center;font-size:220px;line-height:0.8;font-weight:800;letter-spacing:-10px;word-break:normal;">${dayNumber(b.event_on)}</td>${small(monthShort(b.event_on), 'right')}</tr>`),
    { bg: BLACK, pad: '36px 40px 28px' },
  )
    + picture(b.photo)
    + band(table(`<tr>${fact('Where', b.where, '42%')}${fact('Start', b.start_time, '28%')}${fact('Price', b.price, '30%', true)}</tr>`), { pad: '0 20px' })
    + band(p(b.message) + button(b.button, b.link) + p(b.extra) + sign(b.from_name, studio)),
})
