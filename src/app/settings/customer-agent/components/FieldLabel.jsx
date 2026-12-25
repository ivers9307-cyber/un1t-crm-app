'use client'

// MIAORG.1 Task 3 — a field label with its source tag ("Organisation
// default" / "Default", or the "Use organisation default" link) beside it.
// For the custom editors (quiet hours, template pickers, trial finisher);
// the plain fields use AgentField. Moved out of CustomerAgentClient
// (MIASETTINGS.2c) unchanged.
import { FIELD_LABEL } from './look'

// `htmlFor` ties the label to its control.
export default function FieldLabel({ tag, htmlFor, children }) {
  return (
    <div className="mb-1 flex flex-wrap items-center justify-between gap-x-2">
      <label htmlFor={htmlFor} className={FIELD_LABEL}>{children}</label>
      {tag}
    </div>
  )
}
