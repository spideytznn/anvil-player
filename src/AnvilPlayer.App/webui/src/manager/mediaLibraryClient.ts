import { isObject } from './storageCodec'
import type { EpisodeItem, LibraryHomeSection, LibraryQuery, LibrarySource, LibraryView, MediaFilterKey, MediaItem, NavKey, SeasonItem, SortKey, SortOrder, SourceDraft } from './types'

const LIBRARY_CACHE_KEY = 'anvil-player.library.cache.v1'
const HIDDEN_MEDIA_KEY = 'anvil-player.library.hidden-media.v1'
const LIBRARY_CACHE_WRITE_DELAY_MS = 250
const LIBRARY_DATABASE_NAME = 'anvil-player.library'
const LIBRARY_DATABASE_VERSION = 1
const LIBRARY_DATABASE_STORE = 'cache'
const LIBRARY_DATABASE_RECORD_KEY = 'library'

export interface MediaLibraryClient {
  listSources: () => Promise<LibrarySource[]>
  listAllItems: () => Promise<MediaItem[]>
  listItems: (query: LibraryQuery) => Promise<MediaItem[]>
  listHomeSections: (sourceId?: string) => Promise<LibraryHomeSection[]>
  getContinueWatching: () => Promise<MediaItem[]>
  saveSourceDraft: (draft: SourceDraft) => Promise<LibrarySource>
  updateItem: (item: MediaItem) => Promise<void>
  removeItem: (itemId: string) => Promise<void>
  hideItem: (item: MediaItem) => Promise<void>
  removeSource: (sourceId: string) => Promise<void>
  upsertSourceItems: (source: LibrarySource, sourceItems: MediaItem[], sourceHomeSections?: LibraryHomeSection[]) => Promise<void>
}

const titleCollator = new Intl.Collator('zh-Hans-CN')

function filterByNav(items: MediaItem[], navKey: NavKey): MediaItem[] {
  if (navKey.startsWith('source:')) {
    const sourceId = navKey.slice('source:'.length)
    return items.filter((item) => item.sourceId === sourceId)
  }
  switch (navKey) {
    case 'continue': return items.filter((item) => item.continueWatching || (item.progress > 0 && item.progress < 1))
    case 'recent': return items
    case 'movies': return items.filter((item) => item.type === 'movie')
    case 'series': return items.filter((item) => item.type === 'series')
    case 'unwatched': return items.filter((item) => !item.watched)
    case 'watched': return items.filter((item) => item.watched)
    case 'favorites': return items.filter((item) => item.favorite)
    case 'playlist': return items.filter((item) => item.inPlaylist || Boolean(item.playlistIds?.length))
    case 'genre': return [...items].sort((a, b) => titleCollator.compare(a.genres[0] ?? '', b.genres[0] ?? ''))
    case 'rating': return [...items].sort((a, b) => b.rating - a.rating)
    case 'release': return [...items].sort((a, b) => b.year - a.year)
    default: return items
  }
}

export function filterByView(items: MediaItem[], view: LibraryView): MediaItem[] {
  switch (view) {
    case 'movies': return items.filter((item) => item.type === 'movie')
    case 'series': return items.filter((item) => item.type === 'series')
    case 'folders': return items.filter((item) => item.type === 'folder')
    default: return items
  }
}

function sectionViewId(section: LibraryHomeSection): string | undefined {
  // Older cached latest rows only stored the owning view in the section ID.
  const prefix = `${section.sourceId}:latest:`
  return section.libraryViewId || (section.id.startsWith(prefix) ? section.id.slice(prefix.length) : undefined)
}

export function filterByLibraryView(items: MediaItem[], sections: LibraryHomeSection[], libraryViewId?: string): MediaItem[] {
  if (!libraryViewId || !items.length) return items
  const section = sections.find((row) => sectionViewId(row) === libraryViewId && row.sourceId === items[0].sourceId)
  if (!section && !items.some((item) => item.libraryViewId)) return items
  const previewIds = new Set(section?.cards.map((card) => card.itemId))
  return items.filter((item) => item.libraryViewId === libraryViewId || (!item.libraryViewId && previewIds.has(item.id)))
}

function filterByMediaFilter(items: MediaItem[], filterKey: MediaFilterKey = 'all'): MediaItem[] {
  switch (filterKey) {
    case 'unwatched': return items.filter((item) => !item.watched)
    case 'watched': return items.filter((item) => item.watched)
    case 'favorites': return items.filter((item) => item.favorite)
    case 'inProgress': return items.filter((item) => item.continueWatching || (item.progress > 0 && item.progress < 1))
    default: return items
  }
}

