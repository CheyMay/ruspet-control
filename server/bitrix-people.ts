import {pool,type Db} from './db.js';

type Parties={creator_id:string;assignee_id:string};

export const missingBitrixStaff=(id:string)=>`Сопоставьте сотрудника Битрикс24 #${id} со справочником РУСПЭТ.`;

export async function bitrixUserIds(userIds:string[],db:Db=pool){
 const {rows}=await db.query<{id:string;external_id:string|null}>(`SELECT u.id,coalesce(direct.external_id,profile.external_id)::text AS external_id
  FROM users u LEFT JOIN bitrix_user_links direct ON direct.user_id=u.id
  LEFT JOIN bitrix_user_links profile ON profile.user_id=u.owner_work_profile_id
  WHERE u.id=ANY($1)`,[userIds]);
 return new Map(rows.flatMap(row=>row.external_id?[[row.id,row.external_id]]:[]));
}

// For existing tasks keep the local owner role when Bitrix returns its linked work profile.
export async function retainOwnerTaskParties<T extends Parties>(remote:T,local?:Parties,db:Db=pool):Promise<T>{
 if(!local||remote.creator_id===local.creator_id&&remote.assignee_id===local.assignee_id)return remote;
 const {rows:[owner]}=await db.query<{id:string;owner_work_profile_id:string}>(`SELECT u.id,u.owner_work_profile_id
  FROM users u WHERE u.root_access AND u.id=ANY($1) AND u.owner_work_profile_id IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM bitrix_user_links b WHERE b.user_id=u.id)`,[[local.creator_id,local.assignee_id]]);
 if(!owner)return remote;
 return {...remote,
  creator_id:local.creator_id===owner.id&&remote.creator_id===owner.owner_work_profile_id?owner.id:remote.creator_id,
  assignee_id:local.assignee_id===owner.id&&remote.assignee_id===owner.owner_work_profile_id?owner.id:remote.assignee_id};
}
