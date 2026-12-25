'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { Save, Code, Paintbrush } from 'lucide-react'
import { Button, Field, Loading } from '@/components/ui'
import { INPUT, chipClasses } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import TemplateEditorFrame from '@/components/template-editor/TemplateEditorFrame'
import { UNLAYER_MERGE_TAGS } from '@/lib/merge-tags'

export default function TemplateEditor({ template, locationId, userId }) {
  const editorRef = useRef(null)

  const [name, setName] = useState(template?.name || '')
  const [description, setDescription] = useState(template?.description || '')
  const [category, setCategory] = useState(template?.category || 'general')
  const [htmlContent, setHtmlContent] = useState(template?.html_content || '')
  const [designJson, setDesignJson] = useState(template?.design_json || null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [templateId, setTemplateId] = useState(template?.id || null)
  // MCPWRITES.2 — initialise the mode FROM THE CONTENT, the campaign editor's
  // rule (COMMSFIX.D.3a). This was always 'visual', so a template with HTML
  // and no saved design (one written by an agent, or in the Code tab) opened
  // into a blank canvas, and Save exported that blank scaffold over the stored
  // html_content: renaming such a template wiped its body.
  const [editorMode, setEditorMode] = useState(
    template?.html_content && !template?.design_json ? 'code' : 'visual'
  )
  const [unlayerLoaded, setUnlayerLoaded] = useState(false)
  const [designerFailed, setDesignerFailed] = useState(false)

  // Load Unlayer
  useEffect(() => {
    if (typeof window !== 'undefined' && !window.unlayer) {
      const script = document.createElement('script')
      script.src = 'https://editor.unlayer.com/embed.js'
      script.async = true
      script.onload = () => setUnlayerLoaded(true)
      script.onerror = () => setDesignerFailed(true)
      document.body.appendChild(script)
    } else if (window.unlayer) {
      setUnlayerLoaded(true)
    }
  }, [])

  // Init Unlayer
  useEffect(() => {
    if (unlayerLoaded && editorMode === 'visual' && editorRef.current) {
      editorRef.current.innerHTML = ''
      window.unlayer.init({
        id: 'unlayer-template-editor',
        displayMode: 'email',
        appearance: {
          theme: 'dark',
          panels: { tools: { dock: 'left' } },
        },
        tools: {
          image: { enabled: true },
          button: { enabled: true },
          divider: { enabled: true },
          heading: { enabled: true },
          html: { enabled: true },
          menu: { enabled: true },
          social: { enabled: true },
          text: { enabled: true },
          timer: { enabled: true },
          video: { enabled: true },
        },
        // K3 — from @/lib/merge-tags, which is checked against what
        // applyMergeTags() actually substitutes. Do not re-inline this list:
        // this copy had drifted five tags behind the substitution table.
        mergeTags: [...UNLAYER_MERGE_TAGS],
      })

      if (designJson) {
        window.unlayer.loadDesign(designJson)
      }
    }
    // designJson is intentionally NOT a dep — re-loading it after the
    // user starts editing would clobber their in-progress changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlayerLoaded, editorMode])

  const exportFromUnlayer = useCallback(() => {
    return new Promise((resolve) => {
      if (!window.unlayer) {
        resolve({ html: htmlContent, design: designJson })
        return
      }
      window.unlayer.exportHtml((data) => {
        resolve({ html: data.html, design: data.design })
      })
    })
  }, [htmlContent, designJson])

  async function handleSave() {
    setSaving(true)
    setError(null)

    try {
      let html = htmlContent
      let design = designJson

      if (editorMode === 'visual' && window.unlayer) {
        const exported = await exportFromUnlayer()
        html = exported.html
        design = exported.design
      }

      const payload = {
        name: name || 'Untitled Template',
        description,
        category,
        design_json: design,
        html_content: html,
        location_id: locationId,
        created_by: userId,
      }

      let result
      if (templateId) {
        result = await fetch(`/api/templates/${templateId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(r => r.json())
      } else {
        result = await fetch('/api/templates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(r => r.json())
      }

      if (!result.success) throw new Error(result.error)

      if (!templateId && result.template?.id) {
        setTemplateId(result.template.id)
        window.history.replaceState(null, '', `/communications/templates/email/${result.template.id}`)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const categories = ['general', 'promotion', 'newsletter', 'event', 'transactional', 'welcome', 'sequence']

  return (
    <TemplateEditorFrame
      // COMMSLAYOUT.4 — the list this editor is opened from, on its email filter.
      backHref="/communications/templates?channel=email"
      title={templateId ? 'Edit email template' : 'New email template'}
      actions={(
        <Button icon={Save} loading={saving} onClick={handleSave}>
          {saving ? 'Saving…' : 'Save template'}
        </Button>
      )}
      problem={error && <NoteStrip>Not saved. {error}</NoteStrip>}
    >
      <div className="space-y-4 px-4 py-5 md:px-8">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_200px]">
          <Field id="email-template-name" label="Name">
            {(p) => <input {...p} type="text" value={name} onChange={e => setName(e.target.value)} placeholder="Template name" className={`${INPUT} w-full`} />}
          </Field>
          <Field id="email-template-category" label="Category">
            {(p) => (
              <select {...p} value={category} onChange={e => setCategory(e.target.value)} className={`${INPUT} w-full capitalize`}>
                {categories.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field id="email-template-description" label="Description (optional)">
          {(p) => <input {...p} type="text" value={description} onChange={e => setDescription(e.target.value)} placeholder="What this template is for" className={`${INPUT} w-full`} />}
        </Field>
        <div role="group" aria-label="How to edit it" className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setEditorMode('visual')} aria-pressed={editorMode === 'visual'} className={chipClasses(editorMode === 'visual')}>
            <Paintbrush size={14} aria-hidden="true" /> Visual editor
          </button>
          <button
            type="button"
            onClick={async () => {
              if (editorMode === 'visual' && window.unlayer) {
                const exported = await exportFromUnlayer()
                setHtmlContent(exported.html)
                setDesignJson(exported.design)
              }
              setEditorMode('code')
            }}
            aria-pressed={editorMode === 'code'}
            className={chipClasses(editorMode === 'code')}
          >
            <Code size={14} aria-hidden="true" /> HTML code
          </button>
        </div>
        {editorMode === 'visual' && !unlayerLoaded && (designerFailed
          ? <NoteStrip>The visual editor could not be loaded. Nothing has been changed. Reload the page to try again.</NoteStrip>
          : <Loading inline label="Loading the visual editor…" />)}
      </div>

      {editorMode === 'visual' ? (
        // UNLAYER-H.1 — definite height required (see CampaignEditor): the
        // embed's iframe is `height: 100%`, and h-full resolves through an
        // indefinite ancestor chain, so the iframe collapsed to 150px.
        <div id="unlayer-template-editor" ref={editorRef} style={{ height: 'calc(100vh - 144px)', minHeight: '600px' }} />
      ) : (
        <div className="px-4 pb-6 md:px-8">
          <textarea
            value={htmlContent}
            onChange={e => setHtmlContent(e.target.value)}
            aria-label="HTML code"
            placeholder="Paste or write your HTML email here..."
            spellCheck={false}
            className={`${INPUT} block w-full resize-y !font-mono leading-relaxed`}
            style={{ minHeight: '600px' }}
          />
        </div>
      )}
    </TemplateEditorFrame>
  )
}
