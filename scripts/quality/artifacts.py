"""Preserved static baseline invariants; no legacy queue or task dispatch."""
import os
from pathlib import Path
import re
from common import inside, read_json, require

BASELINE_FILES = ['.env.example', '.github/workflows/ci.yml', 'apps/customer-web/index.html', 'apps/customer-web/package.json', 'apps/mobile/app/_layout.jsx', 'apps/mobile/package.json', 'docs/OPERATIONS.md', 'docs/PILOT_CHECKLIST.md', 'docs/SECURITY.md', 'docs/api-contract.md', 'docs/architecture.md', 'docs/auth.md', 'docs/documents.md', 'docs/erd.md', 'docs/invariants.md', 'docs/navigation.md', 'docs/notifications.md', 'docs/openapi.json', 'docs/stages/01.md', 'docs/stages/02.md', 'docs/stages/03.md', 'docs/stages/04.md', 'docs/stages/05.md', 'docs/stages/06.md', 'docs/stages/07.md', 'docs/stages/08.md', 'docs/stages/09.md', 'docs/synchronization.md', 'eslint.config.js', 'infrastructure/compose.yaml', 'package-lock.json', 'package.json', 'services/api/package.json', 'services/api/prisma/schema.prisma', 'services/api/src/server.js', 'tests/acceptance/stage-01.test.js', 'tests/acceptance/stage-02.test.js', 'tests/acceptance/stage-03.test.js', 'tests/acceptance/stage-04.test.js', 'tests/acceptance/stage-05.test.js', 'tests/acceptance/stage-06.test.js', 'tests/acceptance/stage-07.test.js', 'tests/acceptance/stage-08.test.js', 'tests/acceptance/stage-09.test.js', 'vitest.config.js']
BASELINE_MODULES = ['attachments', 'auth', 'customers', 'devices', 'diagnostics', 'documents', 'estimates', 'inventory', 'members', 'notifications', 'organizations', 'payments', 'public', 'repairs', 'reports', 'stock-movements']


def assert_project(root):
    for relative in BASELINE_FILES:
        path = root / relative
        require(inside(root, path) and path.is_file() and path.stat().st_size > 0, 'Missing/unsafe baseline artifact: ' + relative)
    for name in BASELINE_MODULES:
        directory = root / 'services/api/src/modules' / name
        require(directory.is_dir() and inside(root, directory) and any(directory.rglob('*.js')), 'Missing/empty JS module: ' + name)
    package = read_json(root / 'package.json')
    require(package.get('private') is True and bool(package.get('workspaces')), 'Private npm workspaces required')
    for script in ['lint', 'test', 'test:unit', 'test:integration', 'test:acceptance']:
        require(bool(package.get('scripts', {}).get(script)), 'Missing npm script: ' + script)
    lock = read_json(root / 'package-lock.json')
    require(lock.get('lockfileVersion', 0) >= 2 and bool(lock.get('packages')), 'Real dependency lockfile required')
    schema = (root / 'services/api/prisma/schema.prisma').read_text()
    require(re.search(r'provider\s*=\s*"postgresql"', schema), 'Prisma PostgreSQL required')
    for relative in ['apps', 'services/api/src', 'packages/shared']:
        for directory, subdirs, names in os.walk(root / relative, followlinks=False):
            subdirs[:] = [n for n in subdirs if n not in ('node_modules', 'dist', '.expo', 'coverage', 'build')]
            for name in subdirs + names:
                path = Path(directory) / name
                require(not path.is_symlink() or inside(root, path), 'Source symlink outside repository')
                require(path.suffix not in ('.ts', '.tsx'), 'Application sources must be JavaScript: ' + str(path))
    for relative in ['tests/unit', 'tests/integration']:
        require(any((root / relative).rglob('*.test.js')), 'Missing real tests: ' + relative)
    api = read_json(root / 'docs/openapi.json')
    require(str(api.get('openapi', '')).startswith('3.') and bool(api.get('paths')), 'OpenAPI contract missing')
