import { defineTemplate, photo, line, text, price, link, fromName } from '../define.js'
import { band, h1, h2, huge, lead, p, button, sign, photo as picture, BLACK } from '../layout.js'

// The price fills the screen, so a longer one is drawn smaller to stay on one line.
const priceSize = (n) => (n <= 3 ? [170, 122] : n <= 4 ? [150, 108] : n <= 6 ? [118, 78] : [92, 60])

export default defineTemplate({
  id: 'big-offer', version: 1, type: 'sales', name: 'The big offer', photo: '16:9',
  whenToUse: 'One strong offer with one price. The price fills the screen and the button is straight under it.',
  fields: [
    photo('photo', 'Photo'),
    line('offer_name', 'Offer name', 28, { fact: true }),
    price('price', 'Price'),
    line('what', 'What they get', 90, { fact: true }),
    line('button', 'Button words', 28, { starter: 'Claim my spot' }),
    link('link', 'Button link'),
    line('headline', 'Headline', 40, { starter: 'You only need to start.' }),
    text('message', 'Message', 500, { starter: 'You don’t need to be fit to start. You need a time, a place and a coach who knows your name. Pick your first class and we’ll take it from there.' }),
    fromName,
  ],
  body: (b, { studio }) => {
    const [size, phone] = priceSize(b.price.length)
    return picture(b.photo)
      + band(h2(b.offer_name) + huge(b.price, { size, phone }) + lead(b.what) + button(b.button, b.link, { white: true, mb: 0 }), { bg: BLACK })
      + band(h1(b.headline) + p(b.message) + sign(b.from_name, studio))
  },
})
