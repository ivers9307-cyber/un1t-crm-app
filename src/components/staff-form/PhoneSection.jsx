import { MOBILE_PERMISSIONS as allMobilePermissions, permissionOfferedToRole } from '@shared/permissions'
import { Button } from '@/components/ui'
import FormSection from '../FormSection'
import MobileBarPlanner from '../MobileBarPlanner'
import LeadTimeOverrideRow from '../settings/LeadTimeOverrideRow'
import TestPushButton from '../settings/TestPushButton'
import PermissionRows from './PermissionRows'
import { HINT, TOUCH } from './parts'

// What the person sees in the phone app at the studio picked in Permissions.
export default function PhoneSection({
  form, isEdit, locations, patchSelectedMobilePerms, selectedAssignment, selectedLocationName,
  selectedMobilePerms, selectedPermLocationId, selectedRoleBaseMobile, setAllMobilePermissions,
  staffEmail, staffId, toggleMobilePermission,
}) {
  return (
    <FormSection
      title="Phone app"
      hint="What this person sees in the phone app at the studio picked under Permissions. Alerts are silent while Push Notifications is off."
    >
      {/* NOTIF.6 — a test push confirms their phone is reachable. Only for
          someone who exists: a new person has no phone on record yet. */}
      {isEdit && staffId && (
        <div className="flex flex-wrap items-center gap-3 green:[&_button]:!bg-un1t-bg">
          <span className={HINT}>Check that alerts reach their phone:</span>
          <TestPushButton recipientId={staffId} recipientName={form.full_name || staffEmail} />
        </div>
      )}

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-un1t-text green:text-[15px]">In the app at {selectedLocationName || '(pick a location)'}</h3>
          <div className="-mx-3 flex flex-wrap">
            <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setAllMobilePermissions(true)}>All on</Button>
            <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setAllMobilePermissions(false)}>All off</Button>
          </div>
        </div>
        <PermissionRows
          items={allMobilePermissions.filter(perm => permissionOfferedToRole(perm, selectedAssignment?.role))}
          values={selectedMobilePerms}
          roleValues={selectedRoleBaseMobile}
          studio={locations.find(l => l.id === selectedPermLocationId)}
          disabled={!selectedPermLocationId}
          onToggle={toggleMobilePermission}
          where=", phone app"
          noteFor={(perm) => [
            perm.hint,
            perm.key.startsWith('notify_') && !selectedMobilePerms.push_notifications && 'Silent: Push Notifications is off.',
          ].filter(Boolean).join(' ')}
        />
      </div>

      {/* NOTIF.7 + NOTIF.10 — reminder times for this person, stored under
          permissions.mobile.lead_time_overrides. Empty = the location's. */}
      {selectedPermLocationId && (
        <div className="divide-y divide-un1t-border border-y border-un1t-border">
          {['tasks', 'bookings'].map((category) => (
            <LeadTimeOverrideRow
              key={category}
              category={category}
              overrides={selectedMobilePerms.lead_time_overrides || {}}
              onChange={(next) => patchSelectedMobilePerms({ lead_time_overrides: next })}
            />
          ))}
        </div>
      )}

      {selectedPermLocationId && (
        <MobileBarPlanner
          role={selectedAssignment?.role || 'staff'}
          employmentType={form.employment_type}
          value={selectedMobilePerms.layout || null}
          onChange={(layout) => patchSelectedMobilePerms({ layout })}
        />
      )}
    </FormSection>
  )
}
