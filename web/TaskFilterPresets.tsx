import {Bookmark,BookmarkPlus,Check,Pin,PinOff,RotateCcw,Trash2,X} from 'lucide-react';
import {createContext,useContext,useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {matchesFilter} from './SearchFilter.js';
import './filter-presets.css';

export const PresetOwner=createContext('');
type Fields=Record<string,string|boolean>;
type Saved<T>={name:string;filters:T;pinned:boolean};
type Props<T extends Fields>={
 scope:string;current:T;apply:(value:T)=>void;reset:()=>void;active:boolean;
 always?:boolean;valid?:(value:T)=>boolean;
};
const canonical=(s:string)=>s.trim().normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/ё/g,'е');
function load<T extends Fields>(key:string,current:T){
 let rows:Saved<T>[]=[];
 try{
  const parsed=JSON.parse(localStorage.getItem(key)??'[]');
  if(Array.isArray(parsed))rows=parsed.flatMap(item=>{
   if(!item||typeof item.name!=='string'||!item.name.trim()||!item.filters)return [];
   // Old task presets predate filtering by planned date.
   const filters={day:'',...item.filters};
   if(!Object.keys(current).every(field=>typeof filters[field]===typeof current[field]))return [];
   return [{name:item.name,filters,pinned:item.pinned===true}];
  });
 }catch{/* An invalid browser record must not prevent the workspace opening. */}
 return rows;
}

export function FilterPresets<T extends Fields>(props:Props<T>){
 const user=useContext(PresetOwner);
 if(!user)return null;
 const key='ruspet.filters.'+user+'.'+props.scope+'-filter-presets';
 return <PresetBar key={key} storageKey={key} {...props}/>;
}

