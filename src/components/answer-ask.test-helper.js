// For tests of a screen that asks through useAsk(): presses the confirm button
// (true) or the way out (false) and returns the question's words, title first.
import { screen, fireEvent, within } from '@testing-library/react'

export function answerAsk(yes) {
  const dialog = screen.getByRole('dialog')
  const [no, go] = within(dialog).getAllByRole('button')
  const title = within(dialog).getByRole('heading').textContent
  const body = dialog.textContent.slice(title.length).replace(no.textContent + go.textContent, '')
  fireEvent.click(yes ? go : no)
  return `${title} ${body}`.trim()
}
