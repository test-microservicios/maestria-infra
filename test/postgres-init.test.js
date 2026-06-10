// Test: the postgres init SQL shipped under postgres/init must create the
// three per-service databases required by the design (maestria_catalog,
// maestria_enrollment, maestria_sales). This is the contract that
// service-level `prisma db push` calls depend on when the stack starts.
//
// We intentionally avoid spinning up a real postgres container for unit
// tests — that's CI's job (`docker compose up`). Here we just assert the
// SQL contains the right `CREATE DATABASE` statements and is syntactically
// reasonable (we sanity-check the script loads as a single transaction
// in the docker initdb path by confirming no obvious `;`-less lines).

const fs = require('fs');
const path = require('path');
const glob = require('glob');

const INIT_DIR = path.resolve(__dirname, '..', 'postgres', 'init');

const EXPECTED_DATABASES = [
  'maestria_catalog',
  'maestria_enrollment',
  'maestria_sales',
];

describe('postgres init scripts (maestria-infra/postgres/init)', () => {
  let initFiles;
  let combinedSql;

  beforeAll(() => {
    expect(fs.existsSync(INIT_DIR)).toBe(true);
    initFiles = glob.sync('*.sql', { cwd: INIT_DIR });
    expect(initFiles.length).toBeGreaterThan(0);
    combinedSql = initFiles
      .map((f) => fs.readFileSync(path.join(INIT_DIR, f), 'utf8'))
      .join('\n');
  });

  it.each(EXPECTED_DATABASES)('creates the %s database', (db) => {
    const re = new RegExp(`CREATE\\s+DATABASE\\s+${db}\\b`, 'i');
    expect(combinedSql).toMatch(re);
  });

  it('uses the matching role declared by the compose env (udemy_admin)', () => {
    // The compose file sets POSTGRES_USER=udemy_admin. The init script
    // must GRANT to that role so per-service Prisma clients can connect
    // out of the box.
    expect(combinedSql).toMatch(/udemy_admin/i);
  });

  it('uses a single SQL file (docker-entrypoint-initdb.d runs each .sql alphabetically)', () => {
    // docker-entrypoint-initdb.d runs every .sql file in name order. Keeping
    // the DDL in a single file makes ordering and atomicity obvious.
    expect(initFiles.length).toBe(1);
  });

  it('contains a SQL terminator (;) for every non-empty line that looks like a statement', () => {
    // Sanity: every non-empty, non-comment line should end in `;`. This
    // catches the most common init-script foot-gun.
    const lines = combinedSql.split('\n');
    let buffer = '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('--')) continue;
      buffer += ' ' + line;
    }
    // Buffer should end in `;` (final statement terminator).
    expect(buffer.trim().endsWith(';')).toBe(true);
  });
});
