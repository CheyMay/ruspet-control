import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {Server} from 'node:http';
import pg from 'pg';
import type {ClientDialogue,DialogueEntry,DialogueImportReview,DialogueTaskProposal} from '../shared/client-dialogues.js';

const name='ruspet_dialogues_'+randomBytes(5).toString('hex'),okbName=name+'_okb';
const realFetch=globalThis.fetch;
const cookies=new Map<string,string>();
let connection:pg.Client,server:Server,base:string,own:string,other:string;
let db:typeof import('../server/db.js'),okb:typeof import('../server/okb.js');
let ingest:typeof import('../server/dialogue-ingestion.js'),scratch:string;
const requests:{route:string;body:string}[]=[];
const sourceToken='fixture-bearer-00000000000000000001';
const fixtureSource={id:'fixture-source',operators:{'extension-17':'anna','17':'anna'}};
const sourcePath='/api/integrations/v1/dialogues';
const item=(text:string,quote:string,segment=1)=>({text,quote,segment});
let answer:unknown;
const results=(output:unknown)=>Response.json({choices:[{message:{content:JSON.stringify(output)}}]});

async function request<T=ClientDialogue>(path:string,actor:string|null,method='GET',body?:unknown){
 const audio=body instanceof Blob?body:null;
 const response=await realFetch(base+path,{method,headers:{
  ...(actor?{Cookie:cookies.get(actor)!}:{}),
  ...(body===undefined?{}:{'content-type':audio?audio.type:'application/json'}),
 },body:audio??(body===undefined?undefined:JSON.stringify(body))});
 return {status:response.status,data:await response.json() as T};
}
const path=(company:string,id?:string)=>'/api/okb/companies/'+company+'/dialogues'+(id?'/'+id:'');
type Receipt={id:string;status:string;reviewReason:string|null;error:string|null};
async function sourceRequest(suffix:string,method='GET',body?:unknown,key:string|null=sourceToken){
 const audio=body instanceof Blob?body:null;
 const response=await realFetch(base+sourcePath+suffix,{method,headers:{
  ...(key?{Authorization:'Bearer '+key}:{}),
  ...(body===undefined?{}:{'content-type':audio?audio.type:'application/json'}),
 },body:audio??(body===undefined?undefined:JSON.stringify(body))});
 return {status:response.status,data:await response.json() as Receipt};
}

