# Flightpad DB page

`/flightpad` is a read-only view of flightpad.io's production database. The route code is `api/src/routes/flightpadDb.js` and the page is `web/src/features/flightpad/FlightpadDbPage.tsx`.

| Tab | Shows |
|---|---|
| Overview | Users, active users, flights and requests; sign-ups and requests per day; the busiest routes; database size and the largest tables |
| Users | Every account, with sign-in method, flights, aircraft, requests, last request and API credits |
| Tables | Any table's rows, 50 at a time, sortable |
| Schema | Columns, types, defaults, primary and foreign keys, unique and check constraints, and indexes |
| SQL | A read-only editor: a 15 s limit, up to 1,000 rows, and copy as CSV |
| Connect | How to reach the database from a Mac (`deploy/db.sh`, a tunnel for GUI clients) |

## Connection

The API connects with `FLIGHTPAD_DB_URL` from `/var/www/app/.env`. Without it, the page says it isn't connected. The connection is:

- the role `dashboard_ro`, which can only read
- the host `flightpad-db`, on the Docker network `flightpad-admin`

Only this API and Flightpad's database are on that network. Flightpad's `deploy/dashboard-access.sh` sets all of this up.

## Safeguards

Every query runs inside `BEGIN READ ONLY`, with a statement timeout. The role is read-only too. Columns whose names end in password, secret, token or a key hash come back as `••••••`.
