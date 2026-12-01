// /api/flightpad-db/* — a read-only window on flightpad.io's database: the
// numbers that matter (users, flights, API requests, size), the users, every
// table's rows, the full schema, and a SQL editor.
//
// The connection is FLIGHTPAD_DB_URL: a role that can only read
// (pg_read_all_data, default_transaction_read_only), on a Docker network shared
// only by the dashboard and Flightpad's database (docs/flightpad-db.md). Every
// query here also runs in a READ ONLY transaction with a statement timeout, and
// columns that hold secrets (session and OAuth tokens, password hashes, keys)
// come back masked.
import pg from 'pg'

const URL_ = process.env.FLIGHTPAD_DB_URL
let pool = null
const db = () => {
  if (!URL_) return null
  pool ??= new pg.Pool({ connectionString: URL_, max: 3, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000, application_name: 'gacoka-dashboard' })
  return pool
}

const SECRET = /(^|_)(password|secret|token|accesstoken|refreshtoken|idtoken|token_hash|key_hash|private_?key)$/i
const MAX_ROWS = 1000

/** Runs SQL read-only with a time limit; returns the last statement's result. */
async function readOnly(sql, params = [], timeoutMs = 15_000) {
  const client = await db().connect()
  try {
    await client.query('BEGIN READ ONLY')
    await client.query(`SET LOCAL statement_timeout = ${Number(timeoutMs) | 0}`)
    const r = await client.query(sql, params)
    return Array.isArray(r) ? r.filter(x => x.command !== 'SET').at(-1) ?? r.at(-1) : r
  } finally {
    await client.query('ROLLBACK').catch(() => {})
    client.release()
  }
}

const mask = (fields, rows) => {
  const hidden = new Set(fields.filter(f => SECRET.test(f.name.replace(/([a-z])([A-Z])/g, '$1_$2'))).map(f => f.name))
  if (!hidden.size) return rows
  return rows.map(r => { const o = { ...r }; for (const k of hidden) if (o[k] != null) o[k] = '••••••'; return o })
}

// pg returns bigint and numeric as strings and dates as Date: JSON-friendly forms.
const plain = v => (v instanceof Date ? v.toISOString() : Buffer.isBuffer(v) ? `\\x${v.toString('hex').slice(0, 64)}${v.length > 32 ? '…' : ''}` : v)
const shape = (fields, rows) => mask(fields, rows).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)])))

const TYPE_NAMES = new Map()
async function typeNames(fields) {
  const missing = fields.map(f => f.dataTypeID).filter(id => !TYPE_NAMES.has(id))
  if (missing.length) {
    const r = await readOnly('SELECT oid, format_type(oid, NULL) AS name FROM pg_type WHERE oid = ANY($1)', [missing])
    for (const t of r.rows) TYPE_NAMES.set(Number(t.oid), t.name)
  }
  return fields.map(f => ({ name: f.name, type: TYPE_NAMES.get(f.dataTypeID) ?? String(f.dataTypeID) }))
}

const where = () => {
  const u = (() => { try { return new URL(URL_) } catch { return null } })()
  return u ? { host: u.hostname, port: Number(u.port || 5432), database: u.pathname.slice(1), user: decodeURIComponent(u.username) } : null
}

