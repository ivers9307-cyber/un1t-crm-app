// UI-FOUND.3 — EmptyState primitive.
//
// Standard "nothing here yet" block: optional icon, a title, optional
// supporting description, and an optional action slot (e.g. a Button to
// create the first item). Replaces the bespoke centred-div empty states
// scattered across the modules. Presentational only — RSC-compatible,
// no directive (an interactive `action` child can still be a client
// component passed in).
import { emptyStateClasses, emptyStateIconClasses } from './styles.js'

/**
 * @param {object} props
 * @param {React.ReactNode} [props.icon]         glyph above the title (e.g. a lucide icon)
 * @param {React.ReactNode} [props.title]        primary line
 * @param {React.ReactNode} [props.description]  supporting line
 * @param {React.ReactNode} [props.action]       right-/centre-aligned control(s) below the copy
 * @param {'none'|'sm'|'md'|'lg'} [props.padding]
 * @param {'mint'|'rose'} [props.tone]  icon tile in the green look; rose is for "it didn't load"
 */
export default function EmptyState({ icon, title, description, action, padding = 'lg', tone = 'mint', className, ...rest }) {
  return (
    <div className={emptyStateClasses({ padding, className })} {...rest}>
      {icon != null && <div className={emptyStateIconClasses({ tone })}>{icon}</div>}
      {title != null && <p className="text-sm font-medium text-un1t-text green:text-xl green:font-bold green:leading-tight">{title}</p>}
      {description != null && <p className="text-xs text-un1t-muted max-w-sm green:max-w-[34ch] green:text-[15px] green:leading-snug">{description}</p>}
      {action != null && <div className="mt-3">{action}</div>}
    </div>
  )
}
