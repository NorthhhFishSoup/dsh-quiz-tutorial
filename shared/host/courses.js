/** Local course metadata and user-approved material references. No deck writes. */
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, linkSync, lstatSync, mkdirSync, openSync,
  readSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { isAbsolute, join, sep } from 'node:path'
import { TextDecoder } from 'node:util'

const COURSE_BYTES = 128 * 1024
const MATERIAL_BYTES = 2 * 1024 * 1024
const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/
const validId = id => typeof id === 'string' && ID.test(id) && !DEVICE.test(id)
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const real = realpathSync.native

// Never forward Node's filesystem/JSON errors: they can contain paths or source text.
export class CourseError extends Error {}
function requireValid(condition, message) {
  if (!condition) throw new CourseError(message)
}

function text(value, limit, optional = false) {
  if (optional && value === undefined) return ''
  requireValid(typeof value === 'string' && value.trim().length <= limit
    && (optional || value.trim()) && !/[\u0000-\u001f\u007f]/.test(value), '课程文本为空、过长或包含控制字符')
  return value.trim()
}

function courseInfo(input) {
  requireValid(record(input) && validId(input.id), '课程 id 不合法')
  const aliases = input.subjectAliases === undefined ? [] : input.subjectAliases
  requireValid(Array.isArray(aliases) && aliases.length <= 50, '课程别名最多 50 项')
  return {
    id: input.id, title: text(input.title, 120), description: text(
      typeof input.description === 'string' ? input.description.replace(/\r?\n/g, ' ') : input.description, 600, true),
    subjectAliases: [...new Set(aliases.map(alias => text(alias, 120)))],
  }
}

function courseDirectory(dir) {
  requireValid(lstatSync(dir).isDirectory(), '课程目录不可用')
  return real(dir)
}

/** Publish a complete file atomically without the overwrite race of rename(). */
export function saveCourse(dir, input) {
  requireValid(record(input) && Object.keys(input).every(k =>
    ['id', 'title', 'description', 'subjectAliases'].includes(k)), '只能新建课程基本信息')
  const info = courseInfo(input)
  const now = new Date().toISOString()
  const data = { formatVersion: 1, ...info, materialRoots: [], materials: [], createdAt: now, updatedAt: now }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const base = courseDirectory(dir)
    const temp = join(base, '.' + randomUUID() + '.tmp')
    const fd = openSync(temp, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, JSON.stringify(data, null, 2) + '\n')
      } finally {
        closeSync(fd)
      }
      linkSync(temp, join(base, info.id + '.json'))
    } finally {
      try { unlinkSync(temp) } catch { /* A leftover .tmp is never a course. */ }
    }
    return { ...info, materials: [], deckIds: [] }
  } catch (error) {
    throw new CourseError(error.code === 'EEXIST' ? '课程已存在，不能覆盖' : '无法新建课程')
  }
}

/** Read one bounded regular file from a verified descriptor, never a FIFO/device. */
function readFile(path, limit, authorize) {
  const target = real(path)
  authorize(target)
  const before = lstatSync(target, { bigint: true })
  requireValid(before.isFile() && before.size <= limit, '文件不是普通文件或超过大小限制')
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const opened = fstatSync(fd, { bigint: true })
    requireValid(opened.isFile() && opened.dev === before.dev && opened.ino === before.ino
      && opened.size === before.size && real(path) === target, '文件已发生变化，请重试')
    authorize(target)
    const bytes = Buffer.alloc(Number(opened.size))
    let offset = 0
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, offset)
      requireValid(n > 0, '文件已发生变化，请重试')
      offset += n
    }
    const after = fstatSync(fd, { bigint: true })
    requireValid(after.size === opened.size && after.mtimeNs === opened.mtimeNs, '文件已发生变化，请重试')
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    requireValid(!content.includes('\0'), '文件不是 UTF-8 文本')
    return { content, bytes }
  } finally {
    closeSync(fd)
  }
}

function readCourse(base, id) {
  const file = join(base, id + '.json')
  const { content } = readFile(file, COURSE_BYTES, target => {
    requireValid(target === file && lstatSync(file).isFile(), '课程文件不能是链接')
  })
  const data = JSON.parse(content)
  requireValid(data?.formatVersion === 1 && data.id === id, '课程版本不支持或 id 与文件名不一致')
  const info = courseInfo(data)
  return { data, info }
}

function localPath(value) {
  requireValid(typeof value === 'string' && isAbsolute(value) && !value.includes('\0')
    && (process.platform !== 'win32' || /^[a-z]:[\\/][^:]*$/i.test(value)), '材料路径须为本地绝对路径')
  return value
}

function materialContent(data, item) {
  requireValid(validId(item?.id) && (item.kind === undefined || ['markdown', 'text'].includes(item.kind)), '材料格式错误')
  requireValid(item.sha256 === undefined || (typeof item.sha256 === 'string'
    && /^[0-9a-f]{64}$/i.test(item.sha256)), '材料摘要不合法')
  const label = text(item.label, 120)
  requireValid(Array.isArray(data.materialRoots) && data.materialRoots.length > 0, '课程未授权材料目录')
  const { bytes, content } = readFile(localPath(item.path), MATERIAL_BYTES, target => {
    const approved = data.materialRoots.some(root => {
      try {
        const base = real(localPath(root))
        return statSync(base).isDirectory() && target.startsWith(base.endsWith(sep) ? base : base + sep)
      } catch { return false }
    })
    requireValid(approved, '材料不在授权目录内')
  })
  const normalized = content.replace(/\r\n?/g, '\n')
  let totalLines = normalized.endsWith('\n') || !normalized ? 0 : 1
  for (let i = 0; i < normalized.length; i++) if (normalized[i] === '\n') totalLines++
  return { label, bytes, normalized, totalLines }
}

