const windowMs=60_000;
const maxBuckets=4096;
const maxConcurrent=16;

type Bucket={count:number;expiresAt:number;reported:boolean};
type Limit={key:string;attempts:number};
type Attempt={finish:(failed:boolean)=>void}|{retryAfter:number;report:boolean};

export class AuthAttempts{
 private buckets=new Map<string,Bucket>();
 private nextCleanup=0;
 private active=0;

 enter(limits:Limit[],now=Date.now()):Attempt{
  if(now>=this.nextCleanup){
   for(const [key,bucket] of this.buckets)if(bucket.expiresAt<=now)this.buckets.delete(key);
   this.nextCleanup=now+windowMs;
  }
  if(this.active>=maxConcurrent)return {retryAfter:1,report:false};
  const views=limits.map(({key,attempts})=>{
   const existing=this.buckets.get(key);
   const bucket=existing&&existing.expiresAt>now?existing:{count:0,expiresAt:now+windowMs,reported:false};
   return {key,attempts,bucket};
  });
  for(const {attempts,bucket} of views){
   if(bucket.count>=attempts){
    const report=!bucket.reported;
    bucket.reported=true;
    return {retryAfter:Math.ceil((bucket.expiresAt-now)/1000),report};
   }
  }
  const newKeys=views.filter(({key})=>!this.buckets.has(key)).length;
  if(this.buckets.size+newKeys>maxBuckets)return {retryAfter:Math.max(1,Math.ceil((this.nextCleanup-now)/1000)),report:false};
  for(const {key,bucket} of views){
   this.buckets.set(key,bucket);
   bucket.count++;
  }
  this.active++;
  return {finish:failed=>{
   this.active--;
   if(!failed)for(const {bucket} of views)bucket.count--;
  }};
 }
}
