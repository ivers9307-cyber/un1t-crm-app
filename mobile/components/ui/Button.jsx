// MOB-UI.2 — Button primitive (React Native / NativeWind).
//
// Accessibility is baked in (MOB-UI.3): accessibilityRole="button", a
// label (explicit prop or the visible label), and accessibilityState
// for disabled/busy — so icon-only buttons are no longer invisible to
// VoiceOver / TalkBack. Variant/size classes come from the tested pure
// helper in lib/ui-styles.js.
import { Pressable, ActivityIndicator } from 'react-native'
import { Text } from './Text'
import { buttonClasses, buttonTextClasses } from '../../lib/ui-styles'
import { colors } from '../../lib/colors'

/**
 * @param {object} props
 * @param {string} [props.label]                visible label (also the default a11y label)
 * @param {() => void} props.onPress
 * @param {'primary'|'secondary'|'ghost'|'danger'|'quietDanger'} [props.variant]
 * @param {'sm'|'md'|'lg'|'icon'} [props.size]   use 'icon' for icon-only buttons
 * @param {boolean} [props.loading]
 * @param {boolean} [props.disabled]
 * @param {React.ReactNode} [props.icon]         rendered before the label
 * @param {string} [props.accessibilityLabel]    REQUIRED for icon-only buttons
 */
export default function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  icon = null,
  accessibilityLabel,
  className = '',
  ...rest
}) {
  const isDisabled = disabled || loading
  const spinnerColor = colors.disabledText // a loading button is a disabled one
  return (
    <Pressable
      onPress={isDisabled ? undefined : onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      className={`${buttonClasses({ variant, size, disabled: isDisabled })} ${className}`.trim()}
      {...rest}
    >
      {loading ? <ActivityIndicator size="small" color={spinnerColor} /> : icon}
      {label ? <Text className={buttonTextClasses({ variant, size, disabled: isDisabled })}>{label}</Text> : null}
    </Pressable>
  )
}
