import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DAY, NOW, deepFreeze, loadClient, memoryStorage, sampleDeck, sampleQuestion,
} from './learning-helpers.mjs'

const skill = 'gd.convergence'
const misconception = 'always-converges'
const question = (id, other = {}) => sampleQuestion({
  id, knowledgeIds: [skill], prompt: 'Private prompt ' + id,
  formula: 'Private formula', steps: [{ title: 'Private solution', body: 'Private reasoning' }],
  ...other,
})
const deck = (id, questions) => sampleDeck({ id, questions, title: 'Deck ' + id })

function fixture() {
  const memory = memoryStorage()
  const { callJson } = loadClient({ memory })
  const { storage } = memory
  const read = () => deepFreeze(callJson('readHistory', storage).attempts)
  const submit = (source, index, selected, submittedAt, extra = {}) => {
    const attempt = callJson('buildLearningAttempt', {
      id: source.id + '-' + index + '-' + submittedAt,
      deck: source, question: source.questions[index], selected, submittedAt,
      mode: 'practice', eventSchemaVersion: 2, ...extra,
    })
    assert.equal(callJson('appendAttempt', attempt, { storage }).ok, true)
  }
  const recommend = (decks, options = {}) => {
    const attempts = read()
    const before = { ...memory.stats }
    const view = callJson('buildQuizDashboardView', attempts, {
      decks: deepFreeze(decks), now: NOW, ...options,
    })
    assert.deepEqual(memory.stats, before, 'recommendations must not read or write storage')
    return view.recommendations
  }
  return { submit, recommend, read, callJson, storage }
}

test('unsupported projections and duplicate IDs cannot hide a fresh candidate', () => {
  const { submit, read, callJson } = fixture()
  const source = deck('current', [question('original'), question('fresh')])
  submit(source, 0, [0], NOW)
  const [first] = read()
  const duplicate = { ...first, questionId: 'fresh' }
  const unsupported = { ...duplicate, id: 'future-schema', eventSchemaVersion: 99 }
  const view = callJson('buildQuizDashboardView', [first, duplicate, unsupported], {
    decks: [source], now: NOW,
  })
  assert.equal(view.student.counts.invalid, 1)
  assert.equal(view.student.counts.duplicate, 1)
  assert.deepEqual(view.recommendations.map(item => item.questionId), ['fresh'])
})

test('history clear keeps progress, session exclusions and zero-valued answers out of the candidate pool', () => {
  const { submit, recommend, read, callJson, storage } = fixture()
  const source = deck('current', [
    question('single'), question('multi', { answers: [0, 1], answer: undefined }),
    question('exposed::solution'), question('fresh'),
  ])
  submit(source, 0, [0], NOW - DAY)
  submit(source, 1, [0, 1], NOW - 1)
  assert.equal(callJson('clearLearningHistory', storage).ok, true)
  assert.deepEqual(read(), [])
  const answers = deepFreeze({ current: { single: 0, multi: [0, 1] } })
  const excludedKeys = new Set([JSON.stringify(['current', 'exposed::solution'])])
  const rows = recommend([source], { answers, excludedKeys })
  assert.equal(rows.length, 1)
  const [row] = rows
  assert.equal(row.questionId, 'fresh')
  assert.equal(row.questionIndex, 3)
  assert.equal(row.reason, 'new')
  assert.equal(row.verificationTarget, null)
  assert.deepEqual(Object.keys(row).sort(), [
    'deckId', 'deckTitle', 'informationGain', 'knowledgeId', 'questionId',
    'questionIndex', 'reason', 'subject', 'verificationTarget',
  ])
  assert.doesNotMatch(JSON.stringify(rows), /Private|always-converges/)
  excludedKeys.add(JSON.stringify(['current', 'fresh']))
  assert.deepEqual(recommend([source], { answers, excludedKeys }), [])
})

