# Product Decisions

## PD-001 — подтверждено пользователем

Разработка переходит на встроенный Goal Mode. Самописный runner выводится из
эксплуатации после dependency audit и безопасного архива. Проверенные обычные
commits/push разрешены только в sarsennurasyll/ustadesk:codex/ustadesk-development,
identity NURASSYL SARSEN <sarsennurasyll@gmail.com>. History rewrite запрещён.

## PD-002 — приоритет источников

Прямые актуальные указания/безопасность → актуальные product docs/подтверждённые
решения → технические контракты/ADR → Master Report/CX → архивные планы.
Master Report сохранён целиком. A.0 пункты8–10 о protected runner, запрете commit
и переносе CX в tasks.json заменены текущим заданием. [V] сверяются с кодом/тестами;
[H]/[R] не становятся требованиями автоматически.

## PD-003 — направление и гипотезы

Цель: небольшие сервисные центры Казахстана, маршрут приём→диагностика→согласование
→ремонт→оплата→выдача→гарантия. Workshop Operations + Modern SaaS — отправная точка
для проверки текущих компонентов. Free/paid tiers, цены, конверсии, unit economics,
юридические выводы и пользовательские предпочтения не подтверждены пилотом.
CX-34 отложена до business decision; реальные финансовые/облачные действия запрещены.

## PD-004 — внешние границы

CX-02: локальные config/build/TLS/backup проверки разрешены; реальный deployment,
off-host accounts/alerts BLOCKED до разрешения. CX-03: local release config/export
разрешены, платные EAS/stores и device certification не выдавать за выполненные.
Внешние transport tests изолированы; реальная внешняя отправка запрещена.
Исходные зависимости CX сохраняются.

## PD-005 — актуальность исследования

Источник основан на2043c88. Checkpoint bc110506772d4a733e8a02f17c4febb9719dbf4c
улучшает tracking/portal admission, но не реализует sharing/rotation из CX-04.
Existing formatting/theme/session/QR/financial функциональность переиспользовать
после сверки полного acceptance; похожее название не подтверждает VERIFIED.

## PD-006 — известные ограничения baseline

Remote Actions2043c88: startup_failure; cloud CI не считается зелёным. Local full
recheck743/743 и automation208/208 прошли. Initial742/1 в scan-delivery сохранён:
EMAIL PENDING/attempts0; targeted4/4 и8 observed runs прошли, причина не установлена.
5 vendor High/0 Critical, исторические PostgreSQL SIGSEGV/supervisor EPERM открыты.
Подробности: ../audit/REMEDIATION_25.md и ../SECURITY.md.

## PD-007 — проверка исходного исследовательского документа

Legacy phone-pattern scanner пометил5 совпадений в импортированном Master Report.
Проверены контексты: ASCII-макеты и пример formatPhone используют один и тот же
демонстрационный номер, а не выгрузку клиентов. Исходник сохранён побайтно по
прямому требованию владельца. Это manual content review документа, не исключение
в secret scanner: Gitleaks и поиск literal/runtime secrets остаются обязательными.
Никаких allowlists, ignore-файлов или изменений source report не добавляется.
