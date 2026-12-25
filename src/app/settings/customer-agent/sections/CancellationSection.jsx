'use client'

// MIASETTINGS.2c — Cancellation form (CANCEL-FORM.2): "Cancel memberships in
// Glofox automatically" at the top, then the form's three steps. Its own
// duplicate Save button is gone: the page's Save covers it.

import CancellationFormFields from './CancellationFormFields'
import { CARD, CARD_TITLE, HINT, PLAIN_SET } from '../components/look'

export default function CancellationSection({ agent, renderField, canEdit }) {
  const { settings, templates, setField } = agent
  return (
    <fieldset disabled={!canEdit} className={PLAIN_SET}>
      <div className="space-y-5">
      <section className={CARD}>
        <h3 className={CARD_TITLE}>Membership cancellation form</h3>
        <p className={`mb-3 mt-1 max-w-prose ${HINT}`}>
          Staff send a member a private, single-use link (by email or WhatsApp) to pause or cancel
          their membership. Submissions land in Approvals like any other request. Every word the member
          sees is editable here; leave a field blank to use the default shown. Placeholders:{' '}
          <code>{'{first_name}'}</code> <code>{'{plan}'}</code> <code>{'{location}'}</code>{' '}
          <code>{'{link}'}</code> <code>{'{end_date}'}</code> <code>{'{start_date}'}</code>.
        </p>
        {renderField('glofox_auto_cancel')}
      </section>
      <CancellationFormFields settings={settings} templates={templates} setField={setField} />
      </div>
    </fieldset>
  )
}
