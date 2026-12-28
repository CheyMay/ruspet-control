import {GripVertical} from 'lucide-react';
import {useEffect,useRef,type PointerEvent,type ReactNode} from 'react';

// Only the visible slots move. A weekly block and hidden columns keep their positions.
export function reorder<T extends string>(all:readonly T[],visible:readonly T[],from:T,to:T){
 const a=visible.indexOf(from),b=visible.indexOf(to);
 if(a<0||b<0||a===b)return [...all];
 const moved=[...visible];
 moved.splice(b,0,...moved.splice(a,1));
 const selected=new Set(visible);
 let i=0;
 return all.map(id=>selected.has(id)?moved[i++]:id);
}

type Gesture={move:(dx:number,dy:number)=>void;end:(commit:boolean)=>void};
function useGesture(start:(el:HTMLElement,x:number,y:number)=>Gesture){
 const cancel=useRef<(()=>void)|null>(null);
 useEffect(()=>()=>cancel.current?.(),[]);
 return (event:PointerEvent<HTMLElement>)=>{
  if(!event.isPrimary||event.button!==0||cancel.current)return;
  event.preventDefault();
  event.stopPropagation();
  const el=(event.target as Element).closest<HTMLElement>('.task-column-sort')??event.currentTarget;
  const id=event.pointerId,x=event.clientX,y=event.clientY;
  el.setPointerCapture(id);
  const gesture=start(el,x,y);
  const move=(e:globalThis.PointerEvent)=>{if(e.pointerId===id)gesture.move(e.clientX-x,e.clientY-y);};
  const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();abort();}};
  const abort=()=>finish(false);
  const up=(e:globalThis.PointerEvent)=>{if(e.pointerId===id){move(e);finish(true);}};
  function finish(ok:boolean){
   if(!cancel.current)return;
   cancel.current=null;
   el.removeEventListener('pointermove',move);
   el.removeEventListener('pointerup',up);
   el.removeEventListener('lostpointercapture',abort);
   el.removeEventListener('pointercancel',abort);
   window.removeEventListener('keydown',escape,true);
   window.removeEventListener('blur',abort);
   if(el.hasPointerCapture(id))el.releasePointerCapture(id);
   gesture.end(ok);
  }
  cancel.current=abort;
  el.addEventListener('pointermove',move);
  el.addEventListener('pointerup',up);
  el.addEventListener('lostpointercapture',abort);
  el.addEventListener('pointercancel',abort);
  window.addEventListener('keydown',escape,true);
  window.addEventListener('blur',abort);
 };
}

