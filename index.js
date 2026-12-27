/** One DSH entry point. Quiz keeps its existing contract behind the shell. */
import { resolve } from 'node:path'
import { registry, validateRegistry } from './modules/registry.js'
import { dataRoot, storagePath } from './shared/host/storage.js'
import { CourseError, loadCourses, saveCourse, readMaterial } from './shared/host/courses.js'
import { guarded, isJsonRequest, readJsonBody, sendJson, sendError } from './shared/host/http.js'

export { __internal } from './modules/quiz/host.js'

function jsonAction(action, code, maxBytes) {
  return async (req, res, peer) => {
    if (!isJsonRequest(req)) return sendError(res, 415, 'unsupported-media-type', 'JSON required')
    try {
      const body = await readJsonBody(req, maxBytes)
      // The owner connection can end while the request body is streaming.
      if (peer?.signal?.aborted) return sendError(res, 401, 'unauthenticated', 'Session ended')
      sendJson(res, 200, { ...action(body), ok: true })
    } catch (error) {
      // Filesystem and parser exceptions can contain private paths or input.
      sendError(res, 400, code, error instanceof CourseError ? error.message : 'Unable to process request')
    }
  }
}

function registerRoute(ctx, path, method, handler, { asset = false } = {}) {
  if (asset && path !== '/dsh-quiz/mermaid.min.js') throw new Error('Private route')
  ctx.inject(['webServer', 'connection'], web => {
    web.effect(() => web.webServer.register({
      kind: 'exact', path,
      ...(asset ? {} : { auth: 'required' }),
      handler: asset ? handler : guarded(Reflect.get(web, 'connection'), method, handler),
    }), path)
  })
}

function context(ctx, meta, storage, citation, pending) {
  function register(service, def, label) {
    if (!meta[service].includes(def.name)) throw new Error('Undeclared ' + service + ' name')
    pending.push(() => ctx.inject([service], target => {
      target.effect(() => target[service].register(def), label)
    }))
  }
  return Object.freeze({
    meta, storage, citation,
    registerRoute(path, method, handler, options) {
      if (!meta.routePrefix || !path.startsWith(meta.routePrefix + '/') || path.includes('..')) {
        throw new Error('Route outside module namespace')
      }
      if (options?.asset && path !== '/dsh-quiz/mermaid.min.js') throw new Error('Private route')
      pending.push(() => registerRoute(ctx, path, method, handler, options))
    },
    registerTool(def, label) { register('tools', def, label) },
    registerSkill(def) { register('skills', def, def.name) },
  })
}

export function apply(ctx, options = {}) {
  const report = message => console.warn('[DSH Teacher]', message)
  const root = resolve(options.dataRoot ?? dataRoot)
  // These two directory overrides are trusted caller/test options only.
  const courses = () => options.courseDir ?? storagePath(root, 'dsh-teacher/courses')
  const citation = jsonAction(input => readMaterial(courses(), input), 'invalid-citation')
  const modules = new Map()
  for (const meta of validateRegistry(registry, report)) {
    if (!meta.activate) continue
    const storage = meta.storage && (() => options.moduleDataDirs?.[meta.id]
      ?? (meta.id === 'quiz' ? options.userDir : undefined)
      ?? storagePath(root, meta.storage.dir))
    try {
      storage?.()
      // Validate a complete descriptor before exposing any of its contributions.
      const pending = []
      const api = meta.activate(context(ctx, meta, storage, citation, pending))
      for (const register of pending) register()
      modules.set(meta.id, api)
    } catch {
      report('Failed to activate ' + meta.id)
    }
  }
  registerRoute(ctx, '/dsh-teacher/courses', 'GET', (_req, res) => {
    try {
      const { decks, errors } = modules.get('quiz')?.readDecks() ?? { decks: [], errors: ['Quiz unavailable'] }
      const result = loadCourses(courses(), decks)
      if (errors.length) result.errors.push('Quiz catalogue has ' + errors.length + ' warning(s)')
      sendJson(res, 200, { ok: true, ...result, decks })
    } catch {
      sendError(res, 500, 'unavailable', 'Course catalogue unavailable')
    }
  })
  registerRoute(ctx, '/dsh-teacher/courses/create', 'POST',
    jsonAction(input => ({ course: saveCourse(courses(), input) }), 'invalid-course', 48 * 1024))
}
