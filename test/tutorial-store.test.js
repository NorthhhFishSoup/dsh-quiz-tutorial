import test from 'node:test'
import assert from 'node:assert/strict'
import {
  loadClient, makeAttempt, memoryStorage, sampleDeck, sampleQuestion, HISTORY_KEY, HISTORY_BACKUP_KEY, NOW,
} from './learning-helpers.mjs'

const client = loadClient()
const key = client.run('TUTORIAL_STORAGE_KEY')
const start = (courseId = 'os', sessionId = 'tut-' + courseId + '-abc') =>
  client.callJson('startTutorial', {
    courseId, sessionId, goal: 'Explain mutexes', topicKnowledgeIds: ['mutex'], materialRefs: [],
  }, NOW)
const advance = (session, type = 'explain') =>
  client.callJson('advanceTutorial', session, { type, revision: session.revision }, session.updatedAt + 1)

function fixture() {
  const memory = memoryStorage()
  const options = { storage: memory.storage, locks: null }
  const write = async (name, ...args) => JSON.parse(JSON.stringify(await client.call(name, ...args, options)))
  return {
    memory, options,
    commit: (previous, next) => write('commitTutorialSession', previous, next),
    remove: previous => write('deleteTutorialSession', previous),
    read: () => client.callJson('readTutorialStore', memory.storage),
  }
}

test('one write stores the session and event together, with no automatic Quiz writes or projections', async () => {
  const { memory, commit, remove, read } = fixture()
  assert.equal(key, 'dsh-teacher:tutorial:v1')
  memory.seed(HISTORY_KEY, 'private quiz')
  memory.seed(HISTORY_BACKUP_KEY, 'quiz backup')
  assert.deepEqual(read(), { ok: true, sessions: [], events: [] })
  assert.equal(memory.stats.writes, 0)
  const first = start()
  assert.equal(first.ok, true)
  assert.deepEqual(await commit(null, first), { ok: true, degraded: true })
  assert.equal(memory.stats.writes, 1)
  const second = advance(first.session)
  assert.equal(second.ok, true)
  assert.equal((await commit(first.session, second)).ok, true)
  const expected = { ok: true, sessions: [second.session], events: [first.event, second.event] }
  assert.deepEqual(read(), expected)
  assert.deepEqual(client.callJson('attemptsFromEvents', expected.events), [])
  assert.deepEqual(read(), expected)
  assert.equal(memory.stats.writes, 2)
  assert.equal((await remove(second.session)).ok, true)
  assert.equal(memory.peek(key), null)
  assert.deepEqual(memory.dump(), { [HISTORY_KEY]: 'private quiz', [HISTORY_BACKUP_KEY]: 'quiz backup' })
})

test('double clicks and stale deletes conflict, independent courses survive cancellation and deletion', async () => {
  const { memory, commit, remove, read } = fixture()
  const first = start()
  const other = start('cs336')
  const duplicate = await Promise.all([commit(null, first), commit(null, first)])
  assert.deepEqual(duplicate.map(result => result.ok ? 'ok' : result.error), ['ok', 'conflict'])
  assert.equal((await commit(null, other)).ok, true)
  assert.equal((await commit(null, start('os', 'tut-other-abc'))).error, 'conflict')
  assert.equal((await commit(null, start('other', first.session.sessionId))).error, 'conflict')
  const cancelled = advance(first.session, 'cancel')
  assert.equal((await commit(first.session, cancelled)).ok, true)
  assert.equal((await remove(first.session)).error, 'conflict')
  assert.equal((await commit(first.session, advance(first.session))).error, 'conflict')
  assert.equal(memory.stats.writes, 3)
  assert.equal((await remove(cancelled.session)).ok, true)
  assert.deepEqual(read(), { ok: true, sessions: [other.session], events: [other.event] })
  assert.equal((await commit(null, start('os', 'tut-restarted-abc'))).ok, true)
  assert.equal((await remove(cancelled.session)).error, 'conflict')
})

test('without Web Locks the second read catches a competing tab before replacement', async () => {
  const { memory, commit } = fixture()
  const other = start('other')
  const competing = JSON.stringify({ schemaVersion: 1, sessions: [other.session], events: [other.event] })
  memory.failures.failRead = () => {
    if (memory.stats.reads === 2) memory.seed(key, competing)
    return false
  }
  assert.equal((await commit(null, start())).error, 'conflict')
  assert.equal(memory.peek(key), competing)
  assert.equal(memory.stats.writes, 0)
})

