import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import type {Server} from 'node:http';
import pg from 'pg';

const database='ruspet_voice_test_'+randomBytes(5).toString('hex'),realFetch=globalThis.fetch;
let db:typeof import('../server/db.js'),master:pg.Client,server:Server,site:string,cookie:string,own:string,foreign:string;
const wav=Buffer.from('RIFF0000WAVE','ascii');
const request=(path:string,method='GET',body?:unknown)=>realFetch(site+path,{method,headers:{Cookie:cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
const audio=(id:string,bytes:Uint8Array=wav)=>realFetch(site+'/api/bot/voice?channel=mobile',{method:'POST',
 headers:{Cookie:cookie,'Content-Type':'audio/wav','X-Voice-Input-Id':id},body:new Uint8Array(bytes)});
before(async()=>{
 const connection=process.env.DATABASE_URL||JSON.parse(await readFile('.local/connection.json','utf8')).url;
 master=new pg.Client({connectionString:connection});await master.connect();await master.query(`CREATE DATABASE ${database}`);
 const url=new URL(connection);url.pathname='/'+database;process.env.DATABASE_URL=url.toString();
 process.env.DEMO_AUTH='true';process.env.WEB_VOICE_ENABLED='true';process.env.WEB_VOICE_USER_IDS='anna';
 process.env.GROQ_API_KEY='FIXTURE_ONLY';delete process.env.GROQ_TUNNEL_PORT;delete process.env.GROQ_HTTPS_PROXY;
 db=await import('../server/db.js');await(await import('../scripts/migrate.js')).migrate();
 const fixtures=await import('../scripts/seed.js');await fixtures.seed();
 const service=await import('../server/service.js');
 const allowed=await service.visibleTasks(fixtures.demoUsers.find(u=>u.id==='anna')!);
 own=allowed[0].id;
 foreign=(await service.visibleTasks(fixtures.demoUsers.find(u=>u.id==='admin')!)).find(t=>!allowed.some(a=>a.id===t.id))!.id;
 server=(await import('../server/app.js')).createApp().listen(0,'127.0.0.1');await new Promise<void>(done=>server.once('listening',done));
 site='http://127.0.0.1:'+(server.address() as {port:number}).port;
 const login=await request('/api/demo/login','POST',{userId:'anna'});
 assert.equal(login.status,200);cookie=login.headers.getSetCookie()[0].split(';')[0];
});
after(async()=>{
 globalThis.fetch=realFetch;
 if(server)await new Promise<void>(done=>server.close(()=>done()));
 await db?.pool.end();
 if(master){await master.query(`DROP DATABASE IF EXISTS ${database}`);await master.end();}
});

test('staff and the owner can record private meetings, with recording controlled by the owner',async()=>{
 const owner='fixture-owner';
 const session=randomBytes(32).toString('hex');
 await db.pool.query("INSERT INTO users(id,name,role,branch_id,position,root_access) VALUES($1,'Владелец','admin','Офис','Владелец',true)",[owner]);
 await db.pool.query("INSERT INTO login_accounts(username,user_id,password_hash) VALUES($1,$1,'fixture')",[owner]);
 await db.pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
  [createHash('sha256').update(session).digest('hex'),owner]);
 const ownerRequest=(route:string,method='GET',body?:unknown)=>realFetch(site+route,{method,
  headers:{Cookie:'ruspet_session='+session,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const scope='/api/owner';
 const meetings=scope+'/meetings';
 const unauthenticated=await realFetch(site+meetings);
 assert.equal(unauthenticated.status,401);
 const staffList=await request(meetings);
 assert.equal(staffList.status,200);
 assert.deepEqual(await staffList.json(),{items:[],enabled:true});
 const viewAs=await realFetch(site+meetings,{headers:{Cookie:'ruspet_session='+session,'X-Ruspet-View-As':'anna'}});
 assert.equal(viewAs.status,403);
 assert.equal((await request(scope+'/controls')).status,403);
 const admin=(await db.pool.query("SELECT * FROM users WHERE id='admin'")).rows[0];
 const access=await ownerRequest(scope+'/staff-permissions/admin','PUT',{version:admin.version,analytics:'company',undo:true});
 assert.equal(access.status,200);
 const {analyticsAccess}=await import('../server/analytics-scope.js');
 assert.equal(await analyticsAccess(await access.json(),db.pool),'company');
 assert.equal((await ownerRequest(scope+'/staff-permissions/admin','PUT',{version:admin.version,analytics:'role',undo:false})).status,409);

 const id=randomUUID(),meeting=meetings+'/'+id;
 assert.equal((await request(meetings,'POST',{id:randomUUID(),title:'Чужая задача',taskId:foreign})).status,404);
 assert.equal((await ownerRequest(meetings,'POST',{id,title:'План работы',ownerId:'another-owner'})).status,403);
 assert.equal((await ownerRequest(meetings,'POST',{id,title:'План работы',ownerId:owner,taskId:foreign})).status,201);
 assert.equal((await request(meetings+'?task='+encodeURIComponent(foreign))).status,404);
 const taskMeetings=await (await ownerRequest(meetings+'?task='+encodeURIComponent(foreign))).json();
 assert.deepEqual(taskMeetings.items.map((item:{id:string})=>item.id),[id]);
 assert.equal((await request(meetings,'POST',{id,title:'Чужая запись',ownerId:owner})).status,403);
 assert.equal((await request(meetings,'POST',{id,title:'Совпавший черновик',ownerId:'anna'})).status,404);
 const sent:string[]=[];
 let providerUnavailable=true;
 let transcript='Обсудили отчёт.';
 let summary='Пожалуйста, пришлите данные о ходе совещания.';
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async (url,options)=>{
  sent.push(String(url));
  if(String(url).endsWith('/transcriptions'))return providerUnavailable?new Response(null,{status:503}):Response.json({text:transcript});
  assert(String(url).endsWith('/chat/completions'));
  assert.equal(JSON.parse(String(options?.body)).response_format.type,'json_object');
  return Response.json({choices:[{message:{content:summary}}]});
 };
 const part=(n:number,path=meeting,accountCookie='ruspet_session='+session)=>realFetch(site+path+'/parts/'+n,{method:'PUT',body:new Uint8Array(wav),
  headers:{Cookie:accountCookie,'Content-Type':'audio/wav'}});
 try{
  assert.equal((await request(meeting)).status,404);
  assert.equal((await part(0,meeting,cookie)).status,404);
  assert.equal((await request(meeting+'/finish','POST',{parts:1})).status,404);
  assert.equal((await request(meeting+'/summary','POST',{})).status,404);
  assert.equal((await request(meeting,'DELETE')).status,404);
  assert.equal((await part(1)).status,409);
  assert.equal((await ownerRequest(meeting+'/finish','POST',{parts:2})).status,409);
  assert.equal((await part(0)).status,502);
  assert.equal((await (await ownerRequest(meeting)).json()).part_count,0);
  providerUnavailable=false;
  assert.equal((await part(0)).status,200);
  assert.equal((await part(0)).status,200);
  assert.equal(sent.length,2);
  assert.equal((await request(meeting)).status,404);
  const finished=await ownerRequest(meeting+'/finish','POST',{parts:1});
  assert.equal(finished.status,200);assert.equal((await finished.json()).transcript,'Обсудили отчёт.');
  assert.equal((await ownerRequest(meeting+'/summary','POST',{})).status,502);
  assert.equal((await (await ownerRequest(meeting)).json()).summary,null);
  summary=JSON.stringify({discussed:[],decisions:[],actions:[]});
  assert.equal((await ownerRequest(meeting+'/summary','POST',{})).status,422);
  summary=JSON.stringify({discussed:['Отчёт.'],decisions:[],actions:[]});
  assert.equal((await (await ownerRequest(meeting+'/summary','POST',{})).json()).summary,'Обсудили\n• Отчёт.');

  const quietId=randomUUID(),quietMeeting=meetings+'/'+quietId;
  transcript='Продолжение следует...';
  assert.equal((await ownerRequest(meetings,'POST',{id:quietId,title:'Тихая запись',ownerId:owner})).status,201);
  assert.equal((await part(0,quietMeeting)).status,200);
  const quietFinished=await ownerRequest(quietMeeting+'/finish','POST',{parts:1});
  assert.equal(quietFinished.status,200);
  assert.equal((await quietFinished.json()).transcript,'');
  await db.pool.query('UPDATE owner_meetings SET summary=$2 WHERE id=$1',[quietId,'Пожалуйста, пришлите данные о ходе совещания.']);
  const quietSaved=await (await ownerRequest(quietMeeting)).json();
  assert.equal(quietSaved.summary,null);
  assert.equal(quietSaved.has_summary,false);
  assert.equal((await ownerRequest(quietMeeting+'/summary','POST',{})).status,422);
  assert.equal(sent.length,6);

  const staffId=randomUUID(),staffMeeting=meetings+'/'+staffId;
  assert.equal((await request(meetings,'POST',{id:staffId,title:'Совещание сотрудника',ownerId:'anna'})).status,201);
  transcript='Обсудили отчёт.';
  assert.equal((await part(0,staffMeeting,cookie)).status,200);
  const staffFinished=await request(staffMeeting+'/finish','POST',{parts:1});
  assert.equal(staffFinished.status,200);
  assert.equal((await staffFinished.json()).transcript,transcript);
  assert.equal((await (await request(staffMeeting+'/summary','POST',{})).json()).summary,'Обсудили\n• Отчёт.');
  assert.deepEqual((await (await request(meetings)).json()).items.map((item:{id:string})=>item.id),[staffId]);
  assert.equal((await ownerRequest(staffMeeting)).status,404);

  const flags=await (await ownerRequest(scope+'/controls')).json();
  assert.equal((await ownerRequest(scope+'/controls','PUT',{...flags,meetings:false,web_voice:false})).status,200);
  assert.equal((await ownerRequest(meetings,'POST',{id:randomUUID(),title:'Новое'})).status,409);
  assert.equal((await request(meetings,'POST',{id:randomUUID(),title:'Новое сотрудника'})).status,409);
  assert.equal((await (await request(meetings)).json()).enabled,false);
  assert.equal((await request(staffMeeting)).status,200);
  assert.equal((await request(staffMeeting,'DELETE')).status,200);
  assert.equal((await request('/api/bot/voice')).status,200);
  assert.equal((await (await request('/api/bot/voice')).json()).enabled,false);
  assert.equal((await ownerRequest(meeting)).status,200);
  const updated=await (await ownerRequest(scope+'/controls')).json();
  assert.equal((await ownerRequest(scope+'/controls','PUT',{...updated,meetings:true,web_voice:true})).status,200);
 }finally{globalThis.fetch=originalFetch;}
});

test('mobile voice validates audio, checks access, drafts once and writes only on confirmation',async()=>{
 let transcript='Добавь комментарий к задаче '+own+': Тестовая запись с телефона.';
 let calls=0;
 globalThis.fetch=async(url,options)=>{
  assert.equal(String(url),'https://api.groq.com/openai/v1/audio/transcriptions');
  const form=options?.body as FormData;assert.equal(form.get('language'),'ru');
  assert.equal((form.get('file') as File).name,'voice.wav');
  calls++;return Response.json({text:transcript});
 };
 assert.equal((await audio(randomUUID(),new Uint8Array([1,2,3]))).status,415);
 assert.equal(calls,0);
 const count=async()=>(await db.pool.query("SELECT count(*)::int n FROM comments WHERE task_id=$1 AND body='Тестовая запись с телефона.'",[own])).rows[0].n;
 const id=randomUUID(),draft=await audio(id);assert.equal(draft.status,200);
 const screen=await draft.json();
 assert.match(screen.text,/Добавить комментарий/);
 assert.equal(await count(),0);
 assert.deepEqual(await (await audio(id)).json(),screen);assert.equal(calls,1);
 const token=screen.buttons.flat().find((b:{text:string})=>b.text==='Подтвердить и отправить').token;
 assert.equal((await request('/api/bot/click','POST',{token})).status,409);
 assert.equal((await request('/api/bot/click?channel=mobile','POST',{token})).status,200);
 assert.equal((await request('/api/bot/click?channel=mobile','POST',{token})).status,200);
 assert.equal(await count(),1);
 transcript='Добавь комментарий к задаче '+foreign+': Чужая задача недоступна.';
 assert.equal((await audio(randomUUID())).status,404);
 assert.equal((await realFetch(site+'/api/bot/voice')).status,401);
});

test('parallel retries of the same voice recording share one transcription and draft',async()=>{
 let calls=0;
 globalThis.fetch=async()=>{
  calls++;
  await new Promise(resolve=>setTimeout(resolve,50));
  return Response.json({text:'Добавь комментарий к задаче '+own+': Связь восстановилась.'});
 };
 const id=randomUUID();
 const responses=await Promise.all([audio(id),audio(id)]);
 assert.ok(responses.every(response=>response.status===200));
 const screens=await Promise.all(responses.map(response=>response.json()));
 assert.deepEqual(screens[0],screens[1]);
 assert.equal(calls,1);
 const comments=await db.pool.query("SELECT count(*)::int n FROM comments WHERE body='Связь восстановилась.'");
 assert.equal(comments.rows[0].n,0);
});

test('Telegram voice uses the same transcription adapter after a bounded binary GET',async()=>{
 const {transcribeTelegramVoice}=await import('../server/telegram-voice.js');
 const requests:string[]=[];
 globalThis.fetch=async(url,options)=>{
  requests.push(String(url));
  if(String(url).startsWith('https://api.telegram.org/file/')){
   assert.equal(options?.method,'GET');
   return new Response('OggS synthetic',{headers:{'content-type':'audio/ogg'}});
  }
  assert.equal(((options?.body as FormData).get('file') as File).name,'voice.ogg');
  return Response.json({text:'Голосовой ответ.'});
 };
 const text=await transcribeTelegramVoice('anna',{file_id:'fixture',duration:1},async()=>({file_path:'voice/fixture.oga'}),async()=>'FIXTURE');
 assert.equal(text,'Голосовой ответ.');
 await assert.rejects(()=>transcribeTelegramVoice('anna',{file_id:'fixture',duration:91},async()=>({}),async()=>'FIXTURE'),/90 секунд/);
 assert.equal(requests.length,2);
});

test('voice resolves inflected customer names, preserves the draft and shows only accessible tasks',async()=>{
 const bot=await import('../server/bot.js');
 const {parseVoiceIntent}=await import('../server/voice-intent.js');
 const actor=(await db.pool.query("SELECT * FROM users WHERE id='anna'")).rows[0];
 const ids=(await db.pool.query<{id:string}>("SELECT id FROM tasks WHERE assignee_id='anna' AND status='active' ORDER BY id LIMIT 2")).rows.map(row=>row.id);
 assert.equal(ids.length,2);
 await db.pool.query("UPDATE tasks SET source_fields=jsonb_build_object('Компания','ООО «Ладога»') WHERE id=ANY($1)",[[...ids,foreign]]);
 const command='Добавь комментарий к задаче по клиенту Ладоге: клиент подтвердил объём.';
 const channel='voice-customer';
 await bot.botView(actor,channel,{op:'task',id:own});
 const first=await bot.botVoiceDraft(actor,channel,command,'customer-1');
 assert.match(first.text,/Выберите задачу/);
 assert(!first.buttons.flat().some(button=>button.text.startsWith('#'+foreign+' ·')));
 assert.deepEqual(await bot.botVoiceDraft(actor,channel,command,'customer-1'),first);
 const choice=first.buttons.flat().find(button=>button.text.startsWith('#'+ids[1]+' ·'))!;
 assert(choice);
 await assert.rejects(()=>bot.botClick(actor,'other-channel',choice.token),/устарела/);
 const draft=await bot.botClick(actor,channel,choice.token);
 assert.match(draft.text,/клиент подтвердил объём/i);
 assert(draft.text.includes('#'+ids[1]));
 const confirmation=draft.buttons.flat().find(button=>button.text==='Подтвердить и отправить')!;
 const count=async()=>(await db.pool.query("SELECT count(*)::int n FROM comments WHERE task_id=$1 AND body='клиент подтвердил объём.'",[ids[1]])).rows[0].n;
 assert.equal(await count(),0);
 assert.deepEqual(await bot.botClick(actor,channel,choice.token),draft);
 await bot.botClick(actor,channel,confirmation.token);
 await bot.botClick(actor,channel,confirmation.token);
 assert.equal(await count(),1);
 const parsed=parseVoiceIntent('Перенеси задачу по компании Ладоге на завтра в 15:00. Причина: ждём оплату. План: подготовлю документы.');
 assert.equal(parsed?.lookup,'Ладоге');
 assert.match(parsed?.values.deadline||'',/15:00$/);
 assert.equal(parsed?.values.reason,'ждём оплату');
 assert.equal(parsed?.values.plan,'подготовлю документы');
 assert.equal(parseVoiceIntent('Добавь комментарий Ладога: клиент подтвердил объём.')?.lookup,'Ладога');
});

test('an unknown customer can be corrected without repeating the voice message',async()=>{
 const bot=await import('../server/bot.js');
 const actor=(await db.pool.query("SELECT * FROM users WHERE id='anna'")).rows[0];
 const channel='voice-retry';
 const missing=await bot.botVoiceDraft(actor,channel,'Добавь комментарий по клиенту Ненайденный: макет принят заказчиком.','missing-client');
 assert.match(missing.text,/подходящих задач не нашёл/);
 const button=missing.buttons.flat().find(item=>item.text==='Отмена')!;
 const recovered=await bot.botText(actor,channel,own,'corrected-id');
 assert.match(recovered.text,/макет принят заказчиком/);
 assert(recovered.text.includes('#'+own));
 await assert.rejects(()=>bot.botClick(actor,channel,button.token),/отменён или заменён/);
});

test('Moscow deadlines accept short numeric dates and reject invalid times',async()=>{
 const {parseMoscowInput}=await import('../server/bot-voice-actions.js');
 const now=new Date('2026-11-29T21:30:00.000Z');
 for(const input of ['завтра в 15','01.12.26 15:00','011226 1500','01.12.2026 15:00','01/12/26 в 15.00 МСК']){
  assert.equal(parseMoscowInput(input,now),'2026-12-01T12:00:00.000Z',input);
 }
 assert.equal(parseMoscowInput('011226',now,{defaultTime:'18:00'}),'2026-12-01T15:00:00.000Z');
 for(const input of ['011226 15:99','011226 24:00','011226 15:00 лишний текст','01.12.2 15:00']){
  assert.throws(()=>parseMoscowInput(input,now,{defaultTime:'18:00'}),/Дата и время по Москве/,input);
 }
 assert.throws(()=>parseMoscowInput('31.02.27 15:00',now),/Такой даты или времени нет/);
 assert.throws(()=>parseMoscowInput('291126 23:59',now),/должны быть в будущем/);
});

test('voice creates a personal task once and carries a partial deadline into the next answer',async()=>{
 const bot=await import('../server/bot.js'),channel='mobile-creation';
 const actor=(await db.pool.query("SELECT * FROM users WHERE id='anna'")).rows[0];
 const admin=(await db.pool.query("SELECT * FROM users WHERE id='admin'")).rows[0];
 const buttons=(view:Awaited<ReturnType<typeof bot.botView>>)=>view.buttons.flat();
 const confirm=async(view:Awaited<ReturnType<typeof bot.botView>>,user=actor)=>bot.botClick(user,channel,buttons(view).find(b=>b.text==='Подтвердить и отправить')!.token);
 const title='Сверить цены по голосовой команде';
 const draft=await bot.botVoiceDraft(actor,channel,`Поставь себе задачу ${title} Цена пять тысяч Срок завтра в 15 часов`,'create-voice');
 assert.match(draft.text,/Исполнитель:/);
 assert.match(draft.text,/5000/);
 assert.equal((await db.pool.query('SELECT count(*)::int n FROM tasks WHERE title=$1',[title])).rows[0].n,0);
 const result=await confirm(draft);
 assert.deepEqual(await confirm(draft),result);
 const rows=(await db.pool.query('SELECT * FROM tasks WHERE title=$1',[title])).rows;
 assert.equal(rows.length,1);
 const task=rows[0];assert.equal(task.assignee_id,actor.id);assert.equal(Number(task.price),5000);
 assert.match(result.text,/поставлена/);
 const denied=await bot.botVoiceDraft(actor,channel,'Поставь задачу: Проверить договор. Исполнитель Несуществующий Сотрудник. Цена 100.','outside-scope');
 assert.match(denied.text,/Имя и фамилия исполнителя/);
 assert.equal(buttons(denied).some(b=>b.text==='Подтвердить и отправить'),false);
 const assigned=await bot.botVoiceDraft(admin,channel,'Поставь задачу: Проверить договор. Исполнитель anna. Цена 100.','inside-scope');
 assert.match(assigned.text,new RegExp(actor.name));
 assert.ok(buttons(assigned).some(b=>b.text==='Подтвердить и отправить'));
 await bot.clearBotDraft(actor,channel);
 await bot.botView(actor,channel,{op:'task',id:task.id});
 const partial=await bot.botVoiceDraft(actor,channel,'Перенеси эту задачу на послезавтра. Причина: поставка задержалась. План: сверю остатки и пришлю итог.','transfer-voice');
 assert.match(partial.text,/Дата уже указана/);
 assert.match(partial.text,/поставка задержалась/);
 const ready=await bot.botVoiceDraft(actor,channel,'в четыре дня','transfer-time');
 assert.match(ready.text,/16:00/);
 assert.ok(buttons(ready).some(b=>b.text==='Подтвердить и отправить'));
 assert.equal((await db.pool.query('SELECT deadline FROM tasks WHERE id=$1',[task.id])).rows[0].deadline,task.deadline);
});

test('explicit personal reminders work with general Telegram delivery disabled',async()=>{
 const bot=await import('../server/bot.js'),reminders=await import('../server/reminders.js'),channel='mobile-reminders';
 const actor=(await db.pool.query("SELECT * FROM users WHERE id='anna'")).rows[0];
 const task=(await db.pool.query("SELECT id FROM tasks WHERE creator_id='anna' AND id LIKE 'L-%' ORDER BY created_at DESC LIMIT 1")).rows[0];
 const buttons=(view:Awaited<ReturnType<typeof bot.botView>>)=>view.buttons.flat();
 const confirm=(view:Awaited<ReturnType<typeof bot.botView>>)=>bot.botClick(actor,channel,buttons(view).find(b=>b.text==='Подтвердить и отправить')!.token);
 const draft=await bot.botVoiceDraft(actor,channel,`Напомни по задаче ${task.id} завтра в 10:00.`,'single-reminder');
 assert.match(draft.text,/Разовое напоминание|разовое напоминание/);
 await confirm(draft);await confirm(draft);
 const once=(await db.pool.query("SELECT * FROM task_alerts WHERE task_id=$1 AND dedupe_key LIKE 'task-once:%'",[task.id])).rows;
 assert.equal(once.length,1);
 await db.pool.query('UPDATE telegram_settings SET enabled=true,delivery=false');
 assert.equal((await reminders.pendingAlerts(actor,new Date(once[0].due_at),5,false))[0].id,once[0].id);
 const pilot=await import('../server/telegram-pilot.js');
 await db.pool.query("INSERT INTO telegram_binding(chat_id,user_id) VALUES('85001','anna')");
 process.env.TELEGRAM_BOT_TOKEN='FIXTURE_ONLY';delete process.env.TELEGRAM_PROXY_URL;
 const sent:string[]=[];
 globalThis.fetch=async(url,options)=>{
  assert.equal(String(url),'https://api.telegram.org/botFIXTURE_ONLY/sendMessage');
  const body=JSON.parse(String(options?.body));assert.equal(body.chat_id,'85001');sent.push(body.text);
  return Response.json({ok:true,result:{message_id:101}});
 };
 try{
  await pilot.deliver(new Date(once[0].due_at));
  await pilot.deliver(new Date(once[0].due_at));
  assert.equal(sent.length,1);assert.match(sent[0],/Напоминание по задаче/);
 }finally{globalThis.fetch=realFetch;}
 const recurring=await bot.botVoiceDraft(actor,channel,`Напомни по задаче ${task.id} каждый понедельник и среду в девять на две недели.`,'weekly-reminder');
 await confirm(recurring);
 const schedule=(await db.pool.query('SELECT days,times,weeks,personal_delivery FROM task_reminders WHERE task_id=$1',[task.id])).rows[0];
 assert.deepEqual(schedule,{days:[1,3],times:['09:00'],weeks:2,personal_delivery:true});
 const cancellation=await bot.botVoiceDraft(actor,channel,`Отмени напоминание по задаче ${task.id}.`,'cancel-reminder');
 const cancel=buttons(cancellation).find(b=>b.text.startsWith('Отменить '))!;
 await bot.botClick(actor,channel,cancel.token);
 assert.ok((await db.pool.query('SELECT canceled_at FROM task_alerts WHERE id=$1',[once[0].id])).rows[0].canceled_at);
 assert.equal((await reminders.pendingAlerts(actor,new Date(once[0].due_at),5,false)).length,0);
});

test('voice planning previews a personal day in the open card and the bot confirms it without changing the deadline',async()=>{
 const title='Уточнить дату поставки по плану';
 const due=new Date(Date.now()+5*86400000).toISOString();
 await db.pool.query("INSERT INTO tasks(id,title,description,branch_id,assignee_id,creator_id,deadline,status,priority,code) VALUES('875699',$1,'','Москва','anna','anna',$2,'active','normal','РЗМ*')",[title,due]);
 let text='Запланируй на завтра';
 globalThis.fetch=async()=>Response.json({text});
 const response=await realFetch(site+'/api/voice/transcript?mode=command',{method:'POST',
  headers:{Cookie:cookie,'Content-Type':'audio/wav'},body:new Uint8Array(wav)});
 assert.equal(response.status,200);
 const tomorrow=new Date(Date.now()+27*3600000).toISOString().slice(0,10);
 assert.deepEqual((await response.json()).command,{type:'plan',date:tomorrow});
 text='Запланируй задачу 875699 на завтра';
 const draft=await audio(randomUUID());
 assert.equal(draft.status,200);
 const screen=await draft.json();
 const save=screen.buttons.flat().find((button:{text:string})=>button.text==='Сохранить день');
 assert(save,screen.text);
 const plan=async()=>db.pool.query("SELECT planned_at FROM personal_task_plans WHERE task_id='875699'");
 assert.equal((await plan()).rowCount,0);
 const saved=await request('/api/bot/click?channel=mobile','POST',{token:save.token});
 assert.equal(saved.status,200);
 assert.equal(new Date(+new Date((await plan()).rows[0].planned_at)+3*3600000).toISOString().slice(0,10),tomorrow);
 assert.equal(new Date((await db.pool.query("SELECT deadline FROM tasks WHERE id='875699'")).rows[0].deadline).toISOString(),due);
});

test('task composer voice draft normalizes the deadline and does not create a task',async()=>{
 const title='Проверить договор из голосового черновика';
 globalThis.fetch=async()=>Response.json({text:'Надо поставить задачу себе. Название: '+title+'. Цена 1500. Срок завтра в 16:00.'});
 const response=await realFetch(site+'/api/voice/transcript?mode=task',{method:'POST',
  headers:{Cookie:cookie,'Content-Type':'audio/wav'},body:new Uint8Array(wav)});
 assert.equal(response.status,200);
 const draft=await response.json();
 assert.equal(draft.values.title,title);
 assert.equal(draft.assigneeId,'anna');
 assert.equal(draft.values.price,'1500');
 assert.match(draft.deadline,/T16:00:00\+03:00$|T13:00:00.000Z$/);
 assert.equal((await db.pool.query('SELECT count(*)::int n FROM tasks WHERE title=$1',[title])).rows[0].n,0);
});

test('root and personal logins use one working user ID and keep separate owner access',async()=>{
 const {hashPassword}=await import('../server/passwords.js');
 const {businessDay}=await import('../shared/queues.js');
 const {createTask}=await import('../server/workflow.js');
 const rootId='fixture-owner',personId='anna';
 const rootPassword='fixture-owner-password',personalPassword='fixture-personal-password';
 const owner=(await db.pool.query('UPDATE users SET owner_work_profile_id=$2 WHERE id=$1 RETURNING *',[rootId,personId])).rows[0];
 await db.pool.query('UPDATE login_accounts SET password_hash=$2 WHERE username=$1',[rootId,await hashPassword(rootPassword)]);
 await db.pool.query('INSERT INTO login_accounts(username,user_id,password_hash) VALUES($1,$2,$3)',['fixture-personal',personId,await hashPassword(personalPassword)]);

 async function login(username:string,password:string){
  const response=await realFetch(site+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
  assert.equal(response.status,200);
  const session=response.headers.getSetCookie().find(value=>value.startsWith('ruspet_session='))!.split(';')[0];
  const user=(await response.json()).user;
  return {user,send:(path:string,method='GET',body?:unknown)=>realFetch(site+'/api'+path,{method,
   headers:{Cookie:session,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)})};
 }
 const root=await login(rootId,rootPassword),personal=await login('fixture-personal',personalPassword);
 assert.equal(root.user.id,personId);
 assert.equal(personal.user.id,personId);
 assert.equal(root.user.root_access,true);
 assert.equal(personal.user.root_access,false);
 assert.equal((await (await root.send('/auth/me')).json()).id,personId);
 assert.equal((await (await root.send('/bootstrap')).json()).user.id,personId);
 assert.equal((await root.send('/tasks/'+foreign)).status,200);
 assert.equal((await personal.send('/tasks/'+foreign)).status,404);
 assert.deepEqual((await (await root.send('/auth/accounts')).json()).accounts.map((entry:{username:string})=>entry.username),[rootId]);
 assert.deepEqual((await (await personal.send('/auth/accounts')).json()).accounts.map((entry:{username:string})=>entry.username),['fixture-personal']);
 assert((await (await root.send('/owner/meetings')).json()).items.some((meeting:{title:string})=>meeting.title==='План работы'));
 assert.deepEqual((await (await personal.send('/owner/meetings')).json()).items,[]);

 const input={title:'Проверить рабочий профиль владельца',description:'Сверка рабочего ID',assigneeId:personId,
  price:100,deadline:null,plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null};
 const creation=await root.send('/tasks','POST',input);
 assert.equal(creation.status,201);
 const {id}=await creation.json();
 const {task,personalPlan}=await (await personal.send('/tasks/'+id)).json();
 assert.equal(task.creator_id,personId);
 assert.equal(task.assignee_id,personId);
 const planned=await root.send('/tasks/'+id+'/personal-plan','PUT',{
  epoch:personalPlan.epoch,revision:personalPlan.revision,accept:false,plannedDay:businessDay(new Date()),
 });
 assert.equal(planned.status,200);
 const completed=await root.send('/tasks/'+id+'/review','POST',{action:'complete',comment:'Сверка выполнена.',expectedVersion:task.version});
 assert.equal(completed.status,200);
 assert.equal((await (await personal.send('/tasks/'+id)).json()).task.status,'completed');
 const event=(await db.pool.query("SELECT actor_id FROM task_events WHERE task_id=$1 AND kind='task_completed'",[id])).rows[0];
 assert.equal(event.actor_id,personId);
 const undo=(await (await root.send('/undo/last?taskId='+id)).json());
 assert(undo?.id);
 assert.equal((await personal.send('/undo','POST',{id:undo.id,confirmed:true})).status,404);

 const legacy=await createTask(owner,{...input,assigneeId:rootId});
 const legacyTask=(await (await root.send('/tasks/'+legacy.id)).json()).task;
 assert.equal(legacyTask.creator_id,rootId);
 assert.equal((await root.send('/tasks/'+legacy.id+'/review','POST',{action:'complete',comment:'Сверка выполнена.',expectedVersion:legacyTask.version})).status,200);

 const assignee=(await db.pool.query("SELECT * FROM users WHERE id='ivan'")).rows[0];
 const forReview=await root.send('/tasks','POST',{...input,assigneeId:assignee.id});
 assert.equal(forReview.status,201);
 const assigned=(await forReview.json()).id;
 const {reviewTask}=await import('../server/workflow.js');
 const awaiting=(await db.pool.query('SELECT * FROM tasks WHERE id=$1',[assigned])).rows[0];
 const {taskPersonalPlan,saveTaskPlan}=await import('../server/personal-calendar.js');
 const assignmentPlan=await taskPersonalPlan(assignee,awaiting);
 assert(assignmentPlan);
 if(assignmentPlan.needsAcceptance)await saveTaskPlan(assignee,assigned,{epoch:assignmentPlan.epoch,revision:assignmentPlan.revision,accept:true,plannedDay:businessDay(new Date())});
 await reviewTask(assignee,assigned,'submit','Работа выполнена.',awaiting.version);
 const submitted=(await (await root.send('/tasks/'+assigned)).json()).task;
 assert.equal((await root.send('/tasks/'+assigned+'/review','POST',{action:'accept',comment:'',expectedVersion:submitted.version})).status,200);
 assert.equal((await (await personal.send('/tasks/'+assigned)).json()).task.status,'completed');
});
