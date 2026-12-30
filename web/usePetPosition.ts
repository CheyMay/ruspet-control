import {useLayoutEffect,useRef,useState,type PointerEvent} from 'react';

type Point={x:number;y:number};
const clamp=(coordinate:number)=>Math.max(0,Math.min(1,coordinate));

function readPosition(key:string){
  try{
    const point=JSON.parse(localStorage.getItem(key)??'null');
    if(Number.isFinite(point?.x)&&Number.isFinite(point?.y))return {x:clamp(point.x),y:clamp(point.y)};
  }catch{}
  return null;
}

export function usePetPosition(userId:string,mobile:boolean,hidden:boolean){
  const key='ruspet-pet-place:'+userId+(mobile?':mobile':':desktop');
  const corner=useRef<HTMLElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const [saved,setPoint]=useState<Point|null>(()=>readPosition(key));
  const [size,setSize]=useState({width:0,height:0,buttonWidth:0,buttonHeight:0,sidebar:0,navRight:0});
  const drag=useRef<{start:Point;original:Point;docked:boolean;id:number;moved:boolean}|null>(null);
  const blockClick=useRef(false);
  useLayoutEffect(()=>{
    const area=corner.current,button=trigger.current;
    if(hidden||!area||!button)return;
    const sidebar=area.closest('.app')?.querySelector<HTMLElement>('.sidebar');
    const nav=mobile?document.querySelector<HTMLElement>('.mobile-bot-nav'):null;
    const measure=()=>setSize({width:area.clientWidth,height:area.clientHeight,
      buttonWidth:button.offsetWidth,buttonHeight:button.offsetHeight,
      sidebar:sidebar&&sidebar.getBoundingClientRect().right>0?sidebar.offsetWidth:0,navRight:nav?.getBoundingClientRect().right??0});
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(area);
    observer.observe(button);
    if(sidebar)observer.observe(sidebar);
    if(nav)observer.observe(nav);
    return()=>{observer.disconnect();drag.current=null;};
  },[hidden]);
  const {width,height,buttonWidth,buttonHeight}=size;
  const dx=Math.max(0,width-buttonWidth),dy=Math.max(0,height-buttonHeight);
  const docked=saved===null;
  const dockX=size.sidebar&&width>628&&height>478?size.sidebar/2-buttonWidth/2-10:
    size.navRight?size.navRight-buttonWidth-14:dx;
  const point=saved??{x:clamp(dockX/Math.max(1,dx)),y:1};
  const x=Math.round(dx*point.x),y=Math.round(dy*point.y);
  const panelWidth=Math.min(348,width);
  const gap=8;
  const topSpace=y-gap,bottomSpace=dy-y-gap;
  const beside=Math.max(topSpace,bottomSpace)<460&&Math.max(x,dx-x)>=panelWidth+gap;
  const above=topSpace>=bottomSpace;
  const panelHeight=beside?height:Math.max(topSpace,bottomSpace);
  const overlay=panelHeight<230;
  const floatingStyle={
    width:panelWidth,
    left:beside?(x>dx-x?x-panelWidth-gap:x+buttonWidth+gap):Math.max(0,Math.min(x+buttonWidth-panelWidth,width-panelWidth)),
    maxHeight:Math.max(0,Math.min(540,overlay?height:panelHeight)),
    ...(beside?{top:Math.max(0,Math.min(y-32,height-540))}:overlay?{top:0}:above?{bottom:height-y+gap}:{top:y+buttonHeight+gap}),
  };

  function commit(value:Point|null){
    setPoint(value);
    try{if(value)localStorage.setItem(key,JSON.stringify(value));else localStorage.removeItem(key);}catch{}
  }
  function pointerDown(event:PointerEvent<HTMLButtonElement>){
    if(!event.isPrimary||event.button!==0)return;
    blockClick.current=false;
    drag.current={id:event.pointerId,start:{x:event.clientX,y:event.clientY},original:point,docked,moved:false};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function pointerMove(event:PointerEvent<HTMLButtonElement>,release=false){
    const gesture=drag.current;
    if(!gesture||gesture.id!==event.pointerId)return;
    const offsetX=event.clientX-gesture.start.x,offsetY=event.clientY-gesture.start.y;
    if(gesture.moved||Math.hypot(offsetX,offsetY)>=6){
      gesture.moved=true;
      blockClick.current=true;
      const next={x:clamp(gesture.original.x+offsetX/Math.max(1,dx)),y:clamp(gesture.original.y+offsetY/Math.max(1,dy))};
      if(release)commit(next);
      else setPoint(next);
    }
    if(release)drag.current=null;
  }
  function cancel(){
    if(drag.current)setPoint(drag.current.docked?null:drag.current.original);
    drag.current=null;
  }
  function moveWithKeys(direction:string){
    const step:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowDown:[0,1],ArrowUp:[0,-1]};
    if(!Object.hasOwn(step,direction))return false;
    const [sx,sy]=step[direction];
    commit({x:clamp(point.x+sx*20/Math.max(dx,1)),y:clamp(point.y+sy*20/Math.max(dy,1))});
    return true;
  }
  const captionStyle=docked&&!mobile&&size.sidebar>=190&&width>628&&height>478&&!beside?
    {...floatingStyle,width:Math.min(panelWidth,size.sidebar-24)}:floatingStyle;
  return {corner,trigger,floatingStyle,captionStyle,docked,reset:()=>commit(null),moveWithKeys,
    wasDragged:()=>blockClick.current,
    handlers:{
      style:{left:x,top:y},onPointerDown:pointerDown,onPointerMove:(event:PointerEvent<HTMLButtonElement>)=>pointerMove(event),
      onPointerUp:(event:PointerEvent<HTMLButtonElement>)=>pointerMove(event,true),
      onLostPointerCapture:cancel,onPointerCancel:cancel
    }};
}
