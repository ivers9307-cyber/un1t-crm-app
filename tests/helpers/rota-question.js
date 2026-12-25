// The rota's yes/no questions (src/components/schedule/useConfirm.jsx) as a
// test meets them: one dialog, its words, and a press of yes or no.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'

export const questionOpen = () => screen.queryByTestId('rota-question')

/** Waits for the question, answers it, and returns its words: "text\n\ntitle". */
export async function answerQuestion(yes, timeout = 5000) {
  await waitFor(() => { if (!questionOpen()) throw new Error('nothing was asked') }, { timeout })
  const dialog = questionOpen().closest('[role="dialog"]')
  const paragraphs = [...questionOpen().querySelectorAll('p')].map((p) => p.textContent)
  const words = [...paragraphs, within(dialog).getByRole('heading').textContent].join('\n\n')
  const [no, go] = within(dialog).getAllByRole('button')
  await act(async () => { fireEvent.click(yes ? go : no) })
  return words
}
