'use strict';
const $ = id => document.getElementById(id);
const euro = new Intl.NumberFormat('nl-NL', {style:'currency', currency:'EUR'});
const decimal = new Intl.NumberFormat('nl-NL', {minimumFractionDigits:1, maximumFractionDigits:1});
const bolIds = ['fixedCommission','commissionRate','bolFulfilment','shipping','bolOther','articlesPerOrder','bolDaily','bolReturns'];
const shopIds = ['ads','rent','shopOther','shopFulfilment','shopReturns'];
const productIds = ['productSale','productPurchase','productFulfilment','productShipping','productPackaging','productPayment','productPaymentFixed','productAds'];
const inputIds = ['sale','purchase','bolOrders','revenue','orders','shopPurchase'];
const defaults = {fixedCommission:'1',commissionRate:'15',bolFulfilment:'',shipping:'',bolOther:'',articlesPerOrder:'1',bolDaily:'',bolReturns:'5',ads:'',rent:'',shopOther:'',shopFulfilment:'',shopReturns:'5'};
const MAX_DAYS = 366;
// Dutch comma decimals and grouped amounts; malformed/negative input is never silently calculated.
function number(value) {
  let s = String(value ?? '').trim().replace(/[\s€%]/g,'');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g,'').replace(',','.');
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  const n = Number(s); return Number.isFinite(n) && n <= 1e12 ? n : NaN;
}
const nl = (n, digits) => n.toFixed(digits).replace('.', ',');
function stored(key) {try {const v = JSON.parse(localStorage.getItem(key)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {};} catch (_) {return {};}}
function persist(key,value) {try {localStorage.setItem(key,JSON.stringify(value));} catch (_) {$('storageNotice').textContent='Bewaren lukt niet in deze browser. Je kunt wel blijven rekenen.';$('storageNotice').classList.remove('hidden');}}
let settings = {...defaults,...stored('winsttool-settings')};
const previous = stored('winsttool-state');
let mode = ['bol','webshop','total','product'].includes(previous.mode) ? previous.mode : 'bol';
const validDays = n => Number.isInteger(n) && n >= 1 && n <= MAX_DAYS;
let period = validDays(Number(previous.period)) ? Number(previous.period) : 1;
let bolPurchaseMode = previous.bolPurchaseMode === 'percentage' ? 'percentage' : 'amount';
let purchaseMode = previous.purchaseMode === 'percentage' ? 'percentage' : 'amount';
let productPurchaseMode=previous.productPurchaseMode==='percentage'?'percentage':'amount';
let productDriver=previous.productDriver==='margin'?'margin':'purchase';
$('productChannel').value=previous.productChannel==='webshop'?'webshop':'bol';
inputIds.forEach(id => $(id).value = previous[id] ?? '');
productIds.forEach(id=>$(id).value=previous[id] ?? $(id).value);
$('productMargin').value=previous.productMargin ?? '';
$('periodDays').value=String(period);
const channelCostIds=productIds.filter(id=>!['productSale','productPurchase'].includes(id));
let activeProductChannel=$('productChannel').value;
const emptyChannelCosts=()=>Object.fromEntries(channelCostIds.map(id=>[id,'']));
const channelCosts={bol:emptyChannelCosts(),webshop:emptyChannelCosts()};
for(const channel of ['bol','webshop']) {
 const saved=previous.channelCosts?.[channel];
 if(saved && typeof saved==='object') channelCostIds.forEach(id=>channelCosts[channel][id]=saved[id] ?? channelCosts[channel][id]);
}
// Legacy shared costs belong only to the previously selected channel.
if(!previous.channelCosts) channelCostIds.forEach(id=>channelCosts[activeProductChannel][id]=$(id).value);
function loadChannelCosts(){channelCostIds.forEach(id=>$(id).value=channelCosts[activeProductChannel][id]);}
function captureChannelCosts(){channelCostIds.forEach(id=>channelCosts[activeProductChannel][id]=$(id).value);}
loadChannelCosts();
// The old Bol calculation represented exactly one article/order.
if (previous.bolOrders === undefined && (previous.sale || previous.purchase)) $('bolOrders').value = '1';
// Convert old per-article inputs once, retaining a backup of the original state.
if (Number(previous.version || 0) < 7 && (previous.sale || previous.purchase)) {
  persist('winsttool-state-before-v7', previous);
  const quantity = number($('bolOrders').value) * number(settings.articlesPerOrder);
  if (Number.isFinite(quantity)) {
    ['sale','purchase'].forEach(id => {const value=number($(id).value);if(Number.isFinite(value)) $(id).value=String(value*quantity);});
    $('storageNotice').textContent='Je oude Bol-bedragen per artikel zijn omgerekend naar periodetotalen. Controleer deze bedragen.';
    $('storageNotice').classList.remove('hidden');
  }
}
function fillSettings() {[...bolIds,...shopIds].forEach(id => $(id).value = settings[id] ?? '');}
fillSettings();
const settingsChannel = () => mode==='product' ? $('productChannel').value : mode;
function saveState() {captureChannelCosts();persist('winsttool-state',{...previous,version:12,channelCosts,mode,period,purchaseMode,bolPurchaseMode,productPurchaseMode,productDriver,productMargin:$('productMargin').value,productChannel:$('productChannel').value,...Object.fromEntries(productIds.map(id=>[id,$(id).value])),...Object.fromEntries(inputIds.map(id=>[id,$(id).value]))});}
function valid(id) {
  const n=number($(id).value);
  const ok=Number.isFinite(n) && (!['bolOrders','orders'].includes(id) || Number.isInteger(n)) && (id!=='articlesPerOrder' || n>=1) && (!['bolReturns','shopReturns','productMargin'].includes(id) || n<100);
  $(id).setAttribute('aria-invalid',String(!ok));$(id).setCustomValidity(ok?'':'Vul een geldig positief getal in; bestellingen zijn hele aantallen, percentages onder 100.');return ok;
}
const settingOK = id => Number.isFinite(number(settings[id])) && (id!=='articlesPerOrder'||number(settings[id])>=1) && (!['bolReturns','shopReturns'].includes(id)||number(settings[id])<100);
function result(net,costs,middle) {const profit=net-costs;return {net,costs,middle,profit,margin:net>0?profit/net*100:null};}

// Returns: that share of revenue is refunded; the product goes back into stock (purchase cost falls away)
// and bol refunds its commission. Fulfilment and shipping of those orders stay paid.
function compute(values, costs, days, purchaseType, bolPurchaseType='amount') {
  const count=values.bolOrders, articles=count*costs.articlesPerOrder;
  const rB=costs.bolReturns/100, rS=costs.shopReturns/100;
  const bolGross=values.sale/1.21, bolNet=bolGross*(1-rB);
  const bolPurchase=(bolPurchaseType==='percentage'?bolGross*values.purchase/100:values.purchase)*(1-rB);
  const commission=articles*(1-rB)*costs.fixedCommission+bolNet*costs.commissionRate/100;
  const bol=result(bolNet,bolPurchase+articles*costs.bolOther+commission+count*(costs.bolFulfilment+costs.shipping)+days*costs.bolDaily,commission);
  bol.returns=bolGross-bolNet;
  const shopGross=values.revenue/1.21, shopNet=shopGross*(1-rS);
  const shopPurchase=(purchaseType==='percentage'?shopGross*values.shopPurchase/100:values.shopPurchase)*(1-rS);
  const daily=days*(costs.ads+costs.rent+costs.shopOther);
  const shop=result(shopNet,daily+values.orders*costs.shopFulfilment+shopPurchase,daily);
  shop.returns=shopGross-shopNet;
  bol.details={'Inkoop':bolPurchase,'Commissie':commission,'Fulfilment':count*costs.bolFulfilment,'Verzending':count*costs.shipping,'Overige kosten per artikel':articles*costs.bolOther,[`Vaste kosten (${days} ${days===1?'dag':'dagen'})`]:days*costs.bolDaily};
  shop.details={'Inkoop':shopPurchase,[`Google Ads (${days} ${days===1?'dag':'dagen'})`]:days*costs.ads,[`Huur (${days} ${days===1?'dag':'dagen'})`]:days*costs.rent,[`Overige vaste kosten (${days} ${days===1?'dag':'dagen'})`]:days*costs.shopOther,'Fulfilment':values.orders*costs.shopFulfilment};
  const total=result(bol.net+shop.net,bol.costs+shop.costs,0);
  total.returns=bol.returns+shop.returns;
  total.details={'Kosten Bol.com':bol.costs,'Kosten Webshop':shop.costs};
  return {bol,webshop:shop,total};
}

// Per product: commission comes from Instellingen (one source). Empty fulfilment/shipping fall back to Instellingen.
function productCosts(channel) {
  const raw=id=>$(id).value.trim();
  const fallback=(id,settingId)=>raw(id)===''?number(settings[settingId]??''):number(raw(id));
  return {
    fulfilment:fallback('productFulfilment',channel==='bol'?'bolFulfilment':'shopFulfilment'),
    shipping:channel==='bol'?fallback('productShipping','shipping'):number(raw('productShipping')),
    packaging:number(raw('productPackaging')),ads:number(raw('productAds')),
    payment:number(raw('productPayment')),paymentFixed:number(raw('productPaymentFixed')),
    commissionRate:number(settings.commissionRate),fixedCommission:number(settings.fixedCommission)
  };
}
function computeProduct(sale,purchaseValue,channel,purchaseType) {
 const c=productCosts(channel);
 const net=sale/1.21;
 const purchase=purchaseType==='percentage'?net*purchaseValue/100:purchaseValue;
 const fee=channel==='bol'?c.fixedCommission+net*c.commissionRate/100:c.paymentFixed+sale*c.payment/100;
 const details={'Inkoop':purchase,[channel==='bol'?'Bol-commissie':'Betaalkosten']:fee,'Fulfilment':c.fulfilment,'Verzending':c.shipping,'Verpakking':c.packaging,'Advertenties':c.ads};
 const r=result(net,Object.values(details).reduce((a,b)=>a+b,0),fee);r.details=details;return r;
}

function calculate() {
  saveState();
  const bolOK=['sale','purchase','bolOrders'].map(valid).every(Boolean) && bolIds.every(settingOK);
  const shopOK=['revenue','orders','shopPurchase'].map(valid).every(Boolean) && shopIds.every(settingOK);
  const results=compute(Object.fromEntries(inputIds.map(id=>[id,number($(id).value)])),Object.fromEntries([...bolIds,...shopIds].map(id=>[id,number(settings[id])])),period,purchaseMode,bolPurchaseMode);
  $('bolProfit').textContent=bolOK?euro.format(results.bol.profit):'Controleer invoer';
  $('shopProfit').textContent=shopOK?euro.format(results.webshop.profit):'Controleer invoer';

  // Per product: purchase price and margin are linked in both directions.
  const channel=$('productChannel').value;
  let productHint='Vul inkoopprijs óf winstmarge in: de tool rekent de andere uit.';
  const productFields=productIds.filter(id=>!(channel==='bol'?['productPayment','productPaymentFixed']:[]).includes(id));
  let productOK=productFields.filter(id=>id!=='productPurchase'||productDriver==='purchase').map(valid).every(Boolean) && ['commissionRate','fixedCommission','bolFulfilment','shipping','shopFulfilment'].every(settingOK);
  const sale=number($('productSale').value);
  if(productDriver==='margin' && mode==='product') {
    const marginOK=valid('productMargin');
    $('productPurchase').setAttribute('aria-invalid','false');
    if(productOK && marginOK && sale>0) {
      const base=computeProduct(sale,0,channel,'amount');
      const target=number($('productMargin').value)/100;
      const maxPurchase=base.net-base.costs-target*base.net;
      if(maxPurchase<0){$('productPurchase').value='';productHint='Deze marge is niet haalbaar bij deze verkoopprijs: de kosten zijn al te hoog.';productOK=false;}
      else {$('productPurchase').value=productPurchaseMode==='amount'?nl(maxPurchase,2):nl(maxPurchase/base.net*100,1);productHint=`Maximale inkoopprijs voor ${$('productMargin').value}% marge: ${euro.format(maxPurchase)} excl. btw.`;}
    } else productOK=productOK&&marginOK;
  }
  results.product=computeProduct(sale,number($('productPurchase').value),channel,productPurchaseMode);
  if(productDriver==='purchase' && document.activeElement!==$('productMargin')) {
    $('productMargin').setAttribute('aria-invalid','false');
    $('productMargin').value=productOK&&results.product.margin!==null&&$('productPurchase').value.trim()!==''?nl(results.product.margin,1):'';
  }
  $('marginHint').textContent=productHint;

  const ok=mode==='product'?productOK:mode==='bol'?bolOK:mode==='webshop'?shopOK:bolOK&&shopOK;
  const r=results[mode];
  $('costDetails').innerHTML=ok?Object.entries(r.details).map(([label,value])=>`<div><span>${label}</span><b>${euro.format(value)}</b></div>`).join(''):'<p>Controleer je invoer.</p>';
  const missingBol=number($('sale').value)>0 && number($('bolOrders').value)===0;
  const missingShop=number($('revenue').value)>0 && number($('orders').value)===0;
  $('inputHint').textContent=mode==='product'?'':(mode!=='webshop'&&missingBol)||(mode!=='bol'&&missingShop)?'Je hebt omzet ingevuld zonder bestellingen. Vul het aantal in om kosten per bestelling mee te rekenen.':'';
  $('netSale').textContent=ok?euro.format(r.net):'—';$('totalCost').textContent=ok?euro.format(r.costs):'—';$('middleCost').textContent=ok?euro.format(r.middle):'—';
  $('netSaleLabel').textContent=mode==='product'?'Netto verkoopprijs (excl. btw)':ok&&r.returns>0?(mode==='total'?'Netto omzet na retouren':`Netto omzet na ${settings[mode==='bol'?'bolReturns':'shopReturns']}% retour`):'Netto omzet (excl. btw)';
  $('profit').textContent=ok?euro.format(r.profit):'Controleer invoer';
  $('profitLabel').textContent=mode==='product'?(ok&&r.profit<0?'VERLIES PER VERKOOP':'OVER PER VERKOOP'):(ok&&r.profit<0?`NETTO VERLIES · ${period} ${period===1?'DAG':'DAGEN'}`:`NETTO WINST · ${period} ${period===1?'DAG':'DAGEN'}`);
  const perDay=mode!=='product'&&period>1?` · ${euro.format(r.profit/period)} per dag`:'';
  $('margin').textContent=!ok?'Gebruik positieve bedragen en hele bestellingen.':r.margin===null?'Geen winstmarge zonder omzet':`${decimal.format(r.margin)}% winstmarge${perDay}`;
  document.querySelector('.profit').classList.toggle('negative',ok&&r.profit<0);
}
function renderPeriod() {
  document.querySelectorAll('[data-period]').forEach(b=>{b.classList.toggle('selected',Number(b.dataset.period)===period);b.setAttribute('aria-pressed',String(Number(b.dataset.period)===period));});
  $('periodHint').textContent=`${period} ${period===1?'dag':'dagen'} voor beide kanalen. Vaste dagkosten tellen ${period}× mee. Vul omzet en bestellingen voor dezelfde ${period===1?'dag':'dagen'} in.`;
}
function renderMode() {
  document.querySelectorAll('[data-mode]').forEach(b=>{b.classList.toggle('selected',b.dataset.mode===mode);b.setAttribute('aria-pressed',String(b.dataset.mode===mode));});
  $('productInputs').classList.toggle('hidden',mode!=='product');
  document.querySelector('.period-card').classList.toggle('hidden',mode==='product');
  $('bolInputs').classList.toggle('hidden',mode!=='bol');$('webshopInputs').classList.toggle('hidden',mode!=='webshop');$('overview').classList.toggle('hidden',mode!=='total');
  $('openSettings').classList.toggle('hidden',mode==='total');$('reset').classList.toggle('hidden',mode==='total');$('middleRow').classList.toggle('hidden',['total','product'].includes(mode));
  const sc=settingsChannel();
  $('bolSettings').classList.toggle('hidden',sc!=='bol');$('webshopSettings').classList.toggle('hidden',sc!=='webshop');
  $('eyebrow').textContent={bol:'BOL.COM REKENTOOL',webshop:'WEBSHOP REKENTOOL',product:'PRODUCTBEREKENING',total:'TOTAALOVERZICHT'}[mode];
  $('intro').textContent={bol:'Vul je omzet, bestellingen en inkoop voor de hele periode in.',webshop:'Vul je omzet, bestellingen en inkoop voor de hele periode in.',product:'Bereken wat je overhoudt aan één verkoop. Deze berekening telt niet mee in het totaaloverzicht.',total:'Bol.com en Webshop samen, voor dezelfde gekozen periode.'}[mode];
  $('settingsEyebrow').textContent=sc==='bol'?'BOL.COM KOSTEN':'WEBSHOP KOSTEN';
  $('settingsIntro').textContent=sc==='bol'?'Kosten excl. btw. Deze tarieven gelden voor de periode én Per product. Vul verzending alleen apart in als die niet in fulfilment zit. Zet retouren op 0 als je omzet al na retouren invoert.':'Kosten excl. btw. Dagkosten × het aantal dagen in je periode; fulfilment × bestellingen. Boek gedeelde vaste kosten maar één keer. Zet retouren op 0 als je omzet al na retouren invoert.';
  $('middleLabel').textContent=mode==='bol'?'Waarvan commissie':'Waarvan dagkosten';
  $('note').textContent={bol:'21% btw. Commissie over omzet excl. btw + vast bedrag per artikel. Retouren: omzet, inkoop en commissie vervallen; fulfilment en verzending blijven betaald.',webshop:'21% btw. Inkoop is het totaal voor de periode, of een percentage van netto omzet. Retouren: omzet en inkoop vervallen; fulfilment blijft betaald. Dagkosten tellen ook mee zonder bestellingen.',product:'21% btw. Winstmarge = winst ÷ verkoopprijs excl. btw. Resultaat vóór vaste bedrijfskosten, retouren en winstbelasting.',total:'Marge = totale winst ÷ totale netto omzet na retouren. Vaste kosten tellen ook zonder omzet mee. Winst vóór inkomsten- of vennootschapsbelasting.'}[mode];
  renderPeriod();
  document.querySelectorAll('[data-purchase-mode]').forEach(b=>{b.classList.toggle('selected',b.dataset.purchaseMode===purchaseMode);b.setAttribute('aria-pressed',String(b.dataset.purchaseMode===purchaseMode));});
  document.querySelectorAll('[data-bol-purchase-mode]').forEach(b=>{b.classList.toggle('selected',b.dataset.bolPurchaseMode===bolPurchaseMode);b.setAttribute('aria-pressed',String(b.dataset.bolPurchaseMode===bolPurchaseMode));});
  $('bolPurchaseLabel').textContent=bolPurchaseMode==='amount'?'Inkoopkosten (hele periode, excl. btw)':'Inkoopkosten (% van netto omzet)';
  $('bolPurchasePrefix').classList.toggle('hidden',bolPurchaseMode==='percentage');$('bolPurchaseSuffix').classList.toggle('hidden',bolPurchaseMode!=='percentage');
  $('shopPurchaseLabel').textContent=purchaseMode==='amount'?'Inkoopkosten (hele periode, excl. btw)':'Inkoopkosten (% van netto omzet)';
  $('shopPurchasePrefix').classList.toggle('hidden',purchaseMode==='percentage');$('shopPurchaseSuffix').classList.toggle('hidden',purchaseMode!=='percentage');
  renderProduct();
  calculate();
}
inputIds.forEach(id=>$(id).addEventListener('input',calculate));
document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>{mode=b.dataset.mode;renderMode();}));
document.querySelectorAll('[data-period]').forEach(b=>b.addEventListener('click',()=>{period=Number(b.dataset.period);$('periodDays').value=String(period);$('periodDays').setAttribute('aria-invalid','false');renderPeriod();calculate();}));
$('periodDays').addEventListener('input',()=>{
  const n=number($('periodDays').value);
  const ok=validDays(n);
  $('periodDays').setAttribute('aria-invalid',String(!ok&&$('periodDays').value.trim()!==''));
  if(ok){period=n;renderPeriod();calculate();}
  else if($('periodDays').value.trim()!=='') $('periodHint').textContent=`Kies een heel aantal dagen tussen 1 en ${MAX_DAYS}.`;
});
$('periodDays').addEventListener('blur',()=>{$('periodDays').value=String(period);$('periodDays').setAttribute('aria-invalid','false');renderPeriod();});
document.querySelectorAll('[data-purchase-mode]').forEach(b=>b.addEventListener('click',()=>{switchPurchase('webshop',b.dataset.purchaseMode);}));
function switchPurchase(channel,next) {
  const old=channel==='bol'?bolPurchaseMode:purchaseMode;
  if(old===next)return;
  const id=channel==='bol'?'purchase':'shopPurchase';
  const net=number($(channel==='bol'?'sale':'revenue').value)/1.21;
  const value=number($(id).value);
  if($(id).value && Number.isFinite(value) && Number.isFinite(net)) $(id).value=next==='amount'?String(Number((net*value/100).toFixed(6))):net>0?String(Number((value/net*100).toFixed(6))):'';
  if(channel==='bol')bolPurchaseMode=next;else purchaseMode=next;
  renderMode();
}
document.querySelectorAll('[data-bol-purchase-mode]').forEach(b=>b.addEventListener('click',()=>switchPurchase('bol',b.dataset.bolPurchaseMode)));
$('openSettings').addEventListener('click',()=>{fillSettings();[...bolIds,...shopIds].forEach(id=>$(id).setCustomValidity(''));renderMode();$('settingsDialog').showModal();});
$('saveSettings').addEventListener('click',e=>{const ids=settingsChannel()==='bol'?bolIds:shopIds;if(!ids.map(valid).every(Boolean)){e.preventDefault();const bad=ids.find(id=>!$(id).checkValidity());if(bad)$(bad).reportValidity();return;}ids.forEach(id=>settings[id]=$(id).value);persist('winsttool-settings',settings);renderMode();});
$('reset').addEventListener('click',()=>{const ids=mode==='product'?['productSale','productPurchase','productMargin']:mode==='bol'?['sale','purchase','bolOrders']:['revenue','orders','shopPurchase'];ids.forEach(id=>$(id).value='');if(mode==='product')productDriver='purchase';calculate();$(ids[0]).focus();});

