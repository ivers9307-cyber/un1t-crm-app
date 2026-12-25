import { Trash2 } from 'lucide-react'
import { Button, Field, Tag } from '@/components/ui'
import AcDeviceAllowlistPicker from '../AcDeviceAllowlistPicker'
import FormSection from '../FormSection'
import DoorAllowlistPicker from './DoorAllowlistPicker'
import UnifiUserPicker from './UnifiUserPicker'
import { FULL, HINT, SwitchRow, TOUCH, WARN_BOX } from './parts'
import { ROLE_LABELS } from './role-labels'

// One block per studio: the role there, the default, doors, attendance and AC.
export default function StudiosSection({
  addAssignment, addableLocations, allowedRoles, editableAssignments, form, isEdit,
  locations, readOnlyAssignments, removeAssignment, updateAssignment,
}) {
  return (
    <FormSection
      title="Studios"
      hint="Each studio has its own role and door access: owner at one studio and head coach at another is fine. The default studio is where they land when they sign in."
    >
      {editableAssignments.length > 0 && (
        <div className="divide-y divide-un1t-border border-y border-un1t-border">
          {editableAssignments.map(a => {
            const loc = locations.find(l => l.id === a.location_id)
            if (!loc) return null
            return (
              <StudioBlock
                key={a.location_id} a={a} loc={loc} allowedRoles={allowedRoles} isEdit={isEdit}
                onRemove={() => removeAssignment(a.location_id)}
                update={(patch) => updateAssignment(a.location_id, patch)}
              />
            )
          })}
        </div>
      )}

      {/* Studios an owner does not run: shown, never changed. */}
      {readOnlyAssignments.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-un1t-text green:text-[15px]">Other studios (read-only)</h3>
          <ul className="mt-1 divide-y divide-un1t-border">
            {readOnlyAssignments.map(a => (
              <li key={a.location_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
                <span className="text-un1t-text">
                  {locations.find(l => l.id === a.location_id)?.name || 'A studio that is not on this page'}
                  <span className="text-un1t-subtle"> · {ROLE_LABELS[a.role] || a.role}</span>
                </span>
                <span className="text-un1t-subtle">Owner of that studio can edit</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {addableLocations.length > 0 && (
        <Field id="add-studio" label="Add a studio">
          {(p) => (
            <select {...p} value="" onChange={e => { if (e.target.value) addAssignment(e.target.value) }} className={FULL}>
              <option value="">— Pick a studio —</option>
              {addableLocations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          )}
        </Field>
      )}

      {form.assignments.length === 0 && (
        <p className={form.is_master ? HINT : WARN_BOX}>
          {form.is_master
            ? 'Master account: can see every studio even with none added here.'
            : 'No studios yet. Pick at least one above.'}
        </p>
      )}
    </FormSection>
  )
}

function StudioBlock({ a, loc, allowedRoles, isEdit, onRemove, update }) {
  // Both flags come from the server (loadStaffFormLocations). AC units have
  // nothing to do with the UniFi doors, so each picker has its own gate.
  const doors = loc.unifi_configured === true
  const isManagerRole = a.role === 'owner' || a.role === 'manager'
  return (
    <div className="space-y-3 pb-3 pt-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="min-w-0 break-words text-base font-semibold text-un1t-text">
          {loc.name}
          {a.is_default && <Tag tone="mint" className="ml-2 align-middle">Default</Tag>}
        </h3>
        <Button
          size="sm" variant="ghost" icon={Trash2} className={`-mr-3 shrink-0 ${TOUCH}`} onClick={onRemove}
          title="Remove this assignment" aria-label={`Remove ${loc.name}`}
        >
          Remove
        </Button>
      </div>

      <Field id={`role-${a.location_id}`} label="Role at this studio">
        {(p) => (
          <select {...p} value={a.role} onChange={e => update({ role: e.target.value })} className={FULL}>
            {allowedRoles.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
        )}
      </Field>

      <div className="divide-y divide-un1t-border border-t border-un1t-border">
        <SwitchRow
          label="Default studio" name={`Default studio: ${loc.name}`}
          hint={a.is_default ? 'Lands here on login. To change it, turn this on at another studio.' : 'Lands here on login'}
          checked={!!a.is_default} disabled={!!a.is_default}
          onChange={() => update({ is_default: true })}
        />
        {isEdit && (
          <SwitchRow
            label="Door access" name={`Door access at ${loc.name}`}
            hint={doors
              ? (isManagerRole ? 'Manager access (main + physio + office)' : 'Staff access (main + physio)')
              : 'UniFi not configured for this location'}
            warning={!doors && a.unifi_door_access
              ? `UniFi not configured for ${loc.name}. Set it up in Location settings before enabling door access.` : null}
            checked={!!a.unifi_door_access} disabled={!doors}
            title={!doors ? `Configure UniFi for ${loc.name} first` : undefined}
            onChange={() => update({ unifi_door_access: !a.unifi_door_access })}
          />
        )}
        {/* GEO-ATT (mig 463) — never asked for location on the phone, never
            stamped in automatically. Keep it on for the Apple review account. */}
        {isEdit && (
          <SwitchRow
            label="Geofence exempt" name={`Geofence exempt at ${loc.name}`}
            hint="Skip auto attendance and the location permission requirement on mobile"
            checked={!!a.geofence_exempt}
            onChange={() => update({ geofence_exempt: !a.geofence_exempt })}
          />
        )}
      </div>

      {/* Which UniFi Access user this person is at this studio (mig 120): door
          access is given to, and taken from, that user. */}
      {isEdit && doors && (
        <UnifiUserPicker
          locationId={a.location_id}
          locationName={loc.name}
          value={a.unifi_user_id || null}
          onChange={(unifi_user_id) => update({ unifi_user_id })}
        />
      )}
      {/* UNIFI-DOORS-SCOPE (mig 182) — doors they can unlock from the app. Not
          the card taps above, so it shows whatever the Door access switch says. */}
      {isEdit && doors && (
        <DoorAllowlistPicker
          locationId={a.location_id}
          locationName={loc.name}
          value={a.unifi_door_ids}
          onChange={(unifi_door_ids) => update({ unifi_door_ids })}
        />
      )}
      {/* AC-ROLE.1 — null = inherit the role's default, [] = none, [ids] = those. */}
      {isEdit && loc.ac_configured === true && (
        <AcDeviceAllowlistPicker
          locationId={a.location_id}
          locationName={loc.name}
          value={a.ac_device_ids === undefined ? null : a.ac_device_ids}
          inheritLabel="Inherit from role default"
          onChange={(ac_device_ids) => update({ ac_device_ids })}
        />
      )}
    </div>
  )
}
