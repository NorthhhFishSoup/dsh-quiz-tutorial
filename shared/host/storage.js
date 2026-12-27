import { lstatSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

export const dataRoot = resolve(process.env.DSH_HOME || join(homedir(), '.dsh'))

// No directories are created during activation. Reject dangling links too.
export function storagePath(root, dir) {
  if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(dir)) throw new Error('Invalid storage directory')
  let path = resolve(root)
  for (const segment of dir.split('/')) {
    path = join(path, segment)
    try {
      const stat = lstatSync(path)
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Unsafe module directory')
      const delta = relative(realpathSync(root), realpathSync(path))
      if (isAbsolute(delta) || delta === '..' || delta.startsWith('..' + sep)) {
        throw new Error('Storage outside data root')
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return path
}
