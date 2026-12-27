import assert from 'node:assert/strict'
import test from 'node:test'
import { deepFreeze, loadClient, NOW } from './learning-helpers.mjs'

const { callJson: call, memory } = loadClient()
const initial = {
  sessionId: 'tut-001', courseId: 'os', goal: 'How does a mutex guarantee atomicity?',
  topicKnowledgeIds: ['mutex'], materialRefs: [],
}
const candidate = {
  claim: 'Acquisition is atomic', observed: 'Correct API', missing: 'The primitive',
  misconception: 'An ordinary read then write suffices', explanation: 'Consider two readers',
  knowledgeIds: ['mutex'], inconclusive: true,
}
const start = (input = {}, time = NOW) => call('startTutorial', deepFreeze({ ...initial, ...input }), time)
const advance = (s, type, extra = {}, time = NOW) =>
  call('advanceTutorial', deepFreeze(s), deepFreeze({ type, revision: s.revision, ...extra }), time)

function run(actions, input = {}) {
  const { session, event } = start(input)
  assert.equal(call('validateTutorialTransition', null, { ok: true, session, event }), true)
  const events = [event]
  let current = session
  for (const action of actions) {
    const { type, ...extra } = typeof action === 'string' ? { type: action } : action
    assert.ok(call('tutorialActions', current).includes(type), type)
    const result = advance(current, type, extra)
    assert.equal(result.ok, true, type)
    assert.equal(call('validateTutorialTransition', current, result), true)
    assert.equal(call('validateTutorialEvent', result.event), true)
    assert.equal(call('validateLearningEnvelope', result.event).kind, 'v1')
    assert.equal(call('quizAttemptFromEvent', result.event), null)
    events.push(result.event)
    current = result.session
  }
  assert.equal(call('validateTutorialReplay', current, events), true)
  return { session: current, events }
}

test('Mutex: candidate review preserves only learner-approved flags, never grades or assessor prose', () => {
  const before = { ...memory.stats }
  const actions = ['respond', { type: 'review', decision: 'correct', rubric: candidate },
    'counterexample', 'hint', 'example', 'ask', 'selfExplain', 'respond', 'verify', 'summarize', 'finish']
  const result = run(actions)
  assert.deepEqual(run(actions), result)
  assert.equal(result.session.status, 'completed')
  assert.equal(result.events[1].payload.exposed, false)
  assert.equal(result.events[3].payload.exposed, true)
  assert.deepEqual(result.events[2].payload.review, {
    decision: 'correct', inconclusive: true, hasMissing: true, hasMisconception: true,
  })
  assert.ok(result.events.every(e => !JSON.stringify(e).includes(initial.goal)))
  assert.ok(!JSON.stringify(result).includes(candidate.misconception))
  assert.deepEqual(call('attemptsFromEvents', result.events), [])
  assert.deepEqual(memory.stats, before)
})

test('GQA: bounded prerequisite detours, no prior attempts or course tags required', () => {
  const input = { topicKnowledgeIds: [], courseId: 'cs336', goal: 'GQA' }
  const prereq = knowledgeId => ({ type: 'prerequisite', knowledgeId })
  const { events, session } = run([prereq('attention'), 'respond', { type: 'review', decision: 'reject' },
    'explain', 'skip', prereq('kv'), prereq('attention'), 'hint', 'hint', 'hint',
    'verify', 'pause', 'resume', 'summarize'], input)
  assert.equal(session.checkpoints.length, 12)
  assert.equal(session.prerequisiteId, null)
  assert.deepEqual(events[2].knowledgeIds, ['attention'])
  assert.deepEqual(events.at(-1).knowledgeIds, [])
  assert.equal(session.review, null)
  assert.equal(events[3].payload.review.decision, 'reject')
  assert.equal(session.hintLevel, 3)
  assert.equal(session.fallbackCount, 3)
  assert.equal(advance(session, 'hint').error, 'illegal')
  assert.equal(advance(session, 'prerequisite', { knowledgeId: 'kv' }).error, 'illegal')
  assert.equal(advance(session, 'explain').ok, true)
})

test('stale, duplicate and invalid transitions emit no event and cannot revive a closed session', () => {
  const { session } = start()
  const paused = advance(session, 'pause').session
  assert.deepEqual(call('tutorialActions', paused), ['resume', 'cancel'])
  assert.deepEqual(advance(paused, 'resume', { revision: 1 }), { ok: false, error: 'stale' })
  assert.equal(advance(session, 'pause', {}, NOW - 1).error, 'stale')
  assert.equal(advance(paused, 'finish').error, 'illegal')
  assert.equal(advance(session, 'review', { decision: 'reject' }).error, 'illegal')
  assert.equal(advance(session, 'respond', { answer: 'private' }).error, 'invalid')
  assert.equal(advance(session, 'ask', { source: 'agent' }).error, 'invalid')
  for (const closed of [advance(paused, 'cancel').session, advance(session, 'finish').session]) {
    assert.deepEqual(call('tutorialActions', closed), [])
    assert.deepEqual(advance(closed, 'resume'), { ok: false, error: 'illegal' })
  }
})

