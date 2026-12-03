import { ArrowUpRight, Bell, CalendarDays, Check, Clock3, PictureInPicture2, Trophy, X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { petAchievements, type OwnerPetProgress, type PetAchievement } from '../shared/owner-pet.js';
import type { Notification } from '../shared/types.js';
import type { WorkTask } from '../shared/work-queue.js';
import bottle from './assets/pet-bottle.png';
import petStyles from './owner-pet.css?inline';
import './owner-pet.css';

type PictureInPicture = {
  window: Window | null;
  requestWindow(options: { width: number; height: number }): Promise<Window>;
};

export function petPictureInPicture() {
  return (window as Window & { documentPictureInPicture?: PictureInPicture }).documentPictureInPicture;
}

type Mood = 'idle' | 'progress' | 'goal' | 'achievement' | 'notice' | 'important' | 'overdue';
type Reaction = {
  id: string;
  mood: Exclude<Mood, 'idle'>;
  text: string;
  taskId?: string;
  tab?: WorkTask['tab'];
  destination?: 'notifications' | 'overdue';
};
type Props = {
  progress: OwnerPetProgress;
  notices: Notification[];
  overdue: WorkTask[];
  home: boolean;
  obstructed?: boolean;
  openTask: (id: string, tab?: WorkTask['tab']) => void;
  openPage: (page: 'overview' | 'calendar' | 'notifications' | 'overdue') => void;
};

const achievementKeys = Object.keys(petAchievements) as PetAchievement[];
const clock = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit' });
const badgeDate = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'medium' });
const noticeIds = (notices: Notification[]) => new Set(notices.map(item => item.id));
const lateId = ({ task }: WorkTask) => JSON.stringify([task.id, task.deadline]);

function Bottle({ fill, mood }: { fill: number; mood: Mood }) {
  return <span className="pet-bottle-stage" aria-hidden="true">
    <span className="pet-bottle" data-mood={mood} style={{ '--pet-fill': (6 + fill * 60) + '%' } as CSSProperties}>
      <span className="pet-bottle-interior">
        <span className="pet-bottle-water">
          <i /><i /><i />
        </span>
      </span>
      <img src={bottle} alt="" draggable={false} width="32" height="48" />
      <span className="pet-bottle-eyes" />
      <span className="pet-bottle-signal"><i /><i /><i /></span>
    </span>
  </span>;
}

function noticeReaction(notice: Notification): Reaction {
  const body = notice.body.trim().replace(/\s+/gu, ' ');
  const text = body.length <= 135 ? body : body.slice(0, 132).trimEnd() + '…';
  return {
    id: notice.id, mood: notice.important ? 'important' : 'notice', text,
    taskId: notice.task_id ?? undefined, destination: 'notifications',
  };
}

function overdueReaction(overdue: WorkTask[]): Reaction {
  const first = overdue[0];
  const single = overdue.length === 1;
  return {
    id: lateId(first), mood: 'overdue',
    text: single ? 'Крайний срок прошёл. Посмотрим задачу?' : `Просрочено задач: ${overdue.length}. Посмотрим список?`,
    ...(single ? { taskId: first.task.id, tab: first.tab } : { destination: 'overdue' }),
  };
}

