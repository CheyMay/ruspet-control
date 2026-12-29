import {storePreference} from './workspace-sync.js';
import {Check,Gift,LockKeyhole} from 'lucide-react';
import {useEffect,useState} from 'react';
import {PetAvatar} from './PetAvatar.js';
import {availableSkin,canWearSkin,countFor,petSkins,skinRule,type PetSkin,type PetStats} from '../shared/pet-skins.js';

export function usePetPreferences(userId:string,stats:PetStats|undefined,holiday:boolean,granted:string[]=[]){
  const key='ruspet-pet-style:'+userId;
  function read(){
    try{
      const data=JSON.parse(localStorage.getItem(key)??'null');
      return {id:String(data?.id??'water'),quiet:data?.quiet===true,hideBubbles:data?.hideBubbles===true};
    }catch{return {id:'water',quiet:false,hideBubbles:false};}
  }
  const [prefs,setPrefs]=useState(read);
  useEffect(()=>{
    const sync=()=>setPrefs(read());
    window.addEventListener('storage',sync);
    window.addEventListener(key,sync);
    return()=>{window.removeEventListener('storage',sync);window.removeEventListener(key,sync);};
  },[key]);
  const canWear=(skin:PetSkin)=>canWearSkin(skin,stats,holiday,granted);
  const skin=petSkins.find(item=>item.id===prefs.id&&canWear(item))??petSkins[0];
  function update(patch:Partial<typeof prefs>){
    const value={...prefs,...patch};
    setPrefs(value);
    try{storePreference(key,JSON.stringify(value));window.dispatchEvent(new Event(key));}catch{}
  }
  return {skin,canWear,update,stats,holiday,granted,quiet:prefs.quiet,hideBubbles:prefs.hideBubbles};
}

export function PetWardrobe({preferences,reset}:{preferences:ReturnType<typeof usePetPreferences>;reset:()=>void}){
  const {skin,canWear,update,stats,quiet,hideBubbles,holiday,granted}=preferences;
  const [preview,setPreview]=useState(skin);
  const [replay,setReplay]=useState(0);
  const unlocked=availableSkin(preview,stats),gifted=granted.includes(preview.id);
  const seasonal=holiday&&preview.id==='santa'&&!unlocked&&!gifted;
  const worn=skin===preview;
  return <section className="pet-wardrobe" aria-label="Гардероб ПЭТи">
    <div className="pet-fitting">
      <PetAvatar skin={preview} burst="celebrate" motionKey={String(replay)} quiet={quiet}/>
      <div>
        <h3>{preview.name}</h3>
        {preview.trick&&<p>{preview.trick}</p>}
        {preview.trick&&!quiet&&<button type="button" className="pet-link" onClick={()=>setReplay(n=>n+1)}>Ещё раз</button>}
        <p>{!preview.goal?'Доступен с первого дня':unlocked?'Получен за достижения':gifted?'Подарок от владельца':
          skinRule[preview.metric]+' · '+countFor(preview,stats)+' из '+preview.goal}</p>
        {seasonal&&<p>Праздничная примерка до 10 января</p>}
        {worn?<span className="pet-link"><Check size={14}/>Надето</span>:
          canWear(preview)?<button type="button" className="pet-link" onClick={()=>update({id:preview.id})}>Надеть</button>:
          <span className="pet-locked">Пока только примерка</span>}
      </div>
    </div>
    {['Базовые образы','Профессии','Герои','Премиум'].map(title=><div key={title}>
      <h3>{title}</h3>
      <div className="pet-looks">{petSkins.filter(item=>(item.series??(item.costume==='plain'?'Базовые образы':'Премиум'))===title).map(item=>
        <button type="button" key={item.id} aria-pressed={preview===item} onClick={event=>{
          setPreview(item);setReplay(n=>n+1);
          event.currentTarget.closest('.pet-progress-panel')?.scrollTo({top:0});
        }}>
          <PetAvatar skin={item}/>
          <span>{item.name}</span>
          {skin===item?<Check size={13} aria-label="Надето"/>:!canWear(item)?<LockKeyhole size={12} aria-label="Закрыто"/>:
           granted.includes(item.id)&&!availableSkin(item,stats)?<Gift size={13} aria-label="Подарок от владельца"/>:null}
        </button>
      )}</div>
    </div>)}
    <p>Каждая задача учитывается один раз. Задачи самому себе в зачёт не идут.</p>
    <label><input type="checkbox" checked={quiet} onChange={event=>update({quiet:event.target.checked})}/>Без анимаций</label>
    <label><input type="checkbox" checked={hideBubbles} onChange={event=>update({hideBubbles:event.target.checked})}/>Скрыть всплывающие реплики</label>
    <button className="pet-link" type="button" onClick={reset}>Вернуть ПЭТю на место</button>
  </section>;
}