test('bounded goals, topic IDs, timestamps and authorized reference shape', () => {
  const ref = { courseId: 'os', materialId: 'threads', startLine: 1, endLine: 200, sha256: 'a'.repeat(64) }
  assert.equal(start({ materialRefs: [ref], goal: 'x'.repeat(240) }).ok, true)
  for (const edit of [{ courseId: 'foreign' }, { startLine: 0 }, { endLine: 201 },
    { path: '../' }, { materialId: 'con' }, { materialId: '../os' }, { sha256: 'not-a-hash' }]) {
    assert.equal(start({ materialRefs: [{ ...ref, ...edit }] }).ok, false)
  }
  for (const input of [{ topicKnowledgeIds: ['a', 'b', 'c', 'd'] }, { topicKnowledgeIds: ['a', 'a'] },
    { topicKnowledgeIds: ['INVALID'] }, { courseId: '' }, { sessionId: 'x'.repeat(81) }, { goal: ' ' },
    { goal: 'x'.repeat(241) }, { goal: 'x\n' }, { materialRefs: [ref, ref] }, { progress: 1 }]) {
    assert.deepEqual(start(input), { ok: false, error: 'invalid' })
  }
  for (const time of [-1, 0.5, NaN, Infinity]) assert.equal(start({}, time).ok, false)
})

test('rubric allowlist prevents identity substitution, unauthorized fields and automatic recording', () => {
  const s = run(['respond', 'pause', 'resume']).session
  const review = rubric => advance(s, 'review', { decision: 'confirm', rubric })
  assert.equal(review(candidate).ok, true)
  for (const delta of [{ claim: '' }, { source: 'quiz' }, { knowledgeIds: ['other'] }, { knowledgeIds: [] },
    { courseId: 'other' }, { correct: true }, { inconclusive: 'no' }, { observed: 'x'.repeat(241) }]) {
    assert.equal(review({ ...candidate, ...delta }).ok, false)
  }
  assert.equal(advance(s, 'review', { decision: 'reject', rubric: candidate }).ok, false)
  assert.equal(advance(s, 'review', { decision: 'reject' }).ok, true)
  assert.equal(advance(s, 'review', { decision: 'confirm' }).ok, false)
})

test('strict replay rejects unknown schema, forged provenance and valid-looking but impossible transitions', () => {
  const { session, events } = run(['explain', 'pause', 'resume', 'ask'])
  for (const delta of [{ schemaVersion: 2 }, { status: 'unknown' }, { review: {} }, { score: 1 }]) {
    assert.equal(call('validateTutorialSession', { ...session, ...delta }), false)
  }
  for (const delta of [{ source: 'quiz' }, { schemaVersion: 2 }, { subject: 'other' },
    { payload: { ...events[1].payload, answer: 'X' } }, { type: 'tutorial.future' }]) {
    assert.equal(call('validateTutorialEvent', { ...events[1], ...delta }), false)
  }
  const forged = structuredClone(events)
  forged[3].payload.action = 'pause'
  assert.equal(call('validateTutorialEvent', forged[3]), true)
  assert.equal(call('validateTutorialReplay', session, forged), false)
  assert.equal(call('validateTutorialReplay', session, events.slice(1)), false)
  const previous = start().session
  const altered = advance(previous, 'ask')
  altered.session.goal = 'Substitute'
  assert.equal(call('validateTutorialTransition', previous, altered), false)
})

test('review must describe precisely the recorded skill and clears for a new response', () => {
  const a = start({ topicKnowledgeIds: ['mutex', 'atomic'] }).session
  const review = (s, rubric) => advance(s, 'review', { decision: 'confirm', rubric })
  assert.equal(review(advance(a, 'respond').session, candidate).ok, false)
  const b = advance(a, 'prerequisite', { knowledgeId: 'load' }).session
  const c = advance(b, 'respond').session
  assert.equal(review(c, candidate).ok, false)
  const d = review(c, { ...candidate, knowledgeIds: ['load'] })
  assert.deepEqual(d.event.knowledgeIds, ['load'])
  assert.equal(advance(advance(d.session, 'verify').session, 'respond').session.review, null)
})

test('reviews never migrate to or from a prerequisite', () => {
  const prerequisite = { type: 'prerequisite', knowledgeId: 'atomic' }
  const review = { type: 'review', decision: 'confirm', rubric: candidate }
  assert.equal(run(['respond', review, prerequisite]).session.review, null)
  const adjusted = { ...review, rubric: { ...candidate, knowledgeIds: ['atomic'] } }
  const { session, events } = run([prerequisite, 'respond', adjusted, 'verify'])
  assert.equal(session.review, null)
  assert.deepEqual(events[3].knowledgeIds, ['atomic'])
  assert.equal(events[3].payload.review.hasMisconception, true)
})
