# Состояния подзадач, формат 2

Файлы NN-MM.json создаёт только runner; они локальные и исключены из Git.
`stage` в state — ключ work unit NN-MM, `parent_stage` — NN.
Статусы и история переходов сохранены: pending → running → verified → completed,
либо retrying / failed / blocked / interrupted / sync_pending.
completed означает пройденные gates и подтверждённый удалённый commit.
До completed следующая подзадача не начинается. Исходный этап хранит агрегат.

Старые этапы сохраняются в migration-backup и переносятся только после проверки
их отчётов и GitHub receipt. Старые pending/running/failed файлы не удаляются;
код и отчёты используются при первой незавершённой подзадаче. verified/sync_pending
сначала завершают исходную публикацию. Неверные файлы не сбрасываются молча.
