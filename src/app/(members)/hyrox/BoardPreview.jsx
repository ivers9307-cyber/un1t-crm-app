'use client'
// The TV board, drawn exactly as the gym's screen draws it.

import HyroxBoard from '@/components/HyroxBoard'

export default function BoardPreview({ board, onClose }) {
  return (
    <div
      role="dialog"
      aria-label="TV board preview"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(0,0,0,0.86)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '14px', padding: '24px' }}
    >
      {/* Portrait frame with container-type:size so the board's cqh/cqw units
          resolve exactly as they do on the TV stage. */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ position: 'relative', height: 'min(86vh, 880px)', aspectRatio: '9 / 16', containerType: 'size', background: '#0b0b0d', borderRadius: '14px', overflow: 'hidden', outline: '1px solid #232329', boxShadow: '0 30px 70px -30px rgba(0,0,0,0.9)' }}
      >
        <HyroxBoard board={board} />
      </div>
      <button type="button" onClick={onClose} className="min-h-[44px] px-3 text-sm text-white">
        Close preview (this is exactly what the TV shows)
      </button>
    </div>
  )
}