export default async function flightpadDbRoutes(fastify) {
  fastify.addHook('preHandler', async (req, reply) => {
    if (!db()) return reply.code(503).send({ error: 'Not connected', configured: false })
  })
  const fail = (reply, e) => reply.code(e.code === '57014' ? 408 : 400).send({ error: e.message, code: e.code ?? null, position: e.position ? Number(e.position) : null })

  // The headline numbers, the last 30 days by day, and the biggest tables.
  fastify.get('/api/flightpad-db/overview', async (req, reply) => {
    try {
      const [counts, signups, requests, tables, info, routes] = await Promise.all([
        readOnly(`SELECT
          (SELECT count(*) FROM "user")::int AS users,
          (SELECT count(*) FROM "user" WHERE "createdAt" > now() - interval '7 days')::int AS users7,
          (SELECT count(*) FROM "user" WHERE "createdAt" > now() - interval '30 days')::int AS users30,
          (SELECT count(*) FROM planner_plans)::int AS flights,
          (SELECT count(DISTINCT user_id) FROM api_requests WHERE at > now() - interval '7 days')::int AS active7,
          (SELECT count(*) FROM api_requests WHERE at > now() - interval '24 hours')::int AS requests24,
          (SELECT count(*) FROM api_requests WHERE at > now() - interval '7 days')::int AS requests7,
          (SELECT count(*) FROM api_requests WHERE at > now() - interval '7 days' AND status >= 500)::int AS errors7,
          (SELECT count(*) FROM api_requests WHERE at > now() - interval '7 days' AND via = 'token')::int AS token7`),
        readOnly(`SELECT d::date AS day, (SELECT count(*) FROM "user" WHERE "createdAt"::date = d::date)::int AS n
          FROM generate_series(current_date - 29, current_date, interval '1 day') d ORDER BY 1`),
        readOnly(`SELECT d::date AS day,
            count(r.*) FILTER (WHERE r.via = 'web')::int AS web, count(r.*) FILTER (WHERE r.via = 'app')::int AS app,
            count(r.*) FILTER (WHERE r.via = 'token')::int AS token, count(r.*) FILTER (WHERE r.status >= 500)::int AS errors
          FROM generate_series(current_date - 29, current_date, interval '1 day') d
          LEFT JOIN api_requests r ON r.at::date = d::date GROUP BY 1 ORDER BY 1`),
        readOnly(`SELECT relname AS name, n_live_tup::bigint AS rows, pg_total_relation_size(relid)::bigint AS bytes
          FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 12`),
        readOnly(`SELECT pg_database_size(current_database())::bigint AS bytes, current_setting('server_version') AS version,
          (now() - pg_postmaster_start_time())::text AS uptime,
          (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database())::int AS connections,
          current_setting('max_connections')::int AS max_connections`),
        readOnly(`SELECT method || ' ' || route AS route, count(*)::int AS n, round(avg(ms))::int AS ms,
            count(*) FILTER (WHERE status >= 400)::int AS errors
          FROM api_requests WHERE at > now() - interval '7 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 8`),
      ])
      return {
        configured: true, where: where(), counts: counts.rows[0], info: info.rows[0],
        signups: signups.rows.map(r => ({ day: plain(r.day).slice(0, 10), n: r.n })),
        requests: requests.rows.map(r => ({ ...r, day: plain(r.day).slice(0, 10) })),
        tables: tables.rows.map(t => ({ name: t.name, rows: Number(t.rows), bytes: Number(t.bytes) })),
        routes: routes.rows,
      }
    } catch (e) { return fail(reply, e) }
  })

  // Every account: how they sign in, their flights, last request, credits.
  fastify.get('/api/flightpad-db/users', async (req, reply) => {
    try {
      const r = await readOnly(`SELECT u.id, u.email, u.name, u."emailVerified" AS verified, u."createdAt" AS joined,
          coalesce(string_agg(DISTINCT a."providerId", ', '), '') AS sign_in,
          (SELECT count(*) FROM planner_plans p WHERE p.user_id = u.id)::int AS flights,
          (SELECT count(*) FROM planner_aircraft p WHERE p.user_id = u.id)::int AS aircraft,
          (SELECT max(at) FROM api_requests r WHERE r.user_id = u.id) AS last_request,
          (SELECT count(*) FROM api_requests r WHERE r.user_id = u.id AND r.at > now() - interval '30 days')::int AS requests30,
          coalesce(c.granted - c.used, 100)::int AS credits
        FROM "user" u LEFT JOIN account a ON a."userId" = u.id LEFT JOIN api_credits c ON c.user_id = u.id
        GROUP BY u.id, c.granted, c.used ORDER BY u."createdAt" DESC LIMIT 500`)
      return r.rows.map(u => Object.fromEntries(Object.entries(u).map(([k, v]) => [k, plain(v)])))
    } catch (e) { return fail(reply, e) }
  })

  // Tables, columns, keys and indexes in the public schema.
  fastify.get('/api/flightpad-db/schema', async (req, reply) => {
    try {
      const [cols, cons, idx, stats] = await Promise.all([
        readOnly(`SELECT c.table_name AS t, c.column_name AS name, format_type(a.atttypid, a.atttypmod) AS type,
            c.is_nullable = 'YES' AS nullable, c.column_default AS "default", c.ordinal_position AS pos
          FROM information_schema.columns c
          JOIN pg_attribute a ON a.attrelid = format('%I.%I', c.table_schema, c.table_name)::regclass AND a.attname = c.column_name
          WHERE c.table_schema = 'public' ORDER BY c.table_name, c.ordinal_position`),
        readOnly(`SELECT conrelid::regclass::text AS t, conname AS name, contype AS kind, pg_get_constraintdef(oid) AS def
          FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, contype, conname`),
        readOnly(`SELECT tablename AS t, indexname AS name, indexdef AS def FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2`),
        readOnly(`SELECT relname AS t, n_live_tup::bigint AS rows, pg_total_relation_size(relid)::bigint AS bytes FROM pg_stat_user_tables`),
      ])
      const tables = new Map()
      const table = t => {
        const name = t.replace(/^"|"$/g, '')
        if (!tables.has(name)) tables.set(name, { name, columns: [], constraints: [], indexes: [], rows: 0, bytes: 0 })
        return tables.get(name)
      }
      for (const c of cols.rows) table(c.t).columns.push({ name: c.name, type: c.type, nullable: c.nullable, default: c.default })
      for (const c of cons.rows) table(c.t).constraints.push({ name: c.name, kind: { p: 'primary key', f: 'foreign key', u: 'unique', c: 'check' }[c.kind] ?? c.kind, def: c.def })
      for (const i of idx.rows) table(i.t).indexes.push({ name: i.name, def: i.def })
      for (const s of stats.rows) if (tables.has(s.t)) Object.assign(tables.get(s.t), { rows: Number(s.rows), bytes: Number(s.bytes) })
      return [...tables.values()].sort((a, b) => a.name.localeCompare(b.name))
    } catch (e) { return fail(reply, e) }
  })

  // One table's rows, a page at a time, newest first when it has a time column.
  fastify.get('/api/flightpad-db/tables/:name', async (req, reply) => {
    try {
      const name = String(req.params.name)
      const known = await readOnly(`SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = $1`, [name])
      if (!known.rowCount) return reply.code(404).send({ error: 'No such table' })
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50))
      const offset = Math.max(0, Number(req.query.offset) || 0)
      const colsR = await readOnly(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, [name])
      const cols = colsR.rows.map(r => r.column_name)
      const asked = String(req.query.order || '')
      const order = cols.includes(asked) ? asked : ['createdAt', 'created_at', 'at', 'updated_at', 'updatedAt', 'id'].find(c => cols.includes(c))
      const dir = req.query.dir === 'asc' ? 'ASC' : 'DESC'
      const q = pg.escapeIdentifier(name)
      const [r, n] = await Promise.all([
        readOnly(`SELECT * FROM ${q}${order ? ` ORDER BY ${pg.escapeIdentifier(order)} ${dir} NULLS LAST` : ''} LIMIT ${limit} OFFSET ${offset}`),
        readOnly(`SELECT count(*)::int AS n FROM ${q}`),
      ])
      return { name, fields: await typeNames(r.fields), rows: shape(r.fields, r.rows), total: n.rows[0].n, limit, offset, order: order ?? null, dir: dir.toLowerCase() }
    } catch (e) { return fail(reply, e) }
  })

  // The SQL editor: read-only, 15 s, at most 1,000 rows back.
  fastify.post('/api/flightpad-db/sql', async (req, reply) => {
    const sql = String(req.body?.sql ?? '').trim()
    if (!sql) return reply.code(400).send({ error: 'Write a query first' })
    if (sql.length > 20_000) return reply.code(400).send({ error: 'That query is too long' })
    const t0 = performance.now()
    try {
      const r = await readOnly(sql)
      const ms = Math.round(performance.now() - t0)
      const rows = r.rows ?? []
      return { command: r.command, rowCount: r.rowCount ?? rows.length, ms, truncated: rows.length > MAX_ROWS, fields: r.fields?.length ? await typeNames(r.fields) : [], rows: shape(r.fields ?? [], rows.slice(0, MAX_ROWS)) }
    } catch (e) { return fail(reply, e) }
  })

  // Where the database is, for the Connect view (never the password).
  fastify.get('/api/flightpad-db/connection', async () => {
    const r = await readOnly(`SELECT current_setting('server_version') AS version, current_user AS role,
      pg_has_role(current_user, 'pg_read_all_data', 'member') AS read_all, current_setting('default_transaction_read_only') AS read_only`)
    return { where: where(), ...r.rows[0] }
  })
}
