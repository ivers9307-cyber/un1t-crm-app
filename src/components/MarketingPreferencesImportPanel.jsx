'use client'

// CONSENT.5 — operator UI for the bulk preferences import.
//
// Two-step flow:
//   1. Upload + Preview — POST CSV to /api/admin/marketing-preferences-import?preview=1.
//      Server parses, builds change plan, returns counts + samples
//      WITHOUT writing.
//   2. Commit — POST same CSV without preview flag. Applies via
//      applyMarketingPreferencesBulk per matched contact, writes
//      consent_log rows.
//
// The CSV file stays in the input between Preview and Commit so
// the operator only picks the file once.

import { useState } from 'react'
import { Eye, Play } from 'lucide-react'
import { Button, Field, Stat, Tag } from '@/components/ui'
import FormSection from './FormSection'
import NoteStrip from './NoteStrip'
import { useAsk } from './use-ask'
import { changeProblem, readProblem } from './money/answers'
import { LIST } from './requests/row-styles'
import { ACTIONS, CardButton, FILE_INPUT, HEADING, More, RawRows } from './glofox-import/parts'

const STAT_LABELS = {
  total_rows:        'CSV rows',
  matched_contacts:  'Matched contacts',
  matched_by_email:  'Matched by email',
  matched_by_phone:  'Matched by phone',
  unmatched:         'Unmatched',
  classpass_skipped: 'ClassPass skipped',
  no_columns:        'No data on row',
  no_identifier:     'No identifier on row',
}

const PREF_LABELS = {
  email_marketing:    'Email',
  sms_marketing:      'SMS',
  whatsapp_marketing: 'WhatsApp',
}

// A preference already as the file says is left alone, so a repeat changes nothing more.
const NOT_KNOWN = 'No answer came back, so it is not known which preferences were saved. Preview the same file again: anyone still listed as changing was not saved.'

export default function MarketingPreferencesImportPanel() {
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState(null)  // 'preview' | 'commit'
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  async function run({ preview }) {
    if (!file) {
      setError('Pick a CSV file first.')
      return
    }
    setBusy(true)
    setMode(preview ? 'preview' : 'commit')
    setError(null)
    setResult(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const url = `/api/admin/marketing-preferences-import${preview ? '?preview=1' : ''}`
      const r = await fetch(url, { method: 'POST', body: fd })

      // Defensive parse: a Vercel timeout / function crash returns
      // a plain-text error page (e.g. "An error occurred") rather
      // than JSON. Pre-CONSENT.5b that broke r.json() with
      // "Unexpected token 'A'…" giving the operator no useful
      // signal. Read as text first, parse JSON if it looks like it.
      const raw = await r.text()
      let j = null
      try { j = JSON.parse(raw) } catch { /* not JSON */ }

      if (!j) {
        if (r.status === 504 || /timeout/i.test(raw)) {
          setError(`Import timed out (HTTP ${r.status}). The CSV may be too large for a single request: try splitting it in half and uploading each piece, or share the file size with support so the server limit can be raised.`)
        } else {
          setError(`Server returned a non-JSON response (HTTP ${r.status}). First 200 chars: ${raw.slice(0, 200)}`)
        }
        return
      }
      if (!r.ok || !j.success) {
        setError(j.error || `HTTP ${r.status}`)
        if (j.headers) setResult({ headers: j.headers })
      } else {
        setResult(j)
      }
    } catch (e) {
      setError(preview ? readProblem(e, 'the preview') : changeProblem(e, NOT_KNOWN))
    } finally {
      setBusy(false)
    }
  }

  async function commit() {
    if (!(await ask({
      title: 'Commit this import?',
      body: 'Commit will write the imported preferences to every matched contact.',
      confirmLabel: 'Commit import',
    }))) return
    run({ preview: false })
  }

  return (
    <div className="space-y-6">
      <FormSection title="Upload preferences CSV">
        <div className="max-w-prose space-y-2 break-words text-sm text-un1t-subtle">
          <p>
            The file needs at least one identifier column:{' '}
            <code>email</code> (or <code>email_address</code>, <code>member_email</code>) and / or{' '}
            <code>phone</code> (or <code>mobile</code>, <code>sms_number</code>, <code>whatsapp_number</code>),
            plus one or more preference columns:{' '}
            <code>email_marketing</code>, <code>sms_marketing</code>,{' '}
            <code>whatsapp_marketing</code>, or a single <code>unsubscribed</code> column
            that means &ldquo;opt out of everything&rdquo;. Common header variants
            (<code>Subscribed</code>, <code>opted_out</code>, <code>marketing_consent_email</code>,
            Mailchimp&apos;s <code>Unsubscribed</code> timestamp) are auto-detected.
          </p>
          <p>
            Phones can be in any format:{' '}
            <code>+353 87 123 4567</code>, <code>0871234567</code>,{' '}
            <code>(087) 123-4567</code> all match the same contact (we strip non-digits
            and compare the last 9 digits). When both <code>email</code> and <code>phone</code>{' '}
            are present on a row, email match wins (more reliable). Boolean values can be{' '}
            <code>true/false</code>, <code>yes/no</code>, <code>1/0</code>, or a date
            (read as &ldquo;true, this happened&rdquo;).
          </p>
        </div>

        <Field id="marketing-prefs-csv" label="CSV file">
          {(p) => (
            <input
              {...p}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => { setFile(e.target.files?.[0] || null); setResult(null); setError(null) }}
              className={FILE_INPUT}
            />
          )}
        </Field>
        <div className={ACTIONS}>
          <CardButton type="button" icon={Eye} loading={busy && mode === 'preview'} disabled={busy || !file} onClick={() => run({ preview: true })}>
            Preview
          </CardButton>
          <Button type="button" icon={Play} loading={busy && mode === 'commit'} disabled={busy || !file} onClick={commit}>
            Commit import
          </Button>
        </div>

        <p className="max-w-prose break-words border-t border-un1t-border pt-4 text-sm text-un1t-subtle">
          <strong className="text-un1t-text">ClassPass safety:</strong> contacts with{' '}
          <code className="break-all">glofox_membership_status=&apos;classpass_payg&apos;</code> are excluded from
          the import: the CONSENT.2 blanket rule wins. They&apos;re reported under
          &ldquo;ClassPass skipped&rdquo; below if any are in your CSV.
        </p>
      </FormSection>

      {error && (
        <NoteStrip>
          <p className="font-medium">{mode === 'commit' ? 'The import did not finish' : 'The preview did not finish'}</p>
          <p>{error}</p>
          {result?.headers && (
            <details className="mt-2">
              <summary className="cursor-pointer">Headers we found</summary>
              <p className="mt-1">{result.headers.join(' · ')}</p>
            </details>
          )}
        </NoteStrip>
      )}

      {result && result.success && <ResultPanel result={result} />}
      {askDialog}
    </div>
  )
}

