import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { apply } from '../index.js'
import { makeReq, makeRes, stubContext, tempDirs } from './helpers.mjs'
import { sampleDeck } from './learning-helpers.mjs'

const courses = '/dsh-teacher/courses'
const create = courses + '/create'
const citation = '/dsh-teacher/notes/citation'
const quiz = '/dsh-quiz/decks'
const methods = new Map([[courses, 'GET'], [create, 'POST'], [citation, 'POST'], [quiz, 'GET'], [quiz + '/delete', 'POST']])
const headers = { host: 'localhost', 'content-type': 'application/json; charset=utf-8' }
const owner = { principal: { kind: 'owner' }, signal: new AbortController().signal }
const modern = { admit() { assert.fail('DSH already admitted this peer') } }
const course = { id: 'os', title: '操作系统', subjectAliases: ['OS'] }
const query = { courseId: 'os', materialId: 'lecture', startLine: 1, endLine: 2 }

function setup(t, connection) {
  const dirs = tempDirs()
  t.after(() => dirs.cleanup())
  const stub = stubContext({ connection })
  apply(stub.ctx, { dataRoot: dirs.root })
  const routes = new Map(stub.routes.map(route => [route.path, route]))
  async function send(path, body, options = {}) {
    const req = makeReq({
      method: methods.get(path), headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
      ...options,
    })
    const response = makeRes()
    await routes.get(path).handler(req, response, owner)
    assert.equal(response.headers['cache-control'], 'no-store')
    return response
  }
  return { root: dirs.root, routes, send, tools: stub.tools }
}

test('Teacher and legacy Quiz routes reject unexpected legacy auth results before reading the body', async t => {
  let response
  const { routes, root } = setup(t, { requestRejection: () => response() })
  for (const [path, method] of methods) {
    const route = routes.get(path)
    assert.equal(route.auth, 'required')
    for (const [reject, expected] of [
      [() => 401, 401], [() => 403, 403], [() => false, 503], [() => 200, 503],
      [() => '403', 503], [() => NaN, 503], [() => ({}), 503],
      [() => Promise.resolve(undefined), 503], [() => Promise.reject(new Error('private')), 503],
      [() => { throw new Error('private') }, 503],
    ]) {
      response = reject
      const res = makeRes()
      await route.handler({ method, headers, async *[Symbol.asyncIterator]() { assert.fail('unexpected read') } }, res, owner)
      assert.equal(res.status, expected)
      assert.equal(res.json().ok, false)
      assert.doesNotMatch(res.body, /private/)
    }
  }
  assert.deepEqual(readdirSync(root), [])
})

test('legacy undefined and null admit valid requests but missing Host and malformed inputs cannot create courses', async t => {
  for (const accepted of [undefined, null]) {
    const { send, root } = setup(t, { requestRejection: () => accepted })
    assert.equal((await send(courses)).status, 200)
    assert.equal((await send(create, course, { headers: { ...headers, host: '' } })).status, 403)
    assert.equal((await send(create, course, { headers: { host: 'localhost' } })).status, 415)
    for (const [path, method] of methods) {
      const res = await send(path, undefined, { method: 'PATCH' })
      assert.equal(res.status, 405)
      assert.equal(res.headers.allow, method)
    }
    for (const invalid of ['{"private":not-json}', 'a'.repeat(17000), { ...course, materialRoots: [root] },
      { ...course, materials: [] }, { ...course, id: '../course' }, { ...course, path: root }]) {
      const res = await send(create, invalid)
      assert.equal(res.status, 400)
      assert.equal(res.json().code, 'invalid-course')
      assert.doesNotMatch(res.body, /private|dsh-quiz-test-/)
    }
    assert.deepEqual(readdirSync(root), [])
    const created = await send(create, course)
    assert.equal(created.status, 200)
    assert.equal(created.json().course.id, 'os')
    assert.equal((await send(create, { ...course, title: 'Replacement' })).status, 400)
    assert.equal((await send(courses)).json().courses[0].title, course.title)
  }
})

test('modern owner-only admission protects the complete route set, including citation and create', async t => {
  const { routes, root } = setup(t, modern)
  for (const [path, method] of methods) {
    for (const [peer, expected] of [
      [undefined, 401], [{ ...owner, signal: AbortSignal.abort() }, 401],
      [{ ...owner, principal: { kind: 'guest' } }, 403],
    ]) {
      const res = makeRes()
      await routes.get(path).handler({ method, headers, async *[Symbol.asyncIterator]() { assert.fail('unexpected read') } }, res, peer)
      assert.equal(res.status, expected)
    }
  }
  assert.deepEqual(readdirSync(root), [])
})

