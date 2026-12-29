import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm,rmdir,writeFile} from 'node:fs/promises';
import type {Server} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import type {Task,User} from '../shared/types.js';
import {trainingMaterials} from '../shared/training-materials.js';
import {canWearSkin,petSkins} from '../shared/pet-skins.js';

const name='ruspet_time_test_'+randomBytes(5).toString('hex');
let admin:pg.Client,db:typeof import('../server/db.js'),server:Server,base:string;
let owner:User,staff:User,ownerCookie:string,staffCookie:string;
let time:typeof import('../server/owner-time.js');
let projectDocumentsDir:string;

async function http(path:string,cookie='',method='GET',body?:unknown,headers:Record<string,string>={}){
 return fetch(base+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json',...headers},
  body:body===undefined?undefined:JSON.stringify(body)});
}

before(async()=>{
 const connection=process.env.DATABASE_URL||JSON.parse(await readFile('.local/connection.json','utf8')).url;
 admin=new pg.Client({connectionString:connection});await admin.connect();await admin.query(`CREATE DATABASE ${name}`);
 const url=new URL(connection);url.pathname='/'+name;
 process.env.DATABASE_URL=url.toString();
 process.env.DEMO_AUTH='true';
 db=await import('../server/db.js');
 await (await import('../scripts/migrate.js')).migrate();
 await db.pool.query(`INSERT INTO users(id,name,role,branch_id,position,root_access)
  VALUES ('owner-root','Владелец','admin','','Владелец',true),('staff-admin','Администратор','admin','','Администратор',false)`);
 const people=(await db.pool.query<User>('SELECT * FROM users')).rows;
 owner=people.find(user=>user.root_access)!;staff=people.find(user=>!user.root_access)!;
 const password=randomBytes(24).toString('base64url');
 const hash=await (await import('../server/passwords.js')).hashPassword(password);
 await db.pool.query("INSERT INTO login_accounts(username,user_id,password_hash) VALUES('root',$1,$3),('staff.admin',$2,$3)",[owner.id,staff.id,hash]);
 await db.pool.query("UPDATE telegram_settings SET enabled=true,delivery=false WHERE id=1");
 await db.pool.query("INSERT INTO telegram_runtime(id,username,last_poll_at) VALUES(1,'fixture_owner_bot',now()) ON CONFLICT(id) DO UPDATE SET username=excluded.username");
 await db.pool.query("INSERT INTO telegram_binding(chat_id,user_id) VALUES('84201',$1),('84202',$2)",[owner.id,staff.id]);
 time=await import('../server/owner-time.js');
 projectDocumentsDir=await mkdtemp(join(tmpdir(),'ruspet-project-docs-'));
 server=(await import('../server/app.js')).createApp({projectDocumentsDir}).listen(0,'127.0.0.1');
 await new Promise<void>(done=>server.once('listening',done));
 base='http://127.0.0.1:'+(server.address() as {port:number}).port;
 const login=async(username:string)=>{
  const response=await http('/api/auth/login','','POST',{username,password});
  assert.equal(response.status,200);
  return response.headers.getSetCookie().find(cookie=>cookie.startsWith('ruspet_session='))!.split(';')[0];
 };
 ownerCookie=await login('root');staffCookie=await login('staff.admin');
});
test('only the owner can gift skins. Grants survive refresh without changing achievements or earned access',async()=>{
 const route='/api/owner/pet-skins',path=route+'/'+staff.id;
 const save=(previous:string[],granted:string[],cookie=ownerCookie)=>http(path,cookie,'PUT',{previous,granted});
 const pet=async(user:User)=>(await import('../server/owner-pet.js')).ownerPetProgress(db.pool,user,[],new Date());
 const gold=petSkins.find(s=>s.id==='gold')!;
 const initial=await pet(staff);
 assert.deepEqual(initial.grantedSkins,[]);
 assert.equal(canWearSkin(gold,initial.workStats,false),false);
 assert.equal((await http(route,staffCookie)).status,403);
 assert.equal((await http(path,staffCookie)).status,403);
 assert.equal((await save([],['gold'],staffCookie)).status,403);
 assert.equal((await http(path,ownerCookie,'PUT',{previous:[],granted:['gold']},{'X-Ruspet-View-As':staff.id})).status,403);
 assert.equal((await http(route+'/'+owner.id,ownerCookie)).status,404);
 assert.ok((await (await http(route,ownerCookie)).json()).some((person:User)=>person.id===staff.id));
 for(const invalid of [['unknown'],['gold','gold'],['sprout']])assert.equal((await save([],invalid)).status,400);
 assert.equal((await save([],['space','gold'])).status,200);
 assert.deepEqual((await (await http(path,ownerCookie)).json()).granted,['gold','space']);
 assert.equal((await save([],['santa'])).status,409);
 const after=await pet(staff);
 assert.deepEqual(after.workStats,initial.workStats);
 assert.deepEqual(after.achievements,initial.achievements);
 assert.deepEqual(after.grantedSkins,['gold','space']);
 assert.equal(canWearSkin(gold,after.workStats,false,after.grantedSkins),true);
 assert.deepEqual((await pet(owner)).grantedSkins,[]);
 assert.equal((await save(['space','gold'],[])).status,200);
 const cleared=await pet(staff);
 assert.equal(canWearSkin(gold,cleared.workStats,false,cleared.grantedSkins),false);
 assert.equal(canWearSkin(gold,{...cleared.workStats!,onTime:100},false,cleared.grantedSkins),true);
 assert.equal((await db.pool.query("SELECT 1 FROM task_events WHERE kind='pet_skins_changed' AND actor_id=$1",[owner.id])).rowCount,2);
});
after(async()=>{
 if(server)await new Promise<void>(done=>server.close(()=>done()));
 await db?.pool.end();
 if(admin){await admin.query(`DROP DATABASE IF EXISTS ${name}`);await admin.end();}
 if(projectDocumentsDir){
  await rm(join(projectDocumentsDir,'manifest.json'),{force:true});
  await rm(join(projectDocumentsDir,'handbook.zip'),{force:true});
  await rmdir(projectDocumentsDir);
 }
});