function sortDirection(order: SortOrder | undefined): number {
  return order === 'ascending' ? 1 : -1
}

function sortItems(items: MediaItem[], sortKey: SortKey, sortOrder?: SortOrder): MediaItem[] {
  const sorted = [...items]
  const direction = sortDirection(sortOrder)
  switch (sortKey) {
    case 'title':
      return sorted.sort((a, b) => direction * titleCollator.compare(a.title, b.title))
    case 'rating':
      return sorted.sort((a, b) => direction * (a.rating - b.rating))
    case 'year':
      return sorted.sort((a, b) => direction * (a.year - b.year))
    default:
      return sorted.sort((a, b) => direction * (b.addedDaysAgo - a.addedDaysAgo))
  }
}

function playbackRecency(item: MediaItem): number {
  if (Number.isFinite(item.lastPlayedAt)) return item.lastPlayedAt ?? 0
  return -item.addedDaysAgo * 86_400_000
}

export function sortContinueWatchingItems(items: MediaItem[]): MediaItem[] {
  return [...items].sort((a, b) => {
    if (a.sourceId === b.sourceId) {
      const aRank = Number.isFinite(a.continueWatchingRank) ? a.continueWatchingRank : undefined
      const bRank = Number.isFinite(b.continueWatchingRank) ? b.continueWatchingRank : undefined
      if (aRank !== undefined || bRank !== undefined) {
        if (aRank === undefined) return 1
        if (bRank === undefined) return -1
        if (aRank !== bRank) return aRank - bRank
      }
    }
    return playbackRecency(b) - playbackRecency(a)
  })
}

function matchesSearch(item: MediaItem, normalized: string): boolean {
  const fields = `${item.title} ${item.originalTitle} ${item.genres.join(' ')}`
  if (fields.toLowerCase().includes(normalized) || item.seriesName?.toLowerCase().includes(normalized)) return true
  if (item.type !== 'series') return false
  const matchesEpisode = (episode: EpisodeItem) => episode.title.toLowerCase().includes(normalized)
  return item.seasons?.length
    ? item.seasons.some(season => season.episodes.some(matchesEpisode))
    : Boolean(item.episodes?.some(matchesEpisode))
}

// Resume and playlist snapshots can contain standalone episodes. Resolve
// them only for search, leaving the original queue and progress untouched.
function searchCards(matches: MediaItem[], library: MediaItem[]): MediaItem[] {
  if (!matches.some(item => item.seriesId)) return matches
  const key = (item: MediaItem) => JSON.stringify([item.sourceId, item.seriesId || item.id])
  const cards = new Map<string, MediaItem>()
  for (const item of matches) {
    const id = key(item)
    if (!item.seriesId || !cards.has(id)) cards.set(id, item)
  }
  if (Array.from(cards.values()).some(item => item.seriesId)) {
    for (const item of library) {
      if (item.type !== 'series') continue
      const id = key(item)
      if (cards.get(id)?.seriesId) cards.set(id, item)
    }
  }
  return Array.from(cards.values(), item => {
    if (!item.seriesId) return item
    // Older Emby caches stored only the formatted episode title.
    const title = item.seriesName || item.title.split(/ - S\d+:E\d+ - /i)[0]
    return {
      id: item.seriesId, sourceId: item.sourceId, libraryViewId: item.libraryViewId,
      type: 'series', title, originalTitle: title, year: 0, rating: 0, runtime: '',
      genres: item.genres, country: item.country, quality: '', progress: 0, watched: false,
      favorite: false, addedDaysAgo: item.addedDaysAgo, poster: item.poster, backdrop: item.backdrop,
      tagline: '', overview: '', metadataProvider: item.metadataProvider
    }
  })
}

function sourceIdFromName(name: string): string {
  const normalized = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
  return `source-${normalized || Date.now()}`
}

function localLibraryItems(items: MediaItem[], sources: LibrarySource[]): MediaItem[] {
  const embySourceIds = new Set(sources.filter((source) => source.kind === 'Emby').map((source) => source.id))
  return items.filter((item) => !embySourceIds.has(item.sourceId))
}

interface LibraryCache {
  version: 1
  sources: LibrarySource[]
  items: MediaItem[]
  homeSections: LibraryHomeSection[]
}