test('Teacher groups old Quiz files without rewriting, and explicit bindings survive the original save/list tools', async t => {
  const { send, root, tools } = setup(t, modern)
  const old = join(root, 'dsh-quiz', 'decks')
  mkdirSync(old, { recursive: true })
  const legacy = join(old, 'legacy.json')
  const raw = JSON.stringify(sampleDeck({ id: 'legacy', subject: ' OS ' }))
  writeFileSync(legacy, raw)
  const mtime = statSync(legacy).mtimeMs
  assert.deepEqual((await send(courses)).json().unassigned, ['legacy'])
  assert.ok(!existsSync(join(root, 'dsh-teacher')))
  assert.equal((await send(create, course)).status, 200)
  const explicit = sampleDeck({ id: 'explicit', subject: 'Other', courseId: 'os' })
  const save = tools.find(tool => tool.name === 'quiz_save_deck')
  assert.equal((await save.execute({ deck: JSON.stringify(explicit) })).ok, true)
  const list = await tools.find(tool => tool.name === 'quiz_list_decks').execute()
  assert.equal(list.decks.find(deck => deck.id === 'explicit').courseId, 'os')
  const view = (await send(courses)).json()
  assert.deepEqual([...view.courses[0].deckIds].sort(), ['explicit', 'legacy'])
  assert.deepEqual(view.decks, (await send(quiz)).json().decks)
  assert.deepEqual(readdirSync(join(root, 'dsh-teacher')), ['courses'])
  assert.equal(readFileSync(legacy, 'utf8'), raw)
  assert.equal(statSync(legacy).mtimeMs, mtime)
  writeFileSync(join(old, 'broken.json'), 'private-fragment')
  const warning = await send(courses)
  assert.ok(warning.json().errors.length)
  assert.doesNotMatch(warning.body, /private-fragment|dsh-quiz-test-/)
})

test('manual grants yield only selected lines, disclose drift, and never reveal local paths or rewrite files', async t => {
  const { send, root } = setup(t, modern)
  await send(create, course)
  const file = join(root, 'dsh-teacher', 'courses', 'os.json')
  const approved = join(root, 'private-directory')
  const material = join(approved, 'private-document.md')
  mkdirSync(approved)
  const content = 'First\r\n第二行\r\nsecret-tail'
  const sha256 = createHash('sha256').update(content).digest('hex')
  writeFileSync(material, content)
  const raw = JSON.stringify({
    ...JSON.parse(readFileSync(file, 'utf8')), materialRoots: [approved],
    materials: [{ id: 'lecture', label: 'Lesson', path: material, kind: 'markdown', sha256 }],
  })
  writeFileSync(file, raw)
  const list = await send(courses)
  assert.deepEqual(list.json().courses[0].materials, [{ id: 'lecture', label: 'Lesson', lineCount: 3 }])
  const first = await send(citation, query)
  assert.deepEqual(first.json(), { ok: true, text: 'First\n第二行', startLine: 1, endLine: 2, totalLines: 3, sha256, stale: false })
  writeFileSync(material, 'First\nChanged\nsecret-tail')
  const changed = await send(citation, query)
  assert.equal(changed.json().text, 'First\nChanged')
  assert.equal(changed.json().stale, true)
  assert.notEqual(changed.json().sha256, sha256)
  const failures = []
  for (const patch of [{ path: material }, { endLine: 4 }, { courseId: 'missing' }, { materialId: 'missing' }]) {
    const res = await send(citation, { ...query, ...patch })
    assert.equal(res.status, 400)
    assert.equal(res.json().code, 'invalid-citation')
    failures.push(res)
  }
  for (const res of [list, first, changed, ...failures]) {
    assert.doesNotMatch(res.body, /dsh-quiz-test-|private-directory|private-document|secret-tail/)
  }
  assert.equal(readFileSync(file, 'utf8'), raw)
  assert.equal(readFileSync(material, 'utf8'), 'First\nChanged\nsecret-tail')
})

test('revoking an owner during a body read prevents later mutations or material reads', async t => {
  const { root, routes } = setup(t, modern)
  for (const [path, body] of [[create, course], [citation, query], [quiz + '/delete', { id: 'old' }]]) {
    const controller = new AbortController()
    const req = {
      method: 'POST', headers,
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(JSON.stringify(body))
        controller.abort()
      },
    }
    const response = makeRes()
    await routes.get(path).handler(req, response, { ...owner, signal: controller.signal })
    assert.equal(response.status, 401, path)
    assert.deepEqual(readdirSync(root), [])
  }
})

test('course creation accepts a full set of UTF-8 aliases and a multiline form description', async t => {
  const { send } = setup(t, modern)
  const subjectAliases = Array.from({ length: 50 }, (_, i) => String(i).padStart(2, '0') + '书'.repeat(118))
  const response = await send(create, { ...course, description: 'one\ntwo', subjectAliases })
  assert.equal(response.status, 200)
  assert.equal(response.json().course.description, 'one two')
  assert.deepEqual(response.json().course.subjectAliases, subjectAliases)
})
