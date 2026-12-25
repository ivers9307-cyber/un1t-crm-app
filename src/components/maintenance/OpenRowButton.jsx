// The name in the first column of a register: a real button that covers the
// whole row, so a press anywhere on the row opens it. The row is `relative`.
export default function OpenRowButton({ onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left font-semibold text-un1t-text after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-un1t-accent"
    >
      {children}
    </button>
  )
}

export const OPEN_ROW = 'relative cursor-pointer hover:bg-un1t-control'