before(async()=>{
 const origin=process.env.DATABASE_URL??JSON.parse(await readFile('.local/connection.json','utf8')).url;
 connection=new pg.Client({connectionString:origin});
 await connection.connect();
 await connection.query('CREATE DATABASE '+name);
 await connection.query('CREATE DATABASE '+okbName);
 const url=new URL(origin);
 url.pathname='/'+name;process.env.DATABASE_URL=url.href;
 url.pathname='/'+okbName;process.env.OKB_DATABASE_URL=url.href;
 process.env.DEMO_AUTH='true';
 process.env.GROQ_API_KEY='fixture_dialogues';
 scratch=await mkdtemp(join(tmpdir(),'ruspet-dialogue-fixture-'));
 process.env.DIALOGUE_SOURCE_CONFIG_FILE=join(scratch,'source.json');
 await writeFile(process.env.DIALOGUE_SOURCE_CONFIG_FILE,JSON.stringify({...fixtureSource,token:sourceToken}));
 globalThis.fetch=async (input,options)=>{
  const uri=new URL(String(input));
  assert.equal(uri.hostname,'api.groq.com');
  if(options?.body instanceof FormData){
   assert.equal(options.body.get('response_format'),'verbose_json');
   assert.equal(options.body.get('timestamp_granularities[]'),'segment');
   requests.push({route:'audio',body:''});
   return Response.json({text:'Отправлю расчёт во вторник.',segments:[{start:12.4,text:'Отправлю расчёт во вторник.'}]});
  }
  requests.push({route:'analysis',body:String(options?.body??'')});
  return results(answer);
 };
 db=await import('../server/db.js');
 okb=await import('../server/okb.js');
 ingest=await import('../server/dialogue-ingestion.js');
 await (await import('../scripts/migrate.js')).migrate();
 await okb.migrateOkb();
 const seed=await import('../scripts/seed.js');
 await seed.seed();
 own=randomUUID();other=randomUUID();
 await okb.okbPool().query(`INSERT INTO companies(id,name,status,contact,notes,manager_id) VALUES
  ($1,'Фикстура 1','active','','','anna'),($2,'Фикстура 2','active','','','ivan')`,[own,other]);
 server=(await import('../server/app.js')).createApp().listen(0,'127.0.0.1');
 await new Promise<void>(resolve=>server.once('listening',resolve));
 base='http://127.0.0.1:'+(server.address() as {port:number}).port;
 for(const actor of ['anna','ivan','director']){
  const login=await realFetch(base+'/api/demo/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:actor})});
  assert.equal(login.status,200);
  cookies.set(actor,login.headers.get('set-cookie')!.split(';')[0]);
 }
});

after(async()=>{
 globalThis.fetch=realFetch;
 if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
 await okb?.closeOkb();await db?.pool.end();
 if(connection){
  await connection.query('DROP DATABASE IF EXISTS '+okbName);
  await connection.query('DROP DATABASE IF EXISTS '+name);
  await connection.end();
 }
 if(scratch)await rm(scratch,{recursive:true,force:true});
});

test('OKB call keeps its transcript on failed analysis and reuses a saved result',async()=>{
 const url=path(own,randomUUID());
 const metadata={kind:'call',title:'Расчёт поставки',agenda:'Стоимость доставки'};
 assert.equal((await request(url,null,'PUT',metadata)).status,401);
 assert.equal((await request(url,'anna','PUT',metadata)).data.state,'awaiting_audio');
 assert.equal((await request(url,'anna','PUT',metadata)).status,200);
 assert.equal((await request(url,'ivan')).status,404);
 const audio=new Blob(['RIFF\x00\x00\x00\x00WAVEfixture'],{type:'audio/wav'});
 assert.equal((await request(url+'/audio','ivan','PUT',audio)).status,404);
 assert.equal((await request(url+'/audio','anna','PUT',new Blob(['not audio'],{type:'audio/wav'}))).status,415);
 assert.equal((await request(url+'/audio','anna','PUT',audio)).data.segments[0].at,12.4);
 assert.equal((await request(url+'/audio','anna','PUT',audio)).status,200);
 assert.equal(requests.filter(call=>call.route==='audio').length,1);
 answer={unexpected:true};
 assert.equal((await request(url+'/analysis','anna','POST')).status,502);
 const failed=(await request(url,'anna')).data;
 assert.equal(failed.state,'analysis_failed');
 assert.equal(failed.transcript,'Отправлю расчёт во вторник.');
 answer={discussed:[item('Ошибка в цитате','Согласовали скидку')],commitments:[item('Отправить расчёт во вторник','Отправлю расчёт во вторник.')],
  openQuestions:[item('Подставной фрагмент','Отправлю расчёт',8)],missing:['p1','p1','p77']};
 const analyzed=(await request(url+'/analysis','anna','POST')).data;
 assert.equal(analyzed.state,'analyzed');
 assert.deepEqual(analyzed.analysis?.discussed,[]);
 assert.deepEqual(analyzed.analysis?.openQuestions,[]);
 assert.equal(analyzed.analysis?.commitments[0].at,12.4);
 assert.deepEqual(analyzed.analysis?.check,[{text:'Стоимость доставки',sourceId:null,quote:''}]);
 const before=requests.length;
 assert.equal((await request(url+'/analysis','anna','POST')).data.state,'analyzed');
 assert.equal(requests.length,before);
});

test('a later dialogue uses open questions only from prior entries of that company',async()=>{
 const firstId=randomUUID();
 for(const [company,id,actor,topic] of [[own,firstId,'anna','Кто организует доставку?'],[other,randomUUID(),'ivan','Чужая закрытая тема?']]){
  const url=path(company,id);
  const data={kind:'email',title:'Первая переписка',text:topic,occurredAt:'2026-12-01T10:00:00Z'};
  assert.equal((await request(url,actor,'PUT',data)).status,200);
  answer={discussed:[],commitments:[],openQuestions:[item(topic,topic)],missing:[]};
  assert.equal((await request(url+'/analysis',actor,'POST')).data.state,'analyzed');
 }
 const next=path(own,randomUUID());
 const metadata={kind:'message',title:'Повторный контакт',text:'Отправили образец.',occurredAt:'2026-12-02T10:00:00Z'};
 assert.equal((await request(next,'anna','PUT',metadata)).status,200);
 answer={discussed:[],commitments:[],openQuestions:[],missing:['p1','p2']};
 const analysis=(await request(next+'/analysis','anna','POST')).data.analysis!;
 assert.deepEqual(analysis.check,[{text:'Кто организует доставку?',quote:'Кто организует доставку?',sourceId:firstId}]);
 const content=requests.at(-1)?.body??'';
 assert.match(content,/Кто организует доставку/);
 assert.doesNotMatch(content,/Чужая закрытая тема/);
 const listing=await request<{items:DialogueEntry[]}>(path(own),'director');
 assert.equal(listing.status,200);
 assert.equal(listing.data.items.length,3);
 assert.equal(Object.hasOwn(listing.data.items[0],'transcript'),false);
 assert.equal((await request(path(other),'anna')).status,404);
 assert.equal((await request(path(other,firstId),'director')).status,404);
});

test('authenticated source matches a formatted number and creates one task from a grounded promise',async()=>{
 await okb.okbPool().query("UPDATE companies SET contact='8 (999) 000-10-01' WHERE id=$1",[own]);
 await okb.okbPool().query("INSERT INTO company_people(company_id,name,phone) VALUES($1,'Контакт 1','+7 999 000 10 01')",[own]);
 const quote='Отправлю расчёт 18.12.2026 в 16:00.';
 const event={externalId:'promised-quote',kind:'call',phone:'+7 (999) 000-10-01',occurredAt:'2026-12-14T11:00:00+03:00',
  title:'Срок отправки расчёта',operatorRef:'extension-17',segments:[{text:quote,at:9,speaker:'operator'}]};
 assert.equal((await sourceRequest('','POST',event,null)).status,401);
 assert.equal((await sourceRequest('','POST',event,'invalid-key')).status,401);
 const first=await sourceRequest('','POST',event);
 const receipt=first.data;
 assert.equal(first.status,202);
 assert.equal(receipt.status,'queued');
 const repeated=await sourceRequest('','POST',{...event,phone:'9990001001'});
 assert.equal(repeated.data.id,receipt.id);
 assert.equal((await sourceRequest('','POST',{...event,title:'Изменённый звонок'})).status,409);
 answer={
  discussed:[item('Отправка расчёта',quote)],
  commitments:[item('Отправить расчёт к 16 часам',quote)],
  openQuestions:[],missing:[],
  actions:[{...item('Отправить расчёт',quote),kind:'commitment',operatorResponsible:true,dateMention:'18.12.2026 в 16:00'},
   {...item('Ложное обещание','Такой фразы в записи нет.'),kind:'commitment',operatorResponsible:true,dateMention:null}],
 };
 assert.deepEqual((await Promise.all([ingest.runDialogueImportOnce(),ingest.runDialogueImportOnce()])).sort(),[false,true]);
 assert.equal((await sourceRequest('/'+receipt.id)).data.status,'done');
 const status=await (await import('../server/incoming-status.js')).incomingStatus();
 assert.equal(status.dialogues.state,'received');
 assert(status.dialogues.lastAt);
 assert(!JSON.stringify(status).includes(sourceToken));
 assert.equal((await sourceRequest('','POST',event)).data.status,'done');
 const stored=(await request(path(own,receipt.id),'anna')).data;
 assert.equal(stored.analysis?.commitments[0].at,9);
 assert.equal(stored.analysis?.actions?.length,1);
 const taskPath=path(own,receipt.id)+'/tasks';
 const {data:proposals}=await request<DialogueTaskProposal[]>(taskPath,'anna');
 assert.equal(proposals.length,1);
 const [proposal]=proposals;
 assert.equal(proposal.created,true);
 assert.ok(proposal.task_id);
 const {rows:[task]}=await db.pool.query('SELECT title,deadline,assignee_id,company_id FROM tasks WHERE id=$1',[proposal.task_id]);
 assert.deepEqual(task,{title:'Отправить расчёт',deadline:'2026-12-18T13:00:00.000Z',assignee_id:'anna',company_id:own});
 await request(taskPath+'/'+proposal.id,'anna','POST',{assigneeId:'anna',deadline:null});
 assert.equal((await db.pool.query("SELECT id FROM tasks WHERE company_id=$1 AND title='Отправить расчёт'",[own])).rowCount,1);
 assert.equal((await request(taskPath,'ivan')).status,404);
});

test('unmatched and shared numbers stay on review until a lead selects the company',async()=>{
 await okb.okbPool().query(`INSERT INTO company_people(company_id,name,phone) VALUES
  ($1,'Контакт 2','+79990001002'),($2,'Контакт 3','8 999 000 10 02')`,[own,other]);
 const baseEvent={kind:'call',title:'Входящий звонок',occurredAt:'2026-12-14T09:00:00Z'};
 const unknown=(await sourceRequest('','POST',{...baseEvent,externalId:'unknown',phone:'+79990001003'})).data;
 const shared=(await sourceRequest('','POST',{...baseEvent,externalId:'shared',phone:'+79990001002'})).data;
 assert.equal(unknown.reviewReason,'no_match');
 assert.equal(shared.reviewReason,'ambiguous');
 assert.equal((await request(path(own,shared.id),'anna')).status,404);
 const wav=new Blob(['RIFF\x00\x00\x00\x00WAVEfixture'],{type:'audio/wav'});
 assert.equal((await sourceRequest('/'+shared.id+'/audio','PUT',wav)).status,409);
 assert.equal((await request('/api/okb/dialogue-imports','anna')).status,403);
 const review=(await request<DialogueImportReview[]>('/api/okb/dialogue-imports','director')).data;
 assert.deepEqual(new Set(review.map(row=>row.id)),new Set([unknown.id,shared.id]));
 await okb.okbPool().query("UPDATE company_people SET archived_at=now() WHERE company_id=$1 AND phone='8 999 000 10 02'",[other]);
 const resolve=(id:string)=>'/api/okb/dialogue-imports/'+id+'/resolve';
 assert.equal((await request<Receipt>(resolve(shared.id),'director','POST',{})).data.status,'awaiting_audio');
 assert.equal((await request<Receipt>(resolve(unknown.id),'director','POST',{companyId:other})).data.status,'awaiting_audio');
 assert.equal((await request(resolve(unknown.id),'director','POST',{companyId:own})).status,409);
 assert.equal((await request(path(other,unknown.id),'ivan')).status,200);
});

test('the pull adapter imports audio and resumes analysis without a second transcription',async()=>{
 const {callProvider}=await import('../server/telephony.js');
 const event={externalId:'mz-call-501',kind:'call',phone:'+79990001001',occurredAt:'2026-12-14T11:00:00Z',title:'Исходящий звонок',operatorRef:'17'};
 let audioReads=0;
 const provider=callProvider('2026-12-14','https://recording.example',async(path,q)=>{
  assert.equal(path,'moizvonki/calls');assert.equal(q?.offset,'0');assert.equal(q?.date_to,'2026-12-14');
  const row={id:501,direction:1,answered:true,user_id:17,start_time:Date.parse(event.occurredAt)/1000,
   client_number:event.phone,recording:'https://recording.example/audio'};
  return {total_count:3,data:[row,{...row,id:502,recording:''}]};
 },async(_,options)=>{
  assert.equal(options?.headers,undefined);assert.equal(options?.redirect,'error');
  audioReads++;
  return new Response('RIFF\x00\x00\x00\x00WAVEfixture',{headers:{'content-type':'audio/wav'}});
 });
 const before=requests.filter(call=>call.route==='audio').length;
 assert.equal(await ingest.pullDialoguePage(fixtureSource,provider,null),'2');
 const receipt=(await sourceRequest('','POST',event)).data;
 assert.equal(receipt.status,'queued');
 assert.equal(await ingest.pullDialoguePage(fixtureSource,provider,null),'2');
 assert.equal(audioReads,1);
 answer={unexpected:true};
 assert.equal(await ingest.runDialogueImportOnce(),true);
 assert.equal((await request(path(own,receipt.id),'anna')).data.state,'analysis_failed');
 assert.equal((await sourceRequest('/'+receipt.id)).data.status,'queued');
 await okb.okbPool().query('UPDATE client_dialogue_imports SET retry_at=now() WHERE id=$1',[receipt.id]);
 const quote='Отправлю расчёт во вторник.';
 answer={discussed:[],commitments:[item('Отправить расчёт во вторник',quote)],openQuestions:[],missing:[],
  actions:[{...item('Отправить расчёт во вторник',quote),kind:'commitment',operatorResponsible:true,dateMention:'во вторник'}]};
 assert.equal(await ingest.runDialogueImportOnce(),true);
 assert.equal((await sourceRequest('/'+receipt.id)).data.status,'done');
 assert.equal(requests.filter(call=>call.route==='audio').length,before+1);
 const taskPath=path(own,receipt.id)+'/tasks';
 const {data:[suggestion]}=await request<DialogueTaskProposal[]>(taskPath,'anna');
 assert.equal(suggestion.created,false);
 assert.equal(suggestion.evidence.speaker,'unknown');
 assert.equal(suggestion.evidence.at,12.4);
 assert.equal(suggestion.deadline,null);
 assert.equal((await request(taskPath+'/'+suggestion.id,'anna','POST',{assigneeId:'anna',deadline:null})).status,200);
 assert.equal((await request<DialogueTaskProposal[]>(taskPath,'anna')).data[0].created,true);
});

test('a tagged messenger request enters the same history and creates a task with no invented deadline',async()=>{
 const quote='Пожалуйста, пришлите спецификацию.';
 const event={externalId:'message-1',kind:'message',phone:'+79990001001',occurredAt:'2026-12-14T12:00:00Z',title:'Сообщение клиента',
  operatorRef:'extension-17',segments:[{text:quote,speaker:'client'}]};
 const response=await sourceRequest('','POST',event);
 assert.equal(response.status,202);
 assert.equal(response.data.status,'queued');
 answer={discussed:[],commitments:[],openQuestions:[],missing:[],actions:[
  {...item('Отправить спецификацию',quote),kind:'request',operatorResponsible:true,dateMention:null},
 ]};
 assert.equal(await ingest.runDialogueImportOnce(),true);
 assert.equal((await sourceRequest('/'+response.data.id)).data.status,'done');
 const stored=(await request(path(own,response.data.id),'anna')).data;
 assert.equal(stored.kind,'message');
 assert.equal(stored.transcript,quote);
 const {data:[proposal]}=await request<DialogueTaskProposal[]>(path(own,response.data.id)+'/tasks','anna');
 assert.equal(proposal.created,true);
 assert.equal(proposal.deadline,null);
 assert.equal(proposal.assignee_id,'anna');
});

test('owner previews exact matches, rechecks identity and imports overlapping chat pages once',async()=>{
 const {previewTelephony,importTelephony}=await import('../server/client-telephony.js');
 const user={id:'director',role:'director',name:'Тест',branch_id:'hq',position:'',root_access:true} as const;
 const company=randomUUID(),target='Отдельная фирма';
 await okb.okbPool().query("INSERT INTO companies(id,name,status,contact,notes) VALUES ($1,$2,'active','','')",[company,target]);
 const q={from:'2026-12-01',to:'2026-12-02'};
 const endpoint='/api/okb/companies/'+company+'/telephony/';
 for(const op of ['preview','import'])assert.equal((await request(endpoint+op,'director','POST',q)).status,403);
 const row={id:'abc',company:target,phone:'79000222334',direction:'in',type:'chat',channel:'max',started_at:'2026-12-02T10:00:00Z',
  chat_id:'chat-1',message_id:'A',value:2,answered:false,manager:'Тест',recording_url:''};
 const read:typeof import('../server/telephony.js').readTelephony=async(route,params)=>{
  if(route==='telephony/report'){
   const data=params?.row_id?[row]:[row,{...row,company:target+' 2',id:'extra'}];
   return {total_count:data.length,data,sources:[{source:'max',failed:true}]};
  }
  assert.equal(route,'telephony/chats/chat-1/messages');
  return params?.before?{data:[{id:'B',direction:'out',at:'2026-12-01T10:00:00Z',text:'Ответ'}],has_more:false}:
   {data:[{id:'A',direction:'in',at:row.started_at,text:'Привет'}],has_more:true};
 };
 const page=await previewTelephony(user,company,q,read);
 assert.equal(page.excluded,1);assert.equal(page.rows.length,1);assert.equal(page.rows[0].match,'name');
 assert.equal(page.warnings.length,1);
 const input={...q,id:row.id,proof:page.rows[0].proof,confirmed:true};
 await assert.rejects(importTelephony(user,company,{...input,confirmed:false},read),/Подтвердите/);
 row.manager='Другой';
 await assert.rejects(importTelephony(user,company,input,read),/изменились/);
 row.manager='Тест';
 const first=await importTelephony(user,company,input,read);
 assert.equal(first.count,2);
 assert.equal((await importTelephony(user,company,input,read)).count,0);
 const transcript=(await request(path(company,first.id),'director')).data.transcript;
 assert.match(transcript!,/Сотрудник — Ответ\n.*Клиент — Привет/);
 const later={...q,from:q.to};row.value=1;
 const repeated=await previewTelephony(user,company,later,read);
 assert.deepEqual(await importTelephony(user,company,{...input,...later,proof:repeated.rows[0].proof},read),{id:first.id,count:0});
 assert.equal((await previewTelephony(user,company,later,read)).rows[0].saved,first.id);
 assert.equal((await previewTelephony(user,other,{...q,search:target},read)).rows.length,0);
 await okb.okbPool().query("UPDATE companies SET contact=$1 WHERE id=$2",[row.phone,other]);
 assert.equal((await previewTelephony(user,company,q,read)).rows.length,0);
});

test('phone calls only use trusted audio, retries reuse the dialogue, SMS matches the exact time',async()=>{
 const {previewTelephony,importTelephony}=await import('../server/client-telephony.js');
 const user={id:'director',role:'director',name:'Тест',branch_id:'hq',position:'',root_access:true} as const;
 const company=randomUUID(),target='Звонки и SMS',phone='79991117355';
 await okb.okbPool().query("INSERT INTO companies(id,name,status,contact,notes) VALUES ($1,$2,'active',$3,'')",[company,target,phone]);
 const q={from:'2026-12-01',to:'2026-12-02',search:phone};
 const row={id:'call1',company:target,phone,direction:'out',type:'call',channel:'mz',started_at:'2026-12-02T10:00:00Z',
  chat_id:'',message_id:'call-1',value:15,answered:true,manager:'Оператор',recording_url:'https://example.com/audio'};
 const read:typeof import('../server/telephony.js').readTelephony=async(route,params)=>{
  if(route==='telephony/report')return {data:[row],total_count:1};
  if(route==='moizvonki/sms/managers')return [{name:row.manager,manager_id:34}];
  assert.equal(route,'moizvonki/sms/managers/34/messages');assert.equal(params?.client_number,phone);
  return [{id:9,created_at:row.started_at,message_text:'Пришлите счёт',direction:1}];
 };
 const refused=await previewTelephony(user,company,q,read);
 assert.ok(refused.rows[0].unavailable);
 row.recording_url='https://ruspet.moizvonki.ru/test';
 const page=await previewTelephony(user,company,q,read);
 assert.equal(page.rows[0].match,'phone');assert.doesNotMatch(JSON.stringify(page),/recording_url|moizvonki/);
 const input={...q,id:row.id,proof:page.rows[0].proof,confirmed:false};
 const download:typeof fetch=async(_,options)=>{
  assert.equal(options?.redirect,'error');assert.equal(options?.headers,undefined);
  return new Response('ID3-audio',{headers:{'content-type':'audio/mpeg'}});
 };
 const previous=globalThis.fetch;
 try{
  globalThis.fetch=async()=>new Response('',{status:500});
  await assert.rejects(importTelephony(user,company,input,read,download),/без расшифровки/);
 }finally{globalThis.fetch=previous;}
 const saved=await importTelephony(user,company,input,read,download);
 assert.match((await request(path(company,saved.id),'director')).data.transcript!,/расчёт/);
 assert.equal((await importTelephony(user,company,input,read,download)).count,0);
 assert.equal((await okb.okbPool().query('SELECT id FROM client_dialogues WHERE company_id=$1',[company])).rowCount,1);
 row.id='sms1';row.type='sms';row.recording_url='';row.value=1;
 const sms=await previewTelephony(user,company,q,read);
 const result=await importTelephony(user,company,{...input,id:row.id,proof:sms.rows[0].proof},read);
 assert.match((await request(path(company,result.id),'director')).data.transcript!,/Пришлите счёт/);
});
