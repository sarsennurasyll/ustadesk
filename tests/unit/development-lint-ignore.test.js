import { it, expect } from 'vitest';
import { ESLint } from 'eslint';

it('keeps private local evidence and archived generated code out of lint without excluding application sources', async () => {
 const eslint = new ESLint();
 expect(await eslint.isPathIgnored('.local/tmp/synthetic-export/index.js')).toBe(true);
 expect(await eslint.isPathIgnored('.local/archive/legacy-runner/synthetic.js')).toBe(true);
 expect(await eslint.isPathIgnored('apps/mobile/app/_layout.jsx')).toBe(false);
 expect(await eslint.isPathIgnored('scripts/operations/restore-drill.js')).toBe(false);
});
