import { defineTemplate, line, text, choice, link, fromName } from '../define.js'
import { band, h1, h3, p, dim, button, sign, table, BLACK } from '../layout.js'

const box = (n, width) => `<td class="cell" width="${width}%" height="70" valign="top" style="width:${width}%;height:70px;border:2px solid #ffffff;padding:6px 8px;font-size:16px;line-height:1.3;font-weight:700;">${n}</td>`

/** Numbered boxes to cross off, in even rows: six across for 12, four for the rest. */
function card(classes) {
  const across = classes === 12 ? 6 : 4
  const rows = Array.from({ length: classes / across }, (_, r) => `<tr class="card-row">${Array.from({ length: across }, (__, c) => box(r * across + c + 1, Math.floor(100 / across))).join('')}</tr>`)
  return table(rows.join(''), 'margin:10px 0 20px;')
}

export default defineTemplate({
  id: 'challenge', version: 1, type: 'marketing', name: 'The challenge',
  whenToUse: 'Getting members in more often. A card to screenshot and cross off.',
  fields: [
    choice('classes', 'How many classes', ['8', '12', '16', '20']),
    choice('days', 'In how many days', ['28', '30', '31']),
    line('card_note', 'Under the card', 90, { starter: 'Screenshot this. Cross one off every time you train.' }),
    text('how', 'How it works', 240, { fact: true }),
    text('prize', 'What they get', 240, { fact: true }),
    line('button', 'Button words', 28, { starter: 'I’m in' }),
    link('link', 'Button link'),
    fromName,
  ],
  body: (b, { studio }) => band(h1(`${b.classes} classes.<br>${b.days} days.`, { size: 74, phone: 46 }) + card(Number(b.classes)) + dim(b.card_note), { bg: BLACK })
    + band(h3('How it works') + p(b.how) + h3('What you get') + p(b.prize) + button(b.button, b.link) + sign(b.from_name, studio)),
})
