import {Activity,useEffect,useImperativeHandle,useRef,useState,type ReactNode,type Ref} from 'react';
import {ArrowLeft,ArrowRight,Ellipsis,Maximize2,Minus,PanelRight,Plus,X} from 'lucide-react';
import {taskNumber} from '../shared/task-number.js';
import type {Task,TaskDetail} from '../shared/types.js';
import './task-desk.css';
import {api} from './api.js';
import {useRememberedFilter} from './remembered-filter.js';

// Capture positions only for confirmed writes. Background polling never animates the whole list.
export function taskMotion(){
 if(matchMedia('(prefers-reduced-motion: reduce)').matches||document.hidden)return;
 const capture=()=>new Map([...document.querySelectorAll<HTMLElement>('.kanban-lane [data-quick-id],.task-list-table [data-quick-id]')]
  .map(node=>[node.dataset.quickId!,{node,rect:node.getBoundingClientRect()}] as const)
  .filter(([,item])=>item.rect.bottom>0&&item.rect.top<innerHeight&&item.rect.left<innerWidth&&item.rect.right>0));
 const before=capture(),scroll=window.scrollY;
 if(!before.size)return;
 return ()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
  if(scroll!==window.scrollY)return;
  const after=capture();
  for(const [id,{node,rect}] of after){
   const old=before.get(id);
   if(!old)continue;
   const dx=old.rect.left-rect.left,dy=old.rect.top-rect.top;
   if(!dx&&!dy||Math.abs(dx)>innerWidth||Math.abs(dy)>innerHeight/2)continue;
   node.animate([{translate:dx+'px '+dy+'px',opacity:.72},{translate:'0px 0px',opacity:1}],{duration:195,easing:'ease-out'});
  }
 }));
}

type Parked={id:string;detail:TaskDetail;tab:string;node:ReactNode;scroll:number};
export type ShelfHandle={minimize:()=>void;peek:(id:string)=>Parked|undefined};
export function TaskShelf({ref,children,id,detail,tab,close,open,busy}:{
 ref:Ref<ShelfHandle>;children:ReactNode;id:string|null;detail:TaskDetail|null;tab:string;
 close:()=>void;open:(id:string)=>void;busy:boolean;
}){
 const [items,setItems]=useState<Parked[]>([]);
 const parked=items.filter(item=>item.id!==id);
 useImperativeHandle(ref,()=>({
  peek:key=>items.find(item=>item.id===key),
  minimize(){
   if(!id||!detail||busy)return;
   if(parked.length>=5){window.alert('Уже свёрнуто пять задач. Закройте одну из вкладок внизу.');return;}
   setItems([...parked,{id,detail,tab,node:children,scroll:document.querySelector('.desk-current .drawer-body')?.scrollTop??0}]);
   close();
  }
 }));
 useEffect(()=>{if(id)setItems(old=>old.some(item=>item.id===id)?old.filter(item=>item.id!==id):old);},[id]);
 // Activity keeps uncontrolled inputs and React state, suspending effects in parked cards.
 return <>
  {[...parked.map(p=>({id:p.id,node:p.node})),...(id?[{id,node:children}]:[])].map(item=>
   <div key={item.id} className={item.id===id?'desk-current':'desk-parked'} hidden={item.id!==id}>
    <Activity mode={item.id===id?'visible':'hidden'}>{item.node}</Activity>
   </div>)}
  {!id&&parked.length>0&&<nav aria-label="Свёрнутые задачи" className="task-shelf">
   {parked.map(({id:key,detail:{task}})=><div key={key}>
    <button disabled={busy} title={task.title} onClick={()=>open(key)}>#{taskNumber(task)} · {task.title}</button>
    <button disabled={busy} aria-label={'Закрыть свёрнутую задачу '+taskNumber(task)} onClick={()=>{
     if(window.confirm('Закрыть вкладку? Несохранённые правки могут потеряться.'))setItems(old=>old.filter(item=>item.id!==key));
    }}><X size={14}/></button>
   </div>)}
  </nav>}
 </>;
}

