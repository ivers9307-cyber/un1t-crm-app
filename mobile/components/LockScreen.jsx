// Full-screen lock overlay. Absolute-fill on top of the app (which stays
// mounted underneath). `checking` shows a neutral cover while the stored pref
// is read (no flash of app content). Sign out is the escape hatch so a failed
// biometric never permanently locks someone out.
//
// LOADER.1 — the surface is Repset INK (#131316), the same colour as
// splash.png's background, so the native splash and this overlay read as one
// continuous moment instead of splash → white flash → app. The `checking`
// state is the branded <RepsetLoader /> rather than a stock ActivityIndicator.
//
// APPLOOK.2: the surface stays ink for that reason, and because this lock also
// covers the member side. The words and the button are the staff app's.
import { Fragment } from 'react'
import { View, Pressable, StyleSheet } from 'react-native'
import AppStatusBar from './AppStatusBar'
import { Text } from './ui/Text'
import Button from './ui/Button'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../lib/auth-context'
import RepsetLoader, { REPSET_INK } from './RepsetLoader'
import { colors } from '../lib/colors'
import { useStaffFontLoaded } from '../lib/staff-font'

export default function LockScreen({ typeLabel, checking, onUnlock }) {
  const { signOut } = useAuth()
  const fontLoaded = useStaffFontLoaded()
  return (
    <View
      style={[StyleSheet.absoluteFill, { backgroundColor: REPSET_INK }]}
      className="items-center justify-center px-6"
    >
      <AppStatusBar style="light" />
      {checking ? (
        <RepsetLoader size={104} />
      ) : (
        <Fragment key={fontLoaded ? 'figtree' : 'system'}>
          <Text className="mb-2 text-[28px] leading-[34px] font-semibold text-white" accessibilityRole="header">Repset</Text>
          <Text className="mb-8 text-center text-row text-un1t-menu-text">
            Locked. Unlock with {typeLabel} to continue.
          </Text>
          <Button
            size="lg"
            label={`Unlock with ${typeLabel}`}
            icon={<Ionicons name="lock-open-outline" size={20} color={colors.bg} />}
            onPress={onUnlock}
          />
          <Pressable onPress={signOut} accessibilityRole="button" className="mt-3 min-h-[44px] justify-center px-4 active:opacity-70">
            <Text className="text-[15px] font-semibold text-un1t-menu-text">Sign out</Text>
          </Pressable>
        </Fragment>
      )}
    </View>
  )
}
