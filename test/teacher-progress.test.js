/** Regression coverage for course isolation and stale browser tabs. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY, NOW, deepFreeze, loadClient, memoryStorage, sampleDeck, sampleQuestion } from './learning-helpers.mjs'

const client = loadClient()
const merge = (latest, previous, next, nested = true) => client.callJson(
  'mergeProgressRecords', deepFreeze(latest), deepFreeze(previous), deepFreeze(next), nested,
)

test('navigation and answering in a stale tab preserve other courses and parallel edits in the same deck', () => {
  const before = { alpha: { original: 1 }, beta: { ordinary: 0 } }
  const latest = { alpha: { original: 1, spare: 0 }, beta: { ordinary: 2, extra: [1, 2] } }
  assert.deepEqual(merge(latest, before, before), latest)
  const next = { ...before, beta: { ...before.beta, shared: 0 } }
  assert.deepEqual(merge(latest, before, next), {
    alpha: { original: 1, spare: 0 }, beta: { ordinary: 2, extra: [1, 2], shared: 0 },
  })
})

test('remote clears stay cleared; local resets remove only the explicit key or deck', () => {
  const before = { a: { old: 1, retry: [0, 1] }, b: { saved: 0 } }
  assert.deepEqual(merge({}, before, before), {})
  assert.deepEqual(merge({}, before, { ...before, a: { ...before.a, new: 0 } }), { a: { new: 0 } })
  const latest = { a: { old: 2, retry: [0, 1], other: 1 }, b: { saved: 1 } }
  assert.deepEqual(merge(latest, before, { ...before, a: { old: 1 } }), {
    a: { old: 2, other: 1 }, b: { saved: 1 },
  })
  assert.deepEqual(merge(latest, before, { b: before.b }), { b: { saved: 1 } })
  assert.deepEqual(merge(undefined, undefined, { a: { first: 0 } }), { a: { first: 0 } })
})

test('mistake records merge atomically and preserve changes made in other tabs', () => {
  const stale = { wrong: 1, lastAt: NOW - DAY, masteredAt: null }
  const latest = { wrong: 2, lastAt: NOW, masteredAt: null }
  const marked = { ...stale, masteredAt: NOW }
  const before = { 'a::one': stale, 'b::two': stale, 'c::gone': stale }
  const remote = { 'a::one': latest, 'b::two': latest, 'd::new': latest }
  const next = { ...before, 'b::two': marked }
  assert.deepEqual(merge(remote, before, next, false), {
    'a::one': latest, 'b::two': marked, 'd::new': latest,
  })
  assert.deepEqual(merge(remote, before, { 'a::one': stale }, false), {
    'a::one': latest, 'd::new': latest,
  })
})

test('prototype-shaped deck and question IDs remain ordinary own properties', () => {
  const previous = { constructor: { toString: 1 } }
  const latest = { constructor: { toString: 0 }, ['__proto__']: { saved: 2 } }
  const next = { constructor: { ...previous.constructor, ['__proto__']: 0 }, ['__proto__']: { constructor: 1 } }
  const result = merge(latest, previous, next)
  assert.deepEqual(result, {
    constructor: { toString: 0, ['__proto__']: 0 }, ['__proto__']: { saved: 2, constructor: 1 },
  })
  assert.equal(client.call('storedQuizAnswer', result, 'constructor', '__proto__'), 0)
  assert.equal(client.call('storedQuizAnswer', result, 'constructor', 'valueOf'), undefined)
  assert.equal(client.run('Object.prototype.saved'), undefined)
})

const question = (id, skill) => sampleQuestion({ id, knowledgeIds: [skill] })
const deck = (id, questions, rest) => sampleDeck({ id, questions, ...rest })

function attempt(source, index, correct, time) {
  const row = client.callJson('buildLearningAttempt', {
    id: source.id + '-' + index, deck: source, question: source.questions[index],
    selected: [correct ? 0 : 1], submittedAt: time, startedAt: time - 200,
    mode: 'practice', eventSchemaVersion: 2,
  })
  assert.ok(row)
  return row
}

function plan(decks, attempts = [], progress = {}, course = { deckIds: decks.map(d => d.id) }, events = []) {
  return client.callJson('planTeacherAction', deepFreeze(decks), deepFreeze(course),
    deepFreeze({ attempts, events }), deepFreeze(progress), NOW)
}

test('a shared skill ID does not import another course’s failure or deadline; All decks combines both', () => {
  const alpha = deck('alpha', [question('wrong', 'shared'), question('passed', 'other')])
  const beta = deck('beta', [question('fresh', 'a'), question('verify', 'shared'), question('check', 'other')])
  const history = [attempt(alpha, 0, false, NOW - DAY), attempt(alpha, 1, true, NOW - DAY)]
  assert.deepEqual(plan([beta], history), {
    action: 'practice', knowledgeId: 'a', target: { deckId: 'beta', questionId: 'fresh' }, dueCount: 0,
  })
  assert.deepEqual(plan([alpha, beta], history, {}, null), {
    action: 'review', knowledgeId: 'shared', target: { deckId: 'beta', questionId: 'verify' }, dueCount: 1,
  })
})

test('urgent reviews outrank prerequisites; new skills prefer an eligible prerequisite', () => {
  const source = deck('os', [
    question('advanced', 'a'), question('foundation', 'z'),
    question('passed', 'mid'), question('verify', 'mid'),
  ], { knowledgeGraph: [{ id: 'a', prerequisites: ['z'] }] })
  assert.equal(plan([source]).target.questionId, 'foundation')
  const due = plan([source], [attempt(source, 2, true, NOW - DAY)])
  assert.equal(due.action, 'review')
  assert.equal(due.dueCount, 1)
  assert.equal(due.target.questionId, 'verify')
  assert.equal(plan([source], [], { answers: { os: { foundation: 0 } } }).target.questionId, 'advanced')
})

test('answers, mistakes and feedback exclude seen questions; reading requires an accessible course source', () => {
  const source = deck('constructor', [
    question('__proto__', 'a'), question('mistake::old', 'b'), question('rated', 'c'),
  ])
  const progress = { answers: { constructor: { ['__proto__']: 0 } }, mistakes: { 'constructor::mistake::old': {} } }
  const { storage } = memoryStorage()
  const result = client.callJson('appendQualityFeedback', {
    deck: source, question: source.questions[2], rating: 'unclear', timestamp: NOW,
  }, { storage })
  assert.equal(result.ok, true)
  assert.equal(plan([source], [], progress).target.questionId, 'rated')
  const run = (decks, course) => plan(decks, [], progress, course, result.events)
  assert.deepEqual(run([source], null), { action: 'explore', knowledgeId: null, dueCount: 0, target: null })
  assert.equal(run([source], { deckIds: [source.id], materials: [{ id: 'lecture' }] }).action, 'read')
  assert.equal(run([{ ...source, notes: [{ title: 'Summary', body: 'Read this' }] }]).action, 'read')
  assert.equal(run([source]).action, 'explore')
})
