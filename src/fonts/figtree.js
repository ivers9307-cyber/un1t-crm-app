import localFont from 'next/font/local'

// LOOK.1: the staff CRM's lettering in the green look. Self-hosted for the
// same reason as poppins.js (the build fetches nothing). `preload: false`
// because the root layout serves customer pages too: the variable alone costs
// nothing, and the file is fetched only where [data-look="green"] uses it.
export const figtree = localFont({
  src: './figtree-latin-variable.woff2',
  weight: '300 900',
  style: 'normal',
  variable: '--font-staff',
  display: 'swap',
  preload: false,
})
