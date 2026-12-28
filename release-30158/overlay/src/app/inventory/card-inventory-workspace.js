import {chooseManualMkmVariant} from '../cards/mkm-variant-dialog.js';
import {activeShippingMethods} from '../order-management/shipping-method-catalog.js';
import {orderDisplayIdentity} from '../order-management/order-display-identity.js';
/**
 * Purpose: Phone-first Inventory > Card Inventory > Itemized / Bulk and guided lot entry.
 * Owner: Card Inventory presentation and local use-case orchestration.
 * Must not own: Marketplace financial truth, tax rules, persistent schema or shipping prices.
 */
import {recordHandledFailure} from '../diagnostics/diagnostic-error-trace.js';
import {createCardListImportWorkspace} from './card-list-import-workspace.js';
import {createCardPurchaseCoordination} from './card-purchase-coordination.js';
import {createMerchandiseCostsEntryRepository} from '../taxes/merchandise-costs-entry-repository.js';
import {createSelectedEvidenceVault} from '../evidence/v2/selected-evidence-current-vault.js';
import {createExpenseImportInbox} from '../expenses/expense-import-inbox.js';
import {availabilityFromChoice,acquisitionAvailabilityLabel,normalizeAcquisitionAvailability} from './card-acquisition-availability.js';
import {availabilityDateGroups} from './card-availability-correction.js';
import {confirmedShipDate,activeShipments} from './card-inventory-domain.js';
import {catalogDisplayNames} from './card-catalog-annotations.js';
import {createInventoryBrowseIndex} from './card-inventory-list-filter.js';
import {lotDisplay,validateLotDisplay} from './card-lot-display.js';
import {cardFinancialIndex,cardFinancials} from './card-browse-financials.js';
import {inventoryBrowsePreferences,mountInventoryBrowser,renderLotFinancials,renderLotFinancialDetails,renderFinancialBasisControl} from './card-inventory-browse-ui.js';
import {readFinancialBasis} from './card-financial-cohorts.js';
import {bindCompactCardFinancials} from './card-compact-finance.js';
import {cardFinish,finishFields,FINISH_CHOICES,FINISH_LABELS} from './card-finish.js';
import {inventoryCardFace} from './card-inventory-face.js';
import {createInventoryVisuals} from './card-inventory-visuals.js';
import {openAllocationCorrection} from './card-allocation-correction-ui.js';
import {shippingAt,currentShippingMethodRate,shippingCostUsesMethodDefault} from './card-shipping-policy.js';
import {currentShippingSelectionRules} from './card-shipping-rule-selection.js';
import {renderShippingRuleEditor,shippingRuleInput} from './card-shipping-rule-editor.js';
import {parseShippingExportCsv} from './card-sales-source.js';
import {renderProfitOverview,renderGroup,renderShippingRates,renderShippingMethod,
 renderSourceImports,renderReset} from './card-profitability-view.js';
