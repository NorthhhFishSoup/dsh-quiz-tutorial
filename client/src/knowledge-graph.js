/**
 * Resolve explicit knowledge dependencies across local decks. The graph
 * advises the learner, never modifies evidence or restricts practice.
 * Requires HISTORY_STABLE_ID_PATTERN and learningCoreCompareCodePoints.
 */
function buildKnowledgeGraph(decks, student, knowledgeQuestions) {
  const list = Array.isArray(decks) ? decks : []
  const valid = id => typeof id === 'string' && HISTORY_STABLE_ID_PATTERN.test(id)
  const sorted = ids => [...ids].sort(learningCoreCompareCodePoints)
  const nodes = new Map()
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {
      id, defined: false, playable: false, labels: new Set(), signatures: new Set(),
      prerequisites: new Set(), dependents: new Set(),
    })
    return nodes.get(id)
  }

  for (const deck of list) {
    if (!Array.isArray(deck?.knowledgeGraph)) continue
    for (const declaration of deck.knowledgeGraph) {
      if (!valid(declaration?.id)) continue
      const current = node(declaration.id)
      current.defined = true
      const label = typeof declaration.label === 'string' ? declaration.label.trim() : ''
      if (label) current.labels.add(label)
      // Omitted metadata can be supplied in another deck. Compare explicit
      // prerequisite sets without regard to input order or duplicate entries.
      if (!Array.isArray(declaration.prerequisites)) continue
      const parents = sorted(new Set(declaration.prerequisites.filter(valid)))
      current.signatures.add(JSON.stringify(parents))
      for (const parent of parents) {
        current.prerequisites.add(parent)
        node(parent).dependents.add(current.id)
      }
    }
  }
  if (!nodes.size) return { rows: [], issueCount: 0 }

  // Question tags can supply a definition without declaring additional edges.
  // Only single-skill items with a fresh candidate can be offered for practice.
  const available = Array.isArray(knowledgeQuestions)
    ? new Set(knowledgeQuestions.map(item => item?.knowledgeId)) : null
  for (const deck of list) {
    if (!Array.isArray(deck?.questions)) continue
    for (const question of deck.questions) {
      if (!Array.isArray(question?.knowledgeIds)) continue
      for (const id of question.knowledgeIds) {
        if (!valid(id)) continue
        const current = node(id)
        current.defined = true
        if (question.knowledgeIds.length === 1 && (!available || available.has(id))) current.playable = true
      }
    }
  }

  const rows = sorted(nodes.keys()).map(id => {
    const current = nodes.get(id)
    const issues = []
    if (!current.defined) issues.push('missing')
    if (current.labels.size > 1 || current.signatures.size > 1) issues.push('conflict')
    const row = {
      id, label: current.labels.size === 1 ? current.labels.values().next().value : '',
      prerequisites: sorted(current.prerequisites), dependents: sorted(current.dependents),
      issues, nextId: null,
    }
    current.row = row
    return row
  })

  const order = knowledgeGraphPostorder(nodes)
  const states = new Map()
  for (const state of Array.isArray(student?.rows) ? student.rows : []) {
    if (state?.knowledgeId) states.set(state.knowledgeId, state)
  }

  // Postorder visits prerequisites first outside cycles. Cache the longest
  // eligible path for each node, avoiding repeated walks of shared ancestry.
  for (const current of order) {
    const row = current.row
    current.unsafe = row.issues.length > 0 || row.prerequisites.some(id => nodes.get(id).unsafe)
    if (current.unsafe) continue
    let best = null
    for (const id of row.prerequisites) {
      const candidate = nodes.get(id).best
      if (!candidate) continue
      if (!best || candidate.distance > best.distance || (candidate.distance === best.distance
        && learningCoreCompareCodePoints(candidate.id, best.id) < 0)) best = candidate
    }
    if (best) {
      row.nextId = best.id
      current.best = { id: best.id, distance: best.distance + 1 }
    } else {
      const state = states.get(row.id)
      const needsReview = !state || !(state.independentEvidenceCount >= 2)
        || ['diagnostic', 'overdue', 'due'].includes(state.status)
      if (current.playable && needsReview) current.best = { id: row.id, distance: 0 }
    }
  }
  return { rows, issueCount: rows.filter(row => row.issues.length).length }
}

// Iterative Kosaraju traversal marks only actual cycle members. A downstream
// node with an unsafe prerequisite is not itself a cycle. No recursion even
// when many small decks form one very long dependency chain.
function knowledgeGraphPostorder(nodes) {
  const visited = new Set()
  const order = []
  for (const start of nodes.values()) {
    if (visited.has(start)) continue
    const stack = [{ current: start, index: 0 }]
    visited.add(start)
    while (stack.length) {
      const frame = stack[stack.length - 1]
      const parents = frame.current.row.prerequisites
      if (frame.index === parents.length) {
        order.push(frame.current)
        stack.pop()
        continue
      }
      const parent = nodes.get(parents[frame.index++])
      if (!visited.has(parent)) {
        visited.add(parent)
        stack.push({ current: parent, index: 0 })
      }
    }
  }
  visited.clear()
  for (let i = order.length - 1; i >= 0; i--) {
    const start = order[i]
    if (visited.has(start)) continue
    const component = [start]
    visited.add(start)
    for (let cursor = 0; cursor < component.length; cursor++) {
      for (const id of component[cursor].row.dependents) {
        const next = nodes.get(id)
        if (visited.has(next)) continue
        visited.add(next)
        component.push(next)
      }
    }
    if (component.length > 1 || start.prerequisites.has(start.id)) {
      for (const member of component) member.row.issues.push('cycle')
    }
  }
  return order
}
