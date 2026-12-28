import {esc,field,check,btn,acquisitionDateCopy} from './card-list-editor-view.js';
import {localDay,csvPurchasePlan} from './card-list-purchase-plan.js';
const money=c=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(c/100);
const choices=(name,items,value='')=>'<div class="csv-purchase-choices">'+items.map(([id,title,sub])=>'<label class="csv-purchase-choice"><input type="radio" name="'+name+'" value="'+id+'" '+(value===id?'checked':'')+'><span><strong>'+esc(title)+'</strong>'+(sub?'<small>'+esc(sub)+'</small>':'')+'</span></label>').join('')+'</div>';
export function renderPurchaseReview({d,quantity,files,scope,reported,available,values={}}){
 const {date=localDay(),personal='',business='',rationale='',method='actual',choice='',confirmYear=false,completeResale=false}=values;
 return `<header class="cardinv-header">${btn('‹ Back to draft','cancel')}<h1>Review and record inventory</h1></header>
 <form data-final class="cardinv-form csv-purchase-review">
 <section class="cardinv-line csv-purchase-receipt"><h2>${esc(d.label||'Inventory lot')}</h2><p><strong>${quantity.toLocaleString()} cards</strong> · ${files} ${files===1?'file':'files'} · ${d.source==='owner_transfer'?'one ownership transfer':'one purchase lot'}</p>${!d.targetLotId?'<p><strong>'+esc(acquisitionDateCopy(d.source).label)+':</strong> '+esc(d.acquiredDate||'Not entered')+'</p>':''}<p>${esc(scope)}</p></section>
 ${d.costStatus==='reported'?check('I confirm the actual purchase total from the CSV: '+(reported===null?'(unavailable)':money(reported)),'reported',values.reported):''}
 ${available?`<section class="cardinv-line"><h2>Record the purchase in Finance?</h2><p>This draft lists resale cards. If the receipt also includes cards you kept, choose how to divide the payment.</p>
 ${choices('expenseIntent',[['none','Inventory only','Record card inventory without creating an expense'],['create','Create a purchase expense','Use the original amount paid'],['link','Link an existing expense','Use the expense already recorded in Finance']],d.expenseIntent||'none')}
 <div data-payment-fields hidden>${field('Payment date','paidDate',d.paidDate,'type="date" max="'+localDay()+'"')}${field('Receipt or invoice reference','receiptReference',d.receiptReference,'maxlength="120"')}
 ${check('I confirmed the payment and that this lot contains resale cards','confirmed',d.paidConfirmed&&d.resaleConfirmed)}</div>
 <fieldset data-create-fields hidden><legend>What did the receipt cover?</legend>
 ${choices('choice',[['business','All cards were for resale','No personal purchases on this receipt'],['split','Resale and personal cards','Enter the part you kept for yourself'],['pending','Decide later','Save the payment for later review without recording an expense']],choice)}
 <div data-split-fields hidden><fieldset><legend>How do you want to divide the cost?</legend>${choices('method',[['actual','Actual dollar amount'],['percentage','Personal percentage'],['relative-value','Compare group values']],method)}</fieldset>
 ${field('Date you decided the split','date',date,'type="date" max="'+localDay()+'"')}
 <label class="cardinv-field"><span data-personal-title>Personal cost ($)</span><input name="personal" inputmode="decimal" autocomplete="off" value="${esc(personal)}"></label>
 <div data-relative-field hidden>${field('Resale group value ($)','business',business,'inputmode="decimal"')}</div>
 <label class="cardinv-field"><span>Notes about the split</span><textarea name="rationale" maxlength="1200" placeholder="What you kept and how you determined its share">${esc(rationale)}</textarea></label>
 <div data-cross-year hidden>${check('I reviewed the original payment year for this allocation','confirmYear',confirmYear)}</div></div></fieldset>
 <div data-cost-scope>${check('This draft contains all resale cards covered by this purchase.','completeResale',completeResale)}<p>Still scanning? Save the draft and add the remaining cards before dividing the total cost.</p></div>
 <dl class="csv-payment-totals" data-payment-totals aria-live="polite"></dl></section>`:''}
 <div class="csv-actions csv-review-actions"><button class="cardinv-button cardinv-primary" type="submit">Record inventory</button>${btn('Save & Continue Later','save')}${btn('Back to draft','cancel')}</div>
 </form>`;
}
export function bindPurchaseReview(form,gross){
 const get=()=>Object.fromEntries(new FormData(form));
 const hide=(key,hidden)=>{const node=form.querySelector('[data-'+key+']');if(node)node.hidden=hidden;};
 function update(){
  const v=get(),intent=v.expenseIntent??'none',creating=intent==='create',split=creating&&v.choice==='split',pending=creating&&v.choice==='pending';
  hide('payment-fields',intent==='none');hide('create-fields',!creating);hide('split-fields',!split);
  hide('cost-scope',pending);hide('relative-field',v.method!=='relative-value');
  hide('cross-year',!split||!v.paidDate||!v.date||v.date.slice(0,4)===v.paidDate.slice(0,4));
  const title=form.querySelector('[data-personal-title]');
  if(title)title.textContent=v.method==='percentage'?'Personal share (%)':v.method==='relative-value'?'Personal group value ($)':'Personal cost ($)';
  const totals=form.querySelector('[data-payment-totals]');
  if(totals){
   const row=(k,value)=>'<div><dt>'+esc(k)+'</dt><dd>'+esc(value)+'</dd></div>';
   let out=intent==='none'?row('Finance','No expense will be recorded'):row('Original payment',gross?money(gross):'Amount not confirmed');
   if(creating&&v.choice==='business'&&gross)out+=row('Business expense',money(gross))+row('Personal',money(0));
   if(pending)out+=row('Finance','Save payment for later review. No expense will be recorded.')+row('Inventory cost','Cost not assigned until the payment is reviewed');
   if(creating&&split)try{
    const p=csvPurchasePlan({...v,rationale:v.rationale||'Preview only',gross,confirmYear:true});
    out+=row('Business expense',money(p.allocation.businessCents))+row('Personal',money(p.allocation.personalCents));
   }catch{out+=row('Split','Enter a valid personal share to preview the totals');}
   if(totals.innerHTML!==out)totals.innerHTML=out;
  }
  form.querySelector('[type=submit]').textContent=intent==='link'?'Record inventory & link expense':pending?'Record inventory & save pending payment':creating?'Record inventory & record expense':'Record inventory';
 }
 form.addEventListener('input',update);form.addEventListener('change',update);update();
}
