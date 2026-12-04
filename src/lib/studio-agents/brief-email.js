// MCPAGENT.2 — a BriefDoc as an email.
//
// The layout approved in docs/mockups/sales-brief-email.html, reduced to the
// generic item: a title, its meta lines and, when the agent wrote one, a
// quiet "Suggested approach" line. Tables and inline styles only, 600px.
// Every dynamic string is HTML-escaped: the summary and the advice are the
// model's words and are shown as plain text, never as markup or a link. The
// one anchor in the email is the button to the brief in the CRM.
//
// MCPAGENT.3 — a grouped doc (the sales brief, by class) shows a heading per
// group in order and under it that group's items, or the line "Nobody to
// flag". An item's tags are chips in one neutral slate style. A notes group
// (isBriefNotesGroup) shows its heading and its note only.
//
// SALESBRIEF.2 — what is shown and in what order is briefSections' answer
// (shared/brief-view.js), as on the page and the phone: a row of numbers on
// top, then each section (its heading, its groups, and one line naming the
// groups with nobody under them). An item's alerts are amber chips; its name
// links to the contact in the CRM.

import { escapeHtml } from '@/lib/html-escape'

// MCPAGENT.4 — the copy, formatBriefDate and isBriefNotesGroup live in
// shared/brief-view.js (the phone renders the same words). They are
// re-exported here under the same names, so every import of this file is as
// it was.
import {
  BRIEF_PLAIN_NOTICE, BRIEF_EMPTY_BODY, BRIEF_GROUP_EMPTY, BRIEF_GROUPED_EMPTY_BODY, BRIEF_GROUPED_EMPTY_PARTIAL_BODY,
  BRIEF_FOOTER_LIST, BRIEF_BUTTON_LABEL, BRIEF_SUMMARY_LABEL, BRIEF_ADVICE_LABEL, BRIEF_PREPARED_BY,
  formatBriefDate, briefSections,
} from '@shared/brief-view'

export * from '@shared/brief-view'

// BRIEFPRINT.1 — the email is also printed from the inbox, so it is built to
// come out right on paper:
//   KEEP   a card, a tile or a grey panel is never cut in two by a page end.
//   HOLD   a heading is never left alone at the foot of a page.
//   EXACT  the black bar and the coloured chips print as they look, even when
//          the mail client's print leaves background colours out; without it
//          the bar's white wordmark would print white on white.
// These are inline, so they hold where a mail client drops the <style> block.
// PRINT_STYLE is the rest, for clients that keep it: a white page with no
// grey surround, the brief at the paper's full width, and no button (a
// button cannot be pressed on paper).
const KEEP = 'page-break-inside:avoid;break-inside:avoid;'
const HOLD = 'page-break-after:avoid;break-after:avoid;'
const EXACT = '-webkit-print-color-adjust:exact;print-color-adjust:exact;'
const PRINT_STYLE = '<style>@media print{'
  + 'body{background-color:#ffffff !important;padding:0 !important;}'
  + '.brief-wrap{max-width:none !important;}'
  + '.brief-sheet{border:0 !important;}'
  + '.brief-button{display:none !important;}'
  + '}</style>'

const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;"
const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'

const text = (value) => escapeHtml(value == null ? '' : value)
const oneLine = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
const isHttpUrl = (value) => typeof value === 'string' && /^https?:\/\//i.test(value.trim())

// The grey panel with a thin left rule and a small uppercase label: used only
// for the words the agent wrote (the summary and each suggested approach).
function quietPanel(label, body, { padding, bodySize }) {
  return (
    `<table ${TABLE} width="100%"><tr>` +
    `<td style="background-color:#f6f6f6;border-left:2px solid #a3a3a3;padding:${padding};${FONT}${KEEP}${EXACT}">` +
    `<div style="font-size:10px;line-height:14px;letter-spacing:0.08em;text-transform:uppercase;color:#737373;font-weight:700;">${text(label)}</div>` +
    `<div style="${bodySize}padding-top:3px;">${text(body)}</div>` +
    `</td></tr></table>`
  )
}

