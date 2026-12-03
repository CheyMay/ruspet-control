export const petAchievements = {
  firstTask: {
    title: 'Первое дело',
    description: 'Сдать или завершить свою первую задачу.',
    target: 1,
  },
  onTime: {
    title: 'Держу срок',
    description: 'Сдать или завершить пять разных задач до крайнего срока.',
    target: 5,
  },
  reviewer: {
    title: 'Обратная связь',
    description: 'Принять или вернуть результат по трём разным поставленным задачам.',
    target: 3,
  },
  tenTasks: {
    title: 'Десять дел',
    description: 'Сдать или завершить десять разных своих задач.',
    target: 10,
  },
} as const;

export type PetAchievement = keyof typeof petAchievements;
export type OwnerPetProgress = {
  day: string;
  plan: { id: string; title: string; at: string; done: boolean }[];
  achievements: Record<PetAchievement, { count: number; earnedAt: string | null }>;
};