function loadCache(): LibraryCache {
  try {
    const raw = window.localStorage.getItem(LIBRARY_CACHE_KEY)
    if (!raw) throw new Error('empty cache')
    const parsed: unknown = JSON.parse(raw)
    if (!isObject(parsed)) throw new Error('invalid cache')
    return {
      version: 1,
      sources: Array.isArray(parsed.sources) ? parsed.sources as LibrarySource[] : [],
      items: Array.isArray(parsed.items) ? parsed.items as MediaItem[] : [],
      homeSections: Array.isArray(parsed.homeSections) ? parsed.homeSections as LibraryHomeSection[] : []
    }
  } catch {
    return { version: 1, sources: [], items: [], homeSections: [] }
  }
}

function compactNestedItemForCache(item: MediaItem): MediaItem {
  const {
    cast,
    episodes,
    seasons,
    versions,
    similarItems,
    streamSpecs,
    studios,
    tags,
    playbackPath,
    ...cacheItem
  } = item
  return {
    ...cacheItem,
    genres: item.genres.slice(0, 8),
    tagline: item.tagline.slice(0, 240),
    overview: item.overview.slice(0, 2400)
  }
}

function compactEpisodeForCache(episode: EpisodeItem): EpisodeItem {
  return {
    ...episode,
    item: episode.item ? compactNestedItemForCache(episode.item) : undefined
  }
}

function compactSeasonForCache(season: SeasonItem): SeasonItem {
  return {
    ...season,
    episodes: season.episodes.map(compactEpisodeForCache)
  }
}

function compactItemForCache(item: MediaItem): MediaItem {
  const compactItem = compactNestedItemForCache(item)
  if (item.cast?.length) {
    compactItem.cast = item.cast.slice(0, 12)
  }
  if (item.streamSpecs?.length) {
    compactItem.streamSpecs = item.streamSpecs
  }
  if (item.episodes?.length) {
    compactItem.episodes = item.episodes.map(compactEpisodeForCache)
  }
  if (item.seasons?.length) {
    compactItem.seasons = item.seasons.map(compactSeasonForCache)
  }
  if (item.versions?.length) {
    compactItem.versions = item.versions.map(compactNestedItemForCache)
  }
  return compactItem
}

function minimalItemForCache(item: MediaItem): MediaItem {
  const minimalItem = minimalNestedItemForCache(item)
  if (item.cast?.length) {
    minimalItem.cast = item.cast.slice(0, 12)
  }
  if (item.streamSpecs?.length) {
    minimalItem.streamSpecs = item.streamSpecs
  }
  if (item.episodes?.length) {
    minimalItem.episodes = item.episodes.map(minimalEpisodeForCache)
  }
  if (item.seasons?.length) {
    minimalItem.seasons = item.seasons.map(minimalSeasonForCache)
  }
  if (item.versions?.length) {
    minimalItem.versions = item.versions.map(minimalNestedItemForCache)
  }
  return minimalItem
}

function minimalNestedItemForCache(item: MediaItem): MediaItem {
  const compactItem = compactNestedItemForCache(item)
  return {
    ...compactItem,
    originalTitle: '',
    country: '',
    genres: item.genres.slice(0, 3),
    videoSpec: '',
    audioSpec: '',
    tagline: item.tagline.slice(0, 120),
    overview: item.overview.slice(0, 480)
  }
}

function minimalEpisodeForCache(episode: EpisodeItem): EpisodeItem {
  return {
    ...episode,
    item: episode.item ? minimalNestedItemForCache(episode.item) : undefined
  }
}

function minimalSeasonForCache(season: SeasonItem): SeasonItem {
  return {
    ...season,
    episodes: season.episodes.map(minimalEpisodeForCache)
  }
}

