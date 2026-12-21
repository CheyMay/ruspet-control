import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import type {Server} from 'node:http';
import pg from 'pg';
import type {User} from '../shared/types.js';
import {taskNumber} from '../shared/task-number.js';

const name='ruspet_creator_views_'+randomBytes(6).toString('hex');
let admin:pg.Client,server:Server,origin:string,db:typeof import('../server/db.js'),service:typeof import('../server/service.js');
let viewer:User,creator:User,owner:User,other:User,assignee:User;
const cookies=new Map<string,string>();
async function api(user:User,path:string,method='GET',body?:unknown){
 const response=await fetch(origin+'/api'+path,{method,headers:{Cookie:cookies.get(user.id)??'','Content-Type':'application/json'},
  body:body===undefined?undefined:JSON.stringify(body)});
 return {status:response.status,body:await response.json() as any};
}

before(async()=>{
 const url=new URL(process.env.DATABASE_URL??JSON.parse(await readFile('.local/connection.json','utf8')).url);
 assert.equal(url.hostname,'127.0.0.1');
 admin=new pg.Client({connectionString:url.toString()});await admin.connect();await admin.query('CREATE DATABASE '+name);
 url.pathname='/'+name;process.env.DATABASE_URL=url.toString();process.env.DEMO_AUTH='true';
 db=await import('../server/db.js');await (await import('../scripts/migrate.js')).migrate();
 const seed=await import('../scripts/seed.js');await seed.seed();
 owner=seed.demoUsers.find(user=>user.id==='admin')!;
 other=seed.demoUsers.find(user=>user.id==='ivan')!;
 assignee=seed.demoUsers.find(user=>user.id==='denis')!;
 const create=async(id:string,name:string)=>(await db.pool.query<User>(`INSERT INTO users(id,name,role,branch_id,position)
  VALUES($1,$2,'employee','Москва','Сотрудник фикстуры') RETURNING *`,[id,name])).rows[0];
 viewer=await create('fixture-viewer','  Небольсина   ЕЛИЗАВЕТА ');
 creator=await create('fixture-creator','Сергей Степанов');
 // Replay the release migration over an already populated test directory.
 await db.transaction(async conn=>{
  await conn.query('DROP TABLE task_creator_views');
  await conn.query(await readFile(new URL('../server/migrations/065_task_creator_views.sql',import.meta.url),'utf8'));
 });
 service=await import('../server/service.js');
 server=(await import('../server/app.js')).createApp().listen(0,'127.0.0.1');
 await new Promise<void>(resolve=>server.once('listening',resolve));
 origin='http://127.0.0.1:'+(server.address() as {port:number}).port;
 for(const person of [viewer,creator,owner,other]){
  const login=await fetch(origin+'/api/demo/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:person.id})});
  assert.equal(login.status,200);cookies.set(person.id,login.headers.get('set-cookie')!.split(';')[0]);
 }
});
after(async()=>{
 if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
 await db?.pool.end();
 if(admin){await admin.query('DROP DATABASE IF EXISTS '+name);await admin.end();}
});

test('creator views include completed tasks by that creator only and grant read access in web and bot',async()=>{
 const workflow=await import('../server/workflow.js');
 const bot=await import('../server/bot.js');
 const create=(actor:User,title:string,target=assignee)=>workflow.createTask(actor,{title,description:'Описание для чтения',
  assigneeId:target.id,price:100,deadline:null,plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null});
 const task=await create(creator,'Расчёт по заявке');
 const completed=await create(creator,'Закрытый расчёт');
 await db.pool.query("UPDATE tasks SET status='completed',completed_at=now() WHERE id=$1",[completed.id]);
 const unrelated=await create(owner,'Другая задача с тем же исполнителем');
 const assignedToCreator=await create(owner,'Назначена Сергею',creator);
 const checklist=await create(creator,'Чек-лист для клиента');
 const views=(await service.bootstrap(viewer,true)).creatorTaskViews;
 assert.deepEqual(views,[{id:creator.id,name:creator.name}]);
 assert(!(await service.visibleTasks(viewer)).some(taskItem=>taskItem.id===task.id),'keeps existing operational scopes intact');

 const list=await api(viewer,'/task-creator-views/'+creator.id+'/tasks');
 assert.equal(list.status,200,JSON.stringify(list.body));
 assert.deepEqual(list.body.tasks.map((item:{id:string})=>item.id).sort(),[task.id,completed.id,checklist.id].sort());
 assert(list.body.tasks.every((item:{workspace_read_only?:boolean})=>item.workspace_read_only));
 const detail=await api(viewer,'/tasks/'+task.id);
 assert.equal(detail.status,200);
 assert.equal(detail.body.task.workspace_read_only,true);
 assert.equal(detail.body.editAccess.canEdit,false);
 assert.equal((await api(viewer,'/tasks/'+task.id+'/discussion')).status,200);
 assert([403,404].includes((await api(viewer,'/tasks/'+task.id+'/comments','POST',{body:'Попытка записи'})).status));
 assert([403,404].includes((await api(viewer,'/tasks/'+task.id+'/approvals','POST',{
  type:'deadline',expectedVersion:1,reason:'Попытка изменить срок',proposedDeadline:new Date(Date.now()+86400000).toISOString()
 })).status));
 for(const id of [unrelated.id,assignedToCreator.id])assert.equal((await api(viewer,'/tasks/'+id)).status,404);
 assert.equal((await api(other,'/task-creator-views/'+creator.id+'/tasks')).status,404);
 assert.equal((await api(other,'/tasks/'+task.id)).status,404);
 const home=await bot.botView(viewer,'telegram:fixture-creator-view');
 const teamEntry=home.buttons.flat().find(item=>item.text==='Задачи команды');
 assert(teamEntry);
 assert(!home.buttons.flat().some(item=>item.text==='Задачи · '+creator.name));
 const team=await bot.botClick(viewer,'telegram:fixture-creator-view',teamEntry.token);
 assert.match(team.text,/Задачи команды/);
 assert(!team.buttons.flat().some(item=>item.text==='Отчёт команды'));
 const entry=team.buttons.flat().find(item=>item.text==='Задачи · '+creator.name);
 assert(entry);
 await assert.rejects(()=>bot.botView(other,'telegram:fixture-creator-view',{op:'team'}),/недоступны/);
 await assert.rejects(()=>bot.botView(viewer,'telegram:fixture-creator-view',{op:'tasks',owner:assignee.id}),/вне доступной команды/);
 const screen=await bot.botClick(viewer,'telegram:fixture-creator-view',entry.token);
 assert(screen.buttons.flat().some(item=>item.text==='К задачам команды'));
 const open=screen.buttons.flat().find(item=>item.text==='#'+taskNumber(detail.body.task));
 assert(open);
 const card=await bot.botClick(viewer,'telegram:fixture-creator-view',open.token);
 assert.match(card.text,/Описание для чтения/);
 assert(!card.buttons.flat().some(item=>/завершить|редактировать|сдать/i.test(item.text)));
 assert.equal((await api(viewer,'/task-creator-views','PUT',{viewerId:viewer.id,creatorId:creator.id,enabled:false})).status,403);
 assert.equal((await api(owner,'/task-creator-views','PUT',{viewerId:viewer.id,creatorId:creator.id,enabled:false})).status,200);
 assert.equal((await api(viewer,'/tasks/'+task.id)).status,404);
 await assert.rejects(()=>bot.botClick(viewer,'telegram:fixture-creator-view',open.token),/недоступна/);
 await assert.rejects(()=>bot.botClick(viewer,'telegram:fixture-creator-view',teamEntry.token),/недоступны/);
});
