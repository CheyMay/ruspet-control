export type BitrixWorkDepartment={id:string;name?:string;parentId?:string;headId?:string};
export type BitrixWorkProfile={
 id:string;name:string;position?:string;company?:string;departmentTitle?:string;city?:string;
 email?:string;phone?:string;extension?:string;workProfile?:string;departments:BitrixWorkDepartment[];
};
export type BitrixStaffSyncSummary={
 existing:number;created:number;linkedExisting:number;updated:number;needsReview:number;
 skipped:number;requeued:number;excluded:number;departmentsRead:boolean;
};
export type BitrixStaffReviewItem={id:string;name:string;reason:string};
export type BitrixStaffSyncSettings={
 enabled:boolean;intervalMinutes:number;excludedIds:string[];profileCount:number;
 requestedAt:string|null;lastFinishedAt:string|null;lastSuccessAt:string|null;lastError:string|null;summary:BitrixStaffSyncSummary|null;
 review:BitrixStaffReviewItem[];
 identityDifferences:{id:string;bitrixName:string;localName:string;directoryNames:string[]}[];
};
