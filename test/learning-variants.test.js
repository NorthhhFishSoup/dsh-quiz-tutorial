/**
 * v1.3 Host variant / verification metadata contract.
 *
 * Additive question fields: `variant {type, source?}` and `verificationTargets`
 * are optional, strictly validated, and never inferred from legacy fields.
 * Old decks normalize exactly as before; provenance is informational and may
 * dangle after the source deck is deleted.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'

import { __internal } from '../index.js'
import { tempDirs } from './helpers.mjs'

const {
  normalizeDeck,
  saveDeckFile,
  loadDecks,
  deleteUserDeck,
  LIMITS,
  QUESTION_VARIANT_TYPES,
  QUESTION_VERSION_PATTERN,
} = __internal

function validDeck(overrides = {}) {
  return {
    id: 'variant-deck',
    title: '变式测试题集',
    subject: '测试',
    description: '一句话',
    questions: [
      {
        id: 'q1',
        topic: '主题',
        level: '基础',
        prompt: '题干',
        inputs: [{ label: 'X', matrix: [[1, 2], [3, 4]] }],
        conditions: 'P=0',
        options: [
          { kind: 'matrix', matrix: [[1]] },
          { kind: 'matrix', matrix: [[2]], note: '漏加偏置' },
        ],
        answer: 0,
        formula: 'H_out = 1',
        steps: [{ title: '第 1 步', body: '代入得 1。' }],
        pitfall: '别漏偏置',
      },
    ],
    ...overrides,
  }
}

function normalizedQuestion(deck) {
  const result = normalizeDeck(deck)
  assert.deepEqual(result.errors, [], result.errors?.join('\n'))
  return result.deck.questions[0]
}

function assertRejected(label, mutate, expected) {
  const deck = validDeck()
  mutate(deck.questions[0])
  const result = normalizeDeck(deck)
  assert.equal(result.deck, undefined, `${label} must fail validation`)
  assert.ok(
    result.errors.some((line) => line.includes(expected)),
    `${label}: expected "${expected}" in:\n${result.errors.join('\n')}`,
  )
}

test('legacy decks without the new fields normalize identically', () => {
  const question = normalizedQuestion(validDeck())
  assert.equal('variant' in question, false)
  assert.equal('verificationTargets' in question, false)
  assert.equal('variantFamilyId' in question, false)
  assert.equal(question.id, 'q1')
  assert.deepEqual(question.inputs, [{ label: 'X', matrix: [[1, 2], [3, 4]] }])
})

test('all six variant types are accepted, with and without a provenance source', () => {
  assert.deepEqual(
    [...QUESTION_VARIANT_TYPES].sort(),
    ['counterexample', 'inverse', 'original', 'parameter', 'structural', 'transfer'],
  )
  for (const type of QUESTION_VARIANT_TYPES) {
    const deck = validDeck()
    deck.questions[0].variant = {
      type,
      source: {
        deckId: 'ml-cnn',
        questionId: 'q1',
        questionVersion: 'qfv1:0123456789abcdef',
      },
    }
    const question = normalizedQuestion(deck)
    assert.deepEqual(question.variant, {
      type,
      source: {
        deckId: 'ml-cnn',
        questionId: 'q1',
        questionVersion: 'qfv1:0123456789abcdef',
      },
    })
  }

  assert.equal(QUESTION_VERSION_PATTERN.test('qfv1:0123456789abcdef'), true)
  assert.equal(QUESTION_VERSION_PATTERN.test('qfv1:0123456789ABCDEF'), false)

  const bare = validDeck()
  bare.questions[0].variant = { type: ' original ' }
  assert.deepEqual(normalizedQuestion(bare).variant, { type: 'original' })

  const withoutVersion = validDeck()
  withoutVersion.questions[0].variant = {
    type: 'transfer',
    source: { deckId: 'ml-cnn', questionId: 'q1' },
  }
  assert.deepEqual(normalizedQuestion(withoutVersion).variant, {
    type: 'transfer',
    source: { deckId: 'ml-cnn', questionId: 'q1' },
  })
})

test('invalid variant types and malformed provenance are rejected with field paths', () => {
  const cases = [
    ['non-object variant', (q) => { q.variant = 'parameter' }, '.variant 必须是对象'],
    ['missing type', (q) => { q.variant = {} }, '.variant.type 不能为空'],
    ['non-string type', (q) => { q.variant = { type: 7 } }, '.variant.type 不能为空'],
    ['unknown type', (q) => { q.variant = { type: 'clone' } }, '.variant.type 只能是'],
    ['source non-object', (q) => { q.variant = { type: 'parameter', source: 'x' } }, '.variant.source 必须是对象'],
    ['missing source deckId', (q) => { q.variant = { type: 'parameter', source: { questionId: 'q1' } } }, '.source.deckId 不能为空'],
    ['bad source deckId', (q) => { q.variant = { type: 'parameter', source: { deckId: 'Bad Deck', questionId: 'q1' } } }, '.source.deckId'],
    ['too-long source deckId', (q) => { q.variant = { type: 'parameter', source: { deckId: 'a'.repeat(65), questionId: 'q1' } } }, '.source.deckId'],
    ['missing source questionId', (q) => { q.variant = { type: 'parameter', source: { deckId: 'ml-cnn' } } }, '.source.questionId 不能为空'],
    ['too-long source questionId', (q) => { q.variant = { type: 'parameter', source: { deckId: 'ml-cnn', questionId: 'q'.repeat(65) } } }, '.source.questionId 超过 64'],
    ['control-char source questionId', (q) => { q.variant = { type: 'parameter', source: { deckId: 'ml-cnn', questionId: 'bad\u0000id' } } }, '.source.questionId 含有控制字符'],
    ['bad source questionVersion', (q) => { q.variant = { type: 'parameter', source: { deckId: 'ml-cnn', questionId: 'q1', questionVersion: 'qfv1:ZZZZZZZZZZZZZZZZ' } } }, '.source.questionVersion 必须匹配'],
    ['non-string source questionVersion', (q) => { q.variant = { type: 'parameter', source: { deckId: 'ml-cnn', questionId: 'q1', questionVersion: 5 } } }, '.source.questionVersion'],
  ]
  for (const [label, mutate, expected] of cases) assertRejected(label, mutate, expected)
})

test('unknown variant and source keys are dropped', () => {
  const deck = validDeck()
  deck.questions[0].variant = {
    type: 'parameter',
    extra: 'drop-me',
    source: {
      deckId: 'ml-cnn',
      questionId: 'q1',
      extra: true,
      questionVersion: 'qfv1:0123456789abcdef',
    },
  }
  const question = normalizedQuestion(deck)
  assert.deepEqual(question.variant, {
    type: 'parameter',
    source: {
      deckId: 'ml-cnn',
      questionId: 'q1',
      questionVersion: 'qfv1:0123456789abcdef',
    },
  })
  assert.deepEqual(Object.keys(question.variant), ['type', 'source'])
  assert.deepEqual(Object.keys(question.variant.source), ['deckId', 'questionId', 'questionVersion'])
})

test('a variant with an invalid source still never throws', () => {
  const deck = validDeck()
  deck.questions[0].variant = { type: 'parameter', source: { deckId: 'Bad Deck' } }
  const result = normalizeDeck(deck)
  assert.equal(result.deck, undefined)
  assert.ok(result.errors.some((line) => line.includes('.variant.source.deckId')))
  assert.ok(result.errors.some((line) => line.includes('.variant.source.questionId')))
})

test('verificationTargets validates type, count, ids and deduplicates', () => {
  const nonArray = validDeck()
  nonArray.questions[0].verificationTargets = 'kmeans.outlier'
  const nonArrayResult = normalizeDeck(nonArray)
  assert.equal(nonArrayResult.deck, undefined)
  assert.ok(nonArrayResult.errors.some((line) => line.includes('.verificationTargets 必须是字符串数组')))

  const empty = validDeck()
  empty.questions[0].verificationTargets = []
  const emptyQuestion = normalizedQuestion(empty)
  assert.equal('verificationTargets' in emptyQuestion, false)

  const deduped = validDeck()
  deduped.questions[0].verificationTargets = ['kmeans.outlier', ' kmeans.outlier ', 'kmeans.outlier', 'gd.learning-rate']
  assert.deepEqual(normalizedQuestion(deduped).verificationTargets, ['kmeans.outlier', 'gd.learning-rate'])

  const atLimit = validDeck()
  atLimit.questions[0].verificationTargets = Array.from({ length: LIMITS.verificationTargets }, (_, index) => `mis.concept.${index}`)
  assert.equal(normalizedQuestion(atLimit).verificationTargets.length, LIMITS.verificationTargets)

  const overLimit = validDeck()
  overLimit.questions[0].verificationTargets = Array.from(
    { length: LIMITS.verificationTargets + 1 },
    (_, index) => `mis.concept.${index}`,
  )
  const overResult = normalizeDeck(overLimit)
  assert.equal(overResult.deck, undefined)
  assert.ok(overResult.errors.some((line) => line.includes(`最多 ${LIMITS.verificationTargets} 个`)))

  for (const bad of ['', '   ', 42, ['', 'ok'], [42]]) {
    const deck = validDeck()
    deck.questions[0].verificationTargets = bad
    const result = normalizeDeck(deck)
    assert.equal(result.deck, undefined, `${JSON.stringify(bad)} must fail`)
    assert.ok(result.errors.some((line) => line.includes('verificationTargets')))
  }

  const badPattern = validDeck()
  badPattern.questions[0].verificationTargets = ['Bad Target']
  const badPatternResult = normalizeDeck(badPattern)
  assert.equal(badPatternResult.deck, undefined)
  assert.ok(badPatternResult.errors.some((line) => line.includes('稳定误区 id')))

  const tooLong = validDeck()
  tooLong.questions[0].verificationTargets = ['x'.repeat(81)]
  const tooLongResult = normalizeDeck(tooLong)
  assert.equal(tooLongResult.deck, undefined)
  assert.ok(tooLongResult.errors.some((line) => line.includes('超过 80 字符上限')))

  const control = validDeck()
  control.questions[0].verificationTargets = ['bad\u0000id']
  const controlResult = normalizeDeck(control)
  assert.equal(controlResult.deck, undefined)
  assert.ok(controlResult.errors.some((line) => line.includes('含有控制字符')))
})

test('explicit verification targets do not require a matching local option diagnosis', () => {
  const deck = validDeck()
  deck.questions[0].verificationTargets = ['cross.deck.misconception']
  assert.deepEqual(normalizedQuestion(deck).verificationTargets, ['cross.deck.misconception'])
})

test('legacy variantFamilyId does not create variant metadata or verificationTargets', () => {
  const deck = validDeck()
  deck.questions[0].variantFamilyId = 'conv.bias'
  const question = normalizedQuestion(deck)
  assert.equal(question.variantFamilyId, 'conv.bias')
  assert.equal('variant' in question, false)
  assert.equal('verificationTargets' in question, false)
})

test('save and list preserve variant, provenance, verificationTargets and variantFamilyId', () => {
  const dirs = tempDirs()
  try {
    const raw = validDeck({ id: 'roundtrip' })
    raw.questions[0].variantFamilyId = 'conv.bias'
    raw.questions[0].variant = {
      type: 'counterexample',
      source: {
        deckId: 'ml-cnn',
        questionId: 'q1',
        questionVersion: 'qfv1:0123456789abcdef',
      },
    }
    raw.questions[0].verificationTargets = ['conv.bias.omit', 'conv.bias.sign']
    const normalized = normalizeDeck(raw)
    assert.deepEqual(normalized.errors, [])
    const saved = saveDeckFile(normalized.deck, dirs.userDir)
    assert.equal(saved.path, join(dirs.userDir, 'roundtrip.json'))

    const listed = loadDecks({ userDir: dirs.userDir })
    assert.deepEqual(listed.errors, [])
    assert.deepEqual(listed.decks.map((deck) => deck.id), ['roundtrip'])
    const question = listed.decks[0].questions[0]
    assert.deepEqual(question.variant, normalized.deck.questions[0].variant)
    assert.deepEqual(question.verificationTargets, ['conv.bias.omit', 'conv.bias.sign'])
    assert.equal(question.variantFamilyId, 'conv.bias')
  } finally {
    dirs.cleanup()
  }
})

test('provenance dangles safely after the source deck is deleted', () => {
  const dirs = tempDirs()
  try {
    const source = validDeck({ id: 'source-deck', title: '来源题集' })
    const variant = validDeck({ id: 'variant-deck', title: '变式题集' })
    variant.questions[0].variantFamilyId = 'conv.bias'
    variant.questions[0].variant = {
      type: 'parameter',
      source: {
        deckId: 'source-deck',
        questionId: 'q1',
        questionVersion: 'qfv1:0123456789abcdef',
      },
    }
    const normalizedSource = normalizeDeck(source)
    const normalizedVariant = normalizeDeck(variant)
    assert.deepEqual(normalizedSource.errors, [])
    assert.deepEqual(normalizedVariant.errors, [])
    saveDeckFile(normalizedSource.deck, dirs.userDir)
    saveDeckFile(normalizedVariant.deck, dirs.userDir)

    const deleted = deleteUserDeck('source-deck', dirs.userDir)
    assert.equal(deleted.ok, true)

    const listed = loadDecks({ userDir: dirs.userDir })
    assert.deepEqual(listed.errors, [])
    assert.deepEqual(listed.decks.map((deck) => deck.id), ['variant-deck'])
    assert.deepEqual(listed.decks[0].questions[0].variant, normalizedVariant.deck.questions[0].variant)
  } finally {
    dirs.cleanup()
  }
})

test('the new metadata does not change question identity, answer or options', () => {
  const deck = validDeck()
  deck.questions[0].id = 'q7'
  deck.questions[0].variant = { type: 'structural' }
  deck.questions[0].verificationTargets = ['conv.bias.omit']
  const question = normalizedQuestion(deck)
  assert.equal(question.id, 'q7')
  assert.equal(question.answer, 0)
  assert.deepEqual(question.options, [
    { kind: 'matrix', matrix: [[1]] },
    { kind: 'matrix', matrix: [[2]], note: '漏加偏置' },
  ])

  const duplicate = validDeck()
  duplicate.questions[0].variant = { type: 'parameter' }
  duplicate.questions.push({ ...duplicate.questions[0], variant: { type: 'inverse' } })
  const duplicateResult = normalizeDeck(duplicate)
  assert.equal(duplicateResult.deck, undefined)
  assert.ok(duplicateResult.errors.some((line) => line.includes('重复')))
})

test('load-time legacy knowledge-id leniency still works and new fields stay strict', () => {
  const deck = validDeck()
  deck.questions[0].knowledgeIds = ['梯度下降', 'KMeans']
  deck.questions[0].variant = {
    type: 'parameter',
    source: { deckId: 'ml-cnn', questionId: 'q1' },
  }
  const loaded = normalizeDeck(deck, { allowLegacyKnowledgeIds: true })
  assert.deepEqual(loaded.errors, [])
  assert.deepEqual(loaded.deck.questions[0].knowledgeIds, ['梯度下降', 'KMeans'])
  assert.deepEqual(loaded.deck.questions[0].variant, deck.questions[0].variant)
  assert.equal(normalizeDeck(deck).deck, undefined)

  const badVariant = validDeck()
  badVariant.questions[0].variant = { type: 'clone' }
  const strict = normalizeDeck(badVariant, { allowLegacyKnowledgeIds: true })
  assert.equal(strict.deck, undefined)
  assert.ok(strict.errors.some((line) => line.includes('variant.type')))
})