test('planner and owner credentials are private even from a regular admin',async()=>{
 assert.equal((await http('/time')).status,401);
 assert.equal((await http('/time',staffCookie)).status,403);
 assert.equal((await http('/time',ownerCookie)).status,200);
 assert.equal((await http('/api/time/month?month=2024-02',staffCookie)).status,403);
 assert.equal((await http('/api/time/report.csv?month=2024-02',staffCookie)).status,403);
 assert.equal((await http('/api/demo/login','','POST',{userId:owner.id})).status,403);
 assert.equal((await http('/api/bootstrap',staffCookie,'GET',undefined,{'X-Ruspet-View-As':owner.id})).status,403);
 assert.equal((await http('/api/telegram/pairing',staffCookie,'POST',{userId:owner.id})).status,403);
 assert.equal((await http('/api/system/access/'+owner.id+'/account',staffCookie,'POST',{username:'someone'})).status,403);
 const login=await import('../server/telegram-login.js');
 await assert.rejects(()=>login.setTelegramBinding(staff,owner.id,null),{status:403});
 const directory=await (await import('../server/system-status.js')).accessDirectory(staff);
 assert.ok(!directory.some(row=>row.id===owner.id));
});

test('training downloads require the owner and send only listed attachments',async()=>{
 for(const material of trainingMaterials){
  const path='/api/owner/training/'+material.id;
  assert.equal((await http(path)).status,401);
  assert.equal((await http(path,staffCookie)).status,403);
  const response=await http(path,ownerCookie);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.match(response.headers.get('content-disposition')??'',/attachment/);
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0,material.file.endsWith('.pdf')?5:2).toString(),material.file.endsWith('.pdf')?'%PDF-':'PK');
 }
 assert.equal((await http('/api/owner/training/unknown',ownerCookie)).status,404);
 assert.equal((await http('/api/owner/training/all',ownerCookie,'GET',undefined,{'X-Ruspet-View-As':staff.id})).status,403);
});

