import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import type {Server} from 'node:http';
import pg from 'pg';
import type {ClientDialogue,DialogueEntry} from '../shared/client-dialogues.js';

const name='ruspet_dialogues_'+randomBytes(5).toString('hex'),okbName=name+'_okb';
const realFetch=globalThis.fetch;
const cookies=new Map<string,string>();
let connection:pg.Client,server:Server,base:string,own:string,other:string;
let db:typeof import('../server/db.js'),okb:typeof import('../server/okb.js');
const requests:{route:string;body:string}[]=[];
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
