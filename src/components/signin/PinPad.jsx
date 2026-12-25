// LOOK.2: what the PIN sign-in page and the idle lock both draw: the title, one
// status line, four dots and the keys. It holds no PIN and sends nothing; the
// caller owns the digits, the attempt and the lockout message.
import clsx from 'clsx'
import { Delete } from 'lucide-react'
import { Button } from '@/components/ui'

// The keys sit on the menu colour, so the Button's own colours, size and
// keyboard outline are all replaced.
const KEY =
  '!h-[92px] !w-[92px] !rounded-[22px] !p-0 !text-[30px] !font-semibold touch-manipulation active:scale-95 ' +
  'disabled:!opacity-40 [@media(max-height:760px)]:!h-[72px] !text-un1t-text green:!text-un1t-bg ' +
  'green:focus-visible:!outline-un1t-bg'
const DIGIT =
  'border !border-un1t-border !bg-un1t-bg hover:!bg-un1t-border/40 ' +
  'green:!border-0 green:!bg-un1t-bg/[.12] green:hover:!bg-un1t-bg/20'
const ERASE = '!bg-transparent hover:!bg-un1t-border/40 green:!bg-transparent green:hover:!bg-un1t-bg/[.12]'

/**
 * @param {object} props
 * @param {string} props.value        the digits so far (only how many is shown)
 * @param {string|null} [props.error]
 * @param {string} [props.status]     shown when there is no error
 * @param {boolean} [props.disabled]  an attempt is being checked
 * @param {'h1'|'h2'} [props.titleAs] h2 over a page that has its own heading
 * @param {(digit:string)=>void} props.onDigit
 * @param {()=>void} props.onErase
 */
export default function PinPad({ value, error, status, disabled = false, titleAs: Title = 'h1', onDigit, onErase }) {
  const key = (d) => (
    <Button key={d} variant="ghost" className={clsx(KEY, DIGIT)} disabled={disabled} onClick={() => onDigit(d)}>{d}</Button>
  )
  return (
    <div className="flex flex-col items-center">
      <Title className="text-[34px] font-bold leading-[1.15]">Enter your PIN</Title>
      <div className="mb-5 mt-1.5 flex min-h-[44px] max-w-[320px] items-center text-center">
        {error
          ? <p role="alert" className="rounded-lg bg-tone-rose px-3 py-2 text-[15px] font-semibold leading-snug text-tone-rose-ink">{error}</p>
          : <p role="status" className="text-un1t-subtle green:text-un1t-bg/80">{status}</p>}
      </div>
      <div role="img" aria-label={`${value.length} of 4 numbers entered`} className="mb-7 flex gap-[18px]">
        {[0, 1, 2, 3].map((i) => (
          <span
            key={i}
            className={clsx(
              'h-[18px] w-[18px] rounded-full border-2',
              error
                ? 'border-un1t-danger bg-tone-rose green:border-tone-rose green:bg-transparent'
                : value.length > i
                  ? 'border-un1t-text bg-un1t-text green:border-un1t-bg green:bg-un1t-bg'
                  : 'border-un1t-muted green:border-un1t-bg/60',
            )}
          />
        ))}
      </div>
      <div className="grid grid-cols-[repeat(3,92px)] gap-3.5">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(key)}
        <span aria-hidden="true" />
        {key('0')}
        <Button
          variant="ghost"
          aria-label="Delete last number"
          className={clsx(KEY, ERASE)}
          disabled={disabled || value.length === 0}
          onClick={onErase}
        >
          <Delete size={28} aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
