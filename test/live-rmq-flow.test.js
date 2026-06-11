// Test (live, gated): assert the sales → enrollment RabbitMQ
// event flow works end-to-end.
//
// This is the integration verification gate for Phase 6 task 6.2
// (the RMQ half: "enrollment ↔ sales via RabbitMQ").
//
// What it proves:
//   When sales-service's `ProcessPayment` RPC completes, it
//   `emit('course.purchased', data)` to RabbitMQ. The
//   enrollment-service's `@EventPattern('course.purchased')`
//   handler on the `sales_queue` queue should fire.
//
// We do NOT publish directly to RabbitMQ from the host, because
// NestJS routes the event pattern via the message headers — the
// external `rabbitmqadmin` CLI uses the routing key path, which
// does not match how the in-process NestJS producer publishes.
// Instead we drive the producer via the real gRPC entry point
// (sales.ProcessPayment), so the test exercises the full chain
//   gateway gRPC → sales-service → emit('course.purchased')
//                                 → RMQ sales_queue
//                                 → enrollment-service consumer
//
// Skipped unless `MAESTRIA_INFRA_LIVE=1`.

const { execFileSync } = require('child_process');

const ENABLED = process.env.MAESTRIA_INFRA_LIVE === '1';
const describeMaybe = ENABLED ? describe : describe.skip;

// One-off node script that runs inside the gateway container and
// calls sales.ProcessPayment. The exact RPC, payload, and return
// shape are identical to the api-gateway's `checkout` handler.
const SCRIPT = `
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const def = protoLoader.loadSync('/app/protos/sales.proto', { keepCase: false, longs: String, enums: String, defaults: true, oneofs: true });
const proto = grpc.loadPackageDefinition(def);
const client = new proto.sales.SalesService('sales-service:50055', grpc.credentials.createInsecure());
const txId = 'live-rmq-' + Date.now();
client.ProcessPayment({
  userId: 'live-rmq-user-' + Date.now(),
  courseIds: ['live-rmq-course-' + Date.now()],
  amount: 0,
  cardNumber: '4242424242424242',
  expiryDate: '12/30',
  cvv: '123',
  cardHolder: 'live-rmq-flow',
}, { deadline: Date.now() + 5000 }, (err, resp) => {
  const out = { txId };
  if (err) { out.status = 'error'; out.code = err.code; out.message = err.details || ''; }
  else { out.status = 'ok'; out.response = JSON.stringify(resp); }
  process.stdout.write(JSON.stringify(out) + '\\n');
});
`;

describeMaybe('Phase 6 / sales → enrollment RMQ flow verification (MAESTRIA_INFRA_LIVE=1)', () => {
  let result;
  let enrollmentLogTail;

  beforeAll(() => {
    // Drive the gRPC call from the gateway container (same as
    // the gRPC fanout test — the only host that can see the
    // internal network).
    const stdout = execFileSync(
      'docker',
      ['exec', '-i', 'maestria-api-gateway', 'node', '-e', SCRIPT],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000 },
    ).toString();
    const line = stdout
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.startsWith('{'));
    result = JSON.parse(line);

    // Give the broker a moment to route the event, then read
    // the last 200 lines of the enrollment container logs.
    // A real receipt shows up as "Event received: course.purchased"
    // in enrollment's stdout.
    const waitMs = 1500;
    const start = Date.now();
    while (Date.now() - start < waitMs) {
      // busy-wait, not ideal but the test is a smoke check
    }
    enrollmentLogTail = execFileSync(
      'docker',
      ['logs', '--tail', '200', 'maestria-enrollment-service'],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    ).toString();
  });

  it('sales.ProcessPayment responds OK over gRPC', () => {
    // RED: the gRPC call fails before the stack is up. GREEN:
    // sales-service answers with a real ProcessPaymentResponse
    // and the script returns status: 'ok'.
    expect(result.status).toBe('ok');
  });

  it('the sales response carries a transactionId', () => {
    // The handler in src/sales.service.ts always returns
    // { success: true, transactionId, message }. A missing
    // transactionId means the producer's happy path didn't
    // run, which means the downstream emit() never fired.
    const response = JSON.parse(result.response);
    expect(response).toBeDefined();
    expect(typeof response.transactionId).toBe('string');
    expect(response.transactionId.length).toBeGreaterThan(0);
  });

  it('enrollment-service logs receipt of the course.purchased event', () => {
    // RED: enrollment has not yet consumed the event (or the
    // stack is down). GREEN: the consumer's "Event received:
    // course.purchased" log line is present in the container's
    // tail. The exact payload line is intentionally matched
    // loosely — the consumer logs the full `data` object
    // pretty-printed, so any receipt that flowed through the
    // RMQ broker ends up with this line.
    expect(enrollmentLogTail).toMatch(/Event received: course\.purchased/);
  });
});