const SUBHEAD = 'text-sm font-medium text-un1t-text green:text-[15px]'

function ResultPanel({ result }) {
  const isCommit = result.mode === 'commit'
  const changing = result.contacts_to_change ?? result.contacts_changed ?? 0
  return (
    <section className="space-y-5">
      <h2 role="status" className={HEADING}>
        {isCommit ? 'Import committed' : 'Preview'}: {changing} contact{changing === 1 ? '' : 's'}{isCommit ? ' updated' : ' will change'}
      </h2>

      {/* Column mapping the server detected. Operator should sanity-check
          this — if 'subscribed' got mapped to email_marketing but the
          export's semantics were inverse, this is where they'd notice. */}
      <div className="space-y-2">
        <h3 className={SUBHEAD}>Column mapping</h3>
        {Object.keys(result.mapping || {}).length === 0
          ? <p className="text-sm text-un1t-subtle">No columns matched.</p>
          : (
            <ul className="space-y-1 break-words text-sm text-un1t-subtle">
              {Object.entries(result.mapping).map(([canonical, sourceCol]) => (
                <li key={canonical}>{sourceCol} → <span className="font-medium text-un1t-text">{canonical}</span></li>
              ))}
            </ul>
          )}
      </div>

      <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
        {Object.entries(STAT_LABELS).map(([key, label]) => (
          <Stat key={key} label={label} value={result.stats?.[key] ?? 0} />
        ))}
        {isCommit && (
          <>
            <Stat label="Contacts changed" value={result.contacts_changed ?? 0} />
            <Stat label="Already aligned" value={result.contacts_unchanged ?? 0} />
            <Stat label="Errors" value={result.errors ?? 0} danger={result.errors > 0} />
          </>
        )}
      </div>

      {Array.isArray(result.samples?.matched) && result.samples.matched.length > 0 && (
        <div className="space-y-2">
          <h3 className={SUBHEAD}>Sample {isCommit ? 'changes' : 'planned moves'} ({result.samples.matched.length})</h3>
          <ul className={`${LIST} max-h-80 overflow-y-auto text-sm`}>
            {result.samples.matched.map((s, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <span className="min-w-0 break-words text-un1t-text">{s.email || s.phone || '(unknown)'}</span>
                {s.matched_by === 'phone' && <Tag tone="plum">Matched by phone</Tag>}
                <span className="flex flex-wrap gap-x-3 text-un1t-subtle">
                  {Object.entries(s.prefs).map(([k, v]) => (
                    <span key={k}>{PREF_LABELS[k]}: <span className="font-medium text-un1t-text">{v ? 'on' : 'off'}</span></span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Unmatched + ClassPass + errors — collapsed by default */}
      {Array.isArray(result.samples?.unmatched) && result.samples.unmatched.length > 0 && (
        <More title={`Unmatched emails (${result.stats?.unmatched_email ?? 0} total: these emails aren't in your contacts)`}>
          <Lines rows={result.samples.unmatched} />
        </More>
      )}
      {Array.isArray(result.samples?.classpass) && result.samples.classpass.length > 0 && (
        <More title={`ClassPass skipped (${result.stats?.classpass_skipped ?? 0} total: protected by the deliverability rule)`}>
          <Lines rows={result.samples.classpass} />
        </More>
      )}
      {isCommit && Array.isArray(result.error_sample) && result.error_sample.length > 0 && (
        <More title={`Errors (${result.errors})`} open><RawRows rows={result.error_sample} /></More>
      )}
    </section>
  )
}

const Lines = ({ rows }) => <ul className="space-y-1">{rows.map((e, i) => <li key={i} className="break-words">{e}</li>)}</ul>
