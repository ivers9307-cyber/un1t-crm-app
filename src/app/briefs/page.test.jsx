// @vitest-environment jsdom
//
// MCPAGENT.2 — /briefs and /briefs/[id]: the gate, the list, the empty state,
// and "not found" for a brief the person may not read.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { JOB, OTHER_STUDIO, pid, rid, runRow, person, withoutContacts, briefsDb } from '@/lib/studio-agents/briefs.test-helpers'

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (to) => { throw new Error(`redirect ${to}`) },
  notFound: () => { throw new Error('not found') },
}))
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))

import BriefsPage from './page.js'
import BriefPage from './[id]/page.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'

const open = (id) => BriefPage({ params: Promise.resolve({ id }) })

let db
beforeEach(() => {
  vi.clearAllMocks()
  db = briefsDb({
    runs: [runRow(1), runRow(2, { location_id: OTHER_STUDIO })],
    recipients: [{ job_id: JOB, profile_id: pid(1) }],
  })
  createServerClient.mockReturnValue(db)
  getCurrentUser.mockResolvedValue(person(2, 'manager'))
})
afterEach(cleanup)

describe('/briefs', () => {
  it('sends a signed-out visitor to sign in and back', async () => {
    getCurrentUser.mockResolvedValue(null)
    await expect(BriefsPage()).rejects.toThrow('redirect /login?redirect=/briefs')
  })

  it('turns away someone without Contacts, reading nothing', async () => {
    getCurrentUser.mockResolvedValue(withoutContacts(person(1)))
    await expect(BriefsPage()).rejects.toThrow('redirect /')
    expect(db.calls).toEqual([])
  })

  it('lists each brief as a link to its page', async () => {
    render(await BriefsPage())
    expect(screen.getByRole('heading', { level: 1, name: 'Briefs' })).toBeTruthy()
    const links = screen.getAllByRole('link')
    expect(links.map((a) => a.getAttribute('href'))).toEqual([`/briefs/${rid(1)}`])
    expect(links[0].textContent).toContain("Today's classes")
    expect(links[0].textContent).toContain('Wednesday 2 December 2026')
    expect(links[0].textContent).toContain('Prepared by Morning Agent')
  })

  it('says so when there are none', async () => {
    getCurrentUser.mockResolvedValue(person(3))
    render(await BriefsPage())
    expect(screen.getByText('No briefs yet.')).toBeTruthy()
    expect(screen.queryAllByRole('link')).toEqual([])
  })
})

describe('/briefs/[id]', () => {
  it('shows the brief to a recipient', async () => {
    getCurrentUser.mockResolvedValue(person(1))
    render(await open(rid(1)))
    expect(screen.getByRole('heading', { level: 2, name: "Today's classes" })).toBeTruthy()
    // Once beside its date, once on the brief itself.
    expect(screen.getAllByText('Prepared by Morning Agent')).toHaveLength(2)
    expect(screen.getByRole('link', { name: /Wednesday 2 December 2026/ }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'All briefs' }).getAttribute('href')).toBe('/briefs')
  })

  it.each([
    ['a brief at another studio', rid(2), person(2, 'manager')],
    ['a staff member who is not on the list', rid(1), person(3)],
    ['an id that is not a uuid', 'nope', person(2, 'manager')],
  ])('is not found for %s', async (_what, id, user) => {
    getCurrentUser.mockResolvedValue(user)
    await expect(open(id)).rejects.toThrow('not found')
  })

  it('turns away someone without Contacts', async () => {
    getCurrentUser.mockResolvedValue(withoutContacts(person(1)))
    await expect(open(rid(1))).rejects.toThrow('redirect /')
  })

  it('a signed-out visitor comes back to the brief after signing in, only for a well-formed id', async () => {
    getCurrentUser.mockResolvedValue(null)
    await expect(open(rid(1))).rejects.toThrow(`redirect /login?redirect=/briefs/${rid(1)}`)
    await expect(open('x?y=//evil')).rejects.toThrow(/redirect \/login\?redirect=\/briefs$/)
  })
})
