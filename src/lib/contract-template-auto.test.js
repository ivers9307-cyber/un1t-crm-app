import { expect, it } from 'vitest'
import { autoForRefusal } from './contract-template-auto.js'

it('says the two refusals plainly, and leaves every other error alone', async () => {
  const taken = autoForRefusal({ code: '23505', message: 'duplicate key value violates unique constraint "contract_templates_one_auto_for"' })
  expect(taken.status).toBe(409)
  expect((await taken.json()).error).toMatch(/Another active template/)
  expect(autoForRefusal({ code: '23514', message: 'violates check constraint "contract_templates_auto_for_check"' }).status).toBe(400)
  expect(autoForRefusal({ code: '23505', message: 'some_other_index' })).toBeNull()
  expect(autoForRefusal(null)).toBeNull()
})
