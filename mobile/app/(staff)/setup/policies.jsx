import { ScrollView } from 'react-native'
import { Redirect, useRouter } from 'expo-router'
import { Button, ListRow, Tag, Text } from '../../../components/ui'
import { useSetup } from '../../../lib/setup-context'
import { SETUP_HOME } from '../../../lib/setup'

export default function SetupPolicies() {
  const router = useRouter()
  const { setup } = useSetup()
  if (!setup) return <Redirect href={SETUP_HOME} />
  const next = setup.policies.find((p) => !p.agreed_at)
  const read = (p) => router.push(`/policies/${p.slug}`)
  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-16">
      <Text className="mb-3 text-row text-un1t-subtle">Open each one and read it. The button is at the end.</Text>
      {setup.policies.map((p, i) => (
        <ListRow
          key={p.slug}
          first={i === 0}
          title={p.title}
          tags={<Tag tone={p.agreed_at ? 'mint' : 'apricot'}>{p.agreed_at ? 'Done' : 'To read'}</Tag>}
          onPress={() => read(p)}
        />
      ))}
      <Text className="my-5 text-[15px] text-un1t-subtle">None of these switches on location. The app asks you about that separately.</Text>
      <Button size="lg" label={next ? `Read: ${next.title}` : setup.hereBefore ? 'Go to the app' : 'Back to your setup'} onPress={next ? () => read(next) : () => router.dismissTo(SETUP_HOME)} />
    </ScrollView>
  )
}
