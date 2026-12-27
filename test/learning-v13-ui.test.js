/**
 * A5 UI acceptance coverage for v1.3.0.
 *
 * Renders the shipped bundle with a tiny stateful React double so targeted
 * copy actions can be clicked and the resulting UI inspected. The mistake
 * notebook is reached through the real QuizPage/NotebookMain/MistakeCard
 * component chain; the dashboard is rendered directly.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'

import {
  HISTORY_KEY,
  NOW,
  ROOT,
  collectElements,
  deepFreeze,
  hasRawHtmlProp,
  loadClient,
  memoryStorage,
  sampleDeck,
  sampleQuestion,
  textContent,
} from './learning-helpers.mjs'

const T = NOW
const PAGE_STATE_KEY = 'dsh-quiz:state:v1'

const TARGETS = {
  sem: 'sem.permits.negative',
  vm: 'vm.pagefault.no-pte-update',
}

// Deliberately HTML-shaped: it must travel as text through MathText, never as
// markup, and must remain inert inside the copied plain-text request.
const SEM_LABEL = '<img src=x onerror=alert(1)> 允许信号量计数为负'
const VM_LABEL = '页错误不更新页表'

const hasClass = (node, name) => {
  const value = node?.props?.className
  return typeof value === 'string' && value.split(/\s+/).includes(name)
}

const findComponent = (tree, name) => collectElements(
  tree,
  (node) => typeof node.type === 'function' && node.type.name === name,
)

function makeT(dictionary) {
  return (key, params = {}) => {
    const template = dictionary[key]
    if (typeof template !== 'string') return key
    return template.replace(/\{(\w+)\}/g, (match, name) => (
      params && Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match
    ))
  }
}

/* ----------------------------------------------------------- UI harness */

/**
 * Load the generated bundle with a React double that keeps hook state per
 * logical component (so clicks can re-render) and lets the caller render the
 * shipped page in its post-fetch "ready" state without touching the network.
 */
function createUiHarness({
  language = 'zh',
  memory = memoryStorage(),
  readyDecks = undefined,
  navigator = undefined,
  useEffect = () => {},
  onStateChange = () => {},
} = {}) {
  const source = readFileSync(join(ROOT, 'client.js'), 'utf8')
  const fetchCalls = []
  const fetchFn = async (...args) => {
    fetchCalls.push(args)
    throw new Error('unexpected network request in a UI test')
  }
  let config = null
  const baseWindow = {
    __ModuleLoader__: { load(candidate) { config = candidate } },
    location: { href: 'http://127.0.0.1:3080/' },
    localStorage: memory.storage,
    confirm: () => true,
    fetch: fetchFn,
    setTimeout,
    clearTimeout,
  }
  const document = {
    currentScript: null,
    createElement() {
      return { dataset: {}, textContent: '', remove() {}, setAttribute() {} }
    },
    head: { appendChild() {} },
  }
  const context = vm.createContext({
    window: baseWindow,
    document,
    console,
    URL,
    localStorage: memory.storage,
    fetch: fetchFn,
    setTimeout,
    clearTimeout,
    structuredClone,
  })
  // A deliberately absent clipboard (undefined) must still be safe.
  context.navigator = navigator
  baseWindow.navigator = navigator
  vm.runInContext(source, context, { filename: 'client.js' })
  assert.ok(config, 'client.js must register its module loader')

  const stores = new Map()
  let currentStore = null
  const thisStore = () => {
    assert.ok(currentStore, 'hook called outside a component render')
    return currentStore
  }
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: 'Fragment',
    useCallback: (fn) => fn,
    useEffect,
    useLayoutEffect() {},
    useMemo: (fn) => fn(),
    useReducer(reducer, initial, init) {
      const store = thisStore()
      const index = store.cursor++
      if (!(index in store.slots)) {
        store.slots[index] = typeof init === 'function' ? init(initial) : initial
      }
      return [store.slots[index], (action) => {
        store.slots[index] = reducer(store.slots[index], action)
      }]
    },
    useRef(initial) {
      const store = thisStore()
      const index = store.cursor++
      if (!(index in store.slots)) store.slots[index] = { current: initial }
      return store.slots[index]
    },
    useState(initial) {
      const store = thisStore()
      const index = store.cursor++
      if (!(index in store.slots)) {
        let value = typeof initial === 'function' ? initial() : initial
        // Only QuizPage's initial empty snapshot matches this shape; replace it
        // with the state the page reaches after its successful deck fetch.
        if (readyDecks !== undefined && value !== null && typeof value === 'object'
          && value.status === 'loading' && Array.isArray(value.decks) && value.decks.length === 0) {
          value = { status: 'ready', decks: readyDecks, errors: [] }
        }
        store.slots[index] = value
      }
      return [store.slots[index], (next) => {
        store.slots[index] = typeof next === 'function' ? next(store.slots[index]) : next
        onStateChange()
      }]
    },
    useSyncExternalStore: (subscribe, snapshot) => snapshot(),
  }

  const exported = config.factory((name) => {
    if (name === 'react') return react
    if (name === '@deepseek-ai/dsh-client-ui-primitives') {
      return { MarkdownText() { return null }, FenceCodeBlock: null, MarkdownDelegateProvider: null }
    }
    throw new Error(`unexpected require(${name})`)
  })
  const run = (expression) => vm.runInContext(expression, context, { filename: 'ui-test.js' })
  const call = (name, ...args) => {
    const fn = run(name)
    if (typeof fn !== 'function') throw new TypeError(`${name} is not callable`)
    return fn(...args)
  }
  const callJson = (name, ...args) => {
    const value = call(name, ...args)
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
  }
  const dictionary = run(language)
  const t = makeT(dictionary)
  const ui = exported.__test

  function renderKeyed(key, fn) {
    let store = stores.get(key)
    if (!store) {
      store = { slots: [], cursor: 0 }
      stores.set(key, store)
    }
    store.cursor = 0
    const previous = currentStore
    currentStore = store
    try {
      return fn()
    } finally {
      currentStore = previous
    }
  }

  const renderPage = (props = {}) => renderKeyed('QuizPage', () => ui.QuizPage({
    t, onBack() {}, ...props,
  }))
  const renderDashboard = (props) => renderKeyed('LearningDashboard', () => ui.LearningDashboard({
    t, ...props,
  }))

  return {
    ui, t, dictionary, memory, fetchCalls, run, call, callJson,
    renderKeyed, renderPage, renderDashboard,
  }
}

