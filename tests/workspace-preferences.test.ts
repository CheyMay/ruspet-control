import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import pg from 'pg';
import {mergePresets} from '../web/workspace-sync.js';

test('legacy browser lists merge once and preserve conflicting names',()=>{
 const first={name:'Мои',filters:{query:'a'},pinned:true},second={...first,filters:{query:'b'}};
 const merged=JSON.parse(mergePresets(JSON.stringify([first]),JSON.stringify([first,second])));
 assert.deepEqual(merged,[first,{...second,name:'Мои (2)'}]);
});

test('installed app and all notification entry points use the full workspace',async()=>{
 const manifest=JSON.parse(await readFile('web/public/manifest.webmanifest','utf8'));
 assert.equal(manifest.id,'/mobile');assert.equal(manifest.start_url,'/?full=1');
 const source=await readFile('web/public/sw.js','utf8');
 const handlers:Record<string,(e:unknown)=>void>={};
 let opened='';
 const self={location:{origin:'https://example.test'},navigator:{userAgent:'Android Mobile'},
  clients:{matchAll:async()=>[],openWindow:async(url:string)=>{opened=url;}},
  addEventListener:(key:string,fn:(event:unknown)=>void)=>{handlers[key]=fn;}};
 runInNewContext(source,{URL,self});
 for(const [tag,view] of [['ruspet-task-acceptance','tasks'],['ruspet-staff-review','registrations'],['ruspet-approvals','notifications'],['ruspet-deadlines','notifications']]){
  let wait:Promise<void>|undefined;
  handlers.notificationclick({notification:{close(){},tag},waitUntil:(p:Promise<void>)=>{wait=p;}});
  await wait;
  const url=new URL(opened);
  assert.equal(url.pathname,'/');assert.equal(url.searchParams.get('full'),'1');assert.equal(url.searchParams.get('view'),view);
  if(view==='tasks')assert.equal(url.searchParams.get('filter'),'unaccepted');
 }
});

test('workspace settings follow the account, department filters follow current membership',async t=>{
 const database='ruspet_preferences_'+randomBytes(5).toString('hex');
 const current=process.env.DATABASE_URL||JSON.parse(await readFile('.local/connection.json','utf8')).url;
 const admin=new pg.Client({connectionString:current});
 await admin.connect();await admin.query('CREATE DATABASE '+database);
 t.after(async()=>{await admin.query('DROP DATABASE IF EXISTS '+database);await admin.end();});
 const url=new URL(current);url.pathname='/'+database;process.env.DATABASE_URL=url.href;process.env.DEMO_AUTH='false';
 const {pool}=await import('../server/db.js');
 await (await import('../scripts/migrate.js')).migrate();
 const hash=await (await import('../server/passwords.js')).hashPassword(database);
 for(const id of ['chief','employee','outside']){
  await pool.query('INSERT INTO users (id,name,role,branch_id,position) VALUES($1,$1,$2,$3,$1)',
   [id,id==='chief'?'branch_manager':'employee',id==='outside'?'B':'A']);
  await pool.query('INSERT INTO login_accounts(username,user_id,password_hash) VALUES($1,$1,$2)',[id,hash]);
 }
 const server=(await import('../server/app.js')).createApp().listen(0,'127.0.0.1');
 await new Promise<void>(r=>server.once('listening',r));
 try{
  const api='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api';
  const client=async(username:string)=>{
   const response=await fetch(api+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password:database})});
   assert.equal(response.status,200);
   const cookie=response.headers.getSetCookie().find(c=>c.startsWith('ruspet_session='))!.split(';')[0];
   return (method='GET',body?:unknown,path='')=>fetch(api+'/workspace-preferences'+path,{method,
    headers:{cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  };
  const chief=await client('chief'),employee=await client('employee'),outside=await client('outside');
  const pref={account:'chief',field:'task-columns-widths',value:'{"title":312}',revision:0};
  assert.equal((await chief('PUT',pref)).status,200);
  assert.equal((await chief('PUT',{...pref,value:'{}'})).status,409);
  assert.equal((await employee('PUT',pref)).status,403);
  assert.equal((await chief('PUT',{...pref,field:'session'})).ok,false);
  assert.equal((await (await chief()).json()).settings[0].value,pref.value);
  assert.deepEqual((await (await employee()).json()).settings,[]);
  const pub={account:'chief',scope:'approvals',audience:'branch:A',name:'Переносы',filters:{
   section:'mine',team:'all',type:'deadline',query:'',owner:'all',actor:'all',from:'',to:'',status:'all'}};
  assert.equal((await employee('POST',{...pub,account:'employee'},'/shared')).status,403);
  assert.equal((await chief('POST',{...pub,audience:'branch:B'},'/shared')).status,403);
  const saved=await chief('POST',pub,'/shared');assert.equal(saved.status,200);
  const {id}=await saved.json();
  assert.equal((await (await employee()).json()).shared[0].id,id);
  assert.deepEqual((await (await outside()).json()).shared,[]);
  assert.equal((await employee('DELETE',undefined,'/shared/'+id)).status,404);
  await pool.query("UPDATE users SET branch_id='B' WHERE id='employee'");
  assert.deepEqual((await (await employee()).json()).shared,[]);
  assert.equal((await chief('DELETE',undefined,'/shared/'+id)).status,200);
 }finally{
  await new Promise<void>(r=>server.close(()=>r()));await pool.end();
 }
});
