// OfferSnow — snow falling over an /offers page (OFFERSSNOW.1).
//
// Decoration only: hidden from screen readers, takes no taps, and all of its
// movement is CSS (offers.css), where it is off for anyone who asked their
// device for reduced motion and stops with the marquee's pause button. It is
// rendered by OfferMarquee, as the strip's next sibling, so that one button
// can stop both.
//
// The flakes are worked out once, from a fixed seed: the server and the
// browser must render the same ones, and Math.random would give each its own.
// A flake's size sets its depth: a larger one is nearer, so it is brighter and
// falls faster.

const COUNT = 44

function makeFlakes(count) {
  // mulberry32, a small seeded generator.
  let a = 0x51a7e5
  const rand = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return Array.from({ length: count }, (_, i) => {
    const size = 2 + Math.floor(rand() * 4) // 2 to 5px
    const near = (size - 2) / 3 // 0 far away, 1 close
    const fall = 20 - near * 9 + rand() * 4 // seconds, top to bottom
    return {
      // One flake to each strip of the sky, so they never bunch up.
      '--x': `${(((i + rand()) / count) * 100).toFixed(2)}%`,
      '--s': `${size}px`,
      '--o': (0.35 + near * 0.45 + rand() * 0.15).toFixed(2),
      '--t': `${fall.toFixed(1)}s`,
      // A start in the past: the sky is already full when the page opens.
      '--d': `-${(rand() * fall).toFixed(1)}s`,
      '--w': `${Math.round(6 + rand() * 16)}px`, // how far it sways each way
      '--u': `${(3 + rand() * 4).toFixed(1)}s`, // one sway
    }
  })
}

const FLAKES = makeFlakes(COUNT)

export default function OfferSnow() {
  return (
    <div className="ofr-snow" aria-hidden="true">
      {FLAKES.map((style) => <i key={style['--x']} style={style}><b /></i>)}
    </div>
  )
}
