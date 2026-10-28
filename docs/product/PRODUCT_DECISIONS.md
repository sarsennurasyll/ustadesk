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


## PD-008 — CX-01 privacy recommendation уточнена по фактам

Отсутствие public object ACL не исключает public bucket policy (официальные AWS
источники и причина в ADR-063). Поэтому пропуск policy query в remote production
сопровождается обязательной проверкой всех4 Block Public Access flags; compatible
strict mode проверяет отсутствие policy и owner-only bucket ACL. Отключения privacy
gate нет. Остальные CX-01 критерии сохраняются. Remote production provisioning,
реальная SMTP-доставка и проверка телефона не объявляются сделанными по unit mocks;
они требуют отдельной среды/разрешений. Локальный публичный origin проверяется
реальной загрузкой файла и MinIO signature verification.


## PD-009 — CX-02: локальная подготовка и внешние BLOCKED steps

Разрешённый scope Goal: build/config/isolated TLS/login/backup/restore tests локально.
Настоящий KZ VPS, public domain/ACME, backup destination/retention/расписание и
реальные monitoring alerts не выбираются и не подключаются от имени владельца.
Эти шаги BLOCKED до отдельного разрешения с host/provider/budget/recipients и RPO/RTO.
Документация/образы и local smoke не подтверждают production readiness; CX-06 и
расследование PostgreSQL/ARM signal11 нужны до реальной эксплуатации. ADR-065.
## PD-010 — defaults CX-11 подтверждены владельцем, 2026-10-28

При наличии сметы согласие обязательно (`requireApproval.mode=always`).
Выдача с положительным долгом — только OWNER с обязательной причиной
(`deliveryWithDebt=ownerOnly`); контроль качества включён (`qualityCheckEnabled=true`),
как в текущем workflow. Это прямой ответ владельца на вопрос о defaults CX-11.
Настраиваемые варианты политик сохраняются; эти defaults не являются автоматическим
принятием прочих бизнес-рекомендаций Master Report.

## PD-011 — новое устное согласие после решения клиента, подтверждено владельцем

OWNER/ADMINISTRATOR может зафиксировать новое устное согласие с комментарием
после REJECT/CLARIFICATION клиента. Это новая отдельная запись сотрудника;
историческое решение клиента не меняется. Для причинной связи API принимает
customerDecisionId текущего решения. Старая устная запись и повтор старого
requestId не отменяют новое решение клиента; нужны новый requestId, комментарий
и подтверждение актуального решения. Это предотвращает неожиданный override
запросом, который ожидал блокировку до изменения решения клиента.
