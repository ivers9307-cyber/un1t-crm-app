// LIVECHAT.1 — the phone's Messages screens update by themselves. There is no
// RN component runner, so this pins that each one asks useLiveRows for its rows.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const read = (p) => stripComments(readFileSync(path.resolve(import.meta.dirname, '../mobile/app/(staff)', p), 'utf8'))

describe('the phone Messages screens are live', () => {
  it.each([
    ['whatsapp/[conversationId].jsx', 'whatsapp_messages'],
    ['instagram/[conversationId].jsx', 'instagram_messages'],
  ])('%s', (file, table) => {
    const code = read(file)
    expect(code).toContain(`useLiveRows(refresh, { tables: ['${table}'], filter: \`conversation_id=eq.\${conversationId}\``)
    // A new message never pulls someone reading back up the chat to the end.
    expect(code).toMatch(/onContentSizeChange=\{\(\) => \{ if \(atEnd\.current\)/)
    expect(code.match(/scrollToEnd/g)).toHaveLength(1)
  })

  it('the list', () => {
    expect(read('(tabs)/whatsapp.jsx')).toMatch(/useLiveRows\(load, \{\s*tables: \['whatsapp_conversations', 'instagram_conversations'\]/)
  })
})
