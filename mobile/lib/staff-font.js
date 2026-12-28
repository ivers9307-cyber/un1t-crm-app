// Is the staff typeface in yet? The lock and PIN screens can be up before it is,
// and iOS keeps the widths it measured in the fallback font, which cuts the last
// letter off a title. They key their words on this, so the words are drawn again.
import { useFonts } from 'expo-font'
import { Figtree_400Regular, Figtree_500Medium, Figtree_600SemiBold } from '@expo-google-fonts/figtree'

export function useStaffFontLoaded() {
  const [loaded] = useFonts({ Figtree_400Regular, Figtree_500Medium, Figtree_600SemiBold })
  return loaded
}
