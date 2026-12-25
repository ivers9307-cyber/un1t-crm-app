// LOOK.1: PageHeader, the top of every staff page: title, one line of
// context, then search and the page's single main button. Tabs go in children.
// Presentational only: RSC-compatible, no directive.
import clsx from 'clsx'

/**
 * @param {object} props
 * @param {React.ReactNode} props.title       the page's h1
 * @param {React.ReactNode} [props.context]   quiet line under the title (studio, count)
 * @param {React.ReactNode} [props.search]    search button or field
 * @param {React.ReactNode} [props.action]    the main button; one per page
 * @param {React.ReactNode} [props.children]  below the row, usually Tabs
 */
export default function PageHeader({ title, context, search, action, className, children, ...rest }) {
  return (
    <header className={clsx('mb-5', className)} {...rest}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-[1_1_260px]">
          <h1 className="text-2xl font-bold text-un1t-text green:text-[26px] green:leading-[1.15] green:md:text-[28px]">{title}</h1>
          {context != null && <div className="mt-[3px] text-sm text-un1t-subtle green:text-[15px]">{context}</div>}
        </div>
        {search}
        {action}
      </div>
      {children != null && <div className="mt-3.5">{children}</div>}
    </header>
  )
}
