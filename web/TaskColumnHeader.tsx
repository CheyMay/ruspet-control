import {useRef,useState,type ReactNode} from 'react';

const clamp=(value:number)=>Math.min(640,Math.max(90,Math.round(value)));

export function TaskColumnHeader({label,width,sort,save,children}:{
 label:string;width?:number;sort?:'ascending'|'descending';save:(width:number)=>void;children:ReactNode;
}){
 const drag=useRef<{start:number;initial:number;width:number}|null>(null);
 const [preview,setPreview]=useState<number>();
 const shown=preview??width;
 return <th scope="col" style={shown?{width:shown,minWidth:shown}:undefined} aria-sort={sort}>
  {children}
  <span className="task-column-resizer" role="separator" aria-orientation="vertical" tabIndex={0}
   aria-label={'Ширина столбца '+label} aria-valuemin={90} aria-valuemax={640} aria-valuenow={shown}
   onPointerDown={event=>{
    if(event.button!==0)return;
    event.preventDefault();
    const initial=event.currentTarget.parentElement?.getBoundingClientRect().width??width??90;
    drag.current={start:event.clientX,initial,width:initial};
    event.currentTarget.setPointerCapture(event.pointerId);
   }} onPointerMove={event=>{
    if(!drag.current)return;
    drag.current.width=clamp(drag.current.initial+event.clientX-drag.current.start);
    setPreview(drag.current.width);
   }} onPointerUp={event=>{
    const active=drag.current;
    drag.current=null;setPreview(undefined);
    if(active&&event.clientX!==active.start)save(clamp(active.initial+event.clientX-active.start));
   }} onLostPointerCapture={()=>{drag.current=null;setPreview(undefined);}}
   onKeyDown={event=>{
    if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
    event.preventDefault();
    const current=event.currentTarget.parentElement?.getBoundingClientRect().width??width??90;
    save(clamp(current+(event.key==='ArrowRight'?12:-12)));
   }}/>
 </th>;
}
