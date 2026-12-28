/** Owner: multi-file CSV purchase-lot draft. Source intake, stable ordering,
 * provisional counts and editing facts only; no acquisition or expense write. */
import {parseCardListCsv,parseCardListCsvFile,CARD_LIST_LIMITS} from './card-list-csv.js';
import {cardRunProblems,conflictingCardRunIds,sortCardRuns,IMPORT_GRADES,IMPORT_FINISHES} from './card-list-draft.js';
import {availabilityFromChoice} from './card-acquisition-availability.js';
import {sha256Text} from './card-sales-source.js';
import {DRAFT_FORMAT,validDraftId as validId} from './card-list-draft-records.js';
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const bounded=(v,n)=>typeof v==='string'&&v.length<=n;
const total=runs=>runs.reduce((n,r)=>{const next=n+(r.quantity??0);if(!Number.isSafeInteger(next))throw Error('Card count exceeds exact integer representation');return next;},0);
export function newCardListDraft({id=crypto.randomUUID(),at=new Date().toISOString()}={}){
 if(!validId(id))throw Error('Invalid inventory draft identity');
 return {format:DRAFT_FORMAT,id,createdAt:at,files:[],runs:[],nextOrdinal:1,details:{label:'',acquiredDate:'',purchaseLocation:'',source:'purchase',costStatus:'',amount:'',method:'equal',confirmMissingUSD:true,trustReported:false,paidDate:'',receiptReference:'',notes:'',expenseIntent:'none',paidConfirmed:false,resaleConfirmed:false},view:{sort:'grouped',attention:false,query:'',page:0}};
}
export function draftCounts(draft){const conflicts=conflictingCardRunIds(draft.runs);return {quantity:total(draft.runs),unresolved:draft.runs.reduce((n,r)=>n+((cardRunProblems(r).length||conflicts.has(r.id))?(r.quantity??1):0),0),runs:draft.runs.length,files:draft.files.length};}
export function validateDraft(draft){
 if(draft?.format!==DRAFT_FORMAT||!validId(draft.id)||!bounded(draft.createdAt,40)||!Array.isArray(draft.files)||!Array.isArray(draft.runs)||!Number.isSafeInteger(draft.nextOrdinal)||draft.nextOrdinal<1||!draft.details||!draft.view)throw Error('Invalid current card-list draft');
 const files=new Map(),fingerprints=new Set();for(const f of draft.files){
  if(!hex(f.id)||files.has(f.id)||!bounded(f.name,250)||!['manabox','tcg-archivist','card-list','manual'].includes(f.format)||!Number.isSafeInteger(f.ordinal)||f.ordinal!==files.size||!Number.isSafeInteger(f.sourceRows)||f.sourceRows<0)throw Error('Invalid or duplicate CSV intake segment');
  const fingerprint=f.sourceDigest??f.id;if(!hex(fingerprint)||f.evidenceSha256!==undefined&&!hex(f.evidenceSha256)||fingerprints.has(fingerprint)&&f.intentionalReuse!==true)throw Error('Invalid duplicate or source evidence identity');
  fingerprints.add(fingerprint);availabilityFromChoice(f.availability?.mode,f.availability?.confirmedDay);files.set(f.id,f);
 }
 const ids=new Set();for(const r of draft.runs){
  if(!r||!bounded(r.id,200)||!r.id||ids.has(r.id)||!files.has(r.fileId)||r.segmentOrdinal!==files.get(r.fileId).ordinal||!Number.isSafeInteger(r.ordinal)||r.ordinal<1||r.ordinal>=draft.nextOrdinal||!Number.isSafeInteger(r.copyOffset??0)||(r.copyOffset??0)<0||r.quantity!==null&&(!Number.isSafeInteger(r.quantity)||r.quantity<1||r.quantity>CARD_LIST_LIMITS.copies)||r.grade!==null&&!IMPORT_GRADES.includes(r.grade)||r.finish!==null&&!IMPORT_FINISHES.includes(r.finish))throw Error('Invalid current card-list row');
  for(const k of ['name','setCode','setName','collectorNumber','scryfallId','language','rawQuantity','rawFinish','rawGrade','purchaseRaw','marketRaw','purchaseCurrency','misprint','altered'])if(!bounded(r[k]??'',1000))throw Error('CSV field is too long to retain safely');
  for(const k of ['purchaseWeight','marketWeight'])if(r[k]!==null&&(!Number.isSafeInteger(r[k])||r[k]<0||r[k]>1000000000000))throw Error('Invalid price hint');
  ids.add(r.id);
 }
 total(draft.runs);
 return draft;
}
/** Append only after exact-file digest and structural validation. The full lot
 * cost is never allocated here. Each segment owns its physical count date. */