test('project documents are listed and delivered only to the owner',async()=>{
 const prefix='/api/owner/project-documents';
 assert.deepEqual(await (await http(prefix,ownerCookie)).json(),[]);
 const manifest=[{id:'handbook',file:'handbook.zip',download:'РУСПЭТ — карты.zip',title:'Карты',detail:'Комплект'}];
 const bytes=Buffer.from('PK example document');
 await writeFile(join(projectDocumentsDir,'handbook.zip'),bytes);
 await writeFile(join(projectDocumentsDir,'manifest.json'),JSON.stringify(manifest));
 for(const path of [prefix,prefix+'/handbook']){
  assert.equal((await http(path)).status,401);
  assert.equal((await http(path,staffCookie)).status,403);
  assert.equal((await http(path,ownerCookie,'GET',undefined,{'X-Ruspet-View-As':staff.id})).status,403);
 }
 assert.deepEqual(await (await http(prefix,ownerCookie)).json(),[{id:'handbook',title:'Карты',detail:'Комплект',format:'ZIP'}]);
 const download=await http(prefix+'/handbook',ownerCookie);
 assert.equal(download.status,200);
 assert.equal(download.headers.get('cache-control'),'private, no-store');
 assert.match(download.headers.get('content-disposition')??'',/attachment/);
 assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);
 assert.equal((await http(prefix+'/unknown',ownerCookie)).status,404);
 await writeFile(join(projectDocumentsDir,'manifest.json'),JSON.stringify([{...manifest[0],file:'../handbook.zip'}]));
 assert.equal((await http(prefix+'/handbook',ownerCookie)).status,503);
});

test('backfill hours, retain checklist, protect concurrent work and export a whole leap month',async()=>{
 const before=await (await http('/api/time/month?month=2026-11',ownerCookie)).json();
 assert.equal(before.days[12].plan.length,10);
 assert.equal(before.days[12].plan.flatMap((block:{items:unknown[]})=>block.items).length,18);
 const plan=[{title:'Работа',start:'09:30',end:'10:00',items:[{id:'a',text:'Проверка',done:true}]}];
 assert.equal((await http('/api/time/days/2024-02-29/plan',ownerCookie,'PUT',plan)).status,200);
 const first=await http('/api/time/days/2024-02-29/work',ownerCookie,'PUT',{minutes:450,note:'=2+2',loggedAt:null});
 assert.equal(first.status,200);
 assert.equal((await first.json()).minutes,450);
 const stale=await http('/api/time/days/2024-02-29/work',ownerCookie,'PUT',{minutes:0,note:'',loggedAt:null});
 assert.equal(stale.status,409);
 const zero=await http('/api/time/days/2024-02-28/work',ownerCookie,'PUT',{minutes:0,note:'Выходной',loggedAt:null});
 assert.equal(zero.status,200);
 const {days}=await (await http('/api/time/month?month=2024-02',ownerCookie)).json();
 assert.equal(days.length,29);
 assert.equal(days[0].minutes,null);
 assert.equal(days[27].minutes,0);
 assert.deepEqual(days[28].plan,plan);
 const csv=await (await http('/api/time/report.csv?month=2024-02',ownerCookie)).text();
 assert.match(csv,/"2024-02-29";"7:30";"'=2\+2"/);
 assert.match(csv,/"2024-02-28";"0:00";"Выходной"/);
 assert.match(csv,/"Итого";"7:30"/);
});

