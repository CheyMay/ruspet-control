import {createHash,randomUUID} from 'node:crypto';
import pg from 'pg';
import {connectionString} from './db.js';
import type {User} from '../shared/types.js';

const channel='ruspet_workspace_change';
type Revisions={epoch:string;workspace:number;detail:number;notice:number;recipients:Map<string,number>};

export function workspaceChangeListener(){
 let revisions:Revisions|undefined,client:pg.Client|undefined,timer:NodeJS.Timeout|undefined,stopping=false;

 async function connect(){
  const next=new pg.Client({connectionString,connectionTimeoutMillis:5000,keepAlive:true});
  client=next;
  const disconnect=()=>{
   if(client!==next)return;
   client=undefined;
   revisions=undefined;
   void next.end().catch(()=>{});
   if(!stopping)timer=setTimeout(()=>{timer=undefined;void connect();},3000);
  };
  next.on('error',disconnect);
  next.on('end',disconnect);
  next.on('notification',({payload})=>{
   if(client!==next||!revisions||!payload)return;
   if(payload==='workspace')revisions.workspace++;
   else if(payload==='detail')revisions.detail++;
   else if(payload.startsWith('notice:')){
    if(revisions.recipients.size>=2048){
     revisions.recipients.clear();
     revisions.workspace++;
    }
    revisions.recipients.set(payload.slice(7),++revisions.notice);
   }
  });
  try{
   await next.connect();
   await next.query('LISTEN '+channel);
   if(client===next&&!stopping)revisions={epoch:randomUUID(),workspace:0,detail:0,notice:0,recipients:new Map()};
  }catch{disconnect();}
 }

 return {
  async start(){if(!client&&!timer&&!stopping)await connect();},
  async stop(){
   stopping=true;
   clearTimeout(timer);
   const active=client;
   client=undefined;
   revisions=undefined;
   await active?.end();
  },
  stamp(user:User,mode:string,now:Date){
   if(!revisions)return null;
   // A periodic full read covers time-based counters, other databases and missed signals.
   const scope=createHash('sha256').update(JSON.stringify([user,mode])).digest('base64url');
   return [
    [revisions.epoch,scope,Math.floor(+now/120_000),revisions.workspace].join('.'),
    String(revisions.recipients.get(user.id)??0),
    String(revisions.detail),
   ].join('/');
  }
 };
}

export const workspaceChanges=workspaceChangeListener();
