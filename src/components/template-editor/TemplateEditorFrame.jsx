// The one frame both template editors open in: a bar with the way back, the
// title and the actions, then the fields. `problem` stays in view under the
// bar; `notes` scroll away with the form. With `preview` the
// fields sit on the left and what the customer sees stays in view beside them;
// on a phone it comes after the fields.
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'

const SIDES = 'px-4 md:px-8'

export default function TemplateEditorFrame({ backHref, title, tags, actions, problem, notes, preview, children }) {
  return (
    <div className="flex h-[calc(100vh-var(--phone-bar,0px))] flex-col">
      <header className={`flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-un1t-border py-3 ${SIDES}`}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <Link href={backHref} aria-label="Back to templates" title="Back to templates" className="-ml-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-un1t-subtle hover:text-un1t-text">
            <ArrowLeft size={20} aria-hidden="true" />
          </Link>
          <h1 className="text-xl font-bold text-un1t-text">{title}</h1>
          {tags}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 max-md:w-full max-md:[&>button]:min-h-[44px] max-md:[&>button]:flex-1">{actions}</div>}
      </header>
      {problem && <div className={`max-h-[40vh] shrink-0 overflow-y-auto border-b border-un1t-border py-3 ${SIDES}`}>{problem}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {notes && <div className={`space-y-2 pt-3 empty:hidden ${SIDES}`}>{notes}</div>}
        {preview ? (
          <div className={`grid max-w-6xl gap-6 py-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-10 ${SIDES}`}>
            <div className="min-w-0 space-y-5">{children}</div>
            <aside aria-labelledby="template-preview-title">
              <div className="lg:sticky lg:top-5">
                <h2 id="template-preview-title" className="mb-3 text-base font-semibold text-un1t-text green:text-lg green:font-bold">What they&apos;ll see</h2>
                {preview}
              </div>
            </aside>
          </div>
        ) : children}
      </div>
    </div>
  )
}
