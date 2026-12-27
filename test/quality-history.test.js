import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DAY, HISTORY_KEY, HISTORY_BACKUP_KEY, NOW, deepFreeze, loadClient,
  makeAttempt, memoryStorage, sampleDeck, sampleQuestion,
} from './learning-helpers.mjs'

const { callJson } = loadClient()
const question = deepFreeze(sampleQuestion({ knowledgeIds: ['gd.convergence'] }))
const deck = deepFreeze(sampleDeck({ questions: [question] }))
const version = callJson('questionVersion', question)
const submit = (memory, input = {}, options = {}) => callJson('appendQualityFeedback', {
  deck, question, rating: 'clear', id: 'new', timestamp: NOW, ...input,
}, { storage: memory.storage, ...options })
const attempt = id => callJson('toQuizAttemptEvent', makeAttempt({ id }))
const feedback = id => ({
  id, schemaVersion: 1, source: 'quiz', type: 'quiz.quality', timestamp: NOW - DAY,
  subject: deck.subject, knowledgeIds: question.knowledgeIds,
  payload: { deckId: deck.id, questionId: question.id, questionVersion: version, rating: 'unclear' },
})
const seeded = events => memoryStorage({
  initial: { [HISTORY_KEY]: JSON.stringify({ schemaVersion: 2, events }) },
})
const ids = result => result.events.map(event => event.id)
const read = memory => callJson('readHistory', memory.storage)

test('quality v1 is a closed, versioned rating with no prompt, option or attempt projection', () => {
  const memory = memoryStorage()
  for (const rating of ['clear', 'unclear', 'incorrect', 'ambiguous', 'reset']) {
    const result = submit(memory, { rating, id: rating })
    assert.equal(result.ok, true)
    const event = result.events.at(-1)
    const expected = feedback(rating)
    expected.timestamp = NOW
    expected.payload.rating = rating
    assert.deepEqual(event, expected)
    assert.deepEqual(callJson('qualityFeedbackFromEvent', event), {
      id: rating, timestamp: NOW, subject: deck.subject, knowledgeIds: question.knowledgeIds, ...expected.payload,
    })
    assert.equal(callJson('quizAttemptFromEvent', event), null)
    assert.deepEqual(result.attempts, [])
  }
  const before = read(memory)
  assert.equal(before.unrecognizedEvents, 0)
  assert.equal(before.invalidQuizEvents, 0)
  assert.deepEqual(before.attempts, [])
  assert.deepEqual(callJson('attemptsFromEvents', before.events), [])
  const generated = callJson('appendQualityFeedback', { deck, question, rating: 'clear' }, { storage: memory.storage })
  assert.ok(generated.events.at(-1).id)
  assert.ok(Number.isSafeInteger(generated.events.at(-1).timestamp))
  const duplicate = submit(memory, { id: 'clear', rating: 'incorrect' })
  assert.equal(duplicate.duplicate, true)
  assert.deepEqual(duplicate.events, generated.events)
})

test('malformed known feedback is quarantined, while future versions and other sources remain opaque', () => {
  const base = feedback('base')
  const invalid = [
    { extra: true }, { subject: ' OS' }, { knowledgeIds: ['os', 'os'] }, { timestamp: -1 },
    { timestamp: 0.3 }, ...[
      { rating: 'unknown' }, { questionId: '' }, { questionVersion: 'stub' }, { deckId: 'Deck' },
      { rating: null }, { prompt: 'private' },
    ].map(patch => ({ payload: { ...base.payload, ...patch } })),
  ].map((patch, i) => ({ ...base, ...patch, id: 'bad-' + i }))
  const future = { ...feedback('future'), schemaVersion: 2, opaque: 1 }
  const other = { ...feedback('foreign'), source: 'tutorial' }
  const mixed = [...invalid, future, other]
  for (const raw of [null, {}, attempt('a'), ...mixed]) assert.equal(callJson('qualityFeedbackFromEvent', raw), null)
  const memory = seeded(mixed)
  const parsed = read(memory)
  assert.equal(parsed.invalidQuizEvents, invalid.length)
  assert.equal(parsed.unrecognizedEvents, 2)
  assert.deepEqual(parsed.events, mixed)
  assert.deepEqual(submit(memory, {}, { maxAttempts: mixed.length }), { ok: false, code: 'too-large' })
  assert.equal(memory.stats.writes, 0)
  assert.deepEqual(submit(memory).events.slice(0, -1), mixed)
})

test('legacy question IDs accepted by the Host survive feedback without losing internal line breaks', () => {
  const memory = memoryStorage()
  const legacy = { ...question, id: 'line\nname\u007f' }
  const result = submit(memory, { question: legacy })
  assert.equal(result.ok, true)
  assert.equal(callJson('qualityFeedbackFromEvent', read(memory).events[0]).questionId, legacy.id)
  assert.equal(submit(memory, { question: { ...question, id: 'bad\tname' } }).code, 'invalid-feedback')
})

test('failed backup removal preserves active attempts and feedback, including the setItem fallback', () => {
  for (const fallback of [false, true]) {
    const memory = seeded([attempt('a'), feedback('b')])
    memory.seed(HISTORY_BACKUP_KEY, 'existing backup')
    const before = memory.dump()
    if (fallback) {
      delete memory.storage.removeItem
      memory.failures.failWrite = key => key === HISTORY_BACKUP_KEY
    } else {
      memory.failures.failRemove = key => key === HISTORY_BACKUP_KEY
    }
    assert.deepEqual(callJson('clearLearningHistory', memory.storage), { ok: false, code: 'storage' })
    assert.deepEqual(memory.dump(), before)
    assert.deepEqual(ids(read(memory)), ['a', 'b'])
  }
})

