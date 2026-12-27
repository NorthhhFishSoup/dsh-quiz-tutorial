/**
 * Replay knowledge observations without modifying the learner model.
 * The source adapter determines independence, including repeated tasks.
 * Requires only learningCoreCompareCodePoints for deterministic event ties.
 */
const REVIEW_DAY_MS = 86_400_000
const REVIEW_DEFAULT_POLICY = Object.freeze({
  version: 'elapsed-v1',
  intervals: Object.freeze([1, 3, 7, 14, 30]),
})

/** Intervals are elapsed days after each qualifying success, not cumulative ages. */
function buildReviewSchedule(evidence, now, policy = REVIEW_DEFAULT_POLICY) {
  if (!Number.isFinite(now)) throw new RangeError('Review replay requires a finite epoch time')
  if (typeof policy?.version !== 'string' || !policy.version.trim()
    || !Array.isArray(policy.intervals) || !policy.intervals.length
    || !Array.from(policy.intervals).every(days => Number.isInteger(days) && days > 0
      && Number.isSafeInteger(days * REVIEW_DAY_MS))) {
    throw new RangeError('Review policy requires a version and positive whole-day intervals')
  }

  const ordered = (Array.isArray(evidence) ? evidence : []).filter(item =>
    typeof item?.knowledgeId === 'string' && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(item.knowledgeId)
    && typeof item.eventId === 'string' && item.eventId.trim()
    && Number.isFinite(item.timestamp) && item.timestamp >= 0 && item.timestamp <= now
    && Number.isFinite(item.evidenceWeight) && item.evidenceWeight >= 0 && item.evidenceWeight <= 1
    && ['success', 'failure', 'inconclusive'].includes(item.outcome))
  ordered.sort((a, b) => a.timestamp - b.timestamp || learningCoreCompareCodePoints(a.eventId, b.eventId))

  const states = new Map()
  for (const item of ordered) {
    const { knowledgeId, timestamp, eventId, outcome, evidenceWeight } = item
    let state = states.get(knowledgeId)
    if (!state) {
      state = { seen: new Set(), stage: 0, nextReviewAt: null, reason: 'insufficient_evidence', targeted: false }
      states.set(knowledgeId, state)
    }
    if (state.seen.has(eventId)) continue
    state.seen.add(eventId)
    if (item.independent !== true || outcome === 'inconclusive' || evidenceWeight === 0) continue

    state.targeted = Array.isArray(item.verificationTargets) && item.verificationTargets.length > 0
    if (outcome === 'failure') {
      state.stage = 0
      state.nextReviewAt = null
      state.reason = 'independent_failure'
    } else if (state.nextReviewAt === null || timestamp >= state.nextReviewAt) {
      // Even after a long absence only one stage is earned. Early practice
      // neither postpones the existing deadline nor advances another stage.
      state.stage = Math.min(state.stage + 1, policy.intervals.length)
      state.nextReviewAt = timestamp + policy.intervals[state.stage - 1] * REVIEW_DAY_MS
      state.reason = 'scheduled'
    }
  }

  const queue = []
  for (const [knowledgeId, state] of states) {
    const { stage, nextReviewAt, reason: reviewReason } = state
    // The due window is [deadline, deadline + 24h), independent of DST.
    let status = 'diagnostic'
    let priority = reviewReason === 'independent_failure' ? 400 : 100
    if (nextReviewAt !== null) {
      if (now < nextReviewAt) {
        status = 'upcoming'
        priority = 0
      } else if (now - nextReviewAt < REVIEW_DAY_MS) {
        status = 'due'
        priority = 200
      } else {
        status = 'overdue'
        priority = 300
      }
    }
    if (state.targeted) priority += 1
    queue.push({ knowledgeId, status, nextReviewAt, stage, priority, reviewReason, policyVersion: policy.version })
  }
  return queue.sort((a, b) => b.priority - a.priority
    || a.nextReviewAt - b.nextReviewAt || learningCoreCompareCodePoints(a.knowledgeId, b.knowledgeId))
}