test('question IDs matching object property names are fresh until an own answer or stored attempt exists', () => {
  const { submit, recommend, callJson, read } = fixture()
  const ids = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']
  const source = deck('constructor', ids.map((id, i) => question(id, { knowledgeIds: ['skill.' + i] })))
  const progress = { constructor: {} }
  for (const [index, id] of ids.entries()) {
    assert.equal(callJson('storedQuizAnswer', {}, source.id, id), undefined)
    assert.equal(callJson('storedQuizAnswer', progress, source.id, id), undefined)
    assert.equal(recommend([source], { answers: progress })[0].questionId, id)
    progress.constructor = JSON.parse(JSON.stringify({ ...progress.constructor, [id]: 0 }))
    assert.equal(callJson('storedQuizAnswer', progress, source.id, id), 0)
    assert.ok(!recommend([source], { answers: progress }).some(row => row.questionId === id))
    submit(source, index, [0], NOW - ids.length + index)
  }
  assert.deepEqual(read().map(item => item.questionId), ids)
  assert.deepEqual(recommend([source]), [])
})

test('clock-skewed answers block already seen questions but affect verification only at their timestamp', () => {
  const { submit, recommend, read, callJson } = fixture()
  const source = deck('clock', [
    question('old-error'),
    question('a-future-check', { verificationTargets: [misconception] }),
    question('b-new'),
    question('z-new-check', { verificationTargets: [misconception] }),
  ])
  submit(source, 0, [1], NOW - 40 * DAY)
  submit(source, 1, [0], NOW + 1)
  const { student } = callJson('buildQuizDashboardView', read(), { decks: [source], now: NOW })
  assert.equal(student.refreshAt, NOW + 1)
  for (const period of ['all', '7d', '30d']) {
    const [before] = recommend([source], { period })
    assert.equal(before.questionId, 'z-new-check')
    assert.equal(before.verificationTarget, misconception)
    assert.equal(before.reason, 'failure')
    const [after] = recommend([source], { period, now: NOW + 1 })
    assert.equal(after.questionId, 'b-new')
    assert.equal(after.verificationTarget, null)
    assert.equal(after.reason, 'upcoming')
  }
})

test('an old unresolved error favors explicit verification across periods, an independent pass ends the preference', () => {
  const { submit, recommend } = fixture()
  const source = deck('practice', [
    question('err'), question('a-ordinary'),
    question('z-targeted', { verificationTargets: [misconception] }),
    question('zz-check', { verificationTargets: [misconception] }),
  ])
  submit(source, 0, [1], NOW - 40 * DAY)
  const initial = recommend([source])
  assert.equal(initial.length, 1)
  assert.equal(initial[0].reason, 'failure')
  assert.equal(initial[0].verificationTarget, misconception)
  assert.ok(['z-targeted', 'zz-check'].includes(initial[0].questionId))
  for (const period of ['7d', '30d']) assert.deepEqual(recommend([source], { period }), initial)
  submit(source, initial[0].questionIndex, [0], NOW - 1)
  const [after] = recommend([source], { period: '7d' })
  assert.equal(after.reason, 'upcoming')
  assert.equal(after.verificationTarget, null)
  assert.equal(after.questionId, 'a-ordinary')
})

test('explicit verification works for an untagged past error without inventing a knowledge estimate', () => {
  const { submit, recommend } = fixture()
  const source = deck('practice', [
    question('original', { knowledgeIds: [] }),
    question('a-ordinary'),
    question('z-check', { verificationTargets: [misconception] }),
  ])
  submit(source, 0, [1], NOW - 40 * DAY)
  const [row] = recommend([source], { period: '7d' })
  assert.equal(row.questionId, 'z-check')
  assert.equal(row.verificationTarget, misconception)
  assert.equal(row.informationGain, null)
  assert.equal(row.reason, 'new')
})

