import { defineTemplate, photo, line, text, link, fromName } from '../define.js'
import { band, h1, h3, p, button, sign, table, photo as picture } from '../layout.js'

const DAYS = [
  [1, 'You walk in', 'A coach meets you, shows you around and sets your weights. You finish tired and pleased.'],
  [3, 'You know the room', 'The warm-up makes sense, and somebody remembers your name.'],
  [7, 'You’ve got a routine', 'You’ve found the class time that suits your week. Now keep it.'],
]

const day = (n, title, words, first) => {
  const edge = first ? 'padding:0 0 20px;' : 'border-top:1px solid #cccccc;padding:20px 0;'
  return `<tr><td width="112" valign="top" style="width:112px;${edge}"><strong style="font-size:14px;line-height:1.6;">Day</strong><br><span class="f66" style="font-size:84px;line-height:0.9;font-weight:800;">${n}</span></td><td valign="top" style="${edge}">${h3(title)}${words}</td></tr>`
}

export default defineTemplate({
  id: 'first-week', version: 1, type: 'sales', name: 'Your first week', photo: '16:9',
  whenToUse: 'Someone thinking about a trial who has never walked in. Shows what day one, day three and day seven are like.',
  fields: [
    photo('photo', 'Photo'),
    line('headline', 'Headline', 60, { starter: 'Your first week, before you’ve booked it.' }),
    ...DAYS.flatMap(([n, title, words]) => [
      line(`day${n}_title`, `Day ${n}: title`, 32, { starter: title }),
      text(`day${n}_text`, `Day ${n}: what happens`, 160, { starter: words }),
    ]),
    line('button', 'Button words', 28, { starter: 'Book day one' }),
    link('link', 'Button link'),
    line('practical', 'Practical line', 90, { optional: true, fact: true }),
    fromName,
  ],
  together: DAYS.map(([n]) => [`day${n}_title`, `day${n}_text`]),
  body: (b, { studio }) => band(h1(b.headline, { mb: 0 }))
    + picture(b.photo)
    + band(table(DAYS.map(([n], i) => day(n, b[`day${n}_title`], b[`day${n}_text`], i === 0)).join(''))
      + button(b.button, b.link) + p(b.practical) + sign(b.from_name, studio)),
})
