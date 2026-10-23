# Авторизованная синхронизация

Socket.IO подключается к HTTP API через `/socket.io`, handshake auth
`{accessToken}`. Query token, organizationId, role и room не авторизуют доступ.
JWT проверяется общим auth service: подпись/issuer/audience/type/expiry,
Session, active membership. Сервер назначает tenant, tenant:role и tenant:member
rooms; клиентские события (включая subscribe и emit) получают FORBIDDEN.
Broadcast в tenant/role rooms не используется: hints строго recipient scoped.

`sync:ready {resync:true,sequence:0}` требует REST resync при каждом подключении.
`sync:invalidate {sequence,eventId,kind,topics:['repairs','notifications'] (LOW_STOCK: ['inventory','notifications'])}` — сигнал
перечитать разрешённый REST, без данных заказа, заметок, контактов или capability.
sequence возрастает в пределах подключения; reconnect начинает с 1.
Дубликаты неизменной версии подавляются сервером. Изменение состояния доставки
может повторно прислать тот же eventId с новым sequence; клиент должен использовать
sequence в пределах connection, а не навсегда отбрасывать eventId.

Сервер раз в секунду читает последние 100 committed recipient outbox records,
сравнивая состояния inbox/channel delivery. Rollback не виден отдельному DB reader.
Порядок в snapshot: createdAt, id; sequence — порядок отправки, не глобальный
commit cursor. Протокол не обещает replay всех событий: окно ограничено 100,
при reconnect обязателен REST snapshot. Сигналы покрывают существующие producers
assignment/status/approval и доставку уведомлений. Это не журнал всех CRUD.

Expiry access JWT отключает socket таймером; revoke, organization switch,
неактивная membership, изменение роли и отказ DB отключают его при следующем poll.
Повторная проверка выполняется перед отправкой hints. Reconnect после server
 disconnect требует нового access token и нового подключения. Ошибки не логируют token.
Shutdown закрывает transport и ожидает текущие DB операции.

Mobile src/synchronization реализует Query invalidation/resync и offline UX. Каждый handshake получает свежий access token через single-flight refresh, вне UI store. Reconnect и foreground инвалидируют все tenant queries, active observers перечитывают REST, inactive остаются stale. Hints дедуплицируются по sequence текущего подключения и группируются при текущем fetch. REST errors оставляют cached data; общий баннер не размонтирует формы. Мутации networkMode=always, retry=false: нет отложенной offline очереди и нет успеха без backend. Нативные устройства,
production/multi-instance нагрузка и внешняя доставка в этой подзадаче не проверены.
