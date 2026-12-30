// ROLEDEFAULTS.1 — the role defaults as they stood before migration 944.
//
// The replays of migs 690, 691 and 699 compare that day's SQL with the real JS
// resolver, which reads the live default maps. Importing this file puts back,
// for the importing test file only (vitest isolates modules per file), the two
// defaults mig 944 changed in SQL. Today's pair is compared in
// tests/migration-944-role-defaults.test.js.
import { DEFAULT_WEB_PERMISSIONS_BY_ROLE as WEB, DEFAULT_MOBILE_PERMISSIONS_BY_ROLE as MOBILE } from '../../shared/permissions.js'

WEB.staff.contacts = true
MOBILE.staff.contacts = true
MOBILE.head_coach.whatsapp = true
