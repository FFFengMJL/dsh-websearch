import test from 'node:test'
import assert from 'node:assert/strict'
import { Config, createProvider, createProviderHandler, PROVIDER_CAPABILITIES, PROVIDER_TYPES } from '../index.mjs'

const defaults = {
  exa: { search: 'https://api.exa.ai/search', fetch: 'https://api.exa.ai/contents' },
  deepseek: { search: 'https://api.deepseek.com/v1/tools/search', fetch: 'https://api.deepseek.com/v1/tools/fetch' },
  openai: { search: 'https://api.openai.com/v1/responses' },
  jina: { search: 'https://s.jina.ai', fetch: 'https://r.jina.ai' },
  perplexity: { search: 'https://api.perplexity.ai/v1/agent' },
  tavily: { search: 'https://api.tavily.com/search', fetch: 'https://api.tavily.com/extract' },
  firecrawl: { search: 'https://api.firecrawl.dev/v2/search', fetch: 'https://api.firecrawl.dev/v2/scrape' },
  brave: { search: 'https://api.search.brave.com/res/v1/web/search' },
  serper: { search: 'https://google.serper.dev/search' },
}
const custom = { search: 'https://gateway.example/query', fetch: 'http://127.0.0.1:8080/read' }
const provider = { id: 'h-api01', type: 'deepseek', apiKey: 'mock', enabled: true }

function fixture(providers = []) {
  const state = { providers, writes: 0, keys: 0 }
  const handler = createProviderHandler({
    describe: () => [{ ns: 'dsh-websearch', value: state }],
    update: async (_, patch) => { state.writes++; state.providers = patch.providers },
  }, { set: async () => { state.keys++ } })
  const call = async body => {
    const response = { writeHead(status) { this.status = status }, end(raw) { this.data = JSON.parse(raw) } }
    await handler({
      method: body ? 'POST' : 'GET', url: body ? '/__ws/providers' : '/__ws/state',
      headers: { 'content-type': 'application/json' },
      async *[Symbol.asyncIterator]() { if (body) yield Buffer.from(JSON.stringify(body)) },
    }, response)
    return response
  }
  return { call, state }
}

async function routes(config) {
  const requests = []
  const client = createProvider(config, undefined, { fetchFn: async url => {
    requests.push(String(url))
    return { ok: false, status: 401, text: async () => '' }
  } })
  await assert.rejects(client.search({ query: 'a b' }))
  if (PROVIDER_CAPABILITIES[config.type].fetch) await assert.rejects(client.fetch({ url: 'https://example.com/p' }))
  if (config.type === 'brave') requests[0] = requests[0].split('?')[0]
  if (config.type === 'jina') {
    assert.ok(requests[0].endsWith('/a%20b'))
    assert.ok(requests[1].endsWith('/https://example.com/p'))
    requests[0] = requests[0].slice(0, -'/a%20b'.length)
    requests[1] = requests[1].slice(0, -'/https://example.com/p'.length)
  }
  return requests
}

for (const type of PROVIDER_TYPES) {
  test(`${type}: route each capability to its full URL and restore defaults`, async () => {
    const { call, state } = fixture()
    const endpoints = defaults[type].fetch ? custom : { search: custom.search }
    const response = await call({ action: 'add', draft: { type, apiKey: 'mock', endpoints }, confirmEndpoints: true })
    assert.equal(response.status, 200)
    const { data } = await call()
    assert.deepEqual(data.defaultEndpointsByType, defaults)
    assert.deepEqual(data.providers[0].defaultEndpoints, defaults[type])
    assert.equal(data.providers[0].endpoints.search, custom.search)
    const [stored] = Config({ providers: state.providers }).providers.get()
    assert.deepEqual(await routes({ ...stored, apiKey: 'mock' }), Object.values(endpoints))
    const blank = { search: '', fetch: '' }
    assert.equal((await call({ action: 'save', index: 0, draft: { endpoints: blank } })).status, 200)
    assert.deepEqual(await routes({ ...state.providers[0], apiKey: 'mock' }), Object.values(defaults[type]))
  })
}

test('reject unsafe URLs and unconfirmed changes before storing any keys', async () => {
  const { call, state } = fixture([provider])
  for (const action of ['add', 'save']) {
    for (const search of ['http://external.example', 'file:///tmp', 'https://name:password@host/', 'https://host/?token=x', 'https://host/#x', 'https://host/?', 'https://host/#', 'http://127.0.0.1.example/', 'https://bad host', 42]) {
      const response = await call({ action, index: 0, draft: { apiKey: 'mock', endpoints: { search } }, confirmEndpoints: true })
      assert.equal(response.status, 400, String(search))
      assert.equal(response.data.code, 'invalid-endpoint')
    }
    const response = await call({ action, index: 0, draft: { apiKey: 'mock', endpoints: custom }, confirmEndpoints: 'true' })
    assert.equal(response.status, 400)
    assert.equal(response.data.code, 'confirm-endpoints')
  }
  assert.equal(state.keys, 0)
  assert.equal(state.writes, 0)
})

test('unchanged endpoints need no confirmation; older clients preserve overrides', async () => {
  const { call, state } = fixture([{ ...provider, endpoints: custom }])
  for (const draft of [{ desc: 'rename' }, { endpoints: custom }]) {
    assert.equal((await call({ action: 'save', index: 0, draft })).status, 200)
    assert.deepEqual(state.providers[0].endpoints, custom)
  }
  for (const search of ['http://localhost:8080/q', 'http://[::1]:8080/q']) {
    assert.equal((await call({ action: 'save', index: 0, draft: { endpoints: { search } }, confirmEndpoints: true })).status, 200)
    assert.equal(state.providers[0].endpoints.search, search)
    assert.equal(state.providers[0].endpoints.fetch, custom.fetch)
  }
})

test('state never echoes credential-bearing legacy URLs; safe legacy routes still work', async () => {
  const { call } = fixture([{ ...provider, endpoints: { search: 'https://secret@host/', fetch: 'https://host/?key=secret' } }])
  assert.doesNotMatch(JSON.stringify((await call()).data.providers), /secret/)
  assert.deepEqual(await routes({ ...provider, type: 'exa', endpoints: { contents: custom.fetch } }), [defaults.exa.search, custom.fetch])
  assert.deepEqual(await routes({ ...provider, baseUrl: 'https://gateway.example/v1/tools/' }), ['https://gateway.example/v1/tools/search', defaults.deepseek.fetch])
})
