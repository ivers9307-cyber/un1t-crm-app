// @vitest-environment jsdom
//
// COLDMOVE.1 — the board follows the server (Richard, 10 Dec 2026: "when they
// are marked as cold they dont move they are staying in place").
//
// The Cold button, the task form and "Log a contact" all end in
// router.refresh(), and the "Not contacted" filter and the contact drawer
// change the URL: each re-renders the server page, which hands THIS board
// instance a fresh page of cards (the key is the board, the view and the
// search, so the instance is kept). The board used to seed its columns from
// the first page once and never look again, so the press was saved, the
// column's count dropped, and the card stayed where it was until a reload.
//
// jsdom, not renderToStaticMarkup (the sibling KanbanBoard.test.jsx): the
// defect only exists across two renders of one instance, which a static render
// cannot make. Nothing here measures layout.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, act } from '@testing-library/react'

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }
let search = ''
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(search),
}))
// The card and the drawer are not under test: stand-ins that show what the
// board handed them.
vi.mock('./DealCard', () => ({
  default: ({ deal }) => <div data-card={deal.id}>{deal.title}</div>,
}))
vi.mock('./contact/ContactDrawer', () => ({
  default: ({ contactId, columnContactIds, stageSlug }) => (
    <div data-testid="drawer" data-contact={contactId} data-column={columnContactIds.join(',')} data-stage={stageSlug ?? ''} />
  ),
}))

const { default: KanbanBoard } = await import('./KanbanBoard.jsx')

const FUNNEL = [
  { id: 's-new', slug: 'new_lead', name: 'New Leads' },
  { id: 's-first', slug: 'first_class', name: '1st Class' },
]
const deal = (id, stage_id, title, extra = {}) => ({ id, stage_id, title, contacts: { id: `c-${id}` }, ...extra })
// A fresh page from the server: new arrays and new objects every time, as a
// server render sends them.
const page = (stages, deals, counts) => ({
  initialStages: stages.map((s) => ({ ...s })),
  initialDeals: deals.map((d) => ({ ...d })),
  stageCounts: { ...counts },
})

// The column under a heading: its header row sits inside the column's own box.
const columnEl = (name) => screen.getByRole('heading', { name }).parentElement.parentElement
const cardsIn = (name) => [...columnEl(name).querySelectorAll('[data-card]')].map((el) => el.getAttribute('data-card'))
const badgeOf = (name) => screen.getByRole('heading', { name }).parentElement.querySelector('span').textContent

const board = (props) => <KanbanBoard locationId="l-1" {...props} />

beforeEach(() => { search = '' })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('KanbanBoard — a fresh server page redraws the columns', () => {
  const first = () => page(
    FUNNEL,
    [deal('d-1', 's-new', 'Ada'), deal('d-2', 's-new', 'Grace'), deal('d-3', 's-first', 'Joan')],
    { 's-new': 2, 's-first': 1 },
  )

  it('a lead marked Cold leaves its column when the refresh arrives', () => {
    const { rerender } = render(board(first()))
    expect(cardsIn('New Leads')).toEqual(['d-1', 'd-2'])

    // What router.refresh() delivers after the press: the funnel view no
    // longer lists the card (it is in the Cold pile, on the other view).
    rerender(board(page(FUNNEL, [deal('d-2', 's-new', 'Grace'), deal('d-3', 's-first', 'Joan')], { 's-new': 1, 's-first': 1 })))

    expect(cardsIn('New Leads')).toEqual(['d-2'])
    expect(badgeOf('New Leads')).toBe('1')
  })

  it('a card the server moved to another column is drawn there, and only there', () => {
    const { rerender } = render(board(first()))
    rerender(board(page(
      FUNNEL,
      [deal('d-2', 's-new', 'Grace'), deal('d-1', 's-first', 'Ada'), deal('d-3', 's-first', 'Joan')],
      { 's-new': 1, 's-first': 2 },
    )))
    expect(cardsIn('New Leads')).toEqual(['d-2'])
    expect(cardsIn('1st Class')).toEqual(['d-1', 'd-3'])
  })

  it('a card that is new on the server appears', () => {
    const { rerender } = render(board(first()))
    rerender(board(page(
      FUNNEL,
      [deal('d-4', 's-new', 'Mary'), deal('d-1', 's-new', 'Ada'), deal('d-2', 's-new', 'Grace'), deal('d-3', 's-first', 'Joan')],
      { 's-new': 3, 's-first': 1 },
    )))
    expect(cardsIn('New Leads')).toEqual(['d-4', 'd-1', 'd-2'])
  })

  it('a card the server sends again with new details is redrawn with them', () => {
    const { rerender } = render(board(first()))
    rerender(board(page(
      FUNNEL,
      [deal('d-1', 's-new', 'Ada (called)'), deal('d-2', 's-new', 'Grace'), deal('d-3', 's-first', 'Joan')],
      { 's-new': 2, 's-first': 1 },
    )))
    expect(screen.getByText('Ada (called)')).toBeTruthy()
    expect(screen.queryByText('Ada')).toBeNull()
  })

  it('redrawing with an unchanged page leaves the board as it was', () => {
    const { rerender } = render(board(first()))
    rerender(board(first()))
    expect(cardsIn('New Leads')).toEqual(['d-1', 'd-2'])
    expect(cardsIn('1st Class')).toEqual(['d-3'])
  })

  it('renders without a counts prop, and still follows the server', () => {
    const { initialStages, initialDeals } = first()
    const { rerender } = render(board({ initialStages, initialDeals }))
    expect(cardsIn('New Leads')).toEqual(['d-1', 'd-2'])
    const next = page(FUNNEL, [deal('d-2', 's-new', 'Grace')], {})
    rerender(board({ initialStages: next.initialStages, initialDeals: next.initialDeals }))
    expect(cardsIn('New Leads')).toEqual(['d-2'])
    expect(badgeOf('New Leads')).toBe('1')
  })
})

