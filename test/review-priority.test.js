import test from 'node:test'
import assert from 'node:assert/strict'
import { DAY, NOW, deepFreeze, loadClient, makeAttempt } from './learning-helpers.mjs'

test('an unresolved older misconception outranks improving IDs in the limited review request across periods', () => {
  const { callJson } = loadClient()
  const common = { eventSchemaVersion: 2, knowledgeIds: ['os.vm'], subject: 'OS' }
  const attempts = deepFreeze([
    ...['a', 'b', 'c', 'z'].map((id, i) => makeAttempt({
      ...common, id: 'error-' + id, questionId: 'original-' + id,
      submittedAt: NOW - (44 - i) * DAY, selected: [1], isCorrect: false,
      misconceptionIds: [id], misconceptionSnapshots: [{ id, optionIndexes: [1] }],
    })),
    ...['a', 'b', 'c'].map((id, i) => makeAttempt({
      ...common, id: 'success-' + id, questionId: 'check-' + id,
      submittedAt: NOW - (3 - i) * DAY, verificationTargets: [id], misconceptionSnapshots: [],
    })),
  ])
  const full = callJson('buildQuizDashboardView', attempts, { now: NOW })
  assert.deepEqual(Object.fromEntries(full.diagnosis.plan.targets.map(t => [t.id, t.state])), {
    a: 'improving', b: 'improving', c: 'improving', z: 'suspected',
  })
  const { rows } = callJson('buildStudentReviewView', attempts, NOW)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].misconceptionReferences[0], 'z')
  assert.deepEqual([...rows[0].misconceptionReferences].sort(), ['a', 'b', 'c', 'z'])
  for (const period of ['all', '7d', '30d']) {
    const dashboard = callJson('buildQuizDashboardView', attempts, { now: NOW, period })
    assert.equal(dashboard.filtered.length, period === 'all' ? 7 : 3)
    assert.deepEqual(dashboard.student.rows, rows)
    const request = callJson('buildReviewGenerationRequest', dashboard.student.rows, { language: 'en' })
    const [target] = JSON.parse(request.split('```json\n')[1].split('\n```')[0])
    assert.equal(target.verificationTargets[0], 'z')
    assert.ok(target.verificationTargets.length <= 3)
  }
})