function renderProduct(){
 const bol=$('productChannel').value==='bol';
 const fmtSetting=id=>{const n=number(settings[id]??'');return Number.isFinite(n)?nl(n,2):'0,00';};
 $('productCostsTitle').textContent=bol?'Directe kosten · Bol.com':'Directe kosten · Webshop';
 $('productCostsNote').textContent='Deze kosten worden apart bewaard voor '+(bol?'Bol.com':'Webshop')+'. Alle bedragen excl. btw. Leeg laten = standaard uit Instellingen. Tel verzending niet dubbel wanneer die in fulfilment zit.';
 $('productBolCosts').textContent=`Bol-commissie uit Instellingen: ${settings.commissionRate||0}% + € ${fmtSetting('fixedCommission')} per artikel.`;
 $('productBolCosts').classList.toggle('hidden',!bol);$('productShopCosts').classList.toggle('hidden',bol);
 $('productFulfilment').placeholder=fmtSetting(bol?'bolFulfilment':'shopFulfilment');
 $('productShipping').placeholder=bol?fmtSetting('shipping'):'0,00';
 $('productPurchaseLabel').textContent=productPurchaseMode==='amount'?'Inkoopprijs (€ excl. btw)':'Inkoop (% van verkoopprijs excl. btw)';
 $('productPurchasePrefix').classList.toggle('hidden',productPurchaseMode==='percentage');$('productPurchaseSuffix').classList.toggle('hidden',productPurchaseMode!=='percentage');
 document.querySelectorAll('[data-product-purchase-mode]').forEach(b=>{b.classList.toggle('selected',b.dataset.productPurchaseMode===productPurchaseMode);b.setAttribute('aria-pressed',String(b.dataset.productPurchaseMode===productPurchaseMode));});
}
productIds.filter(id=>id!=='productPurchase').forEach(id=>$(id).addEventListener('input',calculate));
$('productPurchase').addEventListener('input',()=>{productDriver='purchase';calculate();});
$('productMargin').addEventListener('input',()=>{productDriver='margin';calculate();});
$('productMargin').addEventListener('blur',calculate);
$('productChannel').addEventListener('change',()=>{captureChannelCosts();activeProductChannel=$('productChannel').value;loadChannelCosts();renderMode();});
document.querySelectorAll('[data-product-purchase-mode]').forEach(b=>b.addEventListener('click',()=>{
 const next=b.dataset.productPurchaseMode;if(next===productPurchaseMode)return;
 const net=number($('productSale').value)/1.21,v=number($('productPurchase').value);
 if($('productPurchase').value&&Number.isFinite(v)&&Number.isFinite(net)){
  if(next==='percentage'&&net===0){$('inputHint').textContent='Vul eerst een verkoopprijs in om het bedrag om te rekenen naar een percentage.';return;}
  $('productPurchase').value=String(Number((next==='amount'?net*v/100:v/net*100).toFixed(6)));
 }
 productPurchaseMode=next;renderProduct();calculate();
}));
renderMode();
if ('serviceWorker' in navigator && location.protocol!=='file:') navigator.serviceWorker.register('service-worker.js').catch(()=>{});
