export function approvalCapability(path, fragment) {
 const id = /^\/approval\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/?$/.exec(path)?.[1];
 const token = /^#([a-f0-9]{64})$/.exec(fragment)?.[1];
 return id && token ? { id, token } : null;
}
export function decisionAttempt(previous, version, decision, comment, uuid) {
 const payload = { version, decision, comment: comment.trim(), confirmed: true };
 const fingerprint = JSON.stringify(payload);
 return previous?.fingerprint === fingerprint ? previous : { fingerprint, payload: { ...payload, requestId: uuid() } };
}
export const approvalMessages = {
 ru: { title: 'Согласование сметы', confirm: 'Я ознакомился со сметой и подтверждаю выбранное действие', APPROVE: 'Согласиться', REJECT: 'Отказаться', CLARIFICATION: 'Запросить уточнение', comment: 'Комментарий', send: 'Отправить решение', saved: 'Решение сохранено', unavailable: 'Согласование недоступно. Запросите актуальную ссылку в мастерской.', error: 'Ответ не получен. Повторите то же действие для проверки результата.', notice: 'Просмотр не означает согласия. Дополнительная проверка личности не выполняется.' },
 kk: { title: 'Сметаны келісу', confirm: 'Сметамен таныстым және таңдалған әрекетті растаймын', APPROVE: 'Келісу', REJECT: 'Бас тарту', CLARIFICATION: 'Нақтылау сұрау', comment: 'Пікір', send: 'Шешімді жіберу', saved: 'Шешім сақталды', unavailable: 'Келісу қолжетімсіз. Шеберханадан жаңа сілтеме сұраңыз.', error: 'Жауап алынбады. Нәтижені тексеру үшін әрекетті қайталаңыз.', notice: 'Қарау келісім болып саналмайды. Жеке басты қосымша тексеру орындалмайды.' },
 en: { title: 'Estimate decision', confirm: 'I have reviewed the estimate and confirm my selected action', APPROVE: 'Approve', REJECT: 'Reject', CLARIFICATION: 'Request clarification', comment: 'Comment', send: 'Send decision', saved: 'Decision saved', unavailable: 'Approval unavailable. Ask the workshop for a current link.', error: 'No response received. Repeat the same action to check the result.', notice: 'Viewing is not consent. Additional identity verification is not performed.' },
};