test('bad writes never touch storage, clean legacy migration backs up first, future stores remain unchanged', () => {
  const raw = JSON.stringify({ schemaVersion: 1, attempts: [makeAttempt()] })
  const memory = memoryStorage({ initial: { [HISTORY_KEY]: raw } })
  for (const input of [{ rating: 'bad' }, { deck: null }, { question: null }, { timestamp: Infinity }, { id: '' }]) {
    assert.equal(submit(memory, input).code, 'invalid-feedback')
  }
  assert.equal(memory.stats.writes, 0)
  assert.equal(submit(memory, {}, { maxAttempts: 1 }).code, 'too-large')
  assert.equal(memory.peek(HISTORY_BACKUP_KEY), null)
  const migrated = submit(memory)
  assert.equal(migrated.migrated, true)
  assert.equal(memory.peek(HISTORY_BACKUP_KEY), raw)
  assert.deepEqual(migrated.attempts, [makeAttempt()])
  const future = '{"schemaVersion":3,"events":[]}'
  memory.seed(HISTORY_KEY, future)
  assert.equal(submit(memory).code, 'unsupported-version')
  assert.equal(memory.peek(HISTORY_KEY), future)
  assert.equal(memory.peek(HISTORY_BACKUP_KEY), raw)
})

test('count and UTF-8 caps always evict older feedback first and never evict an attempt for a rating', () => {
  const old = attempt('old')
  const memory = seeded([old, feedback('a'), feedback('b')])
  assert.deepEqual(ids(submit(memory, {}, { maxAttempts: 3 })), ['old', 'b', 'new'])
  const kept = [old, attempt('answer')]
  const maxBytes = Buffer.byteLength(callJson('serializeLearningStore', kept))
  const appended = callJson('appendAttempt', makeAttempt({ id: 'answer' }), {
    storage: memory.storage, details: true, maxAttempts: 3, maxBytes,
  })
  assert.deepEqual(appended.events, kept)
  assert.deepEqual(appended.prunedBy, { count: 1, bytes: 1, quota: 0 })
  const before = memory.peek(HISTORY_KEY)
  for (const options of [{ maxAttempts: 2 }, { maxBytes }]) {
    assert.equal(submit(memory, {}, options).code, 'too-large')
    assert.equal(memory.peek(HISTORY_KEY), before)
  }
})

test('quota recovery can remove old feedback, but cannot sacrifice attempts to store new feedback', () => {
  const a = attempt('a')
  const b = attempt('b')
  const memory = seeded([a, b, feedback('old')])
  memory.quotaBytesLimit.value = Buffer.byteLength(HISTORY_KEY + memory.peek(HISTORY_KEY))
  const recovered = submit(memory, {}, { details: true })
  assert.equal(recovered.quotaRetry, true)
  assert.deepEqual(ids(recovered), ['a', 'b', 'new'])
  assert.equal(recovered.prunedBy.quota, 1)
  const before = memory.peek(HISTORY_KEY)
  memory.quotaBytesLimit.value = Buffer.byteLength(HISTORY_KEY + callJson('serializeLearningStore', [a, b]))
  assert.equal(submit(memory, { id: 'other' }).code, 'quota')
  assert.equal(memory.peek(HISTORY_KEY), before)
  memory.failures.write = true
  const writes = memory.stats.writes
  assert.equal(submit(memory, { id: 'other' }).code, 'storage')
  assert.equal(memory.stats.writes, writes + 1)
})

test('attempt quota recovery first drops valid ratings and only then retries with fewer attempts', () => {
  const events = [attempt('a'), attempt('b'), attempt('c'), feedback('rating')]
  for (const allowed of [4, 2]) {
    const memory = seeded(events)
    const expected = [...events.slice(0, 3), attempt('d')].slice(-allowed)
    memory.quotaBytesLimit.value = Buffer.byteLength(HISTORY_KEY + callJson('serializeLearningStore', expected))
    const result = callJson('appendAttempt', makeAttempt({ id: 'd' }), { storage: memory.storage, details: true })
    assert.deepEqual(result.events, expected)
    assert.equal(result.prunedBy.quota, 5 - allowed)
    assert.equal(memory.stats.writes, allowed === 4 ? 2 : 3)
  }
})

test('detailed deck purge removes only matching known events, including quarantine, and clear removes all', () => {
  const invalid = feedback('invalid')
  invalid.payload.rating = 'bad'
  const other = feedback('other')
  other.payload.deckId = 'other'
  const future = { ...feedback('future'), schemaVersion: 2 }
  const memory = seeded([attempt('a'), feedback('good'), invalid, future, other])
  const purge = id => callJson('purgeDeckHistory', id, memory.storage, { details: true })
  assert.deepEqual(purge('missing').events, read(memory).events)
  assert.equal(memory.stats.writes, 0)
  const removed = purge(deck.id)
  assert.equal(removed.removed, 3)
  assert.deepEqual(removed.events, [future, other])
  assert.deepEqual(removed.attempts, [])
  assert.equal(callJson('clearLearningHistory', memory.storage).ok, true)
  assert.deepEqual(read(memory).events, [])
})
