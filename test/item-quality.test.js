import test from 'node:test'
import assert from 'node:assert/strict'
import { deepFreeze, loadClient, NOW, sampleDeck, sampleQuestion } from './learning-helpers.mjs'

const { callJson, memory } = loadClient()
const one = sampleQuestion({ id: 'constructor', prompt: 'PRIVATE_PROMPT' })
const multi = sampleQuestion({ id: 'q::many', answers: [0, 2], answer: undefined })
const deck = sampleDeck({ questions: [one, multi] })
const version = question => callJson('questionVersion', question)
const quality = (attempts = [], events = [], decks = [deck]) =>
  callJson('buildItemQuality', deepFreeze(decks), deepFreeze(attempts), deepFreeze(events))
const attempt = (question, id, selected, overrides = {}) => callJson('buildLearningAttempt', {
  deck, question, id, selected, submittedAt: NOW, eventSchemaVersion: 2, ...overrides,
})
const feedback = (question, id, rating, timestamp = NOW) => ({
  id, schemaVersion: 1, type: 'quiz.quality', source: 'quiz', subject: deck.subject,
  timestamp, knowledgeIds: [], payload: {
    deckId: deck.id, questionId: question.id, questionVersion: version(question), rating,
  },
})

test('item quality includes unattempted items without disclosing prompts, choices, answers or distractor indexes', () => {
  const before = { ...memory.stats }
  const expected = deck.questions.map((question, index) => ({
    deckId: deck.id, deckTitle: deck.title, questionId: question.id, questionVersion: version(question),
    number: index + 1, rating: null, attemptCount: 0, independentCount: 0, correctCount: 0,
    distractors: [], flags: [],
  }))
  assert.deepEqual(quality(), { rows: expected, ratedCount: 0, flaggedCount: 0 })
  assert.deepEqual(memory.stats, before)
  assert.deepEqual(quality([], [], []), { rows: [], ratedCount: 0, flaggedCount: 0 })
})

test('first independent correct count uses canonical v1/v2 attempts and deterministic ties', () => {
  const pass = attempt(one, 'a', [0], { eventSchemaVersion: 1 })
  const fail = attempt(one, 'b', [1])
  const result = quality([fail, pass, fail])
  assert.deepEqual(result, quality([pass, fail]))
  const [row] = result.rows
  assert.equal(row.attemptCount, 2)
  assert.equal(row.independentCount, 1)
  assert.equal(row.correctCount, 1)
  assert.deepEqual(row.distractors, [{ index: 1, count: 1 }])
  assert.deepEqual(row.flags, [])
})

test('a reviewed, repeated or exposed first retained attempt is never promoted', () => {
  for (const overrides of [{ mode: 'review' }, { mode: 'retry' }, { attemptNumber: 2 }, { explanationViewedBefore: true }]) {
    const [row] = quality([attempt(one, 'a', [0], overrides), attempt(one, 'b', [0])]).rows
    assert.equal(row.attemptCount, 2)
    assert.equal(row.independentCount, 0)
    assert.equal(row.correctCount, 0)
  }
})

test('only selected incorrect options count, including retries but excluding missed multi-select answers', () => {
  const result = quality([
    attempt(multi, 'a', [0]),
    attempt(multi, 'b', [0, 1], { mode: 'retry' }),
    attempt(multi, 'c', [1, 2], { mode: 'review' }),
    attempt(multi, 'd', [0, 2]),
  ], [feedback(multi, 'rating', 'unclear')])
  const [row] = result.rows
  assert.equal(row.number, 2, 'flagged items come first, preserving the original question number')
  assert.equal(row.attemptCount, 4)
  assert.equal(row.independentCount, 1)
  assert.equal(row.correctCount, 0)
  assert.deepEqual(row.distractors, [{ index: 1, count: 2 }])
  assert.deepEqual(row.flags, ['unclear', 'repeated-distractor'])
  assert.equal(result.flaggedCount, 1)
  assert.equal(result.ratedCount, 1)
})

test('feedback follows append order across clock rollback, keeps the first valid event per ID', () => {
  const events = [
    feedback(one, 'z', 'incorrect'), feedback(one, 'older', 'ambiguous', NOW - 1),
    feedback(one, 'z', 'reset', NOW + 1), feedback(multi, 'other', 'clear'),
  ]
  assert.deepEqual(quality([], events).rows[0].flags, ['ambiguous'])
  const updated = quality([], [...events, feedback(one, 'a', 'incorrect')])
  assert.deepEqual(updated.rows[0].flags, ['incorrect'])
  assert.equal(updated.ratedCount, 2)
  assert.equal(updated.flaggedCount, 1)
  const reset = quality([], [...events, feedback(one, 'b', 'reset', NOW - 10000)])
  assert.equal(reset.rows[0].rating, null)
  assert.equal(reset.ratedCount, 1)
  assert.equal(reset.flaggedCount, 0)
  assert.equal(reset.rows[1].rating, 'clear')
})

test('current version only: edits retain exposure but stale selections and feedback do not follow revisions', () => {
  const revised = { ...one, prompt: 'New semantics' }
  const current = { ...deck, questions: [revised] }
  const alternate = { ...deck, id: 'deck-b', questions: [one] }
  const attempts = [attempt(one, 'a', [1]), attempt(revised, 'b', [0])]
  const events = [feedback(one, 'rating', 'incorrect')]
  const { rows, ratedCount } = quality(attempts, events, [alternate, current])
  assert.equal(ratedCount, 0)
  assert.equal(rows[0].attemptCount, 1)
  assert.equal(rows[0].independentCount, 0)
  assert.deepEqual(rows[0].distractors, [])
  assert.equal(rows[1].attemptCount, 0)
  assert.deepEqual(quality(attempts, events, [alternate]), quality([], [], [alternate]))
})

test('invalid observations, unknown events and conflicting answer semantics cannot create signals', () => {
  const base = attempt(one, 'a', [0])
  const rating = feedback(one, 'f', 'ambiguous')
  const result = quality([
    { ...base, id: 'unknown', eventSchemaVersion: 99 },
    { ...base, id: 'outside', selected: [99], isCorrect: false },
    { ...base, id: 'bad-key', correctAnswers: [1], isCorrect: false },
    null,
  ], [
    { ...rating, schemaVersion: 99 }, feedback(one, 'invalid', 'bogus'),
    { ...rating, type: 'tutorial.read' }, callJson('toQuizAttemptEvent', base), null,
  ])
  assert.deepEqual(result, quality())
})
