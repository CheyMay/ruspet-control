import {ArrowLeft,Bookmark,RotateCcw} from 'lucide-react';
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {quickReviewLabels,type QuickReviewItem,type QuickReviewKind} from '../shared/quick-review.js';
import type {TaskDetail} from '../shared/types.js';
import {api} from './api.js';
import './quick-review.css';

type Props={
 items:QuickReviewItem[];
 refreshKey:string;
 busy:boolean;
 close:()=>void;
 clearError:()=>void;
 render:(item:QuickReviewItem,detail:TaskDetail,done:()=>void,lock:(value:boolean)=>void)=>ReactNode;
};

export function QuickTaskReview({items,refreshKey,busy,close,clearError,render}:Props){
 const [initialKeys]=useState(()=>new Set(items.map(item=>item.key)));
 const [filter,setFilter]=useState<QuickReviewKind|'all'>('all');
 const [currentKey,setCurrentKey]=useState<string>();
 const [deferred,setDeferred]=useState<string[]>([]),[finished,setFinished]=useState<string[]>([]);
 const [locked,setLocked]=useState(false);
 const available=items.filter(item=>initialKeys.has(item.key)&&!finished.includes(item.key));
 const remaining=available.filter(item=>!deferred.includes(item.key));
 const filtered=filter==='all'?remaining:remaining.filter(item=>item.kind===filter);
 const current=filtered.find(item=>item.key===currentKey)??filtered[0];
 const later=available.filter(item=>deferred.includes(item.key)).length;
 const kinds=(Object.keys(quickReviewLabels) as QuickReviewKind[]).filter(kind=>available.some(item=>item.kind===kind)||filter===kind);
 const disabled=busy||locked;
 const cardStart=useRef<HTMLDivElement>(null);
 useEffect(()=>{setCurrentKey(current?.key);},[current?.key]);
 useLayoutEffect(()=>{
  const el=cardStart.current;
  el?.focus({preventScroll:true});
  if(el&&el.getBoundingClientRect().top<0)el.scrollIntoView({block:'start'});
 },[current?.key]);

 return <section className="quick-review" aria-label="Быстрый разбор задач">
  <div className="quick-review-bar">
   <button type="button" className="button secondary" onClick={close} disabled={disabled}><ArrowLeft size={17}/>К списку</button>
   <p role="status">{remaining.length?'Осталось '+remaining.length:'Очередь разобрана'}{later>0&&' · отложено '+later}</p>
   {later>0&&<button type="button" className="text-button" disabled={disabled} onClick={()=>{clearError();setDeferred([]);setFilter('all');setCurrentKey(undefined);}}>
    <RotateCcw size={15}/>Вернуться к отложенным
   </button>}
  </div>
  {kinds.length>1&&<div className="quick-review-tabs" role="group" aria-label="Тип задачи">
   <button type="button" className={'button '+(filter==='all'?'primary':'secondary')} aria-pressed={filter==='all'} disabled={disabled}
    onClick={()=>{clearError();setFilter('all');}}>Все · {remaining.length}</button>
   {kinds.map(kind=><button type="button" key={kind} className={'button '+(filter===kind?'primary':'secondary')} aria-pressed={filter===kind}
    disabled={disabled} onClick={()=>{clearError();setFilter(kind);setCurrentKey(undefined);}}>
    {quickReviewLabels[kind]} · {remaining.filter(item=>item.kind===kind).length}
   </button>)}
  </div>}
  <div ref={cardStart} tabIndex={-1} className="quick-review-focus">
   {current?<article key={current.key} className="panel quick-review-card" aria-label={current.task.title}>
    <header className="quick-review-card-top">
     <span>{quickReviewLabels[current.kind]}</span>
     <button type="button" className="button secondary" disabled={disabled} onClick={()=>{clearError();setDeferred(items=>[...items,current.key]);}}>
      <Bookmark size={16}/>На потом
     </button>
    </header>
    <QuickTaskDetails item={current} refreshKey={refreshKey} render={render} lock={setLocked}
     done={()=>setFinished(items=>[...items,current.key])}/>
   </article>:<div className="panel quick-review-empty">
    <h2>{remaining.length?'В этой очереди задач больше нет':later?'Остались отложенные задачи':'Здесь пока нет задач для разбора'}</h2>
    {remaining.length>0&&<button type="button" className="button secondary" onClick={()=>setFilter('all')}>К остальным задачам</button>}
   </div>}
  </div>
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
