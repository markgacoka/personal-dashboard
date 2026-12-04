import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import portfolioRoutes, { connectIqStats } from '../routes/portfolio.js'

const ID = 'a7caecac-a61d-4d86-92e1-f256d694beaa'
const json = body => ({ ok: true, status: 200, json: async () => body })

async function app(fetchImpl) {
  const a = Fastify()
  await a.register(portfolioRoutes, { fetchImpl })
  return a
}

test('reads downloads from the store; no reviews means no rating', () => {
  const s = connectIqStats({ downloadCount: 1, averageRating: 0, reviewCount: 0, latestExternalVersion: '1.0.0' }, new Date('2026-12-03T00:00:00Z'))
  assert.deepEqual(s, { downloads: 1, rating: null, reviews: 0, version: '1.0.0', asOf: '2026-12-03T00:00:00.000Z' })
  assert.equal(connectIqStats({ downloadCount: 40, averageRating: 4.5, reviewCount: 2 }).rating, 4.5)
})

test('serves the store count and caches it for an hour', async () => {
  let calls = 0
  const a = await app(async url => { calls++; assert.ok(url.endsWith(ID)); return json({ downloadCount: 7, reviewCount: 0 }) })
  const first = await a.inject({ url: `/api/portfolio/connect-iq/${ID}` })
  assert.equal(first.statusCode, 200)
  assert.equal(first.json().downloads, 7)
  await a.inject({ url: `/api/portfolio/connect-iq/${ID}` })
  assert.equal(calls, 1)
})

test('rejects ids that are not Connect IQ app ids, and reports a store outage', async () => {
  const a = await app(async () => { throw new Error('down') })
  assert.equal((await a.inject({ url: '/api/portfolio/connect-iq/..%2Fetc' })).statusCode, 400)
  assert.equal((await a.inject({ url: '/api/portfolio/connect-iq/00000000-0000-0000-0000-000000000000' })).statusCode, 502)
})
