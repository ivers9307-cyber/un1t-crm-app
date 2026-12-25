'use client'

import { useState } from 'react'
import { tvRequest, tvAdminPaths, deletedOrGone } from '@/lib/tv-admin-client'
import { Trash2, LayoutTemplate } from 'lucide-react'
import { Button, EmptyState } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import TemplateEditor, { bucketPublicUrl } from './TemplateEditor'

// ── Templates section ───────────────────────────────────────────
//
// TV-TEMPLATE.1 — a template is a fixed branded base image plus
// fixed text zones. Built once here; staff fill the zone text and
// push it from the "Push image → Template" tab.

export default function TemplatesSection({ templates, unread, locationId, onError, onChange }) {
  const [editing, setEditing] = useState(null)   // template object | 'new' | null
  const [ask, askDialog] = useAsk()

  async function deleteTemplate(tpl) {
    if (!(await ask({
      title: `Delete template "${tpl.name}"?`,
      body: 'Any TV currently showing it will fall back to the idle screen.',
      confirmLabel: 'Delete it',
      danger: true,
    }))) return
    onError(null)
    const r = await tvRequest(tvAdminPaths.template(tpl.id), { method: 'DELETE' })
    if (!deletedOrGone(r)) { onError(r.error); return }
    await onChange()
  }

  return (
    <section className="mt-10">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-[1_1_260px]">
          <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Templates</h2>
          <p className="mt-1 text-sm text-un1t-subtle">
            A fixed branded image with text zones. Staff retype the text and push it to a TV, and the design stays on-brand.
          </p>
        </div>
        <Button variant="secondary" className="max-md:h-11" onClick={() => setEditing('new')}>New template</Button>
      </div>

      {unread ? (
        <NoteStrip>
          <p>We couldn&rsquo;t load the templates.</p>
          <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={() => { onError(null); onChange() }}>Try again</Button>
        </NoteStrip>
      ) : templates.length === 0 ? (
        <EmptyState
          icon={<LayoutTemplate className="h-6 w-6" />}
          title="No templates yet"
          description="Create one to let staff push branded messages without designing a fresh image each time."
        />
      ) : (
        <ul className="grid gap-x-8 border-y border-un1t-border sm:grid-cols-2 max-sm:divide-y max-sm:divide-un1t-border">
          {templates.map(t => (
            <li key={t.id} className="flex items-center gap-4 py-3">
              <img src={bucketPublicUrl(t.base_image_path)} alt="" className="aspect-video w-28 shrink-0 rounded-lg bg-un1t-control object-cover" />
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-semibold text-un1t-text green:text-[15px]">{t.name}</p>
                <p className="text-sm text-un1t-subtle">{(t.zones?.length || 0)} text {t.zones?.length === 1 ? 'zone' : 'zones'}</p>
              </div>
              <Button variant="secondary" size="sm" className="max-md:h-11" onClick={() => setEditing(t)}>Edit<span className="sr-only"> {t.name}</span></Button>
              <Button variant="ghost" size="icon" className="max-md:h-11 max-md:w-11" onClick={() => deleteTemplate(t)} title="Delete template" aria-label={`Delete template ${t.name}`}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <TemplateEditor
          template={editing === 'new' ? null : editing}
          locationId={locationId}
          onClose={() => setEditing(null)}
          onSaved={onChange}
        />
      )}
      {askDialog}
    </section>
  )
}
