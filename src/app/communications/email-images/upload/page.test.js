// @vitest-environment jsdom
//
// MCPWRITES.2 — /communications/email-images/upload: the signed-in page an
// agent's upload link opens. Not public; judged on the session at the studio
// in the query; the uploader gets only a plain studio id.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url) => { throw new Error(`NEXT_REDIRECT:${url}`) }),
}))
vi.mock('./EmailImageUploader', () => ({
  default: (props) => <div data-testid="uploader-props">{JSON.stringify(props)}</div>,
}))

import UploadPage from './page.js'
import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'

const STUDIO = 'a0000000-0000-0000-0000-000000000001'
const ELSEWHERE = 'a0000000-0000-0000-0000-000000000002'

const user = (perms = { email: true, landing_page: true }) => ({
  id: 'u1', isMaster: false,
  locations: [{ id: STUDIO, name: 'Test Studio', organization_id: 'org-1' }],
  rolesByLocation: { [STUDIO]: 'manager' },
  assignmentsByLocation: { [STUDIO]: { role: 'manager', permissions: perms } },
})
const renderPage = async (studio) => render(await UploadPage({ searchParams: Promise.resolve(studio === undefined ? {} : { studio }) }))

afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(user())
})

describe('/communications/email-images/upload', () => {
  it('sends a signed-out visitor to login and back to this page for the same studio', async () => {
    getCurrentUser.mockResolvedValue(null)
    await expect(renderPage(STUDIO)).rejects.toThrow(/^NEXT_REDIRECT:\/login\?redirect=/)
    const parsed = new URL(redirect.mock.calls[0][0], 'http://test.local')
    expect(parsed.searchParams.get('redirect')).toBe(`/communications/email-images/upload?studio=${STUDIO}`)
  })

  it('shows the uploader for the studio, handing it only the studio id', async () => {
    const { container } = await renderPage(STUDIO)
    expect(container.textContent).toContain('Test Studio')
    expect(container.textContent).toContain('Nothing is sent from this page.')
    expect(JSON.parse(screen.getByTestId('uploader-props').textContent)).toEqual({ locationId: STUDIO })
  })

  it('gives one plain refusal for a studio the person is not at, a malformed id and none', async () => {
    for (const studio of [ELSEWHERE, 'not-a-uuid', undefined, ['a', 'b']]) {
      const { container } = await renderPage(studio)
      expect(container.textContent, String(studio)).toContain('does not name a studio you work at')
      expect(screen.queryByTestId('uploader-props')).toBeNull()
      cleanup()
    }
  })

  it('needs Email AND Landing Page at the studio', async () => {
    for (const perms of [{ email: true, landing_page: false }, { email: false, landing_page: true }]) {
      getCurrentUser.mockResolvedValue(user(perms))
      const { container } = await renderPage(STUDIO)
      expect(container.textContent).toContain('needs the Email and Landing Page permissions')
      expect(screen.queryByTestId('uploader-props')).toBeNull()
      cleanup()
    }
  })
})
