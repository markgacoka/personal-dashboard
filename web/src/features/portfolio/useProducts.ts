import { useQueries } from '@tanstack/react-query'
import { get } from '@/lib/api'
import { PRODUCTS, type Product } from './products'

interface ConnectIqStats { downloads: number | null; rating: number | null; reviews: number; asOf: string }

const HOUR = 60 * 60 * 1000

// PRODUCTS with live numbers merged in by metric key: a Connect IQ app's
// downloads and rating come from the store (api/src/routes/portfolio.js).
// Until the store answers, or if it can't be reached, the typed-in values show.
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
  return PRODUCTS.map((p, i) => {
    const s = stats[i].data
    if (!s) return p
    const d = new Date(s.asOf)
    const asOf = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const live: Record<string, number | null> = { downloads: s.downloads, rating: s.rating }
    return { ...p, metrics: p.metrics.map(m => m.key in live && (live[m.key] != null || m.key === 'rating') ? { ...m, value: live[m.key], asOf, source: 'Connect IQ Store' } : m) }
  })
}