/* -------------------------------------------------------------- fixtures */

function semQuestion(id, family = 'legacy.family') {
  return sampleQuestion({
    id,
    topic: '信号量',
    prompt: '计数为 0 时执行 P 操作会发生什么？',
    options: [
      { kind: 'text', text: '阻塞等待' },
      {
        kind: 'text',
        text: '计数可以减为负',
        diagnosis: { id: TARGETS.sem, knowledgeId: 'os.semaphore', label: SEM_LABEL, category: 'concept' },
      },
      { kind: 'text', text: 'V 操作让计数减一' },
    ],
    answer: 0,
    knowledgeIds: ['os.semaphore'],
    variantFamilyId: family,
  })
}

function vmSupportQuestion() {
  return sampleQuestion({
    id: 'q-vm-support',
    topic: '虚拟内存',
    prompt: '缺页处理完成后必须做什么？',
    options: [
      { kind: 'text', text: '更新页表后重试指令' },
      {
        kind: 'text',
        text: '不更新页表直接重试',
        diagnosis: { id: TARGETS.vm, knowledgeId: 'os.vm.pagefault', label: VM_LABEL, category: 'concept' },
      },
      { kind: 'text', text: '立即结束进程' },
    ],
    answer: 0,
    knowledgeIds: ['os.vm'],
    variantFamilyId: 'vm.family',
  })
}

function vmVerifyQuestion() {
  return sampleQuestion({
    id: 'q-vm-verify',
    topic: '虚拟内存',
    prompt: '独立验证：缺页时必须更新页表吗？',
    options: [
      { kind: 'text', text: '必须更新页表后重试' },
      { kind: 'text', text: '不必更新页表' },
    ],
    answer: 0,
    knowledgeIds: ['os.vm'],
    verificationTargets: [TARGETS.vm],
    variantFamilyId: 'vm.family',
    variant: {
      type: 'structural',
      source: { deckId: 'deck-deleted', questionId: 'q-vm-support', questionVersion: 'qfv1:0123456789abcdef' },
    },
  })
}

function vmRelatedQuestion() {
  return sampleQuestion({
    id: 'q-vm-related',
    topic: '虚拟内存',
    prompt: '迁移题：换页策略改变后缺页处理是否变化？',
    options: [
      { kind: 'text', text: '仍然必须先更新页表' },
      {
        kind: 'text',
        text: '不用更新页表',
        diagnosis: { id: TARGETS.vm, knowledgeId: 'os.vm.pagefault', label: VM_LABEL, category: 'concept' },
      },
    ],
    answer: 0,
    knowledgeIds: ['os.vm'],
    variantFamilyId: 'vm.family',
    variant: { type: 'transfer' },
  })
}

function buildAttempt(client, { id, deck, question, selected, submittedAt, mode = 'practice' }) {
  return client.callJson('buildLearningAttempt', {
    id,
    deck,
    question,
    selected,
    confidence: 3,
    submittedAt,
    startedAt: submittedAt - 1000,
    mode,
    explanationViewedBefore: false,
    eventSchemaVersion: 2,
  })
}

function prepareData() {
  const client = loadClient({ memory: memoryStorage() })
  const semDeleted = semQuestion('q-sem-deleted')
  const vmSupport = vmSupportQuestion()
  const semLive = semQuestion('q-sem-live')
  const vmVerify = vmVerifyQuestion()
  const vmRelated = vmRelatedQuestion()

  const deletedDeck = sampleDeck({
    id: 'deck-deleted',
    title: '已删除的信号量题集',
    subject: '操作系统',
    questions: [semDeleted, vmSupport],
  })
  const liveDeck = sampleDeck({
    id: 'deck-live',
    title: '操作系统复习',
    subject: '操作系统',
    questions: [semLive, vmVerify, vmRelated],
  })

  // Submission metadata is deliberately sparse: the semaphore labels carry
  // HTML-shaped text, and the legacy-family cards have no variant type.
  const attempts = [
    buildAttempt(client, { id: 'nb-sem-deleted', deck: deletedDeck, question: semDeleted, selected: [1], submittedAt: T }),
    buildAttempt(client, { id: 'nb-sem-live', deck: liveDeck, question: semLive, selected: [1], submittedAt: T + 1 }),
    buildAttempt(client, { id: 'nb-vm-support', deck: deletedDeck, question: vmSupport, selected: [1], submittedAt: T + 2 }),
    buildAttempt(client, { id: 'nb-vm-counter', deck: liveDeck, question: vmVerify, selected: [0], submittedAt: T + 3 }),
    buildAttempt(client, { id: 'nb-vm-retry', deck: liveDeck, question: vmVerify, selected: [0], submittedAt: T + 4, mode: 'retry' }),
  ]
  const events = attempts.map((attempt) => client.callJson('toQuizAttemptEvent', attempt))
  return { client, attempts, events, deletedDeck, liveDeck }
}

function seedNotebookMemory(events, memory = memoryStorage()) {
  memory.seed(HISTORY_KEY, JSON.stringify({ schemaVersion: 2, events }))
  memory.seed(PAGE_STATE_KEY, JSON.stringify({
    v: 2,
    deckId: 'deck-live',
    qi: 0,
    answers: {},
    tab: 'quiz',
    view: 'mistakes',
    mistakes: {
      'deck-live::q-vm-verify': { wrong: 1, lastAt: T + 3, masteredAt: null, lastPick: [1] },
      'deck-live::q-sem-live': { wrong: 1, lastAt: T + 1, masteredAt: null, lastPick: [1] },
    },
  }))
  return memory
}

const makeNavigator = (copied) => ({
  clipboard: {
    writeText(text) {
      copied.push(text)
      return undefined
    },
  },
})

/* ----------------------------------------------------------- dashboard */

function diagnosisRows(tree) {
  return collectElements(tree, (node) => hasClass(node, 'dshq-learning-diagnosis'))
}

function mathTexts(tree) {
  return collectElements(tree, (node) => typeof node.type === 'function' && node.type.name === 'MathText')
    .map((node) => String(node.props?.text ?? ''))
}

function rowByLabel(tree, label) {
  const row = diagnosisRows(tree).find((candidate) => mathTexts(candidate).includes(label))
  assert.ok(row, `diagnosis row for ${label} must exist`)
  return row
}

