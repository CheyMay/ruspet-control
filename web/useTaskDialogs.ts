import {useLayoutEffect,useRef} from 'react';

// The side panel intentionally leaves the list interactive. Only trap actual modal windows.
const selector='.task-card[aria-modal="true"],.modal-backdrop .task-editor[aria-modal="true"]';
const controls='a[href],button,input,textarea,select,summary,[tabindex],[contenteditable="true"]';
function tabStops(dialog:HTMLElement){
 return Array.from(dialog.querySelectorAll<HTMLElement>(controls)).filter(el=>
  el.tabIndex>=0&&!el.matches(':disabled')&&!el.closest('[inert]')&&
  el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden');
}

function keepTabInside(event:KeyboardEvent){
 if(event.key!=='Tab'||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey)return;
 if(!(event.target instanceof Element))return;
 const dialog=event.target.closest<HTMLElement>(selector);
 if(!dialog)return;
 const stops=tabStops(dialog);
 const current=stops.indexOf(document.activeElement as HTMLElement);
 if(current<0||current===(event.shiftKey?0:stops.length-1)){
  event.preventDefault();
  (event.shiftKey?stops.at(-1):stops[0])?.focus();
 }
}

export function useTaskDialogs(active:boolean){
 const last=useRef<HTMLElement|null>(null);
 const previous=useRef<HTMLElement|null>(null);
 const launcher=useRef(new WeakMap<HTMLElement,HTMLElement>());
 useLayoutEffect(()=>{
  function remember(e:FocusEvent){
   const el=e.target;
   if(!(el instanceof HTMLElement))return;
   const dialog=el.closest<HTMLElement>(selector);
   if(dialog&&!launcher.current.has(dialog)&&last.current&&!dialog.contains(last.current)){
    launcher.current.set(dialog,last.current);
   }
   last.current=el;
  }
  document.addEventListener('focusin',remember);
  document.addEventListener('keydown',keepTabInside);
  return ()=>{
   document.removeEventListener('focusin',remember);
   document.removeEventListener('keydown',keepTabInside);
  };
 },[]);

 useLayoutEffect(()=>{
  const old=previous.current;
  if(!old&&!active)return;
  const dialog=active?Array.from(document.querySelectorAll<HTMLElement>(selector)).at(-1)??null:null;
  if(old===dialog)return;
  previous.current=dialog;
  const trigger=old&&launcher.current.get(old);
  if(old&&!old.isConnected&&trigger?.isConnected&&document.activeElement===document.body&&(!dialog||dialog.contains(trigger))){
   trigger.focus({preventScroll:true});
  }
  if(dialog&&!dialog.contains(document.activeElement)){
   tabStops(dialog)[0]?.focus({preventScroll:true});
  }
 });
}
