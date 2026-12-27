import test from 'node:test'
import assert from 'node:assert/strict'
import { deepFreeze, loadClient, makeAttempt, memoryStorage, HISTORY_KEY } from './learning-helpers.mjs'

const { call, callJson } = loadClient()
const observe = (...args) => call('bktObserve', ...args)
const learn = (...args) => call('bktLearn', ...args)
const adapt = attempts => callJson('deriveQuizEvidence', attempts)
const replay = (evidence, options) => callJson('buildStudentModel', evidence, options)
const attempt = (id, extra = {}) => makeAttempt({ id, questionId: id, knowledgeIds: ['os.vm'], ...extra })
const wrong = { selected: [1], isCorrect: false }

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-10, actual + ' vs ' + expected)
}

test('BKT likelihoods, fractional weight and separately triggered learning transition', () => {
  const hit = observe(0.4, 'success')
  close(hit, 0.7058823529)
  close(observe(0.4, 'failure'), 0.0816326531)
  close(learn(hit, 0.15), 0.75)
  assert.equal(learn(hit), hit)
  close(observe(observe(0.4, 'success', 0.5), 'success', 0.5), hit)
  close(observe(0.5, 'failure', 0.5, { g: 0.2, s: 0.2 }), 1 / 3)
  assert.equal(observe(0.4, 'inconclusive', 0), 0.4)
  assert.equal(observe(0.4, 'failure', 0), 0.4)
})

test('BKT rejects invalid probabilities and handles impossible observations and underflow', () => {
  for (const bad of [-1, 1.1, null, NaN, Infinity, '0.2']) {
    for (const key of ['g', 's', 'p0']) assert.throws(() => replay([], { [key]: bad }), /must be/)
    assert.throws(() => observe(bad, 'failure'), /must be/)
    assert.throws(() => observe(0.5, 'success', bad), /must be/)
    assert.throws(() => learn(0.5, bad), /must be/)
  }
  assert.throws(() => observe(0.1, 'success', 1, { g: 0.8, s: 0.2 }), /requires/)
  assert.throws(() => observe(0.1, 'maybe'), /Unknown/)
  assert.equal(observe(0, 'success', 1, { g: 0 }), 0)
  assert.equal(observe(1, 'failure', 1, { s: 0 }), 1)
  assert.equal(observe(0.25, 'failure', 1, { s: 0 }), 0)
  assert.equal(observe(0.25, 'success', 1, { g: 0 }), 1)
  const tiny = observe(Number.MIN_VALUE, 'success', 1, { g: Number.MIN_VALUE, s: 0 })
  close(tiny, 0.5)
})

test('adapter counts skipped events without promoting topics, invalid projections or ambiguous tags', () => {
  const first = attempt('a', { knowledgeIds: [], topic: 'os.vm' })
  const { evidence, counts } = adapt(deepFreeze([
    first, first, attempt('b', { knowledgeIds: ['中文标签'] }),
    attempt('c', { knowledgeIds: ['os.vm', 'os.io'], ...wrong }),
    attempt('d', { knowledgeIds: ['os.vm', 'legacy label'] }),
    attempt('e', { eventSchemaVersion: 3 }), attempt('f', { isCorrect: false }),
    attempt('g', { submittedAt: -1 }), attempt('h', { source: 'reading' }), null,
  ]))
  assert.deepEqual(counts, { untagged: 2, excluded: 2, invalid: 5, duplicate: 1, multi: 2 })
  assert.deepEqual(evidence.map(row => row.knowledgeId), ['os.io', 'os.vm', 'os.vm'])
  assert.ok(evidence.every(row => row.reason === 'multi-knowledge' && !row.independent
    && row.outcome === 'inconclusive' && row.evidenceWeight === 0))
  assert.ok(replay(evidence).every(row => row.masteryEstimate === null && row.evidenceStatus === 'unknown'))
})

test('identity spans revisions and includes earlier untagged exposure, review and pruned retries', () => {
  const items = [
    attempt('a', { knowledgeIds: [] }),
    attempt('b', { questionId: 'a', questionVersion: 'qfv1:fedcba9876543210' }),
    attempt('c', { mode: 'retry' }), attempt('d', { explanationViewedBefore: true }),
    attempt('e', { mode: 'review' }), attempt('f', { attemptNumber: 2 }),
    attempt('g', { mode: 'transfer', confidence: 1, selected: [0, 1], correctAnswers: [0, 1] }),
    attempt('h', { deckId: 'other', questionId: 'g', confidence: 4 }),
  ]
  const { evidence } = adapt(items.reverse())
  assert.deepEqual(evidence.map(row => row.reason), [
    'repeated-question', 'retry', 'explanation-viewed', 'review', 'repeated-question', 'independent', 'independent',
  ])
  assert.equal(evidence[5].variantType, null)
  assert.equal(evidence[5].evidenceWeight, evidence[6].evidenceWeight)
  assert.equal(evidence[5].evidenceWeight, 1)
  assert.equal(replay(evidence)[0].independentEvidenceCount, 2)
})