function headerRow(doc, branding) {
  const studioName = oneLine(doc.studio_name)
  const brandName = oneLine(branding?.shortName) || oneLine(branding?.companyName)
  const logoUrl = isHttpUrl(branding?.logoUrl) ? branding.logoUrl.trim() : null
  const wordmark = brandName || studioName

  // A studio's logo is drawn for a light page (company_settings.logo_url is
  // the one the CRM shows on white), so it gets a white bar with a rule under
  // it; on the black bar a dark logo cannot be seen. The text wordmark keeps
  // the black bar.
  const onLight = Boolean(logoUrl)
  const ink = onLight ? '#111111' : '#ffffff'
  const quiet = onLight ? '#525252' : '#d4d4d4'
  const bar = onLight
    ? 'background-color:#ffffff;border-bottom:2px solid #111111;padding:18px 20px 16px 20px;'
    : 'background-color:#111111;padding:18px 20px;'

  const left = logoUrl
    ? `<img src="${text(logoUrl)}" alt="${text(wordmark)}" height="28" style="display:block;height:28px;width:auto;max-width:200px;border:0;outline:none;text-decoration:none;color:${ink};${FONT}font-size:20px;line-height:28px;font-weight:900;">`
    : text(wordmark)
  // The studio name sits on the right unless it is already the wordmark.
  const showStudio = Boolean(studioName) && (Boolean(logoUrl) || wordmark !== studioName)
  const right = showStudio
    ? `<td align="right" style="${FONT}font-size:13px;line-height:24px;color:${quiet};">${text(studioName)}</td>`
    : ''

  return (
    `<tr><td style="${bar}${EXACT}">` +
    `<table ${TABLE} width="100%"><tr>` +
    `<td style="${FONT}font-size:20px;line-height:24px;font-weight:900;letter-spacing:0.04em;color:${ink};">${left}</td>` +
    right +
    `</tr></table></td></tr>`
  )
}

// One style for every tag. Each chip is its own inline block, so a row of
// them wraps on a narrow screen, and a long one breaks inside itself.
const CHIP = 'display:inline-block;max-width:100%;margin:0 6px 6px 0;padding:3px 9px;border-radius:999px;background-color:#f1f5f9;color:#334155;font-size:12px;line-height:18px;font-weight:600;word-break:break-word;' + EXACT

// SALESBRIEF.2 — an alert: the same chip in amber (bg-amber-500/10 text-amber-700 on the page).
const ALERT_CHIP = CHIP.replace('background-color:#f1f5f9;color:#334155;', 'background-color:#fef3c7;color:#b45309;')

function chipsRow(item) {
  const chips = [
    ...item.tags.map((tag) => `<span style="${CHIP}">${text(tag)}</span>`),
    ...(Array.isArray(item.alerts) ? item.alerts : []).map((tag) => `<span style="${ALERT_CHIP}">${text(tag)}</span>`),
  ]
  if (chips.length === 0) return ''
  return `<tr><td style="padding:2px 16px 0 16px;${FONT}">${chips.join('')}</td></tr>`
}

// The item's title. With a contact and the CRM's address it links to the
// contact: the address is built here from an id code supplied, never from a
// word of the model's.
function titleHtml(item, appOrigin) {
  if (!appOrigin || !/^[0-9a-f-]{36}$/i.test(item.contact_id || '')) return text(item.title)
  return `<a href="${text(`${appOrigin}/contacts/${item.contact_id}`)}" style="color:#111111;text-decoration:underline;">${text(item.title)}</a>`
}

function itemRow(item, appOrigin) {
  const meta = item.meta
    .filter((line) => oneLine(line))
    .map((line) => `<tr><td style="padding:2px 16px 0 16px;${FONT}font-size:13px;line-height:20px;color:#525252;">${text(line)}</td></tr>`)
    .join('')
  const advice = item.advice
    ? `<tr><td style="padding:12px 16px 0 16px;">${quietPanel(BRIEF_ADVICE_LABEL, item.advice, { padding: '9px 12px', bodySize: 'font-size:14px;line-height:20px;color:#262626;' })}</td></tr>`
    : ''
  return (
    `<tr><td style="padding:0 20px 12px 20px;">` +
    `<table ${TABLE} width="100%" style="border:1px solid #e5e5e5;border-radius:8px;background-color:#ffffff;${KEEP}">` +
    `<tr><td style="padding:14px 16px 4px 16px;${FONT}font-size:17px;line-height:24px;color:#111111;font-weight:700;">${titleHtml(item, appOrigin)}</td></tr>` +
    chipsRow(item) +
    meta +
    advice +
    `<tr><td style="height:14px;line-height:14px;font-size:0;">&nbsp;</td></tr>` +
    `</table></td></tr>`
  )
}

