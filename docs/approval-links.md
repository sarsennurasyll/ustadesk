# Ссылки согласования — CX-05 VERIFIED

POST /approvals возвращает абсолютный PORTAL_ORIGIN/approval/{uuid}#{64hex}.
Origin уже проверяется createApp/portal-config и передаётся в owning service;
Host/X-Forwarded-* не используются. HMAC/token hash, TTL, версия, explicit decision,
post-lock admission и idempotency сохранены. Повтор/restart восстанавливает ту же
capability без новой записи, продления срока или снятия revocation.

Mobile Approvals переиспользует ShareLink с отдельным ru/kk/en текстом согласования:
организация, номер, manufacturer/model, URL и честное «просмотр не означает согласия».
Внутренние заметки/serial/PII в шаблон не входят. Native copy помечен private,
WhatsApp только открывает composer, при отсутствии — system share chooser;
реальная отправка пользователю не выполняется и доставка не утверждается.
Недоступный identity-verification switch удалён; API требует fail-closed409 при
requiresIdentityVerification=true. Ссылка живёт только в component memory;
close/revoke/unmount скрывает её, history/Query cache не содержат raw token.

Evidence .local/quality/cx05-approval-links/: before3/3 failures подтверждают
relative URL defect; backend15/15 и mobile14/14 PASS. Первый mobile13/14
использовал неверную подпись revoke, исправлен только тест. Дополнительная cache
regression воспроизвела token в mutation data (2/3), исправлена по CustomerLink:
mutation не возвращает response, mounted card хранит только URL/id/expiry.
Финальный full .local/quality/20261028-124600-1d768785/:823/823 app,88 Python,
Prisma/lint/audit/builds/probe PASS. Native Go58/API36/read-only11/11 PASS:
copy, actual chooser foreground, no consent, ru/kk/en × light/dark. Screenshots
reviewed (.local/tmp/cx05-native-verified/). Первые startup/UI-reader/label failures
сохранены; исправлены тестовая подпись Жарық и readiness после chooser.
Дополнительный OS probe подтвердил реально отрисованный intent resolver
(XML/package +foreground +PNG), локальное меню закрыто без отправки. Physical
phone/iOS/production не проверялись. Feature commit `2aa7fac40c242b535445c6be0a9bcd7bf7305c0e`
опубликован/exact remote +GitHub identity подтверждены; Actions40672239631 SUCCESS:
141 unit +389 integration +293 acceptance =823 app,88 Python/Prisma/lint/audit/Expo/Vite. Ни миграции,
ни schema, ни auth/RBAC/decision semantics не менялись.
