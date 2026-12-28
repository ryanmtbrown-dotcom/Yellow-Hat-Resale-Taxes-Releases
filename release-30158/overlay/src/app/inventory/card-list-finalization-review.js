/** Owner: pure native whole-lot finalization review, shared with external reviewed intake. */
import {csvPurchasePlan} from './card-list-purchase-plan.js';
import {moneyCents} from '../ebay/ebay-csv.js';
import {normalizeAcquisitionAvailability} from './card-acquisition-availability.js';
import {validateLotDisplay} from './card-lot-display.js';
import {prepareCardListLines,reportedPurchaseCents} from './card-list-cost-allocation.js';
import {validateDraft,draftCounts} from './card-list-lot-draft.js';
import {addAcquisition,blankCardInventory} from './card-inventory-domain.js';
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
export const sourceFiles=draft=>draft.files.filter(f=>f.format!=='manual').map(f=>({sha256:f.sourceDigest??f.id,name:f.name,...(f.intentionalReuse?{intentionalReuse:true,segmentId:f.id}:{}),...(f.evidenceSha256?{evidenceSha256:f.evidenceSha256}:{})}));
export function prepareCardListFinalization(draft,{completeScope=false,confirmedReportedCents=null,purchaseReview}={}){
 validateDraft(draft);const d=draft.details,counts=draftCounts(draft);
 if(!completeScope)throw Error('Finalization must be explicitly requested');
 if(!counts.quantity||counts.unresolved)throw Error('Resolve all missing card identities, quantities, conditions and finishes');
 validateLotDisplay(d);if(!date(d.acquiredDate))throw Error(d.source==='owner_transfer'?'Enter the ownership transfer date':'Enter the actual original acquisition date');
 if(!['purchase','owner_transfer','other'].includes(d.source))throw Error('Choose the acquisition source');
 const availabilityByFile=new Map(draft.files.map(f=>[f.id,normalizeAcquisitionAvailability(f.availability,d.acquiredDate).availability]));
 let costStatus=d.costStatus,amountCents=0,method=d.method;
 if(costStatus==='reported'){
  const reported=reportedPurchaseCents(draft.runs,{confirmMissingUSD:d.confirmMissingUSD});
  if(reported===null||confirmedReportedCents!==reported)throw Error('Explicitly confirm the final combined ManaBox purchase total');
  costStatus=reported===0?'zero':'paid';amountCents=reported;method='purchase';
 }else if(costStatus==='paid'){
  amountCents=moneyCents(d.amount);if(!Number.isSafeInteger(amountCents)||amountCents<=0)throw Error('Enter the actual whole-lot purchase price');
 }else if(!['unknown','zero'].includes(costStatus))throw Error('Choose whether purchase cost is known, zero or unknown');
 if(costStatus==='paid'&&d.source!=='purchase')throw Error('A paid merchandise purchase must be a real business purchase');
 const intent=d.expenseIntent;
 if(!['none','create','link'].includes(intent)||costStatus!=='paid'&&intent!=='none')throw Error('Choose an appropriate optional expense action');
 if(intent!=='none'&&(!d.paidConfirmed||!d.resaleConfirmed||!date(d.paidDate)||!String(d.receiptReference).trim()))throw Error('Confirm actual payment, paid date, receipt reference and business resale before posting or linking an expense');
 const purchasePlan=intent==='create'&&purchaseReview?csvPurchasePlan({...purchaseReview,gross:amountCents,paidDate:d.paidDate}):null;
 if(purchaseReview&&costStatus==='paid'&&purchasePlan?.mode!=='pending'&&purchaseReview.completeResale!==true)
  throw Error('Add the remaining resale scans before spreading the purchase cost across this lot.');
 if(purchasePlan?.mode==='split')amountCents=purchasePlan.allocation.businessCents;
 if(purchasePlan?.mode==='pending'){costStatus='unknown';amountCents=0;}
 const prepared=prepareCardListLines(draft.runs,{costStatus,amountCents,method,confirmMissingUSD:d.confirmMissingUSD,availabilityByFile});
 const input={...prepared,label:d.label,source:d.source,costStatus,amountCents,acquiredDate:d.acquiredDate,purchaseLocation:d.purchaseLocation,paidDate:d.paidDate||null,receiptReference:d.receiptReference||'',notes:d.notes||'',availability:{mode:[...availabilityByFile.values()].every(v=>v.mode==='always_available')?'always_available':'may_have_sold'},csvIntake:{format:'csv-lot/1',expenseIntent:intent,...(purchasePlan?{purchasePlan}:{}),costMethod:costStatus==='unknown'?'estimated':costStatus==='zero'?'equal':method,files:sourceFiles(draft)}};
 const lot=addAcquisition(blankCardInventory(),input,{id:draft.id,at:draft.createdAt}).lot;
 return {lot,counts,method,amountCents,costStatus};
}
