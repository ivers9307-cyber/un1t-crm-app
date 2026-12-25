'use client'

// Per-location car-deposit settings. Lives at the bottom of
// /settings/locations/[id]. Two things to configure:
//   1. Default deposit amount (overridable per-car at issue time)
//   2. Terms & conditions text (the buyer must accept this verbatim)
//
// The link is shared by the operator (copied from the car's deposit
// card); the SMS delivery and the buyer receipt SMS toggle were retired
// with Twilio (TWILIO-RETIRE.1).
//
// Saving the terms text bumps locations.car_deposit_terms_version
// server-side so any in-flight buyer's accept-and-pay POST will be
// rejected and the page will reload with the new copy.

import { useState } from 'react'
import { Field, Tag } from '@/components/ui'
import { createBrowserClient } from '@/lib/supabase'
import FormSection from './FormSection'
import { INPUT } from './field-classes'
import { FULL } from './staff-form/parts'
import { SaveRow } from './location-settings/parts'
import { NO_ANSWER } from './location-settings/save'

export default function CarDepositSettings({ location }) {
  const [defaultAmount, setDefaultAmount] = useState(
    location.car_deposit_default_amount != null ? Number(location.car_deposit_default_amount) : 500
  )
  const [terms, setTerms] = useState(location.car_deposit_terms || DEFAULT_TERMS)

  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState(null)

  async function handleSave() {
    setSaving(true); setSaved(false); setError(null)

    const db = createBrowserClient()
    const trimmedTerms = (terms || '').trim()
    const termsChanged = trimmedTerms !== (location.car_deposit_terms || '').trim()

    const updates = {
      car_deposit_default_amount: defaultAmount || null,
      car_deposit_terms: trimmedTerms || null,
    }
    // Bump the version IFF the wording actually changed. That's the
    // signal the public page uses to reject stale buyers.
    if (termsChanged) {
      updates.car_deposit_terms_version = (location.car_deposit_terms_version || 1) + 1
    }

    const { error: err, status } = await db.from('locations').update(updates).eq('id', location.id)
    if (err) {
      setError(status === 0 ? NO_ANSWER : err.message)
      setSaving(false)
      return
    }
    setSaving(false)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  return (
    <FormSection
      title="Car deposit"
      hint={<>Used by the &lsquo;Create deposit link&rsquo; button on each car. You share the link with the buyer; they see these terms, and when they accept, payment is taken via Revolut Merchant.</>}
      action={<Tag tone="neutral">Terms version {location.car_deposit_terms_version || 1}</Tag>}
    >
      <Field id="deposit-amount" label="Default deposit amount (EUR)" hint="It can be changed for each car when the link is made.">
        {(control) => (
          <input
            {...control}
            type="number"
            min={1}
            step="0.01"
            value={defaultAmount}
            onChange={(e) => setDefaultAmount(parseFloat(e.target.value) || 0)}
            className={`${INPUT} block w-40`}
          />
        )}
      </Field>

      <Field
        id="deposit-terms"
        label="Terms and conditions"
        hint="Plain text or markdown. Saving any change raises the terms version: a buyer who already has the page open is asked to refresh and read them again before paying."
      >
        {(control) => (
          <textarea
            {...control}
            value={terms}
            onChange={(e) => setTerms(e.target.value)}
            rows={14}
            placeholder="The deposit is non-refundable and secures the car for the buyer..."
            className={`${FULL} resize-y leading-relaxed`}
          />
        )}
      </Field>

      <SaveRow label="Save deposit settings" error={error} saving={saving} saved={saved} savedText="Saved." onSave={handleSave} />
    </FormSection>
  )
}

const DEFAULT_TERMS = `By paying this deposit you agree to the following:

1. The deposit is non-refundable.
2. Payment of this deposit secures the vehicle for you and locks in the
   agreed sale price.
3. The vehicle will be held for you for a period of 14 days from the
   date of payment, after which the deposit may be forfeit unless an
   extension has been agreed in writing.
4. The deposit is applied as part-payment toward the final sale price
   on completion of the purchase.
5. If you choose not to proceed with the purchase, the deposit will not
   be returned.

Contact us if you have any questions before paying.`
