import {ArrowUpRight,Bell,CalendarDays,Check,Clock3,Flame,Trophy,X} from 'lucide-react';
import {useEffect,useId,useRef,useState,type CSSProperties} from 'react';
import {petAchievements,petDailyGoals,type OwnerPetProgress,type PetAchievement} from '../shared/owner-pet.js';
import {isMoscowWeekend,weekendNoticeRelease,weekendNoticeWindow} from '../shared/notification-time.js';
import type {Notification} from '../shared/types.js';
import type {WorkTask} from '../shared/work-queue.js';
import bottle from './assets/pet-bottle.png';
import './owner-pet.css';

type Mood='idle'|'rest'|'progress'|'goal'|'achievement'|'notice'|'important'|'overdue'|'missed'|'reminder';
type Reaction={
  id:string;
  mood:Exclude<Mood,'idle'|'rest'>;
  text:string;
  taskId?:string;
  tab?:WorkTask['tab'];
  destination?:'notifications'|'overdue'|'calendar'|'plan'|'time';
  actionLabel?:string;
};
type Props={
  userId:string;
  progress:OwnerPetProgress;
  notices:Notification[];
  overdue:WorkTask[];
  mobile?:boolean;
  obstructed?:boolean;
  openTask:(id:string,tab?:WorkTask['tab'])=>void;
  openPage:(page:'calendar'|'notifications'|'overdue'|'plan')=>void;
};

const achievementKeys=Object.keys(petAchievements) as PetAchievement[];
const badgeDate=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'medium'});
const clock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'});
const visibleNotice=(item:Notification)=>!item.read_at&&!item.push_invitation&&!weekendNoticeRelease(item.created_at)&&Date.now()-Date.parse(item.created_at)<=86400000;
const lateId=({task}:WorkTask)=>task.id+':'+task.deadline;
const brief=(text:string)=>text.trim().replace(/\s+/gu,' ').replace(/^(.{165})[^]*$/u,'$1…');
const priority:Record<Reaction['mood'],number>={important:0,missed:1,reminder:2,overdue:3,goal:4,achievement:5,notice:6,progress:7};
const lifecycle=(userId:string,day:string)=>'ruspet-pet:'+userId+':'+day;

function seenMessages(userId:string,day:string){
  try{return new Set<string>(JSON.parse(sessionStorage.getItem(lifecycle(userId,day))||'[]'));}
  catch{return new Set<string>();}
}

function Bottle({fill,mood,animationId,winter}:{fill:number;mood:Mood;animationId:string;winter:boolean}){
  return <span className="pet-bottle-stage" aria-hidden="true">
    <span className="pet-bottle" key={animationId} data-mood={mood} style={{'--pet-fill':(6+fill*60)+'%'} as CSSProperties}>
      <span className="pet-bottle-interior"><span className="pet-bottle-water"><i/><i/><i/></span></span>
      <img src={bottle} alt="" draggable={false} width="32" height="48"/>
      {winter&&<span className="pet-winter-hat"/>}
      <span className="pet-bottle-eyes"/><span className="pet-bottle-mouth"/>
      <span className="pet-bottle-signal"><i/><i/><i/></span>
    </span>
  </span>;
}

function noticeReaction(notice:Notification):Reaction{
  if(notice.management_notice?.kind==='plan-review')
    return {id:notice.id,mood:'important',text:brief(notice.body),destination:'plan',actionLabel:'Проверить план'};
  return {id:notice.id,mood:notice.important?'important':'notice',text:brief(notice.body),
    taskId:notice.task_id??undefined,destination:'notifications'};
}

function weekendReaction(notices:Notification[],now=new Date()):Reaction|undefined{
  const weekend=weekendNoticeWindow(now);
  if(!weekend)return;
  const unread=notices.filter(item=>!item.read_at&&item.created_at>=weekend.start&&item.created_at<weekend.end);
  if(!unread.length)return;
  return {id:'weekend:'+weekend.day,mood:unread.some(item=>item.important)?'important':'notice',
    text:'Уведомления за выходные · '+unread.length,destination:'notifications'};
}

function overdueReaction(open:WorkTask[],day:string):Reaction{
  const first=open[0];
  const single=open.length===1;
  return {id:'late:'+day+':'+open.map(lateId).join('|'),mood:'overdue',
    text:single?'Просрочена задача «'+brief(first.task.title)+'».':`Просрочено задач: ${open.length}.`,
    ...(single?{taskId:first.task.id,tab:first.tab}:{destination:'overdue'})};
}

