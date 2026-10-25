# Development Log

## 2026-10-25 — начало Goal Mode migration

- Repo/origin/branch/identity проверены; старый runner не работает.
- Portal checkpoint bc110506772d4a733e8a02f17c4febb9719dbf4c опубликован с exact SHA.
  Это safety fix, не завершение CX sharing/redesign.
- Master импортирован полностью:381030 bytes,3552 lines, SHA-256
  `9d58efe2561262a32e8787ae826e4d06808b717e2f3f763940f8c94c050479bc`.
- Все39 CX зарегистрированы с исходными acceptance/приоритетами/зависимостями.
- Private archive `.codex-progress/tmp/goal-migration-20261025/legacy-runner-source-state.tar.gz`:
  2113 files/32.38 MiB; каждый entry проверен по SHA. Git bundle --all verify passed.
  Archive modes600, каталог700; credentials/archive не публикуются. Raw11G evidence
  пока сохранён на месте, ничего не удалено.
- Dependency audit: Compose включает legacy services config; CI строит local-minio
  из scripts/automation; restore-drill использует legacy tmp. Verify/probe/security/
  Skills зависят от runner utilities, переносить их до удаления.
- Local baseline: full recheck743/743, focused60/60, automation208/208; lint/Prisma/
  tree/critical audit/Android export/Vite build pass. Initial742/1 и unexplained
  EMAIL claim сохранены. Remote Actions startup_failure отдельно от local gates.
- Фаза0 остаётся IN_PROGRESS: retirement, перенос checks/Docker/CI/Skills и
  post-migration проверки ещё предстоят. Реализация нового CX feature не начата.