test('Web Lock is acquired before reading revisions, including when another tab wins while queued', async () => {
  const { options, commit, remove, memory, read } = fixture()
  const first = start()
  let unlock
  let inside = false
  let chain = new Promise(resolve => { unlock = resolve })
  const names = []
  options.locks = {
    request(name, callback) {
      names.push(name)
      chain = chain.then(() => {
        inside = true
        try { return callback() } finally { inside = false }
      })
      return chain
    },
  }
  const create = commit(null, first)
  assert.equal(memory.stats.reads, 0)
  unlock()
  assert.deepEqual(await create, { ok: true })
  memory.failures.failWrite = () => !inside
  const second = advance(first.session)
  const concurrent = await Promise.all([
    commit(first.session, second), commit(first.session, advance(first.session, 'pause')), remove(first.session),
  ])
  assert.deepEqual(concurrent.map(result => result.ok ? 'ok' : result.error), ['ok', 'conflict', 'conflict'])
  assert.deepEqual(names, [key, key, key, key])
  assert.deepEqual(read().sessions, [second.session])
  const before = memory.peek(key)
  options.locks.request = async () => { throw new Error('blocked') }
  assert.equal((await remove(second.session)).error, 'unavailable')
  assert.equal(memory.peek(key), before)
})

test('replay retains only review flags without copying assessment prose or learner responses', async () => {
  const { memory, commit, read } = fixture()
  const first = start()
  const response = advance(first.session, 'respond')
  const reviewed = client.callJson('advanceTutorial', response.session, {
    type: 'review', revision: 2, decision: 'confirm',
    rubric: {
      claim: 'private claim', observed: 'private response', missing: 'private detail',
      misconception: '', explanation: 'private explanation', knowledgeIds: ['mutex'], inconclusive: true,
    },
  }, NOW + 2)
  assert.equal((await commit(null, first)).ok, true)
  assert.equal((await commit(first.session, response)).ok, true)
  assert.equal((await commit(response.session, reviewed)).ok, true)
  assert.doesNotMatch(memory.peek(key), /private/)
  assert.deepEqual(read().sessions[0].review, {
    decision: 'confirm', inconclusive: true, hasMissing: true, hasMisconception: false,
  })
  const forged = JSON.parse(memory.peek(key))
  forged.events[1].timestamp = NOW + 3
  memory.seed(key, JSON.stringify(forged))
  assert.equal(read().error, 'corrupt')
})

test('invalid transitions cannot persist raw responses, arbitrary provenance or unrelated events', async () => {
  const { memory, commit, remove } = fixture()
  const first = start()
  assert.equal((await commit(null, first)).ok, true)
  const next = advance(first.session)
  const before = memory.peek(key)
  for (const patch of [
    { ok: false }, { event: start('other').event },
    { event: { ...next.event, source: 'quiz' } },
    { event: { ...next.event, payload: { ...next.event.payload, answer: 'secret' } } },
    { session: { ...next.session, courseId: 'other' } },
    { session: { ...next.session, goal: 'replace original' } },
    { session: { ...next.session, raw: 'secret' } },
    { session: { ...next.session, revision: 22 } },
  ]) {
    assert.equal((await commit(first.session, { ...next, ...patch })).ok, false)
    assert.equal(memory.peek(key), before)
  }
  assert.equal((await remove(null)).error, 'invalid')
  assert.equal(memory.stats.writes, 1)
})

test('future and unrelated envelopes survive append and explicit deletion even if their payload mentions this session', async () => {
  const { memory, commit, remove, read } = fixture()
  const first = start()
  const opaque = [
    { ...first.event, id: 'future', schemaVersion: 99, extra: 'opaque' },
    { ...first.event, id: 'unrecognized', type: 'tutorial.future' },
    { ...first.event, id: 'foreign', source: 'notes', type: 'notes.read' },
  ]
  memory.seed(key, JSON.stringify({ schemaVersion: 1, sessions: [], events: opaque }))
  assert.equal((await commit(null, first)).ok, true)
  assert.deepEqual(read().events, [...opaque, first.event])
  assert.equal((await remove(first.session)).ok, true)
  assert.deepEqual(read(), { ok: true, sessions: [], events: opaque })
})

test('corrupt, inconsistent and future stores fail closed without repairs, backups or partial replacement', async () => {
  const { memory, commit, remove, read } = fixture()
  const { session, event } = start()
  const base = { schemaVersion: 1, sessions: [session], events: [event] }
  for (const value of [
    '{', '', { ...base, extra: 1 }, { ...base, schemaVersion: 2 },
    { ...base, sessions: [{ ...session, schemaVersion: 8 }] },
    { ...base, sessions: [{ ...session, status: 'unknown' }] },
    { ...base, sessions: [session, session] }, { ...base, events: [event, event] },
    { ...base, sessions: [] }, { ...base, events: [] },
    { ...base, events: [{ ...event, timestamp: NOW - 1 }] },
    { ...base, events: [{ ...event, payload: { ...event.payload, unsafe: 'raw' } }] },
  ]) {
    const raw = typeof value === 'string' ? value : JSON.stringify(value)
    memory.seed(key, raw)
    const expected = value.schemaVersion > 1 || value.sessions?.[0]?.schemaVersion > 1 ? 'unsupported' : 'corrupt'
    assert.equal(read().error, expected)
    assert.equal((await commit(null, start('new'))).error, expected)
    assert.equal((await remove(session)).error, expected)
    assert.deepEqual(memory.dump(), { [key]: raw })
  }
  assert.equal(memory.stats.writes, 0)
  assert.equal(memory.stats.removes, 0)
})