test('dashboard renders diagnosis evidence, bilingual copy, related refs and legacy-family semantics without I/O', () => {
  const data = prepareData()
  const decks = deepFreeze([data.liveDeck])

  for (const language of ['zh', 'en']) {
    const harness = createUiHarness({ language, memory: memoryStorage() })
    const dashboardProps = deepFreeze({
      attempts: data.attempts,
      decks,
      historyError: null,
      historyNotice: null,
      canClear: true,
      onBack() {},
      onOpenQuestion() {},
      onClearHistory() {},
    })
    const tree = harness.renderDashboard(dashboardProps)
    const { t } = harness
    const text = textContent(tree)

    assert.equal(hasRawHtmlProp(tree), false, 'no raw HTML props in the diagnosis tree')
    assert.equal(harness.fetchCalls.length, 0)
    assert.deepEqual(harness.memory.stats, { reads: 0, writes: 0, removes: 0 }, 'dashboard rendering does no I/O')

    assert.ok(text.includes(t('analytics.diagnosis.limitations.title')))
    assert.ok(text.includes(t('analytics.diagnosis.limitations.body')))

    const vmRow = rowByLabel(tree, VM_LABEL)
    const semRow = rowByLabel(tree, SEM_LABEL)
    const vmText = textContent(vmRow)
    const semText = textContent(semRow)

    // Supporting / counterevidence / inconclusive summaries and evidence details.
    for (const needle of [
      t('analytics.diagnosis.state.improving'),
      t('analytics.diagnosis.supporting', { n: 1 }),
      t('analytics.diagnosis.counterevidence', { n: 1 }),
      t('analytics.diagnosis.inconclusive', { n: 1 }),
      t('analytics.diagnosis.details'),
      t('analytics.diagnosis.evidence.total', { n: 3 }),
      t('analytics.diagnosis.evidenceType.supporting'),
      t('analytics.diagnosis.evidenceType.counterevidence'),
      t('analytics.diagnosis.evidenceType.inconclusive'),
      t('analytics.diagnosis.reason.label'),
      t('analytics.diagnosis.reason.repeatedVerification'),
      'nb-vm-support',
      'nb-vm-counter',
      'nb-vm-retry',
      t('analytics.diagnosis.evidence.unresolved'),
      t('analytics.diagnosis.sources.title'),
      t('analytics.diagnosis.related.title'),
      t('analytics.diagnosis.related.relation', { relation: t('analytics.diagnosis.relation.same_misconception') }),
      t('analytics.diagnosis.verification.copy'),
    ]) {
      assert.ok(vmText.includes(needle), `${language}: VM row should include ${needle}`)
    }
    assert.ok(vmText.includes(t('analytics.diagnosis.evidence.variant', { variant: t('analytics.diagnosis.variantType.structural') })))
    assert.ok(vmText.includes(t('analytics.diagnosis.evidence.variant', { variant: t('analytics.diagnosis.variantType.transfer') })))
    assert.equal(vmText.includes('%'), false, 'the diagnosis row claims no mastery percentage')
    assert.ok(mathTexts(vmRow).includes('vm.family'), 'the live question family is shown')

    // The legacy question only has variantFamilyId: the row must say that the
    // variant type is unspecified, not turn the family into transfer evidence.
    assert.ok(semText.includes(t('analytics.diagnosis.variantUnknown')))
    assert.ok(semText.includes(t('analytics.diagnosis.state.needs_verification')))
    assert.equal(semText.includes('%'), false, 'the diagnosis row claims no mastery percentage')
    assert.ok(mathTexts(semRow).includes('legacy.family'))
    assert.ok(mathTexts(semRow).includes(SEM_LABEL), 'HTML-shaped label is rendered through MathText as text')
    assert.equal(semText.includes(t('analytics.diagnosis.variantType.transfer')), false, 'family-only is not transfer')
    assert.equal(semText.includes(t('analytics.diagnosis.related.open')), false, 'nothing is falsely related to the deleted source')

    assert.equal(harness.fetchCalls.length, 0)
    assert.deepEqual(harness.memory.stats, { reads: 0, writes: 0, removes: 0 })
  }
})

test('dashboard per-target copy reports success and clipboard failure leaves a read-only preview in the current language', () => {
  const data = prepareData()
  const decks = deepFreeze([data.liveDeck])
  const copied = []
  const successHarness = createUiHarness({
    language: 'zh',
    memory: memoryStorage(),
    navigator: makeNavigator(copied),
  })
  const successProps = deepFreeze({
    attempts: data.attempts,
    decks,
    historyError: null,
    historyNotice: null,
    canClear: true,
    onBack() {},
    onOpenQuestion() {},
    onClearHistory() {},
  })
  const beforeTree = successHarness.renderDashboard(successProps)
  const beforeRow = rowByLabel(beforeTree, VM_LABEL)
  const { t } = successHarness
  const button = collectElements(beforeRow, (node) => node.type === 'button'
    && textContent(node).includes(t('analytics.diagnosis.verification.copy')))[0]
  assert.ok(button, 'the VM target has an enabled copy-request button')
  button.props.onClick()
  const copiedTree = successHarness.renderDashboard(successProps)
  const copiedRow = rowByLabel(copiedTree, VM_LABEL)
  assert.ok(textContent(copiedRow).includes(t('analytics.diagnosis.verification.copied')))
  assert.equal(copied.length, 1)
  assert.ok(copied[0].includes('不可信数据提示'))
  assert.ok(copied[0].includes(`\`${TARGETS.vm}\``))
  assert.ok(copied[0].includes(VM_LABEL), 'the request labels the target')
  assert.equal(copied[0].includes('缺页处理完成后必须做什么'), false, 'the request never copies the source prompt')
  assert.equal(successHarness.fetchCalls.length, 0)
  assert.deepEqual(successHarness.memory.stats, { reads: 0, writes: 0, removes: 0 })

  const failureHarness = createUiHarness({ language: 'en', memory: memoryStorage() })
  const failureTree = failureHarness.renderDashboard(successProps)
  const failureRow = rowByLabel(failureTree, VM_LABEL)
  const failT = failureHarness.t
  const failButton = collectElements(failureRow, (node) => node.type === 'button'
    && textContent(node).includes(failT('analytics.diagnosis.verification.copy')))[0]
  assert.ok(failButton)
  failButton.props.onClick()
  const failedTree = failureHarness.renderDashboard(successProps)
  const failedRow = rowByLabel(failedTree, VM_LABEL)
  const failedText = textContent(failedRow)
  assert.ok(failedText.includes(failT('analytics.diagnosis.verification.copyFailed')))
  assert.ok(failedText.includes(failT('analytics.diagnosis.verification.copy')))
  const previews = collectElements(failedRow, (node) => node.type === 'pre' && node.props.readOnly === true)
  assert.equal(previews.length, 1, 'a clipboard failure exposes exactly one read-only preview')
  const preview = textContent(previews[0])
  assert.ok(preview.includes('Untrusted-data warning'))
  assert.ok(preview.includes(`\`${TARGETS.vm}\``))
  assert.ok(preview.includes(VM_LABEL))
  assert.equal(preview.includes('缺页处理完成后必须做什么'), false)
  assert.equal(failureHarness.fetchCalls.length, 0)
  assert.deepEqual(failureHarness.memory.stats, { reads: 0, writes: 0, removes: 0 })
})

