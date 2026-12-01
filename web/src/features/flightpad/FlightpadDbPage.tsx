import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronLeft, ChevronRight, Copy, Database, Play, Search, Table2, TerminalSquare } from 'lucide-react'
import { Card, CardBody, CardHeader } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { EmptyState, Kbd, Segmented, Skeleton } from '@/components/ui/misc'
import { DL, PageHeader, Stat } from '@/components/data/stat'
import { ApiError, get, post } from '@/lib/api'
import { cn } from '@/lib/utils'

// flightpad.io's database, read-only: what Supabase's dashboard shows, cut to
// what matters for a small product: users, flights and API traffic, every
// table's rows, the schema, a SQL editor, and how to connect from a Mac.

type Tab = 'overview' | 'users' | 'tables' | 'schema' | 'sql' | 'connect'
const TABS: { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Overview' }, { value: 'users', label: 'Users' }, { value: 'tables', label: 'Tables' },
  { value: 'schema', label: 'Schema' }, { value: 'sql', label: 'SQL' }, { value: 'connect', label: 'Connect' },
]

interface Where { host: string; port: number; database: string; user: string }
interface Overview {
  where: Where
  counts: { users: number; users7: number; users30: number; flights: number; active7: number; requests24: number; requests7: number; errors7: number; token7: number }
  info: { bytes: number; version: string; uptime: string; connections: number; max_connections: number }
  signups: { day: string; n: number }[]
  requests: { day: string; web: number; app: number; token: number; errors: number }[]
  tables: { name: string; rows: number; bytes: number }[]
  routes: { route: string; n: number; ms: number; errors: number }[]
}
interface User { id: string; email: string; name: string | null; verified: boolean; joined: string; sign_in: string; flights: number; aircraft: number; last_request: string | null; requests30: number; credits: number }
interface Field { name: string; type: string }
interface Rows { name: string; fields: Field[]; rows: Record<string, unknown>[]; total: number; limit: number; offset: number; order: string | null; dir: 'asc' | 'desc' }
interface SchemaTable { name: string; rows: number; bytes: number; columns: { name: string; type: string; nullable: boolean; default: string | null }[]; constraints: { name: string; kind: string; def: string }[]; indexes: { name: string; def: string }[] }
interface SqlResult { command: string; rowCount: number; ms: number; truncated: boolean; fields: Field[]; rows: Record<string, unknown>[] }

const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} kB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`)
const int = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString())
const ago = (iso: string | null) => {
  if (!iso) return '—'
  const s = (Date.now() - Date.parse(iso)) / 1000
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`
}
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

export default function FlightpadDbPage() {
  const { tab: raw } = useParams()
  const navigate = useNavigate()
  const tab = (TABS.some(t => t.value === raw) ? raw : 'overview') as Tab
  const overview = useQuery({ queryKey: ['fpdb', 'overview'], queryFn: () => get<Overview>('/api/flightpad-db/overview'), refetchInterval: 60_000, retry: false })
  const off = overview.error instanceof ApiError && overview.error.status === 503

  return (
    <div className="@container">
      <PageHeader title="Flightpad database"
        description={overview.data ? <span className="num">{overview.data.where.database} on {overview.data.where.host} · Postgres {overview.data.info.version.split(' ')[0]} · read-only</span> : 'flightpad.io, read-only'}
        actions={<a href="https://flightpad.io" target="_blank" rel="noreferrer" className="text-sm text-fg-3 hover:text-fg">flightpad.io ↗</a>} />
      {off ? <NotConnected /> : (
        <>
          <Segmented className="mb-5" value={tab} onChange={t => navigate(t === 'overview' ? '/flightpad' : `/flightpad/${t}`)} options={TABS} />
          {tab === 'overview' && <OverviewTab q={overview} />}
          {tab === 'users' && <UsersTab />}
          {tab === 'tables' && <TablesTab />}
          {tab === 'schema' && <SchemaTab />}
          {tab === 'sql' && <SqlTab />}
          {tab === 'connect' && <ConnectTab />}
        </>
      )}
    </div>
  )
}

function NotConnected() {
  return (
    <Card><EmptyState icon={Database} title="Not connected to Flightpad's database">
      The dashboard needs FLIGHTPAD_DB_URL (a read-only role) and the shared flightpad-admin network. Steps are in docs/flightpad-db.md.
    </EmptyState></Card>
  )
}

