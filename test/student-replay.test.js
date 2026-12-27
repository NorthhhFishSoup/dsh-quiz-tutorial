import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DAY, NOW, HISTORY_KEY, HISTORY_BACKUP_KEY, deepFreeze,
  loadClient, makeAttempt, memoryStorage, sampleQuestion,
} from './learning-helpers.mjs'

const knowledgeId = 'gd.convergence'

test('2,000 projected events replay in one window without advancing early or losing IDs', () => {
  const { callJson } = loadClient()
  const attempts = Array.from({ length: 2000 }, (_, index) => makeAttempt({
    id: 'event-' + index,
    questionId: 'question-' + index,
    knowledgeIds: ['os.skill.' + (index % 40)],
    submittedAt: NOW - index * 1000,
  }))
  const view = callJson('buildStudentReviewView', attempts, NOW)
  assert.equal(view.rows.length, 40)
  assert.equal(view.refreshAt, NOW - 1999 * 1000 + DAY)
  for (const row of view.rows) {
    assert.equal(row.independentEvidenceCount, 50)
    assert.equal(row.stage, 1)
    assert.equal(row.status, 'upcoming')
  }
})

function fixture() {
  const memory = memoryStorage()
  const { callJson } = loadClient({ memory })
  const read = () => callJson('readHistory', memory.storage)
  const append = (attempt, options) => callJson('appendAttempt', attempt, { storage: memory.storage, ...options })
  const dashboard = (attempts, period = 'all', now = NOW) =>
    callJson('buildQuizDashboardView', attempts, { now, period })
  const current = () => dashboard(read().attempts).student.rows
  const event = attempt => callJson('toQuizAttemptEvent', attempt)
  const legacy = makeAttempt({
    id: 'first', deckId: 'legacy', questionId: 'q1', submittedAt: NOW - 40 * DAY,
    knowledgeIds: [knowledgeId], mode: 'transfer',
  })
  const modern = (id, submittedAt, selected, questionId = id) => callJson('buildLearningAttempt', {
    id, eventSchemaVersion: 2, submittedAt, selected, mode: 'practice',
    deck: { id: 'current', subject: '机器学习' },
    question: sampleQuestion({
      id: questionId, knowledgeIds: [knowledgeId], verificationTargets: ['always-converges'],
      variant: { type: 'structural', source: { deckId: 'legacy', questionId: 'q1' } },
    }),
  })
  return { callJson, memory, read, append, dashboard, current, event, legacy, modern }
}

test('retained v1/v2 replay ignores future schemas, quarantined payloads, duplicate IDs and future dates', () => {
  const { memory, event, read, legacy, modern, dashboard } = fixture()
  const old = event(legacy)
  const valid = event(modern('second', NOW - 15 * DAY, [0]))
  const quarantine = structuredClone(valid)
  quarantine.id = 'bad'
  delete quarantine.payload.misconceptionSnapshots
  const future = event(modern('clock-skew', NOW + 1, [1]))
  const events = [
    valid, old, { ...valid, id: old.id }, quarantine, future,
    { ...valid, id: 'future', schemaVersion: 3 },
    { ...old, id: 'other', source: 'tutorial', type: 'tutorial.completed' },
  ]
  const raw = JSON.stringify({ schemaVersion: 2, events })
  memory.seed(HISTORY_KEY, raw)
  const stored = read()
  assert.equal(stored.duplicates, 1)
  assert.equal(stored.invalidQuizEvents, 1)
  assert.equal(stored.unrecognizedEvents, 2)
  assert.deepEqual(stored.attempts.map(a => a.id), ['second', 'first', 'clock-skew'])
  const attempts = deepFreeze(stored.attempts)
  const before = { ...memory.stats }
  const { student } = dashboard(attempts)
  assert.equal(student.counts.future, 1)
  assert.equal(student.rows.length, 1)
  const [row] = student.rows
  assert.equal(row.independentEvidenceCount, 2)
  assert.equal(row.successfulEvidenceCount, 2)
  assert.equal(row.firstObservedAt, old.timestamp)
  assert.equal(row.stage, 2)
  assert.equal(row.nextReviewAt, valid.timestamp + 3 * DAY)
  assert.deepEqual(row.misconceptionReferences, [])
  assert.deepEqual(dashboard([...attempts].reverse()).student, student)
  const after = dashboard(attempts, 'all', NOW + 1).student.rows[0]
  assert.equal(after.failedEvidenceCount, 1)
  assert.deepEqual(after.misconceptionReferences, ['always-converges'])
  assert.equal(after.status, 'diagnostic')
  assert.deepEqual(memory.stats, before)
  assert.equal(memory.peek(HISTORY_KEY), raw)
})