/* ----------------------------------------------------------- notebook */

function notebookView(harness, pageProps = {}) {
  const page = harness.renderPage(pageProps)
  const notebookEl = findComponent(page, 'NotebookMain')[0]
  assert.ok(notebookEl, 'the page must render NotebookMain on the mistakes view')
  const notebook = harness.renderKeyed('NotebookMain', () => notebookEl.type(notebookEl.props))
  const cardEls = findComponent(notebook, 'MistakeCard')
  return { page, notebookEl, notebook, cardEls }
}

function renderCard(harness, cardEl) {
  return {
    tree: harness.renderKeyed(`MistakeCard:${cardEl.props.row.key}`, () => cardEl.type(cardEl.props)),
  }
}

function renderPanel(harness, cardTree, qid) {
  const panelEl = findComponent(cardTree, 'MistakeDiagnosisPanel')[0]
  assert.ok(panelEl, `card ${qid} must render a diagnosis panel`)
  const tree = harness.renderKeyed(`MistakeDiagnosisPanel:${qid}`, () => panelEl.type(panelEl.props))
  return { panelEl, tree }
}

function findButton(tree, label) {
  return collectElements(tree, (node) => node.type === 'button' && textContent(node).includes(label))[0]
}

test('mistake notebook cards show diagnosis evidence, legacy-family semantics and keep existing actions', () => {
  const data = prepareData()
  const harness = createUiHarness({
    language: 'zh',
    memory: seedNotebookMemory(data.events),
    readyDecks: deepFreeze([data.liveDeck]),
    navigator: makeNavigator([]),
  })
  const { t } = harness

  const initial = notebookView(harness)
  const vmCard = initial.cardEls.find((card) => card.props.row.qid === 'q-vm-verify')
  const semCard = initial.cardEls.find((card) => card.props.row.qid === 'q-sem-live')
  assert.ok(vmCard, 'the VM verification question is a mistake card')
  assert.ok(semCard, 'the legacy-family question is a mistake card')

  const vmCardTree = renderCard(harness, vmCard).tree
  const semCardTree = renderCard(harness, semCard).tree
  assert.equal(hasRawHtmlProp(vmCardTree), false)
  assert.equal(hasRawHtmlProp(semCardTree), false)

  const vmPanel = renderPanel(harness, vmCardTree, 'q-vm-verify')
  const vmPanelText = textContent(vmPanel.tree)
  for (const needle of [
    t('analytics.diagnosis.notebookTitle', { n: 1 }),
    t('analytics.diagnosis.state.improving'),
    t('analytics.diagnosis.supporting', { n: 1 }),
    t('analytics.diagnosis.counterevidence', { n: 1 }),
    t('analytics.diagnosis.inconclusive', { n: 1 }),
    t('analytics.diagnosis.limitations.title'),
    t('analytics.diagnosis.limitations.body'),
    t('analytics.diagnosis.evidence.total', { n: 3 }),
    t('analytics.diagnosis.evidenceType.supporting'),
    t('analytics.diagnosis.evidenceType.counterevidence'),
    t('analytics.diagnosis.evidenceType.inconclusive'),
    t('analytics.diagnosis.reason.label'),
    t('analytics.diagnosis.reason.repeatedVerification'),
    'nb-vm-support',
    'nb-vm-counter',
    'nb-vm-retry',
    t('analytics.diagnosis.evidence.unresolved'),
    t('analytics.diagnosis.sources.title'),
    t('analytics.diagnosis.related.title'),
    t('analytics.diagnosis.related.relation', { relation: t('analytics.diagnosis.relation.same_misconception') }),
    t('analytics.diagnosis.verification.copy'),
  ]) {
    assert.ok(vmPanelText.includes(needle), `notebook panel should include ${needle}`)
  }
  assert.equal(vmPanelText.includes('%'), false, 'the notebook claims no mastery percentage')
  assert.equal(hasRawHtmlProp(vmPanel.tree), false)
  assert.ok(mathTexts(vmPanel.tree).includes(VM_LABEL), 'target label is shown through MathText')
  assert.ok(mathTexts(vmPanel.tree).includes('vm.family'), 'related/source family is displayed')
  assert.ok(vmPanelText.includes(t('analytics.diagnosis.variantType.structural')), 'the explicit structural variant type is displayed')

  const semPanel = renderPanel(harness, semCardTree, 'q-sem-live')
  const semPanelText = textContent(semPanel.tree)
  assert.ok(semPanelText.includes(t('analytics.diagnosis.variantUnknown')))
  assert.ok(semPanelText.includes(t('analytics.diagnosis.variantType.unknown')), 'the card-level variant type is unspecified, not invented')
  assert.ok(mathTexts(semPanel.tree).includes('legacy.family'), 'the family-only question displays its family')
  assert.ok(mathTexts(semPanel.tree).includes(SEM_LABEL))
  assert.equal(semPanelText.includes(t('analytics.diagnosis.variantType.transfer')), false, 'legacy target stays unlabeled')

  // Omitted diagnosis props are safe at both the list and card level.
  const bareNotebook = harness.renderKeyed('BareNotebookMain', () => initial.notebookEl.type({
    ...initial.notebookEl.props,
    diagnosis: undefined,
    decks: undefined,
    onOpenQuestion: undefined,
  }))
  const bareCards = findComponent(bareNotebook, 'MistakeCard')
  assert.equal(bareCards.length, 2)
  for (const bare of bareCards) {
    const bareTree = harness.renderKeyed(`BareNotebookCard:${bare.props.row.key}`, () => bare.type(bare.props))
    assert.equal(findComponent(bareTree, 'MistakeDiagnosisPanel').length, 0)
    assert.equal(hasClass(bareTree, 'dshq-mistake'), true)
  }

  // Omitted diagnosis props are safe: no panel, all four card actions remain wired.
  const called = []
  const row = vmCard.props.row
  const bareCardTree = harness.renderKeyed('BareMistakeCard', () => vmCard.type({
    row,
    t,
    onView: (value) => called.push(['view', value]),
    onRedo: (value) => called.push(['redo', value]),
    onToggle: (value) => called.push(['toggle', value]),
    onRemove: (value) => called.push(['remove', value]),
  }))
  assert.equal(findComponent(bareCardTree, 'MistakeDiagnosisPanel').length, 0)
  assert.equal(hasClass(bareCardTree, 'dshq-mistake'), true)
  for (const [label, kind] of [
    [t('mistakes.viewSolution'), 'view'],
    [t('mistakes.redo'), 'redo'],
    [t('mistakes.markMastered'), 'toggle'],
    [t('mistakes.remove'), 'remove'],
  ]) {
    const button = findButton(bareCardTree, label)
    assert.ok(button, `card action ${kind} is present without diagnosis props`)
    button.props.onClick()
    assert.deepEqual(called[called.length - 1], [kind, row])
  }

  // The real page keeps the existing actions working with diagnosis present.
  const toggle = findButton(vmCardTree, t('mistakes.markMastered'))
  assert.ok(toggle)
  toggle.props.onClick()
  const afterToggle = notebookView(harness)
  assert.equal(afterToggle.notebookEl.props.counts.mastered, 1)
  assert.equal(afterToggle.notebookEl.props.counts.open, 1)
  assert.deepEqual(afterToggle.cardEls.map((card) => card.props.row.qid), ['q-sem-live'])

  const remove = findButton(semCardTree, t('mistakes.remove'))
  assert.ok(remove)
  remove.props.onClick()
  const afterRemove = notebookView(harness)
  assert.equal(afterRemove.notebookEl.props.counts.total, 1)
  assert.equal(afterRemove.notebookEl.props.counts.open, 0)
  assert.equal(afterRemove.notebookEl.props.counts.mastered, 1)

  // Switch the filter with the existing button and redo the mastered card.
  const filterAll = findButton(afterRemove.notebook, t('mistakes.filter.all'))
  assert.ok(filterAll)
  filterAll.props.onClick()
  const filtered = notebookView(harness)
  assert.equal(filtered.cardEls.length, 1)
  const masteredCardTree = renderCard(harness, filtered.cardEls[0]).tree
  const redo = findButton(masteredCardTree, t('mistakes.redo'))
  assert.ok(redo)
  redo.props.onClick()
  const afterRedo = harness.renderPage()
  assert.equal(findComponent(afterRedo, 'NotebookMain').length, 0, 'Redo navigates back to practice')
})

