/**
 * Lead-owned contract tests for quiz event schema v2 (v1.3.0).
 *
 * v1 events and the v1 flat-attempt projection stay frozen. New page
 * submissions emit schemaVersion 2 with submission-time misconception
 * snapshots, optional variant metadata and optional verification targets.
 * These tests pin construction, canonical validation/quarantine, storage
 * round-trip, legacy coexistence, purge and the untouched fingerprint.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  HISTORY_KEY,
  HISTORY_BACKUP_KEY,
  loadClient,
  memoryStorage,
  sampleQuestion,
  makeAttempt,
  NOW,
  deepFreeze,
} from './learning-helpers.mjs'

function multiQuestion(overrides = {}) {
  return sampleQuestion({
    id: 'q-multi',
    answers: [0, 1],
    options: [
      { kind: 'text', text: '正确 A', diagnosis: { id: 'tagged-correct', label: '不应归因', category: 'concept' } },
      { kind: 'text', text: '正确 B' },
      { kind: 'text', text: '误选 A（未选）', diagnosis: { id: 'm-a', knowledgeId: 'k.one', label: '旧标签', category: 'concept' } },
      { kind: 'text', text: '误选 B（同 id）', diagnosis: { id: 'm-a', knowledgeId: 'k.one', label: '旧标签', category: 'concept' } },
      { kind: 'text', text: '误选 C', diagnosis: { id: 'm-b', label: '另一个误区' } },
      { kind: 'text', text: '误选 D（无诊断）' },
    ],
    ...overrides,
  })
}

function v2Question(overrides = {}) {
  return sampleQuestion({
    id: 'q-v2',
    variantFamilyId: 'gd.family',
    knowledgeIds: ['gd.learning-rate', 'gd.optimizer'],
    variant: {
      type: 'structural',
      source: { deckId: 'deck-source', questionId: 'q3', questionVersion: 'qfv1:fedcba9876543210' },
    },
    verificationTargets: ['always-converges', 'always-converges'],
    ...overrides,
  })
}

function build(client, question, selected, extra = {}) {
  return client.callJson('buildLearningAttempt', {
    id: extra.id ?? 'v2-att',
    deck: { id: 'deck-a', subject: '机器学习' },
    question,
    selected,
    confidence: 2,
    submittedAt: NOW - 1000,
    startedAt: NOW - 1400,
    mode: 'practice',
    explanationViewedBefore: false,
    eventSchemaVersion: 2,
    ...extra,
  })
}

function readMemory(client, memory) {
  return client.callJson('readHistory', memory.storage)
}

function seededV2(events, raw) {
  const memory = memoryStorage()
  memory.seed(HISTORY_KEY, raw ?? JSON.stringify({ schemaVersion: 2, events }))
  return memory
}

test('v2 builds snapshots only from selected tagged wrong options, merges ids, and never attributes unselected/correct options', () => {
  const client = loadClient({ memory: memoryStorage() })
  const question = deepFreeze(multiQuestion())
  const attempt = build(client, question, [0, 3, 4, 5], { id: 'snap-1' })
  assert.equal(attempt.schemaVersion, 1, 'flat projection schema stays 1')
  assert.equal(attempt.eventSchemaVersion, 2)
  assert.equal(attempt.isCorrect, false)
  assert.deepEqual(attempt.misconceptionIds, ['m-a', 'm-b'])
  assert.deepEqual(attempt.misconceptionSnapshots, [
    { id: 'm-a', optionIndexes: [3], knowledgeId: 'k.one', label: '旧标签', category: 'concept' },
    { id: 'm-b', optionIndexes: [4], label: '另一个误区' },
  ])
  assert.equal(attempt.misconceptionSnapshots.some((entry) => entry.id === 'tagged-correct'), false)
  assert.equal(attempt.misconceptionSnapshots.some((entry) => entry.id === 'always-converges'), false)

  // A correct selection creates an empty snapshot list (even if a correct option carries diagnosis metadata).
  const correct = build(client, question, [0, 1], { id: 'snap-correct' })
  assert.equal(correct.isCorrect, true)
  assert.deepEqual(correct.misconceptionIds, [])
  assert.deepEqual(correct.misconceptionSnapshots, [])
  assert.equal('variant' in correct, false, 'question without variant/targets adds no v2 metadata')
})

test('v2 carries explicit variant/targets verbatim (deduped) and leaves questionVersion unchanged', () => {
  const client = loadClient({ memory: memoryStorage() })
  const base = v2Question()
  const withMeta = build(client, base, [1], { id: 'meta-1' })
  assert.deepEqual(withMeta.variant, {
    type: 'structural',
    source: { deckId: 'deck-source', questionId: 'q3', questionVersion: 'qfv1:fedcba9876543210' },
  })
  assert.deepEqual(withMeta.verificationTargets, ['always-converges'])
  assert.equal(withMeta.variantFamilyId, 'gd.family')

  const plain = { ...base }
  delete plain.variant
  delete plain.verificationTargets
  const withoutMeta = build(client, plain, [1], { id: 'meta-2' })
  assert.equal(withMeta.questionVersion, withoutMeta.questionVersion, 'variant/targets are not answer semantics')
  assert.equal('variant' in withoutMeta, false)
  assert.equal('verificationTargets' in withoutMeta, false)

  // Legacy question with only variantFamilyId is not inferred as transfer and gets no variant/type.
  const legacy = sampleQuestion({ id: 'q-legacy', variantFamilyId: 'legacy.family' })
  const legacyAttempt = build(client, legacy, [1], { id: 'meta-3', mode: 'practice' })
  assert.equal(legacyAttempt.mode, 'practice')
  assert.equal(legacyAttempt.variantFamilyId, 'legacy.family')
  assert.equal('variant' in legacyAttempt, false)
  assert.equal('verificationTargets' in legacyAttempt, false)
})

test('v2 append stores a schemaVersion 2 event with snapshots and projects it back losslessly', () => {
  const memory = memoryStorage()
  const client = loadClient({ memory })
  const attempt = build(client, v2Question(), [1], { id: 'stored-1' })
  const event = client.callJson('toQuizAttemptEvent', attempt)
  assert.equal(event.schemaVersion, 2)
  assert.deepEqual(event.payload.misconceptionSnapshots, attempt.misconceptionSnapshots)
  assert.equal(event.payload.variant.type, 'structural')
  assert.deepEqual(event.payload.verificationTargets, ['always-converges'])
  assert.equal(client.callJson('validateLearningEnvelope', event).kind, 'future', 'Learning Core keeps v2 opaque')

  const appended = client.callJson('appendAttempt', attempt, { storage: memory.storage })
  assert.equal(appended.ok, true)
  assert.equal(appended.migrated, undefined)
  const raw = JSON.parse(memory.peek(HISTORY_KEY))
  assert.equal(raw.schemaVersion, 2)
  assert.deepEqual(raw.events, [event])

  const result = readMemory(client, memory)
  assert.equal(result.status, 'ok')
  assert.equal(result.invalidQuizEvents, 0)
  assert.equal(result.unrecognizedEvents, 0)
  assert.deepEqual(result.events, [event])
  assert.deepEqual(result.attempts, [attempt])
  assert.equal(client.callJson('quizAttemptFromEvent', event).eventSchemaVersion, 2)

  // Duplicate id is a clean no-op.
  const duplicate = client.callJson('appendAttempt', attempt, { storage: memory.storage })
  assert.equal(duplicate.ok, true)
  assert.equal(duplicate.duplicate, true)
  assert.equal(memory.peek(HISTORY_KEY), JSON.stringify({ schemaVersion: 2, events: [event] }))
})

test('v1 events and legacy flat stores coexist with v2 and keep their original projection', () => {
  const memory = memoryStorage()
  const client = loadClient({ memory })
  const v1Attempt = makeAttempt({ id: 'legacy-v1', submittedAt: NOW - 5000 })
  const v2Attempt = build(client, v2Question(), [1], { id: 'new-v2' })
  const v1Event = client.callJson('toQuizAttemptEvent', v1Attempt)
  assert.equal(v1Event.schemaVersion, 1)
  assert.equal('misconceptionSnapshots' in v1Event.payload, false)
  const raw = JSON.stringify({ schemaVersion: 2, events: [v1Event, client.callJson('toQuizAttemptEvent', v2Attempt)] })
  memory.seed(HISTORY_KEY, raw)

  const result = readMemory(client, memory)
  assert.equal(result.status, 'ok')
  assert.equal(result.invalidQuizEvents, 0)
  assert.equal(result.unrecognizedEvents, 0)
  assert.deepEqual(result.attempts.map((attempt) => attempt.id), ['legacy-v1', 'new-v2'])
  assert.equal('eventSchemaVersion' in result.attempts[0], false)
  assert.equal('misconceptionSnapshots' in result.attempts[0], false)
  assert.equal(result.attempts[1].eventSchemaVersion, 2)
  assert.deepEqual(result.events, [v1Event, JSON.parse(raw).events[1]])

  // Existing schema-1 legacy flat stores still migrate to v1 quiz events only.
  const legacyMemory = memoryStorage()
  legacyMemory.seed(HISTORY_KEY, JSON.stringify({ schemaVersion: 1, attempts: [v1Attempt] }))
  const legacyClient = loadClient({ memory: legacyMemory })
  const legacyAppend = legacyClient.callJson('appendAttempt', makeAttempt({ id: 'legacy-2' }), { storage: legacyMemory.storage })
  assert.equal(legacyAppend.ok, true)
  assert.equal(legacyAppend.migrated, true)
  assert.equal(legacyMemory.peek(HISTORY_BACKUP_KEY), JSON.stringify({ schemaVersion: 1, attempts: [v1Attempt] }))
  const migrated = JSON.parse(legacyMemory.peek(HISTORY_KEY))
  assert.deepEqual(migrated.events.map((event) => event.schemaVersion), [1, 1])
})

test('malformed known v2 events are quarantined raw and never projected; version 3 stays unknown/future', () => {
  const client = loadClient({ memory: memoryStorage() })
  const base = client.callJson('toQuizAttemptEvent', build(client, multiQuestion(), [3], { id: 'bad-base' }))
  assert.equal(base.schemaVersion, 2)
  const missingSnapshots = JSON.parse(JSON.stringify(base))
  delete missingSnapshots.payload.misconceptionSnapshots
  delete missingSnapshots.payload.misconceptionIds
  const wrongIndex = JSON.parse(JSON.stringify(base))
  wrongIndex.payload.misconceptionSnapshots[0].optionIndexes = [0]
  const sharedIndex = structuredClone(base)
  sharedIndex.payload.misconceptionIds.push('m-b')
  sharedIndex.payload.misconceptionSnapshots.push({ id: 'm-b', optionIndexes: [3] })
  const extraSnapshotKey = JSON.parse(JSON.stringify(base))
  extraSnapshotKey.payload.misconceptionSnapshots[0].extra = true
  const wrongIdMetadata = JSON.parse(JSON.stringify(base))
  wrongIdMetadata.payload.misconceptionSnapshots[0].id = 'Not-Stable'
  wrongIdMetadata.payload.misconceptionIds = ['Not-Stable']
  const badVariant = JSON.parse(JSON.stringify(base))
  badVariant.payload.variant = { type: 'made-up' }
  const emptyTargets = JSON.parse(JSON.stringify(base))
  emptyTargets.payload.verificationTargets = []
  const futureV3 = { ...JSON.parse(JSON.stringify(base)), id: 'future-v3', schemaVersion: 3 }
  const foreign = {
    id: 'foreign-v2', schemaVersion: 2, source: 'reading', type: 'reading.finished', payload: { anything: true },
  }
  const bad = [missingSnapshots, wrongIndex, sharedIndex, extraSnapshotKey, wrongIdMetadata, badVariant, emptyTargets]
  bad.forEach((event, index) => { event.id = `bad-v2-${index}` })
  const memory = seededV2([...bad, futureV3, foreign])
  const result = readMemory(client, memory)
  assert.equal(result.status, 'ok')
  assert.deepEqual(result.attempts, [])
  assert.equal(result.invalidQuizEvents, bad.length)
  assert.equal(result.unrecognizedEvents, 2)
  assert.equal(result.dropped, 0)
  assert.deepEqual(result.events, [...bad, futureV3, foreign], 'quarantine/opaque bytes are preserved')

  // A valid v2 event rebuild is strictly canonical; schemaVersion 2 must not carry a v1-only payload.
  const v1ShapeAsV2 = JSON.parse(JSON.stringify(base))
  v1ShapeAsV2.payload = {
    deckId: 'deck-a', questionId: 'q1', questionVersion: 'qfv1:0123456789abcdef', topic: 't',
    selected: [1], correctAnswers: [0], isCorrect: false, confidence: null, mode: 'practice',
    attemptNumber: 1, explanationViewedBefore: false, misconceptionIds: [],
  }
  assert.equal(client.call('quizAttemptFromEvent', v1ShapeAsV2), null)
})

test('stored v2 snapshots freeze the diagnosis metadata at submission time', () => {
  const memory = memoryStorage()
  const client = loadClient({ memory })
  const firstQuestion = sampleQuestion({
    id: 'q-change',
    options: [
      { kind: 'text', text: '对' },
      { kind: 'text', text: '错', diagnosis: { id: 'drift', knowledgeId: 'k.old', label: '旧标签', category: 'concept' } },
    ],
  })
  const first = build(client, firstQuestion, [1], { id: 'meta-old', submittedAt: NOW - 3000 })
  const firstEvent = client.callJson('toQuizAttemptEvent', first)
  const secondQuestion = sampleQuestion({
    id: 'q-change',
    options: [
      { kind: 'text', text: '对' },
      { kind: 'text', text: '错', diagnosis: { id: 'drift', knowledgeId: 'k.new', label: '新标签', category: 'calculation' } },
    ],
  })
  const second = build(client, secondQuestion, [1], { id: 'meta-new', submittedAt: NOW - 1000 })
  const secondEvent = client.callJson('toQuizAttemptEvent', second)
  memory.seed(HISTORY_KEY, JSON.stringify({ schemaVersion: 2, events: [firstEvent, secondEvent] }))
  const result = readMemory(client, memory)
  assert.equal(result.attempts[0].misconceptionSnapshots[0].label, '旧标签')
  assert.equal(result.attempts[0].misconceptionSnapshots[0].knowledgeId, 'k.old')
  assert.equal(result.attempts[1].misconceptionSnapshots[0].label, '新标签')
  assert.equal(result.attempts[1].misconceptionSnapshots[0].category, 'calculation')
  assert.equal(result.attempts[1].misconceptionSnapshots[0].knowledgeId, 'k.new')
})

test('v2 events participate in deck purge and pruning like valid quiz events while malformed v2 stays opaque', () => {
  const memory = memoryStorage()
  const client = loadClient({ memory })
  const validA = client.callJson('toQuizAttemptEvent', build(client, v2Question(), [1], { id: 'deck-a-v2', submittedAt: NOW - 3000 }))
  const validB = client.callJson('toQuizAttemptEvent', build(client, v2Question(), [1], { id: 'deck-b-v2', submittedAt: NOW - 2000, deck: { id: 'deck-b', subject: '机器学习' } }))
  const malformed = JSON.parse(JSON.stringify(validA))
  malformed.id = 'deck-a-bad'
  delete malformed.payload.misconceptionSnapshots
  const future = { ...JSON.parse(JSON.stringify(validA)), id: 'deck-a-v3', schemaVersion: 3 }
  const unknown = {
    id: 'deck-a-foreign',
    schemaVersion: 1,
    source: 'reading',
    type: 'reading.done',
    timestamp: NOW - 1000,
    subject: '机器学习',
    knowledgeIds: [],
    payload: { deckId: 'deck-a' },
  }
  const raw = JSON.stringify({ schemaVersion: 2, events: [validA, validB, malformed, future, unknown] })
  memory.seed(HISTORY_KEY, raw)

  const purged = client.callJson('purgeDeckHistory', 'deck-a', memory.storage)
  assert.equal(purged.ok, true)
  assert.equal(purged.removed, 2, 'valid v2 and malformed v2 with readable deckId are removable; v3/foreign are not')
  assert.deepEqual(JSON.parse(memory.peek(HISTORY_KEY)).events.map((event) => event.id), ['deck-b-v2', 'deck-a-v3', 'deck-a-foreign'])

  // Count pruning removes the oldest valid quiz event (v2 included), never opaque entries.
  const prunedMemory = memoryStorage()
  const prunedClient = loadClient({ memory: prunedMemory })
  prunedMemory.seed(HISTORY_KEY, JSON.stringify({ schemaVersion: 2, events: [validA, future, validB] }))
  const appended = prunedClient.callJson('appendAttempt', build(prunedClient, v2Question(), [1], { id: 'newest-v2' }), {
    storage: prunedMemory.storage,
    maxAttempts: 3,
  })
  assert.equal(appended.ok, true)
  assert.equal(appended.pruned, 1)
  const after = JSON.parse(prunedMemory.peek(HISTORY_KEY))
  assert.deepEqual(after.events.map((event) => event.id), ['deck-a-v3', 'deck-b-v2', 'newest-v2'])
})
