// TPLLOCK.1 — the shared pieces every approved template is built from.
//
// Email HTML, not web HTML: tables and inline styles, because Outlook and
// Gmail drop most of the rest. The one <style> block only makes things smaller
// on a phone; an app that removes it still shows a whole email. Every colour
// is given twice (bgcolor and style), and every string that arrives here is
// already escaped (index.js).

export const BLACK = '#000000'
export const WHITE = '#ffffff'
const INK = '#111111'
const FONT = "font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;"
const OPEN = '<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%"'

/** Columns of fixed width, so one long word cannot push the others out. */
export const table = (rows, style = '') => `${OPEN} style="width:100%;table-layout:fixed;border-collapse:collapse;${style}">${rows}</table>`

/** One full-width band of the email. */
export function band(inner, { bg = WHITE, fg = bg === BLACK ? WHITE : INK, pad = '36px 40px' } = {}) {
  return `<tr><td class="px" bgcolor="${bg}" style="background-color:${bg};color:${fg};padding:${pad};${FONT}font-size:16px;line-height:1.55;word-break:break-word;">${inner}</td></tr>\n`
}

/** `phone`: the size below 620px wide. */
const sized = (size, phone) => (phone && phone !== size ? ` class="f${phone}"` : '')

export const p = (html, { size = 16, mb = 18, style = '' } = {}) => (html ? `<p style="margin:0 0 ${mb}px;font-size:${size}px;line-height:${size > 17 ? 1.4 : 1.55};${style}">${html}</p>` : '')
export const lead = (html, style = '') => p(html, { size: 20, style })
export const dim = (html) => p(html, { size: 15, mb: 0, style: 'color:#bdbdbd;' })

/** The main heading. */
export const h1 = (html, { size = 40, phone = 32, upper = true, mb = 18 } = {}) => `<h1${sized(size, phone)} style="margin:0 0 ${mb}px;font-size:${size}px;line-height:1.05;font-weight:800;letter-spacing:-1px;${upper ? 'text-transform:uppercase;' : ''}">${html}</h1>`
export const h2 = (html, style = '') => `<h2 style="margin:0 0 12px;font-size:24px;line-height:1.15;font-weight:800;text-transform:uppercase;${style}">${html}</h2>`
export const h3 = (html, { size = 19, mb = 6 } = {}) => `<h3 style="margin:0 0 ${mb}px;font-size:${size}px;line-height:1.25;font-weight:700;">${html}</h3>`

/** The one thing the email is built around: a price, a number, a day. */
export const huge = (html, { size, phone, mb = 18, lh = 0.95 }) => `<div${sized(size, phone)} style="margin:0 0 ${mb}px;font-size:${size}px;line-height:${lh};font-weight:800;letter-spacing:-${Math.round(size / 24)}px;">${html}</div>`

/** A full-width button: easy to hit with a thumb. */
export function button(label, href, { white = false, small = false, mb = 22 } = {}) {
  const [bg, fg] = white ? [WHITE, BLACK] : [BLACK, WHITE]
  return `${OPEN} style="width:100%;margin:${mb}px 0;"><tr><td align="center" bgcolor="${bg}" style="background-color:${bg};"><a href="${href}"${small ? ' class="f15"' : ''} style="display:block;padding:17px 12px;${FONT}font-size:17px;line-height:1.25;font-weight:800;color:${fg};text-decoration:none;text-align:center;">${label}</a></td></tr></table>`
}

export const photo = (pic) => `<tr><td bgcolor="#1a1a1a" style="background-color:#1a1a1a;padding:0;font-size:0;line-height:0;"><img src="${pic.url}" alt="${pic.alt}" width="600" style="display:block;width:100%;height:auto;border:0;${FONT}font-size:16px;line-height:1.5;color:#ffffff;"></td></tr>\n`

export const sign = (name, studio) => (name ? `<p style="margin:26px 0 0;font-size:16px;line-height:1.55;">${name}<br>${studio}</p>` : '')

function footer(studio, isUpdate) {
  const why = isUpdate
    ? `This is a service message about your bookings at ${studio}.`
    : `You’re getting this because you asked to hear from ${studio}.<br><a href="{{unsubscribe_url}}" style="color:#c4c4c4;text-decoration:underline;">Unsubscribe</a>`
  return `<tr><td class="px" bgcolor="#1a1a1a" style="background-color:#1a1a1a;color:#c4c4c4;padding:24px 40px;${FONT}font-size:13px;line-height:1.55;word-break:break-word;">Champ Champ Fitness Limited, Dublin, Ireland<br>${why}</td></tr>`
}

/** The whole document around a template's own bands. */
export function document({ body, studio, logoUrl, isUpdate }) {
  const phoneSizes = [...new Set([...body.matchAll(/class="f(\d+)"/g)].map((m) => Number(m[1])))].sort((a, b) => a - b)
  const logo = logoUrl
    ? `<img src="${logoUrl}" alt="${studio}" width="140" style="display:block;margin:0 auto;width:140px;height:auto;border:0;${FONT}font-size:18px;font-weight:bold;color:#ffffff;">`
    : studio
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${studio}</title>
<style>
  @media only screen and (max-width: 620px) {
    .container { width: 100% !important; }
    .px { padding-left: 20px !important; padding-right: 20px !important; }
${phoneSizes.map((s) => `    .f${s} { font-size: ${s}px !important; }\n`).join('')}  }
</style>
</head>
<body style="margin:0;padding:0;background-color:#dcdcda;">
${OPEN} bgcolor="#dcdcda" style="width:100%;background-color:#dcdcda;"><tr><td align="center" style="padding:0;">
<table role="presentation" class="container" border="0" cellpadding="0" cellspacing="0" width="600" style="width:600px;max-width:600px;table-layout:fixed;">
<tr><td align="center" bgcolor="#000000" style="background-color:#000000;color:#ffffff;padding:22px;${FONT}font-size:18px;line-height:1.3;font-weight:bold;">${logo}</td></tr>
${body}${footer(studio, isUpdate)}
</table>
</td></tr></table>
</body>
</html>
`
}
