import test from 'node:test'
import assert from 'node:assert/strict'
import { Config, createSearchAggregator } from '../index.mjs'

const request = { query: 'sample' }
const result = (...urls) => ({ sources: urls.map(url => ({ url })), truncated: false })
const backend = search => ({ available: () => true, search })
const fanout = providers => createSearchAggregator(providers, { searchStrategy: 'fanout', fanoutTimeoutMs: 50 })

test('fanout starts all backends and interleaves by configuration, not completion order', async () => {
  const first = Promise.withResolvers()
  const calls = []
  const providers = [
    backend(() => { calls.push(1); return first.promise }),
    backend(() => { calls.push(2); return result('https://b/', 'https://a/page') }),
    backend(() => { calls.push(3); return result('https://A', 'https://c/') }),
  ]
  const pending = fanout(providers).search({ ...request, maxResults: 4 })
  assert.deepEqual(calls, [1, 2, 3])
  first.resolve(result('https://a/', 'https://a/Page'))
  assert.deepEqual(await pending, { ...result('https://a/', 'https://b/', 'https://a/Page', 'https://a/page'), truncated: true })
})

test('fanout respects permissions and tolerates failed or empty providers', async () => {
  let calls = 0
  const skip = backend(() => { calls++ })
  const search = fanout([
    { ...skip, enabled: false }, { ...skip, useSearch: false }, { ...skip, available: () => false },
    backend(() => { throw Error('offline') }), backend(() => result()), backend(() => result('https://ok/')),
  ])
  assert.deepEqual(await search.search(request), result('https://ok/'))
  assert.equal(calls, 0)
})

test('fanout bounds uncooperative requests and aborts slow backends', async () => {
  let slowSignal
  const slow = backend((_, signal) => { slowSignal = signal; return new Promise(() => {}) })
  assert.deepEqual(await fanout([slow, backend(() => result('https://ok/'))]).search(request), result('https://ok/'))
  assert.ok(slowSignal.aborted)
  await assert.rejects(fanout([slow]).search(request), { code: 'WEB_PROVIDER_ERROR' })
})

test('caller cancellation wins over partial results and prevents pre-aborted calls', async () => {
  const controller = new AbortController()
  const signals = []
  const search = fanout([backend((_, s) => { signals.push(s); return result('https://ok/') }), backend(() => new Promise(() => {}))])
  const pending = search.search(request, controller.signal)
  controller.abort()
  await assert.rejects(pending, { code: 'WEB_ABORTED' })
  await assert.rejects(search.search(request, controller.signal), { code: 'WEB_ABORTED' })
  assert.equal(signals.length, 1)
  assert.ok(signals[0].aborted)
})

test('all failures preserve first configured error; no eligible backend is unavailable', async () => {
  const error = new Error('first')
  await assert.rejects(fanout([backend(() => { throw error }), backend(() => { throw Error('second') })]).search(request), e => e === error)
  await assert.rejects(fanout([]).search(request), { code: 'WEB_PROVIDER_UNAVAILABLE' })
})

test('live aggregation limit and deduplication respect smaller caller limits', async () => {
  let dedup = false
  const options = { searchStrategy: 'fanout', fanoutMaxResults: { get: () => 2 }, fanoutDeduplicate: { get: () => dedup } }
  const live = createSearchAggregator([backend(() => result('a', 'a', 'b', 'c'))], options)
  assert.deepEqual(await live.search(request), { ...result('a', 'a'), truncated: true })
  dedup = true
  assert.deepEqual(await live.search({ ...request, maxResults: 30 }), { ...result('a', 'b'), truncated: true })
  assert.deepEqual(await live.search({ ...request, maxResults: 1 }), { ...result('a'), truncated: true })
})

test('schema defaults to fallback and accepts fanout', () => {
  assert.equal(Config({}).searchStrategy.get(), 'fallback')
  assert.equal(Config({ searchStrategy: 'fanout' }).searchStrategy.get(), 'fanout')
})