export function DeskButtons({side,focus,change,concentrate,minimize,step,prev,next,disabled}:{
 side:boolean;focus:boolean;change:()=>void;concentrate:()=>void;minimize:()=>void;step:(id:string)=>void;
 prev?:string;next?:string;disabled:boolean;
}){
 const mode=side?'Открывать в окне':'Открывать справа';
 const full=focus?'Выйти из режима концентрации':'Режим концентрации';
 return <div className="desk-buttons">
  {side&&!focus&&<>
   <button type="button" className="icon-button" disabled={!prev||disabled} aria-label="Предыдущая задача" onClick={()=>prev&&step(prev)}><ArrowLeft size={16}/></button>
   <button type="button" className="icon-button" disabled={!next||disabled} aria-label="Следующая задача" onClick={()=>next&&step(next)}><ArrowRight size={16}/></button>
  </>}
  <button type="button" className="icon-button" title="Свернуть задачу" aria-label="Свернуть задачу" disabled={disabled} onClick={minimize}><Minus size={17}/></button>
  <button type="button" className="icon-button desk-side-toggle" aria-pressed={side} title={mode} aria-label={mode} onClick={change}><PanelRight size={17}/></button>
  <button type="button" className="icon-button" aria-pressed={focus} title={full} aria-label={full} onClick={concentrate}><Maximize2 size={16}/></button>
 </div>;
}
export function TaskDots({task}:{task:Task}){
 return <button type="button" className="icon-button task-dots" data-task-menu={task.id}
  title="Действия · удерживайте пробел для просмотра" aria-label={'Действия по задаче '+taskNumber(task)} aria-haspopup="menu"><Ellipsis size={18}/></button>;
}
export function DeskRail({order,selected,change,close,name,urgency,disabled}:{
 order:Task[];selected:string;change:(id:string)=>void;close:()=>void;name:(id:string)=>string;
 urgency:(task:Task)=>'late'|'today'|undefined;disabled:boolean;
}){
 const current=order.findIndex(t=>t.id===selected);
 const [page,setPage]=useState(Math.max(0,Math.floor(current/50)));
 const list=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(current>=0)setPage(Math.floor(current/50));},[current,selected]);
 useEffect(()=>{
  const active=list.current?.querySelector('[aria-current=true]');
  if(active)active.scrollIntoView({block:'nearest'});
  else list.current?.scrollTo(0,0);
 },[selected,page]);
 return <section className="desk-rail" aria-label="Задачи из текущей выборки">
  <header>
   <button type="button" className="text-button" onClick={close} disabled={disabled}><ArrowLeft size={16}/>К списку и фильтрам</button>
   <span>{current>=0?(current+1)+' из '+order.length:'В списке · '+order.length}</span>
  </header>
  <div ref={list}>
   {order.slice(page*50,page*50+50).map(task=><article key={task.id} data-quick-id={task.id} data-urgency={urgency(task)}>
    <button className="task-link" type="button" aria-current={selected===task.id} disabled={disabled} onClick={()=>change(task.id)}>
     <small>#{taskNumber(task)} · {name(task.assignee_id)}</small>
     <strong>{task.title}</strong>
     <time>{task.deadline?new Date(task.deadline).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'medium',timeStyle:'short'})+' МСК':'Без срока'}</time>
    </button>
    <TaskDots task={task}/>
   </article>)}
  </div>
  {order.length>50&&<footer>
   <button type="button" className="text-button" disabled={!page} onClick={()=>setPage(page-1)}>Назад</button>
   {page+1} / {Math.ceil(order.length/50)}
   <button type="button" className="text-button" disabled={(page+1)*50>=order.length} onClick={()=>setPage(page+1)}>Дальше</button>
  </footer>}
 </section>;
}
export function DeskSplit({userId}:{userId:string}){
 const ref=useRef<HTMLDivElement>(null);
 const [width,save]=useRememberedFilter(userId,'desk-width','',true);
 const [live,set]=useState(0);
 const start=useRef({x:0,width:0});
 const value=live||Number(width);
 useEffect(()=>{
  const host=ref.current?.closest<HTMLElement>('.app');
  if(value&&isFinite(value))host?.style.setProperty('--desk-custom',value+'px');
  return ()=>{host?.style.removeProperty('--desk-custom');};
 },[value]);
 const clamp=(n:number)=>Math.round(Math.max(460,Math.min(innerWidth-530,n)));
 return <div ref={ref} className="desk-split" role="separator" aria-orientation="vertical" aria-label="Ширина карточки"
  title="Потяните границу. Двойной щелчок вернёт исходную ширину" tabIndex={0}
  aria-valuenow={clamp(value||innerWidth*.4)} aria-valuemin={460} aria-valuemax={Math.max(460,innerWidth-530)}
  onPointerDown={e=>{
   if(e.button)return;
   start.current={x:e.clientX,width:document.documentElement.clientWidth-e.currentTarget.getBoundingClientRect().left-5};
   e.currentTarget.setPointerCapture(e.pointerId);
  }}
  onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))set(clamp(start.current.width+start.current.x-e.clientX));}}
  onPointerUp={e=>{if(live&&e.currentTarget.hasPointerCapture(e.pointerId))save(String(live));set(0);}}
  onLostPointerCapture={()=>set(0)} onDoubleClick={()=>save('')}
  onKeyDown={e=>{
   if(e.key==='Home'){e.preventDefault();save('');}
   if(e.key==='Escape'){set(0);}
   if(['ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault();save(String(clamp(document.documentElement.clientWidth-e.currentTarget.getBoundingClientRect().left-5+(e.key==='ArrowLeft'?24:-24))));
   }
  }}/>;
}