test('21:00 Moscow claims one owner prompt, and a late reply goes to the original day once',async()=>{
 const sent:{chat:string;text:string}[]=[];
 const send=async(chat:string,text:string)=>{sent.push({chat,text});return 4321;};
 await time.sendOwnerTimePrompt(new Date('2024-03-01T17:59:59Z'),send);
 assert.equal(sent.length,0);
 const at21=new Date('2024-03-01T18:00:00Z');
 await Promise.all([time.sendOwnerTimePrompt(at21,send),time.sendOwnerTimePrompt(at21,send)]);
 assert.equal(sent.length,1);
 assert.equal(sent[0].chat,'84201');
 assert.match(sent[0].text,/01\.03\.2024/);
 const answer={message_id:4322,date:Date.parse('2024-03-02T06:00:00Z')/1000,text:'7,5\nОтчёт — готов',
  chat:{id:84201,type:'private'},from:{id:84201},reply_to_message:{message_id:4321,from:{is_bot:true}}};
 assert.equal(await time.ownerTimeReply(staff,answer),null);
 assert.equal(await time.ownerTimeReply(owner,{...answer,from:{id:84202}}),null);
 assert.match((await time.ownerTimeReply(owner,answer))!,/01\.03\.2024/);
 const {days}=await (await http('/api/time/month?month=2024-03',ownerCookie)).json();
 assert.equal(days[0].minutes,450);
 assert.equal(days[0].note,'Отчёт — готов');
 assert.equal(days[1].minutes,null);
 assert.equal((await http('/api/time/days/2024-03-01/work',ownerCookie,'PUT',{minutes:480,note:'Правка',loggedAt:days[0].loggedAt})).status,200);
 assert.match((await time.ownerTimeReply(owner,answer))!,/уже обработан/);
 const updated=await (await http('/api/time/month?month=2024-03',ownerCookie)).json();
 assert.equal(updated.days[0].minutes,480);
 for(const day of ['02','03'])await time.sendOwnerTimePrompt(new Date('2024-03-'+day+'T18:00:00Z'),send);
 assert.equal(sent.length,1);
 assert.equal((await http('/api/time/reminders',ownerCookie,'PUT',{enabled:false})).status,200);
 await time.sendOwnerTimePrompt(new Date('2024-03-04T18:00:00Z'),send);
 assert.equal(sent.length,1);
});

