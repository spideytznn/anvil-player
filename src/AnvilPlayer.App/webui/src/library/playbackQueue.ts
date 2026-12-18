import type { MediaItem } from '../manager/types'
import type { PlaybackQueue } from '../nativeBridge'

// Only labels and indices cross windows. The library resolves the actual
// stream, credentials and playback report when the user picks an episode.
export function createPlaybackQueue(parent: MediaItem, item: MediaItem, path: string, providerId = item.providerItemId ?? item.id) {
  const episodes = parent.seasons?.length
    ? parent.seasons.flatMap((season) => season.episodes)
    : parent.episodes ?? []
  const playable = episodes.flatMap((episode) => episode.item ? [{ ...episode, item: episode.item }] : [])
  let current = playable.findIndex((row) => row.id === providerId || row.item.id === providerId ||
    row.item.providerItemId === providerId || row.item.versions?.some((version) => version.id === providerId))
  if (current < 0 && item.path) current = playable.findIndex((row) => row.item.path === item.path)
  const queue: PlaybackQueue = {
    id: window.crypto.randomUUID?.() ?? `queue-${Date.now()}`,
    title: current >= 0 || parent.id === item.id ? parent.title : item.title,
    current,
    episodes: current >= 0 ? playable.map(({ index, title, duration }) => ({ index, title, duration })) : []
  }
  return { path, queue, parent, playable }
}
