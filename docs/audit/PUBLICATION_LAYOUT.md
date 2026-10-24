# Audit artifact paths

При подготовке первой публикации исходный каталог `screenshots/` перенесён
в `assets/screenshots/`: существующая политика разрешает бинарные изображения
только внутри `assets`. PNG bytes не изменены. Ссылки Markdown и пути выводов
скриптов обновлены. `evidence/artifact-manifest.json` сохранён без изменений:
его original paths/hashes описывают исходный audit snapshot до переноса. Для
проверки его PNG entries добавьте `assets/` перед `screenshots/`; прежние hashes
Markdown относятся к исходным текстам до изменения ссылок.

Два audit fixture scripts теперь используют зарезервированный синтетический
номер +12025550198 вместо прежнего синтетического номера в формате +7.
Исходные findings и исторические результаты не менялись. Raw private fixtures,
capabilities, runtime ENV и журналы не публикуются. Это изменение размещения
артефактов не отключает проверку содержимого, Git history или Gitleaks.
