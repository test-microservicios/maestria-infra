// Test (live, gated): connect to the running PostgreSQL on 5433 and
// confirm the three per-service databases from postgres/init are
// actually present. Skipped unless the host PG is reachable AND the
// `MAESTRIA_INFRA_LIVE` env var is set. The slice-2 verification step
// runs the stack and sets the env var; CI does not.
//
// This is the "real" version of postgres-init.test.js: that suite
// only checks the SQL file's contents. This one proves the SQL was
// executed by docker-entrypoint-initdb.d on first boot.

const { Client } = require('pg');

const ENABLED = process.env.MAESTRIA_INFRA_LIVE === '1';
const describeMaybe = ENABLED ? describe : describe.skip;

describeMaybe('maestria-infra live PG verification (MAESTRIA_INFRA_LIVE=1)', () => {
  const client = new Client({
    host: '127.0.0.1',
    port: 5433,
    user: 'udemy_admin',
    password: 'udemy_password',
    database: 'udemy_db',
  });

  beforeAll(async () => {
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it.each(['maestria_catalog', 'maestria_enrollment', 'maestria_sales'])(
    'database %s exists on the live PG',
    async (db) => {
      const { rows } = await client.query(
        'SELECT 1 FROM pg_database WHERE datname = $1',
        [db],
      );
      expect(rows).toHaveLength(1);
    },
  );

  it('udemy_admin has DDL rights on the public schema of each service DB', async () => {
    for (const db of ['maestria_catalog', 'maestria_enrollment', 'maestria_sales']) {
      const c = new Client({
        host: '127.0.0.1',
        port: 5433,
        user: 'udemy_admin',
        password: 'udemy_password',
        database: db,
      });
      await c.connect();
      const { rows } = await c.query(
        "SELECT has_schema_privilege('udemy_admin', 'public', 'CREATE') AS can_create",
      );
      await c.end();
      expect(rows[0].can_create).toBe(true);
    }
  }, 30000);
});
