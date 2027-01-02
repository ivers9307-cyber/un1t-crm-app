import { defineTemplate, line, text, link, fromName } from '../define.js'
import { band, p, button, sign } from '../layout.js'

export default defineTemplate({
  id: 'come-back', version: 1, type: 'sales', name: 'Come back',
  whenToUse: 'Past members and trials that lapsed. A short personal note with almost no design.',
  fields: [
    line('greeting', 'Greeting', 40, { starter: 'Hi there,' }),
    text('message', 'The note', 900, { starter: 'You used to train with us, and then you stopped. Life does that.\n\nI’m not going to tell you what you’re missing. I’d just like to know: was it us?\n\nIf it was the times, the price or the classes, reply and tell me. I read every one.\n\nAnd if you’ve been meaning to come back, your first class is easy to book:' }),
    line('button', 'Button words', 28, { starter: 'Book a class' }),
    link('link', 'Button link'),
    fromName,
  ],
  body: (b, { studio }) => band(p(b.greeting, { size: 18 }) + p(b.message, { size: 18 }) + button(b.button, b.link) + sign(b.from_name, studio), { pad: '48px 40px 36px' }),
})
