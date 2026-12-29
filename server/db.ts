import {AsyncLocalStorage} from 'node:async_hooks';
import 'dotenv/config';
import { readFileSync, existsSync } from 'node:fs';
import pg from 'pg';
pg.types.setTypeParser(1184, value => new Date(value).toISOString());
pg.types.setTypeParser(1082, value => value);
export const connectionString = process.env.DATABASE_URL || (existsSync('.local/connection.json') ? JSON.parse(readFileSync('.local/connection.json','utf8')).url : 'postgresql://localhost:5432/ruspet');
// Compiling workspace and notification queries can cost much more than running them.
export const pool = new pg.Pool({connectionString,max:4,connectionTimeoutMillis:5000,
 options:[process.env.PGOPTIONS,'-c jit=off'].filter(Boolean).join(' ')});
pool.on('error',()=>console.error('Idle PostgreSQL connection lost'));
export type Db = Pick<pg.PoolClient, 'query'>;
// Session locks must not return to the pool if the connection broke during cleanup.
export async function releaseSessionLock(client:pg.PoolClient,key:number,acquired:boolean){
 let discard=false;
 if(acquired){
  try{discard=!(await client.query('SELECT pg_advisory_unlock($1::bigint) AS unlocked',[key])).rows[0].unlocked;}
  catch{discard=true;}
 }
 client.release(discard);
}
const scope=new AsyncLocalStorage<Db>();
export const transactionActive=()=>!!scope.getStore();
export async function transaction<T>(run: (db: Db) => Promise<T>): Promise<T> {
  const active=scope.getStore();if(active)return run(active);
  const client = await pool.connect();
  let discard=false;
  try { await client.query('BEGIN'); const result = await scope.run(client,()=>run(client)); await client.query('COMMIT'); return result; }
  catch(error) { try{await client.query('ROLLBACK');}catch{discard=true;}throw error; }
  finally { client.release(discard); }
}
export async function batchRow<T>(run:()=>Promise<T>){
 const current=scope.getStore();
 if(!current)return run();
 await current.query('SAVEPOINT batch_row');
 try{return await run();}
 catch(error){await current.query('ROLLBACK TO SAVEPOINT batch_row');throw error;}
 finally{await current.query('RELEASE SAVEPOINT batch_row');}
}

/** Acquire the report request lock before the snapshot, using one pooled connection. */
export async function reportTransaction<T>(key:string,run:(db:Db)=>Promise<T>):Promise<T>{
 const current=scope.getStore();if(current){await current.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',[key]);return run(current);}
 const client=await pool.connect();let locked=false,discard=false;
 try{
  await client.query('SELECT pg_advisory_lock(hashtext($1)::bigint)',[key]);locked=true;
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  const result=await scope.run(client,()=>run(client));await client.query('COMMIT');return result;
 }catch(error){
  try{await client.query('ROLLBACK');}catch{discard=true;}
  throw error;
 }finally{
  if(locked&&!discard)try{await client.query('SELECT pg_advisory_unlock(hashtext($1)::bigint)',[key]);}catch{discard=true;}
  client.release(discard);
 }
}
