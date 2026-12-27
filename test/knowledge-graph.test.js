import assert from 'node:assert/strict'
import test from 'node:test'
import { deepFreeze, loadClient, NOW, sampleDeck, sampleQuestion } from './learning-helpers.mjs'

const { callJson, memory } = loadClient()
const question = id => ({ id: 'q-' + id, knowledgeIds: [id] })
const declaration = (id, ...prerequisites) => ({ id, prerequisites })
const deck = (knowledgeGraph, ids = []) => ({ knowledgeGraph, questions: ids.map(question) })
const graph = (decks, rows = [], candidates) => callJson('buildKnowledgeGraph',
  deepFreeze(decks), deepFreeze({ rows }), deepFreeze(candidates))
const byId = view => new Map(view.rows.map(row => [row.id, row]))

test('legacy decks stay graph-free and no edges are inferred from co-occurrence', () => {
  const legacy = { questions: [{ knowledgeIds: ['a', 'b', 'old ID'] }] }
  assert.deepEqual(graph([legacy, deck([])]), { rows: [], issueCount: 0 })
  const view = graph([legacy, deck([declaration('c', 'b')])])
  assert.deepEqual(view.rows.map(row => row.id), ['a', 'b', 'c'])
  assert.deepEqual(view.rows[0].dependents, [])
  assert.deepEqual(view.rows[1].dependents, ['c'])
  assert.equal(view.rows[2].nextId, null, 'a multi-skill item cannot verify b independently')
  assert.equal(view.issueCount, 0)
})

test('cross-deck definitions merge deterministically, including omitted versus explicit prerequisites', () => {
  const a = deck([{ id: 'x', label: 'X' }, declaration('y', 'b', 'a')], ['a'])
  const b = deck([declaration('x', 'y'), declaration('y', 'a', 'b')], ['b'])
  const before = { ...memory.stats }
  const view = graph([a, b])
  assert.deepEqual(graph([b, a]), view)
  assert.equal(view.issueCount, 0)
  assert.deepEqual(byId(view).get('x'), {
    id: 'x', label: 'X', prerequisites: ['y'], dependents: [], issues: [], nextId: 'a',
  })
  assert.deepEqual(byId(view).get('y').prerequisites, ['a', 'b'])
  assert.deepEqual(memory.stats, before)
})

test('missing, conflicting and cyclic nodes are reported once without contaminating unrelated components', () => {
  const a = deck([
    declaration('a', 'b'), declaration('c', 'a', 'base'), { id: 'name', label: 'One' },
    declaration('x', 'unknown'), declaration('ok', 'base'), declaration('edge'),
  ], ['a', 'base', 'name', 'edge'])
  const b = deck([
    declaration('b', 'a'), { id: 'name', label: 'Two' }, declaration('edge', 'base'),
    declaration('child', 'edge'), declaration('grandchild', 'child', 'base'),
  ], ['b'])
  const view = graph([a, b])
  assert.deepEqual(graph([b, a]), view)
  const rows = byId(view)
  assert.equal(view.issueCount, 5)
  for (const id of ['a', 'b']) assert.deepEqual(rows.get(id).issues, ['cycle'])
  assert.deepEqual(rows.get('c').issues, [], 'an affected descendant is not a cycle member')
  assert.deepEqual(rows.get('unknown').issues, ['missing'])
  assert.deepEqual(rows.get('unknown').dependents, ['x'])
  assert.deepEqual(rows.get('name').issues, ['conflict'])
  assert.equal(rows.get('name').label, '')
  assert.deepEqual(rows.get('edge').issues, ['conflict'])
  for (const id of ['a', 'b', 'c', 'edge', 'child', 'grandchild', 'x']) assert.equal(rows.get(id).nextId, null)
  assert.equal(rows.get('ok').nextId, 'base')
})

test('next practice uses the deepest eligible prerequisite, with stable ID ties and no changes to mastery', () => {
  const decks = [deck([
    declaration('goal', 'a', 'mid'), declaration('mid', 'b', 'c'), declaration('c', 'no-item'),
    { id: 'no-item' },
  ], ['goal', 'a', 'mid', 'b', 'c'])]
  const state = (knowledgeId, independentEvidenceCount, status) => ({
    knowledgeId, independentEvidenceCount, status, masteryEstimate: 0.99,
  })
  const next = (states, candidates) => byId(graph(decks, states, candidates)).get('goal').nextId
  assert.equal(next([]), 'b')
  const settled = state('b', 2, 'upcoming')
  assert.equal(next([settled]), 'c')
  assert.equal(next([state('b', 1, 'upcoming')]), 'b')
  for (const status of ['diagnostic', 'due', 'overdue']) assert.equal(next([state('b', 3, status)]), 'b')
  assert.equal(next([], [{ knowledgeId: 'c' }, { knowledgeId: 'a' }]), 'c')
  assert.equal(next([], [{ knowledgeId: 'a' }, { knowledgeId: 'no-item' }]), 'a')
  assert.equal(next([], []), null)
  assert.equal(next([], [{ knowledgeId: 'goal' }]), null)
})

test('a diamond graph reports genuine cycles without mistaking shared dependencies for back edges', () => {
  const view = graph([deck([
    declaration('goal', 'left', 'right'), declaration('left', 'common'), declaration('right', 'common'),
    declaration('common', 'root'), declaration('self', 'self'),
  ], ['common', 'root'])])
  const rows = byId(view)
  assert.equal(view.issueCount, 1)
  assert.deepEqual(rows.get('self').issues, ['cycle'])
  assert.equal(rows.get('goal').nextId, 'root')
  assert.deepEqual(rows.get('common').dependents, ['left', 'right'])
})

test('dashboard excludes old answers from prerequisite suggestions without locking the dependent item', () => {
  const current = sampleDeck({
    questions: ['a', 'b', 'goal'].map(id => sampleQuestion({ id, knowledgeIds: [id] })),
    knowledgeGraph: [declaration('goal', 'a', 'b')],
  })
  const view = callJson('buildQuizDashboardView', [], {
    now: NOW, decks: [current], answers: { [current.id]: { a: 0 } },
  })
  assert.equal(byId(view.knowledgeGraph).get('goal').nextId, 'b')
  assert.deepEqual(view.knowledgeQuestions.map(item => item.knowledgeId), ['b', 'goal'])
  assert.deepEqual(view.student.rows, [])
})

test('long chains spanning many decks avoid recursion and select the root in one pass', () => {
  const length = 12_000
  const decks = []
  for (let start = 0; start < length; start += 200) {
    const nodes = Array.from({ length: 200 }, (_, offset) => {
      const n = start + offset
      return n === length - 1 ? { id: 'n' + n } : declaration('n' + n, 'n' + (n + 1))
    })
    decks.push(deck(nodes, nodes.map(node => node.id)))
  }
  const view = graph(decks)
  assert.equal(view.rows.length, length)
  assert.equal(view.issueCount, 0)
  assert.equal(byId(view).get('n0').nextId, 'n11999')
})
