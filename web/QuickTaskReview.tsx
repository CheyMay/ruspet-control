import {QuickReviewBatch,type BatchMode} from './QuickReviewBatch.js';
import {canAcceptCurrentResult} from '../shared/actions.js';
import {ArrowLeft,Bookmark,RotateCcw} from 'lucide-react';
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {businessDay} from '../shared/queues.js';
import {reviewIsDue,quickReviewLabels,type QuickReviewItem,type QuickReviewKind} from '../shared/quick-review.js';
import type {Approval,TaskDetail,User} from '../shared/types.js';
import {api} from './api.js';
import './quick-review.css';

type Props={
 items:QuickReviewItem[];
 until?:Record<string,string>;
 storageKey:string;
 bulk?:{actor:User;approvals:Approval[];planning?:boolean;refresh:()=>void};
 refreshKey:string;
 busy:boolean;
 dedicated?:boolean;
 close:()=>void;
 clearError:()=>void;
 render:(item:QuickReviewItem,detail:TaskDetail,done:()=>void,lock:(value:boolean)=>void)=>ReactNode;
};

type ReviewPosition={filter:QuickReviewKind|'all';currentKey?:string};
function savedPosition(key:string):ReviewPosition{
 try{
  const saved=JSON.parse(sessionStorage.getItem(key)??'null');
  if(saved)return {
   filter:Object.hasOwn(quickReviewLabels,saved.filter)?saved.filter:'all',
   currentKey:typeof saved.currentKey==='string'?saved.currentKey:undefined,
  };
 }catch{/* Storage can be disabled. */}
 return {filter:'all'};
}

