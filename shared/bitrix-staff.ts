export type BitrixWorkDepartment={id:string;name?:string;parentId?:string;headId?:string;sort?:number};
export type BitrixDepartmentStatus={
 count:number;syncedAt:string|null;error:string|null;
};
export type BitrixWorkProfile={
 id:string;name:string;position?:string;company?:string;departmentTitle?:string;city?:string;
 email?:string;phone?:string;extension?:string;workProfile?:string;departments:BitrixWorkDepartment[];
};
export type BitrixStaffSyncSummary={
 existing:number;created:number;linkedExisting:number;updated:number;needsReview:number;
 skipped:number;requeued:number;excluded:number;departmentsRead:boolean;
};
export type BitrixStaffReviewItem={id:string;name:string;reason:string;blockedTasks?:number};
export type BitrixStaffSyncSettings={
 enabled:boolean;intervalMinutes:number;excludedIds:string[];profileCount:number;
 requestedAt:string|null;lastFinishedAt:string|null;lastSuccessAt:string|null;lastError:string|null;summary:BitrixStaffSyncSummary|null;
 review:BitrixStaffReviewItem[];
 departments:BitrixDepartmentStatus;
 identityDifferences:{id:string;bitrixName:string;localName:string;directoryNames:string[]}[];
};

export function departmentPaths(departments:BitrixWorkDepartment[]){
 const byId=new Map(departments.filter(department=>department.name).map(department=>[department.id,department]));
 return new Map([...byId.values()].map(department=>{
  const path=[department],seen=new Set([department.id]);
  let parent=department.parentId?byId.get(department.parentId):undefined;
  while(parent&&!seen.has(parent.id)){
   path.unshift(parent);seen.add(parent.id);
   parent=parent.parentId?byId.get(parent.parentId):undefined;
  }
  return [department.id,path];
 }));
}

export function departmentMembers(
 people:{id:string;bitrix_departments?:BitrixWorkDepartment[]|null}[],
 paths:ReturnType<typeof departmentPaths>,
){
 const result=new Map<string,Set<string>>();
 for(const person of people)for(const department of person.bitrix_departments??[]){
  for(const node of paths.get(department.id)??[]){
   let members=result.get(node.id);
   if(!members){members=new Set();result.set(node.id,members);}
   members.add(person.id);
  }
 }
 return result;
}
