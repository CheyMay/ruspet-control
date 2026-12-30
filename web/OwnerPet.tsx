import {ArrowUpRight,Bell,CalendarClock,CalendarDays,Check,ClipboardCheck,Clock3,Flame,Trophy,X} from 'lucide-react';
import {useEffect,useId,useRef,useState} from 'react';
import {petAchievements,petDailyGoals,petHoliday,type OwnerPetProgress,type PetAchievement} from '../shared/owner-pet.js';
import {isMoscowWeekend,weekendNoticeRelease,weekendNoticeWindow} from '../shared/notification-time.js';
import type {Notification} from '../shared/types.js';
import type {WorkQueue,WorkTask} from '../shared/work-queue.js';
import {PetAvatar} from './PetAvatar.js';
import {PetWardrobe,usePetPreferences} from './PetWardrobe.js';
import {usePetPosition} from './usePetPosition.js';
import {fridayRest,petWork,workMotion,type PetMotion} from './pet-work.js';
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
  work:WorkQueue;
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

export function OwnerPet({userId,progress,notices,work,mobile,obstructed,openTask,openPage}:Props){
  const {overdue}=work;
  const {approvals,unplanned,assignments,waiting}=petWork(work,progress.unplannedIds);
  const preferences=usePetPreferences(userId,progress.workStats,petHoliday(progress.day),progress.grantedSkins);
  const position=usePetPosition(userId,!!mobile,!!obstructed);
  const {corner,trigger}=position;
  const [wardrobe,setWardrobe]=useState(false);
  const [reactions,setReactions]=useState<Reaction[]>([]);
  const [open,setOpen]=useState(false);
  const panelId=useId(),closeButton=useRef<HTMLButtonElement>(null);
  const [burst,setBurst]=useState<{motion:PetMotion;at:number}>();
  const lastBurst=useRef(0);
  const greeting=useRef(0);
  function greet(){
    const choices:PetMotion[]=['wave','wink','polish','stretch','coffee','peek','celebrate'];
    const now=Date.now();
    lastBurst.current=now;
    setBurst({motion:choices[greeting.current++%choices.length],at:now});
  }
  useEffect(()=>{
    function showWardrobe(){if(!obstructed){setOpen(true);setWardrobe(true);greet();}}
    window.addEventListener('ruspet-pet-wardrobe',showWardrobe);
    return()=>window.removeEventListener('ruspet-pet-wardrobe',showWardrobe);
  },[obstructed]);
  const lastSpeech=useRef(0);
  const [speechId,setSpeechId]=useState<string>();
  function react(motion:PetMotion){
    const now=Date.now();
    if(document.hidden||now-lastBurst.current<1600)return;
    lastBurst.current=now;
    setBurst({motion,at:now});
  }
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
  const restful=!remaining&&!late.length&&!work.today.length&&!work.next.length&&!assignments.length&&!approvals.length;
  const chilling=restful&&fridayRest(new Date());
  const pose=chilling?'chill':workMotion(late.length,unplanned.length,approvals.length);
  const scene=useRef(0),surprise=useRef(0),nextSurprise=useRef(14);
  useEffect(()=>{
    if(obstructed||preferences.quiet||open||chilling||mobile)return;
    const timer=window.setInterval(()=>{
      if(document.hidden||live.current.current||nudged.current||Date.now()-lastBurst.current<12000)return;
      const options:PetMotion[]=late.length||unplanned.length?['desk','peek','polish']:['coffee','polish','peek'];
      // Only count unobstructed scenes. Keep the existing timer and reduced-motion behaviour.
      if(++scene.current>=nextSurprise.current){
        nextSurprise.current=scene.current+14+Math.floor(Math.random()*14);
        react(surprise.current++%2?'bubbles':'caps');
      }else react(options[(scene.current-1)%options.length]);
    },47000);
    return()=>window.clearInterval(timer);
  },[obstructed,preferences.quiet,open,chilling,mobile,late.length,unplanned.length]);
  const counts=useRef({decisions:approvals.length,missing:unplanned.length,newTasks:assignments.length,pose});
  useEffect(()=>{
    const previousCounts=counts.current;
    counts.current={decisions:approvals.length,missing:unplanned.length,newTasks:assignments.length,pose};
    if(obstructed||isMoscowWeekend(new Date()))return;
    if(approvals.length>previousCounts.decisions)react('stamp');
    else if(assignments.length>previousCounts.newTasks)react('mail');
    else if(previousCounts.decisions&&!approvals.length)react('nod');
    else if(previousCounts.missing&&!unplanned.length)react('celebrate');
    else if(previousCounts.pose!==pose)react(pose);
  },[approvals.length,assignments.length,unplanned.length,pose,obstructed]);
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
    const update=()=>{
      if(nudged.current&&!live.current.obstructed)react('stretch');
      lastActivity.current=Date.now();
      nudged.current=false;
    };
    const pauseOnReturn=()=>{if(document.visibilityState==='visible')update();};
    window.addEventListener('pointerdown',update,{passive:true});
    window.addEventListener('keydown',update);
    document.addEventListener('visibilitychange',pauseOnReturn);
    const timer=window.setInterval(()=>{
      const latest=live.current;
      if(document.visibilityState!=='visible'||latest.obstructed||latest.current)return;
      if(isMoscowWeekend(new Date())||Date.now()-lastActivity.current<300000||nudged.current)return;
      react('sleep');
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
    const motion:Record<Reaction['mood'],PetMotion>={
      goal:'celebrate',achievement:'celebrate',notice:'mail',important:'mail',overdue:pose,missed:'sigh',reminder:'clock',progress:'nod',
    };
    react(motion[current.mood]);
    if(!document.hidden&&Date.now()-lastSpeech.current>=60000){
      lastSpeech.current=Date.now();
      setSpeechId(current.id);
    }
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
  const mascot=<PetAvatar animate skin={preferences.skin} fill={total?completed/total:0} motion={pose}
    burst={burst&&Date.now()-burst.at<1700?burst.motion:undefined} motionKey={String(burst?.at)}
    quiet={preferences.quiet} winter={preferences.holiday&&preferences.skin.id==='water'}/>;
  const issues=[
    {key:'decisions',label:'Ждут моего решения',rows:approvals},
    {key:'late',label:'Просрочено',rows:late},
    {key:'new',label:'Новые задачи',rows:assignments},
    {key:'plan',label:'Без плана',rows:unplanned},
    {key:'waiting',label:'Жду решения коллег',rows:waiting}
  ].filter(group=>group.rows.length);
  const firstAction=issues.find(group=>group.key!=='waiting');
  const hint=['ПЭТя',statusText,...issues.map(group=>group.label+' · '+group.rows.length)].join(' · ');
  const caption=current&&<div className="pet-message" data-mood={current.mood} role="status" style={open?undefined:position.floatingStyle}>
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
  return <aside ref={corner} className="pet-corner" data-mobile={mobile||undefined} data-docked={position.docked||undefined} aria-label="ПЭТя">
   {open?<section className="pet-progress-panel" style={position.floatingStyle} id={panelId} aria-label="ПЭТя">
        <div className="pet-title">
          <div className="pet-tabs" onClick={event=>event.currentTarget.closest('.pet-progress-panel')?.scrollTo({top:0})}>
            <button type="button" aria-pressed={!wardrobe} onClick={()=>setWardrobe(false)}>Сегодня</button>
            <button type="button" aria-pressed={wardrobe} onClick={()=>setWardrobe(true)}>Гардероб</button>
          </div>
         <button ref={closeButton} type="button" className="pet-icon" aria-label="Закрыть прогресс питомца" onClick={()=>{
          setOpen(false);trigger.current?.focus({preventScroll:true});
         }}><X size={18}/></button>
        </div>
    {wardrobe?<PetWardrobe preferences={preferences} reset={position.reset}/>:<>
      <div className="pet-plan">
        {firstAction?<button type="button" className="pet-link pet-shortcut" onClick={()=>{
          const first=firstAction.rows[0];
          setOpen(false);
          openTask(first.task.id,['plan','new'].includes(firstAction.key)?'plan':first.tab);
        }}><span>{({decisions:'Перейти к решению',new:'Ознакомиться с задачей',plan:'Выбрать день',late:'Разобрать просрочку'} as Record<string,string>)[firstAction.key]}
          <small>{firstAction.rows[0].task.title}</small></span><ArrowUpRight size={16}/></button>:
          chilling&&<strong>На сегодня всё. Я в шезлонге!</strong>}
        <div className="pet-issues">{issues.map(group=><details key={group.key}>
          <summary>{group.label}<strong>{group.rows.length}</strong></summary>
          {group.rows.map(row=><button type="button" key={row.task.id} className="pet-link" onClick={()=>{
            setOpen(false);
            openTask(row.task.id,group.key==='plan'||group.key==='new'?'plan':row.tab);
          }}>{row.task.title}</button>)}
        </details>)}</div>
        <div className="pet-progress">
          {total>0&&<strong>{completed} <small>из {total}</small></strong>}
          <span>{statusText}</span>
        </div>
        {total>0&&<progress className="pet-meter" value={completed} max={total} aria-label="Личный план на сегодня"/>}
        <div className="pet-actions">
          {next&&firstAction?.rows[0].task.id!==next.id&&<button className="pet-link pet-next" type="button" onClick={()=>{setOpen(false);openTask(next.id);}} title={next.title}>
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
    </>}
   </section>:!preferences.hideBubbles&&current?.id===speechId&&caption}
   <button ref={trigger} type="button" className="pet-corner-button" title={hint+' · Перетащите или двигайте стрелками'} aria-label={hint}
    {...position.handlers} onKeyDown={event=>{if(position.moveWithKeys(event.key))event.preventDefault();}}
    aria-expanded={open} aria-controls={open?panelId:undefined} onClick={event=>{
      if(event.detail&&position.wasDragged())return;
      greet();
      setWardrobe(false);
      setOpen(!open);
    }}>
     {mascot}
     {!!approvals.length&&<span className="pet-count decisions"><ClipboardCheck size={12}/>{approvals.length}</span>}
     {!!late.length&&<span className="pet-count overdue"><Clock3 size={12}/>{late.length}</span>}
     {!!unplanned.length&&<span className="pet-count unplanned"><CalendarClock size={12}/>{unplanned.length}</span>}
     <span>{total?`${completed}/${total}`:'ПЭТя'}</span>
   </button>
  </aside>;
}
