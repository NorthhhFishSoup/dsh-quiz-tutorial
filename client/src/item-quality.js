/**
 * Local item review, independent of knowledge tracing. Count actual selections
 * for the current answer semantics only. Repeated distractors describe this
 * learner's attempts, not a population estimate or a verdict about the item.
 */
function buildItemQuality(decks, attempts, events) {
  const rows = []
  const items = new Map()
  const key = (deckId, questionId) => JSON.stringify([deckId, questionId])
  for (const deck of Array.isArray(decks) ? decks : []) {
    if (!historyIdValue(deck?.id) || !Array.isArray(deck.questions)) continue
    for (const [index, question] of deck.questions.entries()) {
      if (!historyIdValue(question?.id) || !Array.isArray(question.options)) continue
      const identity = key(deck.id, question.id)
      if (items.has(identity)) continue
      const row = {
        deckId: deck.id,
        deckTitle: typeof deck.title === 'string' ? deck.title : '',
        questionId: question.id,
        questionVersion: questionVersion(question),
        number: index + 1,
        rating: null,
        attemptCount: 0,
        independentCount: 0,
        correctCount: 0,
        distractors: [],
        flags: [],
      }
      rows.push(row)
      items.set(identity, { row, question, counts: new Map(), feedback: null })
    }
  }

  // A revision changes the denominator but does not undo prior exposure.
  // The adapter also validates and deduplicates untagged v1/v2 attempts.
  const exposed = new Set()
  for (const attempt of deriveQuizEvidence(attempts).retained) {
    const identity = key(attempt.deckId, attempt.questionId)
    const item = items.get(identity)
    if (!item) continue
    const { row, question, counts } = item
    if (attempt.questionVersion !== row.questionVersion) {
      exposed.add(identity)
      continue
    }
    // Ignore corrupt selections and answer keys, even if their fingerprint
    // string happens to match. Never count a correct choice as a distractor.
    const expected = historyIndexList(correctIndexes(question))
    if (!historyJsonEqual(expected, attempt.correctAnswers)
      || attempt.selected.some(index => index >= question.options.length)) continue
    const first = !exposed.has(identity)
    exposed.add(identity)
    row.attemptCount++
    if (first && attempt.attemptNumber === 1 && !attempt.explanationViewedBefore
      && attempt.mode !== 'retry' && attempt.mode !== 'review') {
      row.independentCount++
      if (attempt.isCorrect) row.correctCount++
    }
    for (const index of attempt.selected) {
      if (!expected.includes(index)) counts.set(index, (counts.get(index) ?? 0) + 1)
    }
  }

  const seen = new Set()
  for (const event of Array.isArray(events) ? events : []) {
    const next = qualityFeedbackFromEvent(event)
    if (!next || seen.has(next.id)) continue
    seen.add(next.id)
    const item = items.get(key(next.deckId, next.questionId))
    if (!item || item.row.questionVersion !== next.questionVersion) continue
    // Local user intent follows append order, including after a clock rollback.
    item.feedback = next
  }

  let ratedCount = 0
  let flaggedCount = 0
  for (const { row, counts, feedback } of items.values()) {
    if (feedback && feedback.rating !== 'reset') {
      row.rating = feedback.rating
      ratedCount++
      if (row.rating !== 'clear') row.flags.push(row.rating)
    }
    row.distractors = Array.from(counts, ([index, count]) => ({ index, count }))
      .sort((a, b) => a.index - b.index)
    if (row.distractors.some(entry => entry.count >= 2)) row.flags.push('repeated-distractor')
    if (row.flags.length) flaggedCount++
  }
  rows.sort((a, b) => Number(b.flags.length > 0) - Number(a.flags.length > 0)
    || learningCoreCompareCodePoints(a.deckId, b.deckId) || a.number - b.number)
  return { rows, flaggedCount, ratedCount }
}