describe('KanbanBoard — the open contact panel follows the board', () => {
  const PILES = [
    { id: 's-dormant', slug: 'dormant', name: 'Dormant' },
    { id: 's-cold', slug: 'cold_lead', name: 'Cold' },
  ]

  it('names the column the open contact is in after the server moved their card', () => {
    search = 'contact=c-d-1'
    const { rerender } = render(board({ ...page(PILES, [deal('d-1', 's-dormant', 'Ada'), deal('d-2', 's-cold', 'Grace')], { 's-dormant': 1, 's-cold': 1 }), view: 'dormant' }))
    expect(screen.getByTestId('drawer').getAttribute('data-stage')).toBe('dormant')

    rerender(board({ ...page(PILES, [deal('d-2', 's-cold', 'Grace'), deal('d-1', 's-cold', 'Ada')], { 's-dormant': 0, 's-cold': 2 }), view: 'dormant' }))

    expect(screen.getByTestId('drawer').getAttribute('data-stage')).toBe('cold_lead')
    expect(screen.getByTestId('drawer').getAttribute('data-column')).toBe('c-d-2,c-d-1')
  })

  it('names no column once the open contact\'s card has left the view', () => {
    search = 'contact=c-d-1'
    const { rerender } = render(board(page(FUNNEL, [deal('d-1', 's-new', 'Ada'), deal('d-2', 's-new', 'Grace')], { 's-new': 2, 's-first': 0 })))
    expect(screen.getByTestId('drawer').getAttribute('data-stage')).toBe('new_lead')

    rerender(board(page(FUNNEL, [deal('d-2', 's-new', 'Grace')], { 's-new': 1, 's-first': 0 })))

    expect(screen.getByTestId('drawer').getAttribute('data-stage')).toBe('')
  })
})