export function OwnerPet({userId,progress,notices,overdue,mobile,obstructed,openTask,openPage}:Props){
  const [reactions,setReactions]=useState<Reaction[]>([]);
  const [open,setOpen]=useState(false);
  const panelId=useId(),corner=useRef<HTMLElement>(null),trigger=useRef<HTMLButtonElement>(null),closeButton=useRef<HTMLButtonElement>(null);
  const [rest,setRest]=useState(0);
  const [initialMessages]=useState(()=>({day:progress.day,seen:seenMessages(userId,progress.day)}));
  const recent=useRef(initialMessages);
  const lastActivity=useRef(Date.now());
  const nudged=useRef(false);
  const presented=useRef(false);
  const completed=progress.plan.filter(task=>task.done).length;
  const total=progress.plan.length;
  const remaining=total-completed;
  const next=progress.plan.find(task=>!task.done);
  const achieved=achievementKeys.filter(key=>progress.achievements[key]?.earnedAt);
  const late=overdue.filter(({task})=>task.status==='active');
  const lateGoal=progress.daily?.goals.find(goal=>goal.id==='overdue');
  const planGoal=progress.daily?.goals.find(goal=>goal.id==='plan');
  const dailyMissed=[planGoal,lateGoal].filter(goal=>goal?.state==='missed').map(goal=>goal!.id);
  const previous=useRef({
    day:progress.day,completed,achieved,lateGoal:lateGoal?.state,missed:dailyMissed,lateCompleted:progress.lateCompletedToday??0,
    notices:new Set(notices.map(item=>item.id)),late:new Set(late.map(lateId)),
  });
  const upcomingReminders:Reaction[]=(progress.reminders??[]).map(reminder=>({
    id:reminder.id,text:brief(reminder.text),mood:'reminder',taskId:reminder.taskId,destination:reminder.to,
    actionLabel:reminder.kind==='clock'?'Записать часы':undefined,
  }));
  const current=isMoscowWeekend(new Date())?undefined:reactions[0];
  const live=useRef({late,next,notices,upcomingReminders,day:progress.day,obstructed,current});
  live.current={late,next,notices,upcomingReminders,day:progress.day,obstructed,current};

  function queue(events:Reaction[]){
    if(isMoscowWeekend(new Date()))return;
    const seen=recent.current.seen;
    const fresh=events.filter(event=>{
      if(seen.has(event.id)||!event.text)return false;
      seen.add(event.id);
      return true;
    });
    if(!fresh.length)return;
    try{sessionStorage.setItem(lifecycle(userId,recent.current.day),JSON.stringify([...seen].slice(-150)));}catch{}
    setReactions(old=>[
      ...old.slice(0,1),
      ...[...old.slice(1),...fresh].sort((a,b)=>priority[a.mood]-priority[b.mood]).slice(0,7),
    ]);
  }

  useEffect(()=>{
    const update=()=>{lastActivity.current=Date.now();nudged.current=false;};
    const pauseOnReturn=()=>{if(document.visibilityState==='visible')update();};
    window.addEventListener('pointerdown',update,{passive:true});
    window.addEventListener('keydown',update);
    document.addEventListener('visibilitychange',pauseOnReturn);
    const timer=window.setInterval(()=>{
      const latest=live.current;
      if(document.visibilityState!=='visible'||latest.obstructed||latest.current)return;
      setRest(Date.now());
      if(isMoscowWeekend(new Date())||Date.now()-lastActivity.current<300000||nudged.current)return;
      const important=latest.notices.find(item=>item.important&&visibleNotice(item));
      const pending=latest.upcomingReminders.find(item=>!recent.current.seen.has(item.id));
      const digest=weekendReaction(latest.notices);
      const reminder=digest&&!recent.current.seen.has(digest.id)?digest:
        important&&!recent.current.seen.has(important.id)?noticeReaction(important):pending;
      if(reminder)queue([reminder]);
      else if(latest.late.length)queue([{...overdueReaction(latest.late,latest.day),id:'idle-overdue:'+latest.day+':'+latest.late[0].task.id}]);
      else if(latest.next)queue([{id:'idle-plan:'+latest.day+':'+latest.next.id,mood:'reminder',
        text:'На сегодня ещё «'+brief(latest.next.title)+'».',taskId:latest.next.id}]);
      nudged.current=true;
    },60000);
    return()=>{
      window.clearInterval(timer);
      window.removeEventListener('pointerdown',update);
      window.removeEventListener('keydown',update);
      document.removeEventListener('visibilitychange',pauseOnReturn);
    };
  },[]);

  useEffect(()=>{
    const before=previous.current;
    const first=!presented.current;
    const sameDay=before.day===progress.day;
    presented.current=true;
    if(!sameDay){
      recent.current={day:progress.day,seen:seenMessages(userId,progress.day)};
      setReactions([]);
    }
    const incoming=notices.filter(item=>visibleNotice(item)&&(first?item.important:!before.notices.has(item.id)));
    const newBadge=achieved.find(key=>!before.achieved.includes(key));
    const didWork=sameDay&&completed>before.completed;
    const finished=didWork&&completed===total;
    const newLate=late.some(item=>!before.late.has(lateId(item)));
    const missed=dailyMissed.some(key=>!sameDay||!before.missed.includes(key))||first&&dailyMissed.length>0;
    const cleared=sameDay&&lateGoal?.state==='done'&&before.lateGoal!=='done';
    const clearedLate=sameDay&&before.late.size>0&&!late.length&&(progress.lateCompletedToday??0)>before.lateCompleted;
    previous.current={day:progress.day,completed,achieved,lateGoal:lateGoal?.state,missed:dailyMissed,lateCompleted:progress.lateCompletedToday??0,
      notices:new Set(notices.map(item=>item.id)),late:new Set(late.map(lateId))};

    const events=[...incoming.slice(0,3).map(noticeReaction),...upcomingReminders.slice(0,3)];
    const digest=weekendReaction(notices);
    if(digest)events.push(digest);
    if(missed)events.push({id:'missed:'+progress.day+':'+dailyMissed.join(','),mood:'missed',
      text:lateGoal?.state==='missed'?'Утренние просрочки остались после '+clock.format(new Date(progress.daily.cutoff!))+' МСК.':
        'Утренний план остался незакрытым после '+clock.format(new Date(progress.daily.cutoff!))+' МСК.',
      destination:lateGoal?.state==='missed'?'overdue':'calendar'});
    if(newLate)events.push(overdueReaction(late,progress.day));
    if(newBadge)events.push({id:'badge:'+newBadge,mood:'achievement',text:'Ачивка «'+petAchievements[newBadge].title+'» получена!'});
    if(cleared||clearedLate)events.push({id:'clear:'+progress.day,mood:'goal',text:cleared?'Утренние просрочки разобраны к контрольному времени!':'Все текущие просрочки разобраны!'});
    if(finished)events.push({id:'goal:'+progress.day,mood:'goal',text:'Весь план на сегодня выполнен!'});
    else if(didWork&&!newBadge)events.push({id:'progress:'+progress.day+':'+completed,mood:'progress',
      text:remaining===1?'До выполнения плана осталась одна задача.':`По плану готово ${completed} из ${total}. Осталось ${remaining}.`});
    queue(events.sort((a,b)=>priority[a.mood]-priority[b.mood]));
  },[progress,notices,overdue,userId]);

  useEffect(()=>{
    if(!current||obstructed)return;
    const timer=window.setTimeout(()=>setReactions(items=>items.slice(1)),current.mood==='important'?10000:7000);
    return()=>window.clearTimeout(timer);
  },[current,obstructed]);
  useEffect(()=>{
    if(obstructed){setOpen(false);return;}
    if(!open)return;
    closeButton.current?.focus({preventScroll:true});
    const outside=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!corner.current?.contains(event.target))setOpen(false);
    };
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented)return;
      setOpen(false);trigger.current?.focus({preventScroll:true});
    };
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return()=>{
      document.removeEventListener('pointerdown',outside);
      document.removeEventListener('keydown',escape);
    };
  },[open,obstructed]);

  const statusText=total===0?'План на сегодня пока пуст':remaining===0?'План на сегодня выполнен':`Осталось по плану ${remaining}`;
  const season=new Date(Date.now()+3*3600000);
  const winter=season.getUTCMonth()===11&&season.getUTCDate()>=20||season.getUTCMonth()===0&&season.getUTCDate()<=10;
  const mascot=<Bottle fill={total?completed/total:0} mood={current?.mood??(Date.now()-rest<1700?'rest':'idle')} animationId={current?.id??'rest:'+rest} winter={winter}/>;
  const caption=current&&<div className="pet-message" data-mood={current.mood} role="status">
    <span className="pet-message-tail" aria-hidden="true"/>
    {current.mood==='overdue'||current.mood==='missed'||current.mood==='reminder'?<Clock3 size={15}/>:
      current.mood==='achievement'||current.mood==='goal'?<Trophy size={15}/>:current.mood==='progress'?<Check size={15}/>:<Bell size={15}/>}
    <p>{current.text}</p>
    {current.destination==='time'?<a className="pet-link" href="/time">Записать часы <ArrowUpRight size={13}/></a>:
      (current.taskId||current.destination)&&<button className="pet-link" type="button" onClick={()=>{
        setOpen(false);
        if(current.taskId)openTask(current.taskId,current.tab);
        else if(current.destination&&current.destination!=='time')openPage(current.destination);
      }}>{current.actionLabel??'Открыть'} <ArrowUpRight size={13}/></button>}
    <button className="pet-icon" type="button" aria-label="Скрыть сообщение питомца" onClick={()=>setReactions(items=>items.slice(1))}><X size={15}/></button>
  </div>;
  const daily=progress.daily;
  if(obstructed)return null;
  return <aside ref={corner} className="pet-corner" data-mobile={mobile||undefined} aria-label="ПЭТя">
   {open?<section className="pet-progress-panel" id={panelId} aria-labelledby={panelId+'-title'}>
      <div className="pet-plan">
        <div className="pet-title"><h2 id={panelId+'-title'}>План на сегодня</h2>
         <button ref={closeButton} type="button" className="pet-icon" aria-label="Закрыть прогресс питомца" onClick={()=>{
          setOpen(false);trigger.current?.focus({preventScroll:true});
         }}><X size={18}/></button>
        </div>
        <div className="pet-progress">
          {total>0&&<strong>{completed} <small>из {total}</small></strong>}
          <span>{statusText}</span>
        </div>
        {total>0&&<progress className="pet-meter" value={completed} max={total} aria-label="Личный план на сегодня"/>}
        <div className="pet-actions">
          {next&&<button className="pet-link pet-next" type="button" onClick={()=>{setOpen(false);openTask(next.id);}} title={next.title}>
            <span>{next.title}</span><ArrowUpRight size={14}/>
          </button>}
          <button type="button" className="pet-link" onClick={()=>{setOpen(false);openPage('calendar');}}>
            <CalendarDays size={15}/>{total?'Календарь':'Запланировать задачи'}
          </button>
        </div>
      </div>
    {caption}
    {daily&&<section className="pet-daily" aria-label="Дневные цели и серии">
      <div className="pet-title"><h3>Дневные цели</h3><span><strong>{daily.score}</strong> баллов{daily.scoreToday>0&&` · +${daily.scoreToday} сегодня`}</span></div>
      <div className="pet-streaks">
        <span><Flame size={15}/> Все цели <strong>{daily.fullStreak}</strong> · рекорд {daily.bestFull}</span>
        <span><Flame size={15}/> Утренние просрочки <strong>{daily.overdueStreak}</strong> · рекорд {daily.bestOverdue}</span>
      </div>
      {daily.cutoff&&<p className="pet-cutoff">Сдача и завершение задач из утреннего списка засчитываются до {clock.format(new Date(daily.cutoff))} МСК.</p>}
      <ul className="pet-daily-list">
        {daily.goals.map(goal=><li key={goal.id} data-state={goal.state}>
          <span>{goal.id!=='hours'?petDailyGoals[goal.id]:
            progress.hoursDestination==='calendar'?<button className="pet-link" type="button" onClick={()=>{setOpen(false);openPage('calendar');}}>{petDailyGoals.hours}</button>:
              progress.hoursDestination==='time'?<a className="pet-link" href="/time">{petDailyGoals.hours}</a>:petDailyGoals.hours}</span>
          <small>{goal.state==='skipped'?'В утреннем списке пусто':`${goal.count}/${goal.target}${goal.state==='missed'?' · время вышло':goal.state==='done'?' · готово':''}`}</small>
        </li>)}
      </ul>
      {daily.cutoff&&<p className="pet-cutoff">Дневная цель даёт 10 баллов, полный день — ещё 20. Выходные сохраняют серию.</p>}
    </section>}
    <details className="pet-achievements">
      <summary><Trophy size={16}/> Достижения · {achieved.length} из {achievementKeys.length}</summary>
      <ul>{achievementKeys.map(key=>{
        const item=petAchievements[key],info=progress.achievements[key];
        return <li key={key} data-earned={!!info?.earnedAt}>
          <span className="pet-medal">{info?.earnedAt?<Check size={16}/>:<Trophy size={16}/>}</span>
          <div><h3>{item.title}</h3><p>{item.description}</p></div>
          <small>{info?.earnedAt?badgeDate.format(new Date(info.earnedAt)):`${info?.count??0} из ${item.target}`}</small>
        </li>;
      })}</ul>
    </details>
   </section>:caption}
   <button ref={trigger} type="button" className="pet-corner-button" title={'ПЭТя · '+statusText} aria-label="ПЭТя и достижения"
    aria-expanded={open} aria-controls={open?panelId:undefined} onClick={()=>setOpen(!open)}>
     {mascot}
     <span>{total?`${completed}/${total}`:'Мой план'}</span>
   </button>
  </aside>;
}
