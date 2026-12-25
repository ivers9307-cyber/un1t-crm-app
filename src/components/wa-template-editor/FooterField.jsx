// The optional line under the message.
import { INPUT } from '@/components/field-classes'
import FormSection from '@/components/FormSection'

export default function FooterField({ text, setText, locked }) {
  return (
    <FormSection title="Footer (optional)">
      <input
        type="text"
        value={text}
        onChange={e => setText(e.target.value)}
        aria-label="Footer"
        placeholder="e.g. Reply STOP to unsubscribe"
        maxLength={60}
        disabled={locked}
        className={`${INPUT} w-full`}
      />
    </FormSection>
  )
}
