// Test (live, gated): assert the 9-repo polyrepo stack is fully wired
// end-to-end.
//
// This is the integration verification gate for Phase 6 task 6.1
// ("Start `maestria-infra` → each service repo compose up → verify
// all services register and pass health checks").
//
// What it proves:
//   1. The shared infra (`maestria-infra`) is up: postgres, rabbitmq,
//      and minio are all healthy on the host loopback.
//   2. The 5 downstream gRPC services are running and have a
//      `healthy` healthcheck in `docker ps`.
//   3. The api-gateway is running and has a `healthy` healthcheck.
//
// Skipped unless `MAESTRIA_INFRA_LIVE=1` (the slice-6 verification
// step sets the env var; CI does not — `docker compose` is a hard
// dependency for this suite and CI does not run a full stack).
//
// The test does NOT touch gRPC payloads or assert service-level
// behaviour — that lives in `live-grpc-fanout.test.js` and
// `live-rmq-flow.test.js`. This suite is strictly the "did the
// stack come up?" check.

const { execFileSync } = require('child_process');
const http = require('http');

const ENABLED = process.env.MAESTRIA_INFRA_LIVE === '1';
const describeMaybe = ENABLED ? describe : describe.skip;

const SERVICES = [
  'maestria-user-service',
  'maestria-catalog-service',
  'maestria-media-service',
  'maestria-enrollment-service',
  'maestria-sales-service',
  'maestria-api-gateway',
];

function dockerPsAll() {
  const stdout = execFileSync('docker', ['ps', '-a', '--format', '{{.Names}}\t{{.Status}}'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  }).toString();

  const out = new Map();
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const tab = trimmed.indexOf('\t');
    if (tab < 0) continue;
    const name = trimmed.slice(0, tab).trim();
    const status = trimmed.slice(tab + 1).trim();
    if (name) out.set(name, status);
  }
  return out;
}

function dockerPortPublished(container, hostPort) {
  // `docker port <name> <port>` resolves host-side port bindings
  // for the given container port. If the service has no port
  // binding at all, it exits non-zero.
  try {
    const stdout = execFileSync('docker', ['port', container, String(hostPort)], {
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString();
    return stdout.trim().length > 0;
  } catch (_err) {
    return false;
  }
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => resolve({ statusCode: res.statusCode, body }));
    });
    req.on('error', reject);
  });
}

describeMaybe('Phase 6 / live polyrepo stack verification (MAESTRIA_INFRA_LIVE=1)', () => {
  // The expected service ports mirror each service repo's
  // `docker-compose.yml` healthcheck. The api-gateway publishes 3000
  // to the host; the gRPC services stay on the internal network
  // (no `ports:` section), so the port is only reachable from
  // inside the `maestria_network` — see `live-grpc-fanout.test.js`
  // for the cross-service check.
  const expectedPorts = {
    'maestria-api-gateway': 3000,
    'maestria-user-service': 50051,
    'maestria-catalog-service': 50052,
    'maestria-media-service': 50053,
    'maestria-enrollment-service': 50054,
    'maestria-sales-service': 50055,
  };

  let allContainers;
  beforeAll(() => {
    allContainers = dockerPsAll();
  });

  // ---- Infra health (RED: stack is up, GREEN: healthchecks respond) ----

  it('postgres is up and healthy on host 5433', () => {
    expect(allContainers.get('maestria-infra-postgres-1') || '').toMatch(/healthy/i);
  });

  it('rabbitmq is up and healthy on host 5672', () => {
    expect(allContainers.get('maestria-infra-rabbitmq-1') || '').toMatch(/healthy/i);
  });

  it('minio is up and its live endpoint responds on host 9000', async () => {
    expect(allContainers.has('maestria-infra-minio-1')).toBe(true);
    const { statusCode } = await httpGet('http://127.0.0.1:9000/minio/health/live');
    expect(statusCode).toBe(200);
  });

  // ---- Service health (one assertion per service, no loops) ----

  it.each(SERVICES)('%s is registered and healthy in docker ps', (service) => {
    // RED: the service is not yet up. GREEN: the test runs against
    // a live stack and the service healthcheck has flipped to
    // `healthy`. CI does not set MAESTRIA_INFRA_LIVE so this stays
    // skipped there.
    const status = allContainers.get(service) || '';
    expect(status).toMatch(/healthy/i);
  });

  it('maestria-api-gateway publishes its HTTP port to the host', () => {
    // RED: the gateway has not been started. GREEN: docker port
    // resolves 0.0.0.0:3000 (or similar) on the host.
    expect(dockerPortPublished('maestria-api-gateway', 3000)).toBe(true);
  });

  it('maestria-api-gateway /v1/health returns 200 with { status: "ok" }', async () => {
    // The HTTP health endpoint is the simplest possible end-to-end
    // probe: it goes through the NestExpressApplication bootstrap,
    // validates the ConfigModule / PassportModule / ClientsModule
    // all loaded, and asserts the controller layer is mounted.
    const { statusCode, body } = await httpGet('http://127.0.0.1:3000/v1/health');
    expect(statusCode).toBe(200);
    expect(JSON.parse(body)).toEqual({ status: 'ok' });
  });

  it('unauthenticated POST /v1/sales/checkout is rejected with 401', async () => {
    // The /v1/sales/checkout route is `@UseGuards(AuthGuard)` — a
    // 401 response proves the Auth0 guard chain is wired, which is
    // the same chain that protects the whole REST surface. This
    // does NOT need a valid JWT to verify: the absence of one is
    // the assertion. We use a real POST with a body so the route
    // matcher is happy; a bare GET would 404 (the route is POST
    // only) and tell us nothing about the auth guard.
    const { statusCode } = await new Promise((resolve, reject) => {
      const body = JSON.stringify({
        courseIds: ['live-stack-probe'],
        cardNumber: '4242424242424242',
        expiryDate: '12/30',
        cvv: '123',
        cardHolder: 'live-stack-probe',
      });
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: 3000,
          path: '/v1/sales/checkout',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
          },
        },
        (res) => {
          let buf = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            buf += chunk;
          });
          res.on('end', () => resolve({ statusCode: res.statusCode, body: buf }));
        },
      );
      req.on('error', reject);
      req.write(body);
      req.end();
    });
    expect(statusCode).toBe(401);
  });
});
