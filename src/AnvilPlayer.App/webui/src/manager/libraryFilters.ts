import type { LibraryView, MediaItem, SortOrder } from './types'

export type LibrarySort = 'default' | 'added' | 'title' | 'year' | 'rating' | 'played' | 'progress' | 'duration' | 'resolution' | 'size'
export interface LibraryFilters {
  sort: LibrarySort
  order: SortOrder
  watch: 'all' | 'unwatched' | 'inProgress' | 'watched'
  favorite: boolean
  minRating: number
  resolutions: number[]
  decades: number[]
  genres: string[]
  countries: string[]
}

export const defaultFilters: LibraryFilters = {
  sort: 'default', order: 'descending', watch: 'all', favorite: false, minRating: 0,
  resolutions: [], decades: [], genres: [], countries: []
}

export function activeFilterCount(filters: LibraryFilters): number {
  return Number(filters.sort !== 'default') + Number(filters.watch !== 'all') + Number(filters.favorite)
    + Number(filters.minRating > 0) + filters.resolutions.length + filters.decades.length
    + filters.genres.length + filters.countries.length
}

const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })

// Narrow large Emby catalogs before paging. Keep the local pass for finer
// conditions such as resolution, and for servers that ignore a parameter.
export function embyCatalogParams(filters: LibraryFilters, view: LibraryView): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {}
  if (view === 'movies') params.IncludeItemTypes = 'Movie,Video'
  if (view === 'series') params.IncludeItemTypes = 'Series'
  if (view === 'folders') params.IncludeItemTypes = 'BoxSet,Folder'
  if (filters.favorite) params.IsFavorite = true
  if (filters.watch === 'watched') params.IsPlayed = true
  if (filters.watch === 'unwatched') params.IsPlayed = false
  if (filters.watch === 'inProgress') params.Filters = 'IsResumable'
  if (filters.minRating) params.MinCommunityRating = filters.minRating
  if (filters.genres.length) params.Genres = filters.genres.join('|')
  if (filters.decades.length) {
    params.Years = filters.decades.flatMap(start => Array.from({ length: 10 }, (_, i) => start + i)).join(',')
  }
  const sortFields: Partial<Record<LibrarySort, string>> = {
    title: 'SortName', year: 'ProductionYear', rating: 'CommunityRating',
    added: 'DateCreated', played: 'DatePlayed', duration: 'Runtime'
  }
  const sortField = sortFields[filters.sort]
  if (sortField) {
    params.SortBy = sortField
    params.SortOrder = filters.order === 'ascending' ? 'Ascending' : 'Descending'
  }
  return params
}

const mediaFacts = new WeakMap<MediaItem, { resolution: number; countries: string[]; minutes: number }>()

function resolutionOf(item: MediaItem): number {
  const spec = `${item.quality} ${item.videoSpec ?? ''}`
  const dimensions = spec.match(/(\d{3,5})\s*[×x]\s*(\d{3,5})/i)
  const width = Number(dimensions?.[1] ?? 0)
  const height = Number(dimensions?.[2] ?? spec.match(/(\d{3,4})p\b/i)?.[1] ?? 0)
  if (width >= 7000 || height >= 4320 || /\b8k\b/i.test(spec)) return 4320
  if (width >= 3600 || height >= 2160 || /\b(?:4k|uhd)\b/i.test(spec)) return 2160
  if (width >= 2500 || height >= 1440) return 1440
  if (width >= 1900 || height >= 1080) return 1080
  if (width >= 1280 || height >= 720) return 720
  return height || /\bSD\b/i.test(spec) ? 480 : 0
}

function facts(item: MediaItem) {
  const cached = mediaFacts.get(item)
  if (cached) return cached
  let resolution = resolutionOf(item)
  for (const version of item.versions ?? []) resolution = Math.max(resolution, resolutionOf(version))
  if (item.type === 'series') {
    const seasons = item.seasons?.length ? item.seasons : [{ episodes: item.episodes ?? [] }]
    for (const season of seasons) {
      for (const episode of season.episodes) {
        if (episode.item) resolution = Math.max(resolution, resolutionOf(episode.item))
      }
    }
  }
  const countries = (item.country ?? '').split(/\s*[/、,，]\s*/).map(value => value.trim())
    .filter(value => value && value !== '本地' && value !== '未知')
  const minutes = Number(item.runtime?.match(/(\d+)\s*(?:h|小时)/i)?.[1] ?? 0) * 60
    + Number(item.runtime?.match(/(\d+)\s*(?:m|分钟)/i)?.[1] ?? 0)
  const result = { resolution, countries, minutes }
  mediaFacts.set(item, result)
  return result
}

export function libraryFacets(items: MediaItem[]) {
  const genres = new Set<string>()
  const countries = new Set<string>()
  const decades = new Set<number>()
  const resolutions = new Set<number>()
  for (const item of items) {
    for (const genre of item.genres) if (genre && genre !== '未分类') genres.add(genre)
    const info = facts(item)
    for (const country of info.countries) countries.add(country)
    if (item.year) decades.add(Math.floor(item.year / 10) * 10)
    if (info.resolution) resolutions.add(info.resolution)
  }
  return {
    genres: [...genres].sort(collator.compare),
    countries: [...countries].sort(collator.compare),
    decades: [...decades].sort((a, b) => b - a),
    resolutions: [...resolutions].sort((a, b) => b - a)
  }
}

function matches(item: MediaItem, filters: LibraryFilters): boolean {
  const watch = item.watched || item.progress >= 1 ? 'watched'
    : item.continueWatching || item.progress > 0 ? 'inProgress' : 'unwatched'
  if (filters.watch !== 'all' && filters.watch !== watch) return false
  if (filters.favorite && !item.favorite) return false
  if (filters.minRating && !(item.rating >= filters.minRating)) return false
  if (filters.genres.length && !filters.genres.some(genre => item.genres.includes(genre))) return false
  if (filters.decades.length && !filters.decades.includes(Math.floor(item.year / 10) * 10)) return false
  if (filters.resolutions.length && !filters.resolutions.includes(facts(item).resolution)) return false
  if (filters.countries.length && !facts(item).countries.some(country => filters.countries.includes(country))) return false
  return true
}

function sortValue(item: MediaItem, key: LibrarySort, now: number): number | undefined {
  switch (key) {
    case 'added': return item.dateCreated || item.fileModifiedAt ||
      (item.addedDaysAgo < 9999 ? now - item.addedDaysAgo * 86_400_000 : undefined)
    case 'year': return item.year || undefined
    case 'rating': return item.rating || undefined
    case 'played': return item.lastPlayedAt
    case 'progress': return item.watched ? 1 : item.progress
    case 'duration': return facts(item).minutes || undefined
    case 'resolution': return facts(item).resolution || undefined
    case 'size': return item.fileSizeBytes || undefined
  }
}

// Keep the incoming ranking for ties and keep unknown values last in either direction.
export function applyLibraryFilters(items: MediaItem[], filters: LibraryFilters): MediaItem[] {
  if (!activeFilterCount(filters)) return items
  const rows = items.filter(item => matches(item, filters))
  if (filters.sort === 'default') return rows
  const direction = filters.order === 'ascending' ? 1 : -1
  if (filters.sort === 'title') return rows.sort((a, b) => direction * collator.compare(a.title, b.title))
  const now = Date.now()
  return rows.map(item => ({ item, value: sortValue(item, filters.sort, now) }))
    .sort((a, b) => {
      if (a.value === undefined) return b.value === undefined ? 0 : 1
      if (b.value === undefined) return -1
      return direction * (a.value - b.value)
    })
    .map(row => row.item)
}