function PresetBar<T extends Fields>({storageKey,current,active,always,apply,reset,valid}:Props<T>&{storageKey:string}){
 const [rows,setRows]=useState(()=>load(storageKey,current));
 const [mode,setMode]=useState<'save'|'list'|null>(null);
 const [name,setName]=useState(''),[pin,setPin]=useState(false),[search,setSearch]=useState('');
 const [removing,setRemoving]=useState(''),[error,setError]=useState('');
 const dialog=useRef<HTMLDialogElement>(null),focus=useRef<HTMLInputElement>(null);
 const title=useId();
 const fields=useRef(current);fields.current=current;
 useEffect(()=>{
  function sync(e:StorageEvent){if(e.key===storageKey||e.key===null)setRows(load(storageKey,fields.current));}
  window.addEventListener('storage',sync);return()=>window.removeEventListener('storage',sync);
 },[storageKey]);
 useEffect(()=>{
  if(!mode)return;
  const node=dialog.current!;
  node.showModal();focus.current?.focus();focus.current?.select();
  return()=>node.close();
 },[mode]);
 const equal=(row:Saved<T>)=>Object.keys(current).every(k=>row.filters[k]===current[k]);
 const existing=rows.find(p=>canonical(p.name)===canonical(name));
 function save(next:Saved<T>[]){
  try{localStorage.setItem(storageKey,JSON.stringify(next));}
  catch{setError('Браузер не смог сохранить фильтр. Проверьте свободное место и разрешения сайта.');return false;}
  setRows(next);setError('');return true;
 }
 function show(next:'save'|'list',row?:Saved<T>){
  setError('');setRemoving('');setSearch('');setName(row?.name??'');setPin(row?.pinned??false);setMode(next);
 }
 function choose(row:Saved<T>){
  if(valid&&!valid(row.filters)){show('list');setError('У этой выборки изменились права доступа. Выберите другой фильтр.');return;}
  apply(row.filters);setMode(null);
 }
 const pinned=rows.filter(p=>p.pinned);
 const visible=rows.filter(p=>matchesFilter(p.name,search)).sort((a,b)=>Number(b.pinned)-Number(a.pinned));
 if(!always&&!active&&!rows.length&&!mode)return null;
 return <div className="preset-bar">
  {!!pinned.length&&<div className="preset-fast" role="group" aria-label="Быстрые фильтры">
   {pinned.map(p=><button type="button" className="preset-shortcut" key={p.name} aria-pressed={equal(p)}
     title={p.name} onClick={()=>choose(p)}><Pin size={13}/><span>{p.name}</span></button>)}
  </div>}
  <div className="preset-actions">
   {active&&<button type="button" className="text-button" onClick={reset}><RotateCcw size={14}/>Сбросить</button>}
   <button type="button" className="text-button" onClick={()=>show('save',rows.find(equal))}><BookmarkPlus size={16}/>Сохранить фильтр</button>
   {!!rows.length&&<button type="button" className="text-button" onClick={()=>show('list')}><Bookmark size={15}/>Мои фильтры · {rows.length}</button>}
  </div>
  {mode&&createPortal(<dialog ref={dialog} className="preset-dialog" aria-labelledby={title}
    onChange={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();setMode(null);}} onClick={e=>{
     e.stopPropagation();if(e.target===e.currentTarget)setMode(null);
    }}>
   <div className="preset-body">
    <div className="preset-title"><h2 id={title}>{mode==='save'?'Сохранить фильтр':'Мои фильтры'}</h2>
     <button type="button" aria-label="Закрыть" onClick={()=>setMode(null)}><X size={19}/></button>
    </div>
    {error&&<p role="alert" className="alert error">{error}</p>}
    {mode==='save'?<form onSubmit={event=>{
     event.preventDefault();event.stopPropagation();if(!name.trim())return;
     const item={name:name.trim(),filters:current,pinned:pin};
     if(save(existing?rows.map(p=>p===existing?item:p):[...rows,item]))setMode(null);
    }}>
     <label>Название<input ref={focus} placeholder="Например, срочные по Крыму" value={name} onChange={e=>{
      const match=rows.find(p=>canonical(p.name)===canonical(e.target.value));
      setName(e.target.value);if(match)setPin(match.pinned);
     }} maxLength={70} required/></label>
     <label className="preset-check"><input type="checkbox" checked={pin} onChange={e=>setPin(e.target.checked)}/>
      <span>Закрепить в быстрых фильтрах<small>Появится кнопка вверху раздела.</small></span></label>
     <p className="muted">{existing?'Настройки «'+existing.name+'» будут заменены текущими.':'Этот фильтр будет доступен вам в этом браузере.'}</p>
     <div className="preset-actions">
      <button type="button" className="button secondary" onClick={()=>setMode(null)}>Отмена</button>
      <button type="submit" className="button primary" disabled={!name.trim()}>{existing?'Обновить фильтр':'Сохранить'}</button>
     </div>
    </form>:<>
     <input ref={focus} type="search" aria-label="Поиск по фильтрам" placeholder="Найти по названию" value={search}
      onChange={e=>{setSearch(e.target.value);setRemoving('');}} onKeyDown={e=>{if(e.key==='Enter'&&visible.length===1&&!removing)choose(visible[0]);}}/>
     <div className="preset-list">
      {!visible.length&&<p className="muted">Фильтров с таким названием нет.</p>}
      {visible.map(p=><div className="preset-entry" key={p.name}>
       {removing===p.name?<><span>Удалить «{p.name}»?</span>
        <button type="button" className="text-button" onClick={()=>setRemoving('')}>Отмена</button>
        <button type="button" className="button secondary" onClick={()=>{if(save(rows.filter(r=>r!==p))){setRemoving('');if(rows.length===1)setMode(null);}}}>Удалить</button></>:<>
        <button type="button" className="preset-apply" aria-pressed={equal(p)} onClick={()=>choose(p)}>{equal(p)&&<Check size={16}/>}{p.name}</button>
        <button type="button" className="preset-pin" aria-pressed={p.pinned} aria-label={(p.pinned?'Открепить ':'Закрепить ')+p.name}
         title={p.pinned?'Убрать из быстрых':'В быстрые фильтры'} onClick={()=>save(rows.map(r=>r===p?{...p,pinned:!p.pinned}:r))}>
          {p.pinned?<PinOff size={16}/>:<Pin size={16}/>}</button>
        <button type="button" aria-label={'Удалить '+p.name} title="Удалить" onClick={()=>setRemoving(p.name)}><Trash2 size={16}/></button>
       </>}
      </div>)}
     </div>
     <p className="muted">Нажмите на название, чтобы применить фильтр. Кнопка с булавкой закрепляет его вверху раздела.</p>
    </>}
   </div>
  </dialog>,document.body)}
 </div>;
}
