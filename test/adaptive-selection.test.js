import test from 'node:test'
import assert from 'node:assert/strict'
import { DAY, NOW, deepFreeze, loadClient, makeAttempt } from './learning-helpers.mjs'

const { call, callJson } = loadClient()
const gain = (p, params) => call('bktInformationGain', p, params)
const select = input => callJson('selectAdaptiveQuestions', input)
const ids = input => select(input).map(row => row.questionId)
const question = (id, knowledgeId = id, extra = {}) => ({ id, knowledgeIds: [knowledgeId], ...extra })
const deck = (questions, id = 'os') => ({ id, subject: 'OS', title: 'Operating systems', questions })

test('binary mutual information in bits matches BKT, including deterministic and uninformative limits', () => {
  assert.ok(Math.abs(gain(0.5) - 0.3435714035989786) < 1e-12)
  assert.equal(gain(0.5, { g: 0, s: 0 }), 1)
  assert.equal(gain(0), 0)
  assert.equal(gain(1), 0)
  for (const p of [Number.MIN_VALUE, 0.01, 0.3, 0.7, 1 - Number.EPSILON]) {
    assert.ok(gain(p) >= 0 && gain(p) <= 1)
  }
  for (const p of [-1, 2, NaN, Infinity, null]) assert.throws(() => gain(p), /must be/)
  assert.throws(() => gain(0.6, { s: 0.5, g: 0.5 }), /requires/)
})

test('real retained student rows order independent failure, overdue, due, diagnosis, new, then early practice', () => {
  const attempts = ['failure', 'overdue', 'due', 'diagnostic', 'upcoming'].map((id, i) =>
    makeAttempt({
      id, questionId: 'past-' + id, knowledgeIds: [id], submittedAt: NOW - [0, 3, 1, 0, 0][i] * DAY,
      mode: id === 'diagnostic' ? 'retry' : 'practice',
      ...(id === 'failure' ? { selected: [1], isCorrect: false } : {}),
    }))
  const student = callJson('buildStudentReviewView', attempts, NOW)
  const reasons = ['failure', 'overdue', 'due', 'diagnostic', 'new', 'upcoming']
  const questions = reasons.map(id => question(id, id, { verificationTargets: id === 'upcoming' ? ['x'] : [] }))
  for (let i = 0; i < reasons.length; i++) {
    const rows = select({ decks: [deck(questions.slice(i).reverse())], attempts, student, unresolvedIds: new Set(['x']) })
    assert.deepEqual(rows.map(row => row.reason), reasons.slice(i, i + 3))
  }
})

test('within one tier prefer explicit unresolved checks, then gain and stable IDs; unknown prior is ranking-only', () => {
  const student = { rows: [['a', 0], ['b', 0.1], ['c', null], ['d', 0.5]].map(([knowledgeId, masteryEstimate]) =>
    ({ knowledgeId, masteryEstimate, status: 'diagnostic' })) }
  const questions = [
    question('a'), question('b', 'b', { verificationTargets: ['improving'] }),
    question('c'), question('d'), question('z', 'a', { verificationTargets: ['z', 'x'] }),
  ]
  const input = deepFreeze({ decks: [deck(questions)], student, unresolvedIds: new Set(['x', 'z']) })
  const rows = select(input)
  assert.deepEqual(rows.map(r => r.questionId), ['z', 'c', 'd'])
  assert.equal(rows[0].verificationTarget, 'x')
  assert.deepEqual(rows.map(r => r.informationGain), [0, null, gain(0.5)])
  assert.deepEqual(ids({ ...input, decks: [deck([...questions].reverse())] }), ['z', 'c', 'd'])
  assert.deepEqual(ids({ ...input, unresolvedIds: new Set() }), ['c', 'd', 'b'])
})

test('exposure blocks the same question across versions, hidden answers, and all but genuinely novel family variants', () => {
  const family = { variantFamilyId: 'vm' }
  const attempts = [
    makeAttempt({ id: 'past', deckId: 'os', questionId: 'old', knowledgeIds: ['vm'], ...family }),
    makeAttempt({ id: 'future', deckId: 'os', questionId: 'future', knowledgeIds: [], submittedAt: NOW + DAY }),
  ]
  const questions = [
    question('old', 'vm', { ...family, variant: { type: 'transfer' } }),
    question('future'), question('a', 'vm', family), question('b', 'vm', { ...family, variant: { type: 'parameter' } }),
    question('c', 'other', family), question('d', 'io', { variantFamilyId: 'saved' }),
    question('saved', 'io', { variantFamilyId: 'saved' }), question('multi'), question('skipped'),
  ]
  const input = {
    attempts, answers: { os: { saved: 0, multi: [0, 2] } },
    excludedKeys: new Set([JSON.stringify(['os', 'skipped'])]),
  }
  assert.deepEqual(ids({ ...input, decks: [deck(questions)] }), ['c'])
  for (const type of ['structural', 'inverse', 'counterexample', 'transfer']) {
    const novel = question('novel', 'vm', { ...family, variant: { type } })
    assert.deepEqual(ids({ ...input, decks: [deck([...questions, novel])] }), ['c', 'novel'])
  }
  assert.deepEqual(ids({ ...input, decks: [deck([question('old', 'vm')], 'another')] }), ['old'])
})

