const JSON_MEDIA_TYPE = /^application\/json(?:\s*;|$)/i

async function readJsonBody(req, limit = 16 * 1024) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > limit) throw new Error('request body too large')
    chunks.push(buffer)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return {}
  return JSON.parse(raw)
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function sendError(res, status, code, message) {
  sendJson(res, status, { ok: false, code, message })
}

const REJECTION_MESSAGES = {
  401: 'browser session required',
  403: 'request rejected by the connection trust fence',
  503: 'connection service unavailable',
}

/**
 * DSH's Host/Origin and browser-session fence, across the route API migration.
 * Legacy hosts perform the check here; new hosts authorize required routes
 * before dispatch and supply the admitted Peer. Never infer admission merely
 * from the existence of admit(), or repeat authentication in the handler.
 */
function trustRejection(connection, req, peer) {
  try {
    const host = req?.headers?.host
    if (typeof host !== 'string' || !host.trim()) return 403
    if (typeof connection?.requestRejection === 'function') {
      const rejection = connection.requestRejection(req)
      if (rejection === undefined || rejection === null) return undefined
      if (rejection === 401 || rejection === 403) return rejection
      // The legacy contract is synchronous. Refuse an unexpected promise,
      // including a rejected one, without leaking an unhandled rejection.
      if (typeof rejection?.then === 'function') Promise.resolve(rejection).catch(() => {})
      return 503
    }
    if (typeof connection?.admit === 'function') {
      if (peer?.signal?.aborted !== false) return 401
      if (peer.principal?.kind !== 'owner') return 403
      return undefined
    }
  } catch {
    return 503
  }
  return 503
}

function isJsonRequest(req) {
  return JSON_MEDIA_TYPE.test(String(req?.headers?.['content-type'] ?? ''))
}

export { readJsonBody, sendJson, sendError, trustRejection, isJsonRequest, REJECTION_MESSAGES }

export function guarded(connection, method, handler) {
  return (req, res, peer) => {
    const rejection = trustRejection(connection, req, peer)
    if (rejection !== undefined) {
      sendError(res, rejection, rejection === 401 ? 'unauthenticated' : rejection === 403 ? 'forbidden' : 'unavailable',
        REJECTION_MESSAGES[rejection] ?? 'request rejected')
      return
    }
    const incoming = String(req?.method || '').toUpperCase()
    if (incoming !== method) {
      if (typeof res.setHeader === 'function') res.setHeader('allow', method)
      sendError(res, 405, 'method-not-allowed', `${method} required`)
      return
    }
    return handler(req, res, peer)
  }
}
