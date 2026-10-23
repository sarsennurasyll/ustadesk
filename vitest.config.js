import { defineConfig } from 'vitest/config';
import { isolatedTestUrl } from './tests/integration/test-schema-url.js';
const isolatedUrl = process.env.TEST_DATABASE_URL ? isolatedTestUrl(process.env.TEST_DATABASE_URL) : undefined;
export default defineConfig({ test: {
  environment: 'node', include: ['tests/{unit,integration,tasks,acceptance}/**/*.test.{js,jsx}'], clearMocks: true,
  env: isolatedUrl ? { TEST_DATABASE_URL: isolatedUrl } : {},
  globalSetup: isolatedUrl ? ['./tests/integration/prepare-test-schema.js'] : [],
} });
