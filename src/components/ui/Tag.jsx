// LOOK.1: Tag, a small coloured label for a status or a type.
//
// Colour never carries the meaning alone, so a Tag without words renders
// nothing. Presentational only: RSC-compatible, no directive.
import { tagClasses } from './styles.js'

/**
 * @param {object} props
 * @param {'mint'|'apricot'|'plum'|'rose'|'neutral'} [props.tone]  mint: approved,
 *   paid. apricot: due soon. plum: waiting. rose: late, failed. neutral: draft.
 * @param {React.ComponentType} [props.icon]  lucide icon before the words
 * @param {React.ReactNode} props.children    the words
 */
export default function Tag({ tone = 'neutral', icon: Icon, className, children, ...rest }) {
  if (children == null || children === '' || typeof children === 'boolean') return null
  return (
    <span className={tagClasses({ tone, className })} {...rest}>
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      {children}
    </span>
  )
}
