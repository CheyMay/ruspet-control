export type IncomingChannel={
 state:'off'|'setup'|'invalid'|'unavailable'|'waiting'|'received';
 lastAt?:string|null;
 received?:number;
 attention?:number;
 linked?:number;
 pending?:number;
};
export type IncomingStatus={tasks:IncomingChannel;dialogues:IncomingChannel;audioConfigured:boolean};
