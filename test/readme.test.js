// Test: the maestria-infra README must document the contract service
// repos rely on:
//   - how to bring the shared infra up (`docker compose up`)
//   - the external `maestria_network` boundary (services join from outside)
//   - the three per-service databases (maestria_catalog, maestria_enrollment,
//     maestria_sales) — academic persistence boundary for user-service
//     preserved per the spec
//   - bootstrap of the MinIO media bucket
//   - the relationship to the auth0/media-ownership boundaries declared in
//     the architecture hub README

const fs = require('fs');
const path = require('path');

const README_PATH = path.resolve(__dirname, '..', 'README.md');

describe('maestria-infra README', () => {
  let readme;
  beforeAll(() => {
    expect(fs.existsSync(README_PATH)).toBe(true);
    readme = fs.readFileSync(README_PATH, 'utf8');
  });

  it('documents how to start the shared infra (docker compose up)', () => {
    expect(readme.toLowerCase()).toMatch(/docker\s+compose\s+up/);
  });

  it('explains the external maestria_network boundary', () => {
    expect(readme).toMatch(/maestria_network/);
    // External networks are created outside the compose file, so we want
    // the README to teach the bootstrap step (`docker network create`).
    expect(readme.toLowerCase()).toMatch(/docker\s+network\s+create/);
  });

  it.each([
    'maestria_catalog',
    'maestria_enrollment',
    'maestria_sales',
  ])('documents the %s per-service database', (db) => {
    expect(readme).toContain(db);
  });

  it('calls out the MinIO bucket bootstrap for media-service', () => {
    expect(readme.toLowerCase()).toMatch(/minio/);
    expect(readme.toLowerCase()).toMatch(/bucket/);
  });

  it('documents MinIO verification from the host instead of inside the minimal container', () => {
    expect(readme).toMatch(/127\.0\.0\.1:9000\/minio\/health\/live/);
    expect(readme).not.toMatch(/docker compose exec minio wget/);
  });

  it('preserves the user-service JSON-persistence academic divergence', () => {
    // The infra spec explicitly says user-service stays JSON-backed. The
    // README must acknowledge that this repo does NOT provision a slot
    // for user-service persistence today.
    expect(readme.toLowerCase()).toMatch(/user[- ]service/);
    expect(readme.toLowerCase()).toMatch(/json/);
  });

  it('points back to the architecture hub for the canonical repo map', () => {
    // Cross-repo discoverability: every repo README links to the hub.
    expect(readme).toMatch(/maestria-architecture/);
  });
});
