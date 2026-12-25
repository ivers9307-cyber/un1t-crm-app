import Link from 'next/link'
import { Field } from '@/components/ui'
import { PLATFORM_NAME } from '@/lib/brand-name'
import PricingTiersEditor from '@/components/PricingTiersEditor'
import RegistrationQuestionsEditor from '@/components/RegistrationQuestionsEditor'
import FormSection from '../FormSection'
import { INPUT, TEXT_LINK } from '../field-classes'
import { FormField, FULL, HINT, MONEY, Notice, SubHeading, SwitchRow } from './parts'

const RULE = 'border-t border-un1t-border pt-4'

// Who is paid, what it costs, and who may book.
export default function PricingSection({
  brand, durationMinutes, hireFeeHost, hireFeeOverride,
  hostId, kind, locationId, locationOptions,
  memberFee, memberNoun, memberPricingEnabled, membersOnly,
  meta, nonMemberFee, phoneRequired, pricingTiers,
  registrationQuestions, selectedHost, setDurationMinutes, setHireFeeOverride,
  setHostId, setMemberFee, setMemberPricingEnabled, setMembersOnly,
  setNonMemberFee, setPhoneRequired, setPricingTiers, setRegistrationQuestions,
  setShared, setVenueChoice, shared, showHireFeeOverride,
  stripeHosts, venueChoice,
}) {
  const noun = meta.value === 'race' ? 'race' : 'event'
  return (
    <>
      <FormSection
        title="Pricing"
        hint={(
          <>
            Prices are per person. In a mixed group each person pays their own rate (2 members and 2
            non-members on a 4-{meta.value === 'race' ? 'person team' : 'spot group'} = 2 × member fee + 2 × non-member fee). Leave a fee blank
            to make that category free. {brand ? `${brand} members` : 'Members'} are matched by the email on their member account.
          </>
        )}
      >
        {/* EVENTS-HOST.4 — payout routing: who gets paid for this event */}
        {stripeHosts.length === 0 ? (
          <div>
            <div className="mb-1 text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Who gets paid</div>
            <p className={HINT}>
              {PLATFORM_NAME} (settles via Revolut). Add a third-party host in{' '}
              <Link href="/settings/hosts" className={TEXT_LINK}>Settings → Event hosts</Link>{' '}
              to pay someone else directly.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <FormField
              id="event-host"
              label="Who gets paid"
              as="select"
              value={hostId}
              onChange={(e) => setHostId(e.target.value)}
              hint={selectedHost
                ? <>Tickets settle to {selectedHost.name}&apos;s own Stripe account, with {PLATFORM_NAME}&apos;s €{(((selectedHost.platform_fee_cents ?? 0)) / 100).toFixed(2)} booking fee added per ticket.</>
                : <>{brand ? `${brand} event` : 'Internal event'}: ticket money settles to {PLATFORM_NAME} via Revolut.</>}
            >
              <option value="">{PLATFORM_NAME} (settles via Revolut)</option>
              {stripeHosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}{h.charges_enabled ? '' : ' (Stripe not connected)'}
                </option>
              ))}
            </FormField>
            {selectedHost && !selectedHost.charges_enabled && (
              <Notice>
                {selectedHost.name} hasn&apos;t finished connecting Stripe, so this event can&apos;t take paid registrations until they do.{' '}
                <Link href={`/settings/hosts/${selectedHost.id}`} className="font-semibold underline underline-offset-4">Finish setup</Link>.
              </Notice>
            )}
          </div>
        )}
        {showHireFeeOverride && (
          <FormField
            id="event-hire-fee"
            label="Venue hire fee for this event (€)"
            type="number"
            min={0}
            max={10000}
            step="0.01"
            inputMode="decimal"
            value={hireFeeOverride}
            onChange={(e) => setHireFeeOverride(e.target.value)}
            placeholder={hireFeeHost.venue_hire_fee_cents ? (hireFeeHost.venue_hire_fee_cents / 100).toFixed(2) : '0.00'}
            className={MONEY}
            hint={<>Leave blank to use {hireFeeHost.name}&apos;s fee ({`€${(((hireFeeHost.venue_hire_fee_cents ?? 0)) / 100).toFixed(2)}`}); 0 means no fee for this event. A fee already being charged or paid keeps its amount.</>}
          />
        )}

        <FormField
          id="event-non-member-fee"
          label="Non-member fee (€ per person)"
          type="number"
          min={0}
          step="0.01"
          value={nonMemberFee}
          onChange={e => setNonMemberFee(e.target.value)}
          placeholder="Free"
          className={MONEY}
          hint={<>Charged per non-member entrant. Leave empty for a free {noun}.</>}
        />

        <SwitchRow
          label={<>Different pricing for {memberNoun}</>}
          name={`Different pricing for ${memberNoun}`}
          hint="When on, the signup form checks member emails and gives each member found the member rate."
          checked={memberPricingEnabled}
          onChange={setMemberPricingEnabled}
        />
        {memberPricingEnabled && (
          <FormField
            id="event-member-fee"
            label="Member fee (€ per person)"
            type="number"
            min={0}
            step="0.01"
            value={memberFee}
            onChange={e => setMemberFee(e.target.value)}
            placeholder="Free for members"
            className={MONEY}
            hint={<>Empty = members enter free. Members are matched against contacts with active membership at the {noun}&apos;s location.</>}
          />
        )}

        {/* TIERS.1 — early bird, capacity tiers and a group price replace the
            non-member fee while they apply. */}
        <div className={`space-y-3 ${RULE}`}>
          <SubHeading title="Pricing tiers (optional)" />
          <PricingTiersEditor value={pricingTiers} onChange={setPricingTiers} />
        </div>
      </FormSection>

      <FormSection title="Place and length">
        {/* SHELLYEVENTS.2 — the studio it is held at keeps that studio's
            lights, power and air conditioning on for the event. */}
        <Field
          id="re-held-at"
          label="Where is it held?"
          hint="The studio is kept on while the event runs, for the time set under Automations. Somewhere else leaves every studio alone."
        >
          {(p) => (
            <select {...p} value={venueChoice} onChange={(e) => setVenueChoice(e.target.value)} className={FULL}>
              <option value="">{hostId ? 'Somewhere else' : 'This studio'}</option>
              {locationOptions.filter((o) => hostId || o.id !== locationId).map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
              {!hostId && <option value="offsite">Somewhere else</option>}
            </select>
          )}
        </Field>
        {/* CALENDAR.1 — the "add to calendar" entry's length. */}
        <FormField
          id="event-duration"
          label="Duration (minutes, optional)"
          type="number"
          min={5}
          max={1440}
          step={1}
          value={durationMinutes}
          onChange={(e) => setDurationMinutes(e.target.value)}
          placeholder={kind === 'race' ? '120' : '60'}
          className={`${INPUT} w-full sm:w-44`}
          hint={<>For the calendar entry customers add. Blank = {kind === 'race' ? '2 hours' : '1 hour'}.</>}
        />
      </FormSection>

      <FormSection title="Signup form">
        {/* QUESTIONS.1 — asked at signup; answers appear on the Teams page and in the export. */}
        <div className="space-y-3">
          <SubHeading title="Questions at signup (optional)" />
          <RegistrationQuestionsEditor value={registrationQuestions} onChange={setRegistrationQuestions} />
        </div>
        {/* EVENTFORM.1 — the phone field is always on the form; this decides
            whether a booking can be made without one. */}
        <div className={RULE}>
          <SwitchRow
            label="Require a phone number"
            hint="When off, the signup form still asks for a phone number but people can book without one. WhatsApp reminders reach only people who gave a number."
            checked={phoneRequired}
            onChange={setPhoneRequired}
          />
        </div>
        <div className={RULE}>
          <SwitchRow
            label="Members only"
            hint={<>Refuse signups that include anyone who is not a verified member. Works whatever the price: a free members-only {noun} is fine.</>}
            checked={membersOnly}
            onChange={setMembersOnly}
          />
        </div>
        <div className={RULE}>
          <SwitchRow
            label="Shared across all locations"
            hint={<>Show this {noun} in every studio&apos;s events list, not just its own location.</>}
            checked={shared}
            onChange={setShared}
          />
        </div>
      </FormSection>
    </>
  )
}