describe('KanbanBoard — Load more and a fresh server page', () => {
  const PILE = [{ id: 's-cold', slug: 'cold_lead', name: 'Cold' }]
  const firstPage = () => [deal('d-1', 's-cold', 'Ada'), deal('d-2', 's-cold', 'Grace')]
  const secondPage = () => [deal('d-3', 's-cold', 'Joan'), deal('d-4', 's-cold', 'Mary')]
  const paged = (deals, total) => ({ ...page(PILE, deals, { 's-cold': total }), view: 'dormant' })

  it('keeps the pages already loaded when the refresh changes nothing in the column', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ success: true, deals: secondPage() }) })))
    const { rerender } = render(board(paged(firstPage(), 120)))
    fireEvent.click(screen.getByRole('button', { name: 'Load more (2 of 120)' }))
    await waitFor(() => expect(cardsIn('Cold')).toEqual(['d-1', 'd-2', 'd-3', 'd-4']))

    // Opening the contact panel re-renders the page: same first page, same total.
    rerender(board(paged(firstPage(), 120)))

    expect(cardsIn('Cold')).toEqual(['d-1', 'd-2', 'd-3', 'd-4'])
    expect(screen.getByRole('button', { name: 'Load more (4 of 120)' })).toBeTruthy()
  })

  it('restarts the column from the server\'s first page when a card left it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ success: true, deals: secondPage() }) })))
    const { rerender } = render(board(paged(firstPage(), 120)))
    fireEvent.click(screen.getByRole('button', { name: 'Load more (2 of 120)' }))
    await waitFor(() => expect(cardsIn('Cold')).toEqual(['d-1', 'd-2', 'd-3', 'd-4']))

    // "Return to pipeline" on one of them: one fewer in the pile, and the
    // server's first page no longer starts with that card.
    rerender(board(paged([deal('d-2', 's-cold', 'Grace'), deal('d-3', 's-cold', 'Joan')], 119)))

    expect(cardsIn('Cold')).toEqual(['d-2', 'd-3'])
    expect(screen.getByRole('button', { name: 'Load more (2 of 119)' })).toBeTruthy()
  })

  it('does not add a page that comes back after the column was redrawn from the server', async () => {
    let answer
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answer = resolve })))
    const { rerender } = render(board(paged(firstPage(), 120)))
    fireEvent.click(screen.getByRole('button', { name: 'Load more (2 of 120)' }))

    // The column is replaced while that request is still out: three cards now,
    // so the page asked for at "after the first two" no longer lines up.
    rerender(board(paged([deal('d-9', 's-cold', 'Edith'), deal('d-1', 's-cold', 'Ada'), deal('d-2', 's-cold', 'Grace')], 121)))
    await act(async () => { answer({ json: async () => ({ success: true, deals: secondPage() }) }) })

    expect(cardsIn('Cold')).toEqual(['d-9', 'd-1', 'd-2'])
    expect(screen.getByRole('button', { name: 'Load more (3 of 121)' })).toBeTruthy()
  })
})

describe('KanbanBoard — a manual board\'s drag and a fresh server page', () => {
  const WAITLIST = [
    { id: 's-1', slug: 'waitlist_new_enquiry', name: 'New Enquiry' },
    { id: 's-2', slug: 'waitlist_no_answer', name: 'No Answer' },
  ]
  const cards = () => [deal('d-1', 's-1', 'Ada'), deal('d-2', 's-2', 'Grace')]
  const manualBoard = () => ({ ...page(WAITLIST, cards(), { 's-1': 1, 's-2': 1 }), manual: true })
  const drag = (cardTitle, toColumn) => {
    const dataTransfer = { setData: () => {}, getData: () => '', effectAllowed: '' }
    fireEvent.dragStart(screen.getByText(cardTitle).parentElement, { dataTransfer })
    fireEvent.dragOver(columnEl(toColumn), { dataTransfer })
    fireEvent.drop(columnEl(toColumn), { dataTransfer })
  }

  it('draws a card once when its move fails after the server had already put it back', async () => {
    let answer
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answer = resolve })))
    const { rerender } = render(board(manualBoard()))
    drag('Ada', 'No Answer')
    expect(cardsIn('No Answer')).toEqual(['d-1', 'd-2'])

    // A fresh page arrives before the move has been answered: the server
    // still has the card in its old column, and the board follows it.
    rerender(board(manualBoard()))
    expect(cardsIn('New Enquiry')).toEqual(['d-1'])

    await act(async () => { answer({ json: async () => ({ success: false, error: 'nope' }) }) })

    expect(cardsIn('New Enquiry')).toEqual(['d-1'])
    expect(cardsIn('No Answer')).toEqual(['d-2'])
    expect(screen.getByRole('status').textContent).toContain('That move did not save')
  })

  it('keeps a move the server confirms', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ success: true }) })))
    const { rerender } = render(board(manualBoard()))
    drag('Ada', 'No Answer')
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1))

    rerender(board({ ...page(WAITLIST, [deal('d-1', 's-2', 'Ada'), deal('d-2', 's-2', 'Grace')], { 's-1': 0, 's-2': 2 }), manual: true }))

    expect(cardsIn('New Enquiry')).toEqual([])
    expect(cardsIn('No Answer')).toEqual(['d-1', 'd-2'])
  })
})
