import {createHash} from 'node:crypto';
import {z} from 'zod';
import {pool,transaction} from './db.js';
import {assert,canSee,AppError} from './domain.js';
import {getCompany} from './okb.js';
import {createTask} from './workflow.js';
import {deadlinePolicy} from '../shared/deadline-policy.js';
import {taskNumber} from '../shared/task-number.js';
import type {DialogueActionEvidence,DialogueTaskProposal} from '../shared/client-dialogues.js';
import type {Task,User} from '../shared/types.js';

type Proposal=DialogueTaskProposal&{created_at:string|null};
const columns='id,evidence,assignee_id,deadline,task_id,created_at';

export async function activeDialogueOperator(id:string|null){
 if(!id)return null;
 const {rows}=await pool.query<User>(`SELECT u.* FROM users u WHERE u.id=$1 AND NOT u.root_access
  AND (EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled)
       OR NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id))
  AND (EXISTS(SELECT 1 FROM staff_directory s WHERE s.user_id=u.id AND s.enabled)
       OR NOT EXISTS(SELECT 1 FROM staff_directory s WHERE s.user_id=u.id))`,[id]);
 return rows[0]??null;
}

function verifiedDeadline(evidence:DialogueActionEvidence){
 if(!evidence.dateMention)return null;
 if(!evidence.quote.toLowerCase().includes(evidence.dateMention.toLowerCase()))return null;
 const match=/(?:^|\s)(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(?:в\s+)?([01]?\d|2[0-3]):([0-5]\d))?$/u.exec(evidence.dateMention);
 if(!match)return null;
 const [,day,month,year,hour='18',minute='00']=match;
 const local=new Date(Date.UTC(+year,+month-1,+day,+hour,+minute));
 if(local.getUTCFullYear()!==+year||local.getUTCMonth()!==+month-1||local.getUTCDate()!==+day)return null;
 return new Date(+local-3*3600000).toISOString();
}

function explicitAction(evidence:DialogueActionEvidence){
 const quote=evidence.quote.toLocaleLowerCase('ru-RU');
 if(!evidence.operatorResponsible||/(?:^|\s)(?:не|если|возможно)(?:\s|$)/u.test(quote))return false;
 if(evidence.kind==='commitment')return evidence.speaker==='operator'&&
  /(?:^|[^\p{L}])(?:отправлю|отправим|пришлю|пришлём|подготовлю|подготовим|сделаю|сделаем|перезвоню|перезвоним|проверю|проверим|уточню|уточним|согласую|согласуем|беру на себя)(?!\p{L})/u.test(quote);
 if(evidence.speaker==='operator')return /(?:^|[^\p{L}])(?:поставь|поставьте|создай|создайте) мне задачу(?!\p{L})/u.test(quote);
 return evidence.speaker==='client'&&
  /(?:^|[^\p{L}])(?:прошу|пожалуйста|пришлите|отправьте|подготовьте|перезвоните|проверьте|уточните|согласуйте|поставьте)(?!\p{L})/u.test(quote);
}

const canonical=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

export async function saveDialogueActionProposals(companyId:string,dialogueId:string,operatorId:string|null,actions:DialogueActionEvidence[]){
 if(!actions.length)return;
 const operator=await activeDialogueOperator(operatorId);
 const keys=new Set<string>(),titles=new Set<string>();
 for(const evidence of actions){
  const key=createHash('sha256').update(canonical(evidence.quote)).digest('hex');
  const title=canonical(evidence.text);
  if(keys.has(key)||titles.has(title))continue;
  keys.add(key);titles.add(title);
  const deadline=verifiedDeadline(evidence);
  const {rows:[proposal]}=await pool.query<Proposal>(`INSERT INTO client_dialogue_task_proposals
   (company_id,dialogue_id,evidence_key,evidence,assignee_id,deadline) VALUES($1,$2,$3,$4,$5,$6)
   ON CONFLICT(dialogue_id,evidence_key) DO UPDATE SET evidence_key=EXCLUDED.evidence_key RETURNING ${columns}`,
  [companyId,dialogueId,key,JSON.stringify(evidence),operator?.id??null,deadline]);
  if(!operator||proposal.created_at||!explicitAction(evidence)||evidence.dateMention&&!deadline||deadlinePolicy(deadline)!=='normal')continue;
  try{await createDialogueTask(operator,companyId,dialogueId,proposal.id,{assigneeId:operator.id,deadline});}
  catch(error){
   // A disabled operator, inaccessible company or deadline conflict leaves the proposal available for review.
   if(!(error instanceof AppError&&error.status<500))throw error;
  }
 }
}

export async function listDialogueTasks(actor:User,companyId:string,dialogueId:string){
 await getCompany(actor,companyId);
 const {rows}=await pool.query<Proposal>(`SELECT ${columns} FROM client_dialogue_task_proposals
  WHERE company_id=$1 AND dialogue_id=$2 ORDER BY id`,[companyId,dialogueId]);
 const ids=rows.flatMap(row=>row.task_id?[row.task_id]:[]);
 const tasks=ids.length?(await pool.query<Task>('SELECT * FROM tasks WHERE id=ANY($1)',[ids])).rows:[];
 return rows.map(({created_at,...row}):DialogueTaskProposal=>{
  const task=tasks.find(task=>task.id===row.task_id&&canSee(actor,task));
  return {...row,created:!!created_at,task_id:task?.id??null,task_number:task?taskNumber(task):null};
 });
}

const approval=z.strictObject({assigneeId:z.string().trim().min(1).max(100),deadline:z.iso.datetime({offset:true}).nullable()});

export async function createDialogueTask(actor:User,companyId:string,dialogueId:string,proposalId:string,input:unknown){
 const value=approval.parse(input);
 await getCompany(actor,companyId);
 return transaction(async db=>{
  const {rows:[proposal]}=await db.query<Proposal>(`SELECT ${columns} FROM client_dialogue_task_proposals
   WHERE id=$1 AND company_id=$2 AND dialogue_id=$3 FOR UPDATE`,[proposalId,companyId,dialogueId]);
  assert(proposal,404,'Предложение задачи не найдено.');
  if(proposal.created_at)return {created:true};
  const evidence=proposal.evidence;
  const source=evidence.at===null?'':(' · '+Math.floor(evidence.at/60)+':'+String(Math.floor(evidence.at%60)).padStart(2,'0'));
  const created=await createTask(actor,{
   title:evidence.text,
   description:'Из диалога в ОКБ'+source+'\n«'+evidence.quote+'»',
   assigneeId:value.assigneeId,deadline:value.deadline,companyId,price:0,plannedStart:null,plannedEnd:null,
   important:null,customerRisk:null,parentId:null,
  });
  await db.query(`UPDATE client_dialogue_task_proposals SET task_id=$2,assignee_id=$3,deadline=$4,created_at=now() WHERE id=$1`,
   [proposal.id,created.id,value.assigneeId,value.deadline]);
  return {created:true};
 });
}
