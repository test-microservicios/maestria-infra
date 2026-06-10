// Test (live, gated): prove RabbitMQ and MinIO are actually reachable in a
// running maestria-infra stack. Skipped unless `MAESTRIA_INFRA_LIVE=1`.

const http = require('http');
const path = require('path');
const { execFileSync } = require('child_process');

const ENABLED = process.env.MAESTRIA_INFRA_LIVE === '1';
const describeMaybe = ENABLED ? describe : describe.skip;
const ROOT = path.resolve(__dirname, '..');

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

describeMaybe('maestria-infra live RabbitMQ/MinIO verification (MAESTRIA_INFRA_LIVE=1)', () => {
  it('RabbitMQ responds to rabbitmq-diagnostics ping', () => {
    const stdout = execFileSync(
      'docker',
      ['compose', 'exec', '-T', 'rabbitmq', 'rabbitmq-diagnostics', 'ping'],
      {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    ).toString();

    expect(stdout).toMatch(/Ping succeeded/i);
  }, 30000);

  it('MinIO responds on the live health endpoint', async () => {
    const { statusCode, body } = await httpGet('http://127.0.0.1:9000/minio/health/live');

    expect(statusCode).toBe(200);
    expect(body.trim()).toBe('');
  }, 30000);
});
