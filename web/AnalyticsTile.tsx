import type {CSSProperties,ReactNode} from 'react';
import {MoveGrip,useBlockResize,type Placement} from './LayoutTools.js';

type Size={span?:number;height?:number};
export type TileSizes=Record<string,Size>;
export function parseTileSizes(raw:string):TileSizes{
 const sizes:TileSizes={};
 try{
  for(const [id,value] of Object.entries(JSON.parse(raw) as TileSizes)){
   const {span,height}=value??{};
   if(!/^[a-z]+$/.test(id))continue;
   sizes[id]={
    span:span&&Number.isInteger(span)&&span>=4&&span<=12?span:undefined,
    height:height&&Number.isInteger(height)&&height>=88&&height<=1200?height:undefined
   };
  }
 }catch{}
 return sizes;
}
const clampHeight=(n:number)=>Math.max(88,Math.min(1200,Math.round(n)));
const clampSpan=(n:number)=>Math.max(4,Math.min(12,Math.round(n)));

export function AnalyticsTile<T extends string>({size,save,children,...placement}:Placement<T>&{
 size:Size;save:(value:Size)=>void;children:ReactNode;
}){
 const {id,label}=placement;
 const span=size.span??12;
 const start=useBlockResize(el=>{
  const box=el.parentElement!,grid=box.parentElement!;
  const step=(grid.clientWidth+parseFloat(getComputedStyle(grid).columnGap))/12;
  const initialHeight=box.getBoundingClientRect().height;
  const narrow=grid.clientWidth<700;
  let next:Size|undefined;
  const old=box.style.cssText;
  return {move(dx,dy){
   if(!next&&Math.hypot(dx,dy)<4)return;
   next={span:narrow?size.span:clampSpan(span+dx/step),height:Math.abs(dy)<8?size.height:clampHeight(initialHeight+dy)};
   if(!narrow)box.style.setProperty('--tile-span',String(next.span));
   box.style.setProperty('--tile-height',next.height?next.height+'px':'auto');
   box.dataset.sizing=Math.round(box.getBoundingClientRect().width)+' × '+Math.round(box.getBoundingClientRect().height);
  },end(ok){
   delete box.dataset.sizing;box.style.cssText=old;
   if(next&&ok)save(next);
  }};
 });
 return <div data-place={id} className="analytics-tile" style={{'--tile-span':span,'--tile-height':size.height?size.height+'px':'auto'} as CSSProperties}>
  <MoveGrip {...placement} block/>
  <div className="tile-content">{children}</div>
  <button type="button" className="tile-resize" onPointerDown={start} onDoubleClick={()=>save({})}
   aria-label={'Изменить размер блока '+label} title="Потяните за угол или используйте стрелки. Двойной щелчок вернёт исходный размер"
   onKeyDown={event=>{
    const key=event.key;
    if(!['Home','ArrowUp','ArrowDown','ArrowRight','ArrowLeft'].includes(key))return;
    event.preventDefault();
    if(key==='Home')save({});
    else if(key==='ArrowLeft'||key==='ArrowRight')save({...size,span:clampSpan(span+(key==='ArrowRight'?1:-1))});
    else save({...size,height:clampHeight(event.currentTarget.parentElement!.offsetHeight+(key==='ArrowDown'?24:-24))});
   }}/>
 </div>;
}
