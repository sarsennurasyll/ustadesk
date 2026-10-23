const subjects = {
 ru: { ASSIGNMENT: 'Назначен заказ', STATUS: 'Изменён статус заказа', APPROVAL: 'Получено решение клиента', DEADLINE: 'Истекает срок ремонта', LOW_STOCK: 'Недостаточно деталей' },
 kk: { ASSIGNMENT: 'Тапсырыс тағайындалды', STATUS: 'Тапсырыс мәртебесі өзгерді', APPROVAL: 'Клиент шешімі алынды', DEADLINE: 'Жөндеу мерзімі аяқталуда', LOW_STOCK: 'Бөлшектер жеткіліксіз' },
 en: { ASSIGNMENT: 'Order assigned', STATUS: 'Order status changed', APPROVAL: 'Customer decision received', DEADLINE: 'Repair deadline approaching', LOW_STOCK: 'Parts running low' },
};
export function notificationTemplate(kind, locale = 'ru') {
 const subject = subjects[locale]?.[kind];
 if (!subject) throw new Error('INVALID_NOTIFICATION_TEMPLATE');
 return { subject: `UstaDesk · ${subject}`, text: subject };
}
