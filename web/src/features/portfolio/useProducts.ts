import { useQueries, useQuery } from '@tanstack/react-query'
import { get } from '@/lib/api'
import { overviewQuery } from '@/features/flightpad/overview'
import { PRODUCTS, type Product } from './products'

interface ConnectIqStats { downloads: number | null; rating: number | null; reviews: number; asOf: string }

/** Live values for one product, by metric key, with when and where they were read. */
export interface Live { values: Record<string, number | null>; at: Date; source: string; nullable?: string[] }

const HOUR = 60 * 60 * 1000
const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** Replaces a product's typed-in metrics with live ones by key. A null live
 *  value keeps the typed-in one, unless the key is listed in `nullable`. */
export function withLive(p: Product, live: Live | null): Product {
  if (!live) return p
  const asOf = localDate(live.at)
  return {
    ...p,
    metrics: p.metrics.map(m => m.key in live.values && (live.values[m.key] != null || live.nullable?.includes(m.key))
      ? { ...m, value: live.values[m.key], asOf, source: live.source }
      : m),
  }
}

// PRODUCTS with live numbers merged in by metric key:
// - a Connect IQ app's downloads and rating, from the store (api/src/routes/portfolio.js);
// - Flightpad's accounts and flights, from the same query the Flightpad DB page
//   uses (features/flightpad/overview.ts), so both pages always show the same count.
// Until a source answers, or if it can't be reached, the typed-in values show.
export function useProducts(): Product[] {
  const stats = useQueries({
    queries: PRODUCTS.map(p => ({
      queryKey: ['portfolio', 'connect-iq', p.connectIq],
      queryFn: () => get<ConnectIqStats>(`/api/portfolio/connect-iq/${p.connectIq}`),
      enabled: !!p.connectIq,
      staleTime: HOUR,
      retry: 1,
    })),
  })
  const fpdb = useQuery({ ...overviewQuery, enabled: PRODUCTS.some(p => p.flightpadDb) })
  return PRODUCTS.map((p, i) => {
    const s = stats[i].data
    let out = withLive(p, s ? { values: { downloads: s.downloads, rating: s.rating }, at: new Date(s.asOf), source: 'Connect IQ Store', nullable: ['rating'] } : null)
    const c = p.flightpadDb ? fpdb.data?.counts : undefined
    out = withLive(out, c ? { values: { accounts: c.users, flights: c.flights }, at: new Date(fpdb.dataUpdatedAt), source: 'flightpad.io database' } : null)
    return out
  })
}