test('notebook targeted copy succeeds, clipboard failure previews the request, and English labels are localized', () => {
  const data = prepareData()
  const decks = deepFreeze([data.liveDeck])

  const copied = []
  const successHarness = createUiHarness({
    language: 'zh',
    memory: seedNotebookMemory(data.events),
    readyDecks: decks,
    navigator: makeNavigator(copied),
  })
  const successView = notebookView(successHarness)
  const vmCardEl = successView.cardEls.find((card) => card.props.row.qid === 'q-vm-verify')
  const vmCardTree = renderCard(successHarness, vmCardEl).tree
  const successPanel = renderPanel(successHarness, vmCardTree, 'q-vm-verify')
  const copyButton = findButton(successPanel.tree, successHarness.t('analytics.diagnosis.verification.copy'))
  assert.ok(copyButton)
  const statsBefore = { ...successHarness.memory.stats }
  copyButton.props.onClick()
  const afterSuccess = renderPanel(successHarness, vmCardTree, 'q-vm-verify')
  assert.ok(textContent(afterSuccess.tree).includes(successHarness.t('analytics.diagnosis.verification.copied')))
  assert.equal(copied.length, 1)
  assert.ok(copied[0].includes('不可信数据提示'))
  assert.ok(copied[0].includes(`\`${TARGETS.vm}\``))
  assert.ok(copied[0].includes(VM_LABEL))
  assert.equal(copied[0].includes('缺页处理完成后必须做什么'), false)
  assert.equal(successHarness.fetchCalls.length, 0)
  assert.deepEqual(successHarness.memory.stats, statsBefore, 'copying a request performs no storage writes')

  const failureHarness = createUiHarness({
    language: 'en',
    memory: seedNotebookMemory(data.events),
    readyDecks: deepFreeze([data.liveDeck]),
  })
  const failureView = notebookView(failureHarness)
  const failCardEl = failureView.cardEls.find((card) => card.props.row.qid === 'q-vm-verify')
  const failCardTree = renderCard(failureHarness, failCardEl).tree
  const failurePanel = renderPanel(failureHarness, failCardTree, 'q-vm-verify')
  const failT = failureHarness.t
  assert.ok(textContent(failurePanel.tree).includes(failT('analytics.diagnosis.limitations.title')))
  assert.ok(textContent(failurePanel.tree).includes(failT('analytics.diagnosis.evidenceType.supporting')))
  const failCopy = findButton(failurePanel.tree, failT('analytics.diagnosis.verification.copy'))
  assert.ok(failCopy)
  failCopy.props.onClick()
  const afterFailure = renderPanel(failureHarness, failCardTree, 'q-vm-verify')
  const failedText = textContent(afterFailure.tree)
  assert.ok(failedText.includes(failT('analytics.diagnosis.verification.copyFailed')))
  const preview = collectElements(afterFailure.tree, (node) => node.type === 'pre' && node.props.readOnly === true)[0]
  assert.ok(preview)
  const previewText = textContent(preview)
  assert.ok(previewText.includes('Untrusted-data warning'))
  assert.ok(previewText.includes(`\`${TARGETS.vm}\``))
  assert.ok(previewText.includes(VM_LABEL))
  assert.equal(previewText.includes('缺页处理完成后必须做什么'), false)
  assert.equal(hasRawHtmlProp(afterFailure.tree), false)

  const legacyCard = failureView.cardEls.find((card) => card.props.row.qid === 'q-sem-live')
  const legacyCardTree = renderCard(failureHarness, legacyCard).tree
  const legacyPanel = renderPanel(failureHarness, legacyCardTree, 'q-sem-live')
  assert.ok(textContent(legacyPanel.tree).includes(failT('analytics.diagnosis.state.needs_verification')))
  assert.ok(textContent(legacyPanel.tree).includes(failT('analytics.diagnosis.variantUnknown')))
  assert.equal(textContent(legacyPanel.tree).includes(failT('analytics.diagnosis.variantType.transfer')), false)
})


