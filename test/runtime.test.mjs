import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { WebRuntime } from '@deepseek-ai/dsh-web'

// The counter directory is resolved on import. Keep it out of the user's profile.
process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'websearch-runtime-'))
const plugin = await import('../index.mjs')

test('Cordis mounts the plugin, DSH routes search and fetch, and disposal unregisters both', async t => {
  const ctx = new Context()
  const id = 'dsh-websearch'
  const url = 'https://example.org/page'
  const value = { providers: [{ id: 'sample1', type: 'exa' }] }
  const routes = new Map()
  ctx.provide('settings', {
    configure: () => () => {},
    describe: () => [{ ns: id, value }],
    update: (_, patch) => Object.assign(value, patch),
  })
  ctx.provide('connection', { fetch: { register(route) {
    routes.set(route.path, route.fetch)
    return () => routes.delete(route.path)
  } } })
  const runtime = ctx.plugin(WebRuntime, { searchProvider: id, fetchProvider: id })
  t.after(() => runtime.dispose())
  const instance = ctx.plugin(plugin)
  await new Promise(setImmediate)
  const web = ctx.web
  assert.equal(web.listProviders().search[0]?.id, id)
  assert.equal(web.listProviders().fetch[0]?.id, id)
  ctx.provide('credentials', { resolve: async () => ({ value: 'fixture' }), describe: async () => ({ configured: true }) })
  await new Promise(setImmediate)
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    assert.equal(init.headers['x-api-key'], 'fixture')
    return Response.json({ results: [{ url, title: 'Example', text: 'Page content' }] })
  })
  const state = await routes.get('/api/websearch/state')(new Request('https://example.org/api/websearch/state'))
  assert.equal(state.status, 200)
  assert.equal((await state.json()).providers[0].id, 'sample1')
  assert.equal((await web.search({ query: 'example' })).sources[0].url, url)
  assert.equal((await web.fetch({ url })).body.content, 'Page content')
  await instance.dispose()
  await new Promise(setImmediate)
  assert.deepEqual(web.listProviders(), { search: [], fetch: [] })
  assert.equal(routes.size, 0)
})