test('quota and unavailable storage leave the previous session untouched, with no fallback pruning', async () => {
  const { memory, commit, remove, read } = fixture()
  const first = start()
  assert.equal((await commit(null, first)).ok, true)
  const before = memory.peek(key)
  memory.failures.quota = true
  assert.equal((await commit(first.session, advance(first.session))).error, 'quota')
  assert.equal(memory.stats.writes, 2)
  memory.failures.read = true
  assert.equal(read().error, 'unavailable')
  assert.equal((await commit(null, start('other'))).error, 'unavailable')
  memory.failures.read = false
  memory.failures.remove = true
  assert.equal((await remove(first.session)).error, 'unavailable')
  assert.equal(memory.peek(key), before)
})

test('origin quota never evicts Quiz attempts or ratings while Tutorial occupies storage', async () => {
  const { memory, commit, remove, options } = fixture()
  const append = id => client.callJson('appendAttempt', makeAttempt({ id }), options)
  const question = sampleQuestion()
  const rate = id => client.callJson('appendQualityFeedback', {
    deck: sampleDeck({ questions: [question] }), question, rating: 'clear', timestamp: NOW, id,
  }, options)
  const used = () => Object.entries(memory.dump()).reduce((n, [k, v]) => n + Buffer.byteLength(k + v), 0)
  for (let i = 0; i < 8; i++) assert.equal(append('A' + i).ok, true)
  const first = start()
  assert.equal((await commit(null, first)).ok, true)
  function protectedWrite(write) {
    memory.quotaBytesLimit.value = used() + 30
    const before = memory.dump()
    const count = memory.stats.writes
    const result = write()
    assert.equal(result.ok, false)
    assert.equal(result.code, 'quota')
    assert.ok(result.error)
    assert.equal(memory.stats.writes, count + 1)
    assert.deepEqual(memory.dump(), before)
    memory.quotaBytesLimit.value = Infinity
  }
  protectedWrite(() => append('A9'))
  assert.equal(rate('rating1').ok, true)
  protectedWrite(() => rate('rating2'))
  protectedWrite(() => append('A9'))
  assert.equal((await remove(first.session)).ok, true)
  memory.seed(key, '{')
  protectedWrite(() => append('A9'))
  memory.failures.failRead = name => name === key
  protectedWrite(() => rate('rating2'))
  memory.failures.failRead = null
  memory.seed(key, '')
  memory.quotaBytesLimit.value = used() + 30
  const retry = rate('rating2')
  assert.equal(retry.ok, true)
  assert.equal(retry.quotaRetry, true)
  assert.equal(retry.attempts.length, 8)
  memory.unseed(key)
  const attemptRetry = append('A9')
  assert.equal(attemptRetry.ok, true)
  assert.equal(attemptRetry.quotaRetry, true)
  assert.ok(attemptRetry.attempts.length < 9)
})

test('bounded writes refuse new sessions and opaque event pressure without silently dropping any data', async () => {
  const { memory, commit, read, remove } = fixture()
  const entries = Array.from({ length: 32 }, (_, i) => start('course-' + i))
  const sessions = entries.map(item => item.session)
  const events = entries.map(item => item.event)
  const opaque = i => ({ id: 'f-' + i, source: 'future', type: 'future.event', schemaVersion: 2, payload: {} })
  for (const state of [
    { sessions, events },
    { sessions: [], events: Array.from({ length: 512 }, (_, i) => opaque(i)) },
    { sessions: [], events: [{ ...opaque(1), payload: '字'.repeat(87300) }] },
  ]) {
    const raw = JSON.stringify({ schemaVersion: 1, ...state })
    memory.seed(key, raw)
    assert.equal(read().ok, true)
    assert.equal((await commit(null, start())).error, 'capacity')
    assert.equal(memory.peek(key), raw)
  }
  memory.seed(key, JSON.stringify({ schemaVersion: 1, sessions, events }))
  assert.equal((await remove(sessions[0])).ok, true)
  assert.equal((await commit(null, start())).ok, true)
})
