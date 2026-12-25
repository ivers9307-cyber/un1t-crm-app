// One example per variable in the words above it: Meta reviews against these.
import { INPUT } from '@/components/field-classes'

export default function SampleValues({ hint, vars, samples, setSamples, locked }) {
  if (vars.length === 0) return null
  return (
    <div className="space-y-2 border-t border-un1t-border pt-4">
      <p className="text-sm text-un1t-subtle">{hint}</p>
      {vars.map((i) => (
        <label key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-[3rem] break-all text-sm font-medium text-un1t-text">{`{{${i}}}`}</span>
          <input
            type="text"
            value={samples[i] || ''}
            onChange={e => setSamples(s => ({ ...s, [i]: e.target.value }))}
            placeholder={`Example for {{${i}}}`}
            disabled={locked}
            className={`${INPUT} flex-[1_1_180px]`}
          />
        </label>
      ))}
    </div>
  )
}
