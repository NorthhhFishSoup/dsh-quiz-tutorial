import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { __internal } from '../index.js'
import { tempDirs } from './helpers.mjs'
import { deepFreeze, sampleDeck, sampleQuestion } from './learning-helpers.mjs'

const { normalizeDeck, createDeckTools, loadDecks } = __internal
const withGraph = knowledgeGraph => sampleDeck({
  knowledgeGraph,
  questions: [sampleQuestion({ knowledgeIds: ['gd.optimizer'] })],
})

test('knowledgeGraph is optional and preserves explicit empty metadata, shared ancestors and external references', () => {
  const old = normalizeDeck(sampleDeck())
  assert.deepEqual(old.errors, [])
  assert.equal('knowledgeGraph' in old.deck, false)
  assert.deepEqual(normalizeDeck(withGraph([])).deck.knowledgeGraph, [])
  const graph = deepFreeze([
    { id: ' gd.optimizer ', label: ' 梯度下降 ', prerequisites: ['gd.rate ', 'gd.direction'] },
    { id: 'gd.rate', prerequisites: ['calculus', 'external.topic'] },
    { id: 'gd.direction', prerequisites: ['calculus'] },
    { id: 'calculus' },
    { id: 'constructor', prerequisites: [] },
  ])
  const normalized = normalizeDeck(withGraph(graph))
  assert.deepEqual(normalized.errors, [])
  assert.deepEqual(normalized.deck.knowledgeGraph, [
    { id: 'gd.optimizer', label: '梯度下降', prerequisites: ['gd.rate', 'gd.direction'] },
    ...graph.slice(1),
  ])
  assert.deepEqual(normalizeDeck(normalized.deck), normalized)
})

test('graph validation rejects malformed nodes, non-stable identifiers, duplicate edges and local cycles', () => {
  const invalid = [
    null, {}, [null], [{ id: 'x', extra: 1 }], [{}], [{ id: 1 }], [{ id: 'A' }],
    [{ id: 'a'.repeat(81) }], [{ id: 'x' }, { id: ' x ' }],
    ...[null, 0, ' ', 'x'.repeat(101), 'a\nb', 'a\tb', '<b>label</b>'].map(label => [{ id: 'x', label }]),
    ...[null, 'x', [false], [''], ['A'], ['x '], ['y', ' y ']].map(prerequisites => [{ id: 'x', prerequisites }]),
    [{ id: 'ok' }, { id: 'x', prerequisites: ['y'] }, { id: 'y', prerequisites: ['x'] }],
  ]
  for (const graph of invalid) {
    const result = normalizeDeck(withGraph(graph))
    assert.equal(result.deck, undefined, JSON.stringify(graph))
    assert.match(result.errors.join(' '), /knowledgeGraph/)
  }
  const legacy = normalizeDeck(withGraph([{ id: '旧标签' }]), { allowLegacyKnowledgeIds: true })
  assert.match(legacy.errors.join(' '), /knowledgeGraph/)
})

test('the largest valid local chain and external prerequisite list fit exactly, overflow and deep cycles fail', () => {
  const graph = Array.from({ length: 200 }, (_, i) => ({
    id: 'k' + i, prerequisites: i < 199 ? ['k' + (i + 1)] : [],
  }))
  graph[199] = {
    id: 'k199', label: '字'.repeat(100),
    prerequisites: Array.from({ length: 20 }, (_, i) => 'external-' + i),
  }
  assert.deepEqual(normalizeDeck(withGraph(graph)).deck.knowledgeGraph, graph)
  assert.match(normalizeDeck(withGraph([...graph, { id: 'extra' }])).errors[0], /200/)
  graph[199].prerequisites.push('extra')
  assert.match(normalizeDeck(withGraph(graph)).errors[0], /20/)
  graph[199].prerequisites = ['k0']
  assert.match(normalizeDeck(withGraph(graph)).errors[0], /环/)
})

test('save enforces graph validity before overwrite, while file reads preserve valid questions and report ignored graphs', async t => {
  const dirs = tempDirs()
  t.after(() => dirs.cleanup())
  const { saveDeckTool } = createDeckTools(dirs)
  assert.match(saveDeckTool.description, /knowledgeGraph[\s\S]*prerequisites/)
  const save = deck => saveDeckTool.execute({ deck: JSON.stringify(deck) })
  const good = withGraph([{ id: 'gd.optimizer', prerequisites: ['outside'] }])
  assert.equal((await save(good)).ok, true)
  const file = join(dirs.userDir, good.id + '.json')
  const original = readFileSync(file, 'utf8')
  const before = loadDecks(dirs)
  assert.deepEqual(before.errors, [])
  assert.deepEqual(before.decks[0].knowledgeGraph, good.knowledgeGraph)
  const invalid = withGraph([{ id: 'a', prerequisites: ['a'] }])
  assert.equal((await save(invalid)).code, 'invalid-deck')
  assert.equal(readFileSync(file, 'utf8'), original)
  const raw = JSON.stringify(invalid)
  writeFileSync(file, raw)
  const after = loadDecks(dirs)
  assert.equal(after.decks.length, 1)
  assert.equal('knowledgeGraph' in after.decks[0], false)
  assert.deepEqual(after.decks[0].questions, before.decks[0].questions)
  assert.match(after.errors.join(' '), /deck-a\.json.*knowledgeGraph.*忽略/)
  assert.equal(readFileSync(file, 'utf8'), raw)
  writeFileSync(file, JSON.stringify({ ...invalid, questions: [] }))
  assert.equal(loadDecks(dirs).decks.length, 0, 'only graph errors are recoverable')
})
