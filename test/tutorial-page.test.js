import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClient } from './learning-helpers.mjs'

test('only allowlisted, unchanged citations may cross the tutorial boundary', async () => {
  const client = loadClient()
  const course = { id: 'ml', materials: [{ id: 'intro' }] }
  const range = { materialId: 'intro', startLine: 1, endLine: 2 }
  const response = { ...range, totalLines: 2, sha256: 'a'.repeat(64), stale: false, text: 'PRIVATE' }
  const ref = { courseId: 'ml', ...range, sha256: response.sha256 }
  let calls = 0
  const check = (input, changes = {}) => client.call('tutorialCitation', course, input, async (action, body) => {
    calls++
    assert.equal(action, 'citation')
    assert.deepEqual(JSON.parse(JSON.stringify(body)), { courseId: 'ml', ...range })
    return { ...response, ...changes }
  })
  for (const delta of [{ courseId: 'wrong' }, { materialId: 'bad' }, { startLine: 0 }, { endLine: 201 }]) {
    assert.equal(await check({ ...ref, ...delta }), null)
  }
  assert.equal(calls, 0)
  assert.deepEqual(JSON.parse(JSON.stringify(await check(range))), ref)
  assert.deepEqual(JSON.parse(JSON.stringify(await check(ref))), ref)
  for (const delta of [{ stale: true }, { sha256: 'b'.repeat(64) }, { totalLines: 1 }, { endLine: 1 }]) {
    assert.equal(await check(ref, delta), null)
  }
})

test('course Quiz binds its target to the current catalogue, identity and question version', () => {
  const client = loadClient()
  const course = { id: 'math', deckIds: ['a'] }
  const question = { id: 'q1', prompt: 'original', options: ['A', 'B'], answer: 0 }
  const deck = { id: 'a', courseId: 'math', questions: [question] }
  const data = { courses: [course], decks: [deck], errors: [] }
  const target = { deckId: 'a', questionId: 'q1', version: client.call('questionVersion', question) }
  const check = (changes = {}) => client.callJson('quizCourseSnapshot', { ...data, ...changes }, course, target)
  assert.deepEqual(check().decks, [deck])
  for (const delta of [{ courses: [] }, { courses: [{ ...course, deckIds: [] }] },
    { decks: [{ ...deck, courseId: 'other' }] }, { decks: [{ ...deck, questions: [] }] },
    { decks: [{ ...deck, questions: [{ ...question, prompt: 'replacement' }] }] }]) {
    assert.equal(check(delta), null)
  }
})

test('another tab deleting, cancelling or updating a saved session revokes stale previews', () => {
  const client = loadClient()
  const session = { courseId: 'os', sessionId: 't1', revision: 2 }
  const check = sessions => client.call('tutorialStillCurrent', session, { ok: true, sessions })
  assert.equal(check([session]), true)
  assert.equal(check([]), false)
  assert.equal(check([{ ...session, revision: 3 }]), false)
  assert.equal(check([{ ...session, sessionId: 't2' }]), false)
})
