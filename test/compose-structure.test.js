// Test: maestria-infra/docker-compose.yml must:
//   1. Exist
//   2. Declare the external `maestria_network`
//   3. Provide only shared infrastructure services (postgres, rabbitmq,
//      minio, minio-create-bucket, optionally pgadmin under tooling profile)
//      — no application service blocks (user/catalog/media/enrollment/
//      sales/api-gateway) leak from the monorepo.
//   4. Use the same external `maestria_network` consistently.
//   5. Pass `docker compose config` syntactic validation.
//
// The polyrepo design states that service containers live in their own
// repos and join the external `maestria_network` from there. Any service
// block remaining in this compose is a regression.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const COMPOSE_PATH = path.join(ROOT, 'docker-compose.yml');

const EXPECTED_INFRA_SERVICES = ['postgres', 'rabbitmq', 'minio', 'minio-create-bucket'];
const FORBIDDEN_SERVICE_BLOCKS = [
  'user-service',
  'catalog-service',
  'media-service',
  'enrollment-service',
  'sales-service',
  'api-gateway',
  'db-init',
];

function loadCompose() {
  // Lazy require — yaml is a transitive dep of the jest install in slice 1,
  // but we want to keep the test resilient if the module disappears.
  let yaml;
  try {
    yaml = require(path.join(ROOT, 'node_modules', 'js-yaml'));
  } catch (_) {
    yaml = require('js-yaml');
  }
  const raw = fs.readFileSync(COMPOSE_PATH, 'utf8');
  return yaml.load(raw);
}

describe('maestria-infra docker-compose.yml', () => {
  it('exists at the repo root', () => {
    expect(fs.existsSync(COMPOSE_PATH)).toBe(true);
  });

  describe('after the compose file is written', () => {
    let compose;
    beforeAll(() => {
      compose = loadCompose();
    });

    it('declares a top-level `networks.maestria_network` with `external: true`', () => {
      expect(compose).toHaveProperty('networks.maestria_network');
      expect(compose.networks.maestria_network).toMatchObject({ external: true });
    });

    it.each(EXPECTED_INFRA_SERVICES)('declares the %s infrastructure service', (svc) => {
      expect(compose.services).toHaveProperty(svc);
    });

    it.each(FORBIDDEN_SERVICE_BLOCKS)('does NOT leak the %s service block from the monorepo', (svc) => {
      expect(compose.services).not.toHaveProperty(svc);
    });

    it('attaches every infra service to the external maestria_network', () => {
      Object.entries(compose.services).forEach(([name, def]) => {
        const nets = def.networks || [];
        const netList = Array.isArray(nets) ? nets : Object.keys(nets);
        expect(netList).toContain('maestria_network');
      });
    });

    it('uses postgres:15 (per design: PG-per-service on shared PG 15)', () => {
      expect(compose.services.postgres.image).toBe('postgres:15');
    });

    it('mounts the local postgres/init directory into docker-entrypoint-initdb.d', () => {
      const pg = compose.services.postgres;
      const volumes = pg.volumes || [];
      const initMount = volumes.find((v) => {
        const target = typeof v === 'string' ? v : `${v.target}`;
        return target && target.includes('docker-entrypoint-initdb.d');
      });
      expect(initMount).toBeDefined();
    });

    it('bootstraps MinIO without requiring a shell inside the MinIO container', () => {
      const minio = compose.services.minio;
      const bucketJob = compose.services['minio-create-bucket'];

      expect(minio.healthcheck).toBeUndefined();
      expect(bucketJob.depends_on.minio.condition).toBe('service_started');
      expect(bucketJob.entrypoint).toMatch(/http:\/\/minio:9000\/minio\/health\/live/);
    });
  });

  describe('docker compose config validation', () => {
    // `docker compose config` parses + normalises the compose file. A green
    // result here means the YAML is at minimum syntactically valid and the
    // schema is recognised. This is the gate CI runs.
    it('passes `docker compose config`', () => {
      let stdout;
      try {
        stdout = execFileSync('docker', ['compose', '-f', COMPOSE_PATH, 'config'], {
          cwd: ROOT,
          stdio: ['ignore', 'pipe', 'pipe'],
        }).toString();
      } catch (err) {
        // Surface stderr for debugging — jest hides it otherwise.
        const stderr = err.stderr ? err.stderr.toString() : '';
        throw new Error(`docker compose config failed:\n${stderr}`);
      }
      // Sanity: the rendered config names our network.
      expect(stdout).toMatch(/maestria_network/);
      expect(stdout).toMatch(/postgres:15/);
    }, 30000);
  });
});
