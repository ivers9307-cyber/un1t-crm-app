import { defineTemplate, line, text, link, fromName } from '../define.js'
import { band, h1, h3, p, button, sign, table, BLACK } from '../layout.js'

const MOVES = [1, 2, 3, 4, 5, 6]
const cell = (words, width) => `<td${width ? ` width="${width}"` : ''} valign="top" style="${width ? `width:${width}px;` : ''}border-top:1px solid #555555;padding:12px 8px 12px 0;font-size:24px;line-height:1.25;font-weight:700;">${words}</td>`

export default defineTemplate({
  id: 'coach-workout', version: 1, type: 'marketing', name: 'Coach’s workout',
  whenToUse: 'Giving something useful with no selling: a workout people can save and do at home.',
  fields: [
    line('headline', 'Headline', 48, { starter: 'Can’t get in today? Do this.' }),
    line('intro', 'First line', 90, { starter: 'No kit, and no more space than a yoga mat.' }),
    line('minutes', 'Minutes', 3, { fact: true }),
    line('how', 'How to do it', 120, { starter: 'Go round as many times as you can. Write down your score.' }),
    ...MOVES.flatMap((n) => [
      line(`reps${n}`, `Move ${n}: how many`, 5, { fact: true, optional: n > 3 }),
      line(`move${n}`, `Move ${n}: name`, 28, { fact: true, optional: n > 3 }),
    ]),
    text('tip', 'Coach’s tip', 240, { starter: 'Go slower than you want to at the start. You’ll thank me at the end.' }),
    text('reply', 'What to reply with', 160, { optional: true, starter: 'Reply with your score.' }),
    line('button', 'Button words', 28, { starter: 'Do the next one with us' }),
    link('link', 'Button link'),
    fromName,
  ],
  together: MOVES.map((n) => [`reps${n}`, `move${n}`]),
  body: (b, { studio }) => band(h1(b.headline) + p(b.intro, { mb: 0 }))
    + band(
      table(`<tr><td width="42%" valign="middle" style="width:42%;padding:0 8px 22px 0;"><span class="f72" style="font-size:124px;line-height:0.9;font-weight:800;word-break:normal;">${b.minutes}</span><br><strong>minutes</strong></td><td valign="middle" style="padding:0 0 22px;">${b.how}</td></tr>`)
      + table(MOVES.filter((n) => b[`move${n}`]).map((n) => `<tr>${cell(b[`reps${n}`], 90)}${cell(b[`move${n}`])}</tr>`).join('')),
      { bg: BLACK },
    )
    + band(h3('Coach’s tip') + p(b.tip) + p(b.reply) + button(b.button, b.link) + sign(b.from_name, studio)),
})
