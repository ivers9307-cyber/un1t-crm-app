import { z } from 'zod'

// The New staff form's choices and its check (app/(staff)/staff/new.jsx).
//
// Per-location roles the create route accepts (no 'master': that is the is_master platform flag,
// granted on web only). The server re-validates against the caller's allowed roles and studios.
export const NEW_STAFF_ROLES = [
  { key: 'staff', label: 'Staff' },
  { key: 'reception', label: 'Reception' },
  { key: 'head_coach', label: 'Head Coach' },
  { key: 'manager', label: 'Manager' },
  { key: 'owner', label: 'Owner' },
]

export const NewStaffSchema = z.object({
  full_name: z.string().min(1, 'Name is required').max(200),
  email: z.string().min(1, 'Email is required').email('Enter a valid email'),
  employment_type: z.enum(['fte', 'contractor']),
  // Built from the choices, so a role the form offers is never one it then refuses.
  role: z.enum(NEW_STAFF_ROLES.map((r) => r.key)),
})