function tinyNestedItemForCache(item: MediaItem): MediaItem {
  return {
    id: item.id,
    title: item.title,
    originalTitle: item.originalTitle,
    type: item.type,
    year: item.year,
    rating: item.rating,
    runtime: item.runtime,
    sourceId: item.sourceId,
    libraryViewId: item.libraryViewId,
    genres: item.genres.slice(0, 2),
    country: item.country.slice(0, 80),
    quality: item.quality,
    videoSpec: '',
    audioSpec: '',
    progress: item.progress,
    continueWatching: item.continueWatching,
    continueWatchingRank: item.continueWatchingRank,
    lastPlayedAt: item.lastPlayedAt,
    watched: item.watched,
    favorite: item.favorite,
    inPlaylist: item.inPlaylist,
    playlistIds: item.playlistIds,
    addedDaysAgo: item.addedDaysAgo,
    dateCreated: item.dateCreated,
    poster: item.poster,
    backdrop: '',
    tagline: '',
    overview: '',
    path: item.path,
    externalIds: item.externalIds,
    metadataProvider: item.metadataProvider,
    metadataMatchedAt: item.metadataMatchedAt,
    metadataLocked: item.metadataLocked,
    metadataMatchTitle: item.metadataMatchTitle,
    fileSizeBytes: item.fileSizeBytes,
    fileModifiedAt: item.fileModifiedAt,
    fileFingerprint: item.fileFingerprint,
    availability: item.availability,
    missingSince: item.missingSince,
    mediaSourceId: item.mediaSourceId,
    providerItemId: item.providerItemId,
    seriesId: item.seriesId,
    seriesName: item.seriesName,
    versionLabel: item.versionLabel,
    collectionDissolved: item.collectionDissolved,
    trailerUrl: item.trailerUrl,
    trailerUrls: item.trailerUrls
  }
}

function tinyEpisodeForCache(episode: EpisodeItem): EpisodeItem {
  return {
    id: episode.id,
    title: episode.title,
    index: episode.index,
    duration: episode.duration,
    poster: episode.poster,
    item: episode.item ? tinyNestedItemForCache(episode.item) : undefined
  }
}

function tinySeasonForCache(season: SeasonItem): SeasonItem {
  return {
    id: season.id,
    title: season.title,
    index: season.index,
    episodeCount: season.episodeCount,
    poster: season.poster,
    episodes: season.episodes.map(tinyEpisodeForCache)
  }
}

function tinyItemForCache(item: MediaItem): MediaItem {
  const tinyItem = tinyNestedItemForCache(item)
  if (item.episodes?.length) {
    tinyItem.episodes = item.episodes.map(tinyEpisodeForCache)
  }
  if (item.seasons?.length) {
    tinyItem.seasons = item.seasons.map(tinySeasonForCache)
  }
  if (item.versions?.length) {
    tinyItem.versions = item.versions.map(tinyNestedItemForCache)
  }
  return tinyItem
}

function flatTinyItemForCache(item: MediaItem): MediaItem {
  const tinyItem = tinyNestedItemForCache(item)
  if (item.versions?.length) {
    tinyItem.versions = item.versions.map(tinyNestedItemForCache)
  }
  return tinyItem
}

interface CacheWriteAttempt {
  compactItem: (item: MediaItem) => MediaItem
  includeHomeSections: boolean
}

function normalizedIdentity(value: string): string {
  return value.trim().replace(/\\/g, '/').toLowerCase()
}

function hiddenIdentityKeys(item: MediaItem): string[] {
  const prefix = `${item.sourceId}|`
  return [
    item.id ? `${prefix}id:${item.id}` : '',
    item.providerItemId ? `${prefix}id:${item.providerItemId}` : '',
    item.path ? `${prefix}path:${normalizedIdentity(item.path)}` : '',
    item.playbackPath ? `${prefix}path:${normalizedIdentity(item.playbackPath)}` : '',
    item.externalIds?.tmdb ? `${prefix}tmdb:${item.type}:${item.externalIds.tmdb}` : ''
  ].filter(Boolean)
}

function loadHiddenMediaKeys(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(HIDDEN_MEDIA_KEY) || '[]')
    return new Set(Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : [])
  } catch {
    return new Set()
  }
}

function validLibraryCache(value: unknown): value is LibraryCache {
  if (!isObject(value)) return false
  return Array.isArray(value.sources) && Array.isArray(value.items) && Array.isArray(value.homeSections)
}

function openLibraryDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error('IndexedDB is unavailable'))
      return
    }
    const request = window.indexedDB.open(LIBRARY_DATABASE_NAME, LIBRARY_DATABASE_VERSION)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(LIBRARY_DATABASE_STORE)) {
        database.createObjectStore(LIBRARY_DATABASE_STORE)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Unable to open the library database'))
    request.onblocked = () => reject(new Error('Library database upgrade is blocked'))
  })
}