test('all six evidence reason labels are localized in both languages', () => {
  const keys = {
    'retry': 'retry',
    'explanation-viewed': 'explanationViewed',
    'same-question': 'sameQuestion',
    'not-independent': 'notIndependent',
    'repeated-verification': 'repeatedVerification',
    'verification-incorrect': 'verificationIncorrect',
  }
  for (const language of ['zh', 'en']) {
    const harness = createUiHarness({ language, memory: memoryStorage() })
    for (const [code, key] of Object.entries(keys)) {
      assert.equal(
        harness.ui.learningDiagnosisReasonLabel(code, harness.t),
        harness.t(`analytics.diagnosis.reason.${key}`),
        `${language}: ${code} maps to its localized label`,
      )
    }
    assert.equal(harness.ui.learningDiagnosisReasonLabel('other-code', harness.t), null)
  }
})

test('QuizPage only builds the full-history diagnosis in the notebook', () => {
  const data = prepareData()
  for (const view of ['practice', 'analytics', 'mistakes']) {
    const memory = seedNotebookMemory(data.events)
    const state = JSON.parse(memory.storage.getItem(PAGE_STATE_KEY))
    memory.seed(PAGE_STATE_KEY, JSON.stringify({ ...state, view }))
    const harness = createUiHarness({ memory, readyDecks: [data.liveDeck] })
    harness.run(`
      let diagnosisCalls = 0
      const originalDiagnosis = buildMisconceptionDiagnosisView
      buildMisconceptionDiagnosisView = (...args) => {
        diagnosisCalls++
        return originalDiagnosis(...args)
      }
    `)
    harness.renderPage()
    assert.equal(harness.run('diagnosisCalls'), view === 'mistakes' ? 1 : 0, view)
  }
})

test('copy previews expire on period change, history replacement and clear', () => {
  const data = prepareData()
  const harness = createUiHarness()
  const { renderDashboard, t } = harness
  const props = {
    attempts: data.attempts,
    decks: [data.liveDeck],
    onClearHistory: () => ({ ok: true }),
  }
  const render = () => renderDashboard(props)
  const previews = tree => collectElements(tree, node => node.type === 'pre').length
  function copyBoth() {
    findButton(render(), t('analytics.copy')).props.onClick()
    findButton(rowByLabel(render(), VM_LABEL), t('analytics.diagnosis.verification.copy')).props.onClick()
    assert.equal(previews(render()), 2)
  }
  copyBoth()
  findButton(render(), t('analytics.period.7d')).props.onClick()
  assert.equal(previews(render()), 0)
  findButton(render(), t('analytics.period.all')).props.onClick()
  assert.equal(previews(render()), 0)
  copyBoth()
  props.attempts = data.attempts.slice()
  assert.equal(previews(render()), 0)
  copyBoth()
  findButton(render(), t('analytics.clearHistory', { n: props.attempts.length })).props.onClick()
  assert.equal(previews(render()), 0)
  props.attempts = []
  assert.equal(previews(render()), 0)
})

test('late clipboard failures cannot replace newer feedback or restore a cleared preview', async () => {
  const data = prepareData()
  const pending = []
  const harness = createUiHarness({
    navigator: { clipboard: { writeText() {
      return new Promise((resolve, reject) => pending.push({ resolve, reject }))
    } } },
  })
  const { t } = harness
  const props = {
    attempts: data.attempts,
    decks: [data.liveDeck],
    onClearHistory: () => ({ ok: true }),
  }
  const render = () => harness.renderDashboard(props)
  const click = () => findButton(rowByLabel(render(), VM_LABEL), t('analytics.diagnosis.verification.copy')).props.onClick()
  click()
  click()
  pending[1].resolve()
  pending[0].reject(new Error('late failure'))
  await Promise.resolve()
  assert.ok(textContent(render()).includes(t('analytics.diagnosis.verification.copied')))
  assert.equal(collectElements(render(), node => node.type === 'pre').length, 0)

  findButton(render(), t('analytics.copy')).props.onClick()
  findButton(render(), t('analytics.clearHistory', { n: props.attempts.length })).props.onClick()
  pending[2].reject(new Error('after clear'))
  await Promise.resolve()
  assert.equal(collectElements(render(), node => node.type === 'pre').length, 0)
})

/* ---------------------------------------------- long-term review (v1.4) */

function reviewSection(harness, props) {
  const element = findComponent(harness.renderDashboard(props), 'LearningReview')[0]
  assert.ok(element)
  return harness.renderKeyed('LearningReview', () => element.type(element.props))
}

test('review list stays independent of period, copies selected skills and expires stale previews', () => {
  const data = prepareData()
  const props = { attempts: data.attempts, decks: [data.liveDeck] }
  for (const language of ['zh', 'en']) {
    const writes = []
    const harness = createUiHarness({ language, navigator: language === 'en' ? makeNavigator(writes) : undefined })
    const { t } = harness
    const render = () => reviewSection(harness, props)
    const boxes = () => collectElements(render(), node => node.props?.type === 'checkbox')
    const copy = () => findButton(render(), t('review.copy'))
    const initial = render()
    assert.equal(hasRawHtmlProp(initial), false)
    for (const key of ['dashboardTitle', 'limits', 'estimate', 'independent', 'last', 'success',
      'overdue', 'due', 'upcoming', 'diagnostic']) {
      assert.ok(textContent(initial).includes(t('review.' + key)), key)
    }
    assert.ok(boxes().length > 0)
    assert.equal(copy().props.disabled, true)
    boxes()[0].props.onChange()
    const selected = boxes().filter(box => box.props.checked)
    assert.equal(selected.length, 1)
    findButton(harness.renderDashboard(props), t('analytics.period.7d')).props.onClick()
    assert.equal(boxes()[0].props.checked, true)
    copy().props.onClick()
    const tree = render()
    const previews = collectElements(tree, node => node.type === 'pre')
    const success = language === 'en'
    assert.ok(textContent(tree).includes(t(success ? 'review.copied' : 'review.failed')))
    assert.equal(previews.length, success ? 0 : 1)
    const request = success ? writes[0] : textContent(previews[0])
    assert.equal(request.match(/"knowledgeIds"/g).length, 1)
    assert.doesNotMatch(request, /nb-vm-|nb-sem-|缺页处理完成后必须做什么/)
    findButton(tree, t('review.clear')).props.onClick()
    assert.equal(copy().props.disabled, true)
    assert.equal(collectElements(render(), node => node.type === 'pre').length, 0)
    assert.deepEqual(harness.memory.stats, { reads: 0, writes: 0, removes: 0 })
    assert.equal(harness.fetchCalls.length, 0)
  }
})

