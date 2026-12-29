export const petAchievements = {
  firstTask: { title: 'Первое дело', description: 'Сдать или завершить свою первую задачу.', target: 1 },
  onTime: { title: 'Держу срок', description: 'Сдать или завершить пять разных задач до крайнего срока.', target: 5 },
  reviewer: { title: 'Обратная связь', description: 'Принять или вернуть результат по трём разным поставленным задачам.', target: 3 },
  tenTasks: { title: 'Десять дел', description: 'Сдать или завершить десять разных своих задач.', target: 10 },
  fiftyTasks: { title: 'Пятьдесят дел', description: 'Сдать или завершить 50 разных своих задач.', target: 50 },
  twentyOnTime: { title: 'В своём темпе', description: 'Сдать или завершить 20 разных задач до крайнего срока.', target: 20 },
  tenReviews: { title: 'Даю обратную связь', description: 'Принять или вернуть результат по десяти разным задачам.', target: 10 },
  overdueStreak3: { title: 'Три дня без хвоста', description: 'Три дня подряд закрыть утренние просрочки к контрольному времени.', target: 3 },
  overdueStreak7: { title: 'Неделя без хвоста', description: 'Закрыть утренние просрочки в семи зачётных днях подряд.', target: 7 },
  dailyStreak3: { title: 'Три полных дня', description: 'Выполнить все применимые цели в трёх рабочих днях подряд.', target: 3 },
  dailyStreak7: { title: 'В рабочем ритме', description: 'Выполнить все применимые цели в семи рабочих днях подряд.', target: 7 },
  dailyStreak14: { title: 'Две недели в ритме', description: 'Выполнить все применимые цели в 14 рабочих днях подряд.', target: 14 },
  points100: { title: 'Первая сотня', description: 'Набрать 100 баллов за дневные цели.', target: 100 },
  points500: { title: 'Пятьсот баллов', description: 'Набрать 500 баллов за дневные цели.', target: 500 },
} as const;

export const petDailyGoals = {
  plan: 'Выполнить утренний план',
  overdue: 'Разобрать утренние просрочки',
  hours: 'Записать часы за день',
} as const;

export type PetAchievement = keyof typeof petAchievements;
export function petHoliday(day:string){
  const date=day.slice(5,10);
  return date>='12-20'||date<='01-10';
}
export type PetDailyGoal = {
  id: keyof typeof petDailyGoals;
  count: number;
  target: number;
  state: 'open' | 'done' | 'missed' | 'skipped';
};
export type PetReminder = {id:string; text:string; taskId?:string; to?:'time'|'calendar'; kind:'clock'|'reminder'};
export type OwnerPetProgress = {
  day: string;
  grantedSkins?: string[];
  workStats?: { delivered: number; onTime: number; reviewed: number; holiday:number };
  unplannedIds?: string[];
  plan: { id: string; title: string; done: boolean }[];
  achievements: Record<PetAchievement, { count: number; earnedAt: string | null }>;
  daily: { goals:PetDailyGoal[]; cutoff:string|null; score:number; scoreToday:number;
    fullStreak:number; overdueStreak:number; bestFull:number; bestOverdue:number };
  reminders:PetReminder[];
  hoursDestination?:'time'|'calendar';
  lateCompletedToday:number;
};
