import { isFeatureGatedByLocation } from '@shared/permissions'
import { Tag } from '@/components/ui'
import { SwitchRow } from './parts'

const OFF_HERE = 'Off at this location, so this has no effect until it is switched on in Location Features.'

/**
 * One switch per permission, each on its own: never two in one. A switch that
 * differs from the role's own setting is marked, because only those are stored
 * for the person.
 */
export default function PermissionRows({ items, values, roleValues, studio, onToggle, disabled, where = '', noteFor }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))] gap-x-8 [&>*]:border-t [&>*]:border-un1t-border">
      {items.map(perm => {
        // The studio's own feature switch: a person's setting has no effect
        // while the studio itself has the feature off.
        const offHere = isFeatureGatedByLocation(perm.key) && studio?.features?.[perm.key] === false
        const overridden = (values[perm.key] === true) !== (roleValues[perm.key] === true)
        return (
          <div key={perm.key}>
            <SwitchRow
              label={perm.label}
              name={`${perm.label.replace(/^… /, '')}${where}`}
              checked={!!values[perm.key]}
              onChange={() => onToggle(perm.key)}
              disabled={disabled}
              title={offHere ? 'Disabled at this location. Edit Location Features to enable.' : undefined}
              tag={overridden && <Tag tone="plum" title="Differs from this person's role permissions at this location">Set for this person</Tag>}
              hint={noteFor?.(perm)}
              warning={offHere ? OFF_HERE : null}
            />
          </div>
        )
      })}
    </div>
  )
}
