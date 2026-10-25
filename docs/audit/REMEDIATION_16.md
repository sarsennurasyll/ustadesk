# UstaDesk — проверка совместимости Zod в Expo CLI

25.10.2026, baseline4513258. Продолжение AUD-011: исследован безопасный upgrade,
добавлены regression gates. Уязвимость CLI Zod3 этим блоком **не закрыта**.

## Воспроизведение и решение

CLI58.1.15 требует Zod^3.25.76. Его два прямых consumer modules —
DevToolsPlugin.schema и createMCPDevToolsExtensionSchema. В отдельном npm fixture
scoped override CLI→Zod4.6.7 проходит реальный descriptor/input/output parsing,
Node plugin execution и регистрацию обработчика с изолированным transport.
App/API уже используют4.6.7; глобальный major override не рассматривался.

На ограниченном массиве из10000 чисел Zod3 вызывает element refinement10000 раз
перед отказом по max(2), Zod4.6.7 —0 раз. Это воспроизведение поздней проверки
границы, не измерение OOM. [Upstream patch](https://github.com/colinhacks/zod/commit/a0ebf970f2d752e5f58527cd2942ff48be4f46bd)
меняет v4 size gates, а не все неограниченные схемы. Реальный zod/v3 из пакета
4.6.7 также посещает10000 элементов; номер внешнего package не исправляет legacy API.

Дополнительная проверка **настоящего** @expo/mcp-tunnel0.2.3, затем latest0.2.4
выявила несовместимость: TunnelMcpServerProxy.registerTool оборачивает inputSchema
в Zod3 object и вызывает zod-to-json-schema. При вложенной схеме CLI из Zod4 весь
parameters исчезает; получается object с пустым properties и additionalProperties=false.
Команда теряет enum/типы и больше не представлена в протоколе корректно. Для CLI
Zod3 тот же реальный converter сохраняет параметры, required и strictness.
Constructor/registerTool проверены offline; start/connect не вызывались.

**Candidate отвергнут до commit/push.** Manifest и lockfile восстановлены побайтно
к baseline; зависимости, API и исходники приложения в итоговом diff не изменены.
Нет vendor patch, fake version, scanner exception или добавления MCP в app.
Это ADR-051. Исходный advisory остаётся открытым:
[GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).

## Добавленные проверки

tests/unit/expo-cli-validation.test.js — пять реальных CLI cases:

1. Plugin descriptor, readonly arrays, unknown fields и отклонение неверной конфигурации.
2. Strict command schema, enum, primitive types и descriptions.
3. JSON/media/plain output, invalid output и ненулевой child exit.
4. Настоящий Node child plugin и запрет неверных аргументов/path escape.
5. MCP-scoped command registration/handler через настоящий executor. Только transport
   здесь изолирован; этот case сам по себе не доказывает serialization compatibility.

tests/compat/expo-mcp-schema.mjs — отдельный offline gate для **реального** converter.
Проверяет сохранение command enum, primitive types, required и additionalProperties.
Отсутствие установленного fixture — ошибка, не skip. Пример запуска из корня:

```bash
FIXTURE="$(mktemp -d "$PWD/.codex-progress/tmp/expo-mcp.XXXXXX")"
PATH="/opt/homebrew/opt/node@24/bin:$PATH" \
npm_config_cache="$PWD/.codex-progress/cache/npm" TMPDIR="$PWD/.codex-progress/tmp" \
npm install --prefix "$FIXTURE" --ignore-scripts --no-audit --no-fund \
  --save-exact @expo/mcp-tunnel@0.2.4
PATH="/opt/homebrew/opt/node@24/bin:$PATH" node tests/compat/expo-mcp-schema.mjs \
  "$FIXTURE/node_modules/@expo/mcp-tunnel/package.json"
```

Это npm download в ignored fixture; tunnel не запускается. Не означает отсутствия
уязвимостей в диагностическом fixture. Не устанавливать MCP в продукт ради теста.
Необязательный третий аргумент — CLI package.json в отдельном workspace fixture,
для проверки будущего candidate. Изменение описания единственной команды в первом
варианте gate ожидало неверный текст; исправлено точное ожидаемое upstream значение
`Parameter for: all commands`, failed attempt сохранён.

## Фактические результаты

- Итоговый код: **468/468 Vitest**,0 failed/pending; пять новых cases, прежние сохранены.
- **208/208 automation tests**, mock Git commit/push/recovery включены; без публикации
  тестовых данных в настоящий GitHub.
- ESLint, Prisma validate/generate, npm ls --all, Expo version check: exit0.
- Expo Doctor20/20, Android export и portal build: exit0.
- Отдельный clean npm ci --ignore-scripts по финальным manifests, npm ls и offline
  MCP gate из этой установки: exit0. Это manifest-only install/consumer check,
  не самостоятельная сборка приложения в том fixture.
- Offline MCP0.2.4: финальный CLI Zod3 pass; отвергнутый Zod4 candidate fail с
  конкретным assertion о потерянном parameters. Более ранний0.2.3 также fail.
- Полный audit **5 High/0 Moderate/0 Critical, exit1**; critical gate exit0.
  Временный candidate имел4 High и469 passing tests, но это **не итог**: дополнительный
  реальный converter gate выявил несовместимость после тех тестов.

Raw evidence: `.codex-progress/tmp/expo-zod-20261025-ss53u7_z/`.
Public summary: evidence/expo-cli-compatibility.json. Первые lint errors нового
.mjs исправлены явными imports Node globals, без eslint exceptions. Failed runs
сохранены. Native57 checks из предыдущего блока заново не запускались: runtime
зависимости восстановлены, итоговые изменения — tests/docs. Standalone/iOS,
внешний MCP transport и production не сертифицированы. Forge High и исторический
PostgreSQL SIGSEGV тоже остаются открытыми. Original runner journals/evidence и
PROGRESS diff сохраняются; публикация только через проверяющий trusted publisher.
