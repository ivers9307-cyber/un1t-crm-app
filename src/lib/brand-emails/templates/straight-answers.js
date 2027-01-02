import { defineTemplate, line, text, link, fromName } from '../define.js'
import { band, h1, h3, lead, p, button, sign } from '../layout.js'

const PAIRS = [
  ['Will I be the slowest?', 'Maybe, for a week. Nobody is watching. They’re too busy breathing.'],
  ['What if I can’t do a move?', 'Your coach gives you another one. Every exercise has an easier version.'],
  ['Do I need to get fit first?', 'No. That’s the bit we do together.'],
  ['What if I hate it?', 'Tell us. We’d rather know.'],
]

export default defineTemplate({
  id: 'straight-answers', version: 1, type: 'sales', name: 'Straight answers',
  whenToUse: 'Enquiries who went quiet. Says what people worry about out loud, then answers it plainly.',
  fields: [
    line('headline', 'The worry, as they would say it', 32, { starter: '“I’m not fit enough.”' }),
    line('intro', 'First line', 90, { starter: 'We hear it every week. Here’s what we say back.' }),
    ...PAIRS.flatMap(([q, a], i) => [
      line(`q${i + 1}`, `Question ${i + 1}`, 44, { starter: q, optional: i > 1 }),
      text(`a${i + 1}`, `Answer ${i + 1}`, 200, { starter: a, optional: i > 1 }),
    ]),
    line('button', 'Button words', 28, { starter: 'Book a first class' }),
    link('link', 'Button link'),
    text('closing', 'Closing words', 160, { optional: true, starter: 'Got a different question? Reply to this email. A person reads it.' }),
    fromName,
  ],
  together: PAIRS.map((_, i) => [`q${i + 1}`, `a${i + 1}`]),
  body: (b, { studio }) => band(h1(b.headline, { size: 60, phone: 44, upper: false }) + lead(b.intro), { bg: '#ececea' })
    + band(PAIRS.map((_, i) => i + 1).filter((n) => b[`q${n}`]).map((n) => `<div style="border-bottom:1px solid #cccccc;margin:0 0 20px;">${h3(b[`q${n}`], { size: 22 })}${p(b[`a${n}`])}</div>`).join('')
      + button(b.button, b.link) + p(b.closing) + sign(b.from_name, studio)),
})