async function readIndexedDbCache(): Promise<LibraryCache | undefined> {
  const database = await openLibraryDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const request = database
        .transaction(LIBRARY_DATABASE_STORE, 'readonly')
        .objectStore(LIBRARY_DATABASE_STORE)
        .get(LIBRARY_DATABASE_RECORD_KEY)
      request.onsuccess = () => resolve(validLibraryCache(request.result) ? request.result : undefined)
      request.onerror = () => reject(request.error ?? new Error('Unable to read the library cache'))
    })
  } finally {
    database.close()
  }
}

async function writeIndexedDbCache(cache: LibraryCache): Promise<void> {
  const database = await openLibraryDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(LIBRARY_DATABASE_STORE, 'readwrite')
      transaction.objectStore(LIBRARY_DATABASE_STORE).put(cache, LIBRARY_DATABASE_RECORD_KEY)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('Unable to write the library cache'))
      transaction.onabort = () => reject(transaction.error ?? new Error('Library cache write was aborted'))
    })
  } finally {
    database.close()
  }
}

async function loadPersistentCache(legacyCache: LibraryCache): Promise<LibraryCache> {
  try {
    const indexedDbCache = await readIndexedDbCache()
    if (indexedDbCache) return indexedDbCache
    if (legacyCache.sources.length || legacyCache.items.length || legacyCache.homeSections.length) {
      await writeIndexedDbCache(legacyCache)
      window.localStorage.removeItem(LIBRARY_CACHE_KEY)
    }
  } catch {
    // Older WebView runtimes and private profiles can disable IndexedDB.
  }
  return legacyCache
}

async function savePersistentCache(cache: LibraryCache): Promise<void> {
  try {
    await writeIndexedDbCache(cache)
    window.localStorage.removeItem(LIBRARY_CACHE_KEY)
  } catch {
    // Retain the compact localStorage writer as a compatibility fallback.
    saveCache(cache)
  }
}

function saveHiddenMediaKeys(keys: Set<string>): void {
  window.localStorage.setItem(HIDDEN_MEDIA_KEY, JSON.stringify([...keys]))
}

const CACHE_WRITE_ATTEMPTS: CacheWriteAttempt[] = [
  { compactItem: compactItemForCache, includeHomeSections: true },
  { compactItem: minimalItemForCache, includeHomeSections: true },
  { compactItem: tinyItemForCache, includeHomeSections: true },
  { compactItem: flatTinyItemForCache, includeHomeSections: false }
]

function saveCache(cache: LibraryCache): void {
  // Construct fallbacks only after the previous payload is rejected. Building
  // all four variants up front briefly retained four deep item trees.
  for (const attempt of CACHE_WRITE_ATTEMPTS) {
    const payload: LibraryCache = {
      version: 1,
      sources: cache.sources,
      items: cache.items.map(attempt.compactItem),
      homeSections: attempt.includeHomeSections ? cache.homeSections : []
    }
    try {
      window.localStorage.setItem(LIBRARY_CACHE_KEY, JSON.stringify(payload))
      return
    } catch {
      // Retry with a smaller payload below; keep in-memory data usable if storage is full.
    }
  }
}

function createCacheWriter(readCache: () => LibraryCache): () => void {
  let dirty = false
  let writeTimer: number | undefined
  let writeChain = Promise.resolve()

  const flush = (): void => {
    if (!dirty) return
    dirty = false
    writeTimer = undefined
    const snapshot = readCache()
    writeChain = writeChain.then(() => savePersistentCache(snapshot))
  }

  const schedule = (): void => {
    dirty = true
    if (writeTimer !== undefined) return
    writeTimer = window.setTimeout(flush, LIBRARY_CACHE_WRITE_DELAY_MS)
  }

  window.addEventListener('pagehide', () => {
    if (writeTimer !== undefined) {
      window.clearTimeout(writeTimer)
      writeTimer = undefined
    }
    flush()
  })

  return schedule
}

