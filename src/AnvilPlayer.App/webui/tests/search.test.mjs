import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }
})
after(() => server.close())
const { searchEmbyLibrary, listEmbyLibraryView } = await server.ssrLoadModule('/src/manager/embyClient.ts')
const { defaultFilters, applyLibraryFilters, libraryFacets, embyCatalogParams } = await server.ssrLoadModule('/src/manager/libraryFilters.ts')
const { buildLocalFolderLibrary } = await server.ssrLoadModule('/src/manager/localFolderLibrary.ts')
const { createEmptyLibraryClient, filterByView } = await server.ssrLoadModule('/src/manager/mediaLibraryClient.ts')

const session = { serverId: 'test', userId: 'u', apiBaseUrl: 'https://test.invalid', accessToken: 'test' }
const episode = {
  Type: 'Episode', Id: 'e1', SeriesId: 'a', SeriesName: '远岸', Name: '灯塔',
  SeriesPrimaryImageTag: 'poster', Path: '/episode.mkv', ParentIndexNumber: 1
}

test('Emby groups before limiting, prefers series metadata and keeps distinct ids', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams
    calls.push(params)
    const series = { Id: 'a', Name: '远岸', Type: 'Series', ProductionYear: 2020 }
    return Response.json({ Items: params.get('IncludeItemTypes') === 'Episode'
      ? [episode, { ...episode, Id: 'e2', ParentIndexNumber: 2 }]
      : [episode, series, { ...series, Id: 'b' }, { Type: 'Movie', Id: 'film', Name: '远岸' }, { Type: 'BoxSet', Id: 'box' }]
    })
  })
  const rows = await searchEmbyLibrary(session, '远岸', { libraryViewId: 'scope', limit: 4 })
  assert.equal(calls.length, 2)
  assert.ok(calls.every(params => params.get('ParentId') === 'scope'))
  assert.equal(rows.length, 4)
  assert.deepEqual(filterByView(rows, 'series').map(item => item.id), ['a', 'b'])
  assert.equal(rows.find(item => item.id === 'a').year, 2020)
  assert.deepEqual(filterByView(rows, 'movies').map(item => item.id), ['film'])
  assert.deepEqual(filterByView(rows, 'folders').map(item => item.id), ['box'])
})

test('episode-only matches link to the show without carrying a file or episode id', async t => {
  t.mock.method(globalThis, 'fetch', async url => Response.json({
    Items: new URL(url).searchParams.get('IncludeItemTypes') === 'Episode' ? [episode] : []
  }))
  const rows = await searchEmbyLibrary(session, '灯塔')
  assert.equal(rows.length, 1)
  const [show] = rows
  assert.deepEqual([show.type, show.id, show.title], ['series', 'a', '远岸'])
  assert.match(show.poster, /Items\/a\/Images\/Primary/)
  assert.equal(show.path, undefined)
  assert.equal(show.seriesId, undefined)
})

test('an unsupported episode query does not hide top-level hits', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (new URL(url).searchParams.get('IncludeItemTypes') === 'Episode') return new Response('', { status: 400 })
    return Response.json({ Items: [{ Id: 'a', Type: 'Series', Name: '远岸' }] })
  })
  const rows = await searchEmbyLibrary(session, '远岸')
  assert.deepEqual(rows.map(item => item.id), ['a'])
})

test('an exact series title excludes incidental episode hits even if the server reports zero', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams
    calls.push(params)
    const series = { Type: 'Series', Name: '远岸', Id: 'a', ProviderIds: { Tmdb: '123' }, ChildCount: 1 }
    const items = params.get('IncludeItemTypes') === 'Episode'
      ? [episode, { ...episode, Id: 'e2', SeriesId: 'unrelated' }]
      : [series, { ...series, Id: 'b', ChildCount: 3 }, { Type: 'Movie', Name: '远岸', Id: 'movie' }]
    return Response.json({ Items: items, TotalRecordCount: 0 })
  })
  const window = {}
  const hits = await searchEmbyLibrary(session, '远岸', { window })
  assert.deepEqual(hits.map(item => item.id), ['movie', 'b'])
  assert.equal(calls.length, 2)
  assert.equal(window.episodes, null)
})