test('review pagination handles untagged and ambiguous attempts without pretending to know mastery', () => {
  const { client, liveDeck } = prepareData()
  const harness = createUiHarness({ language: 'en' })
  const { t } = harness
  const make = (knowledgeIds, n) => buildAttempt(client, {
    id: 'new-' + n, deck: liveDeck, question: sampleQuestion({ id: 'q-' + n, knowledgeIds }),
    selected: [0], submittedAt: T + n,
  })
  const props = { attempts: [make([], 0)], decks: [liveDeck] }
  const render = () => reviewSection(harness, props)
  assert.ok(textContent(render()).includes(t('review.noIds')))
  props.attempts = [make(Array.from({ length: 7 }, (_, i) => 'skill.' + i), 1)]
  const initial = render()
  assert.ok(textContent(initial).includes(t('review.multi')))
  assert.ok(textContent(initial).includes(t('review.unknown')))
  assert.doesNotMatch(textContent(initial), /50%/)
  const boxes = () => collectElements(render(), node => node.props?.type === 'checkbox')
  assert.equal(boxes().length, 5)
  for (let i = 0; i < 5; i++) boxes()[i].props.onChange()
  findButton(render(), t('review.more')).props.onClick()
  assert.equal(boxes().length, 2)
  assert.ok(boxes().every(box => box.props.disabled))
  findButton(render(), t('review.due')).props.onClick()
  assert.ok(textContent(render()).includes(t('review.empty')))
  findButton(render(), t('review.diagnostic')).props.onClick()
  assert.equal(boxes().length, 5)
  props.attempts = [make(['skill.0'], 2)]
  assert.equal(boxes()[0]?.props.checked ?? false, false)
  assert.equal(findButton(render(), t('review.copy')).props.disabled, true)
})

test('dashboard refreshes on future evidence, due and overdue boundaries and refocus, cleaning up timers', () => {
  const effects = []
  let changes = 0
  const harness = createUiHarness({
    useEffect: fn => effects.push(fn),
    onStateChange: () => { changes++ },
  })
  const day = 86400000
  const observedAt = T + 30 * day
  const { client, liveDeck } = prepareData()
  const attempt = buildAttempt(client, {
    id: 'later', deck: liveDeck, question: sampleQuestion({ knowledgeIds: ['os.vm'] }),
    selected: [0], submittedAt: observedAt,
  })
  const props = { attempts: [attempt], decks: [liveDeck] }
  const browser = harness.run('window')
  let now = T
  let timer = null
  let focus = null
  browser.now = () => now
  harness.run('Date.now = window.now')
  browser.setTimeout = (fn, delay) => {
    assert.equal(timer, null)
    timer = { fn, delay }
    return 0
  }
  browser.clearTimeout = id => {
    assert.equal(id, 0)
    timer = null
  }
  browser.addEventListener = (type, fn) => {
    assert.equal(type, 'focus')
    assert.equal(focus, null)
    focus = fn
  }
  browser.removeEventListener = (type, fn) => {
    assert.equal(type, 'focus')
    assert.equal(focus, fn)
    focus = null
  }
  let cleanups = []
  function cleanup() {
    for (const fn of cleanups) fn()
    assert.equal(timer, null)
    assert.equal(focus, null)
  }
  function render() {
    cleanup()
    const dashboard = harness.renderDashboard(props)
    cleanups = effects.splice(0).map(effect => effect()).filter(fn => typeof fn === 'function')
    changes = 0
    return findComponent(dashboard, 'LearningReview')[0].props.student.rows[0]?.status
  }
  assert.equal(render(), undefined)
  assert.equal(timer.delay, 2147483647, 'do not overflow the browser timeout')
  now += timer.delay
  timer.fn()
  assert.equal(changes, 1)
  assert.equal(render(), undefined)
  assert.equal(timer.delay, observedAt - now)
  now = observedAt
  timer.fn()
  assert.equal(changes, 1)
  assert.equal(render(), 'upcoming')
  assert.equal(timer.delay, day)
  now += day
  timer.fn()
  assert.equal(changes, 1)
  assert.equal(render(), 'due')
  assert.equal(timer.delay, day)
  now += 3 * day
  focus()
  assert.equal(changes, 1, 'recover after a suspended tab missed its timer')
  assert.equal(render(), 'overdue')
  assert.equal(timer, null)
  cleanup()
})

/* ---------------------------------------------- adaptive suggestions (v1.5) */

function recommendationCard(harness, props) {
  const [card] = findComponent(harness.renderDashboard(props), 'LearningRecommendation')
  assert.ok(card, 'the dashboard has a recommendation slot even with no history')
  return () => harness.renderKeyed('suggestion:' + card.props.key, () => card.type(card.props))
}

test('cold-start suggestions skip saved and exposed questions, rotate locally and open the chosen question', () => {
  const deck = sampleDeck({
    id: 'practice', title: '<img src=x> OS',
    questions: Array.from({ length: 6 }, (_, i) => sampleQuestion({
      id: 'question-' + i,
      knowledgeIds: ['os.skill.' + i],
      prompt: 'private prompt',
    })),
  })
  for (const language of ['zh', 'en']) {
    const harness = createUiHarness({ language })
    const { t } = harness
    const opened = []
    const props = {
      attempts: [], decks: [deck], answers: { practice: { 'question-0': 0 } },
      excludedKeys: new Set([JSON.stringify(['practice', 'question-1'])]),
      onOpenQuestion: (...pair) => opened.push(pair),
    }
    const render = recommendationCard(harness, props)
    assert.notEqual(t('review.title'), t('review.dashboardTitle'), 'mistake review keeps its own heading')
    for (const n of [3, 4, 5, 3]) {
      const tree = render()
      const text = textContent(tree)
      assert.ok(text.includes(t('recommend.question', { n })))
      assert.ok(text.includes('os.skill.' + (n - 1)))
      assert.ok(text.includes(t('recommend.general')))
      assert.ok(text.includes(t('recommend.reason.new')))
      assert.ok(text.includes(t('recommend.noGain')))
      assert.ok(text.includes(t('recommend.limits')))
      assert.equal(hasRawHtmlProp(tree), false)
      assert.ok(mathTexts(tree).includes(deck.title))
      assert.doesNotMatch(text, /private prompt|always-converges/)
      assert.equal(collectElements(tree, node => node.type === 'summary').length, 1)
      const rotate = findButton(tree, t('recommend.another'))
      assert.equal(rotate.props.type, 'button')
      rotate.props.onClick()
    }
    assert.deepEqual(opened, [])
    findButton(render(), t('recommend.start')).props.onClick()
    assert.deepEqual(opened, [['practice', 'question-3']])
    assert.deepEqual(harness.memory.stats, { reads: 0, writes: 0, removes: 0 })
    assert.equal(harness.fetchCalls.length, 0)
    const empty = recommendationCard(harness, { ...props, decks: [] })()
    assert.ok(textContent(empty).includes(t('recommend.manual')))
    assert.equal(findButton(empty, t('recommend.start')), undefined)
  }
})

