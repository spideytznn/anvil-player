import { useLayoutEffect, useState, type RefObject } from 'react'

const initial = { start: 0, end: 24, columns: 1, pitch: 0 }

// Keep complete rows on either side of the viewport for smooth wheel scrolling
// and keyboard navigation. Use the actual CSS grid so DPI and compact layouts
// don't need their own copy of the column breakpoints.
export function usePosterRange(ref: RefObject<HTMLDivElement>, count: number) {
  const [range, setRange] = useState(initial)
  useLayoutEffect(() => {
    const grid = ref.current
    const main = grid?.closest('.library-main')
    if (!grid || !main || count <= initial.end) return
    let frame = 0
    let columns = 1
    let pitch = 1
    const update = () => {
      frame = 0
      const top = main.getBoundingClientRect().top - grid.getBoundingClientRect().top
      const rows = Math.ceil(count / columns)
      const first = Math.min(rows - 1, Math.max(0, Math.floor(top / pitch) - 2))
      const last = Math.max(first + 1, Math.min(rows, Math.ceil((top + main.clientHeight) / pitch) + 2))
      const start = first * columns
      const end = last * columns
      setRange((prev) => prev.start === start && prev.end === end && prev.columns === columns && prev.pitch === pitch
        ? prev : { start, end, columns, pitch })
    }
    const measure = () => {
      if (!grid.clientWidth) return
      const style = getComputedStyle(grid)
      const nextPitch = Number.parseFloat(style.gridTemplateRows) + Number.parseFloat(style.rowGap)
      if (!Number.isFinite(nextPitch) || nextPitch <= 0) return
      columns = style.gridTemplateColumns.split(' ').length
      pitch = nextPitch
      if (frame) window.cancelAnimationFrame(frame)
      update()
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    const resize = new ResizeObserver(measure)
    resize.observe(main)
    resize.observe(grid)
    // A preceding group can grow after a scan without resizing this grid.
    const results = grid.closest('.library-results')
    if (results) resize.observe(results)
    main.addEventListener('scroll', schedule, { passive: true })
    measure()
    return () => {
      resize.disconnect()
      main.removeEventListener('scroll', schedule)
      window.cancelAnimationFrame(frame)
    }
  }, [count, ref])
  return count > initial.end ? range : initial
}
