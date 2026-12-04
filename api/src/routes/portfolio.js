// /api/portfolio/connect-iq/:appId — a Connect IQ Store app's public numbers
// (downloads, rating, reviews), read from the same API the store's own pages
// use, so the portfolio shows the store's count rather than a typed-in one.
// Cached for an hour per app; if the store is down, the last good read is
// served with its original time.

const STORE = 'https://apps.garmin.com/api/appsLibraryExternalServices/api/asw/apps'
const TTL = 60 * 60 * 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const cache = new Map() // appId → { at, body }

export function connectIqStats(app, at = new Date()) {
  const reviews = Number(app.reviewCount) || 0
  return {
    downloads: Number.isFinite(app.downloadCount) ? app.downloadCount : null,
    rating: reviews > 0 && Number.isFinite(app.averageRating) ? app.averageRating : null,
    reviews,
    version: app.latestExternalVersion ?? null,
    asOf: at.toISOString(),
  }
}

export default async function portfolioRoutes(fastify, { fetchImpl = fetch } = {}) {
  fastify.get('/api/portfolio/connect-iq/:appId', async (req, reply) => {
    const { appId } = req.params
    if (!UUID.test(appId)) return reply.code(400).send({ error: 'Not a Connect IQ app id' })
    const hit = cache.get(appId)
    if (hit && Date.now() - hit.at < TTL) return hit.body
    try {
      const res = await fetchImpl(`${STORE}/${appId}`, { headers: { Accept: 'application/json', 'User-Agent': 'gacoka-dashboard' }, signal: AbortSignal.timeout(8000) })
      if (res.status === 404) return reply.code(404).send({ error: 'App not found in the Connect IQ Store' })
      if (!res.ok) throw new Error(`Connect IQ Store answered ${res.status}`)
      const body = connectIqStats(await res.json())
      cache.set(appId, { at: Date.now(), body })
      return body
    } catch (err) {
      req.log.warn({ err: err.message, appId }, 'Connect IQ stats')
      if (hit) return hit.body
      return reply.code(502).send({ error: 'Couldn’t reach the Connect IQ Store' })
    }
  })
}
