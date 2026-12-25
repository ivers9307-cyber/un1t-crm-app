// One short group of fields in a long form: a heading, an optional line of
// help and an optional control on the right.
export default function FormSection({ title, hint, action, children }) {
  return (
    <section className="space-y-4 rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0 sm:p-5">
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">{title}</h2>
          {action}
        </div>
      )}
      {hint && <p className="max-w-prose text-sm text-un1t-subtle">{hint}</p>}
      {children}
    </section>
  )
}