export function OwnerPet({ progress, notices, overdue, home, obstructed, openTask, openPage }: Props) {
  const completed = progress.plan.filter(task => task.done).length;
  const total = progress.plan.length;
  const remaining = total - completed;
  const fill = total ? completed / total : 0;
  const earned = achievementKeys.filter(key => progress.achievements[key].earnedAt);
  const next = progress.plan.find(task => !task.done);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [dismissedNotice, setDismissedNotice] = useState<string>();
  const [floatWindow, setFloatWindow] = useState<Window | null>(null);
  const [floatError, setFloatError] = useState('');
  const floatRef = useRef<Window | null>(null);
  const mounted = useRef(false);
  const opening = useRef(false);
  const previous = useRef({
    day: progress.day, completed, earned,
    notices: noticeIds(notices), overdue: new Set(overdue.map(lateId)),
  });

  const important = notices.find(item => item.important && !item.read_at && !item.push_invitation);
  const reaction = reactions[0];
  const reminder = important ? noticeReaction(important) : overdue.length ? overdueReaction(overdue) : undefined;
  const message = reaction ?? (reminder?.id !== dismissedNotice ? reminder : undefined);
  const mood = reaction?.mood ?? 'idle';

  useEffect(() => {
    const before = previous.current;
    const incoming = notices.filter(item => !item.read_at && !item.push_invitation && !before.notices.has(item.id));
    const importantNotice = incoming.find(item => item.important);
    const ordinaryNotice = incoming.find(item => !item.important);
    const newBadge = earned.find(key => !before.earned.includes(key));
    const sameDay = before.day === progress.day;
    const didWork = sameDay && completed > before.completed;
    const finished = didWork && completed === total && before.completed < total;
    const newLate = overdue.some(item => !before.overdue.has(lateId(item)));
    previous.current = { day: progress.day, completed, earned, notices: noticeIds(notices), overdue: new Set(overdue.map(lateId)) };

    const events: Reaction[] = [];
    if (importantNotice) events.push(noticeReaction(importantNotice));
    if (newBadge) events.push({ id: 'badge-' + newBadge, mood: 'achievement', text: 'Ачивка «' + petAchievements[newBadge].title + '» получена!' });
    if (finished) events.push({ id: 'goal-' + progress.day, mood: 'goal', text: 'Весь план на сегодня выполнен!' });
    if (newLate) events.push(overdueReaction(overdue));
    if (ordinaryNotice) events.push(noticeReaction(ordinaryNotice));
    if (didWork && !finished && !newBadge) {
      events.push({ id: 'progress-' + progress.day + '-' + completed, mood: 'progress',
        text: remaining === 1 ? 'Осталась одна задача до цели!' : `По плану готово ${completed} из ${total}. Продолжаем!` });
    }
    if (events.length) setReactions(current => [...current, ...events].slice(0, 8));
  }, [completed, total, remaining, progress, notices, overdue]);

  useEffect(() => {
    if (!reaction) return;
    const timer = window.setTimeout(() => setReactions(current => current.slice(1)), reaction.mood === 'important' ? 10000 : 5500);
    return () => window.clearTimeout(timer);
  }, [reaction]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      floatRef.current?.close();
    };
  }, []);

  async function toggleFloating() {
    const api = petPictureInPicture();
    if (!api || opening.current) return;
    if (floatRef.current && !floatRef.current.closed) {
      floatRef.current.close();
      return;
    }
    opening.current = true;
    setFloatError('');
    try {
      const popup = await api.requestWindow({ width: 350, height: 190 });
      if (!mounted.current) {
        popup.close();
        return;
      }
      popup.document.title = 'Питомец РУСПЭТ';
      popup.document.documentElement.lang = 'ru';
      popup.document.body.className = 'owner-pet-window';
      const css = popup.document.createElement('style');
      css.textContent = petStyles;
      popup.document.head.append(css);
      floatRef.current = popup;
      popup.addEventListener('pagehide', () => {
        if (floatRef.current === popup) {
          floatRef.current = null;
          if (mounted.current) setFloatWindow(null);
        }
      }, { once: true });
      setFloatWindow(popup);
    } catch {
      if (mounted.current) setFloatError('Не удалось открыть плавающее окно. Попробуйте ещё раз.');
    } finally {
      opening.current = false;
    }
  }

  function showInPanel(action: () => void) {
    if (floatRef.current) window.focus();
    action();
  }

  function dismissMessage() {
    if (reaction) setReactions(current => current.slice(1));
    if (message?.mood === 'important' || message?.mood === 'overdue') setDismissedNotice(message.id);
  }

  const statusText = total === 0 ? 'План на сегодня пока пуст' : remaining === 0 ? 'Цель на сегодня выполнена' : `Ещё ${remaining} до цели`;
  const meter = total > 0 && <progress className="pet-meter" value={completed} max={total} aria-label="Личный план на сегодня" />;
  const badgeLabel = `Ачивки · ${earned.length} из ${achievementKeys.length}`;
  const openNext = () => {
    if (next) openTask(next.id);
  };
  const caption = message && <div className="pet-message" data-mood={message.mood} role="status">
    {message.mood === 'overdue' ? <Clock3 size={15} aria-hidden="true" /> :
      message.mood === 'achievement' || message.mood === 'goal' ? <Trophy size={15} aria-hidden="true" /> :
        message.mood === 'progress' ? <Check size={15} aria-hidden="true" /> : <Bell size={15} aria-hidden="true" />}
    <p>{message.text}</p>
    {(message.taskId || message.destination) && <button className="pet-link" type="button" onClick={() => showInPanel(() => {
      if (message.taskId) openTask(message.taskId, message.tab);
      else if (message.destination) openPage(message.destination);
    })}>Открыть <ArrowUpRight size={13} aria-hidden="true" /></button>}
    <button className="pet-icon" type="button" aria-label="Скрыть сообщение питомца" onClick={dismissMessage}><X size={15} /></button>
  </div>;
  const mini = <div className="pet-mini-content">
    <Bottle fill={fill} mood={mood} />
    <div>
      <strong>{total ? `${completed} из ${total}` : 'План на сегодня'}</strong>
      <p>{total ? statusText : 'Пока без задач'}</p>
      {meter}
      <button type="button" className="pet-link" onClick={() => showInPanel(() => openPage('overview'))}>В панель <ArrowUpRight size={13} aria-hidden="true" /></button>
    </div>
  </div>;

  return <>
    {home && <section className="panel owner-pet" aria-label="Личный прогресс">
      <div className="pet-main">
        <div className="pet-scene">
          <Bottle fill={fill} mood={mood} />
        </div>
        <div className="pet-plan">
          <div className="pet-title">
            <h2>План на сегодня</h2>
            {petPictureInPicture() && <button type="button" className="pet-link" onClick={() => void toggleFloating()}>
              <PictureInPicture2 size={16} aria-hidden="true" />{floatWindow ? 'Закрыть окно' : 'Поверх окон'}
            </button>}
          </div>
          <div className="pet-progress">
            {total > 0 && <strong>{completed} <small>из {total}</small></strong>}
            <span>{statusText}</span>
          </div>
          {meter}
          <div className="pet-actions">
            {remaining > 0 && <button className="pet-link pet-next" type="button" onClick={openNext} title={next?.title}>
              <span>{next?.title}</span> <ArrowUpRight size={14} aria-hidden="true" />
            </button>}
            <button type="button" className="pet-link" onClick={() => openPage('calendar')}>
              <CalendarDays size={15} aria-hidden="true" />{total ? 'Календарь' : 'Запланировать задачи'}
            </button>
          </div>
          {next && <small className="pet-time">По плану до {clock.format(new Date(next.at))} МСК</small>}
          {floatError && <p className="pet-error" role="status">{floatError}</p>}
          {caption}
        </div>
      </div>
      <details className="pet-achievements">
        <summary><Trophy size={16} aria-hidden="true" />{badgeLabel}</summary>
        <ul>{achievementKeys.map(key => {
          const item = petAchievements[key], info = progress.achievements[key];
          return <li key={key} data-earned={!!info.earnedAt}>
            <span className="pet-medal">{info.earnedAt ? <Check size={16} /> : <Trophy size={16} />}</span>
            <div><h3>{item.title}</h3><p>{item.description}</p></div>
            <small>{info.earnedAt ? badgeDate.format(new Date(info.earnedAt)) : `${info.count} из ${item.target}`}</small>
          </li>;
        })}</ul>
      </details>
    </section>}
    {!home && !obstructed && !floatWindow && <aside className="pet-corner" aria-label="Питомец">
      {caption}
      <button type="button" className="pet-corner-button" title={statusText} onClick={() => openPage('overview')}>
        <Bottle fill={fill} mood={mood} />
        <span>{total ? `${completed}/${total}` : 'Мой план'}</span>
      </button>
    </aside>}
    {floatWindow && !floatWindow.closed && createPortal(<aside className="pet-floating" aria-label="Питомец">
      {mini}
      {caption}
    </aside>, floatWindow.document.body)}
  </>;
}
