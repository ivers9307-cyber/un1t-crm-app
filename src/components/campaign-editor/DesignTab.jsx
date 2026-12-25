// The email itself: the visual designer or its HTML. CampaignEditor owns the
// designer; this only draws its mount.
import { Code, Paintbrush } from 'lucide-react'
import { chipClasses } from '@/components/field-classes'

export default function DesignTab({
  editorMode, setEditorMode, exportFromUnlayer, setHtmlContent, setDesignJson, unlayerRef, canvasHeight, htmlContent,
}) {
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={editorMode === 'visual'} onClick={() => setEditorMode('visual')} className={chipClasses(editorMode === 'visual')}>
          <Paintbrush size={14} aria-hidden="true" /> Visual Editor
        </button>
        <button
          type="button"
          aria-pressed={editorMode === 'code'}
          onClick={async () => {
            // Export from Unlayer before switching to code
            if (editorMode === 'visual' && window.unlayer) {
              const exported = await exportFromUnlayer()
              setHtmlContent(exported.html)
              setDesignJson(exported.design)
            }
            setEditorMode('code')
          }}
          className={chipClasses(editorMode === 'code')}
        >
          <Code size={14} aria-hidden="true" /> HTML Code
        </button>
      </div>

      {editorMode === 'visual' ? (
        // UNLAYER-H.1/H.2 — the mount MUST have a DEFINITE height and MUST NOT
        // be a flex item: Unlayer sizes its iframe `height: 100%`, and
        // `flex-1` replaces the declared height, which leaves the iframe at
        // the 150px HTML default (a squashed panel over a dead block).
        <div id="unlayer-editor" ref={unlayerRef} style={{ height: canvasHeight ? `${canvasHeight}px` : '75vh', minHeight: '600px' }} />
      ) : (
        <textarea
          value={htmlContent}
          onChange={e => setHtmlContent(e.target.value)}
          aria-label="Email HTML"
          spellCheck={false}
          placeholder="Paste or write your HTML email here..."
          className="w-full resize-none rounded-lg border border-un1t-border bg-un1t-surface p-4 font-mono text-sm text-un1t-text placeholder:text-un1t-muted focus:outline-none focus-visible:border-un1t-accent focus-visible:ring-2 focus-visible:ring-un1t-accent/25"
          style={{ minHeight: '600px' }}
        />
      )}
    </div>
  )
}
