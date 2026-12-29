import {useEffect,useState} from 'react';
import {api} from './api.js';
import type {User} from '../shared/types.js';
import {canApproveBranch,type BranchApprovalLead} from '../shared/branches.js';
import {EmployeeFilter} from './SearchFilter.js';

type Hierarchy={branch_manager_id:string;sales_head_id:string;direct_assignee_ids:string[]|null;
 creator_approver_id:string|null;extra_deadline_assignee_ids:string[];only_self_direct:boolean;creator_first:boolean};
export function ApprovalHierarchySettings({users}:{users:User[]}){
 const [branchLeads,setBranchLeads]=useState<BranchApprovalLead[]>([]);
 const [branch,setBranch]=useState(''),[sales,setSales]=useState(''),[loaded,setLoaded]=useState(false);
 const [creatorFirst,setCreatorFirst]=useState(false);
 const [direct,setDirect]=useState(false),[assignees,setAssignees]=useState<string[]>([]),[query,setQuery]=useState('');
 const [creator,setCreator]=useState(''),[onlySelfDirect,setOnlySelfDirect]=useState(false);
 const [deadlineAssignees,setDeadlineAssignees]=useState<string[]>([]);
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 useEffect(()=>{
  let active=true;
  void api<BranchApprovalLead[]>('/approval-branch-leads').then(value=>{if(active)setBranchLeads(value)}).catch(e=>{if(active)setError(e.message)});
  void api<Hierarchy|null>('/approval-hierarchy').then(value=>{
   if(active){setBranch(value?.branch_manager_id??'');setSales(value?.sales_head_id??'');setCreatorFirst(!!value?.creator_first);
    setDirect(!!value?.direct_assignee_ids);setAssignees(value?.direct_assignee_ids??[]);
    setCreator(value?.creator_approver_id??'');setOnlySelfDirect(!!value?.only_self_direct);
    setDeadlineAssignees(value?.extra_deadline_assignee_ids??[]);setLoaded(true);}
  }).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
 },[]);
 async function save(){
  setBusy(true);setMessage('');setError('');
  try{await api('/approval-hierarchy','PUT',{branchId:branch,salesId:sales,approveAll:false,directAssigneeIds:direct?assignees:null,
   creatorApproverId:creator||null,extraDeadlineAssigneeIds:deadlineAssignees,onlySelfDirect});setMessage('Маршрут сохранён.');}
  catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 const options=(choose:(person:User)=>boolean)=>users.filter(person=>!person.root_access&&choose(person));
 return <form className="panel automation-settings" onSubmit={event=>{event.preventDefault();void save();}}>
  <h2>Переносы сроков и приёмка</h2>
  <p>Руководитель продаж участвует по коду «В», отметке «Важная задача», ручному контролю или при явном выборе согласующим.</p>
  {creatorFirst?<p>В обычном маршруте первый этап у постановщика. Для задач дешевле 5 000 ₽ он может отдельно передать запрос рукфилу.</p>:
   <><label className="check"><input type="checkbox" checked={direct} onChange={e=>setDirect(e.target.checked)}/> Маршрут постановщика для выбранных сотрудников</label>
   <p className="muted">{direct?'Состав сотрудников под контролем настраивается в разделе «Сотрудники и права».':'Первый этап обычного маршрута определяется филиалом задачи.'}</p></>}
  <fieldset className="source-banner"><legend>Руководители филиалов для согласований</legend>
   <p className="muted">Назначения независимы от роли руководителя продаж: один сотрудник может совмещать обе функции.</p>
   {branchLeads.map((item,index)=><EmployeeFilter key={item.branchId} caption={item.branchId} label={item.branchId} value={item.userId??''} disabled={busy}
     onChange={id=>setBranchLeads(rows=>rows.map((row,i)=>i===index?{...row,userId:id||null}:row))}
     empty={{value:'',label:'Не назначен — требуется проверка'}} people={options(person=>['admin','director','sales_head','branch_manager'].includes(person.role))}/>)}
   <button type="button" className="button secondary" disabled={busy||!branchLeads.length} onClick={async()=>{
    setBusy(true);setError('');setMessage('');try{setBranchLeads(await api<BranchApprovalLead[]>('/approval-branch-leads','PUT',branchLeads));setMessage('Руководители филиалов сохранены.');}
    catch(e){setError((e as Error).message)}finally{setBusy(false)}
   }}>Сохранить руководителей филиалов</button>
  </fieldset>
  <div className="editor-grid">
   {!creatorFirst&&(!direct||!branch)&&<EmployeeFilter required label="Приоритет в своём подразделении" caption="Приоритет в своём подразделении" value={branch} onChange={setBranch}
     empty={{value:'',label:'Выберите руководителя подразделения'}} people={options(canApproveBranch)}/>}
   <EmployeeFilter required label="Руководитель продаж" caption="Руководитель продаж" value={sales} onChange={setSales}
     empty={{value:'',label:'Руководитель продаж или директор'}} people={options(person=>person.role==='sales_head'||person.role==='director')}/>
  </div>
  {!creatorFirst&&<>{direct?<details className="source-banner"><summary>Исполнители в отдельном маршруте · {assignees.length}</summary>
   <label>Поиск сотрудника<input type="search" value={query} onChange={e=>setQuery(e.target.value)} /></label>
   <div style={{maxHeight:240,overflow:'auto'}}>
    {users.filter(person=>person.role==='employee'&&(assignees.includes(person.id)||person.name.toLocaleLowerCase('ru-RU').includes(query.trim().toLocaleLowerCase('ru-RU'))))
     .map(person=><label key={person.id} className="check"><input type="checkbox" checked={assignees.includes(person.id)} onChange={e=>setAssignees(ids=>e.target.checked?[...ids,person.id]:ids.filter(id=>id!==person.id))}/> {person.name}</label>)}
   </div>
  </details>:null}
  <label className="check"><input type="checkbox" checked={onlySelfDirect} onChange={e=>setOnlySelfDirect(e.target.checked)}/> Сразу применять только переносы и закрытие задач, поставленных себе</label>
  <details className="source-banner">
   <summary>Маршрут по постановщику и цене</summary>
   <EmployeeFilter caption="Постановщик для особого маршрута" label="Постановщик для особого маршрута" value={creator}
    onChange={setCreator} people={users.filter(person=>!person.root_access&&person.id!==sales)} empty={{value:'',label:'Без особого маршрута'}}/>
   <p className="muted">Особый маршрут назначает постановщика согласующим по обычным правилам задачи.</p>
   <EmployeeFilter caption="Исполнители, чьи переносы рассматривает постановщик" label="Добавить исполнителя в маршрут переносов"
    value="" onChange={id=>{if(id)setDeadlineAssignees(ids=>[...ids,id]);}}
    people={users.filter(person=>!person.root_access&&person.id!==sales&&!deadlineAssignees.includes(person.id))}
    empty={{value:'',label:'Добавить исполнителя'}}/>
   {deadlineAssignees.map(id=><label className="check" key={id}><input type="checkbox" checked
    onChange={()=>setDeadlineAssignees(ids=>ids.filter(value=>value!==id))}/> {users.find(person=>person.id===id)?.name??id}</label>)}
  </details></>}
  <div className="task-card-buttons"><button className="button primary" disabled={!loaded||busy||!branch||!sales||branch===sales||direct&&!assignees.length}>Сохранить маршрут</button></div>
  {message&&<p role="status">{message}</p>}{error&&<p className="alert error" role="alert">{error}</p>}
 </form>;
}
