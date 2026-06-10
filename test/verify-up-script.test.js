const fs = require('fs');
const path = require('path');

const SCRIPT_PATH = path.resolve(__dirname, '..', 'scripts', 'verify-up.sh');

describe('maestria-infra verify-up.sh', () => {
  let script;

  beforeAll(() => {
    expect(fs.existsSync(SCRIPT_PATH)).toBe(true);
    script = fs.readFileSync(SCRIPT_PATH, 'utf8');
  });

  it('fails the gate when a service never becomes healthy', () => {
    expect(script).toMatch(/wait_for_healthy\(\)/);
    expect(script).toMatch(/did not become healthy in time/);
    expect(script).toMatch(/return 1/);
  });

  it('parses docker compose ps json without assuming a single top-level object shape', () => {
    expect(script).toMatch(/compose_health_state\(\)/);
    expect(script).toMatch(/isinstance\(parsed, list\)/);
    expect(script).toMatch(/isinstance\(parsed, dict\)/);
  });

  it('checks MinIO readiness from the host live endpoint', () => {
    expect(script).toMatch(/wait_for_minio\(\)/);
    expect(script).toMatch(/127\.0\.0\.1:9000\/minio\/health\/live/);
  });

  it('fails unless the MinIO bucket bootstrap one-shot exits successfully', () => {
    expect(script).toMatch(/wait_for_successful_exit\(\)/);
    expect(script).toMatch(/wait_for_successful_exit minio-create-bucket/);
    expect(script).toMatch(/compose_service_runtime_state\(\)/);
    expect(script).toMatch(/docker compose ps -a --format json/);
    expect(script).toMatch(/ExitCode/);
    expect(script).toMatch(/did not finish successfully in time/);
  });

  it('runs the live infra proof for both PG and non-PG dependencies', () => {
    expect(script).toMatch(/test\/live-\*\.test\.js/);
    expect(script).toMatch(/runInBand/);
  });
});
