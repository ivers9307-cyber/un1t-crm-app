// C118 TVTEMPLATESTUDIO.1 — which studio the phone's template editor works at.
//
// The editor used to upload a new base image at the ACTIVE studio even while
// editing another studio's template (an owner at two studios, or a studio
// switch with the editor open), so the image landed in the wrong studio's
// tv-content folder. Since MEMBERWRITESWEEP.1f the save route refuses a new
// base image outside the template's own studio folder, so the editor must
// upload where the template lives.
//
// Pure: no React Native import, so it runs under vitest.

/**
 * @param {object} p
 * @param {boolean} p.isNew                 creating (no template id yet)
 * @param {string|null} [p.templateLocationId]  an existing template's own studio, once loaded
 * @param {string|null} [p.openedAtLocationId]  the active studio when the editor opened
 * @param {string|null} [p.activeLocationId]    the active studio now
 * @returns {string|null} the studio to upload and create at; null = not known
 *   yet (an existing template still loading), so do not upload.
 */
export function templateStudioId({ isNew, templateLocationId = null, openedAtLocationId = null, activeLocationId = null } = {}) {
  // An existing template lives where it lives; never guess the active studio.
  if (!isNew) return templateLocationId || null
  // A new template stays at the studio it was started at, so a studio switch
  // mid-edit cannot split its image from its row.
  return openedAtLocationId || activeLocationId || null
}

// ── what a template is made of ───────────────────────────────────────────
// Template CONTENT, drawn on the TV: not the phone app's own colours.

/** The colours a text zone can be drawn in on the TV. */
export const ZONE_COLORS = [
  { value: '#FFFFFF', label: 'White' }, { value: '#000000', label: 'Black' },
  { value: '#0EA5E9', label: 'Blue' }, { value: '#EF4444', label: 'Red' },
  { value: '#F59E0B', label: 'Orange' }, { value: '#10B981', label: 'Green' },
  { value: '#A855F7', label: 'Purple' }, { value: '#FACC15', label: 'Yellow' },
]

/** The colour a zone with none saved is drawn in. */
export const DEFAULT_ZONE_COLOR = '#FFFFFF'

/** A text zone as the editor adds it. */
export function newZone() {
  return {
    id: 'z' + Math.random().toString(36).slice(2, 10),
    label: 'Text', x: 12, y: 40, width: 76, height: 18,
    fontSize: 8, fontWeight: 700, color: DEFAULT_ZONE_COLOR,
    align: 'center', vAlign: 'middle', uppercase: false, lineHeight: 1.15, defaultText: '',
  }
}
