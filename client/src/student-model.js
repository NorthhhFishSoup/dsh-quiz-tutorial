/**
 * @module student-model
 * Observation-only Bayesian knowledge tracing. The same uncalibrated defaults
 * apply to every independent success/failure. No clock, persistence or UI.
 */

function bktProbability(value, name) {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(name + ' must be in [0, 1]')
  return value
}

function bktParameters({ p0 = 0.5, g = 0.25, s = 0.10 } = {}) {
  bktProbability(p0, 'p0')
  bktProbability(g, 'g')
  bktProbability(s, 's')
  if (1 - s <= g) throw new RangeError('BKT requires 1 - s > g')
  return { p0, g, s }
}

// Keep the latent log odds during replay. Rounding a long winning streak to
// probability 1 between observations would prevent subsequent recovery.
function bktLogOdds(p) {
  return Math.log(p) - Math.log1p(-p)
}

function bktUpdateLogOdds(odds, outcome, weight, { g, s }) {
  // At an exact endpoint even an impossible observation cannot be normalized.
  // Preserve the prior instead of dividing by zero or adding opposite infinities.
  if (!Number.isFinite(odds) || weight === 0) return odds
  const logRatio = outcome === 'success'
    ? Math.log1p(-s) - Math.log(g)
    : Math.log(s) - Math.log1p(-g)
  return odds + weight * logRatio
}

function bktEstimate(odds) {
  const ratio = Math.exp(-Math.abs(odds))
  return odds < 0 ? ratio / (1 + ratio) : 1 / (1 + ratio)
}

function bktObserve(p, outcome, weight = 1, parameters = {}) {
  bktProbability(p, 'p')
  bktProbability(weight, 'weight')
  const params = bktParameters(parameters)
  if (weight === 0) return p
  if (outcome !== 'success' && outcome !== 'failure') throw new RangeError('Unknown observation')
  return bktEstimate(bktUpdateLogOdds(bktLogOdds(p), outcome, weight, params))
}

// Only explicit learning interventions may call this. Replay never does.
function bktLearn(p, T = 0) {
  bktProbability(p, 'p')
  bktProbability(T, 'T')
  return p + (1 - p) * T
}

function buildStudentModel(evidence, parameters = {}) {
  const params = bktParameters(parameters)
  const groups = new Map()
  const ordered = (Array.isArray(evidence) ? evidence : []).filter(item =>
    item && typeof item.eventId === 'string' && item.eventId.trim()
    && typeof item.knowledgeId === 'string' && item.knowledgeId.trim()
    && Number.isFinite(item.timestamp) && item.timestamp >= 0 && learningCoreUtcDate(item.timestamp) !== null
    && ['success', 'failure', 'inconclusive'].includes(item.outcome)
    && Number.isFinite(item.evidenceWeight) && item.evidenceWeight >= 0 && item.evidenceWeight <= 1)
  ordered.sort((a, b) => a.timestamp - b.timestamp || learningCoreCompareCodePoints(a.eventId, b.eventId))
  for (const item of ordered) {
    const { knowledgeId, eventId } = item
    if (!groups.has(knowledgeId)) groups.set(knowledgeId, new Map())
    const group = groups.get(knowledgeId)
    if (!group.has(eventId)) group.set(eventId, item)
  }

  const rows = []
  for (const [knowledgeId, group] of groups) {
    const questions = new Set()
    const misconceptions = new Set()
    let subject = ''
    let odds = bktLogOdds(params.p0)
    let successfulEvidenceCount = 0
    let failedEvidenceCount = 0
    let firstObservedAt = null
    let lastObservedAt = null
    let lastIndependentSuccessAt = null
    for (const item of group.values()) {
      firstObservedAt ??= item.timestamp
      lastObservedAt = item.timestamp
      if (typeof item.subject === 'string' && item.subject.trim()) subject = item.subject.trim()
      if (typeof item.questionKey === 'string' && item.questionKey) questions.add(item.questionKey)
      if (Array.isArray(item.misconceptionIds)) {
        for (const id of item.misconceptionIds) {
          if (typeof id === 'string' && id.trim()) misconceptions.add(id.trim())
        }
      }
      if (item.independent !== true || item.evidenceWeight === 0 || item.outcome === 'inconclusive') continue
      odds = bktUpdateLogOdds(odds, item.outcome, item.evidenceWeight, params)
      if (item.outcome === 'success') {
        successfulEvidenceCount++
        lastIndependentSuccessAt = item.timestamp
      } else failedEvidenceCount++
    }
    const independentEvidenceCount = successfulEvidenceCount + failedEvidenceCount
    rows.push({
      knowledgeId,
      subject,
      masteryEstimate: independentEvidenceCount ? bktEstimate(odds) : null,
      modelVersion: 'bkt-v1',
      policyVersion: 'independent-v1',
      totalEvidenceCount: group.size,
      independentEvidenceCount,
      distinctQuestionCount: questions.size,
      successfulEvidenceCount,
      failedEvidenceCount,
      firstObservedAt,
      lastObservedAt,
      lastIndependentSuccessAt,
      evidenceStatus: independentEvidenceCount === 0 ? 'unknown'
        : independentEvidenceCount === 1 ? 'insufficient_evidence' : 'estimated',
      misconceptionReferences: [...misconceptions].sort(learningCoreCompareCodePoints),
    })
  }
  return rows.sort((a, b) => learningCoreCompareCodePoints(a.knowledgeId, b.knowledgeId))
}
