import { describe, expect, it } from 'vitest'
import { withLive } from './useProducts'
import type { Product } from './products'

const product = {
  id: 'flightpad',
  metrics: [
    { key: 'accounts', label: 'Accounts', value: 3, source: 'flightpad.io database', asOf: '2026-11-29' },
    { key: 'flights', label: 'Flights saved', value: 16 },
    { key: 'downloads', label: 'App Store downloads', value: null },
    { key: 'rating', label: 'Rating', value: 4.5 },
  ],
} as unknown as Product

const at = new Date(2026, 11, 10, 21, 30)

describe('withLive', () => {
  it('replaces typed-in metrics with live ones by key, with the read date and source', () => {
    const out = withLive(product, { values: { accounts: 7, flights: 42 }, at, source: 'flightpad.io database' })
    expect(out.metrics[0]).toMatchObject({ value: 7, asOf: '2026-12-10', source: 'flightpad.io database' })
    expect(out.metrics[1]).toMatchObject({ value: 42, asOf: '2026-12-10' })
    expect(out.metrics[2]).toBe(product.metrics[2])
  })

  it('keeps the typed-in value when a live value is null, unless the key may be null', () => {
    const out = withLive(product, { values: { flights: null, rating: null }, at, source: 'x', nullable: ['rating'] })
    expect(out.metrics[1].value).toBe(16)
    expect(out.metrics[3].value).toBeNull()
  })

  it('returns the product unchanged with no live data', () => {
    expect(withLive(product, null)).toBe(product)
  })
})
