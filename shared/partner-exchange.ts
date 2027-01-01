export type PartnerExchangeEvent={
 externalId:string;
 eventId:string;
 eventType:string|null;
 at:string;
 taskId:string|null;
 status:number;
 code:string|null;
 error:string|null;
 attempts:number;
};

export type PartnerExchangeJournal={
 events:PartnerExchangeEvent[];
 link:{taskId:string;changedAt:string;acknowledgedAt:string|null;pending:boolean}|null;
};