// A row of numbers, each over its label.
function statsRow(stats, { padding = '0 20px 18px 20px' } = {}) {
  if (stats.length === 0) return ''
  const width = Math.floor(100 / stats.length)
  const cells = stats.map((stat) => (
    `<td width="${width}%" valign="top" style="padding:0 4px;">` +
    `<table ${TABLE} width="100%" style="border:1px solid #e5e5e5;border-radius:8px;${KEEP}"><tr><td style="padding:10px 12px;${FONT}">` +
    `<div style="font-size:24px;line-height:28px;font-weight:800;color:#111111;">${text(String(stat.value))}</div>` +
    `<div style="font-size:12px;line-height:16px;color:#525252;">${text(stat.label)}</div>` +
    `</td></tr></table></td>`
  )).join('')
  return `<tr><td style="padding:${padding};"><table ${TABLE} width="100%" style="margin:0 -4px;"><tr>${cells}</tr></table></td></tr>`
}

const quietRow = (line) => `<tr><td style="padding:0 20px 14px 20px;${FONT}font-size:13px;line-height:20px;color:#737373;">${text(line)}</td></tr>`

// A group: its heading under a thin rule, then its numbers, its items or
// "Nobody to flag", its lines, then its note (for example "and 3 more").
function groupRows(group, appOrigin) {
  const rows = []
  if (oneLine(group.title)) {
    rows.push(
      `<tr style="${HOLD}"><td style="padding:0 20px;"><table ${TABLE} width="100%"><tr>` +
      `<td style="border-top:1px solid #e5e5e5;padding:14px 0 10px 0;${FONT}font-size:15px;line-height:22px;font-weight:700;color:#111111;${HOLD}">${text(group.title)}</td>` +
      `</tr></table></td></tr>`,
    )
  }
  rows.push(statsRow(group.stats, { padding: '0 20px 10px 20px' }))
  if (group.emptyLine) rows.push(quietRow(group.emptyLine))
  for (const item of group.items) rows.push(itemRow(item, appOrigin))
  for (const line of group.lines) rows.push(quietRow(line).replace('0 20px 14px 20px', '0 20px 4px 20px').replace('color:#737373', 'color:#525252'))
  if (group.lines.length > 0) rows.push(`<tr><td style="height:10px;line-height:10px;font-size:0;">&nbsp;</td></tr>`)
  if (group.note) {
    rows.push(`<tr><td style="padding:0 20px 14px 20px;${FONT}font-size:12px;line-height:18px;color:#737373;">${text(group.note)}</td></tr>`)
  }
  return rows.join('')
}

// A section: its heading over a heavy rule and its line of explanation, its
// groups, then the one line naming the groups with nobody under them.
function sectionRows(section, appOrigin) {
  const rows = []
  if (oneLine(section.title)) {
    rows.push(
      `<tr style="${HOLD}"><td style="padding:6px 20px 0 20px;"><table ${TABLE} width="100%"><tr>` +
      `<td style="border-top:2px solid #111111;padding:14px 0 ${section.sub ? '2px' : '10px'} 0;${FONT}font-size:12px;line-height:18px;letter-spacing:0.08em;text-transform:uppercase;font-weight:800;color:#111111;${HOLD}">${text(section.title)}</td>` +
      `</tr></table></td></tr>`,
    )
    if (section.sub) rows.push(`<tr style="${HOLD}"><td style="padding:0 20px 10px 20px;${FONT}font-size:13px;line-height:18px;color:#737373;">${text(section.sub)}</td></tr>`)
  }
  for (const group of section.groups) rows.push(groupRows(group, appOrigin))
  if (section.quietLine) rows.push(quietRow(section.quietLine))
  return rows.join('')
}

