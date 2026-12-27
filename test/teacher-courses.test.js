import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadCourses, readMaterial, saveCourse } from '../shared/host/courses.js'
import { tempDirs } from './helpers.mjs'

function fixture(t) {
  const dirs = tempDirs()
  t.after(() => dirs.cleanup())
  const dir = join(dirs.root, 'courses')
  const root = join(dirs.root, 'notes')
  const sibling = join(dirs.root, 'notes-other')
  for (const path of [root, sibling]) mkdirSync(path)
  const path = join(root, 'lecture.md')
  const file = join(dir, 'os.json')
  const material = { id: 'm1', label: 'Lecture', path, kind: 'markdown' }
  function configure(overrides = {}) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify({
      formatVersion: 1, id: 'os', title: 'OS', materialRoots: [root], materials: [material], ...overrides,
    }))
  }
  const read = (overrides = {}) => readMaterial(dir, {
    courseId: 'os', materialId: 'm1', startLine: 1, endLine: 1, ...overrides,
  })
  return { dir, root, sibling, path, file, material, configure, read }
}

test('creation publishes a versioned course once, rejects grants and traversal, and never returns paths', t => {
  const { dir, root, file } = fixture(t)
  const input = { id: 'os', title: ' OS ', description: ' Systems ', subjectAliases: [' Sys ', 'Sys'] }
  assert.deepEqual(loadCourses(dir, [{ id: 'a', subject: 'OS' }]), { courses: [], unassigned: ['a'], errors: [] })
  for (const patch of [
    { materialRoots: [root] }, { materials: [] }, { path: root }, { order: 1 },
    { id: '../x' }, { id: 'x/y' }, { id: 'con' }, { id: 'other.json' }, { id: 'a'.repeat(65) },
    { title: '' }, { title: 'a'.repeat(121) }, { description: 'a'.repeat(601) },
    { subjectAliases: [null] }, { subjectAliases: Array(51).fill('alias') },
  ]) assert.throws(() => saveCourse(dir, { ...input, ...patch }))
  const created = saveCourse(dir, input)
  assert.deepEqual(created, { id: 'os', title: 'OS', description: 'Systems', subjectAliases: ['Sys'], materials: [], deckIds: [] })
  const bytes = readFileSync(file)
  const stored = JSON.parse(bytes)
  assert.equal(stored.formatVersion, 1)
  assert.deepEqual(stored.materialRoots, [])
  assert.throws(() => saveCourse(dir, { ...input, title: 'Replacement' }), /不能覆盖/)
  assert.deepEqual(readFileSync(file), bytes)
  assert.deepEqual(readdirSync(dir), ['os.json'])
  assert.deepEqual(loadCourses(dir).courses, [created])
})

test('title and alias assignment is deterministic, explicit IDs take precedence, and dangling IDs never fall back', t => {
  const { dir, root } = fixture(t)
  const decks = [
    { id: 'explicit', subject: 'OS', courseId: 'b' },
    { id: 'ambiguous', subject: ' OS ' },
    { id: 'dangling', subject: 'Kernel', courseId: 'removed' },
    { id: 'alias', subject: ' Sys ' }, { id: 'miss', subject: 'sys' },
  ]
  const deckFile = join(root, 'untouched.json')
  const raw = JSON.stringify(decks)
  writeFileSync(deckFile, raw)
  const mtime = statSync(deckFile).mtimeMs
  const configs = [{ id: 'a', title: 'OS', subjectAliases: ['Sys', 'OS'] }, { id: 'b', title: 'Kernel', subjectAliases: ['OS'] }]
  const run = name => {
    const path = join(dir, name)
    for (const input of name === 'forward' ? configs : [...configs].reverse()) saveCourse(path, input)
    const view = loadCourses(path, decks)
    assert.deepEqual(loadCourses(path, decks), view)
    return view
  }
  const view = run('forward')
  assert.deepEqual(view, run('reverse'))
  assert.deepEqual(view.courses.map(c => c.deckIds), [['alias'], ['explicit']])
  assert.deepEqual(view.unassigned, ['ambiguous', 'dangling', 'miss'])
  assert.match(view.errors.join(' '), /ambiguous.*a、b/)
  assert.match(view.errors.join(' '), /dangling.*removed/)
  assert.equal(JSON.stringify(decks), raw)
  assert.equal(readFileSync(deckFile, 'utf8'), raw)
  assert.equal(statSync(deckFile).mtimeMs, mtime)
})