test('pet progress is personal for root and staff and stays hidden in employee preview',async()=>{
 const {defaultRules}=await import('../server/domain.js');
 await db.pool.query('INSERT INTO rule_versions(config,author_id) VALUES($1,$2)',[defaultRules,owner.id]);
 const create=async(id:string,assignee:string,creator:string,status:Task['status'],plan:string|null=null)=>
  (await db.pool.query<Task>(`INSERT INTO tasks(id,title,description,branch_id,assignee_id,creator_id,planned_end,status,priority,code)
   VALUES($1,$1,'','',$2,$3,$4,$5,'normal','') RETURNING *`,[id,assignee,creator,plan,status])).rows[0];
 const accessTask=await create('pet-plan',owner.id,staff.id,'active');
 const detail=await (await http('/api/tasks/pet-plan',ownerCookie)).json();
 assert.equal(detail.personalPlan.needsAcceptance,false);
 const plannedAt=new Date(Date.now()+60*60_000).toISOString();
 const plan={epoch:accessTask.assignment_epoch,revision:0,plannedAt,durationMinutes:30,accept:false};
 assert.equal((await http('/api/tasks/pet-plan/personal-plan',staffCookie,'PUT',plan)).status,403);
 assert.equal((await http('/api/tasks/pet-plan/personal-plan',ownerCookie,'PUT',plan)).status,200);

 const dayPlan='2026-03-05T13:00:00+03:00';
 const submitted=await create('pet-submitted',owner.id,staff.id,'review',dayPlan);
 const open=await create('pet-open',owner.id,owner.id,'active',dayPlan);
 const past=await create('pet-past',owner.id,owner.id,'completed',dayPlan);
 const reviewed=await create('pet-reviewed',staff.id,owner.id,'completed',dayPlan);
 const neighbor=await create('pet-neighbor',staff.id,staff.id,'active',dayPlan);
 const log=async(task:Task,actor:string,kind:string,status:Task['status'],at:string)=>{
  const id=randomUUID();
  await db.pool.query('INSERT INTO task_events(id,task_id,actor_id,kind,message,data,created_at) VALUES($1,$2,$3,$4,$4,$5,$6)',
   [id,task.id,actor,kind,{before:{...task,status,deadline:dayPlan}},at]);
  return id;
 };
 const morning='2026-03-05T02:00:00Z';
 await log(submitted,owner.id,'review_submitted','active',morning);
 await log(submitted,owner.id,'review_submitted','active','2026-03-05T03:00:00Z');
 await log(past,owner.id,'task_completed','active','2026-03-04T20:59:59Z');
 await log(reviewed,owner.id,'task_completed','review',morning);
 await log(neighbor,staff.id,'review_submitted','active',morning);
 const retracted=await log(open,owner.id,'task_completed','active',morning);
 const undoId=randomUUID();
 await db.pool.query(`INSERT INTO undo_actions(id,task_id,actor_id,label,before_state,after_state,undone_at)
  VALUES($1,$2,$3,'Тест','{}','{}',now())`,[undoId,open.id,owner.id]);
 await db.pool.query('INSERT INTO event_retractions(event_id,undo_id) VALUES($1,$2)',[retracted,undoId]);

 const {ownerPetProgress}=await import('../server/owner-pet.js');
 const pet=await ownerPetProgress(db.pool,owner,[submitted,open,past,reviewed,neighbor],new Date(morning));
 assert.equal(pet.day,'2026-03-05');
 assert.deepEqual(pet.plan.map(({id,done})=>[id,done]),[['pet-open',false],['pet-submitted',true]]);
 assert.deepEqual(pet.achievements.tenTasks,{count:2,earnedAt:null});
 assert.deepEqual(pet.workStats,{delivered:1,onTime:1,reviewed:1,holiday:0});
 assert.equal(pet.achievements.onTime.count,2);
 assert.equal(pet.achievements.reviewer.count,1);
 assert.equal(pet.achievements.firstTask.earnedAt,'2026-03-04T20:59:59.000Z');

 const snapshot=async(cookie:string,headers?:Record<string,string>)=>{
  const response=await http('/api/bootstrap?view=workspace',cookie,'GET',undefined,headers);
  assert.equal(response.status,200);
  return response.json();
 };
 const rootWorkspace=await snapshot(ownerCookie);
 const staffWorkspace=await snapshot(staffCookie);
 const preview=await snapshot(ownerCookie,{'X-Ruspet-View-As':staff.id});
 assert.equal(rootWorkspace.pet.achievements.onTime.count,2);
 assert.equal(staffWorkspace.pet.achievements.firstTask.count,1);
 assert.equal(staffWorkspace.pet.achievements.onTime.count,1);
 assert.equal(staffWorkspace.pet.achievements.reviewer.count,0);
 assert.equal(staffWorkspace.pet.hoursDestination,'calendar');
 const personalDay=new Date().toISOString();
 const justStaff=await create('pet-current-staff',staff.id,owner.id,'active',personalDay);
 const justOwner=await create('pet-current-owner',owner.id,staff.id,'active',personalDay);
 const staffPlan=(await snapshot(staffCookie)).pet.plan.map((item:{id:string})=>item.id);
 assert(staffPlan.includes(justStaff.id));
 assert(!staffPlan.includes(justOwner.id));
 assert.equal(Object.hasOwn(preview,'pet'),false);

 const {petHoliday}=await import('../shared/owner-pet.js');
 assert.deepEqual(['2026-12-19','2026-12-20','2027-01-10','2027-01-11'].map(petHoliday),[false,true,true,false]);
 const holidayTask=await create('pet-santa',owner.id,staff.id,'review');
 await log(holidayTask,owner.id,'review_submitted','active','2026-12-19T21:00:00Z');
 const afterHoliday=await ownerPetProgress(db.pool,owner,[holidayTask],new Date('2027-01-11T12:00:00Z'));
 assert.equal(afterHoliday.workStats?.holiday,1);
});