export function createEmptyLibraryClient(): MediaLibraryClient {
  const legacyCache = loadCache()
  let sources: LibrarySource[] = legacyCache.sources
  let items: MediaItem[] = legacyCache.items
  let homeSections: LibraryHomeSection[] = legacyCache.homeSections
  const hiddenMediaKeys = loadHiddenMediaKeys()
  const isHidden = (item: MediaItem): boolean => hiddenMediaKeys.size > 0 && hiddenIdentityKeys(item).some((key) => hiddenMediaKeys.has(key))
  items = items.filter((item) => !isHidden(item))
  const hydration = loadPersistentCache(legacyCache).then((cached) => {
    sources = cached.sources
    items = cached.items.filter((item) => !isHidden(item))
    homeSections = cached.homeSections
  })
  const scheduleCacheWrite = createCacheWriter(() => ({ version: 1, sources, items, homeSections }))
  void navigator.storage?.persist?.().catch(() => false)

  return {
    async listSources() {
      await hydration
      return [...sources]
    },

    async listAllItems() {
      await hydration
      return items.slice()
    },

    async listItems(query) {
      await hydration
      const includesUserCollections = query.navKey === 'favorites' || query.navKey === 'playlist'
      const queryItems = query.navKey.startsWith('source:') || includesUserCollections
        ? items
        : localLibraryItems(items, sources)
      const scoped = filterByLibraryView(filterByNav(queryItems, query.navKey), homeSections, query.libraryViewId)
      const search = query.search.trim().toLowerCase()
      const filtered = filterByMediaFilter(search ? scoped.filter(item => matchesSearch(item, search)) : scoped, query.filterKey)
      const filteredItems = filterByView(search ? searchCards(filtered, queryItems) : filtered, query.view)
      return (query.navKey === 'continue' || query.filterKey === 'inProgress') && query.sortKey === 'recent'
        ? sortContinueWatchingItems(filteredItems)
        : sortItems(filteredItems, query.sortKey, query.sortOrder)
    },

    async listHomeSections(sourceId) {
      await hydration
      const rows = sourceId
        ? homeSections.filter((section) => section.sourceId === sourceId)
        : homeSections
      return rows.map((section) => ({
        ...section,
        libraryViewId: sectionViewId(section),
        cards: section.cards.filter((card) => !card.itemId || !hiddenMediaKeys.has(`${section.sourceId}|id:${card.itemId}`))
      }))
    },

    async getContinueWatching() {
      await hydration
      return sortContinueWatchingItems(
        items.filter((item) => item.continueWatching || (item.progress > 0 && item.progress < 1))
      )
    },

    async saveSourceDraft(draft) {
      await hydration
      const existingIndex = sources.findIndex((source) => source.kind === draft.kind && source.name === draft.name)
      const source: LibrarySource = {
        id: existingIndex >= 0 ? sources[existingIndex].id : sourceIdFromName(draft.name),
        name: draft.name.trim() || 'Emby',
        kind: draft.kind,
        status: 'draft',
        itemCount: 0,
        location: draft.location.trim()
      }
      if (existingIndex >= 0) {
        sources = sources.map((candidate, index) => index === existingIndex ? source : candidate)
      } else {
        sources = [source, ...sources]
      }
      scheduleCacheWrite()
      return source
    },

    async updateItem(item) {
      await hydration
      // Keep hidden items out at every write boundary, including metadata edits.
      items = isHidden(item)
        ? items.filter((candidate) => candidate.id !== item.id)
        : items.map((candidate) => candidate.id === item.id ? item : candidate)
      scheduleCacheWrite()
    },

    async removeItem(itemId) {
      await hydration
      items = items.filter((candidate) => candidate.id !== itemId)
      scheduleCacheWrite()
    },

    async hideItem(item) {
      await hydration
      hiddenIdentityKeys(item).forEach((key) => hiddenMediaKeys.add(key))
      for (const version of item.versions ?? []) {
        hiddenIdentityKeys(version).forEach((key) => hiddenMediaKeys.add(key))
      }
      saveHiddenMediaKeys(hiddenMediaKeys)
      items = items.filter((candidate) => !isHidden(candidate))
      scheduleCacheWrite()
    },

    async removeSource(sourceId) {
      await hydration
      sources = sources.filter((source) => source.id !== sourceId)
      items = items.filter((item) => item.sourceId !== sourceId)
      homeSections = homeSections.filter((section) => section.sourceId !== sourceId)
      scheduleCacheWrite()
    },

    async upsertSourceItems(source, sourceItems, sourceHomeSections = []) {
      await hydration
      const existingIndex = sources.findIndex((candidate) => candidate.id === source.id)
      sources = existingIndex >= 0
        ? sources.map((candidate, index) => index === existingIndex ? source : candidate)
        : [source, ...sources]
      items = [
        ...items.filter((item) => item.sourceId !== source.id),
        ...sourceItems.map((item) => ({ ...item, sourceId: source.id })).filter((item) => !isHidden(item))
      ]
      homeSections = [
        ...homeSections.filter((section) => section.sourceId !== source.id),
        ...sourceHomeSections
      ]
      scheduleCacheWrite()
    }
  }
}
