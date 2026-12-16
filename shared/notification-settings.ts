export const notificationTopics={
 assignments:'Новые задачи и передача ролей',
 deadlines:'Крайние сроки и просрочки',
 approvals:'Запросы на согласование',
 acceptance:'Приёмка и возврат в работу',
 changes:'Изменения задач, уточнения и отказы',
 reminders:'Личные напоминания',
 fixed:'Фиксированное время',
 digests:'Утренний и вечерний план',
 updates:'Отчёты и остальные события'
} as const;
export type NotificationTopic=keyof typeof notificationTopics;
export type NotificationTopics=Partial<Record<NotificationTopic,boolean>>;
export type NotificationPreferences={
 telegramDigest:boolean;pushEnabled:boolean;fixedLeadMinutes?:number;telegramTopics:NotificationTopics;pushTopics:NotificationTopics;
};
