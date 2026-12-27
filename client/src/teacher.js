/** The shell sends only catalogue operations and explicit citation lookups. */
async function teacherRequest(action, input, signal) {
  const paths = {
    overview: '/dsh-teacher/courses',
    create: '/dsh-teacher/courses/create',
    citation: '/dsh-teacher/notes/citation',
  }
  if (!Object.hasOwn(paths, action)) throw new Error('Unknown action')
  const response = await fetch(APP_BASE + paths[action], {
    credentials: 'same-origin', cache: 'no-store', ...(signal ? { signal } : {}),
    ...(action === 'overview' ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  })
  const result = await response.json()
  if (!response.ok || result?.ok !== true) throw new Error(result?.code || 'unavailable')
  return result
}

// A deterministic, inspectable teaching policy. No module can submit a grade
// or transmit learner history by asking for a suggested action.
function planTeacherAction(decks, course, retained, progress, now) {
  const ids = new Set(decks.map(deck => deck.id))
  const attempts = course ? retained.attempts.filter(row => ids.has(row.deckId)) : retained.attempts
  const { student, exposures, unresolvedIds } = buildQuizStudyContext(attempts, now)
  const excludedKeys = new Set()
  for (const key of Object.keys(progress?.mistakes ?? {})) {
    const pair = splitMistakeKey(key)
    if (pair) excludedKeys.add(JSON.stringify(pair))
  }
  for (const event of retained.events) {
    const rating = qualityFeedbackFromEvent(event)
    if (rating) excludedKeys.add(JSON.stringify([rating.deckId, rating.questionId]))
  }
  const candidates = rankIndependentQuestions({
    decks, attempts: exposures, answers: progress?.answers, student, unresolvedIds, excludedKeys,
  })
  const tags = new Set()
  for (const deck of decks) {
    for (const question of deck.questions) {
      for (const id of question.knowledgeIds ?? []) tags.add(id)
    }
  }
  const dueCount = student.rows.filter(row => tags.has(row.knowledgeId)
    && ['due', 'overdue'].includes(row.status)).length
  let item = candidates[0]
  if (!item) {
    const reading = course && (course.materials?.length || decks.some(deck => deck.notes?.length))
    return { action: reading ? 'read' : 'explore', knowledgeId: null, dueCount, target: null }
  }
  // Respect urgent reviews. For a fresh topic, prefer an eligible prerequisite.
  if (item.reason === 'new') {
    const graph = buildKnowledgeGraph(decks, student, candidates)
    const next = graph.rows.find(row => row.id === item.knowledgeId)?.nextId
    item = candidates.find(row => row.knowledgeId === next) ?? item
  }
  return {
    action: ['failure', 'overdue', 'due'].includes(item.reason) ? 'review' : 'practice',
    knowledgeId: item.knowledgeId, dueCount,
    target: { deckId: item.deckId, questionId: item.questionId },
  }
}

function teacherPlan(decks, course) {
  return planTeacherAction(decks, course, readHistory(), readStored(), Date.now())
}

// Resolve both assignment and content from a single Host response. Intersect
// with the opened scope: new assignments become visible on course refresh.
function quizCourseSnapshot(data, course, target) {
  const current = data.courses.find(item => item.id === course.id)
  if (!current) return null
  const allowed = new Set(current.deckIds)
  const ids = new Set(course.deckIds.filter(id => allowed.has(id)))
  const decks = data.decks.filter(deck => ids.has(deck.id)
    && (deck.courseId === undefined || deck.courseId === course.id))
  if (target) {
    const question = decks.find(deck => deck.id === target.deckId)?.questions.find(q => q.id === target.questionId)
    if (!question || (target.version && questionVersion(question) !== target.version)) return null
  }
  return { decks, errors: data.errors }
}
