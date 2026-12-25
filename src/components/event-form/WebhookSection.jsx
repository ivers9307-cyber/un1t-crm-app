import FormSection from '../FormSection'
import { TextField } from './fields'

// Webhook
export default function WebhookSection({ webhookUrl, setWebhookUrl }) {
  return (
    <FormSection
      title="Webhook"
      hint="When a booking is made, the CRM will POST the booking details to this URL. Use your automation tool's webhook URL to trigger automations."
    >
      <TextField id="event-webhook" label="Webhook address" type="url" value={webhookUrl} onChange={e => setWebhookUrl(e.target.value)} placeholder="https://example.com/webhook/xxxxx" />
    </FormSection>
  )
}
