import {randomUUID} from 'node:crypto';
import {Router} from 'express';
import {z} from 'zod';
import {pool,transaction} from './db.js';
import {assert} from './domain.js';
import {unassignedBranch} from '../shared/branches.js';
import type {User} from '../shared/types.js';
import type {BitrixWorkDepartment} from '../shared/bitrix-staff.js';
import {preferenceKey,type Audience,type DepartmentPreset,type Preference} from '../shared/workspace-preferences.js';

const account=z.string().min(1).max(100);
const setting=z.object({account,field:z.string().regex(preferenceKey),revision:z.number().int().min(0).max(2147483646),value:z.string().max(65536)});
const name=z.string().trim().min(1).max(70);
const text=z.string().max(3000),day=z.string().regex(/^(?:\d{4}-\d{2}-\d{2})?$/);
const publish=z.discriminatedUnion('scope',[
 z.object({account,name,audience:text,scope:z.literal('task'),filters:z.strictObject({
  view:z.enum(['personal','mine','created']),filter:z.string().regex(/^(?:all|today|overdue|review|pending|active|my_due|completed|returned|canceled|unaccepted|waiting|risk|planned_today|upcoming|no_deadline|day:\d{4}-\d{2}-\d{2})$/),
  search:text,owner:text,creator:text,client:text,branch:z.literal('all'),price:text,statuses:text,group:z.literal(''),from:day,to:day,sort:text,day
 })}),
 z.object({account,name,audience:text,scope:z.literal('approvals'),filters:z.strictObject({
  section:z.enum(['open','mine','requests','history']),team:z.literal('all'),type:z.enum(['deadline','completion']),
  query:text,owner:text,actor:text,from:day,to:day,status:text
 })})
]);
type Staff=Pick<User,'id'|'role'|'branch_id'|'root_access'|'name'>&{
 manager_id:string|null;external_id:string|null;departments:BitrixWorkDepartment[]|null;
};

// Only explicit reporting lines and current directory membership grant access.
// Task visibility, delegation or temporary substitution never imply membership.
async function directory(){
 const rows=(await pool.query<Staff>(`SELECT u.id,u.role,u.name,u.branch_id,u.root_access,r.manager_id,
  l.external_id::text,p.profile->'departments' AS departments
  FROM users u LEFT JOIN ruspet_active_staff s ON s.id=u.id LEFT JOIN org_reporting r ON r.employee_id=u.id
  LEFT JOIN bitrix_user_links l ON l.user_id=u.id LEFT JOIN bitrix_work_profiles p ON p.user_id=u.id AND p.in_staff_roster
  WHERE s.id IS NOT NULL OR u.root_access`)).rows;
 const users=new Map(rows.map(u=>[u.id,u]));
 const groups=new Map<string,{label:string;members:Set<string>;head?:string}>();
 function add(id:string,label:string,user:string,head?:string){
  const group=groups.get(id)??{label,members:new Set<string>(),head};
  group.members.add(user);groups.set(id,group);
 }
 for(const u of rows){
  if(u.root_access)continue;
  if(u.manager_id)add('reports:'+u.manager_id,'Мои прямые подчинённые',u.id);
  if(u.departments?.some(d=>d.name&&d.id)){
   for(const d of u.departments)if(d.id&&d.name)add('department:'+d.id,d.name,u.id,d.headId);
  }else if(u.branch_id&&u.branch_id!==unassignedBranch)add('branch:'+u.branch_id,u.branch_id,u.id);
 }
 function allowed(author:string,id:string){
  const u=users.get(author),group=groups.get(id);
  if(!u||!group)return false;
  if(id.startsWith('reports:'))return id==='reports:'+author;
  return u.role==='director'||u.role==='admin'||!!u.root_access||
   (u.role==='branch_manager'||u.role==='sales_head')&&id==='branch:'+u.branch_id||
   !!u.external_id&&u.external_id===group.head;
 }
 return {users,groups,allowed};
}

