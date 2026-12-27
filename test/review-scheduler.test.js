import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClient, deepFreeze, DAY, NOW } from './learning-helpers.mjs'

const client = loadClient()
const schedule = (events, now = NOW, policy) => client.callJson('buildReviewSchedule', events, now, policy)
function observation(eventId, timestamp = NOW, overrides = {}) {
  return {
    knowledgeId: 'os.memory', eventId, timestamp, outcome: 'success',
    independent: true, evidenceWeight: 1, ...overrides,
  }
}

test('review cold start rejects unstable identities, future evidence and invalid timestamps', () => {
  assert.deepEqual(schedule([]), [])
  assert.deepEqual(schedule([
    null, observation('a', NOW, { knowledgeId: 'translated topic' }),
    observation('b', NOW + 1), observation('c', NaN), observation(' '),
    observation('d', -1), observation('e', NOW, { evidenceWeight: 2 }),
  ]), [])
  assert.deepEqual(schedule([observation('a', NOW, { outcome: 'inconclusive' })]), [{
    knowledgeId: 'os.memory', stage: 0, status: 'diagnostic', nextReviewAt: null,
    priority: 100, reviewReason: 'insufficient_evidence', policyVersion: 'elapsed-v1',
  }])
})

test('review deadlines use exact elapsed time, including both 24-hour window boundaries', () => {
  const events = [observation('first')]
  for (const [elapsed, status] of [
    [DAY - 1, 'upcoming'], [DAY, 'due'], [2 * DAY - 1, 'due'], [2 * DAY, 'overdue'],
  ]) {
    const [row] = schedule(events, NOW + elapsed)
    assert.equal(row.status, status)
    assert.equal(row.stage, 1)
    assert.equal(row.nextReviewAt, NOW + DAY)
  }
})

test('early practice and multiple successes in a review window do not compound intervals', () => {
  const due = NOW + DAY
  const events = deepFreeze([
    observation('d', due + 1), observation('c', due), observation('a'), observation('b', due - 1),
    observation('c', due), observation('e', due),
  ])
  const result = schedule(events, due + 1)
  assert.equal(result[0].stage, 2)
  assert.equal(result[0].nextReviewAt, due + 3 * DAY)
  assert.deepEqual(schedule([...events].reverse(), due + 1), result)
})

test('late success after a long absence advances once and restarts from the observed time', () => {
  const events = [observation('first')]
  let time = NOW + 365 * DAY
  for (const [index, days] of [3, 7, 14, 30, 30].entries()) {
    events.push(observation('late-' + index, time))
    const [row] = schedule(events, time)
    assert.equal(row.stage, Math.min(5, index + 2))
    time += days * DAY
    assert.equal(row.nextReviewAt, time)
  }
})

test('independent failure cancels the interval, even before due, and recovery restarts at one day', () => {
  const fail = observation('failure', NOW + 1, { outcome: 'failure' })
  for (const events of [[fail], [observation('first'), fail]]) {
    const [row] = schedule(events, NOW + 10 * DAY)
    assert.equal(row.status, 'diagnostic')
    assert.equal(row.reviewReason, 'independent_failure')
    assert.equal(row.stage, 0)
    assert.equal(row.nextReviewAt, null)
    const [restart] = schedule([...events, observation('recover', NOW + 2)], NOW + 2)
    assert.equal(restart.stage, 1)
    assert.equal(restart.nextReviewAt, NOW + 2 + DAY)
  }
})

test('replayed events, zero weight, ambiguous outcomes and non-independent observations cannot change deadlines', () => {
  const time = NOW + DAY
  const eligible = [observation('a')]
  const excluded = [
    observation('a', time), observation('b', time, { independent: false }),
    observation('c', time, { outcome: 'failure', evidenceWeight: 0 }),
    observation('d', time, { outcome: 'inconclusive' }),
  ]
  assert.deepEqual(schedule([...eligible, ...excluded], time), schedule(eligible, time))
})

test('equal timestamp events use Unicode code point order and deduplicate per knowledge ID', () => {
  const events = [
    observation('𐀀'), observation('\uE000', NOW, { outcome: 'failure' }),
    observation('𐀀', NOW, { knowledgeId: 'os.mutex', outcome: 'failure' }),
  ]
  const result = schedule(events)
  assert.deepEqual(schedule([...events].reverse()), result)
  assert.deepEqual(result.map(row => [row.knowledgeId, row.stage]), [['os.mutex', 0], ['os.memory', 1]])
})

test('review ordering prioritizes failed checks, deadlines and explicit targets deterministically', () => {
  const rows = schedule([
    observation('a', NOW, { knowledgeId: 'a' }),
    observation('b', NOW - DAY, { knowledgeId: 'b' }),
    observation('c', NOW - DAY, { knowledgeId: 'c', verificationTargets: ['mutex.error'] }),
    observation('d', NOW, { knowledgeId: 'd', outcome: 'inconclusive' }),
    observation('e', NOW - 5 * DAY, { knowledgeId: 'e' }),
    observation('f', NOW, { knowledgeId: 'f', outcome: 'failure' }),
  ])
  assert.deepEqual(rows.map(row => row.knowledgeId), ['f', 'e', 'c', 'b', 'd', 'a'])
})

test('versioned custom intervals and injected time are validated', () => {
  const [row] = schedule([observation('a')], NOW, deepFreeze({ version: 'trial', intervals: [2] }))
  assert.equal(row.policyVersion, 'trial')
  assert.equal(row.nextReviewAt, NOW + 2 * DAY)
  for (const intervals of [[], [0], [-1], [Infinity], [0.5], [1, , 2]]) {
    assert.throws(() => schedule([], NOW, { version: 'trial', intervals }), /policy/)
  }
  assert.throws(() => schedule([], NaN), /finite/)
})