test('pet streaks use distinct captured workdays, the evening cutoff and unretracted results',async()=>{
 const {capturePetDays,ownerPetDaily}=await import('../server/owner-pet-days.js');
 const workdays=['2026-03-06','2026-03-09','2026-03-10','2026-03-11'];
 const eventIds:string[]=[];
 for(const [index,day] of workdays.entries()){
  const taskId='streak-task-'+index;
  const task=(await db.pool.query<Task>(`INSERT INTO tasks(id,title,description,branch_id,assignee_id,creator_id,deadline,status,priority,code)
   VALUES($1,$1,'','',$2,$2,$3,'active','normal','') RETURNING *`,[taskId,owner.id,day+'T08:30:00+03:00'])).rows[0];
  const morning=new Date(day+'T09:00:00+03:00');
  await capturePetDays([owner],morning,'18:00');
  // A later reload must not replace the target with the completed state.
  await db.pool.query("UPDATE tasks SET status='completed' WHERE id=$1",[taskId]);
  await capturePetDays([owner],new Date(day+'T10:00:00+03:00'),'18:30');
  await db.pool.query('INSERT INTO owner_time_days(user_id,work_date,worked_minutes) VALUES($1,$2,480) ON CONFLICT(user_id,work_date) DO UPDATE SET worked_minutes=480',[owner.id,day]);
  const eventId=randomUUID();eventIds.push(eventId);
  await db.pool.query(`INSERT INTO task_events(id,task_id,actor_id,kind,message,data,created_at)
   VALUES($1,$2,$3,'task_completed','Фикстура',$4,$5)`,
   [eventId,taskId,owner.id,{before:task,after:{...task,status:'completed'}},day+(index===3?'T18:05:00+03:00':'T16:30:00+03:00')]);
 }
 const qualified=await ownerPetDaily(db.pool,owner,new Date('2026-03-10T19:00:00+03:00'));
 assert.equal(qualified.daily.fullStreak,3);
 assert.equal(qualified.daily.overdueStreak,3);
 assert.equal(qualified.daily.score,120);
 assert(qualified.streakBadge('overdue',3).earnedAt);
 const missed=await ownerPetDaily(db.pool,owner,new Date('2026-03-11T21:00:00+03:00'));
 assert.equal(missed.daily.overdueStreak,0);
 assert.equal(missed.daily.fullStreak,0);
 assert.equal(missed.daily.bestOverdue,3);
 assert.equal(missed.daily.goals.find(goal=>goal.id==='overdue')?.state,'missed');
 const undoId=randomUUID();
 await db.pool.query("INSERT INTO undo_actions(id,task_id,actor_id,label,before_state,after_state,undone_at) VALUES($1,'streak-task-1',$2,'Фикстура','{}','{}',now())",[undoId,owner.id]);
 await db.pool.query('INSERT INTO event_retractions(event_id,undo_id) VALUES($1,$2)',[eventIds[1],undoId]);
 const corrected=await ownerPetDaily(db.pool,owner,new Date('2026-03-11T21:00:00+03:00'));
 assert.equal(corrected.daily.bestOverdue,1);
 assert.equal(corrected.streakBadge('overdue',3).earnedAt,null);
 assert.equal(corrected.daily.score,100);
});

