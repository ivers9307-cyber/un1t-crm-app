// MCPWRITES.2 — an email body as plain text, for an agent that has to rewrite
// a body it cannot edit (one built in the CRM's visual editor). Reading only:
// headings and paragraphs as lines, list items as "- …", links and buttons as
// "text (url)", images as "[image: alt]". Never used to send anything.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }

function decode(text) {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+|#39);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
}

export const BODY_TEXT_CAP = 20_000

/**
 * @param {string|null|undefined} html
 * @param {{ cap?: number }} [opts]
 * @returns {{ text: string, truncated: boolean }}
 */
export function emailBodyText(html, { cap = BODY_TEXT_CAP } = {}) {
  let s = String(html ?? '')
  s = s.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<img\b[^>]*?\balt\s*=\s*(["'])(.*?)\1[^>]*>/gi, (_, _q, alt) => (alt.trim() ? ` [image: ${alt.trim()}] ` : ' '))
    .replace(/<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a\s*>/gi, (_, _q, href, inner) => {
      const label = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      if (!label) return ` (${href}) `
      return label === href ? ` ${href} ` : ` ${label} (${href}) `
    })
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|tr|table|ul|ol|li|blockquote)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
  s = decode(s)
    .split('\n')
    .map((line) => line.replace(/[ \t ]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim()
  if (s.length <= cap) return { text: s, truncated: false }
  return { text: s.slice(0, cap), truncated: true }
}
