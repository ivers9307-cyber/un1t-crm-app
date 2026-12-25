// The tabs inside one message: buttons, because they change what is drawn and
// not the address. On a phone the strip scrolls; the page never does.
import { tabClasses } from '@/components/ui/styles'

export default function SendTabs({ label, tabs, active, onChange }) {
  return (
    <div role="group" aria-label={label} className="-mx-4 mb-5 overflow-x-auto border-b border-un1t-border px-4 pb-2 md:mx-0 md:px-0">
      <div className="flex w-max gap-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={active === t.key}
            onClick={() => onChange(t.key)}
            className={`${tabClasses({ active: active === t.key })} !flex-none max-md:min-h-[44px]`}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  )
}
