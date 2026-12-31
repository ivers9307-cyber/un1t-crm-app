// The colour of the clock and battery. Use this, never expo-status-bar itself.
//
// EXPO58.1: iOS 27 dropped the app-wide setting, so SDK 58 lets each screen
// decide, and the native screens answer for the whole app without looking at
// <StatusBar>. So the colour is said twice: <StatusBar> for Android and for
// React Native's own Modal, and the list the root Stack reads (app/_layout.jsx).
import { useLayoutEffect } from 'react'
import { StatusBar } from 'expo-status-bar'
import { statusBarStack } from '../lib/status-bar-style'

/** @param {{ style: 'light' | 'dark' }} props */
export default function AppStatusBar({ style }) {
  useLayoutEffect(() => statusBarStack.push(style), [style])
  return <StatusBar style={style} />
}