export function QuickTaskReview({items,until,storageKey,refreshKey,busy,dedicated=false,close,clearError,render,bulk}:Props){
 const key='ruspet:quick-review:'+storageKey;
 const [saved]=useState<ReviewPosition>(()=>dedicated?{filter:'all'}:savedPosition(key));
 const [filter,setFilter]=useState(saved.filter);
 const [currentKey,setCurrentKey]=useState(saved.currentKey);
 const [skipped,setSkipped]=useState<string[]>([]);
 const [finished,setFinished]=useState<string[]>([]);
 const [local,setLocal]=useState<Record<string,{version:number;until:string}>>({});
 const [showLater,setShowLater]=useState(false);
 const [saving,setSaving]=useState(false),[error,setError]=useState('');
 const [locked,setLocked]=useState(false);
 const [batch,setBatch]=useState<BatchMode|null>(null);
 const available=items.filter(item=>!finished.includes(item.key));
 const today=businessDay(refreshKey);
 const dates={...until};
 for(const item of available)if(local[item.key]?.version===item.task.version&&!dates[item.key])dates[item.key]=local[item.key].until;
 const due=(item:QuickReviewItem)=>reviewIsDue(item,dates,today);
 const deferred=(item:QuickReviewItem)=>!!dates[item.key]&&!due(item);
 const order=new Map(skipped.map((key,i)=>[key,i+1]));
 const later=available.filter(deferred).length;
 const viewingLater=showLater&&later>0;
 const remaining=available.filter(item=>viewingLater===deferred(item)).sort((a,b)=>
  (order.get(a.key)??0)-(order.get(b.key)??0)||Number(due(b))-Number(due(a)));
 const mainQueue=remaining.filter(item=>item.kind!=='dueToday');
 const filtered=filter==='all'?mainQueue:remaining.filter(item=>item.kind===filter);
 const current=filtered.find(item=>item.key===currentKey&&(!due(filtered[0])||due(item)))??filtered[0];
 async function defer(item:QuickReviewItem){
  clearError();setError('');setSaving(true);
  try{
   const {until}=await api<{until:string}>('/tasks/'+encodeURIComponent(item.task.id)+'/defer-review','POST',{key:item.key,version:item.task.version});
   setLocal(previous=>({...previous,[item.key]:{until,version:item.task.version}}));
   setShowLater(false);setCurrentKey(undefined);bulk?.refresh();
  }catch(e){setError((e as Error).message);}
  finally{setSaving(false);}
 }
 const kinds=(Object.keys(quickReviewLabels) as QuickReviewKind[]).filter(kind=>available.some(item=>item.kind===kind)||filter===kind);
 const disabled=busy||locked||saving;
 const approvalFor=(item:QuickReviewItem)=>bulk?.approvals.find(approval=>approval.id===item.approvalId);
 const planItems=bulk?.planning?filtered.filter(item=>['unplanned','replan','assignment'].includes(item.kind)&&!item.task.fixed_start):[];
 const reviewItems=bulk?filtered.filter(item=>item.kind==='review'&&canAcceptCurrentResult(bulk.actor,item.task,approvalFor(item))):[];
 const cardStart=useRef<HTMLDivElement>(null);
 useEffect(()=>{setCurrentKey(current?.key);},[current?.key]);
 useEffect(()=>{if(!later)setShowLater(false);},[later]);
 useEffect(()=>{
  if(dedicated)return;
  try{sessionStorage.setItem(key,JSON.stringify({filter,currentKey:current?.key}));}catch{/* Storage can be disabled. */}
 },[key,filter,current?.key,dedicated]);
 useLayoutEffect(()=>{
  const el=cardStart.current;
  el?.focus({preventScroll:true});
  if(el&&el.getBoundingClientRect().top<0)el.scrollIntoView({block:'start'});
 },[current?.key]);

 return <section className="quick-review" aria-label="Быстрый разбор задач">
  <div className="quick-review-bar">
   <button type="button" className="button secondary" onClick={close} disabled={disabled}><ArrowLeft size={17}/>К списку</button>
   <p role="status">{filtered.length?(viewingLater?'Отложено ':'Осталось ')+filtered.length:'Очередь разобрана'}{!viewingLater&&later>0&&' · отложено '+later}</p>
   {later>0&&<button type="button" className="text-button" disabled={disabled} onClick={()=>{clearError();setBatch(null);setShowLater(!viewingLater);setFilter('all');setCurrentKey(undefined);}}>
    <RotateCcw size={15}/>{viewingLater?'К текущим задачам':'Вернуться к отложенным'}
   </button>}
  </div>
  {error&&<p className="alert error" role="alert">{error}</p>}
  {!dedicated&&(kinds.length>1||kinds.includes('dueToday'))&&<div className="quick-review-tabs" role="group" aria-label="Тип задачи">
   <button type="button" className={'button '+(filter==='all'?'primary':'secondary')} aria-pressed={filter==='all'} disabled={disabled}
    onClick={()=>{clearError();setBatch(null);setFilter('all');}}>Основная очередь · {mainQueue.length}</button>
   {kinds.map(kind=><button type="button" key={kind} className={'button '+(filter===kind?'primary':'secondary')} aria-pressed={filter===kind}
    disabled={disabled} onClick={()=>{clearError();setBatch(null);setFilter(kind);setCurrentKey(undefined);}}>
    {quickReviewLabels[kind]} · {remaining.filter(item=>item.kind===kind).length}
   </button>)}
  </div>}
  {!batch&&(planItems.length>0||reviewItems.length>0)&&<div className="calendar-actions">
   {!!planItems.length&&<button type="button" className="button secondary" disabled={disabled} onClick={()=>{clearError();setBatch('plan');}}>Массовое планирование</button>}
   {!!reviewItems.length&&<button type="button" className="button secondary" disabled={disabled} onClick={()=>{clearError();setBatch('accept');}}>Массовая приёмка</button>}
  </div>}
  {batch&&bulk?<QuickReviewBatch key={batch+':'+filter} mode={batch} items={batch==='plan'?planItems:reviewItems}
   approvalFor={approvalFor} close={()=>setBatch(null)} lock={setLocked}
   saved={keys=>{setFinished(previous=>[...previous,...keys]);bulk.refresh();}}/>:
  <div ref={cardStart} tabIndex={-1} className="quick-review-focus">
   {current?<article key={current.key} className="panel quick-review-card" aria-label={current.task.title}>
    <header className="quick-review-card-top">
     <span>{quickReviewLabels[current.kind]}</span>
     {due(current)?<strong className="quick-review-due">Пора вернуться к задаче</strong>:
      deferred(current)?<span>Отложено до {dates[current.key].split('-').reverse().join('.')}</span>:
      current.task.deadline&&businessDay(current.task.deadline)<=today?<strong className="red-text">Крайний срок сегодня или прошёл</strong>:
      <button type="button" className="button secondary" disabled={disabled} onClick={()=>void defer(current)}>
       <Bookmark size={16}/>На потом · до двух дней
      </button>}
     {filtered.length>1&&<button type="button" className="button secondary" disabled={disabled}
      onClick={()=>{clearError();setError('');setSkipped(keys=>[...keys.filter(key=>key!==current.key),current.key]);setCurrentKey(undefined);}}>
      К следующей
     </button>}
    </header>
    <QuickTaskDetails item={current} refreshKey={refreshKey} render={render} lock={setLocked}
     done={()=>setFinished(items=>[...items,current.key])}/>
   </article>:<div className="panel quick-review-empty">
    <h2>{remaining.length?'В этой очереди задач больше нет':later?'Остались отложенные задачи':'Здесь пока нет задач для разбора'}</h2>
    {remaining.length>0&&<button type="button" className="button secondary" onClick={()=>setFilter('all')}>К остальным задачам</button>}
   </div>}
  </div>}
 </section>;
}

function QuickTaskDetails({item,refreshKey,render,done,lock}:Pick<Props,'render'|'refreshKey'>&{
 item:QuickReviewItem;done:()=>void;lock:(value:boolean)=>void;
}){
 const [detail,setDetail]=useState<TaskDetail>();
 const [attempt,setAttempt]=useState(0),[failure,setFailure]=useState('');
 const id=item.task.id;
 useEffect(()=>{
  let live=true;
  setFailure('');
  void api<TaskDetail>('/tasks/'+encodeURIComponent(id),'GET',undefined,{timeout:10000})
   .then(value=>{if(live)setDetail(value);}).catch(error=>{if(live)setFailure(error.message);});
  return()=>{live=false;};
 },[id,refreshKey,attempt]);
 if(failure)return <div className="quick-review-pending" role="alert">
  <h2>{item.task.title}</h2><p>{failure}</p>
  <button type="button" className="button secondary" onClick={()=>setAttempt(value=>value+1)}>Повторить загрузку</button>
 </div>;
 if(!detail||detail.task.version<item.task.version)return <div className="quick-review-pending" role="status">
  <h2>{item.task.title}</h2><p>Загружаем данные задачи…</p>
 </div>;
 return render(item,detail,done,lock);
}
