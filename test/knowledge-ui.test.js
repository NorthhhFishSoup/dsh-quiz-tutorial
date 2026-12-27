/** Render the shipped dashboard and its independently stateful knowledge map. */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  collectElements, deepFreeze, hasRawHtmlProp, loadClient, memoryStorage,
  sampleDeck, sampleQuestion, textContent,
} from './learning-helpers.mjs'

const elements = (tree, type) => collectElements(tree, node => node.type === type)
const button = (tree, label) => elements(tree, 'button').find(node => textContent(node) === label)

function mount(language, decks, options = {}) {
  const memory = memoryStorage()
  const client = loadClient({ memory })
  const dictionary = client.run(language)
  const t = (key, args = {}) => {
    assert.equal(typeof dictionary[key], 'string', 'missing ' + language + ' label ' + key)
    return dictionary[key].replace(/\{(\w+)\}/g, (_, name) => String(args[name]))
  }
  const opened = []
  const slots = []
  let cursor = 0
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: 'Fragment',
    useMemo: fn => fn(),
    useEffect() {},
    useState(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = initial
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }]
    },
  }
  const ui = client.config.factory(name => {
    if (name === 'react') return react
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return { MarkdownText() {} }
    throw new Error(name)
  }).__test
  const dashboard = ui.LearningDashboard({
    t, decks: deepFreeze(decks), attempts: [], onOpenQuestion: (...pair) => opened.push(pair), ...options,
  })
  const [element] = collectElements(dashboard, node => node.type?.name === 'KnowledgeMap')
  const offset = cursor
  const render = () => {
    cursor = offset
    return element ? element.type(element.props) : null
  }
  const search = value => elements(render(), 'input').find(node => node.props.type === 'search')
    .props.onChange({ target: { value } })
  return { t, render, search, memory, opened }
}

const question = skill => sampleQuestion({
  id: 'private-' + skill, knowledgeIds: [skill],
  prompt: 'secret prompt', formula: 'secret formula', verificationTargets: ['secret.misconception'],
})

test('no map for legacy decks with only question labels', () => {
  const { render } = mount('zh', [sampleDeck({ questions: [question('os.vm')] })])
  assert.equal(render(), null)
})

test('map searches across decks, paginates and offers both a deeper prerequisite and the chosen skill', () => {
  const decks = [
    sampleDeck({
      id: 'advanced', subject: 'OS', questions: [question('vm.paging')],
      knowledgeGraph: [
        { id: 'vm.paging', label: 'Paging', prerequisites: ['mem.address'] },
        { id: 'mem.address', label: 'Addressing', prerequisites: ['sys.bits'] },
        ...['a', 'b', 'c', 'd'].map(id => ({ id })),
      ],
    }),
    sampleDeck({
      id: 'intro', subject: 'Systems',
      questions: ['a', 'b', 'c', 'd', 'sys.bits'].map(question),
      knowledgeGraph: [{ id: 'sys.bits', label: '<img src=x> Bits' }],
    }),
  ]
  for (const language of ['zh', 'en']) {
    const { t, render, search, memory, opened } = mount(language, decks)
    const first = render()
    assert.equal(first.type, 'details')
    assert.ok(!first.props.open)
    assert.ok(textContent(first).includes(t('map.limit')))
    assert.equal(elements(first, 'li').length, 5)
    button(first, t('review.more')).props.onClick()
    assert.equal(elements(render(), 'li').length, 2)
    search('  ADDRESSing ')
    assert.equal(elements(render(), 'li').length, 1)
    assert.ok(textContent(render()).includes('Paging (vm.paging)'))
    assert.ok(textContent(render()).includes('<img src=x> Bits (sys.bits)'))
    assert.equal(hasRawHtmlProp(render()), false)
    search('vm.paging')
    const target = render()
    assert.doesNotMatch(JSON.stringify(target), /secret|private-|always-converges/)
    assert.deepEqual(opened, [])
    button(target, t('map.practiceFirst') + ' <img src=x> Bits (sys.bits)').props.onClick()
    button(target, t('map.practice') + ' Paging (vm.paging)').props.onClick()
    assert.deepEqual(opened, [['intro', 'private-sys.bits'], ['advanced', 'private-vm.paging']])
    search('no match')
    assert.ok(textContent(render()).includes(t('map.empty')))
    assert.deepEqual(memory.stats, { reads: 0, writes: 0, removes: 0 })
  }
})

test('issues filter distinguishes cycles, missing IDs and conflicts, without locking fresh practice', () => {
  const decks = [
    sampleDeck({
      id: 'alpha', questions: [question('loop.a')],
      knowledgeGraph: [
        { id: 'loop.a', prerequisites: ['loop.b'] },
        { id: 'loop.b', prerequisites: ['loop.a'] },
        { id: 'conflict', label: 'Label A' },
        { id: 'ordinary', prerequisites: ['missing'] },
      ],
    }),
    sampleDeck({
      id: 'beta', questions: [question('ordinary')],
      knowledgeGraph: [{ id: 'conflict', label: 'Label B' }],
    }),
  ]
  for (const language of ['zh', 'en']) {
    const { t, render, opened } = mount(language, decks)
    elements(render(), 'input').find(node => node.props.type === 'checkbox').props.onChange({ target: { checked: true } })
    const panel = render()
    assert.equal(elements(panel, 'li').length, 4)
    for (const issue of ['cycle', 'missing', 'conflict']) assert.ok(textContent(panel).includes(t('map.issue.' + issue)))
    assert.ok(textContent(panel).includes(t('map.noQuestion')))
    assert.equal(textContent(panel).includes(t('map.practiceFirst')), false)
    button(panel, t('map.practice') + ' loop.a').props.onClick()
    assert.deepEqual(opened, [['alpha', 'private-loop.a']])
  }
})

test('previously answered prerequisites are never offered as fresh questions', () => {
  const deck = sampleDeck({
    id: 'os', questions: [question('a'), question('b')],
    knowledgeGraph: [{ id: 'b', prerequisites: ['a'] }],
  })
  const { t, render } = mount('zh', [deck], { answers: { os: { 'private-a': 0 } } })
  assert.equal(textContent(render()).includes(t('map.practiceFirst')), false)
  assert.equal(button(render(), t('map.practice') + ' a'), undefined)
  assert.ok(button(render(), t('map.practice') + ' b'))
})
