'use client'

// LOOK.8: gives a few named people a look of their own, so they can try the
// green one before their company changes. Lists everyone who has one; the
// search finds someone to add.
import { useState } from 'react'
import { Button, Card, Field } from '@/components/ui'
import { INPUT } from '@/components/field-classes'

const NAMES = { classic: 'Current look', green: 'Green look' }
const MOST = 8
const nameOf = (person) => person.full_name || person.email || 'No name'

function Person({ person, children }) {
  return (
    <li className="flex flex-wrap items-center gap-3 py-2">
      <span className="min-w-0 flex-1 break-words text-sm text-un1t-text">
        <span className="font-semibold">{nameOf(person)}</span>
        <span className="block text-un1t-subtle">{NAMES[person.staff_look] || person.email}</span>
      </span>
      {children}
    </li>
  )
}

/** @param {{ people: Array<{ id: string, full_name?: string, email?: string, staff_look?: string|null }>|null, disabled?: boolean, onChange: (id: string, look: string|null) => Promise<boolean> }} props */
export default function PeopleLook({ people, disabled = false, onChange }) {
  const [query, setQuery] = useState('')
  if (people == null) {
    return (
      <Card title="For a few people first" className="mb-4">
        <p className="text-sm text-un1t-subtle">The staff list could not be loaded. Reload the page to try again.</p>
      </Card>
    )
  }
  const own = people.filter((p) => p.staff_look)
  const wanted = query.trim().toLowerCase()
  const found = wanted ? people.filter((p) => !p.staff_look && `${p.full_name || ''} ${p.email || ''}`.toLowerCase().includes(wanted)) : []
  const give = async (person) => { if (await onChange(person.id, 'green')) setQuery('') }

  return (
    <Card title="For a few people first" className="mb-4">
      <p className="mb-3 text-sm text-un1t-subtle">They see it the next time a page loads. Everyone else stays as they are.</p>
      {own.length > 0 && (
        <ul aria-label="People with a look of their own" className="mb-4 divide-y divide-un1t-border">
          {own.map((person) => (
            <Person key={person.id} person={person}>
              <Button variant="secondary" disabled={disabled} aria-label={`Same as their company, ${nameOf(person)}`} onClick={() => onChange(person.id, null)}>
                Same as their company
              </Button>
            </Person>
          ))}
        </ul>
      )}
      <Field id="look-person" label="Find someone">
        {(props) => (
          <input
            {...props}
            type="search"
            autoComplete="off"
            placeholder="Name or email"
            className={`${INPUT} w-full max-w-md`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
      </Field>
      {wanted && found.length === 0 && <p role="status" className="mt-2 text-sm text-un1t-subtle">No one without a look of their own matches.</p>}
      {found.length > 0 && (
        <ul aria-label="People found" className="mt-2 divide-y divide-un1t-border">
          {found.slice(0, MOST).map((person) => (
            <Person key={person.id} person={person}>
              <Button variant="secondary" disabled={disabled} aria-label={`Give the green look to ${nameOf(person)}`} onClick={() => give(person)}>
                Give the green look
              </Button>
            </Person>
          ))}
        </ul>
      )}
      {found.length > MOST && <p className="mt-2 text-sm text-un1t-subtle">{found.length - MOST} more. Type more of the name.</p>}
    </Card>
  )
}
