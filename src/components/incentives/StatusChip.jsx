import { Tag } from '@/components/ui'
import { kpiStatus } from './format'

/**
 * A KPI's status as an icon and words (colour is a hint only). `entered`: a KPI a person types in or
 * signs off, so a null level is "Awaiting sign-off" rather than "Not tracked yet".
 */
export default function StatusChip({ level, entered = false, passFail = false }) {
  const { words, Icon, tone } = kpiStatus(level, { entered: entered || passFail })
  return <Tag tone={tone} icon={Icon}>{words}</Tag>
}
