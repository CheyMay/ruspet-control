export const preferenceKey=/^(?:(?:task|approvals|actions|dashboard|global-search|plan-fact|products|journal|performance|meetings|notices|directory|delegations|monitoring|quality|accounts|reports|report-archive|creator-[\w.:-]{1,100}|companies|analytics)-filter-presets|table\.[\w.-]{1,100}\.(?:order|width)|analytics-(?:saved-people|columns-order|block-order|tile-sizes)|kanban-(?:order|widths)|task-(?:columns-(?:order|visible|widths)|list-grouping)|App\.(?:cardView|taskPresentation)|appearance|pet-style|department-pins|desk-width|home-layout|analytics-reports|analytics-report-active)$/;
export type Preference={field:string;value:string;revision:number};
export type Audience={id:string;label:string;size:number};
export type DepartmentPreset={
 id:string;scope:'task'|'approvals';name:string;filters:Record<string,string>;
 author:string;audience:string;canRemove:boolean;
};
export type WorkspacePreferences={
 account:string;settings:Preference[];audiences:Audience[];shared:DepartmentPreset[];
};
