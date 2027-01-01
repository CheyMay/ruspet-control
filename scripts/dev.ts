import { localDatabase } from './local-db.js';
const pg=await localDatabase();
if(pg)process.env.DEMO_AUTH??='true';
const {migrate}=await import('./migrate.js');await migrate();
const {importSource}=await import('./import-source.js');await importSource();
const {createApp}=await import('../server/app.js');const {pool}=await import('../server/db.js');
const {workspaceChanges}=await import('../server/workspace-changes.js');void workspaceChanges.start();
const {migrateOkb,closeOkb}=await import('../server/okb.js');
if(pg&&!process.env.OKB_DATABASE_URL){
 if(!(await pool.query("SELECT 1 FROM pg_database WHERE datname='ruspet_okb'")).rowCount)await pool.query('CREATE DATABASE ruspet_okb');
 const url=new URL(process.env.DATABASE_URL!);url.pathname='/ruspet_okb';process.env.OKB_DATABASE_URL=url.toString();
}
if(process.env.OKB_DATABASE_URL)await migrateOkb();
const {startWorkDesign}=await import('../server/work-design.js');const stopWorkDesign=startWorkDesign();
const {startAutomation}=await import('../server/automation.js');const stopAutomation=startAutomation();
const {attachPartnerSocket}=await import('../server/partner-task-api.js');
const {startPilot}=await import('../server/telegram-pilot.js');const stopTelegram=startPilot();
const {startDialogueImports}=await import('../server/dialogue-ingestion.js');const stopDialogueImports=startDialogueImports();
const host=process.env.HOST||'127.0.0.1';if(!['127.0.0.1','localhost','::1'].includes(host))throw new Error('Demo server must bind to loopback.');
const port=Number(process.env.PORT||4310);const server=createApp().listen(port,host,()=>console.log(`РУСПЭТ готов: http://${host}:${port}`));
const stopPartnerSocket=attachPartnerSocket(server);
let stopping=false;async function stop(){if(stopping)return;stopping=true;stopPartnerSocket();stopAutomation();stopTelegram();stopWorkDesign();server.close();await stopDialogueImports();await workspaceChanges.stop();await closeOkb();await pool.end();await pg?.stop();process.exit(0);}process.on('SIGINT',stop);process.on('SIGTERM',stop);
