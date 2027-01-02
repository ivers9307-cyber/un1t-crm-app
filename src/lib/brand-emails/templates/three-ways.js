import { defineTemplate, line, text, price, link, fromName } from '../define.js'
import { band, h1, h3, p, button, sign, table, BLACK } from '../layout.js'

const WAYS = [1, 2, 3]
const keys = (n) => ['says', 'name', 'price', 'button', 'link'].map((k) => `way${n}_${k}`)
const SHADE = { 1: '#dededb', 2: '#f4f4f2', 3: BLACK }

export default defineTemplate({
  id: 'three-ways', version: 1, type: 'sales', name: 'Three ways in',
  whenToUse: 'People who are interested but have not chosen. Three options side by side, each in the words of the person it suits.',
  fields: [
    line('headline', 'Headline', 40, { starter: 'Which one sounds like you?' }),
    ...WAYS.flatMap((n) => [
      line(`way${n}_says`, `Option ${n}: what that person would say`, 36, { fact: true }),
      line(`way${n}_name`, `Option ${n}: name`, 24, { fact: true }),
      price(`way${n}_price`, `Option ${n}: price`),
      line(`way${n}_button`, `Option ${n}: button words`, 28, { fact: true }),
      link(`way${n}_link`, `Option ${n}: button link`),
    ]),
    text('closing', 'Closing words', 220, { optional: true, starter: 'Not sure? Reply and tell us how often you’d like to train. We’ll give you an honest answer.' }),
    fromName,
  ],
  body: (b, { studio }) => band(h1(b.headline, { mb: 0 }))
    + WAYS.map((n) => {
      const [says, name, cost, label, href] = keys(n).map((k) => b[k])
      return band(
        h3(says, { size: 25, mb: 12 })
        + table(`<tr><td width="56%" valign="bottom" style="width:56%;font-size:18px;line-height:1.3;">${name}</td><td class="f30" width="44%" align="right" valign="bottom" style="width:44%;text-align:right;font-size:38px;line-height:1;font-weight:800;">${cost}</td></tr>`)
        + button(label, href, { white: n === 3, mb: 20 }),
        { bg: SHADE[n], pad: '28px 40px 8px' },
      )
    }).join('')
    + band(p(b.closing) + sign(b.from_name, studio)),
})
