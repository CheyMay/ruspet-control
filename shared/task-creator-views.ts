import type {Task,User} from './types.js';

export type CreatorView={id:string;name:string};
export type CreatorViewGrant={viewerId:string;creatorId:string;viewerName:string;creatorName:string};
export type CreatorTaskList={creator:CreatorView;tasks:Task[];people:Pick<User,'id'|'name'>[]};
