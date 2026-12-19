import { useMemo, useState, type ReactNode } from 'react'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Check, ChevronDown, Heart, RotateCcw, X } from 'lucide-react'
import { AnimatePresence, m } from 'motion/react'
import { fluid, reveal } from '../motion'
import { activeFilterCount, defaultFilters, libraryFacets, type LibraryFilters, type LibrarySort } from '../manager/libraryFilters'
import type { MediaItem } from '../manager/types'
import type { UiLanguage } from '../uiSettings'
import './libraryFilters.css'

const sortNames: Record<LibrarySort, [string, string]> = {
  default: ['默认', 'Default'], added: ['加入时间', 'Date added'], played: ['最近播放', 'Last played'],
  title: ['片名', 'Title'], year: ['年份', 'Year'], rating: ['评分', 'Rating'],
  duration: ['时长', 'Runtime'], progress: ['观看进度', 'Progress'], resolution: ['分辨率', 'Resolution'], size: ['文件大小', 'File size']
}
const watches = ['all', 'unwatched', 'inProgress', 'watched'] as const
const expand = {
  initial: { height: 0, opacity: 0, y: -8 },
  animate: { height: 'auto', opacity: 1, y: 0 },
  exit: { height: 0, opacity: 0, y: -6, pointerEvents: 'none' as const },
  transition: { duration: 0.36, ease: fluid }
}

function Choice({ active, children, onClick }: { active: boolean; children: ReactNode; onClick: () => void }) {
  return <button type="button" aria-pressed={active} onClick={onClick}>{children}</button>
}

function Options<T extends string | number>({ label, values, selected, onChange, format, more }: {
  label: string
  values: T[]
  selected: T[]
  onChange: (values: T[]) => void
  format: (value: T) => string
  more: [string, string]
}) {
  const [expanded, setExpanded] = useState(false)
  const options = [...new Set([...values, ...selected])]
  if (!options.length) return null
  const visible = expanded ? options : options.filter((value, index) => index < 10 || selected.includes(value))
  return (
    <div className="filter-row" role="group" aria-label={label}>
      <span>{label}</span>
      <div>
        {visible.map(value => {
          const active = selected.includes(value)
          return <Choice key={value} active={active}
            onClick={() => onChange(active ? selected.filter(entry => entry !== value) : [...selected, value])}>
            {format(value)}
          </Choice>
        })}
        {options.length > 10 && <button type="button" className="filter-more" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>{expanded ? more[1] : more[0]} <ChevronDown size={13} /></button>}
      </div>
    </div>
  )
}

