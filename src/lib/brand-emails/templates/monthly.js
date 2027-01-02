import { defineTemplate, photo, line, text, date, link, fromName } from '../define.js'
import { band, h2, p, button, sign, table, photo as picture, BLACK } from '../layout.js'
import { dayNumber, monthShort } from '../day-words.js'

const DATES = [1, 2, 3]
const row = (on, what) => `<tr><td width="124" valign="middle" style="width:124px;border-top:1px solid #aaaaaa;padding:12px 0;font-size:18px;font-weight:700;word-break:normal;"><span style="font-size:44px;line-height:1;font-weight:800;">${dayNumber(on)}</span>&nbsp;${monthShort(on)}</td><td valign="middle" style="border-top:1px solid #aaaaaa;padding:12px 0;font-size:19px;line-height:1.3;font-weight:700;">${what}</td></tr>`
const answer = (label, href, side) => `<td width="50%" valign="top" style="width:50%;padding:0 ${side === 'right' ? '0 0 8px' : '8px 0 0'};">${button(label, href, { small: true, mb: 0 })}</td>`

export default defineTemplate({
  id: 'monthly', version: 1, type: 'newsletter', name: 'The monthly', photo: '16:9',
  whenToUse: 'Once a month, to everyone. The same five sections every time, and never more than three dates.',
  fields: [
    line('month', 'Month', 12, { fact: true }),
    line('intro', 'First line', 60, { starter: 'Two minutes, then back to your day.' }),
    photo('photo', 'Photo'),
    line('news_title', 'Main news: title', 60, { optional: true, starter: 'The one thing to know' }),
    text('news', 'Main news', 500, { fact: true }),
    line('news_button', 'Main news: button words', 28, { optional: true, fact: true }),
    link('news_link', 'Main news: button link', { optional: true }),
    ...DATES.flatMap((n) => [
      date(`date${n}_on`, `Date ${n}`, { optional: n > 1 }),
      line(`date${n}_what`, `Date ${n}: what is on`, 40, { fact: true, optional: n > 1 }),
    ]),
    text('member', 'Who impressed us', 300, { fact: true }),
    text('tip', 'Coach’s tip', 300, { fact: true }),
    line('question', 'The question', 80, { starter: 'What should we run more of?' }),
    line('answer1', 'First answer', 18, { fact: true }),
    link('answer1_link', 'First answer: page', { own: true }),
    line('answer2', 'Second answer', 18, { fact: true }),
    link('answer2_link', 'Second answer: page', { own: true }),
    fromName,
  ],
  together: [['news_button', 'news_link'], ...DATES.map((n) => [`date${n}_on`, `date${n}_what`])],
  different: [['answer1_link', 'answer2_link']],
  body: (b, { studio }) => {
    const dates = DATES.filter((n) => b[`date${n}_on`])
    return band(`<h1 class="${b.month.length > 7 ? 'f46' : 'f64'}" style="margin:0 0 12px;font-size:${b.month.length > 7 ? 74 : 92}px;line-height:0.95;font-weight:800;letter-spacing:-3px;text-transform:uppercase;">${b.month}</h1>${p(b.intro, { size: 18, mb: 0 })}`, { pad: '30px 40px 26px' })
      + picture(b.photo)
      + band((b.news_title ? h2(b.news_title) : '') + p(b.news) + (b.news_button ? button(b.news_button, b.news_link, { mb: 8 }) : ''))
      + band(h2(['One date', 'Two dates', 'Three dates'][dates.length - 1]) + table(dates.map((n) => row(b[`date${n}_on`], b[`date${n}_what`])).join('')), { bg: '#ececea' })
      + band(h2('Who impressed us') + p(b.member, { mb: 0 }))
      + band(h2('Steal this from a coach') + p(b.tip, { mb: 0 }), { bg: BLACK })
      + band(h2('One question') + p(b.question)
        + table(`<tr>${answer(b.answer1, b.answer1_link, 'left')}${answer(b.answer2, b.answer2_link, 'right')}</tr>`)
        + sign(b.from_name, studio))
  },
})
