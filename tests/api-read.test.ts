import {test} from 'node:test';
import assert from 'node:assert/strict';
import {api,ApiError,loadWorkspace} from '../web/api.js';

test('a short gateway outage preserves the workspace version and restores a 204 snapshot',async t=>{
 let attempts=0;
 const previous={data:{serverTime:'old'},version:'v1'} as NonNullable<Parameters<typeof loadWorkspace>[0]>;
 t.mock.method(globalThis,'fetch',async(path:string,options:RequestInit)=>{
  assert.equal(path,'/api/bootstrap?view=workspace');
  assert.equal(new Headers(options.headers).get('X-Ruspet-Workspace-Version'),'v1');
  if(++attempts===1)return new Response('Bad Gateway',{status:502});
  return new Response(null,{status:204,headers:{'X-Ruspet-Server-Time':'new'}});
 });
 assert.deepEqual(await loadWorkspace(previous),{data:{serverTime:'new'},version:'v1'});
 assert.equal(attempts,2);
});

test('no retries for writes, unrelated endpoints, authentication or application errors',async t=>{
 const responses=[
  new Response('Unavailable',{status:502}),new Response('Unavailable',{status:503}),
  new Response('Unavailable',{status:504}),new Response('Unavailable',{status:401}),
  Response.json({error:'maintenance'},{status:503}),new Response(null,{status:503,headers:{'Retry-After':'60'}})
 ];
 let count=0;
 t.mock.method(globalThis,'fetch',async()=>responses[count++]);
 for(const [path,method,status] of [['/system/bitrix-staff','PUT',502],['/bootstrap','POST',503],
  ['/tasks/1/integration/refresh','GET',504],['/bootstrap','GET',401],['/system/status','GET',503],
  ['/system/bitrix-staff','GET',503]] as const){
  await assert.rejects(api(path,method),error=>error instanceof ApiError&&error.status===status);
 }
 assert.equal(count,responses.length);
});

test('a timeout aborts the retry delay without sending a late request',async t=>{
 const request=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:502}));
 await assert.rejects(api('/system/status','GET',undefined,{timeout:30}),/не ответил вовремя/);
 assert.equal(request.mock.callCount(),1);
});
