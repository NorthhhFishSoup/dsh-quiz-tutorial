/**
 * @module tutorial-store
 * One atomic browser value for Tutorial only. Never project events into Quiz,
 * read Quiz storage, or evict another session to make a write fit.
 */
const TUTORIAL_STORAGE_KEY = 'dsh-teacher:tutorial:v1'
const TUTORIAL_MAX_SESSIONS = 32
const TUTORIAL_MAX_EVENTS = 512
const TUTORIAL_MAX_BYTES = 256 * 1024

function tutorialStoreError(error) {
  return { ok: false, error }
}

function tutorialStorage(storage) {
  return storage === undefined ? window.localStorage : storage
}

// Keep unknown, base-valid envelopes opaque. A malformed event of a known
// kind must never be treated as legitimate activity or silently discarded.
function tutorialKnownEvent(envelope) {
  return envelope.source === 'tutorial' && envelope.schemaVersion === 1
    && TUTORIAL_EVENT_TYPES.includes(envelope.type)
}

function tutorialParseStore(raw) {
  if (raw === null) return { ok: true, sessions: [], events: [] }
  if (typeof raw !== 'string') return tutorialStoreError('corrupt')
  if (raw.length > TUTORIAL_MAX_BYTES || utf8ByteLength(raw) > TUTORIAL_MAX_BYTES) {
    return tutorialStoreError('capacity')
  }
  try {
    const data = JSON.parse(raw)
    if (Number.isInteger(data?.schemaVersion) && data.schemaVersion > 1) return tutorialStoreError('unsupported')
    if (!historyExactKeys(data, ['schemaVersion', 'sessions', 'events']) || data.schemaVersion !== 1
      || !Array.isArray(data.sessions) || !Array.isArray(data.events)) return tutorialStoreError('corrupt')
    const { sessions, events } = data
    if (sessions.length > TUTORIAL_MAX_SESSIONS || events.length > TUTORIAL_MAX_EVENTS) {
      return tutorialStoreError('capacity')
    }
    const courses = new Set()
    const timelines = new Map()
    for (const session of sessions) {
      if (Number.isInteger(session?.schemaVersion) && session.schemaVersion > 1) return tutorialStoreError('unsupported')
      if (!validateTutorialSession(session) || courses.has(session.courseId) || timelines.has(session.sessionId)) {
        return tutorialStoreError('corrupt')
      }
      courses.add(session.courseId)
      timelines.set(session.sessionId, [])
    }
    const ids = new Set()
    for (const event of events) {
      const envelope = validateLearningEnvelope(event)
      if (!envelope || ids.has(envelope.id)) return tutorialStoreError('corrupt')
      ids.add(envelope.id)
      if (!tutorialKnownEvent(envelope)) continue
      const timeline = timelines.get(event.payload?.sessionId)
      if (!timeline) return tutorialStoreError('corrupt')
      timeline.push(event)
    }
    for (const session of sessions) {
      if (!validateTutorialReplay(session, timelines.get(session.sessionId))) return tutorialStoreError('corrupt')
    }
    return { ok: true, sessions, events }
  } catch {
    // Refuse replacement on malformed JSON or excessive nesting. No private
    // text is copied into an error message or a second browser storage key.
    return tutorialStoreError('corrupt')
  }
}

function readTutorialStore(storage) {
  try {
    return tutorialParseStore(tutorialStorage(storage).getItem(TUTORIAL_STORAGE_KEY))
  } catch {
    return tutorialStoreError('unavailable')
  }
}

// Called synchronously under one origin-wide lock. Without Web Locks this
// still serializes same-tab handlers and rechecks the value before writing,
// but localStorage does not offer atomic compare-and-swap between tabs.
function tutorialWrite(storage, previous, transition, degraded) {
  const original = storage.getItem(TUTORIAL_STORAGE_KEY)
  const state = tutorialParseStore(original)
  if (!state.ok) return state
  const removing = transition === null
  const { sessions, events } = state
  if (previous !== null && !validateTutorialSession(previous)) return tutorialStoreError('invalid')
  if (removing ? !previous : !validateTutorialTransition(previous, transition)) return tutorialStoreError('invalid')
  const target = removing ? previous : transition.session
  const index = sessions.findIndex(session => session.courseId === target.courseId)
  if (previous === null) {
    if (index !== -1 || sessions.some(session => session.sessionId === target.sessionId)) {
      return tutorialStoreError('conflict')
    }
  } else if (index < 0 || !historyJsonEqual(sessions[index], previous)) {
    return tutorialStoreError('conflict')
  }

  let nextEvents = events
  if (removing) {
    sessions.splice(index, 1)
    nextEvents = events.filter(event => !tutorialKnownEvent(event) || event.payload.sessionId !== previous.sessionId)
  } else {
    if (events.some(event => event.id.trim() === transition.event.id)) return tutorialStoreError('conflict')
    if (index < 0) sessions.push(target)
    else sessions[index] = target
    events.push(transition.event)
  }
  const serialized = JSON.stringify({ schemaVersion: 1, sessions, events: nextEvents })
  const checked = tutorialParseStore(serialized)
  if (!checked.ok) return checked
  if (degraded && storage.getItem(TUTORIAL_STORAGE_KEY) !== original) return tutorialStoreError('conflict')
  try {
    if (!sessions.length && !nextEvents.length) storage.removeItem(TUTORIAL_STORAGE_KEY)
    else storage.setItem(TUTORIAL_STORAGE_KEY, serialized)
  } catch (error) {
    return tutorialStoreError(historyIsQuotaError(error) ? 'quota' : 'unavailable')
  }
  return degraded ? { ok: true, degraded: true } : { ok: true }
}

async function tutorialLockedWrite(previous, transition, options) {
  try {
    const storage = tutorialStorage(options.storage)
    const locks = options.locks === undefined ? globalThis.navigator?.locks : options.locks
    if (!locks?.request) return tutorialWrite(storage, previous, transition, true)
    return await locks.request(TUTORIAL_STORAGE_KEY, () => tutorialWrite(storage, previous, transition, false))
  } catch {
    // A failed lock acquisition is not permission to write without a lock.
    return tutorialStoreError('unavailable')
  }
}

async function commitTutorialSession(previous, transition, options = {}) {
  if (!transition?.ok) return tutorialStoreError('invalid')
  return tutorialLockedWrite(previous, transition, options)
}

async function deleteTutorialSession(previous, options = {}) {
  if (!previous) return tutorialStoreError('invalid')
  return tutorialLockedWrite(previous, null, options)
}

function tutorialStillCurrent(session, store = readTutorialStore()) {
  return store.ok && store.sessions.some(other => historyJsonEqual(other, session))
}
