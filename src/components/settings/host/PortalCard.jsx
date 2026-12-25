'use client'

// The host's own portal (HOST-PORTAL.1): open it, invite the host, and who can
// sign in to it. A list that could not be read says so: it is never drawn as
// "no members".
import { useState, useEffect, useCallback } from 'react'
import { ExternalLink, Link2, Mail } from 'lucide-react'
import { Button, Loading } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { LIST } from '@/components/requests/row-styles'
import { read, send, problem } from './requests'
import { ACTIONS, CardButton, Done, FULL, Note } from './parts'

// Everyone linked to this host: invited member logins (HOST-PORTAL.14) and
// linked staff logins of the org (HOST-PORTAL.5). GET /link-staff lists ALL
// host_users rows, so both kinds land in the same list. null until read.
export function useHostMembers(hostId) {
  const [members, setMembers] = useState(null)
  const [membersUnread, setMembersUnread] = useState(false)

  const loadMembers = useCallback(async () => {
    try {
      const data = await read(`/api/hosts/${hostId}/link-staff`)
      setMembers(Array.isArray(data) ? data : [])
      setMembersUnread(false)
    } catch {
      setMembersUnread(true) // stops nothing else; the last list read stays
    }
  }, [hostId])

  useEffect(() => { loadMembers() }, [loadMembers])
  return { members, membersUnread, loadMembers }
}

/** One email box and its button, for the two ways to let someone in. */
function EmailRow({ label, placeholder, value, onChange, icon, busy, onPress, children }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <input type="email" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label} className={FULL} />
      <CardButton type="button" icon={icon} loading={busy} onClick={onPress} className="shrink-0">{children}</CardButton>
    </div>
  )
}