test('family dedupe permits explicitly novel variants but never the same question, even after a revision', () => {
  const family = (id, type, extra) => attempt(id, {
    eventSchemaVersion: 2, misconceptionSnapshots: [], variantFamilyId: 'os.family',
    variant: { type }, ...extra,
  })
  const { evidence } = adapt([
    family('a', 'original'), family('b', 'parameter'),
    family('c', 'structural'), family('d', 'transfer', { questionId: 'c' }),
    family('e', 'parameter', { knowledgeIds: ['os.io'] }),
    family('f', 'counterexample'), family('g', 'inverse'), family('h', 'transfer'),
  ])
  assert.deepEqual(evidence.map(row => row.evidenceWeight), [1, 0, 1, 0, 1, 1, 1, 1])
  assert.equal(evidence[1].reason, 'repeated-family')
})

test('multi-skill errors link only explicit snapshots without penalizing either skill', () => {
  const { evidence } = adapt([attempt('snap', {
    ...wrong, eventSchemaVersion: 2, knowledgeIds: ['os.io', 'os.vm'],
    misconceptionIds: ['swap'], misconceptionSnapshots: [{ id: 'swap', knowledgeId: 'os.vm', optionIndexes: [1] }],
    verificationTargets: ['unrelated'],
  })])
  const rows = replay(evidence)
  assert.deepEqual(rows.map(row => row.misconceptionReferences), [[], ['swap']])
  assert.deepEqual(rows.map(row => row.failedEvidenceCount), [0, 0])
})

test('model replay deduplicates per knowledge id and retains time, subject and counts independently of UI order', () => {
  const attempts = deepFreeze([
    attempt('z', { submittedAt: 0, ...wrong, misconceptionIds: ['swap'] }),
    attempt('a', { submittedAt: 30, subject: 'OS' }),
    attempt('b', { submittedAt: 40, subject: '', questionId: 'a' }),
  ])
  const { evidence } = adapt(attempts)
  assert.deepEqual(adapt([...attempts].reverse()).evidence, evidence)
  const [first] = replay([evidence[0]], { p0: 0.4 })
  close(first.masteryEstimate, 0.0816326531)
  assert.equal(first.evidenceStatus, 'insufficient_evidence')
  assert.equal(first.lastIndependentSuccessAt, null)
  const [row] = replay(deepFreeze([...evidence, ...evidence].reverse()))
  assert.deepEqual(row, {
    knowledgeId: 'os.vm', subject: 'OS', modelVersion: 'bkt-v1', policyVersion: 'independent-v1',
    totalEvidenceCount: 3, independentEvidenceCount: 2, distinctQuestionCount: 2,
    successfulEvidenceCount: 1, failedEvidenceCount: 1, firstObservedAt: 0, lastObservedAt: 40,
    lastIndependentSuccessAt: 30, evidenceStatus: 'estimated', misconceptionReferences: ['swap'],
    masteryEstimate: replay(evidence)[0].masteryEstimate,
  })
  close(row.masteryEstimate, observe(observe(0.5, 'failure'), 'success'))
})

test('long streaks remain reversible in retained replay, with no extra transition for zero weight', () => {
  const rows = Array.from({ length: 2000 }, (_, i) => ({
    knowledgeId: 'os.io', eventId: String(i), timestamp: i, independent: true,
    outcome: i < 1000 ? 'success' : 'failure', evidenceWeight: 1,
  }))
  rows.push({ ...rows[0], eventId: 'ignored', evidenceWeight: 0 })
  const [row] = replay(rows, { g: 0.2, s: 0.2 })
  close(row.masteryEstimate, 0.5)
  assert.equal(row.independentEvidenceCount, 2000)
})

test('retained projection alone drives the model across unknown events, pruning, deletion and clear', () => {
  const { storage } = memoryStorage()
  const future = { id: 'future', schemaVersion: 3, source: 'quiz', type: 'quiz.attempt', payload: {} }
  const initial = callJson('toQuizAttemptEvent', attempt('old', { knowledgeIds: ['old'] }))
  const invalid = { ...initial, id: 'invalid', payload: {} }
  const raw = JSON.stringify({ schemaVersion: 2, events: [initial, future, invalid] })
  storage.setItem(HISTORY_KEY, raw)
  const getModel = () => replay(adapt(callJson('readHistory', storage).attempts).evidence)
  assert.deepEqual(getModel().map(row => row.knowledgeId), ['old'])
  assert.equal(storage.getItem(HISTORY_KEY), raw)
  const append = item => callJson('appendAttempt', item, { storage, maxAttempts: 4 })
  assert.ok(append(attempt('new')).ok)
  assert.equal(append(attempt('other', { deckId: 'other', knowledgeIds: ['os.io'] })).pruned, 1)
  assert.deepEqual(getModel().map(row => row.knowledgeId), ['os.io', 'os.vm'])
  assert.ok(callJson('purgeDeckHistory', 'deck-a', storage).ok)
  assert.deepEqual(getModel().map(row => row.knowledgeId), ['os.io'])
  assert.deepEqual(JSON.parse(storage.getItem(HISTORY_KEY)).events.slice(0, 2), [future, invalid])
  assert.ok(callJson('clearLearningHistory', storage).ok)
  assert.deepEqual(getModel(), [])
})
