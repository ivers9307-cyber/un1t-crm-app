'use client'

import { useState, useRef } from 'react'
// `Image` is renamed to ImageIcon so eslint-plugin-jsx-a11y doesn't
// confuse it with an HTML <img> element and demand an alt prop.
import { Image as ImageIcon } from 'lucide-react'
import { Button } from '@/components/ui'
import NoteStrip from './NoteStrip'
import { HINT, ON_CARD, TextField } from './staff-form/parts'
import { SaveRow, SettingSection } from './location-settings/parts'
import { NO_ANSWER, sendSave, useSavedFlash, useStored } from './location-settings/save'

// `locationId` is optional and falls back to the user's active location,
// but the only mounter today is /settings/locations/[id], which passes the
// explicit id of the location being edited so a master can upload, e.g.
// CCF Autos branding while their active location is UN1T Stillorgan. The
// routes gate on master-or-owner AT THAT location; a refusal is said on
// the page rather than a button that quietly returns to "Save".
export default function BrandingSettings({ user, locationId: propLocationId }) {
  const [settings, setSettings] = useState(null)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(null) // 'logo' | 'favicon' | null
  const [companyName, setCompanyName] = useState('')
  const [saved, flashSaved] = useSavedFlash()
  const [nameError, setNameError] = useState(null)
  const [imageError, setImageError] = useState(null) // null, or { type, text }

  const locationId = propLocationId || user.activeLocation?.id

  // Every save here sends the name and both pictures, so nothing can be saved
  // until all three have been read.
  const [state, reload, reason] = useStored(`/api/settings/branding?location_id=${locationId}`, (data) => {
    if (!data) return
    setSettings(data)
    setCompanyName(data.company_name || '')
  })

  /** Saves the whole branding record with `changed` over what is stored. */
  async function saveBranding(changed, failed) {
    const { data, error } = await sendSave('/api/settings/branding', {
      location_id: locationId,
      company_name: companyName || null,
      logo_url: settings?.logo_url || null,
      favicon_url: settings?.favicon_url || null,
      ...changed,
    }, { failed })
    if (!error) setSettings(data)
    return error
  }

  async function handleUpload(file, type) {
    if (!file) return
    setUploading(type)
    setImageError(null)

    const formData = new FormData()
    formData.append('file', file)
    formData.append('type', type)
    formData.append('location_id', locationId)

    let data
    try {
      const res = await fetch('/api/settings/branding/upload', {
        method: 'POST',
        body: formData,
      })
      data = await res.json()
    } catch {
      data = { success: false, error: 'No answer came back, so the picture was not changed. Check your connection and upload it again.' }
    }

    if (data.success) {
      // Update the settings record with the new URL
      const error = await saveBranding({ [`${type}_url`]: data.url }, 'The picture was uploaded but could not be saved')
      if (error) {
        setImageError({ type, text: error === NO_ANSWER ? 'The picture was uploaded, but no answer came back when saving it. Reload the page to see whether it changed.' : error })
      } else if (type === 'favicon' && locationId === user.activeLocation?.id) {
        // Only update the live browser favicon when editing the
        // ACTIVE location — otherwise editing CCF Autos branding
        // from a UN1T-active session would clobber the UN1T tab
        // icon until reload.
        updateBrowserFavicon(data.url)
      }
    } else {
      setImageError({ type, text: data.error || 'Upload failed' })
    }
    setUploading(null)
  }

  async function handleRemove(type) {
    setSaving(true)
    setImageError(null)
    const error = await saveBranding({ [`${type}_url`]: null }, 'Remove failed')
    if (error) setImageError({ type, text: error === NO_ANSWER ? 'No answer came back, so the picture may or may not be removed. Reload the page to see.' : error })
    else if (type === 'favicon' && locationId === user.activeLocation?.id) updateBrowserFavicon(null)
    setSaving(false)
  }

  async function handleSaveName() {
    setSaving(true)
    setNameError(null)
    const error = await saveBranding({}, 'Save failed')
    if (error) setNameError(error)
    else flashSaved()
    setSaving(false)
  }

  function updateBrowserFavicon(url) {
    let link = document.querySelector("link[rel~='icon']")
    if (!link) {
      link = document.createElement('link')
      link.rel = 'icon'
      document.head.appendChild(link)
    }
    link.href = url || '/favicon.ico'
  }

  const picture = (type) => ({
    url: settings?.[`${type}_url`],
    uploading: uploading === type,
    busy: saving,
    error: imageError?.type === type ? imageError.text : null,
    onPick: (file) => handleUpload(file, type),
    onRemove: () => handleRemove(type),
  })

  return (
    <SettingSection
      title="Studio branding"
      hint="Shown in the sidebar, on the login page and on the pages customers of this studio see."
      state={state} what="this studio’s branding" onRetry={reload} reason={reason}
    >
      <TextField
        id="branding-name" label="Company name" value={companyName} placeholder="Your brand name"
        onChange={e => setCompanyName(e.target.value)}
      />
      <SaveRow label="Save name" error={nameError} saving={saving} saved={saved} onSave={handleSaveName} />

      <PictureRow
        label="Logo" hint="Transparent PNG or SVG recommended. Displayed in the sidebar and login page." {...picture('logo')}
        accept="image/png,image/svg+xml,image/webp" frame="w-32"
      />
      <PictureRow
        label="Favicon" hint="Small icon shown in browser tabs. PNG or ICO, ideally 32x32 or 64x64." {...picture('favicon')}
        accept="image/png,image/x-icon,image/vnd.microsoft.icon,image/webp" frame="w-16"
      />
      <p className={HINT}>A picture is changed as soon as you upload or remove it.</p>
    </SettingSection>
  )
}

// Squares behind the picture, so one with a clear background can be seen
// whether it is light or dark.
const SQUARES = {
  backgroundImage: 'repeating-conic-gradient(rgb(var(--un1t-muted)) 0 25%, rgb(var(--un1t-bg)) 0 50%)',
  backgroundSize: '16px 16px',
}

function PictureRow({ label, hint, url, accept, frame, uploading, busy, error, onPick, onRemove }) {
  const input = useRef(null)
  return (
    <div className="space-y-3 border-t border-un1t-border pt-4">
      <div>
        <h3 className="text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">{label}</h3>
        <p className={`mt-0.5 ${HINT}`}>{hint}</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <div
          className={`grid h-16 shrink-0 place-items-center overflow-hidden rounded-lg border border-un1t-border bg-un1t-bg p-1 ${frame}`}
          style={url ? SQUARES : undefined}
        >
          {url
            ? <img src={url} alt={label} className="max-h-full max-w-full object-contain" />
            : <ImageIcon size={20} className="text-un1t-muted" aria-hidden="true" />}
        </div>
        <input
          ref={input}
          type="file"
          accept={accept}
          aria-label={`Choose a ${label.toLowerCase()}`}
          className="hidden"
          onChange={e => onPick(e.target.files[0])}
        />
        <Button type="button" variant="secondary" size="sm" className={ON_CARD} loading={uploading} onClick={() => input.current?.click()}>
          Upload {label.toLowerCase()}
        </Button>
        {url && (
          <Button type="button" variant="secondary" size="sm" className={ON_CARD} disabled={busy} aria-label={`Remove ${label.toLowerCase()}`} onClick={onRemove}>
            Remove
          </Button>
        )}
      </div>
      {error && <NoteStrip>{error}</NoteStrip>}
    </div>
  )
}
