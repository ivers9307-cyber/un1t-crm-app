// ONEASK.1 — what follows a finished step. A new person goes back to their list.
// Somebody asked for that one step is thanked, and it is gone.
import { Alert } from 'react-native'
import { useRouter } from 'expo-router'
import { useSetup } from './setup-context'
import { SETUP_HOME } from './setup'

/** `done(words)`: `words` say what happens next, or are left out. */
export function useStepDone() {
  const router = useRouter()
  const { setup, reload } = useSetup()
  return async function done(words) {
    if (!setup?.hereBefore) {
      await reload()
      router.dismissTo(SETUP_HOME)
      return
    }
    // Home first: the step has no screen to show once it is done.
    router.dismissTo('/(tabs)')
    Alert.alert('Thank you, that’s done', words)
    await reload()
  }
}
