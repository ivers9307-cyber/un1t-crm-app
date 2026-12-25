// The message words and a sample value for each variable in them.
import { INPUT } from '@/components/field-classes'
import FormSection from '@/components/FormSection'
import SampleValues from './SampleValues'

export default function BodyFields({ text, setText, vars, samples, setSamples, locked }) {
  return (
    <FormSection title="Message">
      <div>
        <textarea
          value={text}
          onChange={e => setText(e.target.value)}
          aria-label="Message"
          aria-required="true"
          aria-describedby="wa-template-body-hint"
          placeholder="Hello {{1}}, welcome to {{2}}! Your trial starts today."
          rows={5}
          maxLength={1024}
          disabled={locked}
          className={`${INPUT} w-full resize-y`}
        />
        <p id="wa-template-body-hint" className="mt-1 text-sm text-un1t-subtle">
          Use {'{{1}}'}, {'{{2}}'}, etc. for variables. Max 1024 characters.
          Variables will be mapped to contact fields when sending.
        </p>
      </div>
      <SampleValues hint="Sample values. Meta reviews the template against these, so use realistic examples." vars={vars} samples={samples} setSamples={setSamples} locked={locked} />
    </FormSection>
  )
}
