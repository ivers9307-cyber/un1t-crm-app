import { Button, Tag } from '@/components/ui'
import FormSection from '../FormSection'
import { chipClasses } from '../field-classes'
import PermissionRows from './PermissionRows'
import { HINT, TOUCH, WARN_BOX } from './parts'
import { ROLE_LABELS } from './role-labels'

// What the person sees on the web, one studio at a time.
export default function PermissionsSection({
  approvalGrantItems, callerScope, form, locations, resetSelectedToRoleDefaults, selectedLocationName,
  selectedPermLocationId, selectedPerms, selectedRoleBase, setAllPermissions, setSelectedPermLocationId,
  togglePermission, webGrantItems,
}) {
  const rows = {
    values: selectedPerms, roleValues: selectedRoleBase, onToggle: togglePermission,
    studio: locations.find(l => l.id === selectedPermLocationId), disabled: !selectedPermLocationId,
  }
  return (
    <FormSection
      title="Permissions"
      hint="Set for each studio. Pick a studio to see and set what this person can use there. Anything you don't change follows the settings for their role at that studio."
    >
      <div role="group" aria-label="Studio" className="flex flex-wrap gap-2">
        {form.assignments.map(a => {
          const loc = locations.find(l => l.id === a.location_id)
          const isReadOnly = !callerScope.has(a.location_id)
          return (
            <button
              key={a.location_id}
              type="button"
              aria-pressed={a.location_id === selectedPermLocationId}
              onClick={() => setSelectedPermLocationId(a.location_id)}
              className={chipClasses(a.location_id === selectedPermLocationId)}
              title={isReadOnly ? "You don't manage this location. View only." : ''}
            >
              {loc?.name || 'Unknown'}
              <span className="font-normal">· {ROLE_LABELS[a.role] || a.role}</span>
            </button>
          )
        })}
      </div>
      {selectedPermLocationId && !callerScope.has(selectedPermLocationId) && (
        <p className={WARN_BOX}>You don&apos;t manage this studio, so changes to its permissions are not kept when you save.</p>
      )}

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-un1t-text green:text-[15px]">On the web at {selectedLocationName || '(pick a location)'}</h3>
          <div className="-mx-3 flex flex-wrap">
            <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setAllPermissions(true)}>All on</Button>
            <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setAllPermissions(false)}>All off</Button>
            <Button
              size="sm" variant="ghost" className={TOUCH} onClick={resetSelectedToRoleDefaults}
              title="Clear every setting made for this person at this location. They then follow their role's permissions, including future changes to them."
            >
              Reset to role defaults
            </Button>
          </div>
        </div>
        <p className={`mb-3 mt-1 ${HINT}`}>
          <Tag tone="plum">Set for this person</Tag> marks a switch that differs from their role. Everything else follows the role&apos;s permissions automatically.
        </p>
        <PermissionRows {...rows} items={webGrantItems} />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold text-un1t-text green:text-[15px]">Approvals</h3>
        <PermissionRows {...rows} items={approvalGrantItems} />
      </div>
    </FormSection>
  )
}
