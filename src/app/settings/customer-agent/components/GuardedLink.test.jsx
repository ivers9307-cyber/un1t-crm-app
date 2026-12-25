// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import GuardedLink from './GuardedLink'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

// The page asks: `onAsk(go)` gets the way on, to call on a yes.
function click(dirty, init) {
  const onAsk = vi.fn()
  const reached = vi.fn((e) => e.preventDefault())
  render(<GuardedLink href="/x" dirty={dirty} onAsk={onAsk} onClick={reached}>Go</GuardedLink>)
  fireEvent.click(screen.getByRole('link', { name: 'Go' }), init)
  return { onAsk, reached }
}

describe('GuardedLink', () => {
  it('does not ask when nothing is unsaved', () => {
    const { onAsk, reached } = click(false)
    expect(onAsk).not.toHaveBeenCalled()
    expect(reached).toHaveBeenCalledTimes(1)
  })
  it('asks when dirty and goes nowhere until answered', () => {
    const { onAsk, reached } = click(true)
    expect(onAsk).toHaveBeenCalledTimes(1)
    expect(reached).not.toHaveBeenCalled()
  })
  it('goes on, without asking twice, when the person agrees; and asks again the next time', () => {
    const { onAsk, reached } = click(true)
    onAsk.mock.calls[0][0]()
    expect(reached).toHaveBeenCalledTimes(1)
    expect(onAsk).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('link', { name: 'Go' }))
    expect(onAsk).toHaveBeenCalledTimes(2)
  })
  it('does not ask for a click that opens a new tab', () => {
    const { onAsk } = click(true, { ctrlKey: true })
    expect(onAsk).not.toHaveBeenCalled()
  })
})
