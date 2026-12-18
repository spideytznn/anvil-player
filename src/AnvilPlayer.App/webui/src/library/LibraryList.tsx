import { ChevronLeft, ChevronRight, Film, ListFilter } from 'lucide-react'
import { memo, useLayoutEffect, useRef } from 'react'
import { usePosterRange } from './usePosterRange'
import { AnimatePresence, m } from 'motion/react'
import { depart, fluid, reflow } from '../motion'
import type { LibrarySource, MediaItem } from '../manager/types'
import type { UiLanguage } from '../uiSettings'
import { EmptyState, MediaPoster } from './LibraryHome'
import { SlidingPages } from '../SlidingPages'

const posterVariants = {
  leave: (filtering: boolean) => filtering ? {
    scale: 0.68, opacity: 0, pointerEvents: 'none' as const, zIndex: -1,
    transition: { duration: 0.16, ease: depart }
  } : { display: 'none', transition: { duration: 0 } }
}

export interface LibraryClassificationGroup {
  label: string
  items: MediaItem[]
}

interface LibraryListProps {
  title: string
  sharePosters: boolean
  language: UiLanguage
  itemCount: number
  pagedItems: MediaItem[]
  groups: LibraryClassificationGroup[]
  selectedId: string
  page: number
  pageCount: number
  rangeStart: number
  rangeEnd: number
  emptyCaption: string
  sourceFor: (sourceId: string) => LibrarySource
  onSelect: (id: string) => void
  onReset: () => void
  onPageChange: (page: number) => void
}

type PosterGridProps = Pick<LibraryListProps, 'selectedId' | 'language' | 'onSelect' | 'sourceFor' | 'emptyCaption' | 'sharePosters'> & {
  items: MediaItem[]
}

const PosterGrid = memo(function PosterGrid(props: PosterGridProps) {
  const { items, sharePosters } = props
  const grid = useRef<HTMLDivElement>(null)
  const range = usePosterRange(grid, items.length)
  const start = range.start < items.length ? range.start : 0
  const end = Math.min(items.length, range.end)
  const previousItems = useRef(items)
  const filtering = previousItems.current !== items
  useLayoutEffect(() => { previousItems.current = items }, [items])
  const before = Math.floor(start / range.columns) * range.pitch
  const after = Math.max(0, Math.ceil(items.length / range.columns) - Math.ceil(end / range.columns)) * range.pitch

  return (
    <div className="library-poster-grid" ref={grid}
      style={{ paddingTop: 6 + before, paddingBottom: after }}>
      <AnimatePresence initial={false} mode="popLayout" custom={filtering}>
        {items.slice(start, end).map((item, offset) => (
          <m.div
            key={`${item.sourceId}:${item.id}`}
            className="library-poster-slot"
            layout="position"
            layoutDependency={start + offset}
            layoutId={sharePosters ? `poster:${item.sourceId}:${item.id}` : undefined}
            initial={filtering ? { scale: 0.76, opacity: 0 } : false}
            animate={{ scale: 1, opacity: 1, zIndex: 0, display: 'block', pointerEvents: 'auto' }}
            variants={posterVariants}
            exit="leave"
            transition={{ layout: reflow, duration: 0.36, ease: fluid, delay: filtering ? 0.12 + Math.min(offset, 8) * 0.012 : 0 }}
          >
            <MediaPoster item={item} source={props.sourceFor(item.sourceId)} selected={props.selectedId === item.id} language={props.language} onSelect={props.onSelect} />
          </m.div>
        ))}
        {!items.length && (
          <m.div key="empty" className="library-empty-results" initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
            exit={{ scale: 0.94, opacity: 0, transition: { duration: 0.14, ease: depart } }}>
            <EmptyState icon={<Film size={24} />} title={props.language === 'zh' ? '暂无媒体' : 'No media'} caption={props.emptyCaption} />
          </m.div>
        )}
      </AnimatePresence>
    </div>
  )
})

export const LibraryList = memo(function LibraryList(props: LibraryListProps) {
  function posterGrid(items: MediaItem[], sharePosters: boolean) {
    return <PosterGrid items={items} sharePosters={sharePosters} sourceFor={props.sourceFor} language={props.language}
      onSelect={props.onSelect} selectedId={props.selectedId} emptyCaption={props.emptyCaption} />
  }

  return (
    <section className="library-grid-section">
      <div className="library-section-heading">
        <span>{props.title} · {props.itemCount}</span>
        <button type="button" onClick={props.onReset}>
          <ListFilter size={13} />
          <span>{props.language === 'zh' ? '重置' : 'Reset'}</span>
        </button>
      </div>
      {props.groups.length ? (
        <AnimatePresence initial={false} mode="popLayout">
          {props.groups.map((group) => (
            <m.section layout="position" transition={{ layout: reflow }} className="library-classification-group" key={group.label}
              initial={{ scale: 0.96 }} animate={{ scale: 1 }} exit={{ scale: 0.9, opacity: 0 }}>
              <div className="library-section-heading"><span>{group.label}</span><small>{group.items.length}</small></div>
              {posterGrid(group.items, false)}
            </m.section>
          ))}
        </AnimatePresence>
      ) : (
        <SlidingPages index={props.page}>
          {posterGrid(props.pagedItems, props.sharePosters)}
        </SlidingPages>
      )}
      {!props.groups.length && props.pageCount > 1 ? (
        <nav className="library-pagination" aria-label={props.language === 'zh' ? '媒体库分页' : 'Library pages'}>
          <button type="button" disabled={props.page === 1} aria-label={props.language === 'zh' ? '上一页' : 'Previous page'} onClick={() => props.onPageChange(props.page - 1)}>
            <ChevronLeft size={15} />
            <span>{props.language === 'zh' ? '上一页' : 'Previous'}</span>
          </button>
          <span className="library-pagination-status">
            {props.rangeStart}-{props.rangeEnd} / {props.itemCount}
            <small>{props.page} / {props.pageCount}</small>
          </span>
          <button type="button" disabled={props.page === props.pageCount} aria-label={props.language === 'zh' ? '下一页' : 'Next page'} onClick={() => props.onPageChange(props.page + 1)}>
            <span>{props.language === 'zh' ? '下一页' : 'Next'}</span>
            <ChevronRight size={15} />
          </button>
        </nav>
      ) : null}
    </section>
  )
})
