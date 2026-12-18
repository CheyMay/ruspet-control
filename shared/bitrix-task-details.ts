export type BitrixFileSource='task'|'chat'|'result';
export type BitrixFile={id:string;name:string|null;downloadable?:boolean};
export type BitrixTaskReference={id:string;title:string|null;taskId:string|null};
export type BitrixChecklistItem={id:string;parentId:string|null;title:string;done:boolean;position:number;deadline:string|null};
export type BitrixTaskMembers={auditors:string[];accomplices:string[]};
export type BitrixContentWrite={pending:boolean;error:string|null};
export type BitrixTaskDetails={
 externalId:string; portal:string|null; checkedAt:string|null; expanded:boolean; pending:boolean;
 people:{role:'auditor'|'accomplice';id:string;name:string}[];
 references:{parent:BitrixTaskReference|null;children:BitrixTaskReference[];related:BitrixTaskReference[]};
 checklist:{state:'ready'|'pending'|'unavailable';items:BitrixChecklistItem[]};
 checklistEditable?:boolean;
 members?:{current:BitrixTaskMembers;candidates:{id:string;externalId:string;name:string}[]};
 write?:BitrixContentWrite;
 files:BitrixFile[];
 settings:{label:string;value:string}[];
 customFields:{label:string;value:string}[];
};
