export const clientAudioMaxBytes=20*1024*1024;
export const clientAudioTypes:Record<string,string>={
 mp3:'audio/mpeg',m4a:'audio/mp4',ogg:'audio/ogg',wav:'audio/wav',webm:'audio/webm',
};

export type DialogueKind='call'|'message'|'email';
export type DialogueState='awaiting_audio'|'transcribing'|'transcription_failed'|'ready'|'analyzing'|'analyzed'|'analysis_failed';
export type DialogueSegment={at:number|null;text:string};
export type DialogueItem={text:string;quote:string;at:number|null};
export type DialogueCheck={text:string;sourceId:string|null;quote:string};
export type DialogueAnalysis={discussed:DialogueItem[];commitments:DialogueItem[];openQuestions:DialogueItem[];check:DialogueCheck[]};
export type DialogueEntry={id:string;kind:DialogueKind;title:string;author_id:string;occurred_at:string;state:DialogueState;updated_at:string};
export type ClientDialogue=DialogueEntry&{agenda:string;transcript:string|null;segments:DialogueSegment[];analysis:DialogueAnalysis|null;error:string|null};
