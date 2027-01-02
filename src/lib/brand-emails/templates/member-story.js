import { defineTemplate, photo, line, text, link } from '../define.js'
import { band, h3, p, dim, button, photo as picture, BLACK } from '../layout.js'

export default defineTemplate({
  id: 'member-story', version: 1, type: 'marketing', name: 'Member story', photo: '4:3', inSequences: false,
  whenToUse: 'A real member’s result or comeback, in their own words. Only with that member’s agreement to their words and photo being used.',
  fields: [
    photo('photo', 'Photo of the member'),
    line('quote', 'One line they said', 140, { fact: true }),
    line('member', 'First name and since when', 60, { fact: true }),
    text('before', 'Before', 400, { fact: true }),
    text('turning', 'The turning point', 400, { fact: true }),
    text('now', 'Now', 400, { fact: true }),
    line('button', 'Button words', 28, { starter: 'Start your own' }),
    link('link', 'Button link'),
  ],
  body: (b) => picture(b.photo)
    + band(`<div class="f30" style="margin:0 0 20px;font-size:38px;line-height:1.14;font-weight:800;letter-spacing:-1px;">${b.quote}</div>${dim(b.member)}`, { bg: BLACK })
    + band(h3('Before') + p(b.before) + h3('The turning point') + p(b.turning) + h3('Now') + p(b.now) + button(b.button, b.link, { mb: 8 })),
})
