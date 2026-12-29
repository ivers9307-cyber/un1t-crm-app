// @vitest-environment jsdom
// INBOXPERM.1 — the thread header must not crush the name or push Done
// outside the header when the contact side panel is open (measured on
// production at 1440 px: the header was 458 px wide, its content 696 px, and
// the button lay under the panel where it could not be clicked). The header
// and its controls group wrap, the name keeps a readable minimum, and Snooze
// and Done share one wrapper so they drop to the next line together.
// MSGLIST.1 — both inboxes now use the one header, so it is rendered here, and
// each inbox is held to using it.
import { createElement } from 'react'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'
import fs from 'node:fs'
import path from 'node:path'
import ChatHeader from '../src/components/inbox/ChatHeader.jsx'

describe.each(['WAInbox.jsx', 'IGInbox.jsx'])('%s', (file) => {
  it('uses the shared header, once, and hands it Snooze and Done', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'components', file), 'utf8')
    expect(src.match(/<ChatHeader\n/g)).toHaveLength(1)
    const header = src.slice(src.indexOf('<ChatHeader\n'), src.indexOf('<ChatTimeline\n'))
    expect(header).toMatch(/snooze=\{[^]*<SnoozeControl\n/)
    expect(header).toMatch(/onDone=\{conversation \? \(\) => toggleResolved\(conversation\) : null\}/)
  })
})

describe('the thread header', () => {
  beforeEach(() => {
    render(createElement(ChatHeader, {
      name: 'Pat Example', line: 'Not assigned', snooze: createElement('button', { type: 'button' }, 'Snooze'),
      onDone: () => {}, moreOpen: false, onMoreOpen: () => {}, moreButtonRef: { current: null }, more: 'more',
    }))
  })
  afterEach(cleanup)
  const pair = () => screen.getByTestId('snooze-done')

  it('Snooze and Done sit in one wrapper that does not split, and Done never shrinks', () => {
    const done = screen.getByRole('button', { name: 'Done' })
    expect(pair().contains(done)).toBe(true)
    expect(pair().contains(screen.getByText('Snooze'))).toBe(true)
    expect(pair().className).not.toMatch(/flex-wrap/)
    expect(done.className).toMatch(/shrink-0/)
  })

  it('the header and its controls group wrap, and the name keeps a readable minimum', () => {
    const controls = pair().parentElement
    expect(controls.className).toMatch(/flex-wrap/)
    expect(controls.className).toMatch(/min-w-0/)
    expect(controls.parentElement.className).toMatch(/flex-wrap/)
    expect(controls.parentElement.className).toMatch(/gap-y-/)
    expect(controls.previousElementSibling.className).toMatch(/min-w-0.*basis-48/)
    expect(screen.getByRole('heading').className).toMatch(/truncate/)
  })
})