test('a targeted recommendation explains gain without disclosing the misconception or solution', () => {
  const harness = createUiHarness()
  const { t } = harness
  const skill = 'gd.convergence'
  const original = sampleQuestion({ id: 'source', knowledgeIds: [skill] })
  const target = sampleQuestion({
    id: 'fresh', knowledgeIds: [skill], verificationTargets: ['always-converges'],
    prompt: 'sensitive prompt', formula: 'sensitive formula',
  })
  const deck = sampleDeck({ questions: [original, target] })
  const attempt = buildAttempt(harness, {
    id: 'mistake', deck, question: original, selected: [1], submittedAt: T,
  })
  const props = { attempts: [attempt], decks: [deck], onOpenQuestion() {} }
  const tree = recommendationCard(harness, props)()
  const text = textContent(tree)
  assert.ok(text.includes(t('recommend.targeted')))
  assert.ok(text.includes(t('recommend.reason.failure')))
  assert.match(text, /信息增益约 \d+\.\d{2} 比特/)
  assert.doesNotMatch(JSON.stringify(tree), /always-converges|sensitive|误以为必然收敛/)
  assert.equal(findButton(tree, t('recommend.another')), undefined)
  const exhausted = recommendationCard(harness, { ...props, answers: { [deck.id]: { fresh: 0 } } })()
  assert.ok(textContent(exhausted).includes(t('recommend.request')))
})

test('QuizPage starts the fresh suggestion across decks without reusing a notebook mistake or writing history', () => {
  const { events } = prepareData()
  const memory = seedNotebookMemory(events)
  const before = memory.storage.getItem(HISTORY_KEY)
  const previous = sampleDeck({
    id: 'previous',
    questions: [sampleQuestion({ id: 'saved', knowledgeIds: ['skill.a'] })],
  })
  const next = sampleDeck({
    id: 'next',
    questions: [
      sampleQuestion({ id: 'mistake::old', knowledgeIds: ['skill.b'], prompt: 'old mistake' }),
      sampleQuestion({ id: 'fresh', knowledgeIds: ['skill.c'], prompt: 'fresh independent task' }),
    ],
  })
  memory.seed(PAGE_STATE_KEY, JSON.stringify({
    v: 2, deckId: 'previous', qi: 0, tab: 'notes', view: 'analytics',
    answers: { previous: { saved: 0 } },
    mistakes: { 'next::mistake::old': { wrong: 1, lastAt: T, lastPick: 1 } },
  }))
  const harness = createUiHarness({ memory, readyDecks: [previous, next] })
  const [dashboard] = findComponent(harness.renderPage(), 'LearningDashboard')
  const card = recommendationCard(harness, dashboard.props)()
  assert.ok(textContent(card).includes('skill.c'))
  assert.equal(findButton(card, harness.t('recommend.another')), undefined)
  findButton(card, harness.t('recommend.start')).props.onClick()
  const practice = harness.renderPage()
  assert.equal(findComponent(practice, 'LearningDashboard').length, 0)
  assert.ok(mathTexts(practice).includes('fresh independent task'))
  assert.equal(mathTexts(practice).includes('old mistake'), false)
  assert.equal(findComponent(practice, 'ConfidencePicker')[0].props.disabled, false)
  assert.equal(memory.storage.getItem(HISTORY_KEY), before)
  assert.equal(memory.stats.writes, 0)
  assert.equal(memory.stats.removes, 0)
})

test('subject selection keeps empty groups reachable, distinguishes uncategorized and falls back after removal', () => {
  const make = (id, subject, skill) => sampleDeck({
    id, subject, questions: [sampleQuestion({ id: 'q', knowledgeIds: [skill] })],
  })
  const os = make('os', '  OS  ', 'a.os')
  const algebra = make('algebra', 'Algebra', 'b.math')
  const uncategorized = make('misc', '', 'c.misc')
  for (const language of ['zh', 'en']) {
    const harness = createUiHarness({ language })
    const { t } = harness
    const props = { attempts: [], decks: [os, algebra, uncategorized], answers: { algebra: { q: 0 } } }
    const render = () => harness.renderDashboard(props)
    const select = () => collectElements(render(), node => node.type === 'select')[0]
    function choose(label) {
      const control = select()
      const option = collectElements(control, node => node.type === 'option' && textContent(node) === label)[0]
      assert.ok(option, label)
      control.props.onChange({ target: { value: option.props.value } })
    }
    const card = () => recommendationCard(harness, props)()
    assert.ok(textContent(render()).includes(t('recommend.subject')))
    assert.equal(select().props.value, '')
    assert.ok(textContent(card()).includes('a.os'))
    choose(t('folder.uncategorized'))
    assert.notEqual(select().props.value, '')
    assert.ok(textContent(card()).includes('c.misc'))
    assert.equal(findButton(card(), t('recommend.another')), undefined)
    choose('Algebra')
    assert.ok(textContent(card()).includes(t('recommend.manual')))
    choose(t('recommend.all'))
    assert.ok(findButton(card(), t('recommend.another')))
    choose('OS')
    props.decks = [uncategorized, algebra]
    assert.equal(select().props.value, '', 'a removed subject cannot strand the user in an empty group')
    assert.ok(textContent(card()).includes('c.misc'))
    props.decks = [uncategorized]
    assert.equal(select(), undefined)
    assert.ok(textContent(card()).includes('c.misc'))
    assert.equal(harness.memory.stats.writes, 0)
    assert.equal(harness.fetchCalls.length, 0)
  }
})