test('large catalogs apply remote constraints and advance only on demand', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams
    requests.push(params)
    const start = Number(params.get('StartIndex'))
    const items = Array.from({ length: Math.min(200, 448 - start) }, (_, i) => ({ Type: 'Movie', Id: String(start + i) }))
    return Response.json({ Items: items, TotalRecordCount: 448 })
  })
  const catalogParams = embyCatalogParams({
    ...defaultFilters, sort: 'rating', minRating: 8, decades: [2010], genres: ['Drama', 'Action']
  }, 'movies')
  const options = { window: {}, catalogParams }
  assert.equal((await listEmbyLibraryView(session, options)).length, 200)
  assert.equal(requests.length, 1)
  assert.equal(options.window.titles.total, 448)
  assert.equal(requests[0].get('SortBy'), 'CommunityRating')
  assert.equal(requests[0].get('MinCommunityRating'), '8')
  assert.equal(requests[0].get('Genres'), 'Drama|Action')
  assert.equal(requests[0].get('Years').split(',').length, 10)
  assert.equal((await listEmbyLibraryView(session, options))[0].id, '200')
  assert.equal((await listEmbyLibraryView(session, options)).length, 48)
  assert.equal(options.window.titles, null)
  assert.equal(requests.length, 3)
})

test('episode-only search fetches missing parent metadata once for filtering', async t => {
  const batches = []
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams
    if (params.has('Ids')) {
      batches.push(params.get('Ids'))
      return Response.json({ Items: [{ Type: 'Series', Id: 'a', Name: '远岸', Genres: ['剧情'],
        UserData: { IsFavorite: true }, ProductionYear: 2024, CommunityRating: 8.9 }] })
    }
    return Response.json({ Items: params.get('IncludeItemTypes') === 'Episode'
      ? [episode, { ...episode, Id: 'e2' }, { ...episode, Id: 'e3', SeriesId: 'b' }] : [] })
  })
  const rows = await searchEmbyLibrary(session, '灯塔')
  assert.deepEqual(batches, ['a,b'])
  assert.equal(rows.length, 2)
  const filtered = applyLibraryFilters(rows, { ...defaultFilters, minRating: 8, favorite: true, genres: ['剧情'] })
  assert.deepEqual(filtered.map(item => item.id), ['a'])
})

function cachedLibrary(t, sources, items) {
  const cache = JSON.stringify({ sources, items, homeSections: [] })
  globalThis.window = {
    localStorage: { getItem: key => key === 'anvil-player.library.cache.v1' ? cache : null },
    addEventListener() {}
  }
  t.after(() => { delete globalThis.window })
  return createEmptyLibraryClient()
}

test('Emby searches beyond the first page and stops on a repeated page', async t => {
  const starts = []
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams
    if (params.get('IncludeItemTypes') === 'Episode') return Response.json({ Items: [] })
    const start = Number(params.get('StartIndex'))
    starts.push(start)
    return Response.json({
      Items: [{ Id: start ? 'late' : 'early', Type: 'Movie', CommunityRating: start ? 9 : 6 }],
      TotalRecordCount: 3
    })
  })
  const hits = await searchEmbyLibrary(session, 'test')
  assert.deepEqual(starts, [0, 1, 2])
  assert.deepEqual(applyLibraryFilters(hits, { ...defaultFilters, minRating: 8 }).map(row => row.id), ['late'])
  assert.equal((await listEmbyLibraryView(session, {})).length, 2)
})

const media = [
  { title: 'Movie 10', year: 2019, rating: 8.1, runtime: '1h 20m', country: 'FR / CN', genres: ['Drama'], quality: '1080p',
    progress: 0.4, favorite: true, fileSizeBytes: 200, lastPlayedAt: 300, dateCreated: 100 },
  { title: 'Movie 2', year: 2022, rating: 8.9, runtime: '2h', country: 'US', genres: ['Action'], quality: '4K HDR',
    watched: true, progress: 0, fileSizeBytes: 100, lastPlayedAt: 200, dateCreated: 150 },
  { title: 'Unknown', year: 0, rating: 0, runtime: '12 集', country: '', genres: [], quality: '', progress: 0 }
]

