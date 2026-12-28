import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {Bell,BookOpen,ChevronDown,ChevronRight,LogOut,Monitor,Moon,Palette,Settings2,Shirt,UserRound} from 'lucide-react';
import type {User} from '../shared/types.js';
import {petHoliday,type OwnerPetProgress} from '../shared/owner-pet.js';
import {PetAvatar} from './PetAvatar.js';
import {usePetPreferences} from './PetWardrobe.js';
import {useAppearance} from './theme-preferences.js';

export function accountName(name:string){
 const [family,given]=name.trim().split(/\s+/);
 return given?given+' '+family.charAt(0)+'.':family;
}

export function AccountMenu({user,pet,busy,preview,logout,settings,demo,mobile}:{
 user:User;pet?:OwnerPetProgress;busy:boolean;preview:boolean;logout?:()=>void;
 settings:(target:string)=>void;demo?:ReactNode;mobile?:boolean;
}){
 const preferences=usePetPreferences(user.id,pet?.workStats,!!pet&&petHoliday(pet.day));
 const name=accountName(user.name);
 const {theme}=useAppearance();
 const [open,setOpen]=useState(false),[confirm,setConfirm]=useState(false);
 const id=useId(),root=useRef<HTMLDivElement>(null),toggle=useRef<HTMLButtonElement>(null);
 function close(){setOpen(false);setConfirm(false);}
 useEffect(()=>{
  if(!open)return;
  function outside(e:Event){if(e.target instanceof Node&&!root.current?.contains(e.target))close();}
  function escape(e:KeyboardEvent){
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();toggle.current?.focus();}
  }
  document.addEventListener('pointerdown',outside,true);
  document.addEventListener('focusin',outside);
  window.addEventListener('keydown',escape,true);
  return()=>{
   document.removeEventListener('pointerdown',outside,true);
   document.removeEventListener('focusin',outside);
   window.removeEventListener('keydown',escape,true);
  };
 },[open]);
 const visit=(section:string)=>{close();settings(section);};
 return <div ref={root} className="account-menu">
  <button type="button" className="account-toggle" ref={toggle} aria-expanded={open} aria-controls={open?id:undefined}
   title={name} aria-label={'Меню аккаунта · '+name} onClick={()=>open?close():setOpen(true)}>
   <span className="account-face"><PetAvatar skin={preferences.skin}/></span>
   <span>{name}</span><ChevronDown size={14}/>
  </button>
  {open&&<section className="account-dropdown" id={id} aria-label="Меню аккаунта">
   <header><strong>{name}</strong>{preview&&<small>Просмотр от лица сотрудника</small>}{demo}</header>
   {!preview&&<button type="button" onClick={()=>visit('account')}><UserRound/>Вход и пароль<ChevronRight/></button>}
   <button type="button" onClick={()=>visit('notices')}><Bell/>Уведомления<ChevronRight/></button>
   <button type="button" onClick={()=>visit('appearance')}><Palette/>Оформление<ChevronRight/></button>
   <button type="button" onClick={()=>visit('')}><Settings2/>Все настройки<ChevronRight/></button>
   <hr/>
   <button type="button" role="switch" aria-checked={theme==='dark'}
    onClick={()=>window.ruspetAppearance.setTheme(theme==='dark'?'light':'dark')}>
    <Moon/>Тёмная тема<span className="mini-switch"/>
   </button>
   {pet&&<>
    <button type="button" role="switch" aria-checked={!preferences.quiet} onClick={()=>preferences.update({quiet:!preferences.quiet})}>
     <span className="small-face"><PetAvatar skin={preferences.skin}/></span>Анимации ПЭТи<span className="mini-switch"/>
    </button>
    <button type="button" onClick={()=>{close();window.dispatchEvent(new Event('ruspet-pet-wardrobe'));}}>
     <Shirt/>Гардероб ПЭТи<ChevronRight/>
    </button>
   </>}
   {mobile&&<><hr/><a href="/mobile?view=guide"><BookOpen/>Гайд</a><a href="/?view=full"><Monitor/>Полная версия</a></>}
   {logout&&<><hr/>{confirm?<div className="confirm-signout">
    <strong>Выйти из аккаунта?</strong>
    <button type="button" onClick={()=>setConfirm(false)}>Остаться</button>
    <button type="button" className="signout" onClick={()=>{close();logout();}} disabled={busy}>Выйти</button>
   </div>:<button type="button" className="signout" onClick={()=>setConfirm(true)} disabled={busy}><LogOut/>Выйти</button>}</>}
  </section>}
 </div>;
}
