// The body of one settings page: its padding, its title and one line on what it
// does. `wide` is for a page that is a table.
import { PageHeader } from '@/components/ui'

export const PAGE = 'px-4 pb-8 pt-4 md:px-8'

export default function SettingsPage({ title, context, action, wide = false, children }) {
  return (
    <div className={`${PAGE} ${wide ? 'max-w-7xl' : 'max-w-[824px]'}`}>
      <PageHeader title={title} context={context} action={action} />
      {children}
    </div>
  )
}
