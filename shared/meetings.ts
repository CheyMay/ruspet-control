export const meetingPartMs=2*60_000;
export const meetingMaxParts=60;

export type MeetingListItem={
 id:string;title:string;created_at:string;finished_at:string|null;part_count:number;has_summary:boolean;
};
export type Meeting=MeetingListItem&{transcript:string;summary:string|null;canManage:boolean;participants:string[]};