// ── Overview ────────────────────────────────────────────────────────────────
function OverviewTab({ q }: { q: ReturnType<typeof useQuery<Overview>> }) {
  const d = q.data
  if (q.error) return <ErrorCard error={q.error} />
  return (
    <div className="space-y-5">
      <Card>
        <CardBody className="grid grid-cols-2 gap-5 pt-5 @2xl:grid-cols-3 @5xl:grid-cols-6">
          <Stat label="Users" value={d && int(d.counts.users)} sub={d ? `${d.counts.users30} new in 30 days` : undefined} />
          <Stat label="Active, 7 days" value={d && int(d.counts.active7)} sub="made a request" />
          <Stat label="Flights" value={d && int(d.counts.flights)} sub="saved, all users" />
          <Stat label="Requests, 24 h" value={d && int(d.counts.requests24)} sub={d ? `${int(d.counts.requests7)} in 7 days` : undefined} />
          <Stat label="API token requests" value={d && int(d.counts.token7)} sub="7 days, metered" />
          <Stat label="Server errors" value={d && int(d.counts.errors7)} tone={d && d.counts.errors7 > 0 ? 'warn' : undefined} sub="7 days, 5xx" />
        </CardBody>
      </Card>
      <div className="grid items-start gap-5 @4xl:grid-cols-2">
        <Card>
          <CardHeader title="Sign-ups" description="New accounts per day, last 30 days" />
          <CardBody>{d ? <Bars data={d.signups.map(s => ({ day: s.day, v: s.n }))} unit="sign-up" /> : <Skeleton className="h-32" />}</CardBody>
        </Card>
        <Card>
          <CardHeader title="Requests" description="Signed-in API requests per day (web, app and tokens), last 30 days" />
          <CardBody>{d ? <Bars data={d.requests.map(r => ({ day: r.day, v: r.web + r.app + r.token, sub: `web ${r.web} · app ${r.app} · token ${r.token}${r.errors ? ` · ${r.errors} errors` : ''}` }))} unit="request" /> : <Skeleton className="h-32" />}</CardBody>
        </Card>
      </div>
      <div className="grid items-start gap-5 @4xl:grid-cols-2">
        <Card>
          <CardHeader title="Busiest routes" description="Last 7 days" />
          <CardBody className="px-0 pb-2">
            {d ? <SimpleTable head={['Route', 'Requests', 'Avg ms', 'Errors']} rows={d.routes.map(r => [<span key="r" className="num truncate">{r.route}</span>, int(r.n), int(r.ms), r.errors ? <span key="e" className="text-warn">{r.errors}</span> : '0'])} empty="No requests in the last 7 days." /> : <Skeleton className="mx-5 h-40" />}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Database" description="Size, connections and the largest tables" />
          <CardBody>
            {d ? (
              <>
                <DL items={[['Size', bytes(d.info.bytes)], ['Connections', `${d.info.connections} of ${d.info.max_connections}`], ['Up for', d.info.uptime.replace(/\.\d+$/, '').replace(' days', ' d')], ['Version', d.info.version.split(' ')[0]]]} />
                <div className="mt-4 space-y-2">
                  {d.tables.slice(0, 8).map(t => (
                    <div key={t.name} className="text-sm">
                      <div className="flex justify-between gap-3"><span className="num truncate text-fg-2">{t.name}</span><span className="num shrink-0 text-fg-3">{int(t.rows)} rows · {bytes(t.bytes)}</span></div>
                      <div className="mt-1 h-1 rounded-full bg-sunken"><div className="h-full rounded-full bg-accent/70" style={{ width: `${Math.max(2, (t.bytes / d.tables[0].bytes) * 100)}%` }} /></div>
                    </div>
                  ))}
                </div>
              </>
            ) : <Skeleton className="h-40" />}
          </CardBody>
        </Card>
      </div>
    </div>
  )
}