test('one task per stable single skill, with deterministic ties and a strict metadata-only result', () => {
  const privateData = { prompt: 'secret', answer: 2, options: ['secret'], steps: ['secret'] }
  const questions = [
    null, { id: 'no-tag' }, question('legacy', 'translated topic'), question('bad', null),
    question('ambiguous', 'vm', { knowledgeIds: ['vm', 'io'] }),
    question('z', 'vm'), question('a', 'vm', privateData),
  ]
  const decks = deepFreeze([deck([question('other', 'vm')], 'zz'), deck(questions)])
  const expected = [{
    deckId: 'os', questionId: 'a', questionIndex: 6, deckTitle: 'Operating systems', subject: 'OS',
    knowledgeId: 'vm', reason: 'new', verificationTarget: null, informationGain: null,
  }]
  assert.deepEqual(select({ decks }), expected)
  assert.deepEqual(select({ decks: [...decks].reverse() }), expected)
  assert.deepEqual(select({}), [])
})

test('subject matches trimmed folder keys exactly, with an explicit empty key for uncategorized decks', () => {
  const decks = deepFreeze([
    { ...deck([question('a')], 'lab'), subject: '  OS  ' },
    { ...deck([question('b')], 'other'), subject: 'os' },
    { ...deck([question('c')], 'unfiled'), subject: '   ' },
    { ...deck([question('d')], 'missing'), subject: undefined },
  ])
  for (const subject of [undefined, null]) assert.deepEqual(ids({ decks, subject }), ['a', 'b', 'c'])
  assert.deepEqual(ids({ decks, subject: 'OS' }), ['a'])
  assert.equal(select({ decks, subject: 'OS' })[0].subject, 'OS')
  assert.deepEqual(ids({ decks, subject: 'os' }), ['b'])
  assert.deepEqual(ids({ decks, subject: '' }), ['c', 'd'])
  assert.deepEqual(ids({ decks, subject: 'unknown' }), [])
})

test('a later family annotation on a historical question blocks parameter siblings across subjects', () => {
  const attempts = deepFreeze([makeAttempt({ deckId: 'old', questionId: 'seen', knowledgeIds: [] })])
  const family = { variantFamilyId: 'vm.family' }
  const current = deck([
    question('a', 'vm', { ...family, variant: { type: 'parameter' } }),
    question('z', 'vm', { ...family, variant: { type: 'structural' } }),
  ])
  const updated = { ...deck([question('seen', 'vm', family)], 'old'), subject: 'Systems' }
  for (const decks of [[current, updated], [updated, current]]) {
    assert.deepEqual(ids({ attempts, decks, subject: 'OS' }), ['z'])
    assert.deepEqual(ids({ attempts, decks, subject: 'Systems' }), [])
    assert.deepEqual(ids({ decks, subject: 'OS', answers: { old: { seen: 0 } } }), ['z'])
    assert.deepEqual(ids({ decks, subject: 'OS', excludedKeys: new Set(['["old","seen"]']) }), ['z'])
  }
  assert.equal(attempts[0].variantFamilyId, undefined)
})

test('10,000 candidates reuse one gain calculation per observed skill, including replacements', () => {
  const client = loadClient()
  client.run(`
    const originalGain = bktInformationGain
    let gainCalls = 0
    bktInformationGain = (...args) => { gainCalls++; return originalGain(...args) }
  `)
  const decks = Array.from({ length: 100 }, (_, i) => deck(
    Array.from({ length: 100 }, (_, j) => question('q' + (99 - j), 'k' + (j % 4))),
    'd' + (99 - i)))
  const student = { rows: [0, 1, 2, 3].map(n => ({
    knowledgeId: 'k' + n, status: 'due', masteryEstimate: 0.2 + n / 10,
  })) }
  const results = client.callJson('selectAdaptiveQuestions', { decks, student })
  assert.deepEqual(results.map(row => row.knowledgeId), ['k3', 'k2', 'k1'])
  assert.ok(results.every(row => row.deckId === 'd0' && row.informationGain > 0))
  assert.ok(client.run('gainCalls') <= 5, 'four skills plus a shared prior')
})
