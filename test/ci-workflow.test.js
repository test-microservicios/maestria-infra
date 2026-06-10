// Test: the maestria-infra CI workflow must:
//   1. Exist at .github/workflows/ci.yml
//   2. Trigger on push and pull_request
//   3. Validate the docker-compose file (the ci-pipeline spec demands
//      intentional validation gates; for a non-runtime infra repo this
//      means `docker compose config` + structural test runs).
//
// This is the equivalent of the maestria-architecture ci-workflow tests,
// adapted to the infra repo's runtime surface.

const fs = require('fs');
const path = require('path');

const WORKFLOW_PATH = path.resolve(__dirname, '..', '.github', 'workflows', 'ci.yml');

describe('maestria-infra CI workflow', () => {
  let workflow;
  beforeAll(() => {
    expect(fs.existsSync(WORKFLOW_PATH)).toBe(true);
    workflow = fs.readFileSync(WORKFLOW_PATH, 'utf8');
  });

  it('lives at .github/workflows/ci.yml', () => {
    expect(fs.existsSync(WORKFLOW_PATH)).toBe(true);
  });

  it('triggers on push and pull_request', () => {
    expect(workflow).toMatch(/on:\s*\n[\s\S]*push:/);
    expect(workflow).toMatch(/pull_request:/);
  });

  it('runs on ubuntu-latest (matches the rest of the polyrepo)', () => {
    expect(workflow).toMatch(/runs-on:\s*ubuntu-latest/);
  });

  it('installs docker compose-cli and validates the compose file', () => {
    // The infra repo's quality gate is `docker compose config` — that's the
    // structural assertion that the YAML parses, the network is declared,
    // and the service graph resolves.
    expect(workflow).toMatch(/docker\s+compose/);
    expect(workflow).toMatch(/config/);
  });

  it('runs the jest structural test suite', () => {
    // The structural tests under test/*.test.js ARE the lint + validate
    // gate for the compose file. They encode the spec invariants.
    expect(workflow).toMatch(/npm\s+(test|ci)/);
  });
});
