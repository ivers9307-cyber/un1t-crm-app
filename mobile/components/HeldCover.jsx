// Covers a staff screen that has to wait, while the person is taken to `home`.
// `pathname` too: a second held screen opened over the first is sent back as well.
import { useEffect } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { usePathname, useRouter } from 'expo-router'
import { colors } from '../lib/colors'

export default function HeldCover({ home }) {
  const router = useRouter()
  const pathname = usePathname()
  useEffect(() => { router.replace(home) }, [home, pathname, router])
  return (
    <View className="items-center justify-center bg-un1t-bg" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      <ActivityIndicator color={colors.accent} />
    </View>
  )
}