test('owner pet shows active task reminders and the hours prompt only while hours are missing',async()=>{
 const {ownerPetProgress}=await import('../server/owner-pet.js');
 const day='2026-08-03';
 await db.pool.query('INSERT INTO owner_time_preferences(user_id,reminders) VALUES($1,true) ON CONFLICT(user_id) DO UPDATE SET reminders=true',[owner.id]);
 const task=(await db.pool.query<Task>("SELECT * FROM tasks WHERE id='pet-open'")).rows[0];
 const due=day+'T21:00:00+03:00',expires=day+'T22:00:00+03:00';
 const reminder=randomUUID();
 await db.pool.query("INSERT INTO task_alerts(id,dedupe_key,recipient_id,task_id,kind,body,due_at,expires_at) VALUES($1,$2,$3,$4,'task','Согласованный звонок',$5,$6)",
  [reminder,'fixture-pet:'+reminder,owner.id,task.id,due,expires]);
 const now=new Date(day+'T21:10:00+03:00');
 const first=await ownerPetProgress(db.pool,owner,[task],now);
 assert.deepEqual(first.reminders.map(item=>item.kind),['reminder','clock']);
 assert.equal(first.reminders[0].text,'Согласованный звонок');
 await db.pool.query('INSERT INTO owner_time_days(user_id,work_date,worked_minutes) VALUES($1,$2,480)',[owner.id,day]);
 await db.pool.query('UPDATE task_alerts SET acknowledged_at=$2 WHERE id=$1',[reminder,now.toISOString()]);
 assert.deepEqual((await ownerPetProgress(db.pool,owner,[task],now)).reminders,[]);
});

test('staff daily goals use their own hours and sales roles can earn a full day without an hours goal',async()=>{
 const {capturePetDays,ownerPetDaily}=await import('../server/owner-pet-days.js');
 const {ownerPetProgress}=await import('../server/owner-pet.js');
 const sales=(await db.pool.query<User>(`INSERT INTO users(id,name,role,branch_id,position)
  VALUES ('pet-fixture-sales','Фикстура продаж','employee','Тест','Менеджер по продажам') RETURNING *`)).rows[0];
 const day='2026-08-04',evening=new Date(day+'T21:00:00+03:00');
 const tasks:Task[]=[];
 for(const user of [staff,sales]){
  const task=(await db.pool.query<Task>(`INSERT INTO tasks(id,title,description,branch_id,assignee_id,creator_id,deadline,status,priority,code)
   VALUES($1,$1,'',$2,$3,$3,$4,'active','normal','') RETURNING *`,
   ['pet-goal-'+user.id,user.branch_id,user.id,day+'T08:30:00+03:00'])).rows[0];
  tasks.push(task);
 }
 await capturePetDays([staff,sales],new Date(day+'T09:00:00+03:00'),'18:00');
 for(const task of tasks){
  await db.pool.query("UPDATE tasks SET status='completed' WHERE id=$1",[task.id]);
  await db.pool.query(`INSERT INTO task_events(id,task_id,actor_id,kind,message,data,created_at)
   VALUES($1,$2,$3,'task_completed','Фикстура',$4,$5)`,
   [randomUUID(),task.id,task.assignee_id,{before:task,after:{...task,status:'completed'}},day+'T16:30:00+03:00']);
 }
 const salesProgress=await ownerPetProgress(db.pool,sales,tasks,evening);
 assert.equal(salesProgress.daily.fullStreak,1);
 assert.equal(salesProgress.daily.scoreToday,30);
 assert(!salesProgress.daily.goals.some(goal=>goal.id==='hours'));
 assert(!salesProgress.reminders.some(reminder=>reminder.kind==='clock'));
 assert.equal(salesProgress.hoursDestination,undefined);

 // An owner-plan entry for the same date cannot satisfy a staff calendar goal.
 await db.pool.query('INSERT INTO owner_time_days(user_id,work_date,worked_minutes) VALUES($1,$2,480)',[staff.id,day]);
 const before=await ownerPetProgress(db.pool,staff,tasks,evening);
 assert.equal(before.daily.fullStreak,0);
 assert.equal(before.daily.goals.find(goal=>goal.id==='hours')?.state,'open');
 assert.equal(before.reminders.find(reminder=>reminder.kind==='clock')?.to,'calendar');
 await db.pool.query("INSERT INTO staff_work_days(user_id,work_date,worked_minutes,note) VALUES($1,$2,480,'')",[staff.id,day]);
 const after=await ownerPetDaily(db.pool,staff,evening);
 assert.equal(after.daily.fullStreak,1);
 assert.equal(after.daily.scoreToday,40);
 assert.equal(after.daily.goals.find(goal=>goal.id==='hours')?.state,'done');
});
