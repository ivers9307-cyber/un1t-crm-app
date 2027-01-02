import { defineTemplate, line, text, link, fromName } from '../define.js'
import { band, h1, h3, p, button, sign, table, BLACK } from '../layout.js'

const side = (label, value, { bg, fg, old }) => `<td width="50%" valign="top" bgcolor="${bg}" style="width:50%;background-color:${bg};color:${fg};padding:16px 12px;"><strong style="font-size:14px;line-height:1.4;">${label}</strong><br><span class="f26" style="font-size:36px;line-height:1.25;font-weight:800;${old ? 'color:#555555;text-decoration:line-through;' : ''}">${value}</span></td>`

export default defineTemplate({
  id: 'need-to-know', version: 1, type: 'update', name: 'Need to know', inSequences: false,
  whenToUse: 'A timetable change, a closure or an app change. The old and the new side by side, no photo and no selling. A person sends it from the CRM as a service message.',
  fields: [
    line('headline', 'What is changing', 48, { fact: true }),
    line('old_label', 'Before: label', 24, { starter: 'Now' }),
    line('old_value', 'Before: value', 12, { fact: true }),
    line('new_label', 'After: label, with from when', 32, { fact: true }),
    line('new_value', 'After: value', 12, { fact: true }),
    text('todo', 'What they need to do', 400, { fact: true }),
    text('why', 'Why', 300, { optional: true, fact: true }),
    line('button', 'Button words', 28, { optional: true, fact: true }),
    link('link', 'Button link', { optional: true }),
    line('help', 'Help line', 120, { optional: true, starter: 'Any trouble, reply to this email and we’ll sort it.' }),
    fromName,
  ],
  together: [['button', 'link']],
  body: (b, { studio }) => band(
    h1(b.headline)
    + table(`<tr>${side(b.old_label, b.old_value, { bg: '#ececea', fg: '#111111', old: true })}${side(b.new_label, b.new_value, { bg: BLACK, fg: '#ffffff' })}</tr>`, 'margin:8px 0 30px;')
    + h3('What you need to do') + p(b.todo)
    + (b.why ? h3('Why') + p(b.why) : '')
    + (b.button ? button(b.button, b.link) : '')
    + p(b.help) + sign(b.from_name, studio),
  ),
})
