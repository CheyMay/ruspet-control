export type TelephonyKind='call'|'chat'|'sms';
export type TelephonyQuery={from:string;to:string;search?:string;type?:TelephonyKind};
export type TelephonyRow={
 id:string;proof:string;kind:TelephonyKind;channel:string;company:string;phone:string;manager:string;
 at:string;incoming:boolean;count:number;answered:boolean;recorded:boolean;match:'phone'|'name'|'manual';
 saved?:string;unavailable?:string;
};
export type TelephonyPage={company:string;rows:TelephonyRow[];next:number|null;excluded:number;warnings:string[];speech:boolean};
export type TelephonyResult={id:string;count:number;warning?:string};
