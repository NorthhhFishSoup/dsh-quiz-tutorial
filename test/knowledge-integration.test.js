import assert from 'node:assert/strict'
import test from 'node:test'
import { __internal } from '../index.js'
import { loadClient, NOW, sampleDeck, sampleQuestion } from './learning-helpers.mjs'

test('the map can reach a cross-subject prerequisite outside the top three without changing the card', () => {
  const { callJson, memory } = loadClient()
  const graph = [{ id: 'a', prerequisites: ['z'] }]
  const decks = ['a', 'b', 'c', 'd', 'z'].map(id => {
    const normalized = __internal.normalizeDeck(sampleDeck({
      id, subject: id === 'z' ? 'Math' : 'ML',
      ...(id === 'a' ? { knowledgeGraph: graph } : {}),
      questions: [sampleQuestion({ id, knowledgeIds: [id] })],
    }))
    assert.deepEqual(normalized.errors, [])
    return normalized.deck
  })
  const view = (options = {}) => callJson('buildQuizDashboardView', [], {
    now: NOW, decks, recommendationSubject: 'ML', ...options,
  })
  const result = view()
  assert.deepEqual(result.recommendations.map(row => row.knowledgeId), ['a', 'b', 'c'])
  assert.equal(result.knowledgeGraph.rows[0].nextId, 'z')
  assert.equal(result.knowledgeQuestions.find(row => row.knowledgeId === 'z').subject, 'Math')
  assert.equal(view({ answers: { z: { z: 0 } } }).knowledgeGraph.rows[0].nextId, null)
  const legacy = view({ decks: decks.map(({ knowledgeGraph, ...rest }) => rest) })
  assert.deepEqual(legacy.recommendations, result.recommendations)
  assert.deepEqual(legacy.student, result.student)
  assert.deepEqual(legacy.knowledgeGraph.rows, [])
  assert.equal(memory.stats.writes, 0)
})

test('cross-deck cycle detection agrees with independent transitive closure on seeded graphs', () => {
  const { callJson } = loadClient()
  let seed = 174
  const draw = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 2 ** 32
  const ids = Array.from({ length: 14 }, (_, i) => 'k' + i)
  for (let trial = 0; trial < 80; trial++) {
    const edges = ids.map(id => ids.map(other => id !== other && draw() < 0.12))
    const decks = ids.map((id, i) => ({
      id, knowledgeGraph: [{ id, prerequisites: ids.filter((_, j) => edges[i][j]) }],
    }))
    const result = callJson('buildKnowledgeGraph', decks)
    for (let k = 0; k < ids.length; k++) {
      for (let i = 0; i < ids.length; i++) {
        for (let j = 0; j < ids.length; j++) edges[i][j] ||= edges[i][k] && edges[k][j]
      }
    }
    const cyclic = ids.filter((_, i) => edges[i][i]).sort()
    assert.deepEqual(result.rows.filter(row => row.issues.includes('cycle')).map(row => row.id), cyclic)
    assert.deepEqual(result, callJson('buildKnowledgeGraph', decks.reverse()))
  }
})
