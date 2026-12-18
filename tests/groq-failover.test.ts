import {afterEach,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {transcribeClientCall} from '../server/client-dialogue-analysis.js';
import {groqConfigured,groqRequest} from '../server/groq.js';
import {summarizeMeeting,transcribeAudio} from '../server/transcription.js';

const variables=['GROQ_API_KEY','GROQ_API_KEY_FILE','GROQ_FALLBACK_API_KEY','GROQ_FALLBACK_API_KEY_FILE',
 'GROQ_TUNNEL_PORT','GROQ_HTTPS_PROXY','GROQ_FALLBACK_TUNNEL_PORT','GROQ_FALLBACK_HTTPS_PROXY','GROQ_FALLBACK_DIRECT',
 'GROQ_LONG_AUDIO_MODEL'] as const;
const env=Object.fromEntries(variables.map(name=>[name,process.env[name]]));
const realFetch=globalThis.fetch;
let serial=0,primary:string,fallback:string;
const calls:{key:string|null;proxy:string|null;url:string;form:FormData|null}[]=[];
const configure=()=>{process.env.GROQ_API_KEY=primary;process.env.GROQ_FALLBACK_API_KEY=fallback;};
const audio=new Blob(['fixture audio']);
const recognize=(userId='groq-test-'+serial)=>transcribeAudio(audio,'wav',userId);
const transcript=(headers?:HeadersInit)=>Response.json({text:'Речь распознана.'},{headers});
const summary=()=>Response.json({choices:[{message:{content:JSON.stringify({discussed:['Отчёт.'],decisions:[],actions:[]})}}]});

function mock(answer:(call:(typeof calls)[number],index:number)=>Response){
 globalThis.fetch=async (url,options)=>{
  const client=options as (RequestInit&{dispatcher?:{constructor:{name:string}}})|undefined;
  const call={key:new Headers(options?.headers).get('authorization'),proxy:client?.dispatcher?.constructor.name??null,url:String(url),
   form:options?.body instanceof FormData?options.body:null};
  calls.push(call);
  return answer(call,calls.length);
 };
}
const key=(value:string)=>'Bearer '+value;

beforeEach(()=>{
 for(const name of variables)delete process.env[name];
 primary='fixture_primary_'+ ++serial;
 fallback='fixture_fallback_'+serial;
 calls.length=0;
});
afterEach(()=>{
 globalThis.fetch=realFetch;
 for(const name of variables){if(env[name]===undefined)delete process.env[name];else process.env[name]=env[name];}
});

test('meetings and client calls use large-v3, with Turbo as a configurable alternative',async()=>{
 configure();
 mock(()=>transcript());
 await recognize();
 await transcribeAudio(audio,'wav','groq-meeting-'+serial,{meeting:true});
 await transcribeClientCall(audio,'wav');
 process.env.GROQ_LONG_AUDIO_MODEL='whisper-large-v3-turbo';
 await transcribeAudio(audio,'wav','groq-meeting-'+serial,{meeting:true});
 await transcribeClientCall(audio,'wav');

 assert.deepEqual(calls.map(call=>call.form?.get('model')),[
  'whisper-large-v3-turbo','whisper-large-v3','whisper-large-v3','whisper-large-v3-turbo','whisper-large-v3-turbo',
 ]);
 assert.equal(calls[2].form?.get('response_format'),'verbose_json');
 assert.equal(calls[2].form?.get('timestamp_granularities[]'),'segment');
});

test('429 switches to a reserve key and honours the cooldown on subsequent parts',async()=>{
 configure();
 mock(call=>call.key===key(primary)?new Response(null,{status:429,headers:{'Retry-After':'120'}}):transcript());
 assert.equal(await recognize(),'Речь распознана.');
 assert.equal(await recognize(),'Речь распознана.');
 assert.deepEqual(calls.map(call=>call.key),[key(primary),key(fallback),key(fallback)]);
});

test('announced exhaustion prefers the spare key without sharing audio quota state with summaries',async()=>{
 configure();
 mock(call=>call.url.endsWith('/chat/completions')?summary():transcript(
  call.key===key(primary)?{'x-ratelimit-remaining-requests':'1'}:undefined));
 assert.equal(await recognize(),'Речь распознана.');
 assert.equal(await recognize(),'Речь распознана.');
 assert.equal(await summarizeMeeting('Речь распознана.'),'Обсудили\n• Отчёт.');
 assert.deepEqual(calls.map(call=>call.key),[key(primary),key(fallback),key(primary)]);
});

test('a failed tunnel switches to the configured proxy, then a limit switches credentials on that proxy',async()=>{
 configure();process.env.GROQ_TUNNEL_PORT='4357';
 process.env.GROQ_FALLBACK_HTTPS_PROXY='http://127.0.0.1:51390';
 mock(call=>{
  if(call.proxy==='Agent')throw new TypeError('tunnel failed');
  if(call.key===key(primary))return new Response(null,{status:429});
  return transcript();
 });
 assert.equal(await recognize(),'Речь распознана.');
 assert.equal(await recognize(),'Речь распознана.');
 assert.deepEqual(calls.map(call=>[call.proxy,call.key]),[
  ['Agent',key(primary)],['ProxyAgent',key(primary)],['ProxyAgent',key(fallback)],['ProxyAgent',key(fallback)]
 ]);
});

test('a disconnected route does not resend audio through an unconfigured direct connection',async()=>{
 configure();process.env.GROQ_TUNNEL_PORT='4358';
 mock(()=>{throw new TypeError('tunnel failed');});
 await assert.rejects(recognize(),{status:502});
 assert.deepEqual(calls.map(call=>[call.proxy,call.key]),[['Agent',key(primary)]]);
});

test('direct fallback is available when it was explicitly configured',async()=>{
 process.env.GROQ_API_KEY=primary;process.env.GROQ_TUNNEL_PORT='4359';
 process.env.GROQ_FALLBACK_DIRECT='true';
 mock(call=>{if(call.proxy)throw new DOMException('timeout','TimeoutError');return transcript();});
 assert.equal(await recognize(),'Речь распознана.');
 assert.deepEqual(calls.map(call=>call.proxy),['Agent',null]);
});

test('a missing primary key file still permits a valid private reserve key file',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'groq-keys-'));
 try{
  process.env.GROQ_API_KEY_FILE=join(dir,'missing');
  process.env.GROQ_FALLBACK_API_KEY_FILE=join(dir,'fallback');
  await writeFile(process.env.GROQ_FALLBACK_API_KEY_FILE,fallback+'\n',{mode:0o600});
  assert(groqConfigured());
  mock(()=>summary());
  assert.equal(await summarizeMeeting('Совещание.'),'Обсудили\n• Отчёт.');
  assert.deepEqual(calls.map(call=>call.key),[key(fallback)]);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('both exhausted keys return a rate-limit error without repeated provider requests',async()=>{
 configure();
 mock(()=>new Response(null,{status:429,headers:{'Retry-After':'120'}}));
 await assert.rejects(recognize(),{status:429});
 await assert.rejects(recognize(),{status:429});
 assert.deepEqual(calls.map(call=>call.key),[key(primary),key(fallback)]);
});

test('a temporary provider error can use the second key on the reachable route',async()=>{
 configure();process.env.GROQ_TUNNEL_PORT='4360';
 mock(call=>call.key===key(primary)?new Response(null,{status:503}):summary());
 assert.equal(await summarizeMeeting('Совещание.'),'Обсудили\n• Отчёт.');
 assert.deepEqual(calls.map(call=>[call.proxy,call.key]),[['Agent',key(primary)],['Agent',key(fallback)]]);
});

test('input errors are returned without trying backup keys or transports',async()=>{
 configure();process.env.GROQ_TUNNEL_PORT='4361';process.env.GROQ_FALLBACK_TUNNEL_PORT='4362';
 mock(()=>new Response(null,{status:400}));
 await assert.rejects(groqRequest('transcription',new FormData()),{status:502});
 assert.equal(calls.length,1);
});