function bodyRows(doc, appOrigin) {
  const view = briefSections(doc)
  const rows = []
  if (view.emptyBody) {
    rows.push(`<tr><td style="padding:0 20px 18px 20px;${FONT}font-size:16px;line-height:24px;font-weight:700;color:#111111;">${text(view.emptyBody)}</td></tr>`)
  }
  rows.push(statsRow(view.stats))
  if (view.notice) {
    rows.push(
      `<tr><td style="padding:0 20px 18px 20px;"><table ${TABLE} width="100%"><tr>` +
        `<td style="border:1px solid #e5e5e5;border-radius:6px;padding:10px 14px;${FONT}font-size:13px;line-height:20px;color:#525252;">${text(view.notice)}</td>` +
        `</tr></table></td></tr>`,
    )
  } else if (view.summary) {
    rows.push(
      `<tr><td style="padding:0 20px 16px 20px;">${quietPanel(BRIEF_SUMMARY_LABEL, view.summary, { padding: '12px 14px', bodySize: 'font-size:15px;line-height:22px;color:#111111;' })}</td></tr>`,
    )
  }

  for (const section of view.sections) rows.push(sectionRows(section, appOrigin))
  if (view.loose.length > 0 && view.groups.length > 0) {
    rows.push(`<tr><td style="padding:0 20px;"><table ${TABLE} width="100%"><tr><td style="border-top:1px solid #e5e5e5;height:14px;line-height:14px;font-size:0;">&nbsp;</td></tr></table></td></tr>`)
  }
  for (const item of view.loose) rows.push(itemRow(item, appOrigin))

  // Says which words are the agent's, when there are any.
  const shown = [...view.groups.flatMap((group) => group.items), ...view.loose]
  if (view.summary || (!view.notice && shown.some((item) => item.advice))) {
    rows.push(
      `<tr><td style="padding:2px 20px 12px 20px;${FONT}font-size:12px;line-height:18px;color:#737373;">The grey panels are written by ${text(doc.agent_name)}. Everything else is read from the CRM.</td></tr>`,
    )
  }
  return rows.join('')
}

function buttonRow(briefUrl) {
  if (!isHttpUrl(briefUrl)) return ''
  return (
    `<tr class="brief-button"><td style="padding:10px 20px 22px 20px;"><table ${TABLE}><tr>` +
    `<td style="background-color:#111111;border-radius:6px;${EXACT}">` +
    `<a href="${text(briefUrl.trim())}" style="display:inline-block;padding:11px 20px;${FONT}font-size:14px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;">${text(BRIEF_BUTTON_LABEL)}</a>` +
    `</td></tr></table></td></tr>`
  )
}

/**
 * @param {object} doc a BriefDoc (see brief-doc.js)
 * @param {object} [options]
 * @param {{ companyName?: string, shortName?: string, logoUrl?: string|null } | null} [options.branding]
 *        what getLocationBranding() returns; without it the header shows the studio name as text
 * @param {string|null} [options.briefUrl] the brief on /briefs; the button is left out without an http address
 * @returns {{ subject: string, htmlBody: string }}
 */
export function renderBriefEmail(doc, { branding = null, briefUrl = null } = {}) {
  // SALESBRIEF.2 — a brief with a headline (counts, never a name) opens its subject with it.
  const opening = oneLine(doc.headline) || oneLine(doc.title)
  const subject = `${opening}: ${oneLine(doc.studio_name)}, ${formatBriefDate(doc.local_date)}`
  // The CRM's own address, from the brief's link: where a person's name links to.
  let appOrigin = null
  try { appOrigin = isHttpUrl(briefUrl) ? new URL(briefUrl.trim()).origin : null } catch { appOrigin = null }

  const htmlBody =
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="color-scheme" content="light only">` +
    `<title>${text(oneLine(doc.title))}</title>${PRINT_STYLE}</head>` +
    `<body style="margin:0;padding:24px 12px;background-color:#ededed;">` +
    `<table ${TABLE} width="100%"><tr><td align="center">` +
    `<table ${TABLE} width="100%" class="brief-wrap" style="max-width:600px;"><tr><td>` +
    `<table ${TABLE} width="100%" class="brief-sheet" style="background-color:#ffffff;border:1px solid #dcdcdc;">` +
    headerRow(doc, branding) +
    `<tr><td style="padding:24px 20px 4px 20px;${FONT}font-size:24px;line-height:30px;font-weight:800;color:#111111;">${text(doc.title)}</td></tr>` +
    `<tr><td style="padding:0 20px 18px 20px;${FONT}font-size:14px;line-height:20px;color:#737373;">${text(formatBriefDate(doc.local_date, { year: true }))}</td></tr>` +
    bodyRows(doc, appOrigin) +
    buttonRow(briefUrl) +
    `<tr><td style="border-top:1px solid #e5e5e5;padding:16px 20px 22px 20px;${FONT}font-size:12px;line-height:18px;color:#737373;">` +
    `${text(BRIEF_FOOTER_LIST)}<br>${text(BRIEF_PREPARED_BY)} ${text(doc.agent_name)}` +
    `</td></tr>` +
    `</table></td></tr></table></td></tr></table></body></html>`

  return { subject, htmlBody }
}
