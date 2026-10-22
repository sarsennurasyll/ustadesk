import { defineConfig } from 'vitest/config';
export default defineConfig({ test: {
  environment: 'node', include: ['tests/{unit,integration,tasks,acceptance}/**/*.test.{js,jsx}'], clearMocks: true,
} });