export function LibraryFilterPanel({ language, open, filters, items, count, status, onChange, onClose }: {
  language: UiLanguage
  open: boolean
  filters: LibraryFilters
  items: MediaItem[]
  count: number
  status: 'ready' | 'loading' | 'cached'
  onChange: (filters: LibraryFilters) => void
  onClose: () => void
}) {
  const zh = language === 'zh'
  const more: [string, string] = zh ? ['展开', '收起'] : ['More', 'Less']
  const facets = useMemo(() => open ? libraryFacets(items) : undefined, [open, items])
  const patch = (changes: Partial<LibraryFilters>) => onChange({ ...filters, ...changes })
  const sortLabel = (sort: LibrarySort) => sortNames[sort][zh ? 0 : 1]
  const watchNames = zh ? ['全部', '未看', '观看中', '已看完'] : ['Any', 'Unplayed', 'In progress', 'Finished']
  const favorite = zh ? '仅收藏' : 'Favorites only'
  const ascending = filters.order === 'ascending'
  const direction = ascending ? (zh ? '升序' : 'Ascending') : (zh ? '降序' : 'Descending')
  const resolution = (n: number) => n === 4320 ? '8K' : n === 2160 ? '4K' : n === 480 ? 'SD' : n + 'p'
  const decade = (year: number) => year + (zh ? ' 年代' : 's')
  const reset = <button type="button" className="filter-reset" onClick={() => onChange(defaultFilters)}
    disabled={!activeFilterCount(filters)}><RotateCcw size={13} />{zh ? '清除条件' : 'Clear all'}</button>
  const summaries: [string, Partial<LibraryFilters>][] = []
  if (filters.sort !== 'default') summaries.push([sortLabel(filters.sort) + (ascending ? ' ↑' : ' ↓'), { sort: 'default', order: 'descending' }])
  if (filters.watch !== 'all') summaries.push([watchNames[watches.indexOf(filters.watch)], { watch: 'all' }])
  if (filters.favorite) summaries.push([favorite, { favorite: false }])
  if (filters.minRating) summaries.push(['★ ' + filters.minRating + '+', { minRating: 0 }])
  for (const n of filters.resolutions) summaries.push([resolution(n), { resolutions: filters.resolutions.filter(x => x !== n) }])
  for (const n of filters.decades) summaries.push([decade(n), { decades: filters.decades.filter(x => x !== n) }])
  for (const genre of filters.genres) summaries.push([genre, { genres: filters.genres.filter(x => x !== genre) }])
  for (const country of filters.countries) summaries.push([country, { countries: filters.countries.filter(x => x !== country) }])
  const message = status === 'loading' ? (zh ? '正在读取媒体库…' : 'Loading library…')
    : status === 'cached' ? (zh ? 'Emby 暂不可用，当前仅显示缓存' : 'Emby unavailable. Showing cached results.')
      : (zh ? `匹配 ${count} 项` : `${count} results`)
  return (
    <AnimatePresence initial={false} mode="wait">
      {open && facets ? (
        <m.div className="filter-drawer" key="panel" {...expand}>
          <section className="library-filters" id="library-filters">
            <header>
              <strong>{zh ? '筛选与排序' : 'Filter and sort'}</strong>
              <span role="status">{message}</span>
              {reset}
              <button type="button" className="filter-close" onClick={onClose} aria-label={zh ? '收起筛选' : 'Close filters'}><X size={16} /></button>
            </header>
            <div className="filter-row filter-sort" role="group" aria-label={zh ? '排序' : 'Sort'}>
              <span>{zh ? '排序' : 'Sort'}</span>
              <div>
                {(Object.keys(sortNames) as LibrarySort[]).map(sort =>
                  <Choice key={sort} active={filters.sort === sort}
                    onClick={() => patch({ sort, order: sort === 'title' ? 'ascending' : 'descending' })}>
                    {sortLabel(sort)}
                  </Choice>)}
                <button type="button" className="filter-direction" disabled={filters.sort === 'default'}
                  onClick={() => patch({ order: ascending ? 'descending' : 'ascending' })}>
                  {ascending ? <ArrowUpNarrowWide size={14} /> : <ArrowDownWideNarrow size={14} />}{direction}
                </button>
              </div>
            </div>
            <div className="filter-row" role="group" aria-label={zh ? '观看状态' : 'Watch status'}>
              <span>{zh ? '观看状态' : 'Watch status'}</span>
              <div>
                {watches.map((watch, index) => <Choice key={watch} active={watch === filters.watch}
                  onClick={() => patch({ watch })}>{watchNames[index]}</Choice>)}
                <Choice active={filters.favorite} onClick={() => patch({ favorite: !filters.favorite })}>
                  <Heart size={13} fill={filters.favorite ? 'currentColor' : 'none'} />{favorite}
                </Choice>
              </div>
            </div>
            <div className="filter-row" role="group" aria-label={zh ? '最低评分' : 'Min. rating'}>
              <span>{zh ? '最低评分' : 'Min. rating'}</span>
              <div>
                {[0, 5, 6, 7, 8, 9].map(minRating => <Choice key={minRating} active={minRating === filters.minRating}
                  onClick={() => patch({ minRating })}>{minRating ? minRating + '+' : (zh ? '不限' : 'Any')}</Choice>)}
              </div>
            </div>
            <Options label={zh ? '清晰度' : 'Resolution'} values={facets.resolutions} selected={filters.resolutions}
              format={resolution} onChange={resolutions => patch({ resolutions })} more={more} />
            <Options label={zh ? '上映年代' : 'Decade'} values={facets.decades} selected={filters.decades}
              format={decade} onChange={decades => patch({ decades })} more={more} />
            <Options label={zh ? '题材' : 'Genres'} values={facets.genres} selected={filters.genres}
              format={String} onChange={genres => patch({ genres })} more={more} />
            <Options label={zh ? '制片地区' : 'Region'} values={facets.countries} selected={filters.countries}
              format={String} onChange={countries => patch({ countries })} more={more} />
            <footer>
              <span>{zh ? '清晰度、年代、题材和地区可多选。每类匹配任一项，跨类同时满足。' : 'Select multiple resolutions, decades, genres or regions. Match any choice per category and all categories together.'}</span>
              <button type="button" onClick={onClose}><Check size={14} />{zh ? '查看结果' : 'View results'}</button>
            </footer>
          </section>
        </m.div>
      ) : summaries.length || status === 'cached' ? (
        <m.div key="summary" {...reveal} className="library-filter-summary">
          {summaries.map(([text, changes]) =>
            <m.button layout="position" {...reveal} key={Object.keys(changes)[0] + text} type="button"
              onClick={() => patch(changes)}>{text}<X size={12} /></m.button>)}
          {summaries.length > 1 && reset}
          {status !== 'ready' && <span role="status">{message}</span>}
        </m.div>
      ) : null}
    </AnimatePresence>
  )
}
