// Test (live, gated): assert the api-gateway can reach every
// downstream gRPC service over the `maestria_network`.
//
// This is the integration verification gate for Phase 6 task 6.2
// ("Run full-stack smoke: gateway ↔ all services via gRPC").
//
// What it proves:
//   The api-gateway's five `ClientsModule.register({ ... })`
//   entries (USER, CATALOG, MEDIA, ENROLLMENT, SALES) all resolve
//   to a real, listening downstream gRPC server inside
//   `maestria_network`. It does NOT assert the full REST→gRPC
//   happy path (that needs a valid Auth0 JWT and is out of scope
//   for the integration smoke); it asserts the network wiring
//   from the gateway's perspective.
//
// Why exec into the gateway:
//   The 5 gRPC services are NOT published to the host (their
//   docker-compose files have no `ports:` section). The only
//   way to reach them from a host-side script is via the
//   gateway container, which has all 5 protos under
//   `/app/protos/` AND the matching `@grpc/grpc-js` +
//   `@grpc/proto-loader` deps. We exec a one-off node script
//   there and stream the result back via stdout.
//
// Skipped unless `MAESTRIA_INFRA_LIVE=1`.

const { execFileSync } = require('child_process');

const ENABLED = process.env.MAESTRIA_INFRA_LIVE === '1';
const describeMaybe = ENABLED ? describe : describe.skip;

// One assertion per downstream service. The package name matches
// the `package` field in each `*.proto`. The method chosen is a
// no-arg or near-no-arg RPC that should always be reachable
// regardless of fixture data. The service names match the
// `container_name` in each service's docker-compose.yml.
const TARGETS = [
  {
    service: 'user-service',
    proto: 'user.proto',
    pkg: 'user',
    method: 'GetUsersByIds',
    req: { userIds: ['__live_grpc_fanout_probe__'] },
  },
  {
    service: 'catalog-service',
    proto: 'catalog.proto',
    pkg: 'catalog',
    method: 'ListCourses',
    req: {},
  },
  {
    service: 'media-service',
    proto: 'media.proto',
    pkg: 'media',
    method: 'GeneratePresignedUrl',
    req: { fileName: '__live_probe__.jpg', contentType: 'image/jpeg' },
  },
  {
    service: 'enrollment-service',
    proto: 'enrollment.proto',
    pkg: 'enrollment',
    method: 'GetMyCourses',
    req: { userId: '__live_grpc_fanout_probe__' },
  },
  {
    service: 'sales-service',
    proto: 'sales.proto',
    pkg: 'sales',
    method: 'ProcessPayment',
    req: {
      userId: '__live_grpc_fanout_probe__',
      courseIds: ['__live_grpc_fanout_probe__'],
      amount: 0,
      cardNumber: '4242424242424242',
      expiryDate: '12/30',
      cvv: '123',
      cardHolder: 'probe',
    },
  },
];

// The exact one-off node script that runs inside the gateway
// container. It calls each downstream service over the
// `maestria_network` and prints a JSON line per result.
const SCRIPT = `
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const port = { 'user-service': 50051, 'catalog-service': 50052, 'media-service': 50053, 'enrollment-service': 50054, 'sales-service': 50055 };
const targets = ${JSON.stringify(TARGETS)};

function callOne(t) {
  return new Promise((resolve) => {
    const packageDef = protoLoader.loadSync('/app/protos/' + t.proto, { keepCase: false, longs: String, enums: String, defaults: true, oneofs: true });
    const protoObj = grpc.loadPackageDefinition(packageDef);
    const svcName = t.pkg.charAt(0).toUpperCase() + t.pkg.slice(1) + 'Service';
    const client = new protoObj[t.pkg][svcName](t.service + ':' + port[t.service], grpc.credentials.createInsecure());
    client[t.method](t.req, { deadline: Date.now() + 5000 }, (err, resp) => {
      const out = { service: t.service, method: t.method };
      if (err) { out.status = 'error'; out.code = err.code; out.message = err.details || ''; }
      else { out.status = 'ok'; out.response = JSON.stringify(resp).substring(0, 200); }
      resolve(out);
    });
  });
}

(async () => {
  for (const t of targets) {
    const r = await callOne(t);
    process.stdout.write(JSON.stringify(r) + '\\n');
  }
})();
`;

describeMaybe('Phase 6 / gateway gRPC fanout verification (MAESTRIA_INFRA_LIVE=1)', () => {
  let results;

  beforeAll(() => {
    // `docker exec -i` so the script can be piped in on stdin.
    // The script is small enough that this is fast.
    const stdout = execFileSync(
      'docker',
      ['exec', '-i', 'maestria-api-gateway', 'node', '-e', SCRIPT],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    ).toString();
    results = stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line));
  });

  it.each(TARGETS.map((t) => [t.service, t.method]))(
    'gateway reaches %s via gRPC (%s responds within 5s)',
    (service, method) => {
      const r = results.find((row) => row.service === service);
      // RED: the test runs before the stack is reachable. GREEN:
      // the exec into the gateway completes with `status: 'ok'`
      // for every downstream service. We tolerate a NOT_FOUND /
      // INVALID_ARGUMENT error from the no-data probe payload —
      // the gRPC server is still reachable and answered. Any
      // UNAVAILABLE / DEADLINE_EXCEEDED would mean the wiring
      // is broken.
      expect(r).toBeDefined();
      expect(r.status).toBe('ok');
    },
  );
});