// One series of daily counts as thin bars; hover a day for its numbers.
function Bars({ data, unit }: { data: { day: string; v: number; sub?: string }[]; unit: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...data.map(d => d.v))
  const total = data.reduce((n, d) => n + d.v, 0)
  const h = hover != null ? data[hover] : null
  return (
    <div>
      <div className="mb-2 flex h-5 items-baseline justify-between gap-3 text-sm">
        <span className="text-fg-3">{h ? new Date(h.day + 'T12:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : '30 days'}</span>
        <span className="num truncate text-fg">{h ? `${int(h.v)} ${unit}${h.v === 1 ? '' : 's'}${h.sub ? ` · ${h.sub}` : ''}` : `${int(total)} ${unit}${total === 1 ? '' : 's'}`}</span>
      </div>
      <div className="flex h-28 items-end gap-[2px] border-b border-border" onMouseLeave={() => setHover(null)}>
        {data.map((d, i) => (
          <div key={d.day} className="flex h-full flex-1 cursor-default items-end" onMouseEnter={() => setHover(i)} aria-label={`${d.day}: ${d.v}`}>
            <div className={cn('w-full rounded-t-[3px]', d.v ? (hover === i ? 'bg-accent' : 'bg-accent/60') : 'bg-transparent')} style={{ height: d.v ? `${Math.max(4, (d.v / max) * 100)}%` : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-xs text-fg-3"><span>{day(data[0].day + 'T12:00')}</span><span>Today</span></div>
    </div>
  )
}

// ── Users ───────────────────────────────────────────────────────────────────
function UsersTab() {
  const q = useQuery({ queryKey: ['fpdb', 'users'], queryFn: () => get<User[]>('/api/flightpad-db/users') })
  const [find, setFind] = useState('')
  const users = (q.data ?? []).filter(u => `${u.email} ${u.name ?? ''}`.toLowerCase().includes(find.toLowerCase()))
  if (q.error) return <ErrorCard error={q.error} />
  return (
    <Card>
      <CardHeader title={<>Users <span className="num font-normal text-fg-3">{q.data?.length ?? ''}</span></>} description="Every account, newest first"
        action={<SearchBox value={find} onChange={setFind} placeholder="Email or name" />} />
      <CardBody className="px-0 pb-2">
        {q.isLoading ? <Skeleton className="mx-5 h-40" /> : (
          <SimpleTable head={['User', 'Joined', 'Signs in with', 'Flights', 'Aircraft', 'Requests, 30 d', 'Last request', 'API credits']}
            rows={users.map(u => [
              <div key="u" className="min-w-0"><div className="truncate font-medium text-fg">{u.name || u.email}</div><div className="truncate text-xs text-fg-3">{u.email}{u.verified ? '' : ' · not verified'}</div></div>,
              day(u.joined), u.sign_in || 'email', int(u.flights), int(u.aircraft), int(u.requests30), ago(u.last_request), int(u.credits),
            ])} empty="No users match." />
        )}
      </CardBody>
    </Card>
  )
}

// ── Tables ──────────────────────────────────────────────────────────────────
function TablesTab() {
  const schema = useSchema()
  const [table, setTable] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const [order, setOrder] = useState<{ col: string; dir: 'asc' | 'desc' } | null>(null)
  const tables = schema.data ?? []
  const current = table ?? tables.find(t => t.name === 'user')?.name ?? tables[0]?.name ?? null
  const limit = 50
  const rows = useQuery({
    queryKey: ['fpdb', 'rows', current, page, order?.col, order?.dir], enabled: !!current, placeholderData: keepPreviousData,
    queryFn: () => get<Rows>(`/api/flightpad-db/tables/${encodeURIComponent(current!)}?limit=${limit}&offset=${page * limit}${order ? `&order=${encodeURIComponent(order.col)}&dir=${order.dir}` : ''}`),
  })
  const pick = (t: string) => { setTable(t); setPage(0); setOrder(null) }
  const r = rows.data
  return (
    <div className="grid items-start gap-5 @4xl:grid-cols-[15rem_minmax(0,1fr)]">
      <Card className="@4xl:sticky @4xl:top-4">
        <CardBody className="max-h-[70vh] overflow-y-auto px-2 py-2">
          {schema.isLoading ? <Skeleton className="h-60" /> : tables.map(t => (
            <button key={t.name} onClick={() => pick(t.name)} aria-current={t.name === current}
              className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm text-fg-2 hover:bg-hover hover:text-fg', t.name === current && 'bg-hover font-medium text-fg')}>
              <Table2 className="size-3.5 shrink-0 text-fg-3" /><span className="num min-w-0 flex-1 truncate">{t.name}</span><span className="num text-xs text-fg-3">{int(t.rows)}</span>
            </button>
          ))}
        </CardBody>
      </Card>
      <Card className="min-w-0">
        <CardHeader title={<span className="num">{current ?? 'Tables'}</span>}
          description={r ? `${int(r.total)} rows${r.order ? ` · sorted by ${r.order} ${r.dir === 'asc' ? 'ascending' : 'descending'}` : ''} · secrets hidden` : undefined}
          action={r && r.total > limit && (
            <div className="flex items-center gap-1.5">
              <span className="num mr-1 text-sm text-fg-3">{r.offset + 1}–{Math.min(r.total, r.offset + limit)} of {int(r.total)}</span>
              <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage(p => p - 1)} aria-label="Previous page"><ChevronLeft /></Button>
              <Button size="sm" variant="ghost" disabled={r.offset + limit >= r.total} onClick={() => setPage(p => p + 1)} aria-label="Next page"><ChevronRight /></Button>
            </div>
          )} />
        <CardBody className="px-0 pb-0">
          {rows.error ? <p className="px-5 pb-5 text-sm text-bad">{(rows.error as Error).message}</p>
            : !r ? <Skeleton className="mx-5 mb-5 h-60" />
            : <Grid fields={r.fields} rows={r.rows} sort={order ?? (r.order ? { col: r.order, dir: r.dir } : null)}
                onSort={col => { setPage(0); setOrder(o => ({ col, dir: o?.col === col && o.dir === 'desc' ? 'asc' : 'desc' })) }} />}
        </CardBody>
      </Card>
    </div>
  )
}

// ── Schema ──────────────────────────────────────────────────────────────────
const useSchema = () => useQuery({ queryKey: ['fpdb', 'schema'], queryFn: () => get<SchemaTable[]>('/api/flightpad-db/schema'), staleTime: 5 * 60_000 })

function SchemaTab() {
  const q = useSchema()
  const [find, setFind] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set(['user']))
  const f = find.toLowerCase()
  const tables = (q.data ?? []).filter(t => !f || t.name.includes(f) || t.columns.some(c => c.name.toLowerCase().includes(f)))
  if (q.error) return <ErrorCard error={q.error} />
  const toggle = (n: string) => setOpen(s => { const x = new Set(s); if (x.has(n)) x.delete(n); else x.add(n); return x })
  return (
    <Card>
      <CardHeader title={<>Schema <span className="num font-normal text-fg-3">{q.data?.length ?? ''} tables</span></>} description="public schema: columns, keys and indexes"
        action={<div className="flex items-center gap-2">
          <SearchBox value={find} onChange={setFind} placeholder="Table or column" />
          <Button size="sm" variant="ghost" onClick={() => setOpen(s => (s.size ? new Set() : new Set(tables.map(t => t.name))))}>{open.size ? 'Collapse all' : 'Expand all'}</Button>
        </div>} />
      <CardBody className="px-0 pb-1">
        {q.isLoading ? <Skeleton className="mx-5 mb-4 h-60" /> : tables.map(t => {
          const isOpen = open.has(t.name) || (!!f && t.columns.some(c => c.name.toLowerCase().includes(f)))
          const pk = new Set(t.constraints.filter(c => c.kind === 'primary key').flatMap(c => c.def.match(/\(([^)]+)\)/)?.[1].split(',').map(s => s.trim().replace(/"/g, '')) ?? []))
          const fk = new Map(t.constraints.filter(c => c.kind === 'foreign key').map(c => [c.def.match(/\(([^)]+)\)/)?.[1].replace(/"/g, '') ?? '', c.def.replace(/^FOREIGN KEY \([^)]+\) /, '').replace(/"/g, '')]))
          return (
            <section key={t.name} className="border-t border-border first:border-0">
              <button onClick={() => toggle(t.name)} aria-expanded={isOpen} className="flex h-11 w-full items-center gap-2.5 px-5 text-left hover:bg-hover">
                <ChevronDown className={cn('size-4 shrink-0 text-fg-3 transition-transform', !isOpen && '-rotate-90')} />
                <span className="num font-medium text-fg">{t.name}</span>
                <span className="num ml-auto text-xs text-fg-3">{t.columns.length} columns · {int(t.rows)} rows · {bytes(t.bytes)}</span>
              </button>
              {isOpen && (
                <div className="px-5 pb-4">
                  <div className="overflow-x-auto rounded-md ring-1 ring-border">
                    <table className="w-full border-collapse text-sm">
                      <thead className="bg-sunken/60 text-left text-xs text-fg-3"><tr><th className="px-3 py-1.5 font-medium">Column</th><th className="px-3 py-1.5 font-medium">Type</th><th className="px-3 py-1.5 font-medium">Null</th><th className="px-3 py-1.5 font-medium">Default</th><th className="px-3 py-1.5 font-medium">Key</th></tr></thead>
                      <tbody>
                        {t.columns.map(c => (
                          <tr key={c.name} className={cn('border-t border-border', f && c.name.toLowerCase().includes(f) && 'bg-accent/10')}>
                            <td className="num px-3 py-1.5 text-fg">{c.name}</td>
                            <td className="num px-3 py-1.5 text-fg-2">{c.type}</td>
                            <td className="px-3 py-1.5 text-fg-3">{c.nullable ? 'yes' : 'no'}</td>
                            <td className="num max-w-[16rem] truncate px-3 py-1.5 text-fg-3" title={c.default ?? ''}>{c.default ?? ''}</td>
                            <td className="px-3 py-1.5">{pk.has(c.name) && <Badge tone="accent">primary</Badge>}{fk.has(c.name) && <span className="num text-xs text-fg-3">→ {fk.get(c.name)}</span>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {(t.indexes.length > 0 || t.constraints.some(c => c.kind !== 'primary key' && c.kind !== 'foreign key')) && (
                    <ul className="mt-2.5 space-y-1 text-xs">
                      {t.constraints.filter(c => c.kind === 'unique' || c.kind === 'check').map(c => <li key={c.name} className="num text-fg-3"><span className="text-fg-2">{c.kind}</span> {c.def}</li>)}
                      {t.indexes.map(i => <li key={i.name} className="num truncate text-fg-3" title={i.def}><span className="text-fg-2">index</span> {i.def.replace(/^CREATE (UNIQUE )?INDEX \S+ ON public\.\S+ USING /, (_m, u) => `${u ? 'unique ' : ''}`)}</li>)}
                    </ul>
                  )}
                </div>
              )}
            </section>
          )
        })}
      </CardBody>
    </Card>
  )
}

// ── SQL editor ──────────────────────────────────────────────────────────────
const SNIPPETS: [string, string][] = [
  ['Users', 'SELECT email, name, "createdAt" FROM "user" ORDER BY "createdAt" DESC;'],
  ['Requests by user, 7 days', `SELECT u.email, r.via, count(*) AS requests, sum(r.credits) AS credits, round(avg(r.ms)) AS avg_ms
FROM api_requests r JOIN "user" u ON u.id = r.user_id
WHERE r.at > now() - interval '7 days'
GROUP BY 1, 2 ORDER BY 3 DESC;`],
  ['Flights per user', `SELECT u.email, count(p.*) AS flights, max(p.updated_at) AS last_saved
FROM "user" u LEFT JOIN planner_plans p ON p.user_id = u.id
GROUP BY 1 ORDER BY 2 DESC;`],
  ['Slowest routes, 7 days', `SELECT method || ' ' || route AS route, count(*), round(avg(ms)) AS avg_ms, max(ms) AS max_ms
FROM api_requests WHERE at > now() - interval '7 days'
GROUP BY 1 ORDER BY 3 DESC LIMIT 20;`],
  ['Open filed flight plans', `SELECT * FROM flight_plan_reminders ORDER BY eta DESC LIMIT 50;`],
  ['Table sizes', `SELECT relname AS table, n_live_tup AS rows, pg_size_pretty(pg_total_relation_size(relid)) AS size
FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC;`],
]
const KEY = 'fpdb-sql'

function SqlTab() {
  const [sql, setSql] = useState(() => { try { return localStorage.getItem(KEY) || SNIPPETS[0][1] } catch { return SNIPPETS[0][1] } })
  const ref = useRef<HTMLTextAreaElement>(null)
  const run = useMutation({ mutationFn: (q: string) => post<SqlResult>('/api/flightpad-db/sql', { sql: q }) })
  useEffect(() => { try { localStorage.setItem(KEY, sql) } catch { /* private mode */ } }, [sql])
  const go = () => {
    const el = ref.current
    const sel = el && el.selectionEnd > el.selectionStart ? sql.slice(el.selectionStart, el.selectionEnd) : sql
    if (sel.trim()) run.mutate(sel)
  }
  const err = run.error as (ApiError & { body?: { position?: number } }) | null
  const r = run.data
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader icon={<TerminalSquare />} title="SQL editor" description="Read-only: queries run in a read-only transaction, stop after 15 seconds and return up to 1,000 rows. Secret columns are hidden."
          action={<Button variant="primary" size="sm" loading={run.isPending} onClick={go}><Play />Run <Kbd className="ml-1 bg-white/15 text-current">⌘↵</Kbd></Button>} />
        <CardBody>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {SNIPPETS.map(([label, q]) => <button key={label} onClick={() => { setSql(q); run.reset() }} className="h-7 rounded-full bg-pill px-3 text-xs font-medium text-fg-2 hover:text-fg">{label}</button>)}
          </div>
          <Textarea ref={ref} value={sql} onChange={e => setSql(e.target.value)} spellCheck={false} rows={8} aria-label="SQL"
            onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); go() } }}
            className="num min-h-40 resize-y font-mono text-[13px] leading-relaxed" />
          <p className="mt-2 text-xs text-fg-3">Select part of the text to run only that. Table names like "user" need double quotes.</p>
        </CardBody>
      </Card>
      {(r || err) && (
        <Card>
          <CardHeader title="Result" description={r ? <span className="num">{r.command} · {int(r.rowCount)} row{r.rowCount === 1 ? '' : 's'}{r.truncated ? ' (first 1,000 shown)' : ''} · {r.ms} ms</span> : undefined}
            action={r && r.rows.length > 0 && <Button size="sm" variant="ghost" onClick={() => navigator.clipboard.writeText(toCsv(r))}><Copy />Copy as CSV</Button>} />
          <CardBody className="px-0 pb-0">
            {err ? <pre className="mx-5 mb-5 whitespace-pre-wrap rounded-md bg-bad/10 p-3 font-mono text-[13px] text-bad">{err.message}</pre>
              : r && r.fields.length ? <Grid fields={r.fields} rows={r.rows} /> : <p className="px-5 pb-5 text-sm text-fg-3">No rows returned.</p>}
          </CardBody>
        </Card>
      )}
    </div>
  )
}

const cell = (v: unknown) => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const toCsv = (r: SqlResult) => [r.fields.map(f => f.name), ...r.rows.map(row => r.fields.map(f => cell(row[f.name])))]
  .map(line => line.map(v => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\n')

// ── Connect ─────────────────────────────────────────────────────────────────
function ConnectTab() {
  const q = useQuery({ queryKey: ['fpdb', 'connection'], queryFn: () => get<{ where: Where; version: string; role: string; read_all: boolean; read_only: string }>('/api/flightpad-db/connection') })
  const c = q.data
  return (
    <div className="grid items-start gap-5 @4xl:grid-cols-2">
      <Card>
        <CardHeader title="From your Mac" description="The flightpad repo's deploy/db.sh goes over SSH to the server (host gacoka-vps); nothing is exposed to the internet." />
        <CardBody className="space-y-4">
          <Cmd label="Number of users, sign-in method, flights, last request, credits" cmd="deploy/db.sh users" />
          <Cmd label="Requests per user and the busiest routes (default 7 days)" cmd="deploy/db.sh usage 30" />
          <Cmd label="One account in detail" cmd="deploy/db.sh user someone@example.com" />
          <Cmd label="psql, read-only (\dt lists tables, \d planner_plans describes one)" cmd="deploy/db.sh" />
          <Cmd label="Every table with its row count and size" cmd="deploy/db.sh tables" />
          <Cmd label="Give an account more API credits (the only write)" cmd="deploy/db.sh credits someone@example.com 100" />
        </CardBody>
      </Card>
      <div className="space-y-5">
        <Card>
          <CardHeader title="With a GUI client" description="TablePlus, Postico, DBeaver or psql on your Mac" />
          <CardBody className="space-y-4">
            <Cmd label="1. Open a tunnel (leave it running)" cmd="deploy/db.sh tunnel" />
            <Cmd label="2. Connect to" cmd="postgres://flightpad@localhost:15432/flightpad" />
            <Cmd label="3. The password is on the server" cmd={"ssh gacoka-vps \"grep ^POSTGRES_PASSWORD= /var/www/flightpad/.env\""} />
            <p className="text-sm text-fg-3">That account can write. Change data through the app or a migration when you can.</p>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="This page's connection" />
          <CardBody>
            {c ? <DL items={[['Host', <span key="h" className="num">{c.where.host}:{c.where.port}</span>], ['Database', <span key="d" className="num">{c.where.database}</span>], ['Role', <span key="r" className="num">{c.role}</span>],
              ['Reads all tables', c.read_all ? 'yes' : 'no'], ['Read-only by default', c.read_only === 'on' ? 'yes' : 'no'], ['Postgres', c.version]]} /> : <Skeleton className="h-32" />}
          </CardBody>
        </Card>
      </div>
    </div>
  )
}

function Cmd({ label, cmd }: { label: string; cmd: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div>
      <div className="mb-1 text-sm text-fg-3">{label}</div>
      <div className="flex items-center gap-2 rounded-md bg-sunken py-1.5 pl-3 pr-1.5 ring-1 ring-border">
        <code className="num min-w-0 flex-1 truncate font-mono text-[13px] text-fg">{cmd}</code>
        <Button size="sm" variant="ghost" aria-label="Copy" onClick={() => { navigator.clipboard.writeText(cmd); setCopied(true); setTimeout(() => setCopied(false), 1200) }}>{copied ? 'Copied' : <Copy />}</Button>
      </div>
    </div>
  )
}

// ── Shared pieces ───────────────────────────────────────────────────────────
function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative w-56 max-w-full">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-3" />
      <Input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="h-8 pl-8 text-sm" />
    </div>
  )
}

function SimpleTable({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (!rows.length) return <p className="px-5 pb-4 text-sm text-fg-3">{empty}</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead className="text-left text-xs text-fg-3"><tr>{head.map((h, i) => <th key={h} className={cn('whitespace-nowrap px-3 py-2 font-medium first:pl-5 last:pr-5', i > 0 && 'text-right')}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-border">{r.map((c, j) => <td key={j} className={cn('max-w-[22rem] px-3 py-2 first:pl-5 last:pr-5', j > 0 && 'num whitespace-nowrap text-right text-fg-2')}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

// Rows as a spreadsheet: sticky header, monospace cells, NULL shown faintly, click a header to sort.
function Grid({ fields, rows, sort, onSort }: { fields: Field[]; rows: Record<string, unknown>[]; sort?: { col: string; dir: 'asc' | 'desc' } | null; onSort?: (col: string) => void }) {
  const widths = useMemo(() => fields.map(f => Math.min(320, Math.max(90, f.name.length * 8 + 30, ...rows.slice(0, 30).map(r => cell(r[f.name]).length * 7.2 + 24)))), [fields, rows])
  if (!rows.length) return <p className="px-5 pb-5 text-sm text-fg-3">No rows.</p>
  return (
    <div className="max-h-[70vh] overflow-auto border-t border-border">
      <table className="border-collapse text-[13px]" style={{ width: widths.reduce((a, b) => a + b, 0) }}>
        <thead className="sticky top-0 z-10 bg-raised text-left">
          <tr>{fields.map((f, i) => (
            <th key={f.name} style={{ width: widths[i] }} className="border-b border-r border-border px-2.5 py-1.5 font-medium last:border-r-0">
              <button disabled={!onSort} onClick={() => onSort?.(f.name)} className="flex w-full items-baseline gap-1.5 text-left disabled:cursor-default">
                <span className="num truncate text-fg">{f.name}</span><span className="num truncate text-[11px] font-normal text-fg-3">{f.type}</span>
                {sort?.col === f.name && <span className="ml-auto text-fg-3">{sort.dir === 'asc' ? '↑' : '↓'}</span>}
              </button>
            </th>
          ))}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-hover">
              {fields.map(f => {
                const v = r[f.name]
                const s = cell(v)
                return <td key={f.name} title={s.length > 40 ? s.slice(0, 2000) : undefined} className={cn('num max-w-0 truncate border-b border-r border-border px-2.5 py-1.5 font-mono last:border-r-0', v == null ? 'text-fg-3/60' : typeof v === 'number' || typeof v === 'boolean' ? 'text-fg' : 'text-fg-2')}>{v == null ? 'NULL' : s}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ErrorCard({ error }: { error: unknown }) {
  return <Card><EmptyState icon={Database} title="Couldn't read the database">{(error as Error).message}</EmptyState></Card>
}