/** Public requests use identifiers and a closed 1-based line interval only. */
export function readMaterial(dir, input) {
  requireValid(record(input) && Object.keys(input).every(k =>
    ['courseId', 'materialId', 'startLine', 'endLine'].includes(k)), '只能按课程、材料 id 和行号读取')
  const { courseId, materialId, startLine, endLine } = input
  requireValid(validId(courseId) && validId(materialId), '课程或材料 id 不合法')
  requireValid(Number.isSafeInteger(startLine) && Number.isSafeInteger(endLine)
    && startLine >= 1 && endLine >= startLine && endLine - startLine < 200, '行号范围不合法，最多读取 200 行')
  try {
    const { data } = readCourse(courseDirectory(dir), courseId)
    const matches = Array.isArray(data.materials) ? data.materials.filter(item => item?.id === materialId) : []
    requireValid(matches.length === 1, '课程中没有该材料或材料 id 重复')
    const [item] = matches
    const { bytes, normalized, totalLines } = materialContent(data, item)
    requireValid(endLine <= totalLines, '行号越界，请刷新课程')
    let start = 0
    for (let i = 1; i < startLine; i++) start = normalized.indexOf('\n', start) + 1
    let end = start - 1
    for (let i = startLine; i <= endLine; i++) end = normalized.indexOf('\n', end + 1)
    const excerpt = normalized.slice(start, end === -1 ? undefined : end)
    requireValid(Buffer.byteLength(excerpt) <= 64 * 1024, '材料片段超过 64 KiB，请缩小行号范围')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    return { text: excerpt, sha256, stale: item.sha256?.toLowerCase() !== sha256, startLine, endLine, totalLines }
  } catch (error) {
    if (error instanceof CourseError) throw error
    throw new CourseError('课程或材料不存在、无法读取或不是有效 UTF-8 文本')
  }
}

function listMaterials(data, errors) {
  if (data.materials === undefined) return []
  if (!Array.isArray(data.materials)) {
    errors.push(data.id + '：材料列表格式错误')
    return []
  }
  const counts = new Map()
  for (const item of data.materials) counts.set(item?.id, (counts.get(item?.id) ?? 0) + 1)
  const result = []
  for (const [index, item] of data.materials.entries()) {
    try {
      requireValid(counts.get(item?.id) === 1, '材料 id 重复')
      const { label, totalLines } = materialContent(data, item)
      result.push({ id: item.id, label, lineCount: totalLines })
    } catch (error) {
      const message = error instanceof CourseError ? error.message : '文件不存在、不可读或编码无效'
      errors.push(data.id + '：材料 ' + (index + 1) + '，' + message)
    }
  }
  return result
}

/** Deterministic assignment in memory. An explicit missing course never falls back. */
export function loadCourses(dir, decks = []) {
  const errors = []
  const courses = []
  const unassigned = []
  const index = new Map()
  const byId = new Map()
  const order = new Map()
  let base
  let names = []
  try {
    base = courseDirectory(dir)
    names = readdirSync(base).filter(name => name.endsWith('.json')).sort()
  } catch (error) {
    if (error.code !== 'ENOENT') errors.push('课程目录不可用')
  }
  for (const name of names) {
    const id = name.slice(0, -5)
    if (!validId(id)) {
      errors.push('课程文件名不合法')
      continue
    }
    try {
      const { data, info } = readCourse(base, id)
      const course = { ...info, materials: listMaterials(data, errors), deckIds: [] }
      courses.push(course)
      byId.set(id, course)
      order.set(id, Number.isFinite(data.order) ? data.order : 0)
      for (const key of [info.title, ...info.subjectAliases]) {
        if (!index.has(key)) index.set(key, new Set())
        index.get(key).add(id)
      }
    } catch (error) {
      errors.push(id + '：' + (error instanceof CourseError ? error.message : '课程文件无效或不可读'))
    }
  }
  courses.sort((a, b) => order.get(a.id) - order.get(b.id))
  for (const deck of decks) {
    const matches = index.get(deck.subject?.trim())
    let course
    if (deck.courseId !== undefined) {
      course = byId.get(deck.courseId)
      if (!course) errors.push('题集 ' + deck.id + ' 指向不存在的课程 ' + (validId(deck.courseId) ? deck.courseId : ''))
    } else if (matches?.size === 1) {
      course = byId.get(matches.values().next().value)
    } else if (matches?.size > 1) {
      errors.push('题集 ' + deck.id + ' 的课程归属冲突：' + [...matches].sort().join('、'))
    }
    if (course) course.deckIds.push(deck.id)
    else unassigned.push(deck.id)
  }
  return { courses, unassigned, errors: errors.sort() }
}
