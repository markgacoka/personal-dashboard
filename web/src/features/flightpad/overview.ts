import { queryOptions } from '@tanstack/react-query'
import { get } from '@/lib/api'

// One query for flightpad.io's headline numbers, shared by the Flightpad DB page
// and the Portfolio page: same cache entry, same refresh, so the two never differ.

export interface Where { host: string; port: number; database: string; user: string }
export interface Overview {
  where: Where
  counts: { users: number; users7: number; users30: number; flights: number; active7: number; requests24: number; requests7: number; errors7: number; token7: number }
  info: { bytes: number; version: string; uptime: string; connections: number; max_connections: number }
  signups: { day: string; n: number }[]
  requests: { day: string; web: number; app: number; token: number; errors: number }[]
  tables: { name: string; rows: number; bytes: number }[]
  routes: { route: string; n: number; ms: number; errors: number }[]
}

export const overviewQuery = queryOptions({
  queryKey: ['fpdb', 'overview'],
  queryFn: () => get<Overview>('/api/flightpad-db/overview'),
  refetchInterval: 60_000,
  retry: false,
})
