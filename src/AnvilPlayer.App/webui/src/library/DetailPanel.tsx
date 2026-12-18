import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, Star } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import type { MediaItem } from '../manager/types'
import { imageBackgroundUrl } from './merge'
import { MediaArtwork } from './LibraryHome'
import { depart, fluid } from '../motion'

export function DetailPanel(props: { children: ReactNode }): JSX.Element {
  return (
    <m.aside className="library-detail"
      initial={{ x: '100%' }}
      animate={{ x: '0%' }}
      transition={{ duration: 0.42, ease: fluid }}
      exit={{ x: '100%', pointerEvents: 'none', transition: { duration: 0.25, ease: depart } }}>
      {props.children}
    </m.aside>
  )
}

export function DetailIdentity({ item, runtime, quality }: {
  item: MediaItem
  runtime: string
  quality: string
}) {
  const poster = imageBackgroundUrl(item.poster)
  const backdrop = imageBackgroundUrl(item.backdrop)
  const original = item.originalTitle?.trim()
  return (
    <m.div className="library-detail-identity"
      initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 12, opacity: 0 }}
      transition={{ duration: 0.38, ease: fluid }}>
      <div className="library-detail-gradient" />
      <div className="library-detail-copy">
        {poster && backdrop && poster !== backdrop && (
          <MediaArtwork className="library-detail-poster" background={item.poster} />
        )}
        <div className="library-detail-title">
          <h2 title={item.title}>{item.title}</h2>
          {original && original.toLowerCase() !== item.title.trim().toLowerCase() && <p title={original}>{original}</p>}
          <div className="library-metadata-line">
            {item.rating > 0 && <span className="detail-rating"><Star size={12} fill="currentColor" />{item.rating.toFixed(1)}</span>}
            {item.year > 0 && <span>{item.year}</span>}
            {runtime && runtime !== '未知' && <span>{runtime}</span>}
            {quality && <span className="detail-quality">{quality}</span>}
          </div>
        </div>
      </div>
    </m.div>
  )
}

export function DetailProgress({ value, label, zh }: { value: number; label: string; zh: boolean }) {
  const percent = Math.min(99, Math.max(1, Math.round(value * 100)))
  return (
    <div className="library-resume" role="progressbar" aria-label={label} aria-valuenow={percent}>
      <div><strong title={label}>{label}</strong><span>{zh ? `已看 ${percent}%` : `${percent}% watched`}</span></div>
      <div className="library-resume-track">
        <m.div initial={{ scaleX: 0 }} animate={{ scaleX: value }} transition={{ duration: 0.62, ease: fluid }} />
      </div>
    </div>
  )
}

export function DetailExpansion({ children }: { children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {children && (
        <m.div initial={{ height: 0, overflow: 'hidden' }}
          animate={{ height: 'auto', transitionEnd: { overflow: 'visible' } }}
          exit={{ height: 0, overflow: 'hidden', pointerEvents: 'none', transition: { duration: 0.23, ease: depart } }}
          transition={{ duration: 0.42, ease: fluid }}>
          {children}
        </m.div>
      )}
    </AnimatePresence>
  )
}

export function DetailDisclosure({ icon, title, summary, children }: {
  icon: ReactNode
  title: string
  summary?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <section className="library-disclosure">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {icon}
        <strong>{title}</strong>
        <span title={summary}>{summary}</span>
        <ChevronDown size={16} />
      </button>
      <div id={id}>
        <DetailExpansion>
          {open && <div className="library-disclosure-content">{children}</div>}
        </DetailExpansion>
      </div>
    </section>
  )
}
