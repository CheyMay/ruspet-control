import {startWorkDesign} from './work-design.js';
import {closeOkb} from './okb.js';
import {startPilot} from './telegram-pilot.js';
import { createApp } from './app.js';
import { pool } from './db.js';
import {startAutomation} from './automation.js';
import {startWebTaskNotices} from './web-push.js';
import {startDialogueImports} from './dialogue-ingestion.js';
import {attachPartnerSocket} from './partner-task-api.js';
import {startStaffSync} from './partner-staff.js';
import {startPartnerSignals} from './partner-signals.js';
import {workspaceChanges} from './workspace-changes.js';

const host=process.env.HOST||'127.0.0.1';
if(!['127.0.0.1','localhost','::1'].includes(host))throw new Error('The RUSPET backend must bind to loopback.');
const server=createApp({allowLocalDemo:false}).listen(Number(process.env.PORT||4310),host,()=>console.log(`РУСПЭТ: http://${host}:${process.env.PORT||4310}`));
void workspaceChanges.start();
const stopAutomation=startAutomation(),stopTelegram=startPilot(),stopWorkDesign=startWorkDesign(),stopWebNotices=startWebTaskNotices();
const stopDialogueImports=startDialogueImports();
const stopPartnerSocket=attachPartnerSocket(server);
const stopPartnerSignals=startPartnerSignals(),stopStaff=startStaffSync();
let stopping=false;
async function stop(){
 if(stopping)return;
 stopping=true;
 stopPartnerSocket();stopAutomation();stopTelegram();stopWorkDesign();stopWebNotices();
 const dialoguesDrained=stopDialogueImports(),signalsDrained=stopPartnerSignals(),staffDrained=stopStaff();
 const drained=new Promise<void>(resolve=>server.close(()=>resolve()));
 const deadline=setTimeout(()=>server.closeAllConnections(),8000);
 await drained;
 clearTimeout(deadline);
 await staffDrained;await signalsDrained;await dialoguesDrained;await workspaceChanges.stop();await closeOkb();await pool.end();
 process.exit(0);
}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