import {renderCardProfitHelpDialog,bindCardProfitHelp} from './card-profit-help-dialog.js';
import {requestManualInventorySync} from '../sync/manual-inventory-sync.js';
import {inventoryReconciliationView} from './operational-v2-inventory-ui-adapter.js';
import {renderInventoryCalculationDialog,bindInventoryCalculations,createInventoryCalculationRegistry} from './card-calculation-dialog.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=c=>'$'+(Number(c||0)/100).toFixed(2);
const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const qty=n=>Number(n).toLocaleString('en-US');
function cents(value){
 const v=String(value??'').trim().replace(/^\$/,'');
 if(!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(v))throw Error('Enter the exact paid amount in dollars');
 const parts=v.split('.');
 return Number(parts[0])*100+Number((parts[1]||'').padEnd(2,'0'));
}
const field=(caption,name,value='',extra='')=>'<label class="cardinv-field"><span>'+esc(caption)+'</span><input name="'+name+'" value="'+esc(value)+'" '+extra+'/></label>';
const select=(caption,name,options,value)=>'<label class="cardinv-field"><span>'+esc(caption)+'</span><select name="'+name+'">'+
 options.map(([k,label])=>'<option value="'+esc(k)+'" '+(k===value?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label>';
const button=(label,key,klass='')=>'<button type="button" class="cardinv-button '+klass+'" data-action="'+key+'">'+label+'</button>';
function cardRow(line,finance,basis,register,canEdit){
 return '<details class="cardinv-line cardinv-browse-group inventory-card-group"><summary>'+inventoryCardFace(line,finance,line.remaining??line.quantity,{},{quantityLabel:'on hand',basis,register})+'</summary><div class="cardinv-browse-body">'+'<small class="cardinv-lot-origin">'+esc(line.setName||line.setCode||'Unknown set')+(cardFinish(line)==='etched'?' · Etched Foil':'')+'</small>'+(['confirmed_on_hand','always_available'].includes(line.availability?.mode)?'<small>'+esc(acquisitionAvailabilityLabel(line))+'</small>':'')+(canEdit?'<button type="button" class="cardinv-button cardinv-button-small" data-edit-printing>Edit card</button>':'')+'</div></details>';
}
const defaultDraft=mode=>({
 mode,label:'',lotSetCode:'',purchaseLocation:'',source:'purchase',costStatus:'paid',quantity:'',amount:'',acquiredDate:today(),
 availabilityChoice:'',confirmedDay:today(),paidDate:today(),receiptReference:'',notes:'',countEstimated:false,paidConfirmed:false,resaleConfirmed:false,lines:[]
});
function rawCardForm(){
 return '<form data-card-line class="cardinv-form"><h3>Identify a card</h3>'+
 field('Card name','name','','required maxlength="180"')+
 field('Set name','setName','','maxlength="180"')+
 field('Set code','setCode','','maxlength="12"')+
 field('Collector number','collectorNumber','','maxlength="60"')+
 select('Condition','condition',[['NM','Near Mint'],['LP','Lightly Played'],['MP','Moderately Played'],['HP','Heavily Played'],['D','Damaged'],['U','Not provided']],'NM')+
 select('Finish','finish',FINISH_CHOICES,'unknown')+
 field('Quantity','quantity','1','required type="number" min="1" inputmode="numeric"')+
 '<button type="submit" class="cardinv-button cardinv-primary">Add Card</button></form>';
}
function readLine(form){
 const f=new FormData(form);
 const line={name:String(f.get('name')||'').trim(),setName:String(f.get('setName')||'').trim(),
  collectorNumber:String(f.get('collectorNumber')||'').trim(),condition:String(f.get('condition')),
  ...finishFields(f.get('finish')),quantity:Number(f.get('quantity'))};
 const setCode=String(f.get('setCode')||'').trim().toUpperCase();
 if(setCode)line.setCode=setCode;
 return line;
}
export function createCardInventoryWorkspace({main,back,focusMain=()=>{},notify=()=>{},
 inventoryRepository=null,ordersRepository=null,pullRepository=null,diagnostics=null,setHeaderContext=()=>{},setImmersive=()=>{},createReviewOrders=null,visualLookup}={}){
 if(!inventoryRepository||!ordersRepository||
  inventoryRepository.protocol!=='current-v2'||
  ordersRepository.protocol!=='current-v2')
  throw Error('Card Inventory requires two authenticated current V2 owners');
 const repository=inventoryRepository,orders=ordersRepository,
  merchandise=createMerchandiseCostsEntryRepository(),vault=createSelectedEvidenceVault();
 const native=globalThis.YellowHatInvoiceImport;
 const reconcileCurrent=options=>repository.reconcileOrders(options);
 let savedPriceRecovery=null,savedPriceReview=null;
 let page='parent',mode='itemized',draft=null,currentLotId=null,snapshot=null,message='',busy=false;
 let currentProfitOrderId='',currentShippingMethod='',orderCostReturn=null;
 let lotSaleCorrections=[];
 const itemizedBrowse=inventoryBrowsePreferences(),bulkBrowse={...inventoryBrowsePreferences(),view:'lots',scope:'bulk'};
 let focusedLotLine=null,lotBack='list',bulkHistoryBack='list';
 let disposed=false,remoteRefreshing=false,disposeBrowse=()=>{},reviewOrders=null;
 async function onRemoteData(event){
  if(disposed||remoteRefreshing||busy||
   !['card-inventory','operational-orders'].includes(event?.detail?.ownerId))return;
  const current=page;
  if(!['list','lot','bulk-history','profit'].includes(current)||
   !main.querySelector('.cardinv')||
   main.querySelector('form:not([hidden]), dialog[open], [role="dialog"], [aria-busy="true"]'))
   return;
  const focused=document.activeElement;
  if(main.contains(focused)&&focused?.matches?.('input,select,textarea'))return;
  remoteRefreshing=true;
  const scroll=window.scrollY;
  try{
   await load();
   if(disposed||page!==current||!main.querySelector('.cardinv'))return;
   if(current==='list')await list();
   else if(current==='lot')await lotDetail();
   else if(current==='bulk-history')bulkHistory();
   else if(current==='profit')await profit();
   requestAnimationFrame(()=>window.scrollTo(0,scroll));
  }catch{/* Remote view refresh must not interrupt inventory corrections. */}
  finally{remoteRefreshing=false;}
 }
 window.addEventListener('yellowhat-remote-record-applied',onRemoteData);
 const tile=(label,description,key)=>button('<div><strong>'+esc(label)+'</strong><small>'+esc(description)+'</small></div><span aria-hidden="true">›</span>',key,'cardinv-tile cardinv-task-tile');
 const tasks=(label,links)=>'<nav class="cardinv-menu" aria-label="'+esc(label)+'">'+links+'</nav>';
 let acquisitionBack='list';
 const title=(name,returnAction='back')=>{
  const destinations={dashboard:'Dashboard',parent:'Inventory',menu:'Card Inventory',
   list:mode==='bulk'?'Bulk Card Inventory':'Itemized Card Inventory',basic:'Purchase details',cards:'Card details',
   'inventory-import':'Import Purchased Inventory',
   'bulk-history':'Bulk purchase history',lot:'Purchase group',profit:'Card Profitability',
   'shipping-settings':'Shipping rates','shipping-rule-settings':'Shipping rates',
   'bulk-cost-setting':'Inventory',
   'return-to-orders':'Orders'};
  const target=destinations[returnAction];
  return '<header class="cardinv-header">'+
 '<button type="button" class="cardinv-back" data-action="'+returnAction+'">‹ Back'+(target?' to '+esc(target):'')+'</button>'+
 '<small>YELLOW HAT RESALE</small><h1>'+esc(name)+'</h1></header>';
 };
 function screen(html,traceRegistry){
  disposeBrowse();disposeBrowse=()=>{};
  main.innerHTML='<section class="cardinv">'+html+'</section>'+renderCardProfitHelpDialog()+renderInventoryCalculationDialog();
  main.querySelectorAll('[data-action]').forEach(el=>el.addEventListener('click',()=>void action(el.dataset.action,el.dataset.id)));
  bindCardProfitHelp(main);
  bindInventoryCalculations(main,traceRegistry);
  bindCompactCardFinancials(main,traceRegistry);
  focusMain();
 }
 function showMessage(){
  return message?'<p class="cardinv-notice" role="status">'+esc(message)+'</p>':'';
 }
 async function load(){
  try{snapshot=await repository.list();}catch(e){snapshot=null;recordHandledFailure(e,{code:'INVENTORY_READ_FAILED',subsystem:'inventory',operation:'read'});message='Inventory unavailable: '+e.message;notify(message,true);}
 }
 function parent(){
  page='parent';screen(title('Inventory','dashboard')+showMessage()+
   '<p class="cardinv-intro">Browse stock, add purchases, or review card profitability.</p>'+
   tasks('Inventory tasks',tile('Card Inventory','Browse itemized cards and bulk lots, or review profitability.','menu')+
   tile('Import Purchased Inventory','Add stock from a card list, enter a purchase by hand, or review the purchase inbox.','inventory-import')));
 }
 async function importMenu(){
  page='inventory-import';let rows=[],draftsUnavailable=false;
  try{rows=await repository.csvDrafts.list();}catch(e){draftsUnavailable=true;message='Saved imports unavailable: '+e.message;}
  screen(title('Import Purchased Inventory','parent')+showMessage()+
   '<section class="cardinv-intake-group"><h2>Continue reviewing</h2>'+
   tasks('Continue reviewing',tile('Inventory Purchase Inbox','Review purchases sent from the secure connection.','plugin-inbox'))+
   '<h3>Saved import drafts</h3>'+
   (rows.map(r=>'<section class="cardinv-line cardinv-saved-draft"><strong>'+esc(r.details.label||'Unfinished purchase')+'</strong><p>'+qty(r.counts.quantity)+' '+(r.counts.quantity===1?'card':'cards')+' · '+qty(r.counts.files)+' '+(r.counts.files===1?'file':'files')+'</p><div class="cardinv-intake-draft-actions"><button type="button" class="cardinv-button cardinv-primary" data-action="csv-open" data-id="'+esc(r.id)+'">Continue import</button><button type="button" class="cardinv-button cardinv-button-subtle" data-action="csv-discard" data-id="'+esc(r.id)+'">Delete draft</button></div></section>').join('')||(draftsUnavailable?'':'<p class="cardinv-hint">No saved import drafts.</p>'))+'</section>'+
   '<section class="cardinv-intake-group"><h2>Start a purchase</h2>'+tasks('Start a purchase',
    tile('Import card list (CSV)','Start with a ManaBox or CSC100 card list.','csv-new')+
    tile('Itemized entry','Enter each card’s printing and quantity.','manual-itemized')+
    tile('Bulk entry','Record a lot without identifying every card.','manual-bulk'))+'</section>');
 }
 async function openCsv(id,targetLotId=null){
  page='csv-editor';disposeBrowse();disposeBrowse=()=>{};
  try{await createCardListImportWorkspace({main,repository,vault,ensurePurchase,focusMain,targetLotId,
   back:async notice=>{message=notice||'';if(targetLotId)await lotDetail();else await importMenu();},onFinalized:async(lot,notice)=>{message=notice;mode=lot.mode;currentLotId=lot.id;lotBack='list';await load();await lotDetail();}}).show(id);}
  catch(e){message='Unable to open import: '+e.message;await importMenu();}
 }
 function menu(){
  page='menu';screen(title('Card Inventory','parent')+showMessage()+
   '<h2>Browse stock</h2>'+tasks('Browse stock',tile('Itemized cards','Look up a specific printing or review identified cards by purchase lot.','itemized')+
   tile('Bulk lots','Review lot history, estimated balances, and physical counts.','bulk'))+
   '<h2>Analysis and maintenance</h2>'+tasks('Analysis and maintenance',tile('Card Profitability','Review sales, costs, fees, shipping and allocation details.','profit')+
   tile('Bulk Cost Estimate','Set the operational estimate for unidentified bulk with no recorded cost.','bulk-cost-setting'))+
   '<section class="cardinv-panel cardinv-maintenance"><h2>Shipment reconciliation</h2>'+
   '<p>Recheck how shipped orders are matched to inventory. Use this if assignments need review.</p>'+
   button('Reconcile inventory assignments','reconcile','cardinv-button-subtle')+'</section>');
 }
 async function datasets(){
  if(repository.protocol==='current-v2')
   throw Error('Current V2 Inventory cannot read an unauthenticated financial Order report');
  const active=await tcg.read();
  return Object.values(active.accounts||{}).flatMap(years=>
   Object.values(years||{}).map(record=>record?.active).filter(Boolean));
 }
 async function getProfitReport(){
  if(repository.protocol==='current-v2')return repository.profitability();
  return summarizeProfit(await repository.read(),await orders.list(),await datasets());
 }
 async function list(){
  page='list';const rows=snapshot?.lots||[];
  try{
   if(!snapshot)throw Error('Current inventory could not be read.');
   const catalogNames=catalogDisplayNames(await repository.read());
   // Physical stock is authoritative for browsing; profitability supplies only lot metrics.
   let groups=new Map(),pooled=null,financials=new Map(),profitReport=null;
   try{const report=await getProfitReport();profitReport=report;groups=new Map((report.acquisitionGroups||report.groups).map(g=>[g.id,g]));pooled=report.groups.find(g=>g.id==='shared-bulk-pool');financials=cardFinancialIndex(report);}
   catch(error){recordHandledFailure(error,{code:'INVENTORY_PROFIT_READ_FAILED',subsystem:'inventory',operation:'browse-lot-metrics'});}
   if(disposed||page!=='list')return;
   const bulk=mode==='bulk',scoped=bulk?rows.filter(l=>l.mode==='bulk'):rows.filter(l=>l.mode==='itemized'||l.lines?.length);
   const index=createInventoryBrowseIndex(scoped,catalogNames,financials);
   const identified=index.entries.reduce((n,r)=>n+r.remaining,0);
   const traceRegistry=createInventoryCalculationRegistry();
   screen(title(bulk?'Bulk Card Inventory':'Itemized Card Inventory','menu')+showMessage()+
    '<div class="cardinv-summary"><span>'+qty(bulk?snapshot?.bulkBalance??0:identified)+
    (bulk?' net bulk balance':' cards on hand')+'</span><span>'+qty(scoped.length)+(scoped.length===1?' purchase lot':' purchase lots')+'</span></div>'+
    button('＋ Add '+(bulk?'Bulk':'Itemized')+' Inventory','new','cardinv-primary')+
    (bulk&&snapshot.bulkConfirmedRemaining>0?'<p class="cardinv-helperline">Recorded lot stock: '+qty(snapshot.bulkRecordedRemaining)+' · Confirmed-lot or scanned copies remaining: '+qty(snapshot.bulkConfirmedRemaining)+'</p>':'')+
    (bulk?'<p class="cardinv-hint">The net balance includes identified cards, unmatched sales and count corrections. It is not a separate physical count.</p>':'')+
    (bulk?button('Adjust Physical Bulk Count','bulk-adjust','cardinv-button-subtle')+(pooled?renderGroup(pooled,catalogNames,traceRegistry.register,profitReport):button('Bulk Purchase History','bulk-history','cardinv-button-subtle')):'')+
    '<div class="cardinv-browser" data-inventory-browser></div>',traceRegistry);
   disposeBrowse=mountInventoryBrowser(main.querySelector('[data-inventory-browser]'),{index,state:bulk?bulkBrowse:itemizedBrowse,groups,bulk,visualLookup,register:traceRegistry.scope(),onLot:(id,lineId)=>{
    currentLotId=id;focusedLotLine=lineId;lotBack='list';message='';void lotDetail();}});
  }catch(e){recordHandledFailure(e,{code:'INVENTORY_READ_FAILED',subsystem:'inventory',operation:'browse'});message='Inventory summary needs review: '+e.message;
   screen(title('Card Inventory','menu')+showMessage()+button('Add Inventory','new','cardinv-primary'));}
 }
 function collectBasics(){
  const form=main.querySelector('[data-lot-basics]');if(!form)return;
  const f=new FormData(form);
  for(const key of ['label','lotSetCode','purchaseLocation','source','costStatus','quantity','amount','acquiredDate','availabilityChoice','confirmedDay','paidDate','receiptReference','notes'])
   if(form.elements.namedItem(key))draft[key]=String(f.get(key)??'').trim();
  if(mode==='bulk')draft.countEstimated=f.get('countEstimated')==='on';
  draft.paidConfirmed=f.get('paidConfirmed')==='on';
  draft.resaleConfirmed=f.get('resaleConfirmed')==='on';
 }
 function basics(){
  page='new';
  const paid=draft.costStatus==='paid';
  screen(title('New '+(mode==='bulk'?'Bulk':'Itemized')+' Lot',acquisitionBack)+
   '<p class="cardinv-step">STEP 1 OF '+(mode==='bulk'?'2':'3')+' · ACQUISITION</p>'+
   showMessage()+'<form class="cardinv-form" data-lot-basics>'+
   field('Purchase lot name','label',draft.label,'required maxlength="180"')+
   field('Set code (optional)','lotSetCode',draft.lotSetCode,'maxlength="12" placeholder="e.g. SLD"')+
   field('Purchase location (optional)','purchaseLocation',draft.purchaseLocation,'maxlength="180"')+
   select('Acquisition source','source',[['purchase','Purchased'],['owner_transfer','Owner personal-to-business transfer'],['other','Other source']],draft.source)+
   select('Acquisition cost for analysis','costStatus',[['paid','Known purchase price'],['zero','Zero-cost cards'],['unknown','No recorded purchase cost — operational estimate']],draft.costStatus)+
   field('Total number of physical cards','quantity',draft.quantity,'required type="number" min="1" inputmode="numeric"')+
   (mode==='bulk'?'<label class="cardinv-check"><input type="checkbox" name="countEstimated" '+(draft.countEstimated?'checked':'')+'/> Card count is an estimate</label>':'')+
   field('Date acquired','acquiredDate',draft.acquiredDate,'type="date" required')+
   select('Are all cards in this batch still on hand?','availabilityChoice',[['','Choose one'],['confirmed_on_hand','Yes — all cards confirmed on hand'],['may_have_sold','Some may already have sold'],['always_available','Always available']],draft.availabilityChoice)+
   (draft.availabilityChoice==='confirmed_on_hand'?field('Physically confirmed on hand on','confirmedDay',draft.confirmedDay,'type="date" required max="'+today()+'"'):'')+
   '<small class="cardinv-hint">Eligible from the count date. Earlier sales need earlier stock evidence.</small>'+
   (paid?field('Total purchase price ($)','amount',draft.amount,'required inputmode="decimal"')+
     field('Actual payment / card-charge date','paidDate',draft.paidDate,'type="date" required')+
     field('Unique receipt or order reference','receiptReference',draft.receiptReference,'maxlength="120" required')+
     '<label class="cardinv-check"><input type="checkbox" name="paidConfirmed" '+(draft.paidConfirmed?'checked':'')+'/> I confirm that this merchandise purchase has actually been paid or charged to the business.</label>'+
     '<label class="cardinv-check"><input type="checkbox" name="resaleConfirmed" '+(draft.resaleConfirmed?'checked':'')+'/> I confirm this merchandise was purchased for business resale and should be recorded in the purchase-cost books once.</label>':
     '<p class="cardinv-hint">'+(mode==='bulk'&&draft.costStatus==='unknown'?'Unidentified bulk receives the adjustable operational unit estimate; no expense is created.':'Unknown itemized acquisition cost is not automatically assigned a bulk estimate. No expense is created.')+'</p>')+
   '<label class="cardinv-field"><span>Optional notes</span><textarea name="notes" maxlength="500">'+esc(draft.notes)+'</textarea></label>'+
   '<button type="submit" class="cardinv-button cardinv-primary">Next ›</button></form>');
  main.querySelector('[name="availabilityChoice"]').addEventListener('change',()=>{collectBasics();basics();});
  main.querySelector('[name="costStatus"]').addEventListener('change',()=>{
    collectBasics();basics();
  });
  main.querySelector('[name="source"]').addEventListener('change',()=>{
    collectBasics();
    if(draft.source==='owner_transfer'&&draft.costStatus==='paid')draft.costStatus='unknown';
    basics();
  });
  main.querySelector('[data-lot-basics]').addEventListener('submit',event=>{
   event.preventDefault();collectBasics();
   try{
    validateLotDisplay(draft);
    normalizeAcquisitionAvailability(availabilityFromChoice(draft.availabilityChoice,draft.confirmedDay),draft.acquiredDate);
    if(draft.countEstimated&&draft.availabilityChoice==='confirmed_on_hand')throw Error('Confirmed on hand requires an exact physical count');
    if(!draft.label||!Number.isSafeInteger(Number(draft.quantity))||Number(draft.quantity)<1)throw Error('Enter the lot name and card quantity');
    if(draft.costStatus==='paid'&&(draft.source!=='purchase'||cents(draft.amount)<=0||
      !draft.paidDate||!draft.receiptReference||!draft.paidConfirmed||!draft.resaleConfirmed))
     throw Error('Confirm the paid merchandise, business resale use, charge date and unique receipt');
    message='';
    if(mode==='bulk')review();else cards();
   }catch(e){message=e.message;basics();}
  });
 }
 function cards(){
  page='new';
  const count=draft.lines.reduce((n,l)=>n+l.quantity,0);
  screen(title('Itemize Cards','basic')+'<p class="cardinv-step">STEP 2 OF 3 · CARD DETAILS</p>'+
   '<p>'+qty(count)+' / '+qty(draft.quantity)+' cards identified. Each card must have its exact printing and condition.</p>'+
   showMessage()+
   '<div class="cardinv-lines">'+draft.lines.map((l,i)=>'<div class="cardinv-line"><strong>'+esc(l.name)+'</strong>'+
   '<small>'+esc(l.setName)+' #'+esc(l.collectorNumber)+' · '+qty(l.quantity)+'</small>'+
   '<button type="button" data-action="drop-line" data-id="'+i+'">Remove</button></div>').join('')+'</div>'+
   rawCardForm()+button('Review Lot','review','cardinv-primary'));
  main.querySelector('[data-card-line]').addEventListener('submit',async event=>{
   event.preventDefault();
   try{
    const input=readLine(event.currentTarget),total=draft.lines.reduce((n,l)=>n+l.quantity,0)+input.quantity;
    if(!input.name||!Number.isSafeInteger(input.quantity)||
      input.quantity<1||total>Number(draft.quantity))throw Error('Complete the card identity and stay within lot quantity');
    const line=await chooseManualMkmVariant(input);if(!line)return;
    draft.lines.push(line);message='';cards();
   }catch(e){message=e.message;cards();}
  });
 }
 function review(){
  page='new';
  const count=draft.lines.reduce((n,l)=>n+l.quantity,0),bulk=mode==='bulk';
  screen(title('Review Acquisition',bulk?'basic':'cards')+
   '<p class="cardinv-step">STEP '+(bulk?'2 OF 2':'3 OF 3')+' · CONFIRM</p>'+showMessage()+
   '<section class="cardinv-panel"><h2>'+esc(draft.label)+'</h2>'+
   '<p>Quantity: '+qty(draft.quantity)+' · '+esc(draft.costStatus)+'</p>'+
   (draft.costStatus==='paid'?'<p>Paid amount: '+money(cents(draft.amount))+' · '+esc(draft.paidDate)+'</p>':'')+
   '<p>Card identities entered: '+qty(count)+'</p>'+
   '<p>'+esc(acquisitionAvailabilityLabel({availability:availabilityFromChoice(draft.availabilityChoice,draft.confirmedDay)}))+'</p>'+

   '<p class="cardinv-hint">'+(draft.costStatus==='paid'?
     'One real paid merchandise-purchase record will be posted or linked in the merchandise purchase books. Selling cards later only affects operational profitability and creates no second purchase expense.':
     'No paid purchase is being entered. Unidentified unknown-cost bulk uses the Inventory bulk estimate; any known or explicitly zero cost stays intact.')+
     '</p></section>'+
   button('Save Acquisition Lot','save','cardinv-primary'));
 }

 const {ensurePurchase,attachOriginalReceipt:attachPurchaseReceipt}=createCardPurchaseCoordination({merchandise,vault});
 async function attachOriginalReceipt(lot,file){
  if(!file)return;
  try{
   await attachPurchaseReceipt(lot,file);
   message='Original purchase receipt copied into app-managed storage and verified by SHA-256.';
  }catch(e){message='Receipt not attached: '+e.message;}
  lotDetail();
 }
 async function save(){
  if(busy)return;busy=true;
  try{
   const input={...draft,availability:availabilityFromChoice(draft.availabilityChoice,draft.confirmedDay),quantity:Number(draft.quantity),
    amountCents:draft.costStatus==='paid'?cents(draft.amount):null};
   const lot=await repository.addLot(input);
   message='Inventory lot saved.';
   try{await reconcileCurrent();}
   catch(error){message+=' FIFO reconciliation is pending: '+error.message;}
   if(lot.costStatus==='paid'){
    try{message+=' '+await ensurePurchase(lot);}
    catch(error){message+=' Paid merchandise record needs attention: '+error.message+
      '. Inventory is safe; use Retry Purchase Record in the lot details.';}
   }else message+=' No purchase expense was recorded for this acquisition.';
   await load();currentLotId=lot.id;focusedLotLine=null;lotBack='list';lotDetail();
  }catch(e){message=e.message;review();}
  finally{busy=false;}
 }
 function bulkHistory(){
  page='bulk-history';const rows=(snapshot?.lots||[]).filter(x=>x.mode==='bulk');
  screen(title('Bulk Purchase History',bulkHistoryBack)+showMessage()+
   '<section class="cardinv-panel"><h2>Original purchases</h2>'+
   '<p class="cardinv-helperline">Underlying purchase receipts remain separate even though unidentified cards are costed together.</p></section>'+
   '<div class="cardinv-lots">'+rows.map(l=>
    '<article class="cardinv-cardrow"><strong>'+esc(lotDisplay(l).name)+'</strong>'+(lotDisplay(l).location?'<small>'+esc(lotDisplay(l).location)+'</small>':'')+
    '<small>'+esc(l.acquiredDate)+' · '+qty(l.quantity)+' acquired · '+money(l.amountCents)+'</small>'+
    '<button type="button" class="cardinv-button cardinv-button-small" data-action="open-lot" data-id="'+
    esc(l.id)+'">Original purchase</button></article>').join('')+'</div>');
 }
 async function lotDetail(){
  page='lot';
  const lot=snapshot?.lots.find(l=>l.id===currentLotId);
  if(!lot){message='Lot not found';list();return;}
  const live=await repository.read();
  let currentOrders=new Map();
  try{currentOrders=new Map((await orders.list()).map(o=>[o.id,o]));}catch(error){recordHandledFailure(error,{code:'INVENTORY_ORDER_IDENTITY_READ_FAILED',subsystem:'inventory',operation:'lot-sale-identity'});}
  lotSaleCorrections=activeShipments(live).filter(sh=>!sh.reshipmentFor)
   .flatMap(sh=>sh.allocations.filter(part=>part.lotId===lot.id&&part.lineId!==null)
    .map(part=>({orderId:sh.orderId,sourceOrderId:sh.sourceOrderId,...orderDisplayIdentity(currentOrders.get(sh.orderId)??sh),
      orderCardIndex:part.orderCardIndex,quantity:part.quantity,
      card:lot.lines.find(line=>line.id===part.lineId)})));
  const saleCorrectionControls=lotSaleCorrections.length?
   '<section class="cardinv-panel"><h2>Correct an assigned sale</h2>'+ 
    
   lotSaleCorrections.map((entry,i)=>'<div class="cardinv-cardrow"><strong>'+esc(entry.card?.name||'Sold card')+'</strong>'+ 
    '<small class="cardinv-order-identity"><strong>'+esc(entry.orderDisplayName)+'</strong>'+(entry.purchaserName?'<small class="cardinv-order-alternate">'+esc(entry.purchaserName)+'</small>':'')+'</small><small>'+qty(entry.quantity)+' allocated</small>'+ 
    '<button type="button" class="cardinv-button cardinv-button-small" data-action="reassign-lot-sale" data-id="'+i+'">Reassign to bulk</button></div>').join('')+
   '</section>':'';
  const display=lotDisplay(lot);let cardReports=new Map(),lotReport=null;
  try{const report=await getProfitReport();cardReports=cardFinancialIndex(report).get(lot.id)||new Map();lotReport=(report.acquisitionGroups||report.groups).find(g=>g.id===lot.id);}
  catch(error){recordHandledFailure(error,{code:'INVENTORY_PROFIT_READ_FAILED',subsystem:'inventory',operation:'lot-card-metrics'});}
  if(disposed||page!=='lot'||currentLotId!==lot.id)return;
  const traceRegistry=createInventoryCalculationRegistry();
  screen(title(display.name,lotBack)+showMessage()+
   '<section class="cardinv-panel"><h2>Purchase performance</h2>'+renderLotFinancials(lot,lotReport,traceRegistry.register)+renderLotFinancialDetails(lot,lotReport,traceRegistry.register)+'</section>'+
   '<details class="cardinv-panel cardinv-lot-facts"><summary>Purchase and stock details</summary>'+(display.setCode?'<div class="cardinv-lot-fact">Set code: '+esc(display.setCode)+'</div>':'')+(display.location?'<div class="cardinv-lot-fact">Purchased from: '+esc(display.location)+'</div>':'')+'<div class="cardinv-lot-fact">'+qty(lot.remaining)+' of '+qty(lot.quantity)+' still on hand</div>'+
   (lot.mode==='bulk'?'<div class="cardinv-lot-fact">Unitemized bulk: '+qty(lot.unitemized)+'</div>':'')+
   '<div class="cardinv-lot-fact">Acquired: '+esc(lot.acquiredDate)+' · '+esc(lot.source.replaceAll('_',' '))+'</div>'+
   '<div class="cardinv-lot-fact">'+esc(lot.availability?.mode==='confirmed_on_hand'?'Whole lot confirmed on hand '+lot.availability.confirmedDay:acquisitionAvailabilityLabel(lot))+'</div>'+
   availabilityDateGroups(lot).map(g=>'<div class="cardinv-lot-fact">'+qty(g.quantity)+' cards · '+esc(g.alwaysAvailable?'Always available':g.confirmedDay?'Confirmed on hand '+g.confirmedDay:'May include previously sold cards')+'</div>').join('')+
   '<div class="cardinv-lot-fact">'+esc(lot.costStatus==='unknown'?'Recorded purchase cost: Unknown':'Recorded purchase cost: '+money(lot.amountCents))+'</div>'+
   (lot.receiptReference?'<div class="cardinv-lot-fact">Receipt: '+esc(lot.receiptReference)+'</div>':'')+
   '</details>'+
   '<section class="cardinv-lot-cards" aria-labelledby="inv-lot-cards"><h2 id="inv-lot-cards">Identified cards</h2>'+
   (lot.lines.length?'<label class="cardinv-field"><span>Find a card in this purchase lot</span><input type="search" data-lot-card-search placeholder="Card, set or collector number" autocomplete="off"></label><small class="cardinv-hint" role="status" data-lot-card-search-status></small>'+renderFinancialBasisControl(readFinancialBasis()):'')+
   '<div class="cardinv-lines" data-lot-card-lines></div></section>'+
   '<section class="cardinv-panel cardinv-lot-management"><h2>Manage purchase lot</h2>'+
   button('Edit purchase lot','rename-lot','cardinv-primary')+
   ((lot.costStatus==='paid'||lot.csvIntake?.purchasePlan?.mode==='pending')&&lot.csvIntake?.expenseIntent!=='none'?button('Verify / Retry Purchase Record','post-cost')+
    '<label class="cardinv-field"><span>Attach original invoice / receipt (optional now)</span>'+
    '<input type="file" data-lot-receipt accept=".pdf,.png,.jpg,.jpeg,.webp" />'+
    '<small>Copied to app-managed storage; attach later if unavailable today.</small></label>':'')+
   (lot.mode==='bulk'&&lot.unitemized?button('Itemize cards from this bulk lot','itemize','cardinv-primary')+button('Itemize bulk from CSV','csv-itemize'):'')+
   '</section>'+saleCorrectionControls+'<details class="cardinv-line cardinv-disclosure"><summary>Correct a mistaken acquisition</summary><p>Use deletion only for a purchase lot entered in error, not for a sale or a physical loss.</p>'+button('Delete mistaken acquisition','delete-lot')+'</details>',traceRegistry);
  const listArea=main.querySelector('[data-lot-card-lines]');
  const lotSearch=main.querySelector('[data-lot-card-search]'),lotSearchStatus=main.querySelector('[data-lot-card-search-status]');
  let selected=focusedLotLine?lot.lines.find(l=>l.id===focusedLotLine):null;
  let shown=0,lines=selected?[selected]:lot.lines;
  const searchText=new WeakMap();
  const visuals=createInventoryVisuals(listArea,{lookup:visualLookup});disposeBrowse=()=>visuals.dispose();
  function appendLotLines(){
   listArea.querySelector('[data-more-lot-lines]')?.remove();
   const next=lines.slice(shown,shown+40);for(const line of next){const t=document.createElement('template');t.innerHTML=cardRow(line,cardFinancials(lot,line,cardReports.get(line.id)),readFinancialBasis(),traceRegistry.register,typeof repository.editLotPrinting==='function');const el=t.content.firstElementChild;listArea.append(el);el.querySelector('[data-edit-printing]')?.addEventListener('click',()=>void editPrintingScreen(line.id));visuals.observe(el.querySelector('.inventory-card-face'),line);if(selected&&line.id===selected.id)el.open=true;}shown+=next.length;
   if(shown<lines.length){const more=document.createElement('button');more.type='button';more.className='cardinv-button cardinv-button-subtle';more.dataset.moreLotLines='';more.textContent='Show next '+Math.min(40,lines.length-shown)+' cards';more.onclick=appendLotLines;listArea.append(more);}
  }
  function redrawLotLines(){
   const tokens=String(lotSearch?.value??'').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
   const matching=line=>{
    if(!searchText.has(line))searchText.set(line,[line.name,line.setName,line.setCode,line.collectorNumber,line.collectorNumber?'#'+line.collectorNumber:'',line.condition,FINISH_LABELS[cardFinish(line)]].filter(Boolean).join(' ').toLocaleLowerCase());
    return tokens.every(token=>searchText.get(line).includes(token));
   };
   lines=tokens.length?lot.lines.filter(matching):selected?[selected]:lot.lines;
   if(lotSearchStatus)lotSearchStatus.textContent=tokens.length?qty(lines.length)+(lines.length===1?' matching card entry':' matching card entries'):'';
   shown=0;visuals.reset();listArea.replaceChildren();
   if(selected&&!tokens.length){
    const all=document.createElement('button');all.type='button';all.className='cardinv-button cardinv-button-subtle';
    all.textContent='Show all '+qty(lot.lines.length)+' card entries in this lot';
    all.onclick=()=>{focusedLotLine=null;selected=null;redrawLotLines();};listArea.append(all);
   }
   if(lines.length)appendLotLines();
   else listArea.textContent=tokens.length?'No cards in this purchase lot match the search.':'No individual cards identified yet.';
  }
  lotSearch?.addEventListener('input',redrawLotLines);
  redrawLotLines();
  main.querySelector('[data-lot-receipt]')?.addEventListener('change',e=>
   void attachOriginalReceipt(lot,e.target.files?.[0]));
 }
 async function editPrintingScreen(lineId){
  const lotId=currentLotId;page='edit-printing';
  let view;
  try{view=await repository.readLotPrinting(lotId,lineId);}
  catch(error){message=error.message;await lotDetail();return;}
  if(disposed||page!=='edit-printing'||currentLotId!==lotId)return;
  const line=view.line;
  screen(title('Edit card','lot')+showMessage()+
   '<form class="cardinv-form" data-printing-correction><div class="cardinv-lot-fact">'+qty(line.quantity)+' acquired '+(line.quantity===1?'copy':'copies')+' · purchase cost unchanged</div>'+
   field('Card name','name',line.name,'required maxlength="180"')+
   field('Set name','setName',line.setName,'maxlength="180"')+
   field('Set code','setCode',line.setCode,'maxlength="12"')+
   field('Collector number','collectorNumber',line.collectorNumber,'maxlength="60"')+
   select('Condition','condition',[['NM','Near Mint'],['LP','Lightly Played'],['MP','Moderately Played'],['HP','Heavily Played'],['D','Damaged'],['U','Not provided']],line.condition)+
   select('Finish','finish',FINISH_CHOICES,cardFinish(line))+
   '<p class="cardinv-hint">Corrects all copies in this card entry and recalculates matching sales. Any old printing-specific display annotation is cleared.</p>'+
   '<button class="cardinv-button cardinv-primary" type="submit">Save card and reconcile</button>'+button('Cancel','lot')+'</form>');
  const form=main.querySelector('[data-printing-correction]');
  form.addEventListener('submit',async event=>{
   event.preventDefault();const submit=form.querySelector('[type="submit"]');if(submit.disabled)return;submit.disabled=true;
   const values=Object.fromEntries(new FormData(form));
   try{
    const printing=await chooseManualMkmVariant({...values,quantity:line.quantity});
    if(!printing){submit.disabled=false;return;}
    const {quantity,...identity}=printing;
    const result=await repository.editLotPrinting(lotId,{lineId,proof:view.proof,values:identity});
    message='Card saved · '+qty(result.matchedCopies)+' of '+qty(line.quantity)+' copies matched to sales · '+qty(result.changedAllocations)+' allocations updated.';
    focusedLotLine=lineId;await load();await lotDetail();
   }catch(error){message='Card correction not saved: '+error.message;notify(message,true);if(form.isConnected){const old=form.querySelector('[role="alert"]');if(old)old.remove();const alert=document.createElement('p');alert.setAttribute('role','alert');alert.textContent=message;form.prepend(alert);submit.disabled=false;}}
  });
 }
 async function renameLotScreen(){
  const lot=snapshot?.lots.find(x=>x.id===currentLotId);
  if(!lot){message='Purchase group no longer exists';void load().then(list);return;}
  page='rename-lot';
  const display=lotDisplay(lot);
  let availability;
  try{availability=await repository.readLotAvailability(lot.id);}
  catch(error){message=error.message;await lotDetail();return;}
  if(disposed||page!=='rename-lot'||currentLotId!==lot.id)return;
  const dateFields=availability.groups.map((group,index)=>field(
   group.scope==='whole'?'Whole-lot physical confirmation date':(group.scope==='imported'?'Imported card batch':'Bulk itemization')+' · '+qty(group.quantity)+' cards',
   'availability-'+index,group.confirmedDay,'type="date" min="'+esc(availability.acquiredDate)+'" max="'+today()+'"'+(group.alwaysAvailable?' disabled':''))+
   '<label class="cardinv-check"><input type="checkbox" name="always-'+index+'"'+(group.alwaysAvailable?' checked':'')+'> Always available'+(group.scope==='whole'?' (selects all batches)':'')+'</label>'+
   '<small class="cardinv-hint">Current: '+esc(group.alwaysAvailable?'Always available':group.confirmedDay||'No separate confirmation date')+(group.scope==='itemized'?'':' · Blank = may include previously sold cards')+'</small>').join('');
  screen(title('Edit Purchase Lot','lot')+showMessage()+
   '<section class="cardinv-panel"><h2>Purchase details</h2>'+
   '<p class="cardinv-helperline">These display details do not change the original receipt, price or individual card printing identities.</p>'+
   '<form class="cardinv-form" data-rename-lot>'+
   field('Purchase lot name','label',display.name,'required maxlength="180"')+
   field('Set code','lotSetCode',display.setCode,'maxlength="12" placeholder="e.g. SLD"')+
   field('Purchase location','purchaseLocation',display.location,'maxlength="180"')+
   '<h2>Inventory availability</h2><small class="cardinv-hint">Always available removes the allocation date cutoff without changing the purchase date or cost.</small><div class="cardinv-lot-fact">Acquired: '+esc(availability.acquiredDate)+'</div>'+
   (availability.groups.length>1?'<small class="cardinv-hint">Card batches can have separate dates. Checking Always available for the whole lot selects it for every batch. A separate batch date still limits those cards.</small>':'')+dateFields+
   '<button type="submit" class="cardinv-button cardinv-primary">Save purchase details</button></form></section>');
  const dateForm=main.querySelector('[data-rename-lot]');
  availability.groups.forEach((g,i)=>{
   const checkbox=dateForm.elements.namedItem('always-'+i),date=dateForm.elements.namedItem('availability-'+i);
   checkbox.addEventListener('change',()=>{
    date.disabled=checkbox.checked;
    if(i===0&&checkbox.checked)availability.groups.forEach((_,j)=>{dateForm.elements.namedItem('always-'+j).checked=true;dateForm.elements.namedItem('availability-'+j).disabled=true;});
   });
  });
  dateForm.addEventListener('submit',async event=>{
   event.preventDefault();if(busy)return;busy=true;
   const form=event.currentTarget;
   try{
    const values=new FormData(form);
    const display={label:String(values.get('label')||'').trim(),lotSetCode:String(values.get('lotSetCode')||''),purchaseLocation:String(values.get('purchaseLocation')||'')};
    const dates=Object.fromEntries(availability.groups.flatMap((g,i)=>{const day=values.has('always-'+i)?'always':String(values.get('availability-'+i)||'');return day===(g.alwaysAvailable?'always':g.confirmedDay)?[]:[[g.id,day]];}));
    if(Object.keys(dates).length){
     const result=await repository.editLotAvailability(lot.id,{proof:availability.proof,dates,display});
     message='Purchase availability saved · '+qty(result.changedAllocations)+' allocations corrected · '+qty(result.assignedTasks)+' assignments checked.';
     globalThis.window?.dispatchEvent?.(new CustomEvent('yellowhat-operational-v2-sync-request',{detail:{inventoryReconciliation:true}}));
    }else{await repository.renameLot(lot.id,display.label,display);message='Purchase details saved.';}
    await load();await lotDetail();
   }catch(error){
    const notice=document.createElement('p');notice.className='cardinv-warning';
    notice.setAttribute('role','alert');notice.textContent=error.message;form.prepend(notice);
   }finally{busy=false;}
  });
 }
 function startItemize(){
  draft={lines:[],confirmedDay:today()};page='itemize';itemize();
 }
 function itemize(){
  page='itemize';const lot=snapshot.lots.find(x=>x.id===currentLotId);
  screen(title('Itemize Bulk','lot')+showMessage()+
   '<p>From '+esc(lotDisplay(lot).name)+' · '+qty(lot.unitemized)+' unitemized cards available</p>'+
   '<p>Selected '+qty(draft.lines.reduce((n,x)=>n+x.quantity,0))+' cards</p>'+
   field('Physically confirmed on hand on','itemizeConfirmedDay',draft.confirmedDay,'type="date" required max="'+today()+'"')+
   '<small class="cardinv-hint">Earlier assignments cannot use these physically scanned copies.</small>'+
   '<div class="cardinv-lines">'+draft.lines.map((l,i)=>'<div class="cardinv-line"><strong>'+esc(l.name)+'</strong><small>'+
   esc(l.setName)+' #'+esc(l.collectorNumber)+' · '+qty(l.quantity)+'</small>'+
   '<button type="button" data-action="drop-line" data-id="'+i+'">Remove</button></div>').join('')+'</div>'+
   rawCardForm()+button('Save Itemized Cards','save-itemize','cardinv-primary'));
  main.querySelector('[name="itemizeConfirmedDay"]').addEventListener('input',e=>{draft.confirmedDay=e.target.value;});
  main.querySelector('[data-card-line]').addEventListener('submit',async event=>{
   event.preventDefault();
   const input=readLine(event.currentTarget);
   const count=draft.lines.reduce((n,l)=>n+l.quantity,0)+input.quantity;
   if(!input.name||!Number.isSafeInteger(input.quantity)||
    input.quantity<1||count>lot.unitemized){message='Complete the card identity and do not exceed remaining bulk quantity';itemize();return;}
   const line=await chooseManualMkmVariant(input);if(!line)return;
   draft.lines.push(line);message='';itemize();
  });
 }
 async function saveItemize(){
  try{await repository.itemize(currentLotId,draft.lines,availabilityFromChoice('confirmed_on_hand',draft.confirmedDay));message='Bulk units itemized without adding a new purchase cost';
   try{await reconcileCurrent();}
   catch(error){message+='; FIFO matching pending: '+error.message;}
   await load();lotDetail();
  }catch(e){message=e.message;itemize();}
 }

 const numericCostField=(name,label,value)=>field(label,name,Number.isSafeInteger(value)?(value/100).toFixed(2):'','inputmode="decimal" required');
 const signedCents=async file=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))]
   .map(x=>x.toString(16).padStart(2,'0')).join('');
 const secureCall=(method,...args)=>{
  if(typeof native?.[method]!=='function')throw Error('A signed app update is required for private imports');
  const result=JSON.parse(native[method](...args));
  if(result?.error)throw Error('Private import is unavailable: '+result.error);
  return result;
 };
 async function profit(){
  page='profit';
  try{const report=await getProfitReport();const traceRegistry=createInventoryCalculationRegistry();
   screen(title('Card Profitability','menu')+showMessage()+renderProfitOverview(report,traceRegistry.register),traceRegistry);
  }catch(e){recordHandledFailure(e,{code:'INVENTORY_PROFIT_READ_FAILED',subsystem:'inventory',operation:'profit'});message='Profitability unavailable: '+e.message;
   screen(title('Card Profitability','menu')+showMessage());}
 }
 async function shippingSettings(){
  page='shipping-settings';
  try{const report=await getProfitReport();
   screen(title('Shipping Costs','profit')+showMessage()+renderShippingRates(report)+button('Configure Automatic Shipping Rules','shipping-rule-settings','cardinv-primary'));
   const form=main.querySelector('[data-shipping-method-add]');
   form.addEventListener('submit',async e=>{
    e.preventDefault();if(busy)return;busy=true;
    try{const saved=await repository.configureShippingMethod(new FormData(form).get('method'),'add');
     currentShippingMethod=saved.method;message=saved.method+' added. Set a rate if you want the app to estimate its cost.';
     await shippingMethod();
    }catch(error){const out=form.querySelector('[role="alert"]');out.textContent=error.message;}
    finally{busy=false;}
   });
  }catch(e){recordHandledFailure(e,{code:'INVENTORY_SHIPPING_READ_FAILED',subsystem:'inventory',operation:'shipping-rates'});message='Shipping rates unavailable: '+e.message;await profit();}
 }
 async function shippingRuleSettings(editId=''){
  page='shipping-rule-settings';
  try{
   const state=await repository.read(),rules=currentShippingSelectionRules(state);
   const methods=activeShippingMethods(state);
   const editing=rules.find(x=>(x.ruleId||x.id)===editId)||null;
   screen(title('Automatic Shipping Rules','shipping-settings')+showMessage()+
    renderShippingRuleEditor({rules,methods:editing&&!methods.includes(editing.method)?[...methods,editing.method]:methods,editingId:editId,today:today()}));
   main.querySelector('[data-shipping-rule-cancel]')?.addEventListener('click',()=>void shippingRuleSettings());
   main.querySelectorAll('[data-shipping-rule-edit]').forEach(el=>
    el.addEventListener('click',()=>void shippingRuleSettings(el.dataset.shippingRuleEdit)));
   main.querySelectorAll('[data-shipping-rule-remove]').forEach(el=>el.addEventListener('click',async()=>{
    if(busy)return;
    const row=rules.find(x=>(x.ruleId||x.id)===el.dataset.shippingRuleRemove);
    if(!row||row.disabled)return;
    if(!window.confirm('Remove this automatic shipping rule starting on its effective change date? Older rules and recorded shipments remain in history.'))return;
    busy=true;
    try{
     const effectiveDate=row.effectiveDate>today()?row.effectiveDate:today();
     await repository.setShippingSelectionRule({...row,ruleId:row.ruleId||row.id,
      effectiveDate,disabled:true});
     message='Rule removed from '+effectiveDate+'. Historical rule versions remain available in the inventory archive.';
     await shippingRuleSettings();
    }catch(error){
     message='Could not remove rule: '+error.message;
     await shippingRuleSettings();
    }finally{busy=false;}
   }));
   main.querySelector('[data-shipping-rule]').addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;busy=true;
    const form=event.currentTarget;
    try{
     const input=shippingRuleInput(form,editing);
     if(editing&&input.effectiveDate<today())
      throw Error('Edits must start today or later to preserve historical shipping decisions');
     await repository.setShippingSelectionRule(input);
     message=editing?'Rule updated with a new effective-dated version; recorded shipments are unchanged.':
      'Rule added. Lower priority numbers are evaluated first.';
     await shippingRuleSettings();
    }catch(error){
     const notice=main.querySelector('[data-shipping-rule-error]')||document.createElement('p');
     notice.dataset.shippingRuleError='';notice.className='cardinv-warning';
     notice.setAttribute('role','alert');notice.textContent='Rule not saved: '+error.message;
     form.prepend(notice);notice.scrollIntoView?.({block:'nearest'});
    }finally{busy=false;}
   });
  }catch(error){message='Shipping rules unavailable: '+error.message;await shippingSettings();}
 }
 async function shippingMethod(){
  page='shipping-method';
  try{const report=await getProfitReport();
   const row=report.shippingMethods.find(x=>x.method===currentShippingMethod);
   if(!row)throw Error('Unknown shipping method');
   screen(title(row.method,'shipping-settings')+showMessage()+renderShippingMethod(row));
   const form=main.querySelector('[data-shipping-update]');
   if(row.retired)for(const input of form.elements)input.disabled=true;
   form.elements.effectiveDate.value=today();
   form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy)return;busy=true;
    try{const fields=new FormData(form);
     await repository.estimateShipping(row.method,cents(fields.get('postage')),
      cents(fields.get('materials')),String(fields.get('effectiveDate')||''));
     message='Shipping rate saved from '+fields.get('effectiveDate')+'.';
     await shippingMethod();
    }catch(e){message=e.message;await shippingMethod();}
    finally{busy=false;}
   });
  }catch(e){message='Shipping schedule unavailable: '+e.message;await shippingSettings();}
 }
 async function sourceImports(){
  page='sale-sources';
  try{const report=await getProfitReport();
   screen(title('Sale Sources','profit')+showMessage()+renderSourceImports(report));
   const input=main.querySelector('[data-shipping-import]');
   input?.addEventListener('change',event=>void importShippingFile(event.target.files?.[0]));
   main.querySelectorAll('[data-attach-source]').forEach(el=>
    el.addEventListener('change',event=>void attachSaleOriginal(el.dataset.attachSource,event.target.files?.[0])));
   await refreshPluginSources();
  }catch(e){message='Sale source import unavailable: '+e.message;await profit();}
 }
 async function recoverSavedPrices(apply=false){
  if(busy)return;busy=true;page='saved-price-recovery';
  const drawProgress=({stage,completed,total})=>{if(disposed||page!=='saved-price-recovery')return;screen(title('Recover Saved Card Prices','sale-sources')+'<p role="status">'+esc((stage==='scan'?'Checking saved originals':'Applying verified prices')+' · '+completed+' of '+total)+'</p>');};
  try{
   if(!savedPriceRecovery){if(typeof repository.createSavedPriceRecovery!=='function')throw Error('Saved price recovery requires the authenticated current V2 workspace');savedPriceRecovery=await repository.createSavedPriceRecovery();}
   if(apply){const result=await savedPriceRecovery.apply({confirmed:true,onProgress:drawProgress});savedPriceReview=null;message=result.verifiedOrderIds.length+' approved prices verified on current Orders · '+result.missingOrderIds.length+' current orders still lack exact item prices · '+result.availableFromOrderIds.length+' have prices on the saved Order · '+result.failedDocuments.length+' documents need retry.';await load();
    if(!disposed&&page==='saved-price-recovery')screen(title('Recover Saved Card Prices','sale-sources')+showMessage()+recoveryIds('Still missing exact prices',result.missingOrderIds)+button('Scan again','recover-saved-prices','cardinv-primary')+button('View profitability','profit'));return;}
   savedPriceReview=await savedPriceRecovery.scan({onProgress:drawProgress});const r=savedPriceReview;
   if(disposed||page!=='saved-price-recovery')return;
   screen(title('Recover Saved Card Prices','sale-sources')+'<p>Read-only scan complete. Recover prices on either synchronized phone, then synchronize the other phone. No PDF upload or new sale is needed.</p>'+
    '<p role="status">'+esc(r.documents+' saved PDFs · '+r.readableDocuments+' readable · '+r.recoverableOrderIds.length+' orders ready to recover · '+r.alreadyVerified+' already recorded · '+r.failedPages+' unreadable/ambiguous pages · '+r.failedDocuments.length+' unavailable PDFs')+'</p>'+
    recoveryIds('Ready to recover',r.recoverableOrderIds)+recoveryIds('Conflicting prices — preserved',r.conflictingOrderIds)+recoveryIds('Other missing prices',r.missingOrderIds.filter(id=>!r.recoverableOrderIds.includes(id)))+recoveryIds('Prices available on saved Orders',r.availableFromOrderIds)+
    (r.failedDocuments.length?'<details><summary>Unavailable saved PDFs</summary>'+r.failedDocuments.map(d=>'<p>'+esc(d.name)+'</p>').join('')+'</details>':'')+
    (r.recoverableOrderIds.length?button('Apply verified missing prices','apply-saved-prices','cardinv-primary'):'')+button('Return to Sale Sources','sale-sources'));
  }catch(e){message='Saved price recovery unavailable: '+e.message;if(!disposed&&page==='saved-price-recovery')screen(title('Recover Saved Card Prices','sale-sources')+showMessage()+button('Scan again','recover-saved-prices'));}
  finally{busy=false;}
 }
 function recoveryIds(label,ids){return '<details><summary>'+esc(label)+' · '+ids.length+'</summary>'+ids.map(id=>'<p>'+esc(id)+'</p>').join('')+'</details>';}
 async function importShippingFile(file){
  if(!file)return;
  try{
   if(!file.name.toLowerCase().endsWith('.csv'))
    throw Error('Select a TCGplayer Shipping Export CSV');
   const text=await file.text(),source=parseShippingExportCsv(text,file.name);
   const originalHash=await signedCents(file);
   const saved=await repository.importSaleSource({...source,sourceSha256:originalHash,
    digestKind:'original_bytes',originalAvailable:false});
   if(saved.newOrders&&saved.receiptId){
    const stored=await vault.attachFile('card-sale-source',saved.receiptId,file,
     {description:'Original TCGplayer shipping export'});
    if(stored.sha256!==originalHash)throw Error('Original evidence SHA-256 failed verification');
   }
   message=saved.newOrders+' new orders · '+saved.skippedOrders+
    ' already recorded · '+saved.skippedLines+' duplicate lines skipped'+
    (saved.conflictOrders?' · '+saved.conflictOrders+' conflicting same-source orders preserved unchanged: '+saved.conflicts.map(x=>x.orderId).join(', '):'')+'.'+(source.issues?.length?' Excluded rows: '+source.issues.map(x=>'Row '+x.line+' — '+x.reason).join('; '):'');
  }catch(e){message='Shipping report was not fully imported: '+e.message;}
  await sourceImports();
 }
 async function attachSaleOriginal(id,file){
  if(!file)return;
  try{
   const imported=(await repository.read()).movements.find(x=>x.type==='sale_source_import'&&x.id===id);
   if(!imported)throw Error('Imported source not found');
   const sha=await signedCents(file);
   if(imported.digestKind==='original_bytes'&&imported.sourceSha256!==sha)
    throw Error('This is not the original source used for that import');
   const saved=await vault.attachFile('card-sale-source',id,file,
    {description:'Original TCGplayer sale source · '+imported.filename});
   if(saved.sha256!==sha)throw Error('Evidence failed local checksum verification');
   message='Original source saved locally and verified.';
  }catch(e){message='Original source not attached: '+e.message;}
  await sourceImports();
 }
 async function refreshPluginSources(){
  const holder=main.querySelector('[data-plugin-import-list]');if(!holder)return;
  try{
   const list=secureCall('listSaleImports').imports||[];
   holder.innerHTML=list.length?list.map(item=>
    '<div class="cardinv-shippingrow"><div><strong>'+
    esc(item.kind==='packing_slips'?'Packing slips':'Shipping Export')+'</strong>'+
    '<span>'+qty(item.orders)+' orders ready</span></div>'+
    '<button class="cardinv-button cardinv-button-small" data-import-sale="'+esc(item.id)+'" type="button">Import</button></div>').join(''):
    '<p class="cardinv-helperline">No pending plugin source batches.</p>';
   holder.querySelectorAll('[data-import-sale]').forEach(btn=>
    btn.addEventListener('click',()=>void importPluginSource(btn.dataset.importSale)));
  }catch(e){holder.textContent='Private inbox not available: '+e.message;}
 }
 async function importPluginSource(id){
  if(busy)return;busy=true;
  try{
   const record=secureCall('readSaleImport',id);
   const packing=record.payload.kind==='packing_slips';
   const saved=packing?await repository.importLegacyPackingSource(record.payload,id):await repository.importSaleSource(record.payload);
   if(saved.conflictOrders){
    message=saved.newOrders+' new orders retained · '+saved.skippedOrders+
     ' repeated orders blocked · '+saved.conflictOrders+
     ' conflicting orders need review. Cloud batch remains pending; no acknowledgment sent.';
   }else if(saved.receiptId){
    const links=await vault.linksFor('card-sale-source',saved.receiptId);
    if(!links.length)await vault.pending('card-sale-source',saved.receiptId,
     {description:'Attach original TCGplayer packing-slip PDF or shipping export',
      sourceLabel:record.payload.filename});
    secureCall('acknowledgeSaleImport',id,saved.receiptId);
    message=saved.newOrders+' new orders · '+saved.skippedOrders+
     ' repeated orders · '+saved.skippedLines+
     ' duplicate card/shipping lines skipped. Original evidence may still need attachment.';
   }else throw Error('No local source receipt could be verified');

  }catch(e){message='Plugin import remains pending: '+e.message;}
  finally{busy=false;await sourceImports();}
 }
 async function resetReconciliation(){
  page='reset-reconciliation';
  screen(title('Reset Reconciliation','profit')+showMessage()+renderReset());
  const form=main.querySelector('[data-reset-reconciliation]');
  form.addEventListener('submit',async e=>{
   e.preventDefault();
   if(busy)return;busy=true;
   try{const f=new FormData(form);
    if(f.get('confirm')!=='on')throw Error('Confirm the reset first');
    const from=f.get('scope')==='from'?String(f.get('fromDate')||''):null;
    if(from!==null&&!from)throw Error('Choose the shipment start date');
    const result=await repository.resetShipments(from);
    await load();
    message=result.retiredShipments+' shipment allocations retired. Purchases and sources remain intact.';
    await profit();
   }catch(e){message='Reset was not applied: '+e.message;await resetReconciliation();}
   finally{busy=false;}
  });
 }
 async function bulkCostSetting(){
  page='bulk-cost-setting';
  try{
   const state=await repository.read();
   const unit=state.unknownBulkUnitCents??25;
   screen(title('Bulk Cost Estimate','menu')+showMessage()+
    '<section class="cardinv-panel"><h2>Unidentified bulk cards</h2>'+
    '<p>Use one adjustable unit estimate only when a bulk acquisition has no known cost. This is operational profitability, not a paid purchase or tax expense.</p>'+
    '<form class="cardinv-form" data-bulk-unit-setting>'+
    field('Estimated acquisition cost per bulk card ($)','unitCost',(unit/100).toFixed(2),'required inputmode="decimal"')+
    '<button class="cardinv-button cardinv-primary" type="submit">Save unit estimate</button></form></section>');
   main.querySelector('[data-bulk-unit-setting]').addEventListener('submit',async event=>{
    event.preventDefault();
    try{
     const value=cents(new FormData(event.currentTarget).get('unitCost'));
     await repository.setBulkEstimateAndReconcile(value,await orders.list());
     message='Estimated unidentified-bulk card cost and affected allocations updated. Recorded purchase costs remain unchanged.';
     await load();await bulkCostSetting();
    }catch(error){message=error.message;await bulkCostSetting();}
   });
  }catch(error){message='Bulk estimate unavailable: '+error.message;menu();}
 }
 async function adjustBulk(){
  mode='bulk';page='bulk-adjust';
  try{
   const current=await repository.list();
   const balance=current.bulkBalance;
   const adjustments=current.bulkCountAdjustments;
   screen(title('Adjust Bulk Count','list')+showMessage()+
    '<section class="cardinv-panel cardinv-adjust">'+
    '<div class="cardinv-adjust__balance"><small>Current net bulk balance</small><strong class="'+
      (balance<0?'cardinv-negative':'')+'">'+qty(balance)+' cards</strong></div>'+
    '<p class="cardinv-helperline">This is a physical quantity correction only. It does not create a merchandise purchase, invent card cost, or change historical sale profit.</p>'+
    '<form class="cardinv-form" data-bulk-count-adjust>'+
    field('Actual unassigned bulk cards physically on hand','actualCount','','required type="number" min="0" step="1" inputmode="numeric"')+
    '<label class="cardinv-field"><span>Why is the count being corrected?</span>'+
    '<textarea name="reason" required minlength="5" maxlength="500" placeholder="For example, physical inventory count found additional unrecorded donated cards."></textarea></label>'+
    '<div class="cardinv-adjust__footnote">'+(repository.protocol==='current-v2'?'Current physical-count adjustment':'Cumulative count corrections: '+qty(adjustments))+' · No purchase price changes</div>'+
    '<button class="cardinv-button cardinv-primary" type="submit">Apply physical count correction</button></form></section>');
   const form=main.querySelector('[data-bulk-count-adjust]');
   form.addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;
    const values=new FormData(form),target=Number(values.get('actualCount'));
    if(!Number.isSafeInteger(target)||target<0){message='Enter a whole-card count of zero or more.';return adjustBulk();}
    const delta=target-balance,reason=String(values.get('reason')||'').trim();
    if(!delta){message='The physical count already matches the recorded balance.';return adjustBulk();}
    if(!window.confirm('Adjust shared bulk balance by '+(delta>0?'+':'')+qty(delta)+' cards to '+qty(target)+'? This is not a purchase expense.'))return;
    busy=true;
    try{
     const result=await repository.recordBulkAdjustment(delta,reason,balance);
     message='Bulk physical card count corrected from '+qty(result.previousBalance)+' to '+
      qty(result.newBalance)+'. Original acquisitions and taxes were preserved.';
     await load();await list();
    }catch(error){message='Bulk count unchanged: '+error.message;await adjustBulk();}
    finally{busy=false;}
   });
  }catch(error){message='Bulk adjustment could not open: '+error.message;await load();await list();}
 }
 async function orderCost(){
  page='order-cost';
  try{
   const order=repository.protocol==='current-v2'?await orders.load(currentProfitOrderId):
    (await orders.list()).find(x=>x.id===currentProfitOrderId);
   if(!order)throw Error('Order is no longer available');
   const state=await repository.read();
   const override=state.movements.filter(x=>x.type==='shipping_override'&&x.orderId===order.id).at(-1);
   const shipDay=confirmedShipDate(order),currentDay=today();
   const asDollars=value=>Number.isSafeInteger(value)?(value/100).toFixed(2):'';
   const applicableRate=method=>shipDay?shippingAt(state,method,shipDay):currentShippingMethodRate(state,method,currentDay);
   const methodCosts=method=>applicableRate(method)||{};
   const cost=override||methodCosts(order.shippingMethod);
   const identity=orderDisplayIdentity(order);
   screen(title(identity.orderDisplayName,orderCostReturn?'return-to-orders':'profit')+showMessage()+(identity.purchaserName?'<p class="cardinv-order-alternate">'+esc(identity.purchaserName)+'</p>':'')+
    '<p class="cardinv-intro">Correct how this order shipped and enter actual costs if needed. This does not record a new expense.</p>'+
    '<form class="cardinv-form" data-order-shipping>'+
    select('Shipping method','shippingMethod',activeShippingMethods(state,order.shippingMethod).map(value=>[value,value]),order.shippingMethod)+
    field('Actual postage ($)','postage',asDollars(cost.postageCents),'inputmode="decimal"')+
    field('Actual packing materials ($)','materials',asDollars(cost.materialsCents),'inputmode="decimal"')+
    '<p class="cardinv-intro" data-shipping-rate-note role="status" hidden></p>'+
    field('Note (optional)','reason',shippingCostUsesMethodDefault(override)?'':override?.reason||'','maxlength="250"')+
    '<div class="cardinv-shipping-feedback" role="alert" tabindex="-1" data-shipping-error hidden>'+
    '<strong data-shipping-feedback-title></strong><p data-shipping-feedback-detail></p></div>'+
    '<button type="submit" class="cardinv-button cardinv-primary">Save order costs</button></form>');
   const form=main.querySelector('[data-order-shipping]');
   const before=new FormData(form),methodField=form.elements.namedItem('shippingMethod');
   const rateNote=form.querySelector('[data-shipping-rate-note]');
   const showRateNote=(postage,materials)=>{
    rateNote.hidden=false;
    rateNote.textContent=postage!==''?'Saved method amounts are shown. Edit either amount if you paid something different.':
     materials!==''?'Saved packing materials shown. You can save the method now and enter postage after you get the receipt.':
     'You can save the method now and enter costs when you know them.';
   };
   if(!override||shippingCostUsesMethodDefault(override))showRateNote(asDollars(cost.postageCents),asDollars(cost.materialsCents));
   const entered=(method)=>{
    if(method===order.shippingMethod)return ['postage','materials','reason'].map(key=>String(before.get(key)));
    const rate=methodCosts(method);
    return [asDollars(rate.postageCents),asDollars(rate.materialsCents),''];
   };
   methodField.addEventListener('change',()=>{
    const method=methodField.value;
    const [postage,materials,reason]=entered(method);
    form.elements.namedItem('postage').value=postage;
    form.elements.namedItem('materials').value=materials;
    form.elements.namedItem('reason').value=reason;
    if(method===order.shippingMethod&&override&&!shippingCostUsesMethodDefault(override))rateNote.hidden=true;
    else showRateNote(postage,materials);
   });
   let saving=false;
   form.addEventListener('submit',async event=>{
    event.preventDefault();if(saving)return;
    const submit=form.querySelector('button[type="submit"]'),alert=form.querySelector('[data-shipping-error]');
    const showFeedback=(heading,detail,{warning=false}={})=>{
     if(!alert.isConnected)return;
     alert.dataset.tone=warning?'warning':'error';
     alert.querySelector('[data-shipping-feedback-title]').textContent=heading;
     alert.querySelector('[data-shipping-feedback-detail]').textContent=detail;
     alert.hidden=false;
     alert.focus({preventScroll:true});alert.scrollIntoView({block:'nearest'});
    };
    const validatedCents=(value,label)=>{
     try{return cents(value);}
     catch{throw Error('Enter '+label+' in dollars, with no more than two decimal places. The amounts you entered are still here.');}
    };
    saving=true;submit.disabled=true;submit.textContent='Saving…';alert.hidden=true;
    let result=null;
    try{
     const f=new FormData(form),method=String(f.get('shippingMethod')||'');
     const baseline=entered(method);
     const postage=String(f.get('postage')??'').trim(),materials=String(f.get('materials')??'').trim();
     const reason=String(f.get('reason')??'').trim();
     if(postage===''&&(materials!==baseline[1].trim()||reason!==baseline[2].trim()))
      throw Error('To save a custom materials amount or note, enter actual postage too. Leave the saved materials and note unchanged to save the method now.');
     const costChanged=[postage,materials,reason].some((value,i)=>value!==baseline[i].trim());
     const costs=costChanged&&postage!==''?{postageCents:validatedCents(postage,'postage'),materialsCents:validatedCents(materials,'packing materials'),
      reason:reason||'Actual shipping costs'}:null;
     const ratePreview=applicableRate(method);
     result=await repository.saveOrderShippingDetails(order.id,{expectedRevision:order.revision,expectedOverride:override??null,method,costs,rateDate:currentDay,ratePreview});
     const saved=result.shippingSave;
     const amounts=saved&&Number.isSafeInteger(saved.postageCents)&&Number.isSafeInteger(saved.materialsCents)
      ?' · '+money(saved.postageCents)+' postage · '+money(saved.materialsCents)+' materials'+(saved.estimated?' (estimate)':''):'';
     message=result.updated>0?'Saved on this phone: '+method+amounts+'.'+(saved?.pendingSync?' Sync pending.':''):
      'No changes to save. '+method+amounts+'.';
     if(result.updated>0)window.dispatchEvent(new Event('yellowhat-operational-v2-sync-request'));
     if(orderCostReturn){
      const done=orderCostReturn;orderCostReturn=null;
      try{await done({message,orderId:order.id});}
      catch{
       showFeedback('Saved, but the order view did not refresh',message+' Reopen the order to see its refreshed breakdown.',{warning:true});
       notify(message);
      }
     }else await profit();
    }catch(e){
     if(result){
      showFeedback('Saved, but the order view did not refresh',message+' Reopen the order to see its refreshed breakdown.',{warning:true});
     }else if(e?.code==='SHIPPING_SAVE_UNCONFIRMED'){
      showFeedback('Save not confirmed',e.message,{warning:true});
     }else{
      showFeedback('Order costs not saved',e?.message||'Try saving again. Your entries are still here.');
     }
    }
    finally{saving=false;submit.disabled=false;submit.textContent='Save order costs';}
   });
  }catch(e){message='Order-cost estimate unavailable: '+e.message;
   if(orderCostReturn){const done=orderCostReturn;orderCostReturn=null;notify(message,true);await done();}
   else await profit();}
 }
 async function syncOrders(){
  if(busy)return;busy=true;
  try{
   // Pull and resolve source changes before a manual calculation whenever
   // online. If unavailable, still calculate locally; never wait for Sharon.
   const synced=await requestManualInventorySync().catch(()=>null);
   const exchange=synced?.inventoryReconciliation;
   const result=exchange?.calculated?inventoryReconciliationView(exchange.calculated):await reconcileCurrent({forceFull:true});
   const published=synced?.active===true&&exchange&&!exchange.deferred&&exchange.calculated;
   if(!published&&!result.deferred)globalThis.window?.dispatchEvent?.(new CustomEvent('yellowhat-operational-v2-sync-request',{detail:{inventoryReconciliation:true}}));
   await load();
   message=result.deferred?'Inventory calculation unavailable until this phone is verified.':
    result.recorded+' corrected · '+result.alreadyRecorded+' already matched · '+
    (result.unmatched.length+result.needsReview.length)+' need review.'+(published?' Synced.':' Sync pending.');
   if(result.unmatched.length)message+=' First unmatched: '+result.unmatched[0].orderId+
     ' — '+result.unmatched[0].missing.slice(0,2).join('; ');
   if(result.needsReview.length)message+=' First changed: '+result.needsReview[0].orderId;
  }catch(e){message='Order reconciliation failed: '+e.message;notify(message,true);}
  finally{busy=false;menu();}
 }
 async function action(key,id){
  if(key==='dashboard'){back();return;}
  if(key==='parent'){parent();return;}
  if(key==='menu'){message='';menu();return;}
  if(key==='inventory-import'){await importMenu();return;}
  if(key==='csv-itemize'){await openCsv(undefined,currentLotId);return;}
  if(key==='csv-new'||key==='csv-open'){await openCsv(id);return;}
  if(key==='csv-discard'){if(confirm('Delete this unfinished import? No inventory will change.')){try{const saved=await repository.csvDrafts.load(id);await repository.csvDrafts.discard(id,saved.token);message='Draft deleted.';}catch(e){message=e.message;}}await importMenu();return;}
  if(key==='manual-itemized'||key==='manual-bulk'){acquisitionBack='inventory-import';message='';mode=key==='manual-bulk'?'bulk':'itemized';draft=defaultDraft(mode);basics();return;}
  if(key==='plugin-inbox'){
   page='plugin-inbox';
   try{await createExpenseImportInbox({main,back:importMenu,backLabel:'Import Purchased Inventory',focusMain,notify,
     inventoryRepository:repository,
    onRecorded:async()=>{await load();await importMenu();},view:'inventory'}).show();}
   catch(error){message='Inventory import unavailable: '+error.message;await importMenu();}
   return;
  }
  if(key==='itemized'||key==='bulk'){mode=key;message='';await load();await list();return;}
  if(key==='list'){await load();await list();return;}
  if(key==='new'){acquisitionBack='list';draft=defaultDraft(mode);message='';basics();return;}
  if(key==='basic'){basics();return;}
  if(key==='cards'){if(mode==='bulk')basics();else cards();return;}
  if(key==='review'){review();return;}
  if(key==='save'){await save();return;}
  if(key==='bulk-history'){if(page==='profit'||page==='list')bulkHistoryBack=page;await load();bulkHistory();return;}
  if(key==='bulk-adjust'){await adjustBulk();return;}
  if(key==='bulk-cost-setting'){await bulkCostSetting();return;}
  if(key==='open-lot'){currentLotId=id;focusedLotLine=null;lotBack=page==='bulk-history'?'bulk-history':page==='profit'?'profit':'list';message='';lotDetail();return;}
  if(key==='lot'){lotDetail();return;}
  if(key==='rename-lot'){await renameLotScreen();return;}
  if(key==='delete-lot'){try{const p=await repository.previewLotDeletion(currentLotId);if(confirm('Delete erroneous acquisition '+p.label+'? '+p.quantity+' original copies; '+p.affectedOrders+' affected order allocations; '+p.relatedRecords+' related inventory facts. Total operational sale cost changes from '+money(p.priorCostCents)+' to '+money(p.nextCostCents)+'. Sales, receipts and financial records remain. Do not use for physical loss or normal depletion.')){await repository.deleteLot(currentLotId,p.proof);message='Mistaken acquisition deleted and allocations reconciled.';await load();await list();}}catch(e){message='Deletion not completed: '+e.message;await lotDetail();}return;}
  if(key==='bulk-history-back'){bulkHistory();return;}
  if(key==='itemize'){message='';startItemize();return;}
  if(key==='save-itemize'){await saveItemize();return;}
  if(key==='drop-line'){draft.lines.splice(Number(id),1);if(page==='itemize')itemize();else cards();return;}
  if(key==='reassign-lot-sale'){
   const sale=lotSaleCorrections[Number(id)];
   if(!sale)throw Error('Reopen the purchase group and select the saved sale');
   try{await openAllocationCorrection({main,inventory:repository,orders,
    orderId:sale.orderId,orderCardIndex:sale.orderCardIndex,
    onBack:async()=>{await load();await lotDetail();},notify,focusMain});}
   catch(error){message='Unable to open sale correction: '+error.message;await lotDetail();}
   return;
  }
  if(key==='profit'){await profit();return;}
  if(key==='shipping-settings'){await shippingSettings();return;}
  if(key==='shipping-rule-settings'){await shippingRuleSettings();return;}
  if(key==='return-to-orders'){const done=orderCostReturn;orderCostReturn=null;if(done)await done();else await profit();return;}
  if(key==='remove-shipping-method'||key==='restore-shipping-method'){
   if(busy)return;const remove=key==='remove-shipping-method';
   if(remove&&!window.confirm('Remove '+id+' from new assignments? Existing orders and rate history will not change.'))return;
   busy=true;
   try{await repository.configureShippingMethod(id,remove?'remove':'restore');message=remove?id+' removed from new assignments.':id+' restored.';}
   catch(e){message='Could not change shipping method: '+e.message;}
   finally{busy=false;}
   await shippingSettings();return;
  }
  if(key==='shipping-method'){currentShippingMethod=id;await shippingMethod();return;}
  if(key==='recover-saved-prices'){await recoverSavedPrices();return;}
  if(key==='apply-saved-prices'){if(savedPriceReview&&confirm('Apply '+savedPriceReview.recoverableOrderIds.length+' verified missing card prices? Only order selling-price evidence changes; stock, FIFO and tax records remain unchanged.'))await recoverSavedPrices(true);return;}
  if(key==='sale-sources'){await sourceImports();return;}
  if(key==='plugin-refresh'){await refreshPluginSources();return;}
  if(key==='reset-reconciliation'){await resetReconciliation();return;}
  if(key==='review-order'){
   try{
    if(typeof createReviewOrders!=='function')throw Error('Order review is unavailable in this workspace');
    reviewOrders?.dispose();
    const returnToProfit=async()=>{
     reviewOrders?.dispose();reviewOrders=null;
     setHeaderContext({title:'Inventory',parent:'Dashboard',back});
     await load();await profit();
    };
    reviewOrders=await createReviewOrders({main,repository:orders,inventoryRepository:repository,
     pullRepository,notify,diagnostics,focusMain,setHeaderContext,setImmersive,onBack:returnToProfit});
    page='order-review';
    await reviewOrders.showOrder(id,{onReturn:returnToProfit});
   }catch(error){reviewOrders?.dispose();reviewOrders=null;message='Unable to open Order: '+error.message;await profit();}
   return;
  }
  if(key==='order-cost'){currentProfitOrderId=id;await orderCost();return;}
  if(key==='post-cost'){
   const lot=snapshot.lots.find(l=>l.id===currentLotId);
   try{message=await ensurePurchase(lot);}catch(e){message='Purchase record not verified: '+e.message;}
   lotDetail();return;
  }
  if(key==='reconcile'){await syncOrders();}
 }
 return Object.freeze({show:async()=>{await load();parent();},
  showOrderCosts:async(orderId,{onReturn}={})=>{
   currentProfitOrderId=String(orderId||'');
   orderCostReturn=typeof onReturn==='function'?onReturn:null;
   message='';await orderCost();
  },
  dispose(){
   if(disposed)return;
   disposed=true;disposeBrowse();reviewOrders?.dispose();reviewOrders=null;
   window.removeEventListener('yellowhat-remote-record-applied',onRemoteData);
  }});
}