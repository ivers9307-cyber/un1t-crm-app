// APPLOOK.1: staff text, in Figtree. Same props and refs as React Native's
// Text and TextInput; every staff screen uses these (tests/mobile-staff-text.test.js).
//
// The classes `staffTextClasses` can add, written out so Tailwind keeps them:
// font-body font-body-medium font-body-semibold font-body-bold
import { createContext, useContext } from 'react'
import { StyleSheet, Text as RNText, TextInput as RNTextInput } from 'react-native'
import { staffInputClasses, staffTextClasses } from '../../lib/ui-styles'

const InsideText = createContext(false)

// A style that names its own font wins over the look.
const hasOwnFont = (style) => Boolean(style && StyleSheet.flatten(style)?.fontFamily)

export function Text({ className, style, ...rest }) {
  const nested = useContext(InsideText)
  const cls = hasOwnFont(style) ? className : staffTextClasses(className, { nested })
  const node = <RNText className={cls} style={style} {...rest} />
  return nested ? node : <InsideText.Provider value>{node}</InsideText.Provider>
}

export function TextInput({ className, style, ...rest }) {
  return <RNTextInput className={hasOwnFont(style) ? className : staffInputClasses(className)} style={style} {...rest} />
}

export default Text
