export type StaffLink={
 ref:string;name:string;department:string;localId:string|null;localName:string|null;
 method:'name'|'telegram'|'manual'|'hold'|'none';issue:string;checked:string;revision:string;
};
export type StaffLinks={rows:StaffLink[];choices:{value:string;label:string;hint:string}[]};
