// @vitest-environment jsdom
// MCPWRITES.2 — the drop zone uploads each picture to the studio's library
// through the page editor's own uploader, and refuses a non-picture itself.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

vi.mock('@/lib/landing-media-upload', () => ({ uploadLandingMedia: vi.fn() }))

import EmailImageUploader from './EmailImageUploader'
import { uploadLandingMedia } from '@/lib/landing-media-upload'

const STUDIO = 'a0000000-0000-0000-0000-000000000001'
const file = (name, type) => new File(['x'], name, { type })
const choose = (files) => fireEvent.change(screen.getByTestId('email-image-input'), { target: { files } })

afterEach(cleanup)
beforeEach(() => vi.clearAllMocks())

describe('EmailImageUploader', () => {
  it('uploads a picture as an image to this studio and says it was added', async () => {
    uploadLandingMedia.mockResolvedValue({ success: true, url: 'https://cdn.test/a.jpg' })
    render(<EmailImageUploader locationId={STUDIO} />)
    const f = file('team.jpg', 'image/jpeg')
    choose([f])
    await screen.findByText('team.jpg: added to the library.')
    expect(uploadLandingMedia).toHaveBeenCalledWith({ file: f, locationId: STUDIO, kind: 'image' })
    expect(screen.getByText(/You can go back to Claude now/)).toBeTruthy()
  })

  it('refuses a file that is not a PNG, JPEG or WebP without uploading it', async () => {
    render(<EmailImageUploader locationId={STUDIO} />)
    choose([file('clip.mp4', 'video/mp4'), file('doc.pdf', 'application/pdf')])
    await screen.findByText('clip.mp4: Use a PNG, JPEG or WebP picture.')
    await screen.findByText('doc.pdf: Use a PNG, JPEG or WebP picture.')
    expect(uploadLandingMedia).not.toHaveBeenCalled()
    expect(screen.queryByText(/You can go back to Claude now/)).toBeNull()
  })

  it('shows the CRM\'s own refusal when the upload is turned down', async () => {
    uploadLandingMedia.mockResolvedValue({ success: false, error: 'File too large (max 5MB).' })
    render(<EmailImageUploader locationId={STUDIO} />)
    choose([file('big.png', 'image/png')])
    await waitFor(() => expect(screen.getByText('big.png: File too large (max 5MB).')).toBeTruthy())
  })
})
