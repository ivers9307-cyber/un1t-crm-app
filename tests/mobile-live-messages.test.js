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
    expect(code).toContain('const { scrollRef, atEnd, stayAtEnd } = useStayAtEnd()')
    expect(code).toContain('onContentSizeChange={stayAtEnd}')
    expect(code).not.toContain('scrollToEnd')
    // The keyboard makes the list shorter, not its content.
    expect(code).toContain('onLayout={stayAtEnd}')
  })

  it('an open email keeps its newest message above the keyboard, but not over one just unfolded', () => {
    const code = read('email/[conversationId].jsx')
    expect(code).toContain('const { scrollRef, atEnd, stayAtEnd } = useStayAtEnd()')
    expect(code).toContain('onLayout={stayAtEnd}')
    expect(code).toMatch(/onScrollEndDrag=\{\(e\) => \{ atEnd\.current = isNearEnd\(e\.nativeEvent\) \}\}/)
    expect(code).toMatch(/onMomentumScrollEnd=\{\(e\) => \{ atEnd\.current = isNearEnd\(e\.nativeEvent\) \}\}/)
    expect(code).toMatch(/function setFolded\(id, expanded\) \{\s*suppressAutoScrollRef\.current = true\s*if \(expanded\) atEnd\.current = false/)
  })

  it('useStayAtEnd scrolls only a reader who is at the end, and again once the keyboard is up', () => {
    const hook = stripComments(readFileSync(path.resolve(import.meta.dirname, '../mobile/lib/use-stay-at-end.js'), 'utf8'))
    expect(hook).toMatch(/if \(atEnd\.current\) scrollRef\.current\?\.scrollToEnd/)
    expect(hook.match(/scrollToEnd/g)).toHaveLength(1)
    expect(hook).toContain("Keyboard.addListener('keyboardDidShow', stayAtEnd)")
    expect(hook).toContain('sub.remove()')
  })

  it('the list', () => {
    expect(read('(tabs)/whatsapp.jsx')).toMatch(/useLiveRows\(load, \{\s*tables: \['whatsapp_conversations', 'instagram_conversations'\]/)
  })
})
