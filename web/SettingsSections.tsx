import {useEffect,useId,useRef,useState,type ReactNode,type KeyboardEvent} from 'react';
import {BookOpen,ChevronRight,Search,Settings2,UserRound,UsersRound,Workflow,X} from 'lucide-react';
import {useRememberedFilter} from './remembered-filter.js';
import {HelpHint} from './HelpHint.js';

export type SettingsSection={id:string;label:string;content:ReactNode};
const groups=[
 {name:'Личные',icon:UserRound,ids:['account','notices','telegram','appearance']},
 {name:'Команда',icon:UsersRound,ids:['staff','registrations','creator-views','pet-gifts']},
 {name:'Процессы',icon:Workflow,ids:['rules','automation']},
 {name:'Система',icon:Settings2,ids:['owner-controls','bitrix-exchange','system']},
 {name:'Материалы',icon:BookOpen,ids:['project-documents','training','owner-work-log']},
];
const hints:Record<string,string>={
 'pet-gifts':'Подарить сотруднику скины ПЭТи без выполнения заданий или отменить подарок.',
 account:'Логин и пароль для входа с компьютера или телефона.',
 notices:'Выберите, о каких событиях сообщать в Telegram и на устройствах. Здесь же включаются push и звук.',
 telegram:'Подключение бота и привязка аккаунта Telegram. Какие сообщения получать, выберите в «Уведомлениях».',
 appearance:'Светлая или тёмная тема, цвет кнопок и фон рабочего пространства.',
 staff:'Найдите сотрудника, измените его роль или настройте вход и контроль сроков.',
 registrations:'Проверьте заявки на доступ и подключите новых сотрудников к системе.',
 'creator-views':'Кому разрешено смотреть задачи выбранного постановщика.',
 rules:'Проверки задач, напоминания, этапы согласования и руководители подразделений.',
 automation:'Когда формировать и кому отправлять регулярные отчёты.',
 'owner-controls':'Возможности для всей компании и отдельных сотрудников. Голосовые, совещания, аналитика и отмена действий.',
 'bitrix-exchange':'Очередь синхронизации, последние операции и причины ошибок обмена с Битрикс24.',
 system:'Состояние сервисов, подключений и архива Битрикс24.',
 'project-documents':'Документация проекта и карты процессов для скачивания.',
 training:'Памятки и инструкции для обучения сотрудников.',
 'owner-work-log':'Таблица Excel с историей изменений и отметками о проверке.'
};
const normalize=(text:string)=>text.trim().toLowerCase().replaceAll('ё','е').replace(/телег(рам)?/g,'telegram').replaceAll('битрикс','bitrix');

export function SettingsSections({userId,items,initial='rules',initialSelection}:{userId:string;items:SettingsSection[];initial?:string;initialSelection?:string}){
 const [stored,setStored]=useRememberedFilter(userId,'settings.section',initial);
 const [selected,setSelected]=useState(initialSelection);
 const [search,setSearch]=useState('');
 const current=selected||stored;
 const active=items.some(item=>item.id===current)?current:items[0]?.id;
 const [visited,setVisited]=useState(()=>new Set([active]));
 const prefix=useId(),buttons=useRef<(HTMLButtonElement|null)[]>([]);
 const menu=groups.map(group=>({...group,items:group.ids.flatMap(id=>items.filter(item=>item.id===id))})).filter(group=>group.items.length);
 const group=menu.find(entry=>entry.ids.includes(active))??menu[0];
 function select(id:string){
  setSearch('');setSelected(id);setStored(id);setVisited(old=>new Set([...old,id]));
 }
 useEffect(()=>{
  function receive(event:Event){
   const id=(event as CustomEvent<string>).detail;
   if(items.some(item=>item.id===id)){select(id);window.scrollTo(0,0);}
  }
  window.addEventListener('ruspet-settings-select',receive);
  return()=>window.removeEventListener('ruspet-settings-select',receive);
 },[items]);
 if(!group)return null;
 const matches=menu.flatMap(entry=>entry.items.filter(item=>{
  const haystack=normalize([entry.name,item.label,hints[item.id]].join(' '));
  return normalize(search).split(/\s+/).every(word=>haystack.includes(word));
 }));
 function navigate(event:KeyboardEvent,index:number){
  const count=group.items.length;
  let next=index;
  if(event.key==='ArrowRight')next=(index+1)%count;else if(event.key==='ArrowLeft')next=(index+count-1)%count;
  else if(event.key==='Home')next=0;else if(event.key==='End')next=count-1;else return;
  event.preventDefault();select(group.items[next].id);buttons.current[next]?.focus();
 }
 return <div className="settings-sections">
  <div className="settings-navigation panel">
   <div className="settings-topline">
    {menu.length>1&&<nav aria-label="Группы настроек">{menu.map(entry=>
     <button type="button" key={entry.name} aria-pressed={group===entry} onClick={()=>select(entry===group?active:entry.items[0].id)}>
      <entry.icon size={16}/>{entry.name}
     </button>)}</nav>}
    <div className="settings-find">
     <Search size={16}/>
     <input type="search" value={search} aria-label="Поиск по настройкам" placeholder="Найти настройку"
      onChange={event=>setSearch(event.target.value)} onKeyDown={event=>{
       if(event.key==='Escape'){event.stopPropagation();setSearch('');}
       if(event.key==='Enter'&&search.trim()&&matches[0])select(matches[0].id);
      }}/>
     {search&&<button type="button" aria-label="Очистить поиск" onClick={()=>setSearch('')}><X size={15}/></button>}
    </div>
   </div>
   {search.trim()?<div className="settings-results">
    {matches.map(item=><button type="button" key={item.id} onClick={()=>select(item.id)}>
     <span><strong>{item.label}</strong><small>{hints[item.id]}</small></span><ChevronRight size={16}/>
    </button>)}
    {!matches.length&&<p role="status">Ничего не найдено. Попробуйте другое слово.</p>}
   </div>:<div className="settings-subnav">
    <div role="tablist" aria-label="Разделы настроек">{group.items.map((item,index)=>
     <button type="button" key={item.id} ref={element=>{buttons.current[index]=element;}}
      id={prefix+'-tab-'+item.id} role="tab" aria-selected={item.id===active} aria-controls={prefix+'-panel-'+item.id}
      tabIndex={item.id===active?0:-1} onClick={()=>select(item.id)} onKeyDown={e=>navigate(e,index)}>{item.label}</button>
    )}</div>
    <HelpHint key={active} text={hints[active]}/>
   </div>}
  </div>
  {items.map(item=><section key={item.id} id={prefix+'-panel-'+item.id} role="tabpanel" aria-label={item.label}
   hidden={item.id!==active||!!search.trim()} className="settings-section">{visited.has(item.id)||item.id===active?item.content:null}</section>)}
 </div>;
}
