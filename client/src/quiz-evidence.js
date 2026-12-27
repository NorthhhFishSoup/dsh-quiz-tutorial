/**
 * @module quiz-evidence
 * Adapt retained history projections to knowledge observations. No current deck
 * lookup: editing a question cannot retroactively relabel an observation.
 */

// Selection and replay must agree about what can count as a fresh task.
function quizNovelVariant(type) {
  return ['structural', 'inverse', 'counterexample', 'transfer'].includes(type)
}

function deriveQuizEvidence(attempts, now = Infinity) {
  const evidence = []
  const counts = { untagged: 0, excluded: 0, invalid: 0, duplicate: 0, multi: 0 }
  const seen = new Set()
  const ordered = []
  let firstFutureAt = null
  const futureAttempts = []
  for (const raw of Array.isArray(attempts) ? attempts : []) {
    const attempt = normalizeAttempt(raw)
    // Only canonical flat v1/v2 projections. In particular, do not silently
    // default missing exposure/attempt fields on arbitrary unvalidated input.
    if (!attempt || !historyJsonEqual(raw, attempt) || attempt.submittedAt < 0
      || learningCoreUtcDate(attempt.submittedAt) === null) {
      counts.invalid++
      continue
    }
    if (seen.has(attempt.id)) {
      counts.duplicate++
      continue
    }
    seen.add(attempt.id) // first retained event wins, as in parseHistory
    if (attempt.submittedAt > now) {
      futureAttempts.push(attempt)
      firstFutureAt = Math.min(firstFutureAt ?? Infinity, attempt.submittedAt)
      continue
    }
    ordered.push(attempt)
  }
  ordered.sort((a, b) => a.submittedAt - b.submittedAt || learningCoreCompareCodePoints(a.id, b.id))

  const questions = new Set()
  const families = new Set()
  for (const attempt of ordered) {
    const questionKey = JSON.stringify([attempt.deckId, attempt.questionId])
    const repeated = questions.has(questionKey) || attempt.attemptNumber > 1
    questions.add(questionKey) // even an untagged first exposure counts
    const ids = attempt.knowledgeIds.filter(id => HISTORY_STABLE_ID_PATTERN.test(id))
      .sort(learningCoreCompareCodePoints)
    if (!ids.length) {
      counts.untagged++
      continue
    }
    // A legacy non-stable second tag still makes attribution ambiguous.
    const multi = attempt.knowledgeIds.length > 1
    if (multi) counts.multi++
    const variantType = attempt.variant?.type ?? null
    const novel = quizNovelVariant(variantType)
    let reason = 'independent'
    if (multi) reason = 'multi-knowledge'
    else if (attempt.explanationViewedBefore) reason = 'explanation-viewed'
    else if (attempt.mode === 'retry' || attempt.mode === 'review') reason = attempt.mode
    else if (repeated) reason = 'repeated-question'
    for (const knowledgeId of ids) {
      const family = attempt.variantFamilyId
      if (family) {
        const key = JSON.stringify([knowledgeId, family])
        if (reason === 'independent' && families.has(key) && !novel) reason = 'repeated-family'
        families.add(key)
      }
      const independent = reason === 'independent'
      // Only associate a multi-skill error with an explicitly linked snapshot.
      // Verification targets are not proof of that misconception.
      const misconceptionIds = attempt.isCorrect ? [] : attempt.misconceptionSnapshots
        ? attempt.misconceptionSnapshots
          .filter(s => s.knowledgeId ? s.knowledgeId === knowledgeId : !multi)
          .map(s => s.id)
        : multi ? [] : attempt.misconceptionIds.filter(id => HISTORY_STABLE_ID_PATTERN.test(id))
      evidence.push({
        eventId: attempt.id,
        knowledgeId,
        timestamp: attempt.submittedAt,
        outcome: independent ? (attempt.isCorrect ? 'success' : 'failure') : 'inconclusive',
        evidenceWeight: independent ? 1 : 0,
        independent,
        evidenceSource: 'quiz.attempt',
        reason,
        questionKey,
        subject: attempt.subject,
        misconceptionIds,
        verificationTargets: attempt.verificationTargets?.slice() ?? [],
        variantType, // legacy mode=transfer is not proof of a transfer task
      })
    }
    if (reason !== 'independent') counts.excluded++
  }
  // Even an attempt with a clock ahead of ours exposes the answer. It can
  // disqualify a recommendation without advancing the model or the schedule.
  const exposures = futureAttempts.length ? ordered.concat(futureAttempts) : ordered
  return { evidence, counts, retained: ordered, exposures, firstFutureAt, future: futureAttempts.length }
}
