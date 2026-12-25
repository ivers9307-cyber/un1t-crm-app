'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui'
import { FIELD, Notice, TOUCH } from '@/components/contact/profile-ui'
import { INVOICE_CATEGORIES } from '@/lib/invoice-categories'
import XeroAccountPicker from './XeroAccountPicker'
import XeroTaxRatePicker from './XeroTaxRatePicker'
import XeroContactPicker from './XeroContactPicker'
import { CATEGORY_LABEL, fieldsEqual } from './invoice-format'
import RejectForm from './RejectForm'

export default function StageTwoBlock({ row, busy, onSaveFields, onApprove, onReject }) {
  const initial = row.extracted_fields || {}
  const [fields, setFields] = useState(initial)
  const [showRejectForm, setShowRejectForm] = useState(false)
  const [reason, setReason] = useState('')
  const dirty = !fieldsEqual(fields, initial)
  // Reset the edit form only when a DIFFERENT row is selected — never
  // on a background refresh. INV-BULK.3's queue polling replaces the
  // rows array (new extracted_fields object refs) every 5s while a
  // batch drains; keying this on row.extracted_fields wiped the
  // operator's in-progress edits (e.g. a half-picked Xero supplier)
  // mid-review, so saves appeared not to stick. row.id is the
  // identity that should reset the form.
  useEffect(() => {
    setFields(row.extracted_fields || {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.id])

  function setField(k, v) { setFields((f) => ({ ...f, [k]: v })) }

  // SUPPLIER-MEMORY.1 — when a supplier is picked by hand, pull that
  // supplier's remembered coding and pre-fill any account / category
  // fields the operator hasn't already set. Extraction does this
  // server-side for an auto-matched supplier; this covers manual
  // picks (where the invoice spelled the name differently). Never
  // clobbers a value the operator already chose.
  async function applySupplierDefault(xeroContactId) {
    try {
      const res = await fetch(
        `/api/locations/${row.location_id}/xero/supplier-default?xero_contact_id=${encodeURIComponent(xeroContactId)}`
      )
      const j = await res.json()
      if (!j.success || !j.default) return
      setFields((f) => {
        const next = { ...f }
        if (j.default.xero_account_id && !f.xero_account_id) {
          next.xero_account_id = j.default.xero_account_id
          next.account_code = j.default.account_code || f.account_code || null
        }
        if (j.default.category && !f.category) next.category = j.default.category
        return next
      })
    } catch {
      /* best-effort — a memory miss must not disrupt the review */
    }
  }

  function numField(k) {
    const v = fields[k]
    return v == null ? '' : String(v)
  }
  function strField(k) {
    const v = fields[k]
    return v == null ? '' : String(v)
  }

  const isApproved = row.status === 'data_approved'
  // ONESCREEN.1 — the fields a send rarely needs changed sit behind a toggle.
  const [showMore, setShowMore] = useState(false)

  return (
    // The action row is first and stays pinned while the fields scroll under
    // it (order-first: it is written after the fields it acts on).
    <div className="flex flex-col gap-4">

      {row.xero_error && (
        <Notice role="alert">Xero did not take this bill: {row.xero_error}</Notice>
      )}

      {/* What a send needs decided comes first: supplier, account, VAT rate. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          {/* XERO-API.2 — Xero supplier picker. Stores a structured
              xero_contact_ref so the send step knows whether to
              attach an existing ContactID or create one inline. */}
          <XeroContactPicker
            locationId={row.location_id}
            initialName={strField('supplier_name')}
            value={fields.xero_contact_ref || null}
            onChange={(ref) => {
              setField('xero_contact_ref', ref)
              // Pull this supplier's remembered account / category.
              if (ref?.kind === 'existing' && ref.xero_contact_id) {
                applySupplierDefault(ref.xero_contact_id)
              }
            }}
          />
        </div>
        {/* XERO-API.2 — Xero account picker. Stores xero_account_id on
            extracted_fields for the /Invoices push; the legacy
            account_code is kept in sync for the audit views. */}
        <XeroAccountPicker
          locationId={row.location_id}
          value={strField('xero_account_id') || null}
          onChange={(xid, full) => {
            setField('xero_account_id', xid || null)
            setField('account_code', full?.code || null)
          }}
        />
        {/* XERO-BILL-VAT.2 — VAT-rate picker. Defaults to the rate
            derived from the bill, matched against the location's real
            Xero tax rates; the bookkeeper confirms or overrides. The
            chosen TaxType is sent on every LineItem at push. */}
        <XeroTaxRatePicker
          locationId={row.location_id}
          fields={fields}
          value={strField('tax_type') || null}
          onChange={(taxType, source) => {
            setField('tax_type', taxType)
            setField('tax_type_source', taxType ? source : null)
          }}
        />
        <FieldRow label="Invoice number" value={strField('invoice_number')}  onChange={(v) => setField('invoice_number', v)} />
        <FieldRow label="Invoice date" value={strField('invoice_date')}    onChange={(v) => setField('invoice_date', v)} placeholder="YYYY-MM-DD" />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <FieldRow label="Subtotal"     value={numField('subtotal')}        onChange={(v) => setField('subtotal', v === '' ? null : Number(v))} type="number" />
        <FieldRow label="VAT" value={numField('tax_amount')}      onChange={(v) => setField('tax_amount', v === '' ? null : Number(v))} type="number" />
        <FieldRow label="Total"        value={numField('total')}           onChange={(v) => setField('total', v === '' ? null : Number(v))} type="number" />
      </div>
      <Button variant="ghost" size="sm" className={`-ml-3 self-start ${TOUCH}`} aria-expanded={showMore} onClick={() => setShowMore((v) => !v)}>
        {showMore ? 'Fewer fields' : 'More fields'}
      </Button>
      {showMore && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FieldRow label="Due date"     value={strField('due_date')}        onChange={(v) => setField('due_date', v)} placeholder="YYYY-MM-DD" />
          <FieldRow label="Currency"     value={strField('currency')}        onChange={(v) => setField('currency', v.toUpperCase())} />
          <FieldRow label="Supplier (label)" value={strField('supplier_name')}   onChange={(v) => setField('supplier_name', v)} />
          {/* INVOICES.3 — Claude-suggested category: a human-friendly hint
              that flows into the audit log. Xero coding is the account. */}
          <SelectRow
            label="Category (suggested)"
            value={strField('category')}
            onChange={(v) => setField('category', v || null)}
            options={INVOICE_CATEGORIES.map((k) => ({ value: k, label: CATEGORY_LABEL[k] || k }))}
          />
        </div>
      )}

      <div className="sticky top-0 z-10 order-first -mx-4 flex flex-wrap items-center gap-2 border-y border-un1t-border bg-un1t-bg px-4 py-2">
        <Button
          variant="secondary"
          // A 'data_approved' row whose Xero send FAILED (xero_error
          // set, never forwarded) is re-opened for correction, so the
          // operator can fix the field that broke the send and retry.
          // Successfully forwarded rows stay frozen (isApproved without
          // an error is the post-send state and never reaches here).
          disabled={!dirty || !!busy || (isApproved && !row.xero_error)}
          onClick={async () => { const saved = await onSaveFields(fields); if (saved) setFields(saved) }}
          className={TOUCH}
        >
          {busy === 'fields' ? 'Saving…' : 'Save edits'}
        </Button>
        {/* XERO-API.2 — both Xero refs must be picked before we
            can send. Surface why the button is disabled in the
            title so the bookkeeper isn't left guessing. */}
        {(() => {
          const hasAccount = !!fields.xero_account_id
          const hasContact = !!fields.xero_contact_ref
          const missing = []
          if (!hasAccount) missing.push('Xero account')
          if (!hasContact) missing.push('Xero supplier')
          const gate = missing.length > 0
          const title = gate
            ? `Pick a ${missing.join(' + ')} before sending`
            : (dirty ? 'Saves your edits, then sends to Xero' : '')
          // Auto-save any unsaved edits before sending. The data-approve
          // route reads extracted_fields from the DB, so we must persist
          // first — doing it here means the operator picks supplier +
          // account and clicks one button instead of Save-then-Approve.
          const approve = async () => {
            if (dirty) {
              const saved = await onSaveFields(fields)
              if (!saved) return   // save failed — error already surfaced
              setFields(saved)
            }
            onApprove()
          }
          return (
            <>
              <Button disabled={!!busy || gate} onClick={approve} className={`order-first ${TOUCH}`} title={title}>
                {busy === 'data-approve' ? (isApproved ? 'Retrying send…' : 'Sending…') : (isApproved ? 'Retry send to Xero' : 'Send to Xero and next')}
              </Button>
              {/* NEWSUPPLIER.1 — the reason the button is off used to be a
                  hover tooltip only, so a greyed button looked broken. */}
              {gate && (
                <span role="status" className="order-last basis-full text-sm text-tone-apricot-ink">
                  {title}.
                </span>
              )}
            </>
          )
        })()}
        <Button variant="secondary" className={TOUCH} disabled={!!busy} aria-expanded={showRejectForm} onClick={() => setShowRejectForm((v) => !v)}>
          Reject…
        </Button>
      </div>
      {showRejectForm && (
        <div className="order-first">
          <RejectForm
            id="data-reject-reason"
            placeholder="Such as: Duplicate, wrong amount, not a real invoice"
            reason={reason}
            onReason={setReason}
            disabled={!!busy}
            rejecting={busy === 'data-reject'}
            onReject={onReject}
          />
        </div>
      )}
    </div>
  )
}

function FieldRow({ label, value, onChange, type = 'text', placeholder }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-sm font-medium text-un1t-text">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={`${FIELD} ${type === 'number' ? 'tabular-nums' : ''}`}
        step={type === 'number' ? '0.01' : undefined}
      />
    </label>
  )
}

// INVOICES.3 — dropdown for the category field. Same outer shape
// as FieldRow so the grid lays out cleanly; the empty option is null
// in the data.
function SelectRow({ label, value, onChange, options }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-sm font-medium text-un1t-text">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={FIELD}>
        <option value="">None</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  )
}