export type Placement<T extends string>={id:T;label:string;items:readonly T[];move:(from:T,to:T)=>void};
export function MoveGrip<T extends string>({id,label,items,move,block=false,children}:Placement<T>&{block?:boolean;children?:ReactNode}){
 const dragged=useRef(false);
 const start=useGesture((el,x,y)=>{
  const source=el.closest<HTMLElement>('[data-place]')!;
  const group=source.parentElement!;
  const scroll=source.closest<HTMLElement>('.table-scroll,.bi-table-wrap,.kanban-track,.pilot-monitor-table');
  const siblings=Array.from(group.children).filter((node):node is HTMLElement=>node instanceof HTMLElement&&!!node.dataset.place);
  const tag=document.createElement('div');
  tag.className='layout-ghost';tag.textContent=label;
  let target=source,frame=0,cx=x,cy=y;
  const point=()=>{
   if(!block&&scroll){
    const r=scroll.getBoundingClientRect();
    const pinned=scroll.querySelector<HTMLElement>('.task-actions-heading');
    const right=pinned&&getComputedStyle(pinned).position==='sticky'?pinned.getBoundingClientRect().left:r.right;
    const speed=cx<r.left+32?-12:cx>right-24?12:0;
    if(speed)scroll.scrollLeft+=speed;
   }else if(block){
    if(cy<84)window.scrollBy(0,-12);
    if(cy>innerHeight-44)window.scrollBy(0,12);
   }
   let best=Infinity,closest=source;
   for(const node of siblings){
    const r=node.getBoundingClientRect();
    const distance=Math.max(0,r.left-cx,cx-r.right)+(block?Math.max(0,r.top-cy,cy-r.bottom)*2:0);
    if(distance<best){best=distance;closest=node;}
   }
   if(closest!==target){
    delete target.dataset.drop;
    target=closest;
    if(target!==source)target.dataset.drop=siblings.indexOf(target)>siblings.indexOf(source)?'after':'before';
   }
  };
  const auto=()=>{point();frame=requestAnimationFrame(auto);};
  return {move(dx,dy){
   if(!dragged.current&&Math.hypot(dx,dy)<5)return;
   cx=x+dx;cy=y+dy;
   if(!dragged.current){
    dragged.current=true;source.dataset.moving='';document.body.appendChild(tag);auto();
   }
   tag.style.transform='translate('+Math.max(8,Math.min(innerWidth-tag.offsetWidth-8,cx+10))+'px,'+Math.max(8,cy-45)+'px)';
   point();
  },end(ok){
   cancelAnimationFrame(frame);tag.remove();delete source.dataset.moving;delete target.dataset.drop;
   if(ok&&dragged.current&&target!==source)move(id,target.dataset.place as T);
   window.setTimeout(()=>{dragged.current=false;},0);
  }};
 });
 const grip=<button type="button" className="layout-grip" aria-label={'Переместить '+(block?'блок ':'столбец ')+label}
   title="Перетащите или используйте стрелки на клавиатуре" onPointerDown={start}
   onKeyDown={e=>{
    const d=e.key==='ArrowRight'||block&&e.key==='ArrowDown'?1:e.key==='ArrowLeft'||block&&e.key==='ArrowUp'?-1:0;
    if(!d)return;
    e.preventDefault();e.stopPropagation();
    const next=items[items.indexOf(id)+d];
    if(next)move(id,next);
   }}><GripVertical size={15}/></button>;
 if(block)return grip;
 return <div className="layout-column-title" onPointerDown={e=>{if(e.pointerType==='mouse')start(e);}}
  onClickCapture={e=>{if(dragged.current){e.preventDefault();e.stopPropagation();}}}>{grip}{children}</div>;
}

export function ResizeGrip({label,min,max,value,save,reset}:{
 label:string;min:number;max:number;value:number;save:(width:number)=>void;reset:()=>void;
}){
 const clamp=(w:number)=>Math.max(min,Math.min(max,Math.round(w)));
 const start=useGesture(el=>{
  const head=el.closest<HTMLElement>('th,.kanban-lane')!;
  const table=head.closest('table');
  const col=table?.querySelectorAll('col')[(head as HTMLTableCellElement).cellIndex]??head;
  const oldWidth=col.style.width,tableWidth=table?.style.width??'';
  const initial=table?value:head.getBoundingClientRect().width,total=parseFloat(tableWidth);
  let next:number|undefined;
  return {move(dx){
   if(next===undefined&&Math.abs(dx)<2)return;
   next=clamp(initial+dx);
   col.style.width=next+'px';if(table)table.style.width=(total+next-initial)+'px';head.dataset.sizing=next+' пкс';
  },end(ok){delete head.dataset.sizing;
   col.style.width=oldWidth;if(table)table.style.width=tableWidth;
   if(ok&&next!==undefined)save(next);}};
 });
 return <span className="layout-resize" role="separator" aria-orientation="vertical" tabIndex={0}
  title="Потяните за границу. Двойной щелчок вернёт исходную ширину" aria-label={'Ширина столбца '+label}
  aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} onPointerDown={start} onDoubleClick={reset}
  onKeyDown={e=>{
   if(e.key==='Home'){e.preventDefault();reset();return;}
   if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
   e.preventDefault();save(clamp(value+(e.key==='ArrowRight'?12:-12)));
  }}/>;
}

export function useBlockResize(start:(el:HTMLElement)=>Gesture){return useGesture(start);}