test('periods change dashboard counts without promoting a revised question to independent evidence', () => {
  const { append, read, dashboard, legacy, modern } = fixture()
  assert.ok(append(legacy).ok)
  assert.ok(append(modern('second', NOW - 15 * DAY, [0])).ok)
  const revised = { ...legacy, id: 'revised', submittedAt: NOW, questionVersion: 'qfv1:ffffffffffffffff',
    selected: [1], isCorrect: false }
  assert.ok(append(revised).ok)
  const attempts = deepFreeze(read().attempts)
  const all = dashboard(attempts)
  assert.equal(all.filtered.length, 3)
  assert.equal(all.student.rows[0].totalEvidenceCount, 3)
  assert.equal(all.student.rows[0].independentEvidenceCount, 2)
  assert.equal(all.student.rows[0].failedEvidenceCount, 0)
  assert.equal(all.student.rows[0].status, 'overdue')
  for (const [period, expected] of [['7d', 1], ['30d', 2]]) {
    const view = dashboard(attempts, period)
    assert.equal(view.filtered.length, expected)
    assert.deepEqual(view.student, all.student)
  }
})

test('legacy migration, pruning, deck removal and clearing rebuild solely from active storage', () => {
  const { memory, legacy, modern, append, current, callJson } = fixture()
  const raw = JSON.stringify({ schemaVersion: 1, attempts: [legacy] })
  memory.seed(HISTORY_KEY, raw)
  const [original] = current()
  assert.equal(original.stage, 1)
  assert.equal(append(modern('error', NOW - 5 * DAY, [1])).migrated, true)
  assert.equal(memory.peek(HISTORY_BACKUP_KEY), raw)
  assert.equal(current()[0].reviewReason, 'independent_failure')
  const pruned = append({ ...legacy, id: 'latest', questionId: 'q2', submittedAt: NOW }, { maxAttempts: 2 })
  assert.equal(pruned.pruned, 1)
  const [retained] = current()
  assert.equal(retained.firstObservedAt, NOW - 5 * DAY)
  assert.equal(retained.successfulEvidenceCount, 1)
  assert.equal(retained.failedEvidenceCount, 1)
  assert.equal(retained.stage, 1)
  assert.equal(callJson('purgeDeckHistory', 'current', memory.storage).removed, 1)
  const [remaining] = current()
  assert.equal(remaining.totalEvidenceCount, 1)
  assert.equal(remaining.masteryEstimate, original.masteryEstimate)
  assert.deepEqual(remaining.misconceptionReferences, [])
  assert.equal(remaining.nextReviewAt, NOW + DAY)
  assert.equal(callJson('clearLearningHistory', memory.storage).ok, true)
  assert.deepEqual(current(), [])
  assert.equal(memory.peek(HISTORY_BACKUP_KEY), null)
})

test('byte pruning the first encounter does not turn a known repeat into a successful review', () => {
  const { append, legacy, current, event, read } = fixture()
  assert.ok(append(legacy).ok)
  const repeat = { ...legacy, id: 'again', attemptNumber: 2, submittedAt: NOW }
  const maxBytes = Buffer.byteLength(JSON.stringify({ schemaVersion: 2, events: [event(repeat)] }))
  assert.equal(append(repeat, { maxBytes }).pruned, 1)
  assert.deepEqual(read().attempts.map(item => item.id), ['again'])
  const [row] = current()
  assert.equal(row.independentEvidenceCount, 0)
  assert.equal(row.evidenceStatus, 'unknown')
  assert.equal(row.masteryEstimate, null)
  assert.equal(row.status, 'diagnostic')
  assert.equal(row.nextReviewAt, null)
})

test('failed append cannot affect replay or advance a stage', () => {
  const { append, legacy, modern, memory, current } = fixture()
  assert.ok(append(legacy).ok)
  const before = current()
  memory.failures.write = true
  assert.equal(append(modern('unsaved', NOW, [0])).ok, false)
  assert.deepEqual(current(), before)
})