export function preferenceRouter(){
 const router=Router();
 router.use((_req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
 router.get('/',async(req,res)=>{
  const user=req.actor;
  const settings=(await pool.query<Preference>('SELECT field,value,revision FROM workspace_preferences WHERE user_id=$1',[user.id])).rows;
  const {users,groups,allowed}=await directory();
  const audiences:Audience[]=[];
  for(const [id,g] of groups)if(allowed(user.id,id))audiences.push({id,label:g.label,size:g.members.size});
  const shared:DepartmentPreset[]=[];
  const admin=user.role==='admin'||user.root_access;
  const ids=[...groups].filter(([,g])=>g.members.has(user.id)).map(([id])=>id);
  const rows=await pool.query(`SELECT id,author_id,audience,scope,name,filters FROM department_presets
    WHERE author_id=$1 OR audience=ANY($2) OR $3 ORDER BY updated_at DESC`,[user.id,ids,!!admin]);
  for(const row of rows.rows){
   const canRemove=!!admin||row.author_id===user.id;
   if(!canRemove&&!allowed(row.author_id,row.audience))continue;
   const author=users.get(row.author_id)?.name??'Бывший сотрудник';
   const audience=row.audience.startsWith('reports:')?'Команда руководителя':groups.get(row.audience)?.label??'Отдел недоступен';
   shared.push({id:row.id,scope:row.scope,name:row.name,filters:row.filters,author,audience,canRemove});
  }
  res.json({account:user.id,settings,audiences,shared});
 });
 router.put('/',async(req,res)=>{
  const {field,value,revision,account}=setting.parse(req.body);
  assert(account===req.actor.id,403,'Учётная запись изменилась.');
  if(field.endsWith('-filter-presets')||field==='department-pins'){
   let parsed:unknown;
   try{parsed=JSON.parse(value);}catch{parsed=null;}
   if(field==='department-pins')z.array(z.string().uuid()).max(500).parse(parsed);
   else z.array(z.object({name,filters:z.record(z.string(),z.union([z.string(),z.boolean()])),pinned:z.boolean().optional()})).max(300).parse(parsed);
  }
  const result=await transaction(async db=>{
   await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[account]);
   const saved=(await db.query<Preference>('SELECT field,value,revision FROM workspace_preferences WHERE user_id=$1 AND field=$2',[account,field])).rows[0];
   if(saved?.value===value)return saved;
   assert((saved?.revision??0)===revision,409,'Настройка уже изменилась на другом устройстве.');
   if(value.length>(saved?.value.length??0)){
    const {rows:[size]}=await db.query('SELECT sum(length(value)) AS total FROM workspace_preferences WHERE user_id=$1 AND field<>$2',[account,field]);
    assert(Number(size.total)+value.length<=512000,413,'Слишком много сохранённых настроек.');
   }
   return (await db.query<Preference>(`INSERT INTO workspace_preferences(user_id,field,value) VALUES($1,$2,$3)
    ON CONFLICT(user_id,field) DO UPDATE SET value=excluded.value,revision=workspace_preferences.revision+1,updated_at=now()
    RETURNING field,value,revision`,[account,field,value])).rows[0];
  });
  res.json(result);
 });
 router.post('/shared',async(req,res)=>{
  const p=publish.parse(req.body);
  assert(p.account===req.actor.id&&(await directory()).allowed(req.actor.id,p.audience),403,'Нет прав на публикацию в этом отделе.');
  const saved=await pool.query(`INSERT INTO department_presets(id,author_id,audience,scope,name,filters)
   VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(author_id,audience,scope,name)
   DO UPDATE SET filters=excluded.filters,updated_at=now() RETURNING id`,[randomUUID(),req.actor.id,p.audience,p.scope,p.name,p.filters]);
  res.json(saved.rows[0]);
 });
 router.delete('/shared/:id',async(req,res)=>{
  const result=await pool.query('DELETE FROM department_presets WHERE id=$1 AND (author_id=$2 OR $3)',
   [z.string().uuid().parse(req.params.id),req.actor.id,req.actor.role==='admin'||!!req.actor.root_access]);
  assert(result.rowCount,404,'Фильтр не найден или нет прав.');
  res.json({ok:true});
 });
 return router;
}