function LastComment({id}:{id:string}){
 const [text,set]=useState('');
 useEffect(()=>{
  let active=true;
  void api<{comment:string}>('/tasks/'+encodeURIComponent(id)+'/peek','GET',undefined,{timeout:4500})
   .then(r=>{if(active)set(r.comment);}).catch(()=>{});
  return ()=>{active=false;};
 },[id]);
 return text?<p><b>Последний комментарий</b><br/>{text}</p>:null;
}
type Menu={id:string;x:number;y:number;field?:string};
export function DeskTools({tasks,name,result,buttons,compose,active,canSelect,step}:{
 tasks:Map<string,Task>;name:(id:string)=>string;result:(id:string)=>string|undefined;
 buttons:(task:Task,field?:string)=>{label:string;run:()=>void}[];compose:(text:string)=>void;active:boolean;canSelect:boolean;step?:(delta:number)=>void;
}){
 const [menu,setMenu]=useState<Menu>();
 const [peek,setPeek]=useState<string>();
 const [anchor,setAnchor]=useState<number>();
 const [selection,setSelection]=useState<{x:number;y:number;text:string}>();
 const popup=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  let timer:number|undefined;
  const title=(el:EventTarget|null)=>el instanceof Element?el.closest<HTMLElement>('.task-link,.kanban-card-title'):null;
  function hover(e:PointerEvent){
   const el=title(e.target);
   if(!active||!el||el===title(e.relatedTarget)||e.pointerType!=='mouse'||e.buttons||popup.current)return;
   const id=el.closest<HTMLElement>('[data-quick-id]')?.dataset.quickId;
   if(!id||!tasks.has(id))return;
   clearTimeout(timer);
   timer=window.setTimeout(()=>{
    if(!popup.current&&el.matches(':hover')&&!window.getSelection()?.toString()){
     setAnchor(e.clientX);setPeek(id);
    }
   },550);
  }
  function leave(e:PointerEvent){
   if(title(e.target)&&title(e.relatedTarget)!==title(e.target)){clearTimeout(timer);setPeek(undefined);}
  }
  const clear=()=>{clearTimeout(timer);setMenu(undefined);setSelection(undefined);setPeek(undefined);};
  function click(e:MouseEvent){
   if(!active||!(e.target instanceof Element)||e.target.closest('input,textarea,select,[contenteditable=true]'))return;
   const dot=e.target.closest<HTMLElement>('[data-task-menu]');
   const id=dot?.dataset.taskMenu??(e.type==='contextmenu'&&!window.getSelection()?.toString()?e.target.closest<HTMLElement>('[data-quick-id]')?.dataset.quickId:undefined);
   if(!id||!tasks.has(id))return;
   e.preventDefault();clear();
   const rect=dot?.getBoundingClientRect();
   setMenu({id,field:e.target.closest<HTMLElement>('[data-task-field]')?.dataset.taskField,x:rect?.left??e.clientX,y:rect?.bottom??e.clientY});
  }
  function select(e:MouseEvent){
   if(!canSelect||e.button!==0)return;
   const sel=window.getSelection();
   if(!sel||sel.isCollapsed||!sel.rangeCount)return;
   const range=sel.getRangeAt(0),text=sel.toString().trim();
   const root=range.commonAncestorContainer;
   const host=root instanceof Element?root:root.parentElement;
   if(!text||!host?.closest('.discussion-text,.meeting-text,.discussion-note'))return;
   const rect=range.getBoundingClientRect();
   setSelection({x:rect.left,y:rect.top>55?rect.top-45:rect.bottom+5,text});
  }
  function down(e:KeyboardEvent){
   if(e.key==='Escape'&&(popup.current||document.querySelector('.task-peek'))){e.stopPropagation();clear();return;}
   if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.defaultPrevented||!(e.target instanceof Element)||
     e.target.closest('input,textarea,select,[contenteditable=true],[role=combobox],audio,video'))return;
   if(step&&!e.target.closest('.desk-split')&&['ArrowLeft','ArrowRight'].includes(e.key)&&!popup.current&&!e.target.closest('summary,[role=tab],.task-card-more-actions')){
    e.preventDefault();if(!e.repeat)step(e.key==='ArrowRight'?1:-1);return;
   }
   if(!active||e.code!=='Space'||popup.current)return;
   const focused=e.target.closest<HTMLElement>('[data-quick-id]');
   const row=focused??document.querySelector<HTMLElement>('[data-quick-id]:hover');
   if(!row||!focused&&e.target.closest('button,a,summary'))return;
   if(focused&&e.target.closest('button:not(.task-link):not(.task-dots)'))return;
   e.preventDefault();clearTimeout(timer);setAnchor(undefined);setPeek(row.dataset.quickId);
  }
  const up=(e:KeyboardEvent)=>{if(e.code==='Space')setPeek(undefined);};
  const outside=(e:Event)=>{if(!popup.current?.contains(e.target as Node))clear();};
  window.addEventListener('keydown',down,true);window.addEventListener('keyup',up);
  document.addEventListener('pointerover',hover);document.addEventListener('pointerout',leave);
  document.addEventListener('click',click);document.addEventListener('contextmenu',click);document.addEventListener('mouseup',select);
  document.addEventListener('pointerdown',outside,true);window.addEventListener('scroll',outside,true);
  window.addEventListener('blur',clear);
  return ()=>{
   window.removeEventListener('keydown',down,true);window.removeEventListener('keyup',up);
   clearTimeout(timer);document.removeEventListener('pointerover',hover);document.removeEventListener('pointerout',leave);
   document.removeEventListener('click',click);document.removeEventListener('contextmenu',click);document.removeEventListener('mouseup',select);
   document.removeEventListener('pointerdown',outside,true);window.removeEventListener('scroll',outside,true);window.removeEventListener('blur',clear);
  };
 },[active,canSelect,tasks,step]);
 useEffect(()=>{if(menu)popup.current?.querySelector('button')?.focus({preventScroll:true});},[menu]);
 const item=menu&&tasks.get(menu.id),task=peek&&tasks.get(peek);
 return <>
  {active&&menu&&item&&<div ref={popup} className="desk-pop" role="menu" style={{left:Math.max(8,Math.min(innerWidth-265,menu.x)),top:Math.max(8,Math.min(innerHeight-342,menu.y+4))}}>
   <small>Задача #{taskNumber(item)}</small>
   {buttons(item,menu.field).map(({label,run})=><button type="button" role="menuitem" key={label} onClick={()=>{setMenu(undefined);run();}}>{label}</button>)}
  </div>}
  {canSelect&&selection&&<div className="desk-quote" ref={popup} style={{top:selection.y,left:Math.min(innerWidth-208,selection.x)}}>
   <button type="button" className="button primary" onMouseDown={e=>e.preventDefault()} onClick={()=>{
    if(selection.text.length>10000){window.alert('Выделите фрагмент до 10 000 символов, чтобы он целиком поместился в задачу.');return;}
    setSelection(undefined);window.getSelection()?.removeAllRanges();compose(selection.text);
   }}><Plus size={16}/>Создать задачу</button>
  </div>}
  {active&&task&&<aside className="task-peek" role="status" style={anchor===undefined?undefined:{left:anchor<innerWidth/2?'74%':'26%',width:'46vw',top:'50%'}}>
   <small>#{taskNumber(task)} · {task.deadline?new Date(task.deadline).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'medium',timeStyle:'short'})+' МСК':'Без срока'}</small>
   <h3>{task.title}</h3>
   <div>Исполнитель · {name(task.assignee_id)}</div><div>Постановщик · {name(task.creator_id)}</div>
   {!!task.client_names?.length&&<div>Клиент · {task.client_names.join(', ')}</div>}
   {task.description&&<p>{task.description}</p>}{result(task.id)&&<p><b>Последний результат</b><br/>{result(task.id)}</p>}
   {canSelect&&<LastComment key={task.id} id={task.id}/>}
  </aside>}
 </>;
}
