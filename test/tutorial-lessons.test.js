import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClient, NOW } from './learning-helpers.mjs'

const client = loadClient()
function start(goal, topicKnowledgeIds = []) {
  return client.callJson('startTutorial', {
    courseId: 'os', sessionId: 'tut-demo', goal, topicKnowledgeIds, materialRefs: [],
  }, NOW).session
}
function move(session, type, fields = {}) {
  const result = client.callJson('advanceTutorial', session, {
    type, revision: session.revision, ...fields,
  }, session.updatedAt + 1)
  assert.equal(result.ok, true, type)
  return result.session
}
function review(session, fields = {}, decision = 'confirm') {
  const rubric = {
    claim: 'private claim', observed: '', missing: '', misconception: '', explanation: 'private notes',
    knowledgeIds: [], inconclusive: false, ...fields,
  }
  return move(move(session, 'respond'), 'review', decision === 'reject' ? { decision } : { decision, rubric })
}
const lesson = (session, english = false) => client.call('tutorialLesson', session, english)
const next = session => client.call('tutorialNext', session)

test('each supported topic provides distinct bilingual steps and three progressive hints', () => {
  for (const initial of [start('理解 GQA'), start('Understanding mutexes'), start('unknown topic')]) {
    const states = [initial, ...['explain', 'example', 'counterexample', 'selfExplain', 'verify', 'skip',
      'summarize', 'respond'].map(type => move(initial, type)), review(initial),
    move(initial, 'prerequisite', { knowledgeId: 'intro' })]
    let current = initial
    for (let i = 0; i < 3; i++) states.push(current = move(current, 'hint'))
    for (const english of [true, false]) {
      const texts = states.map(session => lesson(session, english))
      assert.equal(new Set(texts).size, states.length)
      for (const text of texts) {
        assert.equal(typeof text, 'string')
        assert.equal(/[一-龥]/u.test(text), !english)
        assert.doesNotMatch(text, /undefined|private/)
      }
    }
    for (const session of states) {
      assert.ok(client.callJson('tutorialActions', session).includes(next(session)))
    }
  }
})

test('topic selection distinguishes head sharing and atomic acquisition, without reusing an unrelated goal', () => {
  assert.match(lesson(start('理解分组查询注意力')), /KV/)
  assert.match(lesson(start('Attention', ['cs336.gqa']), true), /KV/)
  assert.match(lesson(move(start('互斥锁'), 'explain')), /原子/)
  assert.match(lesson(move(start('os', ['os.mutex']), 'counterexample'), true), /thread/i)
  assert.doesNotMatch(lesson(start('smutexcode with <private>')), /锁|private/)
  const prerequisite = move(start('GQA'), 'prerequisite', { knowledgeId: 'attention' })
  assert.match(lesson(prerequisite), /attention/)
  assert.doesNotMatch(lesson(move(prerequisite, 'hint')), /GQA/)
  assert.match(lesson(move(prerequisite, 'verify')), /KV/)
})

test('review flags affect both guidance and recommendation without inferring mastery', () => {
  const initial = start('GQA')
  for (const [fields, decision, expected, pattern] of [
    [{ misconception: 'private' }, 'confirm', 'counterexample', /误区/],
    [{ missing: 'private' }, 'correct', 'hint', /缺失/],
    [{ inconclusive: true, misconception: 'private' }, 'confirm', 'selfExplain', /不确定/],
    [{}, 'reject', 'ask', /拒绝/],
    [{}, 'confirm', 'verify', /验证/],
  ]) {
    const reviewed = review(initial, fields, decision)
    assert.equal(next(reviewed), expected)
    assert.match(lesson(reviewed), pattern)
    assert.doesNotMatch(lesson(reviewed), /private/)
  }
  const exhausted = ['hint', 'hint', 'hint'].reduce((s, type) => move(s, type), initial)
  assert.equal(next(review(exhausted, { missing: 'details' })), 'explain')
  const checked = review(move(initial, 'verify'))
  assert.equal(next(checked), 'summarize')
  assert.equal(next(move(checked, 'summarize')), 'finish')
  assert.equal(next(move(initial, 'pause')), 'resume')
  for (const state of [move(initial, 'finish'), move(initial, 'cancel'), null, {}]) assert.equal(next(state), null)
})
