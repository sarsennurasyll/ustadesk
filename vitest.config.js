import { defineConfig } from 'vitest/config';
import { isolatedTestUrl } from './tests/integration/test-schema-url.js';
const isolatedUrl = process.env.TEST_DATABASE_URL ? isolatedTestUrl(process.env.TEST_DATABASE_URL) : undefined;
export default defineConfig({ test: {
  // Argon2 and real isolated-schema migrations share local CPU/memory/DB resources.
  // Explicit Promise.all concurrency scenarios still run on independent clients.
  maxWorkers: 2,
  environment: 'node', include: ['tests/{unit,integration,tasks,acceptance}/**/*.test.{js,jsx}'], clearMocks: true,
  env: isolatedUrl ? { TEST_DATABASE_URL: isolatedUrl } : {},
  globalSetup: isolatedUrl ? ['./tests/integration/prepare-test-schema.js'] : [],
} });