export async function appendCardListFile(draft,{text,file,filename,availability,intentionalReuse=false}){
 validateDraft(draft);
 const parsed=file?await parseCardListCsvFile(file):parseCardListCsv(text);
 const sourceDigest=parsed.sourceDigest??await sha256Text(text),fact=availabilityFromChoice(availability?.mode,availability?.confirmedDay);
 const duplicate=draft.files.some(f=>(f.sourceDigest??f.id)===sourceDigest);
 if(duplicate&&!intentionalReuse)throw Error('This exact CSV is already in this purchase lot. Confirm a separate physical scan only if these are different copies.');
 const id=duplicate?await sha256Text('repeat:'+sourceDigest+':'+crypto.randomUUID()):sourceDigest;
 let nextOrdinal=draft.nextOrdinal;
 const ordered=parsed.hasScanOrder?sortCardRuns(parsed.runs,'scan'):parsed.runs;
 const f={id,sourceDigest,...(intentionalReuse?{intentionalReuse:true}:{}),name:String(filename||'Card list.csv').slice(0,250),format:parsed.format,ordinal:draft.files.length,sourceRows:parsed.runs.length,availability:fact};
 const runs=ordered.map(r=>({...r,id:id+':'+r.ordinal,fileId:id,sourceOrdinal:r.ordinal,segmentOrdinal:f.ordinal,ordinal:nextOrdinal++,copyOffset:0}));
 return validateDraft({...draft,files:[...draft.files,f],runs:[...draft.runs,...runs],nextOrdinal,details:{...draft.details,trustReported:false}});
}
export function replaceDraftRuns(draft,runs){
 return validateDraft({...draft,runs,details:{...draft.details,trustReported:false}});
}
export function updateDraftFileAvailability(draft,id,availability){
 if(!draft.files.some(f=>f.id===id))throw Error('Import file no longer exists');
 const fact=availabilityFromChoice(availability?.mode,availability?.confirmedDay);
 return validateDraft({...draft,files:draft.files.map(f=>f.id===id?{...f,availability:fact}:f)});
}
/** Correct an absent physical card with one separately dated manual source. */
export async function addManualDraftRun(draft,card,availability){
 const id=await sha256Text('manual:'+crypto.randomUUID());
 const file={id,name:'Manual correction',format:'manual',ordinal:draft.files.length,sourceRows:1,availability:availabilityFromChoice(availability?.mode,availability?.confirmedDay)};
 const run={id:id+':1',fileId:id,segmentOrdinal:file.ordinal,sourceOrdinal:1,ordinal:draft.nextOrdinal,copyOffset:0,quantity:card.quantity,name:card.name??'',setCode:card.setCode??'',setName:card.setName??'',collectorNumber:card.collectorNumber??'',grade:null,finish:null,purchaseWeight:null,marketWeight:null,purchaseCurrency:'',scanOrder:null};
 return validateDraft({...draft,files:[...draft.files,file],runs:[...draft.runs,run],nextOrdinal:draft.nextOrdinal+1,details:{...draft.details,trustReported:false}});
}
