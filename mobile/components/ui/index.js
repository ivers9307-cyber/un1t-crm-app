// MOB-UI.2 — shared mobile UI primitives.
//   import { Button, Card, Screen, Field } from '../../components/ui'
// New screens compose these instead of hand-rolling Pressables, headers,
// loading/empty states, and (critically) accessibility props. Pure
// styling logic + tests live in ../../lib/ui-styles.js.
export { Text, TextInput } from './Text.jsx'
export { default as Tag } from './Tag.jsx'
export { default as ListRow } from './ListRow.jsx'
export { default as PageTitle } from './PageTitle.jsx'
export { default as SectionTitle } from './SectionTitle.jsx'
export { default as Avatar } from './Avatar.jsx'
export { default as Notice } from './Notice.jsx'
export { default as Button } from './Button.jsx'
export { default as Card } from './Card.jsx'
export { default as Screen } from './Screen.jsx'
export { default as Field } from './Field.jsx'
export { default as Modal } from './Modal.jsx'
export { default as DataTable } from './DataTable.jsx'
export { default as Form, useForm } from './Form.jsx'
export { default as FormField } from './FormField.jsx'
export { default as Tabs } from './Tabs.jsx'
export { default as SplitView } from './SplitView.jsx'
export * from '../../lib/ui-styles.js'