test('combine options across facets, include any selected genre, and preserve the original rows', () => {
  const filters = { ...defaultFilters, favorite: true, watch: 'inProgress', minRating: 8, decades: [2010],
    resolutions: [1080, 2160], genres: ['Action', 'Drama'], countries: ['CN'] }
  assert.deepEqual(applyLibraryFilters(media, filters), [media[0]])
  assert.deepEqual(applyLibraryFilters(media, { ...filters, countries: ['US'] }), [])
  assert.deepEqual(applyLibraryFilters(media, { ...defaultFilters, watch: 'unwatched' }), [media[2]])
  assert.equal(applyLibraryFilters(media, defaultFilters), media)
  const show = { ...media[2], type: 'series', seasons: [{ episodes: [{ item: media[1] }] }] }
  assert.deepEqual(libraryFacets([...media, show]).resolutions, [2160, 1080])
  assert.deepEqual(applyLibraryFilters([show], { ...defaultFilters, resolutions: [2160] }), [show])
})

test('numeric titles, both sort directions, and unknown metadata last', () => {
  const sortBy = (sort, order) => applyLibraryFilters(media, { ...defaultFilters, sort, order })
  assert.deepEqual(sortBy('title', 'ascending'), [media[1], media[0], media[2]])
  for (const sort of ['year', 'added', 'rating', 'duration', 'resolution', 'size', 'played']) {
    const ascending = sortBy(sort, 'ascending')
    const descending = sortBy(sort, 'descending')
    assert.equal(ascending.at(-1), media[2])
    assert.equal(descending.at(-1), media[2])
    assert.equal(ascending[0], descending[1])
    assert.equal(descending[0], ['size', 'played'].includes(sort) ? media[0] : media[1])
  }
  assert.deepEqual(sortBy('progress', 'descending'), [media[1], media[0], media[2]])
  assert.equal(media[0].title, 'Movie 10')
})

test('cached episodes group per source, including a missing parent, without changing resume rows', async t => {
  const sources = ['one', 'two'].map(id => ({ id, kind: 'Emby' }))
  const items = sources.flatMap(source => ['e1', 'e2'].map(id => ({
    id, sourceId: source.id, seriesId: 'a', type: 'movie', title: '远岸 - S1:E1 - 灯塔',
    originalTitle: '', genres: [], favorite: true, continueWatching: true
  })))
  items.push({ sourceId: 'one', id: 'a', type: 'series', title: '远岸', year: 2020, genres: [] })
  const client = cachedLibrary(t, sources, items)
  const query = { navKey: 'favorites', view: 'series', search: '灯塔', sortKey: 'title' }
  const results = await client.listItems(query)
  assert.equal(results.length, 2)
  assert.equal(results.find(item => item.sourceId === 'one').year, 2020)
  assert.equal(results.find(item => item.sourceId === 'two').title, '远岸')
  assert.equal((await client.listItems({ ...query, view: 'movies' })).length, 0)
  assert.equal((await client.getContinueWatching()).length, 4)
})

for (const kind of ['Local', 'SMB', 'WebDAV']) {
  test(`${kind} searches both seasons and retains the matching film`, async t => {
    const { source, items } = buildLocalFolderLibrary({
      folder: { name: 'Media', path: 'D:/Media' },
      items: ['远岸.S01E01.mkv', '远岸.S02E01.灯塔.mkv', '远岸.2024.mkv']
        .map(name => ({ name, path: 'D:/Media/' + name }))
    }, { kind })
    const client = cachedLibrary(t, [source], items)
    const query = { navKey: 'source:' + source.id, view: 'home', search: '远岸', sortKey: 'title' }
    assert.equal((await client.listItems(query)).length, 2)
    const shows = await client.listItems({ ...query, view: 'series', search: '灯塔' })
    assert.equal(shows.length, 1)
    assert.equal(shows[0].seasons.length, 2)
  })
}
