import { defineTemplate, photo, line, text, link, fromName } from '../define.js'
import { band, h1, p, button, sign, table, photo as picture, BLACK, WHITE } from '../layout.js'

const ticket = (who, words, label, href, dark) => `<td width="49%" valign="top" bgcolor="${dark ? BLACK : WHITE}" style="width:49%;background-color:${dark ? BLACK : WHITE};color:${dark ? WHITE : '#111111'};padding:22px 14px 0;font-size:16px;line-height:1.45;"><strong class="f20" style="font-size:26px;line-height:1.3;">${who}</strong><br>${words}${button(label, href, { white: dark, small: true, mb: 18 })}</td>`

export default defineTemplate({
  id: 'bring-a-friend', version: 1, type: 'marketing', name: 'Bring a friend', photo: '16:9',
  whenToUse: 'Members inviting someone. Looks like a pair of tickets, each with its own button.',
  fields: [
    line('headline', 'Headline', 40, { starter: 'You’ve got a plus one.' }),
    line('you_text', 'Their ticket: words', 40, { starter: 'Your usual spot.' }),
    line('you_button', 'Their ticket: button words', 20, { starter: 'Book mine' }),
    link('you_link', 'Their ticket: button link'),
    line('friend_text', 'Friend’s ticket: what they get', 40, { fact: true }),
    line('friend_button', 'Friend’s ticket: button words', 20, { starter: 'Book theirs' }),
    link('friend_link', 'Friend’s ticket: button link'),
    photo('photo', 'Photo'),
    text('message', 'Message', 400, { starter: 'You know who it is. The one who says “I must come with you some day.” Forward them this.' }),
    line('ends', 'When the offer ends', 40, { optional: true, fact: true }),
    fromName,
  ],
  body: (b, { studio }) => band(
    h1(b.headline)
    + table(`<tr>${ticket('You', b.you_text, b.you_button, b.you_link, true)}<td width="2%" style="width:2%;padding:0;border-left:3px dashed #888888;font-size:0;">&nbsp;</td>${ticket('Your friend', b.friend_text, b.friend_button, b.friend_link, false)}</tr>`),
    { bg: '#ececea' },
  )
    + picture(b.photo)
    + band(p(b.message) + p(b.ends && `<strong>${b.ends}</strong>`) + sign(b.from_name, studio)),
})