test('explicit verification uses the dashboard diagnosis policy when determining unresolved targets', () => {
  const { submit, recommend } = fixture()
  const source = deck('practice', [
    question('original'),
    question('first-check', { verificationTargets: [misconception] }),
    question('a-ordinary'),
    question('z-check', { verificationTargets: [misconception] }),
  ])
  submit(source, 0, [1], NOW - 2 * DAY)
  submit(source, 1, [0], NOW - 1)
  assert.equal(recommend([source])[0].verificationTarget, null)
  const [row] = recommend([source], { diagnosisPolicy: { improvingMinCounterevidence: 2 } })
  assert.equal(row.verificationTarget, misconception)
  assert.equal(row.questionId, 'z-check')
})

test('removing a deck eliminates its knowledge state and never suggests unavailable questions', () => {
  const { submit, recommend, storage, callJson } = fixture()
  const old = deck('old', [question('q1'), question('another')])
  const live = deck('live', [question('q1', { verificationTargets: [misconception] })])
  submit(old, 0, [1], NOW - DAY)
  const [before] = recommend([old, live])
  assert.equal(before.deckId, live.id)
  assert.equal(before.verificationTarget, misconception)
  assert.equal(callJson('purgeDeckHistory', old.id, storage).removed, 1)
  const [after] = recommend([live])
  assert.equal(after.deckId, live.id)
  assert.equal(after.reason, 'new')
  assert.equal(after.verificationTarget, null)
  assert.deepEqual(recommend([]), [])
})

test('the chosen structural variant qualifies as the next independent observation, unlike repeats or parameter changes', () => {
  const { submit, recommend, read, callJson } = fixture()
  const family = { variantFamilyId: 'gd.family' }
  const original = deck('practice', [question('q1', family)])
  submit(original, 0, [0], NOW - DAY)
  const revised = deck('practice', [
    question('q1', { ...family, prompt: 'Edited', variant: { type: 'transfer' } }),
    question('q2', { ...family, variant: { type: 'parameter' } }),
    question('q3', { ...family, variant: { type: 'structural' } }),
    question('q4', { knowledgeIds: [skill, 'gd.rate'] }),
    question('q5', { knowledgeIds: [] }),
  ])
  const [row] = recommend([revised])
  assert.equal(row.questionId, 'q3')
  assert.equal(row.reason, 'due')
  submit(revised, row.questionIndex, [0], NOW)
  const [status] = callJson('buildStudentReviewView', read(), NOW).rows
  assert.equal(status.independentEvidenceCount, 2)
  assert.equal(status.stage, 2)
  assert.deepEqual(recommend([revised]), [])
})

test('a retained answer blocks parameter siblings even when its history was pruned and it appears later in the deck', () => {
  const { recommend } = fixture()
  const family = { variantFamilyId: 'gd.family' }
  const source = deck('practice', [
    question('a-shuffle', { ...family, variant: { type: 'parameter' } }),
    question('b-answered', family),
    question('c-inverse', { ...family, variant: { type: 'inverse' } }),
  ])
  const [row] = recommend([source], { answers: { practice: { 'b-answered': 0 } } })
  assert.equal(row.questionId, 'c-inverse')
  assert.equal(row.reason, 'new')
  assert.equal(row.informationGain, null)
})

test('a limited queue favors distinct failed, overdue and due skills over cold-start and upcoming skills', () => {
  const { submit, recommend } = fixture()
  const skills = ['gd.failure', 'gd.overdue', 'gd.due', 'gd.upcoming', 'gd.new']
  const observed = deck('old', skills.map(id => question(id, { knowledgeIds: [id] })))
  submit(observed, 0, [1], NOW - 2)
  submit(observed, 1, [0], NOW - 2 * DAY)
  submit(observed, 2, [0], NOW - DAY)
  submit(observed, 3, [0], NOW)
  const fresh = deck('practice', skills.flatMap(id =>
    ['a', 'b'].map(suffix => question(id + suffix, { knowledgeIds: [id] }))))
  const rows = recommend([fresh])
  assert.deepEqual(rows.map(row => row.reason), ['failure', 'overdue', 'due'])
  assert.deepEqual(rows.map(row => row.knowledgeId), skills.slice(0, 3))
  for (const { informationGain } of rows) {
    assert.ok(Number.isFinite(informationGain) && informationGain > 0 && informationGain < 1)
  }
})
