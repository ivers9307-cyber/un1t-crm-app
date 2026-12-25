// A list that could not be read: says so, never "none yet".
import { Button } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'

export default function LoadProblem({ what, detail, onRetry }) {
  return (
    <NoteStrip>
      <p>{what}{detail ? ` ${detail}` : ''}</p>
      <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={onRetry}>Try again</Button>
    </NoteStrip>
  )
}