test('invalid files, unsupported versions and mismatched names are isolated without disclosing their content', t => {
  const { dir, configure } = fixture(t)
  configure({ materials: [] })
  writeFileSync(join(dir, 'bad.json'), '{"private secret":xx}')
  writeFileSync(join(dir, 'name.json'), JSON.stringify({ id: 'other', title: 'hidden', formatVersion: 1 }))
  writeFileSync(join(dir, 'future.json'), JSON.stringify({ id: 'future', title: 'hidden', formatVersion: 2 }))
  writeFileSync(join(dir, 'large.json'), Buffer.alloc(128 * 1024 + 1))
  const view = loadCourses(dir)
  assert.deepEqual(view.courses.map(c => c.id), ['os'])
  assert.equal(view.errors.length, 4)
  assert.doesNotMatch(JSON.stringify(view), /private secret|hidden|\.json/)
})

test('material excerpts use closed 1-based intervals, strip the BOM, and detect changed raw bytes on every read', t => {
  const { dir, path, read, configure, material } = fixture(t)
  const original = '\ufeff第一行\r\n\r\n第三行\r\n'
  const hash = value => createHash('sha256').update(value).digest('hex')
  writeFileSync(path, original)
  configure({ materials: [{ ...material, sha256: hash(original) }] })
  const view = loadCourses(dir)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.courses[0].materials, [{ id: 'm1', label: 'Lecture', lineCount: 3 }])
  assert.doesNotMatch(JSON.stringify(view), /lecture\.md|第一行|sha256|materialRoots/)
  assert.deepEqual(read({ endLine: 3 }), {
    text: '第一行\n\n第三行', startLine: 1, endLine: 3, totalLines: 3, sha256: hash(original), stale: false,
  })
  assert.equal(read({ startLine: 2, endLine: 2 }).text, '')
  writeFileSync(path, 'new\nend')
  assert.deepEqual(read({ startLine: 2, endLine: 2 }), {
    text: 'end', startLine: 2, endLine: 2, totalLines: 2, sha256: hash('new\nend'), stale: true,
  })
  assert.throws(() => read({ endLine: 3 }), /越界/)
  unlinkSync(path)
  assert.throws(() => read(), error => /不存在/.test(error.message) && !error.message.includes('lecture.md'))
})

test('a caller cannot select a path, reuse another course grant, or request invalid or oversized excerpts', t => {
  const { dir, path, read, configure } = fixture(t)
  writeFileSync(path, 'x\n'.repeat(201))
  configure()
  saveCourse(dir, { id: 'other', title: 'Other' })
  assert.equal(read({ endLine: 200 }).totalLines, 201)
  assert.equal(read().stale, true)
  for (const override of [
    { path }, { courseId: '../os' }, { courseId: 'other' }, { materialId: 'missing' },
    { startLine: 0 }, { endLine: 201 }, { endLine: '1' }, { startLine: 1.5 }, { startLine: 2 },
  ]) assert.throws(() => read(override))
  writeFileSync(path, '字'.repeat(22000))
  assert.throws(() => read(), /64 KiB/)
  for (const invalid of [Buffer.from([0xc3, 0x28]), Buffer.from('a\0b'), Buffer.alloc(2 * 1024 * 1024 + 1)]) {
    writeFileSync(path, invalid)
    assert.throws(() => read())
    const view = loadCourses(dir)
    assert.equal(view.errors.length, 1)
    assert.deepEqual(view.courses[0].materials, [])
  }
})

test('bad grants, duplicate IDs, sibling prefix tricks and directories do not invalidate the course or leak paths', t => {
  const { dir, path, material, root, sibling, configure, read } = fixture(t)
  writeFileSync(path, 'normal')
  const outside = join(sibling, 'outside.txt')
  writeFileSync(outside, 'secret')
  for (const config of [
    { materialRoots: [] }, { materialRoots: ['.'] }, { materials: [material, material] },
    { materials: [{ ...material, path: outside }] }, { materials: [{ ...material, path: root }] },
    { materials: [{ ...material, path: 'lecture.md' }] },
  ]) {
    configure(config)
    const view = loadCourses(dir)
    assert.ok(view.errors.length)
    assert.deepEqual(view.courses[0].materials, [])
    assert.doesNotMatch(JSON.stringify(view), /outside|notes-other|lecture\.md|secret/)
    assert.throws(() => read())
  }
})

test('a material directory symlink redirected outside the approved root is rejected after listing', t => {
  const { dir, root, sibling, material, configure, read } = fixture(t)
  const inside = join(root, 'inside')
  const link = join(root, 'link')
  mkdirSync(inside)
  writeFileSync(join(inside, 'lesson.txt'), 'allowed')
  writeFileSync(join(sibling, 'lesson.txt'), 'secret')
  const kind = process.platform === 'win32' ? 'junction' : 'dir'
  symlinkSync(inside, link, kind)
  configure({ materials: [{ ...material, path: join(link, 'lesson.txt') }] })
  assert.equal(loadCourses(dir).courses[0].materials.length, 1)
  assert.equal(read().text, 'allowed')
  unlinkSync(link)
  symlinkSync(sibling, link, kind)
  assert.throws(() => read(), /授权目录/)
  assert.equal(loadCourses(dir).courses[0].materials.length, 0)
})
