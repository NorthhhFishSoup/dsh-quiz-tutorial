import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClient, HISTORY_KEY } from './learning-helpers.mjs'

test('history writes use the same queue, including clear and feedback', async () => {
  const client = loadClient()
  let tail = Promise.resolve()
  const locks = {
    request(key, work) {
      assert.equal(key, HISTORY_KEY)
      tail = tail.then(work)
      return tail
    },
  }
  const run = callback => client.call('quizHistoryWrite', callback, result => result, locks)
  let history = ''
  const write = async value => {
    const before = history
    await Promise.resolve()
    history = before + value
  }
  await Promise.all([run(() => write('1')), run(() => write('2'))])
  assert.equal(history, '12')
})

test('denied locks fail closed, missing API preserves synchronous writes', async () => {
  const client = loadClient()
  let count = 0
  for (const request of [() => Promise.reject(new Error()), () => { throw new Error() }]) {
    const result = await client.call('quizHistoryWrite', () => ++count, undefined, { request })
    assert.equal(result.code, 'unavailable')
  }
  assert.equal(count, 0)
  assert.equal(client.call('quizHistoryWrite', () => ++count, undefined, null), 1)
})
