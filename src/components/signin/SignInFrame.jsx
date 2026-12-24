// LOOK.2: the shared parts of the sign-in pages: the page with its picture and
// wordmark, the heading, the message box and the large field shape.
// Presentational only: no directive, works on the server and the client.
import clsx from 'clsx'
import { PLATFORM_NAME } from '@/lib/brand-name'

/** For an <input> inside a Field. 16px text, so a phone does not zoom in. */
export const SIGN_IN_INPUT =
  '!min-h-[50px] w-full rounded-lg border border-un1t-muted bg-un1t-bg px-3.5 text-base text-un1t-text ' +
  'placeholder:text-un1t-subtle focus:border-un1t-accent focus:outline-none focus:ring-1 focus:ring-un1t-accent'

/** For the one main Button of a sign-in page. */
export const SIGN_IN_BUTTON = 'w-full !min-h-[50px] !text-base'

/** For a text Button under it. */
export const SIGN_IN_LINK = '!min-h-[44px] !px-0 !text-base !font-semibold !text-un1t-accent hover:!bg-transparent hover:underline'

/** The host's logo, or its name. An uploaded logo is made for a white page, so
 *  on the dark panel of the green look it sits on a white plate. */
export function SignInBrand({ name, logoUrl, className }) {
  return (
    <header className={clsx('absolute left-5 top-6 z-10 max-w-[80%] md:left-11 md:top-9', className)}>
      {logoUrl ? (
        <img
          src={logoUrl}
          alt={name || 'Logo'}
          className="h-10 max-w-full object-contain md:h-12 green:box-content green:rounded-[10px] green:bg-un1t-bg green:p-2"
        />
      ) : (
        <span className="block text-[32px] font-bold leading-none text-un1t-text md:text-[40px] green:text-un1t-bg">
          {name || PLATFORM_NAME}
        </span>
      )}
    </header>
  )
}

const LINES = ['top-[12.5%]', 'top-[25%]', 'top-[37.5%]', 'top-[50%]', 'top-[62.5%]', 'top-[75%]', 'top-[87.5%]']
const BLOCKS = [
  'left-[48%] top-[22%] h-[34%] w-[22%] bg-tone-mint md:left-[46%] md:top-[12.5%] md:h-[12.5%] md:w-[24%]',
  'left-[74%] top-[48%] h-[38%] w-[22%] bg-tone-apricot md:left-[72%] md:top-[25%] md:h-[18.75%] md:w-[24%]',
  'left-[22%] top-[72%] h-[34%] w-[22%] bg-tone-plum md:left-[20%] md:top-[50%] md:h-[12.5%] md:w-[24%]',
  'hidden left-[72%] top-[50%] h-[12.5%] w-[24%] bg-tone-mint md:block',
  'hidden left-[46%] top-[68.75%] h-[18.75%] w-[24%] bg-tone-neutral md:block green:bg-un1t-accent',
  'hidden left-[72%] top-[87.5%] h-[18%] w-[24%] bg-tone-apricot md:block',
]

/**
 * @param {object} props
 * @param {string} [props.brandName]  from the host's branding; the platform's name without one
 * @param {string|null} [props.logoUrl]
 * @param {React.ReactNode} [props.footer]
 * @param {boolean} [props.wide]      a little more room for a list of points
 */
export default function SignInFrame({ brandName, logoUrl, footer = PLATFORM_NAME, wide = false, children }) {
  return (
    <div className="flex min-h-screen flex-col bg-un1t-bg text-base text-un1t-text md:flex-row">
      <div className="relative h-[190px] shrink-0 overflow-hidden border-b border-un1t-border bg-un1t-menu md:h-auto md:w-[42%] md:border-b-0 md:border-r green:border-0">
        <div aria-hidden="true">
          {LINES.map((at) => (
            <div key={at} className={clsx('absolute inset-x-0 hidden border-t border-un1t-border md:block green:border-un1t-bg/10', at)} />
          ))}
          {BLOCKS.map((at) => <div key={at} className={clsx('absolute rounded-lg green:rounded-[16px]', at)} />)}
        </div>
        <SignInBrand name={brandName} logoUrl={logoUrl} />
      </div>
      <main className="flex min-w-0 flex-1 flex-col items-center px-5 pb-6 pt-[30px] md:px-8 md:py-10">
        <div className={clsx('w-full md:my-auto', wide ? 'max-w-[440px]' : 'max-w-[400px]')}>{children}</div>
        <div className="mt-auto pt-8 text-sm text-un1t-subtle md:mt-0">{footer}</div>
      </main>
    </div>
  )
}

/** The page's one heading and the line under it. */
export function SignInHeading({ children, lead, headingRef }) {
  return (
    <div className="mb-[26px]">
      <h1
        ref={headingRef}
        tabIndex={headingRef ? -1 : undefined}
        className="text-[32px] font-bold leading-[1.15] text-un1t-text outline-none [overflow-wrap:anywhere]"
      >
        {children}
      </h1>
      {lead && <p className="mt-1.5 text-un1t-subtle [overflow-wrap:anywhere]">{lead}</p>}
    </div>
  )
}

const NOTICE_TONES = {
  apricot: 'bg-tone-apricot text-tone-apricot-ink',
  rose: 'bg-tone-rose text-tone-rose-ink',
}

/** What went wrong. rose: refused or failed. apricot: wait, or ask someone. */
export function SignInNotice({ tone = 'rose', role = 'alert', className, children }) {
  return (
    <p role={role} className={clsx('rounded-xl px-4 py-3.5 text-[15px] font-medium leading-snug [overflow-wrap:anywhere]', NOTICE_TONES[tone], className)}>
      {children}
    </p>
  )
}