export default function PortalCard({ hostId, host, brand, members, membersUnread, loadMembers }) {
  const [invitingPortal, setInvitingPortal] = useState(false)
  const [portalInvitedTo, setPortalInvitedTo] = useState(null)
  const [portalError, setPortalError] = useState(null)
  const [openingPortal, setOpeningPortal] = useState(false)
  const [openPortalError, setOpenPortalError] = useState(null)

  const [staffLinkEmail, setStaffLinkEmail] = useState('')
  const [staffLinkError, setStaffLinkError] = useState(null)
  const [staffLinkBusy, setStaffLinkBusy] = useState(false)
  const [unlinking, setUnlinking] = useState(null)

  // Invite another member (HOST-PORTAL.14) — a second (or third…) portal login
  // for this host on a different email. Same invite route, explicit { email }.
  const [memberEmail, setMemberEmail] = useState('')
  const [invitingMember, setInvitingMember] = useState(false)
  const [memberInvitedTo, setMemberInvitedTo] = useState(null)
  const [memberError, setMemberError] = useState(null)

  const ASK_THEM = 'Ask them whether the email came before inviting them again.'

  // Creates/links a login and emails a set-password link. (HOST-PORTAL.1)
  async function inviteToPortal() {
    if (invitingPortal) return
    setInvitingPortal(true)
    setPortalError(null)
    setPortalInvitedTo(null)
    try {
      const data = await send(`/api/hosts/${hostId}/invite`)
      setPortalInvitedTo(data?.sentTo || host?.email || 'the host')
      setTimeout(() => setPortalInvitedTo(null), 5000)
      // A fresh invite creates a host_users row — reflect it in Portal members.
      loadMembers()
    } catch (err) {
      setPortalError(problem(err, ASK_THEM))
    } finally {
      setInvitingPortal(false)
    }
  }

  async function inviteMember() {
    const email = memberEmail.trim()
    if (!email || invitingMember) return
    setInvitingMember(true)
    setMemberError(null)
    setMemberInvitedTo(null)
    try {
      const data = await send(`/api/hosts/${hostId}/invite`, { body: { email } })
      setMemberInvitedTo(data?.sentTo || email)
      setTimeout(() => setMemberInvitedTo(null), 5000)
      setMemberEmail('')
      await loadMembers()
    } catch (err) {
      setMemberError(problem(err, ASK_THEM))
    } finally {
      setInvitingMember(false)
    }
  }

  // Open this host's portal as the admin ("view-as", HOST-PORTAL.4). Starts a
  // server-side impersonation session (sets a cookie), then does a FULL
  // navigation so the new cookie rides along on the /host request. The admin
  // exits back to the CRM via the banner inside the portal — not sign-out.
  async function openPortal() {
    if (openingPortal) return
    setOpeningPortal(true)
    setOpenPortalError(null)
    try {
      await send(`/api/hosts/${hostId}/impersonate`)
      // Full navigation (not router.push) so the freshly-set cookie is sent.
      window.location.href = '/host'
    } catch (err) {
      setOpenPortalError(problem(err, 'Press Open host portal again.'))
      setOpeningPortal(false)
    }
  }

  // Link an existing staff login to this host (HOST-PORTAL.5). The API returns
  // a friendly { error } for not-staff / cross-org / already-linked-elsewhere.
  async function linkStaff() {
    const email = staffLinkEmail.trim()
    if (!email || staffLinkBusy) return
    setStaffLinkBusy(true)
    setStaffLinkError(null)
    try {
      await send(`/api/hosts/${hostId}/link-staff`, { body: { email } })
      setStaffLinkEmail('')
      await loadMembers()
    } catch (err) {
      setStaffLinkError(problem(err, 'Reload the page to see whether they are on the list.'))
    } finally {
      setStaffLinkBusy(false)
    }
  }

  async function unlinkStaff(authUserId) {
    if (unlinking) return
    setUnlinking(authUserId)
    setStaffLinkError(null)
    try {
      await send(`/api/hosts/${hostId}/link-staff`, { method: 'DELETE', body: { auth_user_id: authUserId } })
      await loadMembers()
    } catch (err) {
      setStaffLinkError(problem(err, 'Reload the page to see whether they are still on the list.'))
    } finally {
      setUnlinking(null)
    }
  }

  return (
    <FormSection
      title="Host portal"
      hint="Give this host a login to their own portal: their events, revenue, and attendees. We email them a link to set a password."
    >
      <div className={ACTIONS}>
        <Button type="button" icon={ExternalLink} loading={openingPortal} onClick={openPortal}>Open host portal</Button>
        <CardButton type="button" icon={Mail} loading={invitingPortal} onClick={inviteToPortal} disabled={!host?.email}>Invite to portal</CardButton>
        {!host?.email && <span className="text-sm text-un1t-subtle">Add an email above first.</span>}
      </div>
      {portalInvitedTo && <Done>Invite sent to {portalInvitedTo}.</Done>}
      <Note>Open host portal shows it as you (admin). You can exit back to the CRM anytime.</Note>
      {openPortalError && <NoteStrip>{openPortalError}</NoteStrip>}
      {portalError && <NoteStrip>{portalError}</NoteStrip>}

      <div className="space-y-3 border-t border-un1t-border pt-4">
        <div>
          <h3 className="text-sm font-medium text-un1t-text green:text-[15px]">Portal members</h3>
          <Note>
            Everyone who can sign in to this host&apos;s portal: invited members and linked {brand ? `${brand} ` : ''}staff logins.
          </Note>
        </div>

        {membersUnread && (
          <LoadProblem
            what={members ? 'This list could not be read again, so it may be out of date.' : 'The portal members could not be loaded.'}
            onRetry={loadMembers}
          />
        )}
        {members === null ? (
          !membersUnread && <Loading inline label="Loading portal members…" />
        ) : members.length === 0 ? (
          !membersUnread && <p className="text-sm text-un1t-subtle">No portal members yet.</p>
        ) : (
          <ul className={LIST}>
            {members.map((link) => (
              <li key={link.auth_user_id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="break-words text-sm text-un1t-text">{link.full_name || link.email}</p>
                  {link.full_name && <p className="break-words text-sm text-un1t-subtle">{link.email}</p>}
                </div>
                <CardButton
                  type="button"
                  size="sm"
                  aria-label={`Unlink ${link.full_name || link.email}`}
                  loading={unlinking === link.auth_user_id}
                  disabled={!!unlinking}
                  onClick={() => unlinkStaff(link.auth_user_id)}
                  className="shrink-0"
                >
                  Unlink
                </CardButton>
              </li>
            ))}
          </ul>
        )}

        <EmailRow
          label="Email to invite as a portal member" placeholder="co-organiser@example.com"
          value={memberEmail} onChange={setMemberEmail} icon={Mail} busy={invitingMember} onPress={inviteMember}
        >
          Invite member
        </EmailRow>
        {memberInvitedTo && <Done>Invite sent to {memberInvitedTo}.</Done>}
        {memberError && <NoteStrip>{memberError}</NoteStrip>}

        {/* Link staff (HOST-PORTAL.5) — an existing staff member who is
            also this host, accessing the portal with their normal login. */}
        <Note>Or give an existing {brand ? `${brand} ` : ''}staff member access with their normal login:</Note>
        <EmailRow
          label="Staff email to link" placeholder="staff@un1tdublin.com"
          value={staffLinkEmail} onChange={setStaffLinkEmail} icon={Link2} busy={staffLinkBusy} onPress={linkStaff}
        >
          Link staff login
        </EmailRow>
        {staffLinkError && <NoteStrip>{staffLinkError}</NoteStrip>}
      </div>
    </FormSection>
  )
}
