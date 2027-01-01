import {test} from 'node:test';
import assert from 'node:assert/strict';
import {api,ApiError,loadWorkspace,workspaceDetailVersion} from '../web/api.js';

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

test('a notice update preserves tasks and a quiet poll preserves the rendered snapshot',async t=>{
 const previous={data:{tasks:[{id:'one'}],notifications:[],serverTime:'old'},version:'v1',
  stamp:'work/10/4'} as unknown as NonNullable<Parameters<typeof loadWorkspace>[0]>;
 const newer='work/11/4';
 const fetch=t.mock.method(globalThis,'fetch',async(_path:string,options:RequestInit)=>{
  const headers=new Headers(options.headers);
  if(headers.get('X-Ruspet-Workspace-Stamp')===previous.stamp)
   return Response.json({notifications:[{id:'notice'}],serverTime:'new'},{headers:{
    'X-Ruspet-Workspace-Stamp':newer,'X-Ruspet-Workspace-Delta':'notifications',
   }});
  assert.equal(headers.get('X-Ruspet-Workspace-Stamp'),newer);
  assert.equal(headers.get('X-Ruspet-Workspace-Version'),null);
  return new Response(null,{status:204,headers:{'X-Ruspet-Workspace-Stamp':newer,'X-Ruspet-Server-Time':'latest'}});
 });
 const changed=await loadWorkspace(previous,true);
 assert.equal(changed.data.tasks,previous.data.tasks);
 assert.equal(changed.data.serverTime,previous.data.serverTime);
 assert.equal(changed.notificationAt,'new');
 assert.deepEqual(changed.data.notifications,[{id:'notice'}]);
 assert.equal(workspaceDetailVersion(changed.stamp),workspaceDetailVersion(previous.stamp));
 const quiet=await loadWorkspace(changed,true);
 assert.equal(quiet.data,changed.data);
 assert.equal(quiet.checkedAt,'latest');
 assert.equal(fetch.mock.callCount(),2);
});

test('a timeout aborts the retry delay without sending a late request',async t=>{
 const request=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:502}));
 await assert.rejects(api('/system/status','GET',undefined,{timeout:30}),/не ответил вовремя/);
 assert.equal(request.mock.callCount(),1);
});
