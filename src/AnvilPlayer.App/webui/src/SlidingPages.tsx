import { memo, useState, type ReactNode } from 'react'
import { m } from 'motion/react'

type Position = { index: number; slot: number }

// Keep the outgoing rows intact while the parent supplies the next page.
const PageContent = memo(
  ({ children }: { active: boolean; children: ReactNode }) => <>{children}</>,
  (_, next) => !next.active
)

export function SlidingPages({ index, children }: { index: number; children: ReactNode }) {
  const [route, setRoute] = useState<{ current: Position; previous?: Position }>({ current: { index, slot: 0 } })
  const { current, previous } = route
  // Reverse immediately, but coalesce clicks on a third page until the two
  // existing pages have cleared one another.
  if (index !== current.index && (!previous || index === previous.index)) {
    const slot = previous?.slot ?? current.slot + Math.sign(index - current.index)
    setRoute({ current: { index, slot }, previous: current })
  }

  function page(position: Position) {
    const active = position.index === index
    return (
      <div key={position.index} className="sliding-page" style={{ transform: `translateX(${position.slot * 100}%)` }}
        aria-hidden={!active} ref={(node) => { if (node) node.inert = !active }}>
        <PageContent active={active}>{children}</PageContent>
      </div>
    )
  }

  return (
    <div className="sliding-pages">
      <m.div className="sliding-track" initial={false}
        animate={{ x: `${-100 * current.slot}%` }}
        transition={{ duration: 0.38, ease: [0.22, 0.72, 0.18, 1] }}
        onAnimationComplete={() => setRoute((state) => state.previous && state.current === current ? { current } : state)}>
        {previous && page(previous)}
        {page(current)}
      </m.div>
    </div>
  )
}
