// Pipeline detail stack — pushed from the Pipeline tab. Standard iOS
// push-style navigation (not modal) so back-swipe and the breadcrumb
// header work naturally.

import { Stack } from 'expo-router'
import { staffStackOptions } from '../../../components/StaffStackHeader'

export default function PipelineLayout() {
  return (
    <Stack
      screenOptions={{
        ...staffStackOptions,
        headerBackTitle: 'Pipeline',
      }}
    />
  )
}
