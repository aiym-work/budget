(() => {
  'use strict';
  const KEY = 'tally-finance-v2';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return (c==='x'?r:(r&3|8)).toString(16)}));
  const today = new Date();
  const localDateKey = (d) => String(d.getFullYear()).padStart(4,'0') + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  const date = () => localDateKey(new Date());
  const dateOffset = (months,day) => { const now=new Date(),d=new Date(now.getFullYear(),now.getMonth()+months,day||1); return localDateKey(d); };
  let lastRenderedLocalDate=date(),dateRolloverTimer=null;
  function refreshAtLocalDateChange(){const current=date();if(current!==lastRenderedLocalDate){lastRenderedLocalDate=current;render()}clearTimeout(dateRolloverTimer);const now=new Date(),next=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);next.setHours(0,0,2,0);dateRolloverTimer=setTimeout(refreshAtLocalDateChange,Math.max(1000,next-now))}
  function parseDateKey(key){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key||''));if(!m)return null;const d=new Date(0);d.setHours(12,0,0,0);d.setFullYear(Number(m[1]),Number(m[2])-1,Number(m[3]));return d.getFullYear()===Number(m[1])&&d.getMonth()===Number(m[2])-1&&d.getDate()===Number(m[3])?d:null}
  function dateLabel(key,options){const d=parseDateKey(key);return d?d.toLocaleDateString(undefined,options||{weekday:'short',month:'short',day:'numeric',year:'numeric'}):String(key||'')}
  function isFuturePlanned(t){return !!(t&&t.planned===true&&t.date>date())}
  function isActualTransaction(t){return !isFuturePlanned(t)}
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const DEMO_CLEANUP_DONE_KEY='tally-demo-cleanup-v1';
  const OUTBOX_PREFIX=KEY+'-outbox-v1-';
  const starter = () => ({theme:'light',current:'',profiles:[]});
  let state, localRecoverySaved=false;
  try { state=JSON.parse(localStorage.getItem(KEY)) || starter(); } catch (_) {
    const raw=localStorage.getItem(KEY);if(raw){try{localStorage.setItem(KEY+'-recovery-'+new Date().toISOString().replace(/[:.]/g,'-'),JSON.stringify({format:'tally-corrupt-local-recovery',savedAt:new Date().toISOString(),raw}));localRecoverySaved=true}catch(__){}}
    state=starter();
  }
  if (!state || typeof state!=='object' || !Array.isArray(state.profiles)) {
    try{localStorage.setItem(KEY+'-recovery-'+new Date().toISOString().replace(/[:.]/g,'-'),JSON.stringify({format:'tally-corrupt-local-recovery',savedAt:new Date().toISOString(),raw:localStorage.getItem(KEY)}));localRecoverySaved=true}catch(_){}
    state=starter();
  }
  let view='overview', reportSection='overview', month=new Date(today.getFullYear(),today.getMonth(),1), budgetMonth=today.getFullYear()+'-'+String(today.getMonth()+1).padStart(2,'0'), color='#7ca984', icon='✦', toastTimer;
  let detailSelection=null, detailFrom='', detailTo='', pendingDelete=null, datePickerState=null;
  let moneyGesture=null, suppressDraggedClick=false, suppressClickTimer=null, categoryArrangeMode=false;
  let budgetMoveEditing='';
  let supabaseClient=null, cloudUser=null, syncTimer=null, syncing=false, syncAgain=false, cloudChannel=null;
  let householdId=null, householdRevision=0, householdMembers=[], memberDisplayName='', syncBaseProfiles=null, syncPaused=false;
  let pendingMutation=null, pendingCloudReview=null, pendingLegacyData=null, pendingHouseholdName='Household', pendingRestore=null;
  let demoCleanupDone=localStorage.getItem(DEMO_CLEANUP_DONE_KEY)==='done';
  const profile=()=>state.profiles.find(p=>p.id===state.current)||state.profiles[0]||null;
  const profileById=id=>state.profiles.find(p=>p.id===id)||null;
  const trashFor=p=>Array.isArray(p?.trash)?p.trash:[];
  const outboxKey=()=>householdId&&cloudUser?OUTBOX_PREFIX+cloudUser.id+'-'+householdId:null;
  function persistOutbox(){const key=outboxKey();if(key&&pendingMutation){try{localStorage.setItem(key,JSON.stringify(pendingMutation));return true}catch(error){return false}}return true}
  function clearOutbox(){const key=outboxKey();if(key)localStorage.removeItem(key);pendingMutation=null}
  function prepareMutation(){
    if(!householdId||!cloudUser||syncPaused)return;
    if(!pendingMutation)pendingMutation={id:uid(),expected:householdRevision,data:cloudProfiles(),base:clone(syncBaseProfiles||[]),attempted:false};
    else if(!pendingMutation.attempted&&!syncing)pendingMutation.data=cloudProfiles();
    return persistOutbox();
  }
  const save=()=>{
    try{localStorage.setItem(KEY,JSON.stringify(state))}catch(error){updateAccountUI('Could not save to browser storage. Your current screen still has the data; download a JSON backup and free browser storage. '+(error.message||''),'error');toast('Browser storage is full · download a backup');return}
    if(supabaseClient&&cloudUser){
      if(householdId&&!syncPaused){const durable=prepareMutation();updateAccountUI(durable?'Your changes are queued and will save automatically.':'The retry request could not be saved for offline recovery. Export a backup now.',durable?'pending':'error');clearTimeout(syncTimer);syncTimer=setTimeout(()=>{syncTimer=null;syncToCloud()},650)}
      if(householdId)scheduleMemberSettings();
    }
  };
  const canonical=(value)=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);
  const clone=(value)=>JSON.parse(JSON.stringify(value));
  const cloudProfiles=()=>clone(state.profiles);
  let memberSettingsTimer=null;
  function scheduleMemberSettings(){clearTimeout(memberSettingsTimer);memberSettingsTimer=setTimeout(()=>saveMemberSettings().catch(e=>updateAccountUI('Budget saved, but preferences could not sync. '+(e.message||''),'error')),650)}
  async function rpc(name,args){const result=await supabaseClient.rpc(name,args);if(result.error)throw result.error;return result.data}
  const money=(n)=>new Intl.NumberFormat('en-US',{style:'currency',currency:profile()?.currency||'KZT',currencyDisplay:'narrowSymbol',maximumFractionDigits:0}).format(Number(n)||0);
  const cats=(type,includeArchived=false)=>(profile()?.categories||[]).filter(c=>c.type===type&&(includeArchived||!c.archived));
  const cat=(id)=>(profile()?.categories||[]).find(c=>c.id===id);
  const wallet=(id)=>(profile()?.wallets||[]).find(w=>w.id===id);
  const keyMonth=(d)=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
  const transactions=(d)=>(profile()?.transactions||[]).filter(t=>t.date.slice(0,7)===keyMonth(d||month)&&isActualTransaction(t));
  function budgetSetting(value,source=''){
    if(value===null||value===undefined||value==='')return {configured:false,amount:0,source};
    const amount=Number(value);return Number.isFinite(amount)&&amount>=0?{configured:true,amount,source}:{configured:false,amount:0,source};
  }
  function categoryBudgetSetting(c,monthKey=budgetMonth){
    if(!c)return budgetSetting(undefined);
    const limits=c.monthlyBudgets;
    if(limits&&Object.prototype.hasOwnProperty.call(limits,monthKey))return budgetSetting(limits[monthKey],'month');
    const history=c.budgetDefaultHistory;
    if(monthKey&&monthKey!=='default'&&history&&typeof history==='object'&&!Array.isArray(history)){const prior=Object.keys(history).filter(period=>period<=monthKey).sort().pop();if(prior!==undefined)return budgetSetting(history[prior],'default-history')}
    return budgetSetting(c.budget,'default');
  }
  function categoryBudget(c,monthKey=budgetMonth){return categoryBudgetSetting(c,monthKey).amount}
  function editableKeyboardTarget(target){
    if(!(target instanceof Element))return false;
    if(target.isContentEditable||target.closest('[contenteditable="true"],[role="textbox"]'))return true;
    return !!target.closest('input,textarea,select');
  }
  function budgetMoveState(p,moveId){
    const events=(p?.budgetMoves||[]).filter(event=>event.targetId===moveId&&(event.kind==='undo'||event.kind==='restore')).sort((a,b)=>(Number(a.sequence)||0)-(Number(b.sequence)||0)||(a.createdAt||'').localeCompare(b.createdAt||'')||a.id.localeCompare(b.id));
    const lastEvent=events[events.length-1]||null;return {status:lastEvent?.kind==='undo'?'undone':'active',lastEvent};
  }
  function budgetMoveStatus(p,moveId){return budgetMoveState(p,moveId).status}
  function activeBudgetMoves(p,monthKey,excludeId=''){
    return (p?.budgetMoves||[]).filter(move=>move.kind==='move'&&move.id!==excludeId&&(!monthKey||move.month===monthKey)&&(move.fromCategoryId?(p.categories||[]).some(c=>c.id===move.fromCategoryId):!!reserveById((p.wallets||[]).find(w=>w.id===move.fromWalletId),move.fromReserveId))&&(p.categories||[]).some(c=>c.id===move.toCategoryId)&&budgetMoveStatus(p,move.id)==='active');
  }
  function effectiveCategoryBudgetSetting(p,id,monthKey=budgetMonth,excludeMoveId='',baseOverrides=null){
    const item=(p?.categories||[]).find(c=>c.id===id);if(!item)return budgetSetting(undefined);
    const base=baseOverrides?.has(id)?budgetSetting(baseOverrides.get(id),'month'):categoryBudgetSetting(item,monthKey);
    const moves=activeBudgetMoves(p,monthKey,excludeMoveId),received=moves.reduce((sum,move)=>sum+(move.toCategoryId===id?Number(move.amount||0):0),0),sent=moves.reduce((sum,move)=>sum+(move.fromCategoryId===id?Number(move.amount||0):0),0);
    return {configured:base.configured||received>0,amount:base.amount+received-sent,source:base.configured?base.source:received>0?'move':''};
  }
  function effectiveCategoryBudget(p,id,monthKey=budgetMonth,excludeMoveId='',baseOverrides=null){return effectiveCategoryBudgetSetting(p,id,monthKey,excludeMoveId,baseOverrides).amount}
  function categoryBaseBudgetTreeSetting(p,id,monthKey,seen=new Set(),baseOverrides=null){
    const item=(p?.categories||[]).find(c=>c.id===id);if(!item||item.archived||seen.has(id))return budgetSetting(undefined);seen.add(id);
    const own=baseOverrides?.has(id)?budgetSetting(baseOverrides.get(id),'month'):categoryBudgetSetting(item,monthKey);if(own.configured)return own;
    const children=(p?.categories||[]).filter(child=>child.parentId===id&&child.type===item.type).map(child=>categoryBaseBudgetTreeSetting(p,child.id,monthKey,new Set(seen),baseOverrides));
    return children.some(child=>child.configured)?{configured:true,amount:children.reduce((sum,child)=>sum+child.amount,0),source:'children'}:budgetSetting(undefined);
  }
  function categoryBaseBudgetTree(p,id,monthKey,seen=new Set(),baseOverrides=null){return categoryBaseBudgetTreeSetting(p,id,monthKey,seen,baseOverrides).amount}
  function categoryRootId(p,id){
    let item=(p?.categories||[]).find(c=>c.id===id),root=item,seen=new Set();
    while(root?.parentId&&!seen.has(root.id)){seen.add(root.id);const parent=(p?.categories||[]).find(c=>c.id===root.parentId);if(!parent)break;root=parent}
    return root?.id||id;
  }
  function categoryRootBudgetSetting(p,rootId,monthKey,baseOverrides=null,excludeMoveId=''){
    const base=categoryBaseBudgetTreeSetting(p,rootId,monthKey,new Set(),baseOverrides),moves=activeBudgetMoves(p,monthKey,excludeMoveId);
    let received=0,sent=0;moves.forEach(move=>{
      const sourceRoot=categoryRootId(p,move.fromCategoryId),destinationRoot=categoryRootId(p,move.toCategoryId);
      if(sourceRoot!==destinationRoot){if(destinationRoot===rootId)received+=Number(move.amount||0);if(sourceRoot===rootId)sent+=Number(move.amount||0)}
    });return {configured:base.configured||received>0,amount:base.amount+received-sent,source:base.source};
  }
  function categoryRootBudget(p,rootId,monthKey,baseOverrides=null,excludeMoveId=''){return categoryRootBudgetSetting(p,rootId,monthKey,baseOverrides,excludeMoveId).amount}
  function categoryEffectiveLimitSetting(p,item,monthKey,baseOverrides=null,excludeMoveId=''){return item?.parentId?effectiveCategoryBudgetSetting(p,item.id,monthKey,excludeMoveId,baseOverrides):categoryRootBudgetSetting(p,item?.id,monthKey,baseOverrides,excludeMoveId)}
  function categoryEffectiveLimit(p,item,monthKey,baseOverrides=null,excludeMoveId=''){return categoryEffectiveLimitSetting(p,item,monthKey,baseOverrides,excludeMoveId).amount}
  function categoryDefaultLimitSetting(item){return categoryBudgetSetting(item,'default')}
  function categoryOriginalMonthLimitSetting(p,item,monthKey){return item?.parentId?categoryBudgetSetting(item,monthKey):categoryBaseBudgetTreeSetting(p,item?.id,monthKey)}
  function budgetLimitText(setting){return setting?.configured?money(setting.amount):'No limit'}
  function categoryBudgetTree(id,monthKey=budgetMonth){const p=profile();return p?categoryRootBudget(p,id,monthKey):0}
  function categoryOwnPeriodSpendFor(p,id,monthKey,from='',to='',excludeId=''){
    return (p?.transactions||[]).filter(t=>t.id!==excludeId&&t.type==='expense'&&!t.archived&&isActualTransaction(t)&&(!monthKey||t.date.slice(0,7)===monthKey)&&(!from||t.date>=from)&&(!to||t.date<=to)&&((t.categoryId===id&&!t.subcategoryId)||t.subcategoryId===id)).reduce((sum,t)=>sum+Number(t.amount||0),0);
  }
  function categoryScopeLimitSetting(p,id,monthKey){
    const item=(p?.categories||[]).find(c=>c.id===id);if(!item)return budgetSetting(undefined);
    const base=categoryBudgetSetting(item,monthKey);if(!base.configured)return effectiveCategoryBudgetSetting(p,id,monthKey);
    const descendants=descendantCategoryIds(p,id),moves=activeBudgetMoves(p,monthKey);let received=0,sent=0;
    moves.forEach(move=>{const fromInside=descendants.has(move.fromCategoryId),toInside=descendants.has(move.toCategoryId);if(fromInside&&!toInside)sent+=Number(move.amount||0);else if(!fromInside&&toInside)received+=Number(move.amount||0)});
    return {configured:true,amount:base.amount+received-sent,source:base.source};
  }
  function categoryBudgetScopes(p,id,monthKey,from='',to='',seen=new Set()){
    const item=(p?.categories||[]).find(c=>c.id===id);if(!item||seen.has(id))return [];seen.add(id);
    if(!item.parentId){const limit=categoryRootBudgetSetting(p,id,monthKey);if(limit.configured)return [{id,limit,spent:categoryPeriodSpendFor(p,id,'expense',monthKey,from,to)}]}
    const base=categoryBudgetSetting(item,monthKey),direct=effectiveCategoryBudgetSetting(p,id,monthKey);
    if(base.configured)return [{id,limit:categoryScopeLimitSetting(p,id,monthKey),spent:categoryPeriodSpendFor(p,id,'expense',monthKey,from,to)}];
    const own=direct.configured?[{id,limit:direct,spent:categoryOwnPeriodSpendFor(p,id,monthKey,from,to)}]:[];
    const children=(p?.categories||[]).filter(child=>child.parentId===id&&child.type===item.type).flatMap(child=>categoryBudgetScopes(p,child.id,monthKey,from,to,new Set(seen)));
    if(!direct.configured&&children.length){const unallocated=categoryOwnPeriodSpendFor(p,id,monthKey,from,to);if(unallocated>0)own.push({id,limit:budgetSetting(undefined),spent:unallocated})}
    return own.concat(children);
  }
  function budgetScopeTotals(p,monthKey,from='',to=''){
    const roots=(p?.categories||[]).filter(c=>c.type==='expense'&&!c.parentId&&!c.archived),scopes=roots.flatMap(root=>categoryBudgetScopes(p,root.id,monthKey,from,to));
    return scopes.reduce((total,scope)=>({budget:total.budget+(scope.limit.configured?scope.limit.amount:0),spent:total.spent+scope.spent,remaining:total.remaining+(scope.limit.configured?Math.max(0,scope.limit.amount-scope.spent):0),overspent:total.overspent+(scope.limit.configured?Math.max(0,scope.spent-scope.limit.amount):0)}),{budget:0,spent:0,remaining:0,overspent:0});
  }
  function setCategoryDefaultBudget(item,value){
    const next=value===null?null:Number(value),before=budgetSetting(item.budget,'default'),after=budgetSetting(next,'default');
    if(before.configured===after.configured&&before.amount===after.amount)return;
    const current=keyMonth(new Date());
    if(!item.budgetDefaultHistory||typeof item.budgetDefaultHistory!=='object'||Array.isArray(item.budgetDefaultHistory))item.budgetDefaultHistory={'0000-01':item.budget??null};
    item.budgetDefaultHistory[current]=after.configured?after.amount:null;
    if(after.configured)item.budget=after.amount;else delete item.budget;
  }
  function reserveById(w,reserveId){return (w?.reserves||[]).find(item=>item.id===reserveId)}
  function reserveFundedAmount(t){if(!t?.reserveId)return 0;return t.reserveAmount!==undefined&&t.reserveAmount!==null?Math.max(0,Number(t.reserveAmount)||0):Number(t.amount||0)}
  function budgetMoveSourceLabel(p,move){
    if(move?.fromReserveId){const w=(p?.wallets||[]).find(item=>item.id===move.fromWalletId),r=reserveById(w,move.fromReserveId);return 'Reserve · '+(r?.name||move.fromReserveName||'Removed reserve')+(w?' · '+w.name:move.fromWalletName?' · '+move.fromWalletName:'')}
    return (p?.categories||[]).find(item=>item.id===move?.fromCategoryId)?.name||move?.fromCategoryName||'Removed category';
  }
  function reserveEventsTotal(w,reserveId){
    return (w?.reserveEvents||[]).filter(event=>event.reserveId===reserveId).reduce((sum,event)=>sum+(event.kind==='add'?1:event.kind==='release'?-1:0)*Number(event.amount||0),0);
  }
  function reservePlannedHold(p,w,reserveId,excludeTransactionId=''){
    return (p?.transactions||[]).filter(t=>t.id!==excludeTransactionId&&t.type==='expense'&&t.walletId===w?.id&&t.reserveId===reserveId&&isFuturePlanned(t)).reduce((sum,t)=>sum+reserveFundedAmount(t),0);
  }
  function reserveBalance(p,w,reserve,excludeTransactionId=''){
    const spent=(p?.transactions||[]).filter(t=>t.id!==excludeTransactionId&&t.type==='expense'&&t.walletId===w?.id&&t.reserveId===reserve.id&&!isFuturePlanned(t)).reduce((sum,t)=>sum+reserveFundedAmount(t),0);
    return reserveEventsTotal(w,reserve.id)-spent;
  }
  function reserveSpendable(p,w,reserve,excludeTransactionId=''){
    return reserveBalance(p,w,reserve,excludeTransactionId)-reservePlannedHold(p,w,reserve.id,excludeTransactionId);
  }
  function walletReservedTotal(p,w,excludeTransactionId=''){
    return (w?.reserves||[]).reduce((sum,reserve)=>sum+reserveBalance(p,w,reserve,excludeTransactionId),0);
  }
  function plannedWalletOutflow(p,walletId,excludeTransactionId=''){
    return (p?.transactions||[]).filter(t=>t.id!==excludeTransactionId&&isFuturePlanned(t)&&((t.type==='expense'&&t.walletId===walletId)||(t.type==='transfer'&&t.transferKind!=='income-allocation'&&t.walletId===walletId))).reduce((sum,t)=>sum+(t.type==='expense'?Math.max(0,Number(t.amount||0)-reserveFundedAmount(t)):Number(t.amount||0)),0);
  }
  function walletAvailable(p,w,excludeTransactionId=''){
    let balance=effectiveWalletBalance(p,w);
    const excluded=(p?.transactions||[]).find(t=>t.id===excludeTransactionId);
    if(excluded&&isActualTransaction(excluded))balance-=walletTransactionEffect(excluded,w?.id);
    return balance-walletReservedTotal(p,w,excludeTransactionId)-plannedWalletOutflow(p,w?.id,excludeTransactionId);
  }
  function reserveNameForTransaction(p,t){
    return (p?.wallets||[]).flatMap(w=>(w.reserves||[]).map(reserve=>({wallet:w,reserve}))).find(x=>x.reserve.id===t?.reserveId)?.reserve.name||'';
  }
  function assertBudgetRedistributions(profiles){
    for(const p of profiles||[]){
      const lifecycle=p.budgetMoves||[],counts=new Map();
      lifecycle.filter(event=>event.kind==='undo'||event.kind==='restore').forEach(event=>{const key=event.targetId+'|'+(event.expectedEventId||''), next=(counts.get(key)||0)+1;counts.set(key,next);if(next>1)throw new Error('Two devices changed the same budget redistribution. Review the saved copies before continuing.')});
      const editBranches=new Map();activeBudgetMoves(p).forEach(move=>{if(move.editOf){const next=(editBranches.get(move.editOf)||0)+1;editBranches.set(move.editOf,next);if(next>1)throw new Error('The same budget move was edited on two devices. Review both saved copies before continuing.')}});
      const months=new Set((p.budgetMoves||[]).filter(move=>move.kind==='move').map(move=>move.month));
      for(const monthKey of months)for(const c of p.categories||[])if(c.type==='expense'&&effectiveCategoryBudget(p,c.id,monthKey)<-1e-8)throw new Error('A budget redistribution exceeds one category’s monthly limit. Sync paused to protect the household budget.');
    }
  }
  function assertReserveIntegrity(profiles){
    for(const p of profiles||[])for(const w of p.wallets||[]){
      const reserves=w.reserves||[];if(!reserves.length)continue;
      const reserved=walletReservedTotal(p,w),available=walletAvailable(p,w);
      if(reserves.some(reserve=>reserveBalance(p,w,reserve)<-1e-8||reserveSpendable(p,w,reserve)<-1e-8)||reserved>effectiveWalletBalance(p,w)+1e-8||available<-1e-8)throw new Error('Concurrent account or reserve changes exceed the available money. Sync paused to protect the reserved balance.');
    }
  }
  function assertProfileIntegrity(profiles){assertIncomeBalances(profiles);assertBudgetRedistributions(profiles);assertReserveIntegrity(profiles)}
  function categoryPeriodSpend(id,type='expense',monthKey=keyMonth(month),from='',to=''){
    return categoryPeriodSpendFor(profile(),id,type,monthKey,from,to);
  }
  function categoryPeriodSpendFor(p,id,type='expense',monthKey=keyMonth(month),from='',to='',excludeId=''){
    if(!p)return 0;const ids=descendantCategoryIds(p,id);
    return (p.transactions||[]).filter(t=>t.id!==excludeId&&t.type===type&&!t.archived&&isActualTransaction(t)&&(!monthKey||t.date.slice(0,7)===monthKey)&&(!from||t.date>=from)&&(!to||t.date<=to)&&(ids.has(t.categoryId)||ids.has(t.subcategoryId))).reduce((n,t)=>n+Number(t.amount||0),0);
  }
  function expenseBudgetWarnings(p,categoryId,subcategoryId,amount,transactionDate,excludeId=''){
    if(!p||!Number(amount)||!(Number(amount)>0)||!transactionDate)return [];
    const monthKey=transactionDate.slice(0,7),item=cat(categoryId),sub=cat(subcategoryId),ids=new Set();
    if(item)ids.add(item.id);
    if(sub)ids.add(sub.id);
    const warnings=[];
    ids.forEach(id=>{const c=(p.categories||[]).find(x=>x.id===id);if(!c||c.type!=='expense')return;const original=categoryBudgetSetting(c,monthKey),setting=effectiveCategoryBudgetSetting(p,c.id,monthKey),adjusted=setting.amount;if(!setting.configured)return;const spent=categoryPeriodSpendFor(p,c.id,'expense',monthKey,'','',excludeId),overspend=spent+Number(amount)-adjusted;if(overspend>1e-8)warnings.push({id:c.id,name:c.name,original:original.amount,adjusted,spent,projected:spent+Number(amount),overspend})});
    return warnings;
  }
  function showBudgetOverspendConfirmation(form,warnings){
    if(!form||!warnings.length||form.querySelector('[data-budget-overrun-confirmation]'))return;
    const panel=document.createElement('div');panel.className='budget-overrun-confirmation';panel.dataset.budgetOverrunConfirmation='true';
    panel.innerHTML='<strong>This expense exceeds a monthly limit</strong><span>'+warnings.map(item=>esc(item.name)+': '+money(item.projected)+' spent of '+money(item.adjusted)+' · over by '+money(item.overspend)).join('<br>')+'</span><div><button type="button" class="button button-outline" data-budget-overrun-review>Review</button><button type="button" class="button button-primary" data-budget-overrun-confirm>Record anyway</button></div>';
    const actions=form.querySelector('.modal-actions,.quick-actions');if(actions)actions.before(panel);else form.append(panel);
    form.dataset.budgetConfirmed='false';
  }
  function clearBudgetOverspendConfirmation(form){if(!form)return;form.querySelector('[data-budget-overrun-confirmation]')?.remove();form.dataset.budgetConfirmed='false'}
  function confirmBudgetBeforeSubmission(form,fd){
    if(form.dataset.budgetConfirmed==='true')return false;
    const p=profile(),existing=form.id==='transactionEditForm'&&(p?.transactions||[]).find(t=>t.id===form.dataset.id),type=existing?.type||form.dataset.type||$('.type-tab.active',form)?.dataset.modalType;
    if(type!=='expense')return false;
    const categoryId=fd.get('categoryId')||form.dataset.categoryId,subcategoryId=fd.get('subcategoryId')||'',amount=Number(fd.get('amount')),transactionDate=fd.get('date')||date();
    const warnings=expenseBudgetWarnings(p,categoryId,subcategoryId,amount,transactionDate,existing?.id||'');
    if(!warnings.length)return false;
    showBudgetOverspendConfirmation(form,warnings);return true;
  }
  function totalExpenseForMonth(monthKey){return (profile()?.transactions||[]).filter(t=>t.type==='expense'&&!t.archived&&isActualTransaction(t)&&t.date.slice(0,7)===monthKey).reduce((n,t)=>n+Number(t.amount||0),0)}
  const sums=(d)=>transactions(d).reduce((a,t)=>{if(t.type==='income')a.income+=Number(t.amount||0);if(t.type==='expense')a.expense+=Number(t.amount||0);if(t.type==='transfer')a.transfer+=Number(t.amount||0);return a},{income:0,expense:0,transfer:0});
  function walletTransactionEffect(t,walletId){const amount=Number(t.amount||0);if(t.type==='transfer'&&t.transferKind==='income-allocation')return t.walletId===walletId?amount:0;if(t.type==='transfer')return (t.walletId===walletId?-amount:0)+(t.toWalletId===walletId?amount:0);if(t.type==='income')return t.walletId===walletId?amount:0;if(t.type==='expense')return t.walletId===walletId?-amount:0;return 0}
  function walletPendingEffect(p,walletId){return (p?.transactions||[]).reduce((n,t)=>!t||t.balanceEffectsApplied!==false||!isActualTransaction(t)?n:n+walletTransactionEffect(t,walletId),0)}
  function effectiveWalletBalance(p,w){return Number(w?.balance||0)+walletPendingEffect(p,w?.id)}
  function walletBalance(w){return effectiveWalletBalance(profile(),w)}
  const totalWallets=()=>(profile()?.wallets||[]).reduce((n,w)=>n+walletBalance(w),0);
  const spent=(id)=>categoryPeriodSpend(id,'expense',keyMonth(month));
  function sourceId(t){return t&&t.incomeSourceId||t&&t.categoryId||''}
  function directIncomeBalance(p,id){
    return (p?.transactions||[]).reduce((balance,t)=>{
      if(isFuturePlanned(t))return balance;
      if(t.type==='income'&&t.incomeSourceEffect==='receipt'&&sourceId(t)===id)return balance+Number(t.amount||0);
      if(t.type==='transfer'&&t.transferKind==='income-allocation')return balance-(t.sourceBalanceEffects||[]).filter(effect=>effect.categoryId===id).reduce((sum,effect)=>sum+Number(effect.amount||0),0);
      return balance;
    },0);
  }
  function incomeSourceIds(p,id,includeArchived=false){
    const ids=new Set([id]);let changed=true;
    while(changed){changed=false;(p?.categories||[]).forEach(c=>{if(c.type==='income'&&(includeArchived||!c.archived)&&c.parentId&&ids.has(c.parentId)&&!ids.has(c.id)){ids.add(c.id);changed=true}})}
    return ids;
  }
  function incomeSourceAvailable(id){const p=profile();if(!p)return 0;return Array.from(incomeSourceIds(p,id)).reduce((n,categoryId)=>n+directIncomeBalance(p,categoryId),0)}
  function totalIncomeAvailable(){const p=profile();return (p?.categories||[]).filter(c=>c.type==='income'&&!c.archived).reduce((n,c)=>n+directIncomeBalance(p,c.id),0)}
  function sourceBalanceEffects(p,sourceCategoryId,amount,includeArchived=false){
    const source=cat(sourceCategoryId);if(!source||source.type!=='income'||source.archived&&!includeArchived)return null;
    const balances=Array.from(incomeSourceIds(p,sourceCategoryId,includeArchived)).map(id=>({categoryId:id,available:directIncomeBalance(p,id)})).filter(item=>item.available>0);
    if(balances.reduce((n,item)=>n+item.available,0)+1e-8<amount)return null;
    let remaining=amount;const effects=[];
    for(const item of balances){const used=Math.min(item.available,remaining);if(used>0)effects.push({categoryId:item.categoryId,amount:used});remaining-=used;if(remaining<=1e-8)break}
    return remaining<=1e-8?effects:null;
  }
  function assertIncomeBalances(profiles){
    for(const p of profiles||[])for(const c of p.categories||[])if(c.type==='income'&&directIncomeBalance(p,c.id)<-1e-8)throw new Error('Concurrent income allocations exceed the available balance for '+c.name+'. Sync paused to protect the household balance.');
  }
  const monthName=()=>month.toLocaleDateString('en-US',{month:'long',year:'numeric'});
  const initials=(n)=>n.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase();
  const toast=(s)=>{const e=$('#toast');e.textContent=s;e.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.classList.remove('show'),2300)};
  const saveRender=()=>{save();render();};
  function updateAccountUI(message,kind){
    const status=$('#syncStatus');if(!status)return;
    if(message!==undefined){
      const offline=!navigator.onLine||kind==='offline', pending=kind==='pending'||/^(saving|syncing|checking|signing|creating|joining|reviewing|accepting|loading|restoring|inviting|preparing|connecting)/i.test(message);
      const stateName=offline?'offline':kind==='error'?'failed':pending?'pending':'saved';
      const label={saved:'Saved',offline:'Offline',pending:'Pending',failed:'Sync failed'}[stateName];
      status.textContent=label+' · '+message;status.dataset.syncState=stateName;status.className='sync-status '+(stateName==='saved'?'ready':stateName==='failed'?'error':stateName);
      $('.sync-chip strong').textContent=label;$('.sync-chip small').textContent=stateName==='saved'?(householdId?'Changes synced across household devices':'Saved on this device'):stateName==='offline'?'Changes saved on this device · waiting for internet':stateName==='pending'?'Saving changes securely':'Your local copy is safe · retry available';
      $('.sync-dot').dataset.syncState=stateName;
    }
    const form=$('#authForm'),signed=$('#signedInActions'),panel=$('#householdPanel');
    form.hidden=!!cloudUser;signed.hidden=!cloudUser;panel.hidden=!cloudUser;
    if(cloudUser){$('#signedInLabel').textContent='Signed in as '+cloudUser.email;$('#memberDisplayName').value=memberDisplayName||cloudUser.user_metadata?.full_name||cloudUser.email.split('@')[0]}
    else $$('#authForm input,#authForm button').forEach(el=>{el.disabled=!supabaseClient});
    $('#createHouseholdForm').hidden=!cloudUser||!!householdId;
    $('#memberSettingsForm').hidden=!householdId;$('#householdInviteForm').hidden=!householdId;$('#householdMemberList').hidden=!householdId;$('#acceptInviteForm').hidden=!!householdId;
    $('#householdSummary').textContent=householdId?'Shared budget · changes save automatically':'Create a shared household or accept a private invitation.';
    $('#householdMemberCount').textContent=householdId?householdMembers.length+' / 2':'';
    $('#householdMemberList').innerHTML=householdMembers.map(m=>'<div class="household-member"><span class="profile-avatar">'+esc(initials(m.displayName||'Member'))+'</span><span><strong>'+esc(m.displayName||'Member')+'</strong><small>'+esc(m.role==='owner'?'Owner':'Member')+(m.userId===cloudUser?.id?' · You':'')+'</small></span></div>').join('');
    $('#storageFootnote').textContent=householdId?'Changes are saved to the shared household.':cloudUser?'Your local data stays on this device until you create or join a household.':'Saved on this device';
  }
  function createMigrationBackup(label){
    const key=KEY+'-backup-'+new Date().toISOString().replace(/[:.]/g,'-');
    localStorage.setItem(key,JSON.stringify({format:'tally-backup',version:2,label:label||'Automatic migration backup',savedAt:new Date().toISOString(),state:clone(state)}));
    return key;
  }
  function counts(data){const ps=data&&Array.isArray(data.profiles)?data.profiles:[];return {profiles:ps.length,accounts:ps.reduce((n,p)=>n+(p.wallets||[]).length,0),categories:ps.reduce((n,p)=>n+(p.categories||[]).length,0),transactions:ps.reduce((n,p)=>n+(p.transactions||[]).length,0)}}
  function countText(data){const c=counts(data);return c.profiles+' profile'+(c.profiles===1?'':'s')+' · '+c.accounts+' accounts · '+c.categories+' categories · '+c.transactions+' transactions'}
  function setCloudData(profiles,revision){
    clearOutbox();
    state.profiles=clone(profiles||[]);
    if(!state.profiles.some(p=>p.id===state.current))state.current=state.profiles[0]?.id||'';
    householdRevision=Number(revision)||0;syncBaseProfiles=cloudProfiles();syncPaused=false;pendingMutation=null;
    document.body.classList.toggle('dark',state.theme==='dark');localStorage.setItem(KEY,JSON.stringify(state));render();document.body.classList.remove('cloud-hydrating');
  }
  function showCloudReview(remote,conflict){
    pendingCloudReview=remote;syncPaused=true;
    updateAccountUI(conflict?'Sync paused · review the saved copies before continuing.':'Review both saved copies before syncing.',conflict?'error':'ready');
    openModal(conflict?'Review sync conflict':'Review household data','<p class="migration-copy">'+(conflict?'Both devices changed the same item, so sync paused to protect both copies.':'This account has data saved on this device and a shared household copy. Choose after reviewing both.')+' Your local copy is kept until you confirm a choice.</p><div class="migration-compare"><div><strong>This device</strong><small>'+esc(countText({profiles:state.profiles}))+'</small></div><div><strong>Shared household</strong><small>'+esc(countText(remote.state))+'</small></div></div><div class="modal-actions"><button type="button" class="button button-outline" data-cloud-choice="cancel">Review later</button><button type="button" class="button button-primary" data-cloud-choice="shared">Use shared copy &amp; keep device backup</button></div>',false);
    document.body.classList.remove('cloud-hydrating');
  }
  function mergeSnapshots(base,local,remote){
    const audit=new Set(['authorId','authorName','createdAt','updatedBy','updatedByName','updatedAt']);
    function cleanTx(x){const y={};Object.keys(x||{}).filter(k=>!audit.has(k)).forEach(k=>y[k]=x[k]);return y}
    function merge(b,l,r,path){
      const cb=canonical(b),cl=canonical(l),cr=canonical(r);
      if(cl===cb)return clone(r);if(cr===cb)return clone(l);if(cl===cr)return clone(l);
      if(path.endsWith('.balance')&&[b,l,r].every(x=>typeof x==='number'))return b+(l-b)+(r-b);
      if(Array.isArray(l)&&Array.isArray(r)&&l.every(x=>x&&x.id)&&r.every(x=>x&&x.id)){
        const baseItems=Array.isArray(b)?b:[],bm=new Map(baseItems.map(x=>[x.id,x])),lm=new Map(l.map(x=>[x.id,x])),rm=new Map(r.map(x=>[x.id,x]));
        const common=baseItems.map(x=>x.id).filter(id=>lm.has(id)&&rm.has(id)),order=(a)=>a.map(x=>x.id).filter(id=>common.includes(id)).join('|');
        const baseOrder=order(baseItems),localOrder=order(l),remoteOrder=order(r),localReordered=localOrder!==baseOrder,remoteReordered=remoteOrder!==baseOrder;
        if(localReordered&&remoteReordered&&localOrder!==remoteOrder)throw new Error('Two devices reordered the same list differently.');
        const preferred=localReordered?l:r,ids=[...new Set([...preferred.map(x=>x.id),...bm.keys(),...lm.keys(),...rm.keys()])],out=[];
        for(const id of ids){const bv=bm.get(id),lv=lm.get(id),rv=rm.get(id);
          if(lv&&rv&&!bv&&path.endsWith('.transactions')&&canonical(cleanTx(lv))===canonical(cleanTx(rv))){out.push(clone(rv));continue}
          if(lv===undefined||rv===undefined){const present=lv===undefined?rv:lv;if(bv===undefined){if(present!==undefined)out.push(clone(present));continue}if(canonical(present)===canonical(bv))continue;throw new Error('One device removed an item that the other device changed.');}
          out.push(merge(bv,lv,rv,path+'['+id+']'));
        }return out;
      }
      if(l&&r&&typeof l==='object'&&typeof r==='object'&&!Array.isArray(l)&&!Array.isArray(r)){
        const out={};for(const k of new Set([...Object.keys(b||{}),...Object.keys(l),...Object.keys(r)])){
          const bv=b&&Object.prototype.hasOwnProperty.call(b,k)?b[k]:undefined,lv=Object.prototype.hasOwnProperty.call(l,k)?l[k]:undefined,rv=Object.prototype.hasOwnProperty.call(r,k)?r[k]:undefined;
          if(lv===undefined&&rv===undefined)continue;if(lv===undefined||rv===undefined){if(bv===undefined)out[k]=clone(lv===undefined?rv:lv);else if(canonical(lv===undefined?rv:lv)!==canonical(bv))throw new Error('Two devices changed the same setting.');continue;}out[k]=merge(bv,lv,rv,path+'.'+k);
        }return out;
      }
      throw new Error('Two devices changed the same item.');
    }
    const merged=merge(base,local,remote,'profiles');
    for(const bp of base||[]){const lp=(local||[]).find(p=>p.id===bp.id),rp=(remote||[]).find(p=>p.id===bp.id),mp=merged.find(p=>p.id===bp.id);if(!lp||!rp||!mp)continue;
      for(const original of bp.transactions||[]){if(original.balanceEffectsApplied===false)continue;const left=lp.transactions?.find(t=>t.id===original.id),right=rp.transactions?.find(t=>t.id===original.id);if(!left||!right||left.balanceEffectsApplied!==false||right.balanceEffectsApplied!==false||!isFuturePlanned(left)||!isFuturePlanned(right)||canonical(cleanTx(left))!==canonical(cleanTx(right)))continue;
        (mp.wallets||[]).forEach(w=>{w.balance=Number(w.balance||0)+walletTransactionEffect(original,w.id)});
      }
    }
    return merged;
  }
  async function syncToCloud(){
    if(!supabaseClient||!cloudUser||!householdId||syncPaused)return false;
    if(syncing){syncAgain=true;return false}
    if(!navigator.onLine){updateAccountUI('Changes are saved locally and will sync when internet returns.','offline');return false}
    clearTimeout(syncTimer);syncTimer=null;
    if(!pendingMutation&&canonical(state.profiles)===canonical(syncBaseProfiles||[])){updateAccountUI('All household changes are saved.','ready');return true}
    prepareMutation();
    syncing=true;updateAccountUI('Saving household changes…','pending');
    try{
      const sent=clone(pendingMutation);pendingMutation.attempted=true;persistOutbox();
      const result=await rpc('save_household_state',{p_household_id:householdId,p_expected_revision:sent.expected,p_data:{profiles:sent.data},p_mutation_id:sent.id});
      if(result.conflict){
        clearOutbox();
        try{const merged=mergeSnapshots(sent.base||syncBaseProfiles||[],cloudProfiles(),result.data.profiles);assertProfileIntegrity(merged);householdRevision=Number(result.revision);syncBaseProfiles=clone(result.data.profiles);state.profiles=merged;localStorage.setItem(KEY,JSON.stringify(state));render();syncAgain=canonical(merged)!==canonical(result.data.profiles);updateAccountUI('Changes merged with the newer household revision.','ready');}
        catch(_){pendingCloudReview={state:result.data,revision:result.revision};updateAccountUI('The same item changed on both devices. Review the saved copies to resolve it.','error');renderSettings();showCloudReview(pendingCloudReview,true)}
      }else{
        const merged=mergeSnapshots(sent.data,cloudProfiles(),result.data.profiles);assertProfileIntegrity(merged);
        householdRevision=Number(result.revision);syncBaseProfiles=clone(result.data.profiles);state.profiles=merged;clearOutbox();localStorage.setItem(KEY,JSON.stringify(state));
        updateAccountUI('Saved just now · watching for household updates.','ready');
        if(canonical(state.profiles)!==canonical(syncBaseProfiles)){syncAgain=true;render()}
      }
    }catch(error){updateAccountUI('Could not sync. Your local copy and retry request remain saved. '+(error.message||''),navigator.onLine?'error':'offline')}
    finally{syncing=false;if(syncAgain){syncAgain=false;clearTimeout(syncTimer);syncTimer=setTimeout(()=>{syncTimer=null;syncToCloud()},280)}}
  }
  async function watchCloud(){
    if(cloudChannel)await supabaseClient.removeChannel(cloudChannel);
    cloudChannel=supabaseClient.channel('tally-household-'+householdId).on('postgres_changes',{event:'UPDATE',schema:'public',table:'household_state',filter:'household_id=eq.'+householdId},payload=>{
      const row=payload.new;if(!row||!row.data||Number(row.revision)<=householdRevision)return;
      clearTimeout(syncTimer);syncTimer=null;
      try{
        const local=cloudProfiles(),merged=mergeSnapshots(syncBaseProfiles||[],local,row.data.profiles);assertProfileIntegrity(merged);
        householdRevision=Number(row.revision);syncBaseProfiles=clone(row.data.profiles);state.profiles=merged;localStorage.setItem(KEY,JSON.stringify(state));render();
        if(canonical(merged)!==canonical(row.data.profiles)){syncAgain=true;syncToCloud()}else updateAccountUI('Updated from your other device.','ready');
      }catch(_){pendingCloudReview={state:row.data,revision:row.revision};updateAccountUI('Sync paused because this device and another changed the same item. Your local copy is safe.','error');renderSettings();showCloudReview(pendingCloudReview,true)}
    }).on('postgres_changes',{event:'*',schema:'public',table:'household_members',filter:'household_id=eq.'+householdId},()=>{
      rpc('get_my_household',{}).then(data=>{householdMembers=data.members||[];const mine=householdMembers.find(m=>m.userId===cloudUser.id);if(mine)memberDisplayName=mine.displayName;renderSettings()}).catch(()=>{});
    }).subscribe(status=>{
      if(status==='SUBSCRIBED')updateAccountUI('Connected · changes save automatically.','ready');
      else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')updateAccountUI('Cloud saving is available, but live updates disconnected. Check Realtime and network settings.','error');
    });
  }
  async function stopCloudWatch(){if(cloudChannel&&supabaseClient){await supabaseClient.removeChannel(cloudChannel);cloudChannel=null}}
  async function loadHouseholdPayload(data){
    householdId=data.household&&data.household.id||null;householdMembers=data.members||[];
    const mine=householdMembers.find(m=>m.userId===cloudUser.id);memberDisplayName=mine&&mine.displayName||'';
    if(data.preferences){if(data.preferences.theme)state.theme=data.preferences.theme;if(data.preferences.current)state.current=data.preferences.current;if(data.preferences.demoCleanupDone){demoCleanupDone=true;localStorage.setItem(DEMO_CLEANUP_DONE_KEY,'done')}}
    if(!householdId){pendingLegacyData=data.legacyData&&Array.isArray(data.legacyData.profiles)?data.legacyData:null;syncBaseProfiles=null;updateAccountUI('Signed in. Create a household or accept an invitation to enable shared saving.','ready');render();renderSettings();document.body.classList.remove('cloud-hydrating');return}
    const remote={state:data.state||{profiles:[]},revision:Number(data.revision)||0};
    const savedOutbox=outboxKey()&&localStorage.getItem(outboxKey());
    if(savedOutbox){
      try{const queued=JSON.parse(savedOutbox);if(queued&&typeof queued.id==='string'&&Array.isArray(queued.data)&&Array.isArray(queued.base)){pendingMutation=queued;householdRevision=remote.revision;syncBaseProfiles=clone(queued.base);await syncToCloud();if(!syncPaused){await watchCloud();if(!pendingMutation)updateAccountUI('Saved · this device is synced with the household.','ready')}renderSettings();document.body.classList.remove('cloud-hydrating');return}}catch(error){updateAccountUI('Saved changes could not be retried yet. The local copy is preserved. '+(error.message||''),'error');renderSettings();document.body.classList.remove('cloud-hydrating');return}
    }
    if(canonical(state.profiles)!==canonical(remote.state.profiles))showCloudReview(remote);
    else{setCloudData(remote.state.profiles,remote.revision);await watchCloud();updateAccountUI('Connected · changes save automatically.','ready')}
    renderSettings();
  }
  async function hydrateCloud(user){
    cloudUser=user;syncPaused=false;pendingMutation=null;updateAccountUI('Checking your shared household…','pending');
    try{const data=await rpc('get_my_household',{});await loadHouseholdPayload(data)}
    catch(error){updateAccountUI('Your account is signed in, but the household schema could not load. Run supabase/schema.sql, then sign in again. '+(error.message||''),'error');document.body.classList.remove('cloud-hydrating')}
  }
  async function saveMemberSettings(){
    if(!householdId||!supabaseClient||!cloudUser)return;
    const result=await rpc('update_my_member_settings',{p_display_name:memberDisplayName||null,p_preferences:{theme:state.theme,current:state.current,demoCleanupDone}});
    return result;
  }
  async function initializeSupabase(){
    const config=window.TALLY_SUPABASE_CONFIG||{};
    if(!window.supabase||!config.url||!config.publishableKey){updateAccountUI('Supabase is not connected yet. Add the project URL and publishable key in environment settings to enable sync.');document.body.classList.remove('cloud-hydrating');return}
    try{
      supabaseClient=window.supabase.createClient(config.url,config.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
      updateAccountUI('Supabase is ready. Sign in or create an account.','ready');
      supabaseClient.auth.onAuthStateChange((event,session)=>{
        cloudUser=session&&session.user||null;
        if(event==='SIGNED_OUT'){cloudUser=null;householdId=null;householdMembers=[];syncBaseProfiles=null;syncPaused=false;pendingMutation=null;stopCloudWatch();updateAccountUI('Signed out. Your local browser copy remains saved.')}
        else if(cloudUser)updateAccountUI('Signed in. Checking your household…','ready');
        else updateAccountUI('Supabase is ready. Sign in or create an account.','ready');
      });
      const result=await supabaseClient.auth.getSession();if(result.error)throw result.error;
      if(result.data.session)await hydrateCloud(result.data.session.user);
      else document.body.classList.remove('cloud-hydrating');
    }catch(error){supabaseClient=null;updateAccountUI('Supabase setup could not start. Check the project URL and publishable key. '+(error.message||''),'error');document.body.classList.remove('cloud-hydrating')}
  }
  async function signIn(){
    if(!supabaseClient)return;
    const form=$('#authForm');if(!form.reportValidity())return;
    updateAccountUI('Signing in securely…');
    try{const result=await supabaseClient.auth.signInWithPassword({email:$('#authEmail').value.trim(),password:$('#authPassword').value});if(result.error)throw result.error;$('#authPassword').value='';await hydrateCloud(result.data.user);toast('Signed in')}
    catch(error){updateAccountUI('Sign-in failed. '+(error.message||'Check your email and password.'),'error')}
  }
  async function signUp(){
    if(!supabaseClient)return;
    const form=$('#authForm');if(!form.reportValidity())return;
    updateAccountUI('Creating your account…');
    try{
      const result=await supabaseClient.auth.signUp({email:$('#authEmail').value.trim(),password:$('#authPassword').value,options:{emailRedirectTo:new URL('./',window.location.href).href,data:{full_name:$('#authName').value.trim()}}});
      if(result.error)throw result.error;$('#authPassword').value='';
      if(result.data.session){await hydrateCloud(result.data.user);toast('Account created')}
      else updateAccountUI('Check your email to confirm your account, then sign in.','ready');
    }catch(error){updateAccountUI('Account creation failed. '+(error.message||''),'error')}
  }
  function dataDownload(filename,body,type){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([body],{type}));a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
  const spreadsheetSafe=(value)=>{if(typeof value==='number')return value;const s=String(value??'');return /^[\s]*[=+\-@]/.test(s)?"'"+s:s};
  function backupStateSnapshot(){
    const snapshot=clone(state),now=new Date();
    snapshot.profiles.forEach(p=>{
      const log=Array.isArray(p.deletionLog)?p.deletionLog:[],keys=new Set(log.map(x=>x.kind+':'+x.id));
      p.trash=trashFor(p).filter(entry=>{
        if(new Date(entry.purgeAt).getTime()>now.getTime())return true;
        (entry.items||[]).forEach(row=>{const key=row.kind+':'+row.item?.id;if(row.item?.id&&!keys.has(key)){log.push({id:row.item.id,kind:row.kind,profileId:p.id,deletedAt:entry.deletedAt,purgedAt:now.toISOString()});keys.add(key)}});
        return false;
      });p.deletionLog=log;
      delete p.restoreClaims;
    });
    return snapshot;
  }
  function backupObject(source){return {format:'tally-backup',version:5,exportedAt:new Date().toISOString(),household:source==='shared'&&householdId?{id:householdId,members:householdMembers.map(m=>({displayName:m.displayName,role:m.role}))}:null,state:backupStateSnapshot()}}
  async function downloadJsonBackup(){
    try{await refreshLatestForExport()}catch(error){updateAccountUI('Could not refresh cloud data. The local saved copy is available in this backup. '+(error.message||''),'error')}
    dataDownload('cocoin-backup-'+date()+'.json',JSON.stringify(backupObject('shared'),null,2),'application/json');toast('Complete JSON backup downloaded');
  }
  function beginCreateHousehold(name){
    pendingHouseholdName=String(name||'Household').trim()||'Household';
    const local=state,legacy=pendingLegacyData;
    openModal('Review data before sharing','<p class="migration-copy">Creating this household will make the selected copy available to its invited member. A separate local JSON backup is saved automatically before upload.</p><div class="migration-compare"><div><strong>This device</strong><small>'+esc(countText(local))+'</small><button class="button button-outline" type="button" data-create-source="local">Share this device’s data</button></div>'+(legacy?'<div><strong>Earlier cloud copy</strong><small>'+esc(countText(legacy))+'</small><button class="button button-outline" type="button" data-create-source="legacy">Share earlier cloud data</button></div>':'')+'</div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button></div>',true);
  }
  async function createHouseholdWith(data){
    updateAccountUI('Creating household securely…');
    try{
      createMigrationBackup('Before creating household');
      await rpc('create_household',{p_name:pendingHouseholdName,p_initial_data:{profiles:clone(data.profiles||[])}});
      const result=await rpc('get_my_household',{});householdId=result.household.id;householdMembers=result.members||[];memberDisplayName=householdMembers.find(m=>m.userId===cloudUser.id)?.displayName||'';setCloudData(result.state.profiles,result.revision);await saveMemberSettings();await watchCloud();await syncToCloud();
      renderSettings();toast('Household created');
    }catch(error){updateAccountUI('Could not create household. Your local data remains saved. '+(error.message||''),'error')}
  }
  async function makeHouseholdInvite(email){
    updateAccountUI('Creating a private, email-bound invite…');
    try{const code=await rpc('create_household_invite',{p_invited_email:email});openModal('Share secure invitation','<p class="migration-copy">This one-use code is bound to <strong>'+esc(email)+'</strong> and expires in seven days. Send it privately to that person. They must create or sign in to an account with the same email.</p><div class="invite-code" id="inviteCodeValue">'+esc(code)+'</div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Done</button><button type="button" class="button button-primary" data-copy-invite>Copy code</button></div>',false);updateAccountUI('Invitation created. Only the invited email can accept it.','ready')}
    catch(error){updateAccountUI('Could not create invitation. '+(error.message||''),'error')}
  }
  async function acceptInvite(code){
    updateAccountUI('Checking invitation…');
    try{
      const preview=await rpc('preview_household_invite',{p_code:code});
      pendingRestore=null;
      openModal('Review invitation','<p class="migration-copy">You will join <strong>'+esc(preview.householdName)+'</strong> as a separate member. Your existing local copy will be saved as a JSON backup before the shared copy is loaded.</p><div class="migration-compare"><div><strong>This device</strong><small>'+esc(countText(state))+'</small></div><div><strong>Shared household</strong><small>'+esc(countText(preview.state))+'</small></div></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button type="button" class="button button-primary" data-accept-invite="'+esc(code)+'">Join and keep local backup</button></div>',false);
    }catch(error){updateAccountUI('Invitation could not be verified. Check the code, email address, and expiry. '+(error.message||''),'error')}
  }
  async function finishAcceptInvite(code){
    updateAccountUI('Joining shared household…');
    try{createMigrationBackup('Before joining household');await rpc('accept_household_invite',{p_code:code});const data=await rpc('get_my_household',{});householdId=data.household.id;householdMembers=data.members||[];memberDisplayName=householdMembers.find(m=>m.userId===cloudUser.id)?.displayName||'';setCloudData(data.state.profiles,data.revision);await watchCloud();await saveMemberSettings();closeModal();renderSettings();toast('Joined shared household')}
    catch(error){updateAccountUI('Could not join household. Your local data remains saved. '+(error.message||''),'error')}
  }
  function openStatisticsExport(){
    const from=dateOffset(0,1),to=date();
    const scopes=['<option value="household">Combined household</option>'].concat(householdMembers.map(m=>'<option value="'+esc(m.userId)+'">'+esc(m.displayName||'Member')+'</option>')).join('');
    openModal('Export Statistics','<form id="statisticsExportForm"><div class="form-field"><label for="exportRangeMode">Period</label><select id="exportRangeMode" name="rangeMode"><option value="range">Selected date range</option><option value="all">Entire history</option></select></div><div class="form-grid"><div class="form-field"><label for="exportFrom">From</label><input id="exportFrom" name="from" type="date" value="'+from+'" required></div><div class="form-field"><label for="exportTo">To</label><input id="exportTo" name="to" type="date" value="'+to+'" required></div><div class="form-field full"><label for="exportScope">Include</label><select id="exportScope" name="scope">'+(householdId?scopes:'<option value="local">Current profile</option>')+'</select></div></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button type="submit" class="button button-outline" name="format" value="csv">Export CSV</button><button type="button" class="button button-primary" data-export-format="excel">Export .xlsx</button></div></form>',false);
    $('#exportRangeMode').addEventListener('change',e=>{$('#exportFrom').disabled=e.target.value==='all';$('#exportTo').disabled=e.target.value==='all'});
  }
  async function refreshLatestForExport(){
    if(!householdId||!cloudUser||!supabaseClient||!navigator.onLine)return;
    if(pendingMutation||canonical(state.profiles)!==canonical(syncBaseProfiles||[]))await syncToCloud();
    if(syncPaused)throw new Error('Resolve the household sync review before exporting shared data.');
    const latest=await rpc('get_my_household',{}),revision=Number(latest.revision)||0;
    if(revision>householdRevision){
      const merged=mergeSnapshots(syncBaseProfiles||[],cloudProfiles(),latest.state?.profiles||[]);assertProfileIntegrity(merged);
      householdRevision=revision;syncBaseProfiles=clone(latest.state?.profiles||[]);state.profiles=merged;localStorage.setItem(KEY,JSON.stringify(state));render();
      if(canonical(merged)!==canonical(syncBaseProfiles))await syncToCloud();
    }
  }
  async function exportStatistics(from,to,scope,format,entire){
    try{await refreshLatestForExport()}catch(error){updateAccountUI('Could not refresh the latest household copy. The local saved copy is still available. '+(error.message||''),'error')}
    let profiles=state.profiles.slice();if(!householdId||scope==='local')profiles=profile()?[profile()]:[];
    const records=profiles.flatMap(p=>(p.transactions||[]).map(t=>({p,t}))).filter(x=>(entire||x.t.date>=from&&x.t.date<=to)&&(scope==='household'||scope==='local'||x.t.authorId===scope));
    if(entire){const dates=records.map(x=>x.t.date).filter(Boolean).sort();from=dates[0]||'all';to=dates[dates.length-1]||'history'}
    const rows=[['date','type','flow','status','description','profile','category','subcategory','account','to_account','reserve','reserve_amount','currency','amount','author','created_at']];
    records.sort((a,b)=>a.t.date.localeCompare(b.t.date)).forEach(({p,t})=>rows.push([t.date,t.type,t.incomeSourceEffect==='receipt'?'income-receipt':t.transferKind==='income-allocation'?'income-allocation':t.type==='transfer'?'account-transfer':t.type,isFuturePlanned(t)?'Planned':'Actual',t.name||'',p.name||'',(p.categories||[]).find(c=>c.id===t.categoryId)?.name||t.categoryName||'',(p.categories||[]).find(c=>c.id===t.subcategoryId)?.name||t.subcategoryName||'',(p.wallets||[]).find(w=>w.id===t.walletId)?.name||t.walletName||'',(p.wallets||[]).find(w=>w.id===t.toWalletId)?.name||t.toWalletName||'',reserveNameForTransaction(p,t),reserveFundedAmount(t),p.currency||'KZT',t.amount,t.authorName||'',t.createdAt||'']));
    const budgetExportRows=[];
    if(scope==='household'||scope==='local')profiles.forEach(p=>(p.categories||[]).filter(c=>c.type==='expense').forEach(c=>{
      const parent=(p.categories||[]).find(x=>x.id===c.parentId),subcategory=!!parent;
      const defaultSetting=budgetSetting(c.budget,'default');if(defaultSetting.configured)budgetExportRows.push(['Legacy default','budget','category-limit','Default',c.name,p.name||'',parent?.name||'',subcategory?c.name:'','','',p.currency||'KZT',defaultSetting.amount,'','']);
      Object.entries(c.monthlyBudgets||{}).forEach(([period,limit])=>{if(entire||!from||!to||period>=from.slice(0,7)&&period<=to.slice(0,7))budgetExportRows.push([period,'budget','category-limit',budgetSetting(limit,'month').configured?'Saved':'Unlimited snapshot',c.name,p.name||'',parent?.name||'',subcategory?c.name:'','','',p.currency||'KZT',budgetSetting(limit,'month').configured?Number(limit):'','',''])});
    }));
    const budgetHistoryRows=[];
    if(scope==='household'||scope==='local')profiles.forEach(p=>{
      const months=new Set([...(p.transactions||[]).filter(t=>t.type==='expense'&&!t.archived).map(t=>t.date?.slice(0,7)),...(p.categories||[]).flatMap(c=>[...Object.keys(c.monthlyBudgets||{}),...Object.keys(c.budgetDefaultHistory||{}).filter(period=>period!=='0000-01')]),...(p.budgetMoves||[]).filter(move=>move.kind==='move').map(move=>move.month)].filter(Boolean));
      [...months].filter(period=>entire||!from||!to||period>=String(from).slice(0,7)&&period<=String(to).slice(0,7)).sort().forEach(period=>(p.categories||[]).filter(c=>c.type==='expense').forEach(c=>{
        const original=c.parentId?categoryBudgetSetting(c,period):categoryBaseBudgetTreeSetting(p,c.id,period),adjusted=categoryEffectiveLimitSetting(p,c,period),scopes=categoryBudgetScopes(p,c.id,period),actual=adjusted.configured?scopes.reduce((sum,scope)=>sum+scope.spent,0):categoryPeriodSpendFor(p,c.id,'expense',period),over=adjusted.configured?Math.max(0,actual-adjusted.amount):0,remaining=adjusted.configured?Math.max(0,adjusted.amount-actual):'';
        if(original.configured||adjusted.configured||actual)budgetHistoryRows.push([p.name||'',c.name||'',(p.categories||[]).find(parent=>parent.id===c.parentId)?.name||'',period,p.currency||'KZT',original.configured?'Yes':'No',original.configured?original.amount:'',adjusted.configured?'Yes':'No',adjusted.configured?adjusted.amount:'',actual,over,remaining]);
      }));
    });
    const recordsInScope=(p,item)=>scope==='household'||scope==='local'||item.authorId===scope;
    const selectedBudgetProfiles=profiles.filter(p=>scope==='household'||scope==='local'||(p.transactions||[]).some(t=>t.authorId===scope)||(p.budgetMoves||[]).some(x=>x.authorId===scope)||(p.wallets||[]).some(w=>(w.reserveEvents||[]).some(x=>x.authorId===scope)));
    const redistributionRecords=selectedBudgetProfiles.flatMap(p=>(p.budgetMoves||[]).filter(move=>(entire||move.month>=String(from).slice(0,7)&&move.month<=String(to).slice(0,7))&&recordsInScope(p,move)).map(move=>({p,move})));
    const reserveRecords=selectedBudgetProfiles.flatMap(p=>(p.wallets||[]).flatMap(w=>(w.reserves||[]).map(reserve=>({p,w,reserve})).filter(({reserve})=>scope==='household'||scope==='local'||reserve.createdById===scope||(p.transactions||[]).some(t=>t.reserveId===reserve.id&&t.authorId===scope)||(w.reserveEvents||[]).some(event=>event.reserveId===reserve.id&&event.authorId===scope))));
    const totals=new Map();records.forEach(({p,t})=>{const cur=p.currency||'KZT',v=totals.get(cur)||{income:0,expenses:0,transfers:0,plannedIncome:0,plannedExpenses:0,plannedTransfers:0};const key=isFuturePlanned(t)?t.type==='income'?'plannedIncome':t.type==='expense'?'plannedExpenses':'plannedTransfers':t.type==='income'?'income':t.type==='expense'?'expenses':'transfers';if(t.type==='income'||t.type==='expense'||t.type==='transfer')v[key]+=Number(t.amount||0);totals.set(cur,v)});
    const scopeName=scope==='household'?'Combined household':scope==='local'?'Current profile':householdMembers.find(m=>m.userId===scope)?.displayName||'Member';
    const summary=[['period',entire?'Entire history':from+' to '+to],['scope',scopeName],...Array.from(totals,([cur,v])=>[['income · '+cur,v.income],['expenses · '+cur,v.expenses],['transfers · '+cur,v.transfers],['net · '+cur,v.income-v.expenses],['planned income · '+cur,v.plannedIncome],['planned expenses · '+cur,v.plannedExpenses],['planned transfers · '+cur,v.plannedTransfers]]).flat(),['transactions',records.length]];
    const reserveActivity=selectedBudgetProfiles.flatMap(p=>(p.wallets||[]).flatMap(w=>[
      ...(w.reserveEvents||[]).filter(event=>(entire||event.date>=from&&event.date<=to)&&(scope==='household'||scope==='local'||event.authorId===scope)).map(event=>({p,w,event,reserve:reserveById(w,event.reserveId),date:event.date,kind:event.kind==='add'?'Add reserved money':'Release reserved money',amount:Number(event.amount||0),comment:event.comment||'',author:event.authorName||''})),
      ...(p.transactions||[]).filter(t=>t.type==='expense'&&t.reserveId&&(entire||t.date>=from&&t.date<=to)&&(scope==='household'||scope==='local'||t.authorId===scope)).map(t=>({p,w,event:t,reserve:reserveById(w,t.reserveId),date:t.date,kind:'Spend reserved money',amount:reserveFundedAmount(t),comment:t.name||'',author:t.authorName||''}))
    ]));
    if(format==='excel'){
      if(!window.ExcelJS)throw new Error('The Excel workbook library did not load.');
      const workbook=new ExcelJS.Workbook();workbook.creator='CoCoin';workbook.created=new Date();workbook.modified=new Date();
      const addSheet=(name,headers,body)=>{const sheet=workbook.addWorksheet(name);sheet.addRow(headers);body.forEach(row=>sheet.addRow(row));sheet.views=[{state:'frozen',ySplit:1}];sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:Math.max(1,headers.length)}};sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF367455'}};sheet.columns=headers.map((h,i)=>({width:Math.min(34,Math.max(12,String(h).length+3,...body.slice(0,80).map(r=>String(r[i]??'').length+2)))}));return sheet};
      const names=(p,id)=>p.categories?.find(c=>c.id===id)?.name||'',walletName=(p,id)=>p.wallets?.find(w=>w.id===id)?.name||'';
      const selectedTransactions=records.map(({p,t})=>({p,t}));
      addSheet('Transactions',['Date','Type','Flow','Status','Description','Profile','Category','Subcategory','Account','To account','Reserve','Reserve amount','Currency','Amount','Author','Created at','Last edited by','Last edited at'],selectedTransactions.map(({p,t})=>[t.date,t.type,t.incomeSourceEffect==='receipt'?'income receipt':t.transferKind==='income-allocation'?'income allocation':t.type==='transfer'?'account transfer':t.type,isFuturePlanned(t)?'Planned':'Actual',t.name||'',p.name||'',names(p,t.categoryId)||t.categoryName||'',names(p,t.subcategoryId)||t.subcategoryName||'',walletName(p,t.walletId)||t.walletName||'',walletName(p,t.toWalletId)||t.toWalletName||'',reserveNameForTransaction(p,t),reserveFundedAmount(t),p.currency||'KZT',Number(t.amount||0),t.authorName||'',t.createdAt||'',t.updatedByName||'',t.updatedAt||'']));
      addSheet('Accounts',['Profile','Account','Icon','Color','Balance','Currency','Archived'],profiles.flatMap(p=>(p.wallets||[]).map(w=>[p.name||'',w.name||'',w.icon||'',w.color||'',effectiveWalletBalance(p,w),p.currency||'KZT',!!w.archived])));
      addSheet('Categories',['Profile','Category','Type','Parent','Icon','Color','Default limit configured','Default monthly budget','Default budget history','Monthly budget overrides','Archived'],profiles.flatMap(p=>(p.categories||[]).map(c=>[p.name||'',c.name||'',c.type||'',names(p,c.parentId)||'',c.icon||'',c.color||'',budgetSetting(c.budget,'default').configured,budgetSetting(c.budget,'default').configured?Number(c.budget):'',JSON.stringify(c.budgetDefaultHistory||{}),JSON.stringify(c.monthlyBudgets||{}),!!c.archived])));
      addSheet('Income',['Date','Status','Description','Profile','Income source','Subcategory','Account','Currency','Amount','Author'],selectedTransactions.filter(({t})=>t.type==='income').map(({p,t})=>[t.date,isFuturePlanned(t)?'Planned':'Actual',t.name||'',p.name||'',names(p,t.categoryId)||t.categoryName||'',names(p,t.subcategoryId)||t.subcategoryName||'',walletName(p,t.walletId)||t.walletName||'',p.currency||'KZT',Number(t.amount||0),t.authorName||'']));
      addSheet('Expenses',['Date','Status','Description','Profile','Category','Subcategory','Account','Reserve','Reserve funded amount','Currency','Amount','Author'],selectedTransactions.filter(({t})=>t.type==='expense').map(({p,t})=>[t.date,isFuturePlanned(t)?'Planned':'Actual',t.name||'',p.name||'',names(p,t.categoryId)||t.categoryName||'',names(p,t.subcategoryId)||t.subcategoryName||'',walletName(p,t.walletId)||t.walletName||'',reserveNameForTransaction(p,t),reserveFundedAmount(t),p.currency||'KZT',Number(t.amount||0),t.authorName||'']));
      addSheet('Budgets',['Profile','Category','Parent category','Period','Limit type','Currency','Original limit configured','Original limit','Adjusted limit configured','Adjusted limit after moves','Archived'],profiles.flatMap(p=>(p.categories||[]).filter(c=>c.type==='expense').flatMap(c=>{
        const records=[],defaultSetting=budgetSetting(c.budget,'default'),defaultAdjusted=effectiveCategoryBudgetSetting(p,c.id,'default');if(defaultSetting.configured)records.push([p.name||'',c.name||'',names(p,c.parentId)||'','Legacy default','Default',p.currency||'KZT',true,defaultSetting.amount,defaultAdjusted.configured,defaultAdjusted.configured?defaultAdjusted.amount:'',!!c.archived]);
        Object.entries(c.monthlyBudgets||{}).forEach(([period,limit])=>{const original=budgetSetting(limit,'month'),adjusted=effectiveCategoryBudgetSetting(p,c.id,period);records.push([p.name||'',c.name||'',names(p,c.parentId)||'',period,original.configured?'Monthly override':'Unlimited snapshot',p.currency||'KZT',original.configured,original.configured?original.amount:'',adjusted.configured,adjusted.configured?adjusted.amount:'',!!c.archived])});return records;
      })));
      addSheet('Budget history',['Profile','Category','Parent category','Month','Currency','Original limit configured','Original budget','Adjusted limit configured','Adjusted budget','Actual spending','Overspending','Remaining'],budgetHistoryRows);
      addSheet('Budget redistribution',['Profile','Month','Action','From category or reserve','To category','Amount','Comment','Status','Replaces move','Author','Recorded at'],redistributionRecords.flatMap(({p,move})=>{
        const moves=(p.budgetMoves||[]).filter(x=>x.kind==='move'),target=moves.find(x=>x.id===move.targetId),current=move.kind==='move';
        if(current)return [[p.name||'',move.month,'Move',budgetMoveSourceLabel(p,move),names(p,move.toCategoryId),Number(move.amount||0),move.comment||'',budgetMoveStatus(p,move.id),move.editOf||'',move.authorName||'',move.createdAt||'']];
        return [[p.name||'',target?.month||move.month||'',move.kind==='undo'?'Undo':'Restore',budgetMoveSourceLabel(p,target),names(p,target?.toCategoryId),Number(target?.amount||0),move.comment||target?.comment||'',move.kind==='undo'?'Undone':'Restored',target?.id||'',move.authorName||'',move.createdAt||'']];
      }));
      addSheet('Reserves',['Profile','Account','Reserve','Currency','Account total','Reserved total','Available account money','Reserve balance','Created by','Created at'],reserveRecords.map(({p,w,reserve})=>[p.name||'',w.name||'',reserve.name||'Reserve',p.currency||'KZT',effectiveWalletBalance(p,w),walletReservedTotal(p,w),walletAvailable(p,w),reserveBalance(p,w,reserve),reserve.createdByName||'',reserve.createdAt||'']));
      addSheet('Reserve Activity',['Profile','Date','Account','Reserve','Action','Amount','Currency','Comment','Author','Created at'],reserveActivity.map(x=>[x.p.name||'',x.date||'',x.w.name||'',x.reserve?.name||'',x.kind,x.amount,x.p.currency||'KZT',x.comment,x.author,x.event.createdAt||'']));
      addSheet('Debts',['Profile','Name','Direction','Remaining amount','Note'],profiles.flatMap(p=>(p.debts||[]).map(d=>[p.name||'',d.name||'',d.direction||'',Number(d.amount||0),d.note||''])));
      const recoverableTrash=profiles.flatMap(p=>trashFor(p).filter(entry=>new Date(entry.purgeAt).getTime()>Date.now()&&(scope==='household'||scope==='local'||entry.deletedById===scope)).map(entry=>({p,entry})));
      addSheet('Deleted items',['Type','Profile','Deleted item','Related records','Affected transactions','Deleted at','Deleted by','Recoverable until','Deleted record contents'],recoverableTrash.map(({p,entry})=>[entry.kind||'',p.name||'',spreadsheetSafe(entry.label||''),(entry.items||[]).map(x=>(x.kind||'')+': '+(x.item?.name||x.item?.categoryName||x.item?.date||'Transaction')).join('; '),Number(entry.affectedTransactions||0),entry.deletedAt||'',entry.deletedByName||'',entry.purgeAt||'',JSON.stringify(entry.items||[])]));
      const months=new Map();selectedTransactions.forEach(({p,t})=>{if(!t.date)return;const key=(p.id||p.name)+'|'+p.currency+'|'+t.date.slice(0,7),row=months.get(key)||{profile:p.name||'',currency:p.currency||'KZT',month:t.date.slice(0,7),income:0,expenses:0,transfers:0,plannedIncome:0,plannedExpenses:0,plannedTransfers:0,count:0};const planned=isFuturePlanned(t),field=planned?t.type==='income'?'plannedIncome':t.type==='expense'?'plannedExpenses':'plannedTransfers':t.type==='income'?'income':t.type==='expense'?'expenses':'transfers';if(['income','expense','transfer'].includes(t.type))row[field]+=Number(t.amount||0);row.count++;months.set(key,row)});
      addSheet('Monthly Statistics',['Profile','Currency','Month','Income','Expenses','Net','Transfers','Transactions','Planned Income','Planned Expenses','Planned Transfers'],Array.from(months.values()).sort((a,b)=>a.month.localeCompare(b.month)).map(m=>[m.profile,m.currency,m.month,m.income,m.expenses,m.income-m.expenses,m.transfers,m.count,m.plannedIncome,m.plannedExpenses,m.plannedTransfers]));
      const buffer=await workbook.xlsx.writeBuffer();dataDownload('cocoin-statistics-'+(entire?'all-history':from+'-to-'+to)+'.xlsx',buffer,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }else{
      const budgetMovesCsv=[['profile','month','action','from_category_or_reserve','to_category','amount','comment','status','replaces_move','author','recorded_at'],...redistributionRecords.map(({p,move})=>{const target=(p.budgetMoves||[]).find(x=>x.id===move.targetId);return move.kind==='move'?[p.name||'',move.month,'Move',budgetMoveSourceLabel(p,move),(p.categories||[]).find(c=>c.id===move.toCategoryId)?.name||'',move.amount,move.comment||'',budgetMoveStatus(p,move.id),move.editOf||'',move.authorName||'',move.createdAt||'']:[p.name||'',target?.month||move.month||'',move.kind==='undo'?'Undo':'Restore',budgetMoveSourceLabel(p,target),(p.categories||[]).find(c=>c.id===target?.toCategoryId)?.name||'',target?.amount||0,move.comment||target?.comment||'',move.kind==='undo'?'Undone':'Restored',target?.id||'',move.authorName||'',move.createdAt||'']})];
      const reservesCsv=[['profile','account','reserve','currency','account_total','reserved_total','available_account_money','reserve_balance','created_by','created_at'],...reserveRecords.map(({p,w,reserve})=>[p.name||'',w.name||'',reserve.name||'Reserve',p.currency||'KZT',effectiveWalletBalance(p,w),walletReservedTotal(p,w),walletAvailable(p,w),reserveBalance(p,w,reserve),reserve.createdByName||'',reserve.createdAt||''])];
      const reserveActivityCsv=[['profile','date','account','reserve','action','amount','currency','comment','author','created_at'],...reserveActivity.map(x=>[x.p.name||'',x.date||'',x.w.name||'',x.reserve?.name||'',x.kind,x.amount,x.p.currency||'KZT',x.comment,x.author,x.event.createdAt||''])];
      const budgetHistoryCsv=[['profile','category','parent_category','month','currency','original_limit_configured','original_budget','adjusted_limit_configured','adjusted_budget','actual_spending','overspending','remaining'],...budgetHistoryRows];
      const csv=[...summary,...rows,...(budgetExportRows.length?[['monthly budgets','','','','','','','','','','','','','',''],...budgetExportRows]:[]),...budgetHistoryCsv,...budgetMovesCsv,...reservesCsv,...reserveActivityCsv].map(r=>r.map(v=>'"'+String(spreadsheetSafe(v)).replace(/"/g,'""')+'"').join(',')).join('\r\n');dataDownload('cocoin-statistics-'+from+'-to-'+to+'.csv','\ufeff'+csv,'text/csv;charset=utf-8')}
    closeModal();toast(format==='excel'?'Excel workbook downloaded':'CSV downloaded');
  }
  function validateBackupState(incoming){
    if(!incoming||typeof incoming!=='object'||Array.isArray(incoming)||!Array.isArray(incoming.profiles))throw new Error('The backup does not contain a profiles list.');
    if(incoming.theme!==undefined&&!['light','dark'].includes(incoming.theme))throw new Error('The backup theme is invalid.');
    const profileIds=new Set(),globalTransactionIds=new Set(),globalDeletedIds=new Set();
    incoming.profiles.forEach((p,i)=>{
      if(!p||typeof p!=='object'||typeof p.id!=='string'||!p.id||typeof p.name!=='string'||!p.name.trim())throw new Error('Profile '+(i+1)+' is missing its id or name.');
      if(profileIds.has(p.id))throw new Error('Profile ids must be unique.');profileIds.add(p.id);
      for(const key of ['wallets','categories','transactions','debts','trash','deletionLog','budgetMoves'])if(p[key]!==undefined&&!Array.isArray(p[key]))throw new Error('Profile '+p.name+' has an invalid '+key+' list.');
      p.wallets=p.wallets||[];p.categories=p.categories||[];p.transactions=p.transactions||[];p.debts=p.debts||[];p.trash=p.trash||[];p.deletionLog=p.deletionLog||[];p.budgetMoves=p.budgetMoves||[];
      const checkUnique=(items,label)=>{const ids=new Set();items.forEach(item=>{if(!item||typeof item.id!=='string'||!item.id||ids.has(item.id))throw new Error(label+' ids must be present and unique.');ids.add(item.id)})};
      checkUnique(p.wallets,'Account');checkUnique(p.categories,'Category');checkUnique(p.debts,'Debt');checkUnique(p.budgetMoves,'Budget move or history item');
      p.wallets.forEach(w=>{if(typeof w.name!=='string'||!w.name.trim()||!Number.isFinite(Number(w.balance)))throw new Error('An account name or balance is invalid.');w.balance=Number(w.balance);for(const key of ['reserves','reserveEvents'])if(w[key]!==undefined&&!Array.isArray(w[key]))throw new Error('An account reserve list is invalid.');w.reserves=w.reserves||[];w.reserveEvents=w.reserveEvents||[];checkUnique(w.reserves,'Reserve');checkUnique(w.reserveEvents,'Reserve event');w.reserves.forEach(r=>{if(typeof r.name!=='string'||!r.name.trim())throw new Error('A reserve name is invalid.')});w.reserveEvents.forEach(event=>{if(!['add','release'].includes(event.kind)||!w.reserves.some(r=>r.id===event.reserveId)||!Number.isFinite(Number(event.amount))||Number(event.amount)<=0||!/^\d{4}-\d{2}-\d{2}$/.test(event.date||''))throw new Error('A reserve event is invalid.');event.amount=Number(event.amount)})});
      p.categories.forEach(c=>{
        if(typeof c.name!=='string'||!c.name.trim()||!['income','expense'].includes(c.type))throw new Error('A category name or type is invalid.');
        if(c.budget!==undefined&&c.budget!==null&&(!Number.isFinite(Number(c.budget))||Number(c.budget)<0))throw new Error('A category budget must be zero or greater.');
        if(c.budget!==undefined&&c.budget!==null)c.budget=Number(c.budget);
        if(c.monthlyBudgets!==undefined){if(!c.monthlyBudgets||typeof c.monthlyBudgets!=='object'||Array.isArray(c.monthlyBudgets))throw new Error('A category monthly budget list is invalid.');Object.entries(c.monthlyBudgets).forEach(([period,limit])=>{if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||(limit!==null&&(!Number.isFinite(Number(limit))||Number(limit)<0)))throw new Error('A monthly category limit is invalid.');if(limit!==null)c.monthlyBudgets[period]=Number(limit)})}
        if(c.budgetDefaultHistory!==undefined){if(!c.budgetDefaultHistory||typeof c.budgetDefaultHistory!=='object'||Array.isArray(c.budgetDefaultHistory))throw new Error('A default budget history is invalid.');Object.entries(c.budgetDefaultHistory).forEach(([period,limit])=>{if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||(limit!==null&&(!Number.isFinite(Number(limit))||Number(limit)<0)))throw new Error('A default budget history entry is invalid.');if(limit!==null)c.budgetDefaultHistory[period]=Number(limit)})}
      });
      p.transactions.forEach(t=>{
        if(!t||typeof t.id!=='string'||!t.id||globalTransactionIds.has(t.id))throw new Error('Transaction ids must be present and unique.');globalTransactionIds.add(t.id);
        const parsedDate=typeof t.date==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(t.date)?new Date(t.date+'T00:00:00Z'):null;
        if(!['income','expense','transfer'].includes(t.type)||!Number.isFinite(Number(t.amount))||Number(t.amount)<=0||!parsedDate||Number.isNaN(parsedDate.valueOf())||parsedDate.toISOString().slice(0,10)!==t.date||(t.subcategoryId!==undefined&&typeof t.subcategoryId!=='string'))throw new Error('A transaction type, date, or amount is invalid.');
        t.amount=Number(t.amount);
        if(t.reserveId&&(!p.wallets.some(w=>w.id===t.walletId&&(w.reserves||[]).some(r=>r.id===t.reserveId))||t.type!=='expense'))throw new Error('A reserve expense must reference an active account reserve.');
        if(t.reserveAmount!==undefined&&(!t.reserveId||t.type!=='expense'||!Number.isFinite(Number(t.reserveAmount))||Number(t.reserveAmount)<0||Number(t.reserveAmount)>Number(t.amount)+1e-8))throw new Error('A reserve-funded amount must be between zero and its expense total.');
        if(t.reserveId&&t.reserveAmount!==undefined&&Number(t.reserveAmount)<=0)throw new Error('A reserve-funded expense must use a positive amount.');
        if(t.incomeSourceEffect!==undefined&&(t.type!=='income'||t.incomeSourceEffect!=='receipt'||typeof t.incomeSourceId!=='string'||!t.incomeSourceId))throw new Error('An income receipt marker is invalid.');
        if(t.transferKind!==undefined){if(t.type!=='transfer'||t.transferKind!=='income-allocation'||typeof t.incomeSourceId!=='string'||!t.incomeSourceId||!Array.isArray(t.sourceBalanceEffects))throw new Error('An income allocation marker is invalid.');let allocated=0;t.sourceBalanceEffects.forEach(effect=>{if(!effect||typeof effect.categoryId!=='string'||!effect.categoryId||!Number.isFinite(Number(effect.amount))||Number(effect.amount)<=0)throw new Error('An income allocation balance effect is invalid.');allocated+=Number(effect.amount)});if(Math.abs(allocated-t.amount)>1e-8)throw new Error('An income allocation must account for its full amount.');}
      });
      checkUnique(p.trash,'Trash entry');
      const activeIds=new Set([...p.wallets,...p.categories,...p.transactions].map(x=>x.id));
      p.trash.forEach(entry=>{
        if(!entry||!['category','account','transaction'].includes(entry.kind)||!Array.isArray(entry.items)||!entry.items.length||!Number.isFinite(new Date(entry.deletedAt).getTime())||!Number.isFinite(new Date(entry.purgeAt).getTime()))throw new Error('A Trash record is incomplete or invalid.');
        if(new Date(entry.purgeAt).getTime()<=Date.now())throw new Error('This backup contains a Trash record past its 30-day recovery period.');
        entry.items.forEach(row=>{
          if(!row||!['category','account','transaction'].includes(row.kind)||!row.item||typeof row.item.id!=='string'||!row.item.id||activeIds.has(row.item.id)||globalDeletedIds.has(row.kind+':'+row.item.id))throw new Error('A deleted record id is missing, duplicated, or still active.');
          globalDeletedIds.add(row.kind+':'+row.item.id);
          if(row.kind==='category'&&(typeof row.item.name!=='string'||!['income','expense'].includes(row.item.type)))throw new Error('A deleted category is invalid.');
          if(row.kind==='account'&&(typeof row.item.name!=='string'||!Number.isFinite(Number(row.item.balance))))throw new Error('A deleted account is invalid.');
          if(row.kind==='transaction'){
            const t=row.item,validDate=typeof t.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(t.date)&&!Number.isNaN(new Date(t.date+'T00:00:00Z').valueOf());
            if(globalTransactionIds.has(t.id)||!['income','expense','transfer'].includes(t.type)||!Number.isFinite(Number(t.amount))||Number(t.amount)<=0||!validDate)throw new Error('A deleted transaction is invalid.');
            globalTransactionIds.add(t.id);
          }
        });
      });
      p.deletionLog.forEach(log=>{if(!log||typeof log.id!=='string'||!log.id||!['category','account','transaction'].includes(log.kind)||!Number.isFinite(new Date(log.purgedAt).getTime()))throw new Error('A deletion log entry is invalid.');if(activeIds.has(log.id)||globalDeletedIds.has(log.kind+':'+log.id))throw new Error('A permanently deleted record is still active or recoverable.');globalDeletedIds.add(log.kind+':'+log.id)});
      p.debts.forEach(d=>{if(typeof d.name!=='string'||!d.name.trim()||!['owed_to_me','owed_by_me'].includes(d.direction)||!Number.isFinite(Number(d.amount))||Number(d.amount)<0)throw new Error('A debt name, direction, or amount is invalid.');d.amount=Number(d.amount)});
      p.budgetMoves.forEach(move=>{if(!['move','undo','restore'].includes(move.kind)||typeof move.id!=='string'||!move.id)throw new Error('A budget redistribution record is invalid.');if(move.kind==='move'){const deleted=p.trash.flatMap(entry=>entry.items||[]),sourceCategory=move.fromCategoryId&&[...p.categories,...deleted.filter(row=>row.kind==='category').map(row=>row.item)].some(c=>c.id===move.fromCategoryId&&c.type==='expense'),sourceWallet=move.fromWalletId&&(p.wallets.find(w=>w.id===move.fromWalletId)||deleted.find(row=>row.kind==='account'&&row.item.id===move.fromWalletId)?.item),sourceReserve=sourceWallet&&move.fromReserveId&&(sourceWallet.reserves||[]).some(r=>r.id===move.fromReserveId),targetCategory=move.toCategoryId&&[...p.categories,...deleted.filter(row=>row.kind==='category').map(row=>row.item)].some(c=>c.id===move.toCategoryId&&c.type==='expense');if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(move.month)||!Number.isFinite(Number(move.amount))||Number(move.amount)<=0||(!sourceCategory&&!sourceReserve)||!targetCategory||(sourceCategory&&move.fromCategoryId===move.toCategoryId))throw new Error('A budget move has an invalid month, amount, or source.');move.amount=Number(move.amount)}else if(typeof move.targetId!=='string'||!p.budgetMoves.some(item=>item.kind==='move'&&item.id===move.targetId))throw new Error('A budget move history event has no matching move.');});
      if(p.currency!==undefined){try{new Intl.NumberFormat('en-US',{style:'currency',currency:p.currency})}catch(_){throw new Error('A profile currency code is invalid.')}}
    });
    if(incoming.current&&profileIds.size&&!profileIds.has(incoming.current))throw new Error('The selected profile is missing from the backup.');
    assertProfileIntegrity(incoming.profiles);
    return incoming;
  }
  function reviewRestore(data){
    const incoming=data&&data.format==='tally-backup'?data.state:data;
    try{if(data?.format&&data.format!=='tally-backup')throw new Error('This is not a CoCoin backup file.');if(Number(data?.version)>5)throw new Error('This backup was created by a newer version of CoCoin.');pendingRestore=clone(validateBackupState(clone(incoming)))}catch(error){toast('Backup not restored: '+(error.message||'invalid file'));return}
    openModal('Review backup restore','<p class="migration-copy">Restoring replaces the data currently open on this device and, when signed in, updates the shared household after confirmation. The current copy is saved as a separate local backup first.</p><div class="migration-compare"><div><strong>Current data</strong><small>'+esc(countText(state))+'</small></div><div><strong>Backup file</strong><small>'+esc(countText(incoming))+'</small></div></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button type="button" class="button button-primary" data-restore-confirm>Restore backup</button></div>',false);
  }
  async function restoreBackup(){if(!pendingRestore)return;createMigrationBackup('Before JSON restore');state=clone(pendingRestore);if(!state.profiles.some(p=>p.id===state.current))state.current=state.profiles[0]?.id||'';pendingRestore=null;document.body.classList.toggle('dark',state.theme==='dark');save();closeModal();render();if(householdId){clearTimeout(syncTimer);syncTimer=null;await syncToCloud()}toast(navigator.onLine?'Backup restored':'Backup restored on this device · sync will resume online')}
  function txRow(t){
    const c=cat(t.categoryId),sub=cat(t.subcategoryId),w=wallet(t.walletId),allocation=t.type==='transfer'&&t.transferKind==='income-allocation';
    const label=t.type==='transfer'?(t.name||(allocation?'Income moved to account':'Wallet transfer')):(t.name||c&&c.name||'Transaction');
    const categoryLabel=(t.categoryName||c&&c.name||'Uncategorized')+(sub?' / '+sub.name:t.subcategoryName?' / '+t.subcategoryName:'');
    const meta=allocation?(t.categoryName||c&&c.name||'Income source')+' → '+(t.walletName||w&&w.name||'Account'):t.type==='transfer'?(t.walletName||w&&w.name||'Wallet')+' → '+(t.toWalletName||wallet(t.toWalletId)&&wallet(t.toWalletId).name||'Wallet'):t.type==='income'&&!t.walletId?categoryLabel:categoryLabel+' · '+(t.walletName||w&&w.name||'Wallet');
    const transactionIcon=sub&&sub.icon||t.subcategoryIcon||t.categoryIcon||c&&c.icon||'⇄';
    const sign=t.type==='income'?'+':t.type==='expense'?'−':'';
    const created=t.authorName?'<small class="transaction-audit">By '+esc(t.authorName)+' · '+esc(new Date(t.createdAt||t.date).toLocaleString([], {dateStyle:'medium',timeStyle:'short'}))+'</small>':'';
    const edited=t.updatedAt&&(t.updatedAt!==t.createdAt||t.updatedBy&&t.updatedBy!==t.authorId)?'<small class="transaction-audit">Edited by '+esc(t.updatedByName||'Household member')+' · '+esc(new Date(t.updatedAt).toLocaleString([], {dateStyle:'medium',timeStyle:'short'}))+'</small>':'';
    const planned=isFuturePlanned(t)?'<span class="planned-badge">Planned</span>':'';
    return '<div class="transaction-row '+(t.archived?'transaction-archived':'')+(isFuturePlanned(t)?' transaction-planned':'')+'" data-transaction-row="'+esc(t.id)+'"><button class="transaction-open" type="button" data-edit-transaction="'+esc(t.id)+'" aria-label="Edit '+esc(label)+'"><span class="transaction-icon">'+esc(transactionIcon)+'</span><span class="transaction-copy"><strong>'+esc(label)+(t.archived?'<span class="archived-tag">Archived</span>':'')+planned+'</strong><small>'+esc(meta)+(t.reserveId?'<span class="reserve-tag"> · Reserve '+esc(reserveNameForTransaction(profile(),t))+'</span>':'')+'</small>'+created+edited+'</span><span class="transaction-amount '+(t.type==='income'?'amount-income':t.type==='transfer'?'amount-transfer':'amount-expense')+'">'+sign+money(t.amount)+'</span></button><span class="transaction-controls"><button class="transaction-date-edit" type="button" data-edit-transaction="'+esc(t.id)+'" aria-label="Edit transaction" title="Edit transaction"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16.5-.7 4.2 4.2-.7L20 7.5 16.5 4 4 16.5zm10.9-10.9 3.5 3.5"/></svg></button>'+(t.archived?'<button class="transaction-restore" type="button" data-restore-transaction="'+esc(t.id)+'" aria-label="Restore transaction">↶</button>':'<button class="transaction-duplicate" type="button" data-duplicate-transaction="'+esc(t.id)+'" aria-label="Duplicate transaction" title="Duplicate transaction"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 8V4h12v12h-4M4 8h12v12H4z"/></svg></button><button class="transaction-trash" type="button" data-delete-transaction="'+esc(t.id)+'" aria-label="Delete transaction" title="Delete"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5"/></svg></button>')+'</span></div>';
  }
  function transactionDayTotal(rows,selection){
    return rows.reduce((sum,t)=>sum+(selection?.kind==='account'?walletTransactionEffect(t,selection.id):t.type==='income'?Number(t.amount||0):t.type==='expense'?-Number(t.amount||0):0),0);
  }
  function transactionListMarkup(list,selection=null,emptyText='No transactions found.'){
    if(!list.length)return '<div class="empty-state">'+esc(emptyText)+'</div>';
    const ordered=list.slice().sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.createdAt||'').localeCompare(a.createdAt||'')),groups=new Map();
    ordered.forEach(t=>{const key=t.date||'undated';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t)});
    return [...groups.entries()].map(([day,rows])=>{
      const total=transactionDayTotal(rows,selection),totalClass=total>0?'day-total-positive':total<0?'day-total-negative':'',formatted=total>0?'+'+money(total):total<0?'−'+money(Math.abs(total)):money(0),label=day==='undated'?'Undated':dateLabel(day,{day:'numeric',month:'long',year:'numeric'})+', '+dateLabel(day,{weekday:'short'});
      return '<section class="transaction-day-group" data-transaction-day="'+esc(day)+'"><header class="transaction-day-header"><strong>'+esc(label)+'</strong><span class="transaction-day-total '+totalClass+'">'+formatted+'</span></header>'+rows.map(txRow).join('')+'</section>';
    }).join('');
  }
  function render(){
    const p=profile(), s=sums(), lastDay=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
    $('#profileName').textContent=p?p.name:'Create profile';$('.profile-avatar').textContent=p?initials(p.name):'＋';$('#emptyProfilePrompt').hidden=!!p;
    const monthName=month.toLocaleDateString('en-US',{month:'short'});
    $('#monthLabel').textContent=monthName+' 1 – '+lastDay+', '+month.getFullYear();$('#monthLabelShort').textContent=monthName+' 1–'+lastDay+" '"+String(month.getFullYear()).slice(-2);
    $('#monthInput').value=keyMonth(month);
    $('#incomeColumnTotal').textContent=money(s.income);
    $('#walletColumnTotal').textContent=money(totalWallets());
    $('#expenseColumnTotal').textContent=money(s.expense);
    $('#incomeCategories').innerHTML=cats('income').filter(c=>!c.parentId).map(categoryTile).join('')||'<p class="grid-empty">Add an income source</p>';
    $('#expenseCategories').innerHTML=cats('expense').filter(c=>!c.parentId).map(categoryTile).join('')||'<p class="grid-empty">Add an expense category</p>';
    $('#walletList').innerHTML=(p?.wallets||[]).filter(w=>!w.archived).map(w=>'<button class="wallet-card" type="button" data-wallet-id="'+esc(w.id)+'" aria-label="'+esc(w.name)+', '+esc(money(walletBalance(w)))+'"><span class="wallet-icon" style="background:'+esc(w.color)+'">'+esc(w.icon)+'</span><span class="wallet-name">'+esc(w.name)+'</span><strong class="wallet-balance">'+money(walletBalance(w))+'</strong></button>').join('')||'<p class="grid-empty">Add an account</p>';
    if(view==='item-details')renderItemDetails();
    if(view==='activity')renderActivity();
    if(view==='reports'){renderReports();renderBudgets();renderDebts();setReportPanels()}
    if(view==='settings')renderSettings();
  }
  function categoryTile(c){
    const monthKey=keyMonth(month),setting=c.type==='expense'?categoryEffectiveLimitSetting(profile(),c,monthKey):categoryBudgetSetting(c,monthKey),amount=categoryTotal(c.id,c.type),children=(profile()?.categories||[]).filter(x=>x.parentId===c.id).length;
    return '<button class="category-card" type="button" data-category-id="'+esc(c.id)+'" data-type="'+c.type+'" aria-label="'+esc(c.name)+', '+esc(money(amount))+'"><span class="category-icon" style="background:'+esc(c.color)+'20;color:'+esc(c.color)+'">'+esc(c.icon)+'</span><span class="category-name">'+esc(c.name)+(children?'<span class="nested-count">'+children+'</span>':'')+'</span><strong class="category-amount">'+money(amount)+'</strong>'+(setting.configured?'<small class="category-budget">of '+money(setting.amount)+' limit</small>':'')+'</button>';
  }
  function categoryTotal(id,type){
    const ids=new Set([id]);let changed=true;
    while(changed){changed=false;(profile()?.categories||[]).forEach(c=>{if(c.parentId&&ids.has(c.parentId)&&!ids.has(c.id)){ids.add(c.id);changed=true}})}
    return transactions().filter(t=>t.type===type&&(ids.has(t.categoryId)||ids.has(t.subcategoryId))).reduce((n,t)=>n+t.amount,0);
  }
  function currencyGlyph(){
    const currency=profile()?.currency||'KZT',parts=new Intl.NumberFormat('en-US',{style:'currency',currency,currencyDisplay:'narrowSymbol'}).formatToParts(0);
    return (parts.find(x=>x.type==='currency')||{}).value||currency||'¤';
  }
  function dropSource(card){
    if(card.classList.contains('wallet-card'))return {kind:'wallet',id:card.dataset.walletId};
    if(card.classList.contains('category-card')&&card.dataset.type==='income')return {kind:'income',id:card.dataset.categoryId};
    return null;
  }
  function dropTarget(card){
    if(!card)return null;
    if(card.classList.contains('wallet-card'))return {kind:'wallet',id:card.dataset.walletId};
    if(card.classList.contains('category-card')&&card.dataset.type==='expense')return {kind:'expense',id:card.dataset.categoryId};
    return null;
  }
  function validMoneyDrop(source,target){
    if(!source||!target)return false;
    if(source.kind==='income')return target.kind==='wallet';
    if(source.kind==='wallet')return target.kind==='expense'||target.kind==='wallet'&&source.id!==target.id;
    return false;
  }
  function startMoneyGesture(e,card){
    if(moneyGesture||e.button!==undefined&&e.button!==0)return;
    if(e.pointerType==='touch'&&!e.target.closest('.category-icon,.wallet-icon'))return;
    const source=dropSource(card);if(!source)return;
    moneyGesture={pointerId:e.pointerId,card:card,source:source,startX:e.clientX,startY:e.clientY,active:false};
    try{card.setPointerCapture(e.pointerId)}catch(_){}
  }
  function updateDropTargets(source){
    $$('.category-card,.wallet-card').forEach(card=>card.classList.toggle('drop-target-ready',validMoneyDrop(source,dropTarget(card))));
  }
  function updateMoneyGesture(e){
    const gesture=moneyGesture;if(!gesture||gesture.pointerId!==e.pointerId)return;
    if(!gesture.active&&Math.hypot(e.clientX-gesture.startX,e.clientY-gesture.startY)>(e.pointerType==='touch'?14:8)){
      gesture.active=true;gesture.card.classList.add('drag-origin');document.body.classList.add('money-dragging');
      updateDropTargets(gesture.source);$('#moneyDragGhost').hidden=false;$('.money-drag-glyph',$('#moneyDragGhost')).textContent=currencyGlyph();
    }
    if(!gesture.active)return;
    e.preventDefault();const ghost=$('#moneyDragGhost');ghost.style.left=e.clientX+'px';ghost.style.top=e.clientY+'px';
    if(e.clientY<64)window.scrollBy(0,-12);else if(e.clientY>innerHeight-88)window.scrollBy(0,12);
    const hit=document.elementFromPoint(e.clientX,e.clientY),targetCard=hit&&hit.closest('.category-card,.wallet-card');
    $$('.drop-target-hover').forEach(card=>card.classList.remove('drop-target-hover'));
    if(targetCard&&validMoneyDrop(gesture.source,dropTarget(targetCard)))targetCard.classList.add('drop-target-hover');
  }
  function finishMoneyGesture(e,cancelled){
    const gesture=moneyGesture;if(!gesture||gesture.pointerId!==e.pointerId)return;
    const hit=!cancelled&&gesture.active&&document.elementFromPoint(e.clientX,e.clientY),targetCard=hit&&hit.closest('.category-card,.wallet-card');
    const target=targetCard&&validMoneyDrop(gesture.source,dropTarget(targetCard))?dropTarget(targetCard):null;
    if(gesture.active){
      suppressDraggedClick=true;clearTimeout(suppressClickTimer);
      suppressClickTimer=setTimeout(()=>{suppressDraggedClick=false;suppressClickTimer=null},0);
    }
    gesture.card.classList.remove('drag-origin');
    $$('.drop-target-ready,.drop-target-hover').forEach(card=>card.classList.remove('drop-target-ready','drop-target-hover'));
    document.body.classList.remove('money-dragging');$('#moneyDragGhost').hidden=true;moneyGesture=null;
    if(target)openDropTransaction(gesture.source,target);
  }
  function cancelMoneyGesture(){
    if(moneyGesture)finishMoneyGesture({pointerId:moneyGesture.pointerId,clientX:0,clientY:0},true);
  }
  function openDropTransaction(source,target){
    let type,categoryId='',walletId='',toWalletId='',incomeSourceId='',transferKind='',left,right;
    if(source.kind==='income'){
      type='income';categoryId=source.id;walletId=target.id;left=cat(source.id);right=wallet(target.id);
    }else if(target.kind==='expense'){
      type='expense';walletId=source.id;categoryId=target.id;left=wallet(source.id);right=cat(target.id);
    }else{
      type='transfer';walletId=source.id;toWalletId=target.id;left=wallet(source.id);right=wallet(target.id);
    }
    const label=type==='income'?'Record income':type==='expense'?'Record expense':'Transfer money';
    const detail=(left&&left.name||'')+' → '+(right&&right.name||'');
    const subcategoryField=type==='transfer'?'':subcategoryFieldMarkup(categoryId),reserveField=type==='expense'&&(wallet(walletId)?.reserves||[]).length?reserveFundingFieldMarkup(walletId):'';
    const html='<form class="quick-transaction" id="quickTransactionForm" data-type="'+type+'" data-transfer-kind="'+transferKind+'" data-income-source-id="'+esc(incomeSourceId)+'" data-category-id="'+esc(categoryId)+'" data-wallet-id="'+esc(walletId)+'" data-to-wallet-id="'+esc(toWalletId)+'"><div class="quick-context"><div class="quick-context-icons"><span class="quick-context-icon">'+esc(left&&left.icon||'◉')+'</span><span class="quick-context-arrow">→</span><span class="quick-context-icon">'+esc(right&&right.icon||'◉')+'</span></div><span class="quick-context-copy"><strong>'+label+'</strong><small>'+esc(detail)+'</small></span></div>'+subcategoryField+dateFieldMarkup(date())+'<div class="form-field quick-comment-field"><label for="quickComment">Comment · optional</label><input id="quickComment" name="comment" maxlength="140" placeholder="Add a comment"></div><label class="quick-amount"><span class="quick-amount-currency">'+esc(currencyGlyph())+'</span><input class="quick-amount-input" id="quickAmountInput" name="amount" type="number" min="0" step="any" inputmode="decimal" placeholder="0" aria-label="Amount" required></label>'+reserveField+'<div class="quick-keypad" role="group" aria-label="Amount keypad">'+['1','2','3','4','5','6','7','8','9'].map(n=>'<button type="button" class="quick-key" data-key-digit="'+n+'">'+n+'</button>').join('')+'<button type="button" class="quick-key utility" data-key-action="backspace" aria-label="Delete last digit">⌫</button><button type="button" class="quick-key" data-key-digit="0">0</button><button type="button" class="quick-key utility" data-key-action="clear">C</button></div><div class="quick-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button type="submit" class="button button-primary quick-confirm" disabled>Confirm</button></div></form>';
    openModal(label,html,false);updateFormSubcategoryPickers($('#quickTransactionForm'));refreshReserveFunding($('#quickTransactionForm'));
  }
  function saveTransactionEntry(entry){
    if(!profile()){openProfileForm();toast('Create a profile first');return false}
    const amount=Number(entry.amount),w=wallet(entry.walletId);if(entry.date&&!parseDateKey(entry.date)){toast('Choose a valid date');return false}const transactionDate=entry.date||date();if(!(amount>0)||!Number.isFinite(amount)){toast('Enter an amount');return false;}
    const createdAt=new Date().toISOString(),authorName=memberDisplayName||cloudUser?.user_metadata?.full_name||'';
    const p=profile(),planned=transactionDate>date(),t={id:uid(),date:transactionDate,type:entry.type,amount:amount,name:String(entry.name||entry.comment||'').trim(),createdAt,authorId:cloudUser&&cloudUser.id||null,authorName,updatedAt:createdAt,updatedBy:cloudUser&&cloudUser.id||null,updatedByName:authorName};
    if(planned){t.planned=true;t.balanceEffectsApplied=false}
    if(entry.type==='income'){
      const category=cat(entry.categoryId);if(!category||category.type!=='income'||category.archived){toast('Choose an active income source');return false;}
      const subcategory=entry.subcategoryId&&cat(entry.subcategoryId);if(entry.subcategoryId&&(!subcategory||subcategory.parentId!==category.id||subcategory.type!=='income'||subcategory.archived)){toast('Choose a subcategory under this income source');return false}
      setTransactionSubcategorySnapshot(t,subcategory);
      t.categoryId=category.id;t.incomeSourceId=category.id;t.incomeSourceEffect='receipt';t.categoryName=category.name;t.categoryIcon=category.icon;t.categoryColor=category.color;t.name=t.name||'Income received';
      if(w){t.walletId=w.id;t.walletName=w.name;if(!planned)w.balance=Number(w.balance||0)+amount}
    }else if(entry.type==='expense'){
      if(!w){toast('Choose an account');return false;}
      const category=cat(entry.categoryId);if(!category||category.type!=='expense'){toast('Choose a matching category');return false;}
      const subcategory=entry.subcategoryId&&cat(entry.subcategoryId);if(entry.subcategoryId&&(!subcategory||subcategory.parentId!==category.id||subcategory.type!=='expense'||subcategory.archived)){toast('Choose a subcategory under this category');return false}
      const reserveId=String(entry.reserveId||''),reserve=reserveId&&reserveById(w,reserveId),reserveAmount=reserveId?Number(entry.reserveAmount||0):0,regularAmount=amount-reserveAmount;
      if(reserveId&&!reserve){toast('Choose a reserve in this account');return false}
      if(reserveAmount<0||reserveAmount>amount+1e-8){toast('The reserve amount must be between zero and the expense total');return false}
      if(reserveAmount>0&&reserveAmount>reserveSpendable(p,w,reserve)+1e-8){toast('The reserve does not have enough money available for this expense');return false}
      if((w.reserves||[]).length&&regularAmount>walletAvailable(p,w)+1e-8){toast('The account does not have enough unreserved money for this expense');return false}
      setTransactionSubcategorySnapshot(t,subcategory);if(reserveAmount>0){t.reserveId=reserve.id;t.reserveAmount=reserveAmount}
      t.walletId=w.id;t.walletName=w.name;t.categoryId=category.id;t.categoryName=category.name;t.categoryIcon=category.icon;t.categoryColor=category.color;if(!planned)w.balance=Number(w.balance||0)-amount;
    }else if(entry.type==='transfer'&&entry.transferKind==='income-allocation'){
      if(!w){toast('Choose an account');return false;}
      const sourceCategory=cat(entry.incomeSourceId||entry.categoryId);if(!sourceCategory||sourceCategory.type!=='income'){toast('Choose an income source');return false;}
      const effects=sourceBalanceEffects(p,sourceCategory.id,amount);if(!effects){toast('Not enough unallocated income in this source');return false;}
      t.transferKind='income-allocation';t.incomeSourceId=sourceCategory.id;t.sourceBalanceEffects=effects;t.categoryId=sourceCategory.id;t.categoryName=sourceCategory.name;t.categoryIcon=sourceCategory.icon;t.categoryColor=sourceCategory.color;t.walletId=w.id;t.walletName=w.name;t.name=t.name||'Income moved to account';if(!planned)w.balance=Number(w.balance||0)+amount;
    }else if(entry.type==='transfer'){
      if(!w){toast('Choose a source account');return false;}
      const destination=wallet(entry.toWalletId);if(!destination||destination.id===w.id){toast('Choose two different accounts');return false;}
      if((w.reserves||[]).length&&amount>walletAvailable(p,w)+1e-8){toast('This transfer would use money already reserved or planned');return false}
      t.walletId=w.id;t.walletName=w.name;t.toWalletId=destination.id;t.toWalletName=destination.name;t.name=t.name||'Account transfer';if(!planned){w.balance=Number(w.balance||0)-amount;destination.balance=Number(destination.balance||0)+amount}
    }else return false;
    p.transactions=p.transactions||[];p.transactions.push(t);save();closeModal();render();toast(entry.type==='transfer'?'Transfer recorded':entry.type==='income'?'Income received':'Expense recorded');return true;
  }
  function updateQuickAmount(action,digit){
    const form=$('#quickTransactionForm');if(!form)return;
    const input=$('[name="amount"]',form);let value=input.value||'';
    if(action==='clear')value='';else if(action==='backspace')value=value.slice(0,-1);else if(digit!==undefined&&value.length<12)value=(value==='0'?'':value)+digit;
    value=value.replace(/^0+(?=\d)/,'');input.value=value;
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function categoryManagerMarkup(){
    const row=(c,index,archived)=>{const parent=c.parentId&&cat(c.parentId),depth=categoryDepthForDisplay(c);return '<div class="profile-row '+(archived?'archived-row':'subcategory-manager-row')+'" style="margin-left:'+Math.min(3,depth)*12+'px"><span class="category-icon" style="background:'+esc(c.color)+'20;color:'+esc(c.color)+'">'+esc(c.icon)+'</span><span class="profile-row-category"><strong>'+esc(c.name)+'</strong>'+(parent?'<small>Subcategory of '+esc(parent.name)+'</small>':'')+'</span>'+(categoryArrangeMode&&!archived?'<span class="category-order-controls"><button type="button" data-move-category="'+c.id+'" data-direction="-1" aria-label="Move '+esc(c.name)+' up" '+(index===0?'disabled':'')+'>↑</button><span class="category-order-number">'+(index+1)+'</span><button type="button" data-move-category="'+c.id+'" data-direction="1" aria-label="Move '+esc(c.name)+' down" '+(index===cats(c.type).length-1?'disabled':'')+'>↓</button></span>':'<button class="budget-edit-btn" data-edit-category="'+c.id+'">Edit</button>'+(archived?'<button class="budget-edit-btn" data-restore-category="'+c.id+'">Restore</button>':'<button class="budget-edit-btn" data-archive-category="'+c.id+'">Archive</button>'))+'</div>'};
    return '<div class="manage-cats"><div class="manage-cats-tools"><p>'+(categoryArrangeMode?'Use arrows to change order':'Reordering is available only in this mode.')+'</p><button type="button" class="button button-outline" data-toggle-category-arrange>'+(categoryArrangeMode?'Done':'Reorder')+'</button></div>'+['income','expense'].map(type=>{const active=cats(type),archived=cats(type,true).filter(c=>c.archived);return '<h3 style="font:600 10px Manrope;color:#87918d;margin:14px 0 6px">'+(type==='income'?'INCOME':'EXPENSES')+'</h3>'+active.map((c,index)=>row(c,index,false)).join('')+'<button class="button button-outline" data-add-category="'+type+'">＋ Add '+type+' category</button>'+(archived.length?'<h3 class="archived-heading">ARCHIVED</h3>'+archived.map((c,index)=>row(c,index,true)).join(''):'')}).join('')+'</div>';
  }
  function categoryDepthForDisplay(c){let depth=0,parent=c?.parentId,seen=new Set([c?.id]);while(parent&&!seen.has(parent)){seen.add(parent);depth++;parent=cat(parent)?.parentId||''}return depth}
  function moveCategory(id,direction){
    const p=profile(),item=cat(id);if(!item)return;
    const group=p.categories.filter(c=>c.type===item.type&&!c.archived),index=group.findIndex(c=>c.id===id),other=group[index+direction];if(!other)return;
    const from=p.categories.findIndex(c=>c.id===id),to=p.categories.findIndex(c=>c.id===other.id);[p.categories[from],p.categories[to]]=[p.categories[to],p.categories[from]];
    save();render();$('#modalBody').innerHTML=categoryManagerMarkup();
  }
  function archiveCategory(id,restore){
    const p=profile(),item=cat(id);if(!p||!item)return;
    if(restore){let parent=item.parentId&&cat(item.parentId);while(parent){if(parent.archived){toast('Restore the parent category first');return}parent=parent.parentId&&cat(parent.parentId)}}
    const affected=descendantCategoryIds(p,id);
    if(restore){(p.categories||[]).filter(c=>affected.has(c.id)).forEach(c=>{if(c.id===id){c.archived=false;delete c.archivedByParent}else if(c.archivedByParent===id){c.archived=false;delete c.archivedByParent}})}
    else (p.categories||[]).filter(c=>affected.has(c.id)).forEach(c=>{if(c.id===id){c.archived=true;delete c.archivedByParent}else if(!c.archived){c.archived=true;c.archivedByParent=id}});
    if(!restore)(p.transactions||[]).forEach(t=>{if(affected.has(t.categoryId)||affected.has(t.subcategoryId)){const c=cat(affected.has(t.subcategoryId)?t.subcategoryId:t.categoryId);if(c){if(affected.has(t.subcategoryId)){t.subcategoryName=t.subcategoryName||c.name;t.subcategoryIcon=t.subcategoryIcon||c.icon;t.subcategoryColor=t.subcategoryColor||c.color}else{t.categoryName=t.categoryName||c.name;t.categoryIcon=t.categoryIcon||c.icon;t.categoryColor=t.categoryColor||c.color}}}});
    save();render();if(!$('#modalBackdrop').hidden)$('#modalBody').innerHTML=categoryManagerMarkup();
  }
  function walletManagerMarkup(){
    const p=profile(),items=p?.wallets||[],active=items.filter(w=>!w.archived),archived=items.filter(w=>w.archived);
    return '<div class="manage-cats"><div class="manage-cats-tools"><p>'+(categoryArrangeMode?'Use arrows to change account order':'Reordering is available only in this mode.')+'</p><button type="button" class="button button-outline" data-toggle-wallet-arrange>'+(categoryArrangeMode?'Done':'Reorder')+'</button></div><button type="button" class="button button-outline" data-add-wallet>＋ Add account</button>'+active.map((w,index)=>'<div class="profile-row"><span class="category-icon" style="background:'+esc(w.color)+'">'+esc(w.icon)+'</span><strong>'+esc(w.name)+' · '+esc(money(walletBalance(w)))+'</strong>'+(categoryArrangeMode?'<span class="category-order-controls"><button type="button" data-move-wallet="'+w.id+'" data-direction="-1" '+(index===0?'disabled':'')+'>↑</button><span class="category-order-number">'+(index+1)+'</span><button type="button" data-move-wallet="'+w.id+'" data-direction="1" '+(index===active.length-1?'disabled':'')+'>↓</button></span>':'<button type="button" class="budget-edit-btn" data-edit-wallet="'+w.id+'">Edit</button><button type="button" class="budget-edit-btn" data-archive-wallet="'+w.id+'">Archive</button>')+'</div>').join('')+(archived.length?'<h3 class="archived-heading">ARCHIVED · HISTORY IS PRESERVED</h3>'+archived.map(w=>'<div class="profile-row archived-row"><span class="category-icon">'+esc(w.icon)+'</span><strong>'+esc(w.name)+' · '+esc(money(walletBalance(w)))+'</strong><button type="button" class="budget-edit-btn" data-edit-wallet="'+w.id+'">Edit</button><button type="button" class="budget-edit-btn" data-restore-wallet="'+w.id+'">Restore</button></div>').join(''):'')+'</div>';
  }
  function moveWallet(id,direction){const p=profile(),list=(p?.wallets||[]).filter(w=>!w.archived),index=list.findIndex(w=>w.id===id),other=list[index+direction];if(!other)return;const a=p.wallets.findIndex(w=>w.id===id),b=p.wallets.findIndex(w=>w.id===other.id);[p.wallets[a],p.wallets[b]]=[p.wallets[b],p.wallets[a]];save();render();$('#modalBody').innerHTML=walletManagerMarkup()}
  function archiveWallet(id,restore){const p=profile(),w=wallet(id);if(!p||!w)return;w.archived=!restore;if(!restore)(p.transactions||[]).forEach(t=>{if(t.walletId===id)t.walletName=t.walletName||w.name;if(t.toWalletId===id)t.toWalletName=t.toWalletName||w.name});save();render();if(!$('#modalBackdrop').hidden)$('#modalBody').innerHTML=walletManagerMarkup()}
  function changeTransactionWalletBalances(p,t,direction){
    if(t?.balanceEffectsApplied===false)return;
    const amount=Number(t.amount||0),from=p.wallets?.find(w=>w.id===t.walletId),to=p.wallets?.find(w=>w.id===t.toWalletId);
    if(t.type==='transfer'&&t.transferKind==='income-allocation'){if(from)from.balance=Number(from.balance||0)+direction*amount;return}
    if(t.type==='transfer'){if(from)from.balance=Number(from.balance||0)-direction*amount;if(to)to.balance=Number(to.balance||0)+direction*amount;return}
    if(t.type==='income'&&t.walletId){if(from)from.balance=Number(from.balance||0)+direction*amount;return}
    if(t.type==='expense'&&from)from.balance=Number(from.balance||0)-direction*amount;
  }
  function deletionPlan(kind,id){
    const p=profile();if(!p)return null;
    if(kind==='transaction'){
      const item=p.transactions?.find(t=>t.id===id);return item?{p,item,entities:[{kind:'transaction',item,index:p.transactions.indexOf(item)}],transactions:[item]}:null;
    }
    if(kind==='category'){
      const item=p.categories?.find(c=>c.id===id);if(!item)return null;
      const ids=descendantCategoryIds(p,id),entities=p.categories.filter(c=>ids.has(c.id)).map(c=>({kind:'category',item:c,index:p.categories.indexOf(c)}));
      const transactions=(p.transactions||[]).filter(t=>ids.has(t.categoryId)||ids.has(t.subcategoryId)||ids.has(t.incomeSourceId)||(t.sourceBalanceEffects||[]).some(effect=>ids.has(effect.categoryId)));
      return {p,item,entities,transactions};
    }
    if(kind==='account'){
      const item=p.wallets?.find(w=>w.id===id);if(!item)return null;
      const transactions=(p.transactions||[]).filter(t=>t.walletId===id||t.toWalletId===id);
      return {p,item,entities:[{kind:'account',item,index:p.wallets.indexOf(item)}],transactions};
    }
    return null;
  }
  function openDeleteConfirmation(kind,id){
    const plan=deletionPlan(kind,id);if(!plan)return;
    pendingDelete={kind,id,plan,view};
    const itemName=plan.item.name||plan.item.categoryName||'Transaction',txCount=plan.transactions.length,extraCount=kind==='category'?plan.entities.length-1:0;
    const label=kind==='account'?'account':kind==='category'?'category':'transaction';
    const consequence=kind==='transaction'?'Its balance effect will be reversed while it is in Trash.':kind==='account'?'The account and its balance will leave the Dashboard; linked transactions will move to Trash and their effects on other accounts and income sources will be reversed.': 'This category and its subcategories will leave active lists; linked transactions will move to Trash and their account and income-source effects will be reversed.';
    const archiveConsequence=kind==='transaction'?'Archiving hides this row from the default History view; its balance and report effects stay unchanged.':'Archiving hides this item from the Dashboard and new transaction pickers; its balance and transaction history stay unchanged.';
    const recoverable='Deleted records stay recoverable for 30 days. Restoring the group restores its records and reverses the balance adjustments.';
    const txLabel=txCount+' associated transaction'+(txCount===1?'':'s');
    const extra=extraCount?'<p class="delete-consequence">Also includes '+extraCount+' subcategor'+(extraCount===1?'y':'ies')+'.</p>':'';
    openModal('Delete '+label+'?', '<p class="delete-target-name">'+esc(itemName)+'</p><p class="delete-consequence"><strong>If deleted:</strong> '+esc(txLabel)+'. '+esc(consequence)+'</p><p class="delete-consequence"><strong>If archived:</strong> '+esc(archiveConsequence)+'</p>'+extra+'<p class="delete-retention">'+esc(recoverable)+'</p><div class="delete-actions"><button class="button button-danger" type="button" data-delete-choice="delete">Delete</button><button class="button button-outline" type="button" data-delete-choice="archive">Archive</button><button class="button button-outline" type="button" data-delete-choice="cancel">Cancel</button></div>',false);
  }
  function insertAt(list,index,item){if(list.some(existing=>existing.id===item.id))return;list.splice(Math.max(0,Math.min(Number(index)||0,list.length)),0,item)}
  function applyDeleteChoice(choice){
    const pending=pendingDelete;if(!pending)return;
    const {kind,id,plan}=pending,p=profileById(plan.p.id);pendingDelete=null;
    if(!p){closeModal();return}
    if(choice==='cancel'){closeModal();return}
    if(choice==='archive'){
      if(kind==='category')archiveCategory(id,false);
      else if(kind==='account')archiveWallet(id,false);
      else{const tx=p.transactions.find(t=>t.id===id);if(tx){tx.archived=true;save();render()}}
      closeModal();toast('Archived · history and balances are preserved');return;
    }
    const currentPlan=deletionPlan(kind,id);if(!currentPlan){closeModal();toast('This item has already changed');return}
    const txItems=currentPlan.transactions.map(t=>({kind:'transaction',item:clone(t),index:p.transactions.indexOf(t)}));
    currentPlan.transactions.forEach(t=>changeTransactionWalletBalances(p,t,-1));
    let entityItems=currentPlan.entities.map(entity=>({kind:entity.kind,item:clone(entity.item),index:entity.index}));
    if(kind==='account')entityItems=entityItems.map(entity=>({...entity,item:clone(p.wallets.find(w=>w.id===entity.item.id)||entity.item)}));
    if(kind==='transaction')entityItems=txItems.splice(0,1);
    const removedIds=new Set(currentPlan.transactions.map(t=>t.id));p.transactions=(p.transactions||[]).filter(t=>!removedIds.has(t.id));
    const categoryIds=new Set(currentPlan.entities.filter(x=>x.kind==='category').map(x=>x.item.id));if(categoryIds.size)p.categories=(p.categories||[]).filter(c=>!categoryIds.has(c.id));
    if(kind==='account')p.wallets=(p.wallets||[]).filter(w=>w.id!==id);
    const now=new Date(),purgeAt=new Date(now.getTime()+30*24*60*60*1000),deletedByName=memberDisplayName||cloudUser?.user_metadata?.full_name||'This device';
    p.trash=Array.isArray(p.trash)?p.trash:[];
    p.trash.push({id:uid(),kind,profileId:p.id,label:currentPlan.item.name||currentPlan.item.categoryName||'Transaction',items:[...entityItems,...txItems],affectedTransactions:currentPlan.transactions.length,deletedAt:now.toISOString(),purgeAt:purgeAt.toISOString(),deletedById:cloudUser?.id||null,deletedByName});
    save();closeModal();
    if(kind!=='transaction'&&detailSelection?.kind===kind&&detailSelection?.id===id){detailSelection=null;setView('overview')}else render();
    renderSettings();toast('Moved to Trash · recoverable for 30 days');
  }
  function canRestoreTrash(p,entry){
    if(new Date(entry.purgeAt).getTime()<=Date.now())return false;
    const rows=entry.items||[],restoredAccounts=new Set(rows.filter(x=>x.kind==='account').map(x=>x.item?.id));
    const active={category:new Set((p.categories||[]).map(x=>x.id)),account:new Set((p.wallets||[]).map(x=>x.id)),transaction:new Set((p.transactions||[]).map(x=>x.id))};
    if(rows.some(row=>active[row.kind]?.has(row.item?.id)))return false;
    for(const row of rows.filter(x=>x.kind==='transaction'))for(const id of [row.item?.walletId,row.item?.toWalletId].filter(Boolean))if(!restoredAccounts.has(id)&&!(p.wallets||[]).some(w=>w.id===id))return false;
    return true;
  }
  function restoreTrashEntry(profileId,entryId){
    const p=profileById(profileId),entry=trashFor(p).find(x=>x.id===entryId);if(!p||!entry)return;
    if(!canRestoreTrash(p,entry)){toast(new Date(entry.purgeAt).getTime()<=Date.now()?'The 30-day recovery period has ended.':'Restore the related account first.');return}
    const kinds={category:'categories',account:'wallets',transaction:'transactions'};
    const restored=(entry.items||[]).slice().sort((a,b)=>({category:0,account:1,transaction:2}[a.kind]-{category:0,account:1,transaction:2}[b.kind])||a.index-b.index);
    for(const row of restored){const listName=kinds[row.kind];if(!listName)continue;p[listName]=Array.isArray(p[listName])?p[listName]:[];insertAt(p[listName],row.index,clone(row.item));if(row.kind==='transaction')changeTransactionWalletBalances(p,row.item,1)}
    p.restoreClaims=Array.isArray(p.restoreClaims)?p.restoreClaims:[];if(!p.restoreClaims.some(x=>x&&x.id===entryId))p.restoreClaims.push({id:entryId});
    p.trash=p.trash.filter(x=>x.id!==entryId);save();render();renderSettings();toast('Restored '+(entry.label||'item')+' and '+Number(entry.affectedTransactions||0)+' related transaction(s)');
  }
  function renderTrashSettings(){
    const entries=state.profiles.flatMap(p=>trashFor(p).map(item=>({profile:p,item}))).sort((a,b)=>(b.item.deletedAt||'').localeCompare(a.item.deletedAt||''));
    $('#trashCount').textContent=entries.length+' item'+(entries.length===1?'':'s');
    $('#trashList').innerHTML=entries.map(({profile:p,item})=>{
      const expired=new Date(item.purgeAt).getTime()<=Date.now(),days=Math.max(0,Math.ceil((new Date(item.purgeAt).getTime()-Date.now())/86400000)),type=item.kind==='account'?'Account':item.kind==='category'?'Category':'Transaction';
      const related=(item.items||[]).map(row=>{
        const record=row.item||{},kindLabel=row.kind==='account'?'Account':row.kind==='category'?'Category':'Transaction';
        const name=row.kind==='transaction'?(record.name||record.categoryName||'Transaction'):record.name||kindLabel;
        const detail=row.kind==='transaction'?(record.type||'')+' · '+(record.date||'')+' · '+(p.currency||'KZT')+' '+Number(record.amount||0):row.kind==='account'?'Balance · '+(p.currency||'KZT')+' '+Number(record.balance||0):record.type==='expense'?'Expense category':record.type==='income'?'Income source':'Category';
        return '<li><span>'+kindLabel+' · '+esc(name)+'</span><small>'+esc(detail)+'</small></li>';
      }).join('');
      const records=related?'<details class="trash-related"><summary>Show '+(item.items||[]).length+' deleted record'+((item.items||[]).length===1?'':'s')+'</summary><ul>'+related+'</ul></details>':'';
      return '<div class="trash-row"><span class="trash-icon" aria-hidden="true">⌫</span><span class="trash-copy"><strong>'+esc(item.label||item.items?.find(x=>x.kind===item.kind)?.item?.name||type)+'</strong><small>'+type+' · '+esc(p.name)+' · '+Number(item.affectedTransactions||0)+' related transaction(s)</small>'+records+'<small>Deleted by '+esc(item.deletedByName||'Household member')+' · '+esc(new Date(item.deletedAt).toLocaleString())+'</small><small class="trash-deadline '+(expired?'expired':'')+'">'+(expired?'Recovery period ended · waiting for secure cleanup':days+' day'+(days===1?'':'s')+' left · until '+esc(new Date(item.purgeAt).toLocaleDateString()))+'</small></span><button class="button button-outline trash-restore" type="button" data-restore-trash-profile="'+esc(p.id)+'" data-restore-trash-id="'+esc(item.id)+'" '+(!canRestoreTrash(p,item)?'disabled':'')+'>Restore</button></div>';
    }).join('')||'<p class="empty-state">Nothing in Trash.</p>';
  }
  function setReportPanels(){
    $$('[data-report-panel]').forEach(p=>{const active=p.dataset.reportPanel===reportSection;p.classList.toggle('active',active);p.hidden=!active});
    $$('.report-tab').forEach(b=>b.classList.toggle('active',b.dataset.reportSection===reportSection));
  }
  function setView(next){
    if(next==='budgets'||next==='debts'){reportSection=next;next='reports'}
    view=next;const viewId=next==='item-details'?'itemDetailsView':next+'View';$$('.view').forEach(v=>v.classList.toggle('active',v.id===viewId));
    document.body.classList.toggle('item-details-open',next==='item-details');
    const navView=next==='item-details'?'overview':next;
    $$('.nav-item').forEach(b=>{const active=b.dataset.view===navView;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
    document.title='CoCoin';
    render();window.scrollTo(0,0);
  }
  function setReportSection(next){
    reportSection=next;
    if(view!=='reports')setView('reports');else{renderReports();renderBudgets();renderDebts();setReportPanels();window.scrollTo(0,0)}
  }
  function openModal(title,html,wide){
    $('#modalTitle').textContent=title;$('#modal').classList.toggle('wide',!!wide);$('#modal').classList.toggle('quick-modal',html.includes('quick-transaction'));$('#modalBody').innerHTML=html;$('#modalBackdrop').hidden=false;document.body.style.overflow='hidden';
    const deleteButton=$('#modalTrash'),categoryForm=$('#categoryForm',$('#modalBody')),walletForm=$('#walletForm',$('#modalBody')),transactionEditForm=$('#transactionEditForm',$('#modalBody'));
    const editable=categoryForm&&categoryForm.dataset.id?{kind:'category',id:categoryForm.dataset.id}:walletForm&&walletForm.dataset.id?{kind:'account',id:walletForm.dataset.id}:transactionEditForm&&transactionEditForm.dataset.id?{kind:'transaction',id:transactionEditForm.dataset.id}:null;
    deleteButton.hidden=!editable;if(editable){deleteButton.dataset.deleteKind=editable.kind;deleteButton.dataset.deleteId=editable.id;deleteButton.setAttribute('aria-label',editable.kind==='transaction'?'Delete transaction':'Delete item')}
    const first=$('input:not([type=hidden]),select', $('#modalBody'));if(first)first.focus();
  }
  function closeModal(){ closeDatePicker(false);$('#modalBackdrop').hidden=true;document.body.style.overflow='';categoryArrangeMode=false;$('#modalTrash').hidden=true; }
  function optCats(type,selected){
    return cats(type).map(c=>'<option value="'+esc(c.id)+'" '+(selected===c.id?'selected':'')+'>'+(c.parentId?'↳ ':'')+esc(c.name)+'</option>').join('');
  }
  function optWallets(selected){
    return (profile()?.wallets||[]).filter(w=>!w.archived).map(w=>'<option value="'+esc(w.id)+'" '+(selected===w.id?'selected':'')+'>'+esc(w.name)+' · '+money(walletBalance(w))+'</option>').join('');
  }
  function recentDateKeys(){const d=new Date(),keys=[];for(let offset=4;offset>=0;offset--){const item=new Date(d.getFullYear(),d.getMonth(),d.getDate()-offset);keys.push(localDateKey(item))}return keys}
  function dateFieldMarkup(value){
    const selected=parseDateKey(value)?value:date(),todayKey=date();
    const quick=recentDateKeys().map(key=>{const d=parseDateKey(key),delta=Math.round((new Date(todayKey+'T12:00:00')-new Date(key+'T12:00:00'))/86400000),short=delta===0?'Today':delta===1?'Yesterday':d.toLocaleDateString(undefined,{weekday:'short'});return '<button type="button" class="recent-date '+(key===selected?'selected':'')+'" data-quick-date="'+key+'" aria-label="'+esc(dateLabel(key))+'"><strong>'+d.getDate()+'</strong><span>'+esc(d.toLocaleDateString(undefined,{month:'short'}))+'</span><small>'+esc(short)+'</small></button>'}).join('');
    return '<div class="transaction-date-field"><div class="date-field-heading"><label>Date</label><span class="date-field-hint" data-date-hint>'+ (selected>todayKey?'Planned':selected===todayKey?'Today':'Selected date')+'</span></div><input class="date-value" type="hidden" name="date" value="'+selected+'"><div class="recent-date-picks">'+quick+'</div><button type="button" class="date-picker-trigger" data-open-date-picker><span class="date-selected-label">'+esc(dateLabel(selected))+'</span><span>Select date　›</span></button></div>';
  }
  function syncDateField(input,value){
    if(!input)return;const parsed=parseDateKey(value);if(!parsed)return;input.value=value;
    const field=input.closest('.transaction-date-field');if(!field)return;
    const selected=field.querySelector('.date-selected-label');if(selected)selected.textContent=dateLabel(value);
    const hint=field.querySelector('[data-date-hint]');if(hint)hint.textContent=value>date()?'Planned':value===date()?'Today':'Selected date';
    field.querySelectorAll('[data-quick-date]').forEach(button=>button.classList.toggle('selected',button.dataset.quickDate===value));
  }
  function makeCalendarDate(year,monthIndex,day){const d=new Date(0);d.setHours(12,0,0,0);d.setFullYear(year,monthIndex,day);return d}
  function renderDateCalendar(){
    if(!datePickerState)return;const {layer,year,month,selected}=datePickerState,first=makeCalendarDate(year,month,1),dayCount=makeCalendarDate(year,month+1,0).getDate(),offset=first.getDay(),months=Array.from({length:12},(_,i)=>makeCalendarDate(2020,i,1).toLocaleDateString(undefined,{month:'long'}));
    const cells=Array.from({length:Math.ceil((offset+dayCount)/7)*7},(_,i)=>{const day=i-offset+1;if(day<1||day>dayCount)return '<span class="calendar-day empty"></span>';const key=localDateKey(makeCalendarDate(year,month,day)),classes=['calendar-day',key===selected?'selected':'',key===date()?'today':''].filter(Boolean).join(' ');return '<button type="button" class="'+classes+'" data-calendar-date="'+key+'" aria-label="'+esc(dateLabel(key))+'">'+day+'</button>'}).join('');
    layer.innerHTML='<div class="date-picker-scrim"><section class="date-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="datePickerTitle"><header class="date-picker-heading"><div><small id="datePickerTitle">Select date</small><strong>'+esc(dateLabel(selected))+'</strong></div><button class="date-picker-close" type="button" data-date-picker-close aria-label="Close">×</button></header><div class="calendar-navigation"><button type="button" data-calendar-step="-1" aria-label="Previous month">‹</button><select data-calendar-month aria-label="Month">'+months.map((name,index)=>'<option value="'+index+'" '+(index===month?'selected':'')+'>'+name+'</option>').join('')+'</select><input type="number" data-calendar-year aria-label="Year" min="1" max="9999" value="'+year+'"><button type="button" data-calendar-step="1" aria-label="Next month">›</button></div><div class="calendar-weekdays">'+['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day=>'<span>'+day+'</span>').join('')+'</div><div class="calendar-days">'+cells+'</div><footer class="date-picker-actions"><button class="button button-outline" type="button" data-calendar-today>Today</button><span></span><button class="button button-outline" type="button" data-date-picker-close>Cancel</button><button class="button button-primary" type="button" data-calendar-apply>Select</button></footer></section></div>';
  }
  function openDatePicker(input){
    closeDatePicker(false);
    const value=parseDateKey(input?.value)?input.value:date(),selected=parseDateKey(value),layer=document.createElement('div');layer.id='datePickerLayer';layer.className='date-picker-layer';datePickerState={input,layer,selected:value,year:selected.getFullYear(),month:selected.getMonth()};document.body.appendChild(layer);renderDateCalendar();
  }
  function closeDatePicker(apply){
    if(!datePickerState)return;const state=datePickerState;if(apply&&state.input){syncDateField(state.input,state.selected);state.input.dispatchEvent(new Event('change',{bubbles:true}))}state.layer.remove();datePickerState=null;
  }
  document.addEventListener('click',e=>{
    const quick=e.target.closest('[data-quick-date]');if(quick){const form=quick.closest('form'),input=form?.querySelector('[name="date"]');syncDateField(input,quick.dataset.quickDate);return}
    const open=e.target.closest('[data-open-date-picker]');if(open){const input=open.closest('form')?.querySelector('[name="date"]');if(input)openDatePicker(input);return}
    if(!datePickerState)return;
    if(e.target===datePickerState.layer.querySelector('.date-picker-scrim')){closeDatePicker(false);return}
    if(e.target.closest('[data-date-picker-close]')){closeDatePicker(false);return}
    if(e.target.closest('[data-calendar-apply]')){closeDatePicker(true);return}
    if(e.target.closest('[data-calendar-today]')){const now=new Date();datePickerState.selected=date();datePickerState.year=now.getFullYear();datePickerState.month=now.getMonth();renderDateCalendar();return}
    const step=e.target.closest('[data-calendar-step]');if(step){const next=makeCalendarDate(datePickerState.year,datePickerState.month+Number(step.dataset.calendarStep),1);datePickerState.year=next.getFullYear();datePickerState.month=next.getMonth();renderDateCalendar();return}
    const day=e.target.closest('[data-calendar-date]');if(day){datePickerState.selected=day.dataset.calendarDate;const selected=parseDateKey(datePickerState.selected);datePickerState.year=selected.getFullYear();datePickerState.month=selected.getMonth();renderDateCalendar()}
  });
  document.addEventListener('change',e=>{const form=e.target.closest('form');if(form&&(form.dataset.budgetConfirmed==='true'||form.querySelector('[data-budget-overrun-confirmation]')))clearBudgetOverspendConfirmation(form);if(e.target.matches('select[name="categoryId"]'))updateFormSubcategoryPickers(e.target.closest('form'));if(e.target.matches('select[name="walletId"]')){const reserve=form?.querySelector('select[name="reserveId"]');if(reserve){const selected=reserve.value;reserve.innerHTML=transactionReserveOptions(e.target.value,selected);if(!Array.from(reserve.options).some(option=>option.value===selected)){reserve.value='';form.dataset.reserveFullDefault='false'}refreshReserveFunding(form,'wallet')}}if(e.target.matches('select[name="reserveId"]')){if(form){form.dataset.reserveFullDefault='true';refreshReserveFunding(form,'reserve')}}});
  document.addEventListener('input',e=>{const form=e.target.closest('form');if(!form)return;if(form.dataset.budgetConfirmed==='true'||form.querySelector('[data-budget-overrun-confirmation]'))clearBudgetOverspendConfirmation(form);if(e.target.matches('[name="amount"]')&&form.id==='quickTransactionForm')$('.quick-confirm',form).disabled=!(Number(e.target.value)>0);if(e.target.matches('[name="amount"]')||e.target.matches('[name="reserveAmount"]'))refreshReserveFunding(form,e.target.matches('[name="reserveAmount"]')?'reserve-amount':'amount');if(e.target.matches('[name="reserveAmount"]'))form.dataset.reserveFullDefault='false'});
  document.addEventListener('change',e=>{
    if(!datePickerState)return;
    const monthSelect=e.target.closest('[data-calendar-month]');if(monthSelect){datePickerState.month=Number(monthSelect.value);renderDateCalendar();return}
    const yearInput=e.target.closest('[data-calendar-year]');if(yearInput){const year=Math.max(1,Math.min(9999,Number(yearInput.value)||datePickerState.year));datePickerState.year=year;renderDateCalendar()}
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&datePickerState){closeDatePicker(false);e.stopImmediatePropagation()}});
  function transactionCategoryOptions(type,selected){
    return (profile()?.categories||[]).filter(c=>c.type===type).map(c=>'<option value="'+esc(c.id)+'" '+(selected===c.id?'selected':'')+'>'+(c.parentId?'↳ ':'')+esc(c.name)+(c.archived?' · archived':'')+'</option>').join('');
  }
  function transactionWalletOptions(selected,optional=false){
    const choices=(profile()?.wallets||[]).map(w=>'<option value="'+esc(w.id)+'" '+(selected===w.id?'selected':'')+'>'+esc(w.name)+(w.archived?' · archived':'')+'</option>').join('');
    return (optional?'<option value="" '+(!selected?'selected':'')+'>No account</option>':'')+choices;
  }
  function transactionReserveOptions(walletId,selectedId=''){
    const w=wallet(walletId),items=w?.reserves||[];return '<option value="" '+(!selectedId?'selected':'')+'>No reserve · use available money</option>'+items.map(item=>'<option value="'+esc(item.id)+'" '+(item.id===selectedId?'selected':'')+'>'+esc(item.name)+' · '+money(reserveSpendable(profile(),w,item))+' available</option>').join('');
  }
  function reserveFundingFieldMarkup(walletId,selectedId='',selectedAmount=''){
    const amount=selectedAmount===''||selectedAmount===undefined?(selectedId?'':'0'):String(selectedAmount);
    return '<div class="form-field full reserve-funding-field" data-reserve-funding><label>Reserve · optional</label><select name="reserveId" aria-label="Fund part of this expense from a reserve">'+transactionReserveOptions(walletId,selectedId)+'</select><label class="reserve-amount-label">Amount from reserve<input name="reserveAmount" type="number" min="0" step="any" inputmode="decimal" value="'+esc(amount)+'" '+(selectedId?'':'disabled')+'></label><small class="reserve-funding-breakdown" data-funding-breakdown>Account money '+money(0)+' · Reserve '+money(0)+'</small></div>';
  }
  function refreshReserveFunding(form,source='amount'){
    if(!form)return;const field=form.querySelector('[data-reserve-funding]'),reserveSelect=field?.querySelector('[name="reserveId"]'),reserveAmount=field?.querySelector('[name="reserveAmount"]');if(!field||!reserveSelect||!reserveAmount)return;
    const total=Number(form.querySelector('[name="amount"]')?.value)||0,reserveId=reserveSelect.value,w=wallet(form.querySelector('[name="walletId"]')?.value||form.dataset.walletId),reserve=reserveId&&reserveById(w,reserveId);
    reserveAmount.disabled=!reserveId;reserveAmount.max=String(Math.max(0,total));
    if(!reserveId)reserveAmount.value='0';
    else if((source==='reserve'||source==='amount')&&form.dataset.reserveFullDefault!=='false'&&total>0){reserveAmount.value=String(total);form.dataset.reserveFullDefault='true'}
    const reserved=reserveId?Math.max(0,Number(reserveAmount.value)||0):0,regular=Math.max(0,total-reserved),summary=field.querySelector('[data-funding-breakdown]');
    if(summary){const reserveInvalid=reserveId&&(!reserve||reserved>total||reserved>reserveSpendable(profile(),w,reserve,form.dataset.id||'')+1e-8),accountInvalid=(w?.reserves||[]).length&&regular>walletAvailable(profile(),w,form.dataset.id||'')+1e-8,invalid=reserveInvalid||accountInvalid;summary.textContent='Account money '+money(regular)+' · Reserve '+money(reserved)+(invalid?' · check available funds':'');summary.classList.toggle('funding-invalid',!!invalid)}
  }
  function directSubcategories(parentId,includeArchived=false){
    const parent=cat(parentId);if(!parent)return [];
    return (profile()?.categories||[]).filter(c=>c.parentId===parentId&&c.type===parent.type&&(includeArchived||!c.archived));
  }
  function subcategoryPickerMarkup(parentId,selectedId='',includeArchived=false){
    const parent=cat(parentId),children=directSubcategories(parentId,includeArchived),selected=children.some(c=>c.id===selectedId)?selectedId:'';
    const choices='<button type="button" class="subcategory-choice '+(!selected?'selected':'')+'" data-subcategory-select="" aria-pressed="'+(!selected)+'"><span>?</span><small>None</small></button>'+children.map(c=>'<button type="button" class="subcategory-choice '+(selected===c.id?'selected':'')+'" data-subcategory-select="'+esc(c.id)+'" aria-pressed="'+(selected===c.id)+'"><span>'+esc(c.icon||'◦')+'</span><small>'+esc(c.name)+(c.archived?' · archived':'')+'</small></button>').join('')+(parent?'<button type="button" class="subcategory-choice subcategory-add" data-subcategory-add><span>＋</span><small>Add</small></button>':'');
    return '<input type="hidden" name="subcategoryId" value="'+esc(selected)+'"><div class="subcategory-choices" role="group" aria-label="Choose a subcategory">'+choices+'</div><div class="subcategory-inline-add" data-subcategory-create hidden><input type="text" data-subcategory-name maxlength="50" placeholder="Subcategory name" aria-label="New subcategory name"><button type="button" class="button button-primary" data-subcategory-save>Add</button><button type="button" class="button button-outline" data-subcategory-cancel>Cancel</button></div>';
  }
  function subcategoryFieldMarkup(parentId,selectedId='',includeArchived=false){
    return '<div class="form-field full subcategory-field"><label>Subcategory</label><div class="subcategory-picker" data-subcategory-picker data-parent-id="'+esc(parentId||'')+'" data-include-archived="'+(includeArchived?'true':'false')+'">'+subcategoryPickerMarkup(parentId,selectedId,includeArchived)+'</div></div>';
  }
  function updateSubcategoryPicker(picker,parentId,selectedId){
    if(!picker)return;const current=selectedId===undefined?picker.querySelector('[name="subcategoryId"]')?.value||'':selectedId;
    const includeArchived=picker.dataset.includeArchived==='true';picker.dataset.parentId=parentId||'';picker.innerHTML=subcategoryPickerMarkup(parentId,current,includeArchived);
  }
  function updateFormSubcategoryPickers(form){
    if(!form)return;const parentId=form.dataset.categoryId||form.querySelector('[name="categoryId"]')?.value||'';
    form.querySelectorAll('[data-subcategory-picker]').forEach(picker=>updateSubcategoryPicker(picker,parentId));
  }
  function addSubcategoryFromPicker(button){
    const picker=button.closest('[data-subcategory-picker]'),parent=cat(picker?.dataset.parentId),input=picker?.querySelector('[data-subcategory-name]'),name=String(input?.value||'').trim();
    if(!picker||!parent||!name){input?.focus();return}
    const p=profile(),item={id:uid(),name,type:parent.type,parentId:parent.id,icon:parent.icon||'✦',color:parent.color||'#7ca984',archived:false};
    p.categories=p.categories||[];p.categories.push(item);save();updateSubcategoryPicker(picker,parent.id,item.id);toast('Subcategory added');
  }
  function openTransactionEditor(id){
    const p=profile(),t=p?.transactions?.find(x=>x.id===id);if(!t)return;
    const allocation=t.type==='transfer'&&t.transferKind==='income-allocation',typeLabel=t.type==='income'?'Income':t.type==='expense'?'Expense':allocation?'Income allocation':'Transfer';
    const amount='<div class="form-field full"><label>Amount</label><input name="amount" type="number" min="0.01" step="any" inputmode="decimal" required value="'+esc(t.amount)+'"></div>';
    let fields='';
    if(t.type==='income'){const sourceId=t.categoryId||t.incomeSourceId;fields='<div class="form-field full"><label>Income source</label><select name="categoryId" required>'+transactionCategoryOptions('income',sourceId)+'</select></div>'+subcategoryFieldMarkup(sourceId,t.subcategoryId,true)+'<div class="form-field full"><label>Account · optional</label><select name="walletId">'+transactionWalletOptions(t.walletId,true)+'</select></div>';}
    else if(t.type==='expense')fields='<div class="form-field"><label>Expense category</label><select name="categoryId" required>'+transactionCategoryOptions('expense',t.categoryId)+'</select></div>'+subcategoryFieldMarkup(t.categoryId,t.subcategoryId,true)+'<div class="form-field"><label>Account</label><select name="walletId" required>'+transactionWalletOptions(t.walletId)+'</select></div>'+reserveFundingFieldMarkup(t.walletId,t.reserveId||'',t.reserveId?reserveFundedAmount(t):'0');
    else if(allocation)fields='<div class="form-field"><label>Income source</label><select name="incomeSourceId" required>'+transactionCategoryOptions('income',t.incomeSourceId||t.categoryId)+'</select></div><div class="form-field"><label>Account</label><select name="walletId" required>'+transactionWalletOptions(t.walletId)+'</select></div>';
    else fields='<div class="form-field"><label>From account</label><select name="walletId" required>'+transactionWalletOptions(t.walletId)+'</select></div><div class="form-field"><label>To account</label><select name="toWalletId" required>'+transactionWalletOptions(t.toWalletId)+'</select></div>';
    const comment=t.name||t.note||'';
    const html='<form class="transaction-edit-form" id="transactionEditForm" data-id="'+esc(id)+'" data-reserve-full-default="false"><p class="date-edit-summary">'+typeLabel+(isFuturePlanned(t)?' · Planned':'')+'</p><div class="form-grid">'+amount+fields+dateFieldMarkup(t.date)+'<div class="form-field full"><label>Comment</label><textarea name="comment" rows="2" maxlength="140" placeholder="Add a comment">'+esc(comment)+'</textarea></div></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary" type="submit">Save changes</button></div></form>';
    openModal('Edit transaction',html,true);updateFormSubcategoryPickers($('#transactionEditForm'));refreshReserveFunding($('#transactionEditForm'));
  }
  function openTransactionDuplicate(id){
    const t=profile()?.transactions?.find(x=>x.id===id);if(!t||t.archived)return;
    const allocation=t.type==='transfer'&&t.transferKind==='income-allocation',typeLabel=t.type==='income'?'Income':t.type==='expense'?'Expense':allocation?'Income allocation':'Transfer';
    const amount='<div class="form-field full"><label>Amount</label><input name="amount" type="number" min="0.01" step="any" inputmode="decimal" required value="'+esc(t.amount)+'"></div>';
    let fields='';
    if(t.type==='income'){
      const sourceId=t.categoryId||t.incomeSourceId;
      fields='<div class="form-field full"><label>Income source</label><select name="categoryId" required>'+transactionCategoryOptions('income',sourceId)+'</select></div>'+subcategoryFieldMarkup(sourceId,t.subcategoryId,true)+'<div class="form-field full"><label>Account · optional</label><select name="walletId">'+transactionWalletOptions(t.walletId,true)+'</select></div>';
    }else if(t.type==='expense'){
      fields='<div class="form-field"><label>Expense category</label><select name="categoryId" required>'+transactionCategoryOptions('expense',t.categoryId)+'</select></div>'+subcategoryFieldMarkup(t.categoryId,t.subcategoryId,true)+'<div class="form-field"><label>Account</label><select name="walletId" required>'+transactionWalletOptions(t.walletId)+'</select></div>'+reserveFundingFieldMarkup(t.walletId,t.reserveId||'',t.reserveId?reserveFundedAmount(t):'0');
    }else if(allocation){
      fields='<div class="form-field"><label>Income source</label><select name="incomeSourceId" required>'+transactionCategoryOptions('income',t.incomeSourceId||t.categoryId)+'</select></div><div class="form-field"><label>Account</label><select name="walletId" required>'+transactionWalletOptions(t.walletId)+'</select></div>';
    }else{
      fields='<div class="form-field"><label>From account</label><select name="walletId" required>'+transactionWalletOptions(t.walletId)+'</select></div><div class="form-field"><label>To account</label><select name="toWalletId" required>'+transactionWalletOptions(t.toWalletId)+'</select></div>';
    }
    const transferKind=allocation?'income-allocation':'';
    const html='<form class="transaction-edit-form" id="transactionDuplicateForm" data-type="'+esc(t.type)+'" data-transfer-kind="'+transferKind+'" data-reserve-full-default="false"><p class="date-edit-summary">New '+typeLabel.toLowerCase()+' · today</p><div class="form-grid">'+amount+fields+dateFieldMarkup(date())+'<div class="form-field full"><label>Comment · optional</label><textarea name="comment" rows="2" maxlength="140" placeholder="Add a comment">'+esc(t.name||t.note||'')+'</textarea></div></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary" type="submit">Create duplicate</button></div></form>';
    openModal('Duplicate transaction',html,false);updateFormSubcategoryPickers($('#transactionDuplicateForm'));refreshReserveFunding($('#transactionDuplicateForm'));
  }
  function setTransactionCategorySnapshot(target,c){target.categoryId=c.id;target.categoryName=c.name;target.categoryIcon=c.icon||'';target.categoryColor=c.color||''}
  function setTransactionSubcategorySnapshot(target,c){if(c){target.subcategoryId=c.id;target.subcategoryName=c.name;target.subcategoryIcon=c.icon||'';target.subcategoryColor=c.color||''}else{delete target.subcategoryId;delete target.subcategoryName;delete target.subcategoryIcon;delete target.subcategoryColor}}
  function setTransactionWalletSnapshot(target,key,w){if(w){target[key]=w.id;target[key==='walletId'?'walletName':'toWalletName']=w.name}else{delete target[key];delete target[key==='walletId'?'walletName':'toWalletName']}}
  function saveTransactionEdit(form,fd){
    const p=profile(),tx=p?.transactions?.find(t=>t.id===form.dataset.id);if(!p||!tx){toast('This transaction is no longer available');return false}
    const amount=Number(fd.get('amount')),newDate=fd.get('date');if(!(amount>0)||!Number.isFinite(amount)){toast('Enter a valid amount');return false}if(!parseDateKey(newDate)){toast('Choose a valid date');return false}
    const planned=newDate>date(),revised=Object.assign({},tx,{amount,date:newDate,name:String(fd.get('comment')||'').trim(),updatedAt:new Date().toISOString(),updatedBy:cloudUser?.id||null,updatedByName:memberDisplayName||cloudUser?.user_metadata?.full_name||'This device'});
    if(tx.type==='income'){
      const category=cat(fd.get('categoryId')),account=wallet(fd.get('walletId'));if(!category||category.type!=='income'){toast('Choose an income source');return false}
      const subcategory=cat(fd.get('subcategoryId'));if(fd.get('subcategoryId')&&(!subcategory||subcategory.parentId!==category.id||subcategory.type!=='income')){toast('Choose a subcategory under this income source');return false}
      setTransactionSubcategorySnapshot(revised,subcategory);
      setTransactionCategorySnapshot(revised,category);revised.incomeSourceId=category.id;revised.incomeSourceEffect='receipt';delete revised.reserveId;delete revised.reserveAmount;delete revised.transferKind;delete revised.sourceBalanceEffects;delete revised.toWalletId;delete revised.toWalletName;setTransactionWalletSnapshot(revised,'walletId',account);
    }else if(tx.type==='expense'){
      const category=cat(fd.get('categoryId')),account=wallet(fd.get('walletId'));if(!category||category.type!=='expense'||!account){toast('Choose an expense category and account');return false}
      const subcategory=cat(fd.get('subcategoryId'));if(fd.get('subcategoryId')&&(!subcategory||subcategory.parentId!==category.id||subcategory.type!=='expense')){toast('Choose a subcategory under this category');return false}
      const reserveId=String(fd.get('reserveId')||''),reserve=reserveId&&reserveById(account,reserveId),reserveAmount=reserveId?Number(fd.get('reserveAmount')||0):0,regularAmount=amount-reserveAmount;
      if(reserveId&&!reserve){toast('Choose a reserve in this account');return false}if(reserveAmount<0||reserveAmount>amount+1e-8){toast('The reserve amount must be between zero and the expense total');return false}
      if(reserveAmount>0&&reserveAmount>reserveSpendable(p,account,reserve,tx.id)+1e-8){toast('The reserve does not have enough money available for this expense');return false}
      if((account.reserves||[]).length&&regularAmount>walletAvailable(p,account,tx.id)+1e-8){toast('The account does not have enough unreserved money for this expense');return false}
      if(reserveAmount>0){revised.reserveId=reserve.id;revised.reserveAmount=reserveAmount}else{delete revised.reserveId;delete revised.reserveAmount}
      setTransactionSubcategorySnapshot(revised,subcategory);
      setTransactionCategorySnapshot(revised,category);delete revised.incomeSourceId;delete revised.incomeSourceEffect;delete revised.transferKind;delete revised.sourceBalanceEffects;delete revised.toWalletId;delete revised.toWalletName;setTransactionWalletSnapshot(revised,'walletId',account);
    }else if(tx.type==='transfer'&&tx.transferKind==='income-allocation'){
      const source=cat(fd.get('incomeSourceId')),account=wallet(fd.get('walletId'));if(!source||source.type!=='income'||!account){toast('Choose an income source and account');return false}
      const oldSource=tx.incomeSourceId||tx.categoryId,sameAllocation=source.id===oldSource&&amount===Number(tx.amount)&&planned===isFuturePlanned(tx);let effects=sameAllocation?clone(tx.sourceBalanceEffects||[]):null;
      if(!sameAllocation){const index=p.transactions.indexOf(tx);p.transactions.splice(index,1);try{effects=sourceBalanceEffects(p,source.id,amount,true)}finally{p.transactions.splice(index,0,tx)}}
      if(!effects){toast('Not enough unallocated income in this source');return false}
      setTransactionCategorySnapshot(revised,source);revised.incomeSourceId=source.id;revised.transferKind='income-allocation';revised.sourceBalanceEffects=effects;delete revised.reserveId;delete revised.reserveAmount;delete revised.incomeSourceEffect;delete revised.toWalletId;delete revised.toWalletName;setTransactionWalletSnapshot(revised,'walletId',account);
    }else if(tx.type==='transfer'){
      const from=wallet(fd.get('walletId')),to=wallet(fd.get('toWalletId'));if(!from||!to||from.id===to.id){toast('Choose two different accounts');return false}
      if((from.reserves||[]).length&&amount>walletAvailable(p,from,tx.id)+1e-8){toast('This transfer would use money already reserved or planned');return false}
      delete revised.categoryId;delete revised.categoryName;delete revised.categoryIcon;delete revised.categoryColor;setTransactionSubcategorySnapshot(revised,null);delete revised.reserveId;delete revised.reserveAmount;delete revised.incomeSourceId;delete revised.incomeSourceEffect;delete revised.transferKind;delete revised.sourceBalanceEffects;setTransactionWalletSnapshot(revised,'walletId',from);setTransactionWalletSnapshot(revised,'toWalletId',to);
    }else{toast('This transaction type cannot be edited');return false}
    if(planned){revised.planned=true;revised.balanceEffectsApplied=false}else{delete revised.planned;revised.balanceEffectsApplied=true}
    if(tx.type==='income'){
      const index=p.transactions.indexOf(tx);p.transactions[index]=revised;const valid=(p.categories||[]).filter(c=>c.type==='income').every(c=>directIncomeBalance(p,c.id)>=-1e-8);p.transactions[index]=tx;
      if(!valid){toast('This change would use more income than the source has available');return false}
    }
    if(tx.balanceEffectsApplied!==false)changeTransactionWalletBalances(p,tx,-1);
    const txIndex=p.transactions.indexOf(tx);p.transactions[txIndex]=revised;if(!planned)changeTransactionWalletBalances(p,revised,1);
    save();closeModal();render();toast(planned?'Changes saved · planned transaction':'Transaction updated');return true;
  }
  function transactionForm(type,categoryId,walletId,reserveId=''){
    type=type||'expense';const transfer=type==='transfer';const cid=categoryId||cats(type)[0]&&cats(type)[0].id;
    const wallets=(profile()?.wallets||[]).filter(w=>!w.archived),from=walletId||wallets[0]?.id,to=wallets.find(w=>w.id!==from);
    const categoryFields=transfer?'':'<div class="form-field '+(type==='income'?'full':'')+'"><label>'+(type==='income'?'Income source':'Category')+'</label><select name="categoryId">'+optCats(type,cid)+'</select>'+(type==='income'?'<small>Records income from this source in the selected period.</small>':'')+'</div>'+subcategoryFieldMarkup(cid);
    const reserveFields=type==='expense'?reserveFundingFieldMarkup(from,reserveId||''):'';
    return '<form id="transactionForm" data-reserve-full-default="'+(reserveId?'true':'false')+'"><div class="type-tabs">'+['expense','income','transfer'].map(t=>'<button type="button" class="type-tab '+(t===type?'active':'')+'" data-modal-type="'+t+'">'+(t==='transfer'?'Transfer':t[0].toUpperCase()+t.slice(1))+'</button>').join('')+'</div><div class="form-grid"><div class="form-field full"><label>Amount</label><input name="amount" type="number" min="1" step="any" placeholder="0" required></div>'+(transfer?'<div class="form-field"><label>From wallet</label><select name="walletId">'+optWallets(from)+'</select></div><div class="form-field"><label>To wallet</label><select name="toWalletId">'+optWallets(to&&to.id)+'</select></div>':categoryFields+(type==='income'?'':'<div class="form-field"><label>Wallet</label><select name="walletId">'+optWallets(walletId||from)+'</select></div>'+reserveFields))+dateFieldMarkup(date())+'<div class="form-field full"><label>Comment · optional</label><input name="comment" maxlength="140" placeholder="A little note"></div></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary" type="submit">Save transaction</button></div></form>';
  }
  function openTransaction(type,cid,wid,reserveId=''){if(!profile()){openProfileForm();toast('Create a profile first');return}openModal(type==='transfer'?'Move money':type==='income'?'Record income':reserveId?'Spend reserved money':'New transaction',transactionForm(type,cid,wid,reserveId));updateFormSubcategoryPickers($('#transactionForm'));refreshReserveFunding($('#transactionForm'));}
  function renderActivity(){
    const q=($('#activitySearch').value||'').toLowerCase(),filter=$('#typeFilter').value;
    const list=(profile()?.transactions||[]).slice().filter(t=>(filter==='archived'?!!t.archived:!t.archived&&(filter==='all'||t.type===filter))&&((t.name||'')+' '+(cat(t.categoryId)&&cat(t.categoryId).name||t.categoryName||'')+' '+(cat(t.subcategoryId)&&cat(t.subcategoryId).name||t.subcategoryName||'')+' '+(t.note||'')).toLowerCase().includes(q)).sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.createdAt||'').localeCompare(a.createdAt||''));
    $('#activityList').innerHTML=transactionListMarkup(list,null,'No transactions found. Try another search.');
  }
  function descendantCategoryIds(p,id){
    const ids=new Set([id]);let changed=true;
    while(changed){changed=false;(p?.categories||[]).forEach(c=>{if(c.parentId&&ids.has(c.parentId)&&!ids.has(c.id)){ids.add(c.id);changed=true}})}
    return ids;
  }
  function transactionsForItem(p,selection){
    if(!p||!selection)return [];
    if(selection.kind==='account')return (p.transactions||[]).filter(t=>t.walletId===selection.id||t.toWalletId===selection.id);
    const ids=descendantCategoryIds(p,selection.id);
    return (p.transactions||[]).filter(t=>ids.has(t.categoryId)||ids.has(t.subcategoryId)||ids.has(t.incomeSourceId)||(t.sourceBalanceEffects||[]).some(effect=>ids.has(effect.categoryId)));
  }
  function transactionInCategoryTree(p,t,id){const ids=descendantCategoryIds(p,id);return ids.has(t.categoryId)||ids.has(t.subcategoryId)}
  function categorySubcategoryBudgetStats(p,item,from,to){
    if(!p||!item||item.type!=='expense')return null;
    const start=parseDateKey(from),end=parseDateKey(to);if(!start||!end||from>to)return null;
    let actual=0,adjusted=0,spentAgainstLimits=0,remaining=0,overspending=0,configuredMonths=0;
    const cursor=new Date(start.getFullYear(),start.getMonth(),1),last=new Date(end.getFullYear(),end.getMonth(),1);
    for(let count=0;cursor<=last&&count<240;count++,cursor.setMonth(cursor.getMonth()+1)){
      const period=keyMonth(cursor),monthActual=categoryPeriodSpendFor(p,item.id,'expense',period,from,to);actual+=monthActual;
      const scopes=categoryBudgetScopes(p,item.id,period,from,to).filter(scope=>scope.limit.configured);
      if(!scopes.length)continue;
      configuredMonths++;
      scopes.forEach(scope=>{
        const limit=Number(scope.limit.amount)||0,spend=Number(scope.spent)||0;
        adjusted+=limit;spentAgainstLimits+=spend;remaining+=Math.max(0,limit-spend);overspending+=Math.max(0,spend-limit);
      });
    }
    const configured=configuredMonths>0,utilization=adjusted>0?Math.min(100,spentAgainstLimits/adjusted*100):spentAgainstLimits>0?100:0;
    return {actual,adjusted,spentAgainstLimits,remaining,overspending,configured,configuredMonths,utilization};
  }
  function renderSubcategoryDetails(p,item,rows,activeInRange,total){
    const section=$('#detailSubcategories'),list=$('#detailSubcategoryList');
    if(!section||!list)return;
    if(detailSelection?.kind!=='category'){section.hidden=true;list.innerHTML='';return}
    section.hidden=false;
    const children=(p.categories||[]).filter(c=>c.parentId===item.id&&c.type===item.type);
    const actualRows=activeInRange.filter(t=>t.type===item.type),shareTotal=actualRows.reduce((n,t)=>n+Number(t.amount||0),0),groups=[],assigned=new Set();
    children.forEach(child=>{
      const ids=descendantCategoryIds(p,child.id),childRows=actualRows.filter(t=>ids.has(t.categoryId)||ids.has(t.subcategoryId));
      childRows.forEach(t=>assigned.add(t.id));
      const amount=childRows.reduce((n,t)=>n+Number(t.amount||0),0),percent=shareTotal?Math.min(100,amount/shareTotal*100):0;
      const visibleRows=rows.filter(t=>ids.has(t.categoryId)||ids.has(t.subcategoryId));
      groups.push({item:child,amount,percent,rows:visibleRows});
    });
    const noneRows=actualRows.filter(t=>!assigned.has(t.id)),noneAmount=noneRows.reduce((n,t)=>n+Number(t.amount||0),0),noneVisibleRows=rows.filter(t=>t.type===item.type&&!children.some(child=>transactionInCategoryTree(p,t,child.id)));
    const reportColors=item.type==='expense'?categoryReportColorMap(p):null;
    const groupMarkup=(group,isNone=false)=>{
      const title=isNone?'None':group.item.name,percent=shareTotal?Math.min(100,(group.amount/shareTotal)*100):0,color=isNone?'#9aa19c':reportColors?.get(group.item.id)||group.item.color||item.color||'#7ca984';
      const controls=isNone?'':group.item.archived?'<button type="button" class="budget-edit-btn" data-edit-category="'+esc(group.item.id)+'">Edit</button><button type="button" class="budget-edit-btn" data-restore-category="'+esc(group.item.id)+'">Restore</button>':'<button type="button" class="budget-edit-btn" data-edit-category="'+esc(group.item.id)+'">Edit</button><button type="button" class="budget-edit-btn" data-archive-category="'+esc(group.item.id)+'">Archive</button>';
      const transactionRows=transactionListMarkup(group.rows,{kind:'category',id:isNone?item.id:group.item.id},'No transactions for this subcategory in the selected range.');
      if(item.type!=='expense')return '<article class="subcategory-detail-row'+(!isNone&&group.item.archived?' archived-row':'')+'"><div class="subcategory-detail-heading"><span class="category-icon" style="background:'+color+'20;color:'+esc(color)+'">'+(isNone?'?':esc(group.item.icon||'◦'))+'</span><span class="subcategory-detail-copy"><strong>'+esc(title)+(group.item?.archived?' · Archived':'')+'</strong><small>'+money(group.amount)+' · '+percent.toFixed(0)+'%</small></span><span class="subcategory-detail-actions">'+controls+'</span></div><div class="detail-track"><i style="width:'+percent.toFixed(2)+'%;--track:'+esc(color)+'"></i></div><details class="subcategory-history"><summary>'+group.rows.length+' transaction'+(group.rows.length===1?'':'s')+'</summary><div class="activity-list">'+transactionRows+'</div></details></article>';
      const budget=!isNone?categorySubcategoryBudgetStats(p,group.item,detailFrom,detailTo):null,hasLimit=!!budget?.configured,utilization=budget?.utilization||0,adjustedLabel=budget?.configuredMonths>1?'Adjusted budget · '+budget.configuredMonths+' months':'Adjusted monthly budget';
      const spendingShare='<div class="subcategory-spending-share"><span>Spending share</span><strong>'+percent.toFixed(0)+'% · '+money(group.amount)+'</strong></div>';
      const budgetDetails=budget?'<div class="subcategory-budget-metrics"><span><small>'+adjustedLabel+'</small><strong>'+(hasLimit?money(budget.adjusted):'No limit')+'</strong></span><span><small>Actual spending</small><strong>'+money(budget.actual)+'</strong></span><span><small>Remaining budget</small><strong>'+(hasLimit?money(budget.remaining):'—')+'</strong></span></div><div class="subcategory-budget-utilization"><div class="detail-track"><i style="width:'+utilization.toFixed(2)+'%;--track:'+esc(color)+'"></i></div><small>'+(hasLimit?utilization.toFixed(0)+'% of budget used':'No limit')+'</small></div>'+(budget.overspending>0?'<small class="subcategory-over-label">Overspending · '+money(budget.overspending)+'</small>':''):'';
      return '<article class="subcategory-detail-row'+(!isNone&&group.item.archived?' archived-row':'')+'"><div class="subcategory-detail-heading"><span class="category-icon" style="background:'+color+'20;color:'+esc(color)+'">'+(isNone?'?':esc(group.item.icon||'◦'))+'</span><span class="subcategory-detail-copy"><strong>'+esc(title)+(group.item?.archived?' · Archived':'')+'</strong></span><span class="subcategory-detail-actions">'+controls+'</span></div>'+spendingShare+budgetDetails+'<details class="subcategory-history"><summary>'+group.rows.length+' transaction'+(group.rows.length===1?'':'s')+'</summary><div class="activity-list">'+transactionRows+'</div></details></article>';
    };
    list.innerHTML=(children.length?groupMarkup({item:{name:'None'},amount:noneAmount,rows:noneVisibleRows},true):'')+groups.map(group=>groupMarkup(group)).join('')+(children.length?'':'<div class="empty-state">No subcategories yet. Add one to group this category’s transactions.</div>');
    $('#detailAddSubcategory').hidden=!item;
  }
  function categoryDetailBudgetSummary(p,item,from,to){
    if(!p||!item||item.type!=='expense'||!from||!to||from>to)return '';
    const start=new Date(from+'T12:00:00'),end=new Date(to+'T12:00:00');if(Number.isNaN(start.valueOf())||Number.isNaN(end.valueOf()))return '';
    let original=0,adjusted=0,spentAgainstLimits=0,remaining=0,overspent=0,configuredMonths=0,originalConfiguredMonths=0,actual=0;
    const cursor=new Date(start.getFullYear(),start.getMonth(),1),last=new Date(end.getFullYear(),end.getMonth(),1);
    for(let count=0;cursor<=last&&count<240;count++,cursor.setMonth(cursor.getMonth()+1)){
      const period=keyMonth(cursor),base=categoryOriginalMonthLimitSetting(p,item,period),limit=categoryEffectiveLimitSetting(p,item,period),monthSpend=categoryPeriodSpendFor(p,item.id,'expense',period,from,to);actual+=monthSpend;
      if(!limit.configured)continue;
      const scoped=categoryBudgetScopes(p,item.id,period,from,to),monthActual=scoped.reduce((sum,scope)=>sum+scope.spent,0);configuredMonths++;if(base.configured){original+=base.amount;originalConfiguredMonths++}adjusted+=limit.amount;spentAgainstLimits+=monthActual;remaining+=Math.max(0,limit.amount-monthActual);overspent+=Math.max(0,monthActual-limit.amount);
    }
    const defaultLimit=categoryDefaultLimitSetting(item),monthsLabel=configuredMonths>1?' · '+configuredMonths+' months':'',hasOriginal=originalConfiguredMonths>0,hasAdjusted=configuredMonths>0,originalDiff=hasOriginal!==hasAdjusted||original!==adjusted,originalText=hasOriginal?money(original):'No limit',originalMarkup=originalDiff?'<del>'+esc(originalText)+'</del>':esc(originalText);
    return '<span class="detail-budget-metric"><small>Default limit / month</small><strong>'+esc(budgetLimitText(defaultLimit))+'</strong></span><span class="detail-budget-metric"><small>Original monthly'+monthsLabel+'</small><strong>'+originalMarkup+'</strong></span><span class="detail-budget-metric"><small>Adjusted monthly'+monthsLabel+'</small><strong>'+esc(hasAdjusted?money(adjusted):'No limit')+'</strong></span><span class="detail-budget-result"><small>Actual '+money(actual)+' · Spent against limits '+money(spentAgainstLimits)+' · Remaining '+(configuredMonths?money(remaining):'—')+' · Over '+(configuredMonths?money(overspent):'—')+'</small></span>';
  }
  function renderItemDetails(){
    const p=profile(),selection=detailSelection;if(!p||!selection)return;
    const item=selection.kind==='account'?p.wallets?.find(w=>w.id===selection.id):p.categories?.find(c=>c.id===selection.id);
    if(!item){$('#detailTitle').textContent='Item unavailable';$('#detailActivityList').innerHTML='<div class="empty-state">This item was removed or is no longer in this profile.</div>';return}
    selection.name=item.name;$('#detailTitle').textContent=item.name;
    $('#detailKindLabel').textContent=selection.kind==='account'?'Account':item.type==='income'?'Income source':'Expense category';
    $('#detailBalanceLabel').textContent=selection.kind==='account'?'Current balance':item.type==='income'?'Income received · selected period':'Total expenses · selected period';
    const from=$('#detailFrom').value||detailFrom||dateOffset(0,1),to=$('#detailTo').value||detailTo||date();
    if($('#detailFrom').value!==from)$('#detailFrom').value=from;if($('#detailTo').value!==to)$('#detailTo').value=to;
    detailFrom=from;detailTo=to;
    const matching=transactionsForItem(p,selection),activeInRange=matching.filter(t=>!t.archived&&isActualTransaction(t)&&(!from||t.date>=from)&&(!to||t.date<=to));
    let total=selection.kind==='account'?effectiveWalletBalance(p,item):item.type==='income'?matching.filter(t=>t.type==='income'&&isActualTransaction(t)&&(!from||t.date>=from)&&(!to||t.date<=to)).reduce((n,t)=>n+Number(t.amount||0),0):activeInRange.filter(t=>t.type==='expense').reduce((n,t)=>n+Number(t.amount||0),0);
    $('#detailBalance').textContent=money(total);
    const detailBudget=$('#detailBudgetSummary');if(detailBudget){const budgetSummary=selection.kind==='category'?categoryDetailBudgetSummary(p,item,from,to):'';detailBudget.hidden=!budgetSummary;detailBudget.innerHTML=budgetSummary}
    const reservePanel=$('#accountReservePanel');
    if(selection.kind==='account'){
      reservePanel.hidden=false;
      renderAccountReserves(p,item);
    }else reservePanel.hidden=true;
    const query=($('#detailSearch').value||'').trim().toLowerCase(),filter=$('#detailTypeFilter').value;
    const rows=matching.filter(t=>(!from||t.date>=from)&&(!to||t.date<=to)&&(filter==='archived'?!!t.archived:!t.archived&&(filter==='all'||t.type===filter))&&((t.name||'')+' '+(t.note||'')+' '+(t.categoryName||'')+' '+(t.subcategoryName||'')+' '+(t.walletName||'')+' '+(t.toWalletName||'')).toLowerCase().includes(query)).sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.createdAt||'').localeCompare(a.createdAt||''));
    renderSubcategoryDetails(p,item,rows,activeInRange,total);
    $('#detailTransactionCount').textContent=rows.length+' record'+(rows.length===1?'':'s');
    $('#detailActivityList').innerHTML=transactionListMarkup(rows,selection,'No transactions in this date range.');
  }
  function openItemDetails(kind,id){
    const p=profile(),item=kind==='account'?p?.wallets?.find(w=>w.id===id):p?.categories?.find(c=>c.id===id);if(!p||!item)return;
    detailSelection={kind,id,name:item.name};detailFrom=dateOffset(0,1);detailTo=date();$('#detailSearch').value='';$('#detailTypeFilter').value='all';
    setView('item-details');
  }
  function editDetailItem(){
    if(!detailSelection)return;
    if(detailSelection.kind==='account')openModal('Edit account',walletForm(detailSelection.id));
    else{const item=cat(detailSelection.id);if(item)openModal('Edit category',categoryForm(item.type,item.id));}
  }
  function renderBudgets(){
    const p=profile(),key=budgetMonth||keyMonth(new Date()),cc=cats('expense'),totals=budgetScopeTotals(p,key),allActual=totalExpenseForMonth(key);
    const reportColors=categoryReportColorMap(p);
    $('#budgetMonth').value=key;
    $('#budgetSummary').innerHTML='<article class="summary-card"><div class="summary-top"><span>Budgeted</span></div><strong>'+money(totals.budget)+'</strong><small>'+esc(key)+'</small></article><article class="summary-card"><div class="summary-top"><span>Spent against limits</span></div><strong>'+money(totals.spent)+'</strong><small>All actual spending '+money(allActual)+'</small></article><article class="summary-card"><div class="summary-top"><span>Remaining</span></div><strong>'+money(totals.remaining)+'</strong><small>'+(totals.overspent?'Over limit '+money(totals.overspent):'Overspent '+money(0))+'</small></article>';
    const categoryDepth=c=>{let depth=0,parent=c.parentId,seen=new Set([c.id]);while(parent&&!seen.has(parent)){seen.add(parent);depth++;parent=cat(parent)?.parentId||''}return depth};
    $('#budgetsList').innerHTML=cc.slice().sort((a,b)=>categoryDepth(a)-categoryDepth(b)||(p.categories.indexOf(a)-p.categories.indexOf(b))).map(c=>{const original=categoryBudgetSetting(c,key),limitSetting=categoryEffectiveLimitSetting(p,c,key),limit=limitSetting.amount,scopes=categoryBudgetScopes(p,c.id,key),scopedSpend=scopes.reduce((sum,scope)=>sum+scope.spent,0),amount=limitSetting.configured?scopedSpend:categoryPeriodSpend(c.id,'expense',key),remaining=limit-amount,overspent=limitSetting.configured?Math.max(0,amount-limit):0,depth=categoryDepth(c),parent=c.parentId&&cat(c.parentId),categoryColor=reportColors.get(c.id)||c.color||'#7ca984';return '<div class="budget-category-row '+(depth?'budget-subcategory-row':'')+'" style="--budget-depth:'+depth+'"><div class="budget-cat"><span class="category-icon" style="background:'+esc(categoryColor)+'20;color:'+esc(categoryColor)+'">'+esc(c.icon||'◦')+'</span><span><strong>'+esc(c.name)+'</strong><small>'+(parent?'Subcategory of '+esc(parent.name):'Category')+'</small></span></div><span class="budget-row-track"><i style="width:'+(limitSetting.configured&&limit>0?Math.min(100,amount/limit*100):0)+'%;background:'+esc(categoryColor)+'"></i></span><span class="budget-row-number">Budgeted '+(limitSetting.configured?money(limit):'No limit')+' · Spent '+money(amount)+' · Remaining '+(limitSetting.configured?money(Math.max(0,remaining)):'—')+(overspent?' · Over by '+money(overspent):'')+'</span><label class="budget-limit-control"><span>Original</span><input type="number" inputmode="decimal" min="0" step="any" data-budget-category="'+esc(c.id)+'" value="'+(original.configured?esc(original.amount):'')+'" placeholder="No limit" aria-label="'+esc(c.name)+' original monthly limit"></label></div>'}).join('')||'<div class="empty-state">Add an expense category to set monthly limits.</div>';
    renderBudgetMoves(p,key);
  }
  function budgetMoveFormMarkup(p,key,editing){
    const categories=(p?.categories||[]).filter(c=>c.type==='expense'&&!c.archived),selectedSource=editing?(editing.fromReserveId?'@reserve|'+editing.fromWalletId+'|'+editing.fromReserveId:editing.fromCategoryId):categories[0]?.id||'',options=(selected)=>categories.map(c=>'<option value="'+esc(c.id)+'" '+(selected===c.id?'selected':'')+'>'+esc(c.name)+(c.parentId?' · '+esc((p.categories||[]).find(x=>x.id===c.parentId)?.name||'Subcategory'):'')+'</option>').join(''),reserveOptions=(p?.wallets||[]).filter(w=>!w.archived).flatMap(w=>(w.reserves||[]).filter(r=>reserveBalance(p,w,r)>0).map(r=>'<option value="@reserve|'+esc(w.id)+'|'+esc(r.id)+'" '+(selectedSource==='@reserve|'+w.id+'|'+r.id?'selected':'')+'>Reserve · '+esc(r.name||'Reserve')+' · '+esc(w.name)+'</option>')).join('');
    $('#budgetMoveFrom').innerHTML=options(selectedSource)+reserveOptions;$('#budgetMoveTo').innerHTML=options(editing?.toCategoryId||categories.find(c=>c.id!==categories[0]?.id)?.id||'');
    $('#budgetMoveAmount').value=editing?.amount||'';$('#budgetMoveComment').value=editing?.comment||'';$('#budgetMoveSubmit').textContent=editing?'Save edited move':'Move budget';$('#budgetMoveCancel').hidden=!editing;
  }
  function renderBudgetMoves(p,key){
    const moves=(p?.budgetMoves||[]).filter(move=>move.month===key).sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));
    const active=budgetMoveEditing?moves.find(move=>move.id===budgetMoveEditing&&move.kind==='move'):null;
    budgetMoveFormMarkup(p,key,active);$('#budgetMoveHistory').innerHTML=moves.map(move=>{
      if(move.kind==='move'){
        const status=budgetMoveStatus(p,move.id),source=(p.categories||[]).find(c=>c.id===move.fromCategoryId),sourceReserve=move.fromReserveId&&reserveById((p.wallets||[]).find(w=>w.id===move.fromWalletId),move.fromReserveId),destination=(p.categories||[]).find(c=>c.id===move.toCategoryId),from=budgetMoveSourceLabel(p,move),to=destination?.name||'Removed category',canEdit=(source?source.type==='expense'&&!source.archived:!!sourceReserve)&&!!destination&&!destination.archived;
        return '<article class="budget-move-row '+(status==='undone'?'is-undone':'')+'"><span class="budget-move-arrow">↔</span><span class="budget-move-copy"><strong>'+esc(from)+' → '+esc(to)+' · '+money(move.amount)+'</strong><small>'+esc(move.comment||'Budget move')+' · '+esc(move.authorName||'Household member')+' · '+esc(new Date(move.createdAt).toLocaleString())+(canEdit?'':' · category archived or in Trash; history kept')+'</small></span><span class="budget-move-actions">'+(status==='active'?(canEdit?'<button type="button" class="budget-edit-btn" data-edit-budget-move="'+esc(move.id)+'">Edit</button>':'')+'<button type="button" class="budget-edit-btn" data-undo-budget-move="'+esc(move.id)+'">Undo</button>':'<button type="button" class="budget-edit-btn" data-restore-budget-move="'+esc(move.id)+'">Restore</button>')+'</span></article>';
      }
      const target=(p.budgetMoves||[]).find(item=>item.id===move.targetId);return '<article class="budget-move-row budget-move-event"><span class="budget-move-arrow">'+(move.kind==='undo'?'↶':'↷')+'</span><span class="budget-move-copy"><strong>'+esc(move.kind==='undo'?'Undo':'Restore')+' · '+esc(target?.comment||'Budget move')+'</strong><small>'+esc(move.authorName||'Household member')+' · '+esc(new Date(move.createdAt).toLocaleString())+(move.comment?' · '+esc(move.comment):'')+'</small></span></article>';
    }).join('')||'<div class="empty-state">No budget changes for this month.</div>';
  }
  function budgetMoveAuthor(){return {authorId:cloudUser?.id||null,authorName:memberDisplayName||cloudUser?.user_metadata?.full_name||'This device'}}
  function appendBudgetMoveState(p,targetId,kind,comment=''){
    const state=budgetMoveState(p,targetId);if((kind==='undo'&&state.status!=='active')||(kind==='restore'&&state.status!=='undone'))return false;
    p.budgetMoves=p.budgetMoves||[];const sequence=(p.budgetMoves||[]).filter(event=>event.targetId===targetId&&(event.kind==='undo'||event.kind==='restore')).reduce((max,event)=>Math.max(max,Number(event.sequence)||0),0)+1;p.budgetMoves.push(Object.assign({id:uid(),kind,targetId,sequence,expectedEventId:state.lastEvent?.id||'',month:(p.budgetMoves||[]).find(x=>x.id===targetId)?.month||budgetMonth,comment:String(comment||'').trim(),createdAt:new Date().toISOString()},budgetMoveAuthor()));return true;
  }
  function undoBudgetMove(id){
    const p=profile(),move=p?.budgetMoves?.find(item=>item.id===id&&item.kind==='move');if(!p||!move||budgetMoveStatus(p,id)!=='active')return;
    const backup=clone(p.budgetMoves||[]);if(!appendBudgetMoveState(p,id,'undo'))return;
    if(move.editOf&&budgetMoveStatus(p,move.editOf)==='undone')appendBudgetMoveState(p,move.editOf,'restore','Restored before the edited move');
    try{assertBudgetRedistributions([p])}catch(error){p.budgetMoves=backup;toast(error.message);return}
    save();render();toast('Budget move undone');
  }
  function restoreBudgetMove(id){const p=profile(),move=p?.budgetMoves?.find(item=>item.id===id&&item.kind==='move');if(!p||!move||budgetMoveStatus(p,id)!=='undone')return;if(!appendBudgetMoveState(p,id,'restore'))return;save();render();toast('Budget move restored')}
  function saveBudgetMove(form,fd){
    const p=profile(),sourceValue=String(fd.get('fromCategoryId')||''),reserveParts=sourceValue.startsWith('@reserve|')?sourceValue.split('|'):null,fromWallet=reserveParts?.[1]&&wallet(reserveParts[1]),fromReserve=reserveParts?.[2]&&reserveById(fromWallet,reserveParts[2]),from=reserveParts?null:cat(sourceValue),to=cat(fd.get('toCategoryId')),amount=Number(fd.get('amount')),old=budgetMoveEditing&&p?.budgetMoves?.find(move=>move.id===budgetMoveEditing&&move.kind==='move');
    if(!p||(!from&&!fromReserve)||!to||to.type!=='expense'||to.archived||from&&(from.id===to.id||from.type!=='expense'||from.archived)){toast('Choose a valid active source and expense category');return false}
    if(!(amount>0)||!Number.isFinite(amount)){toast('Enter a valid amount');return false}
    if(from&&amount>categoryEffectiveLimit(p,from,budgetMonth,null,old?.id||'')+1e-8){toast('The source category does not have that much budget available');return false}
    const backup=clone(p.budgetMoves||[]),stamp=new Date().toISOString(),author=budgetMoveAuthor();p.budgetMoves=p.budgetMoves||[];
    if(old&&!appendBudgetMoveState(p,old.id,'undo','Edited'))return false;
    p.budgetMoves.push(Object.assign({id:uid(),kind:'move',month:budgetMonth,fromCategoryId:from?.id||'',fromCategoryName:from?.name||'',fromWalletId:fromWallet?.id||'',fromWalletName:fromWallet?.name||'',fromReserveId:fromReserve?.id||'',fromReserveName:fromReserve?.name||'',toCategoryId:to.id,amount,comment:String(fd.get('comment')||'').trim(),createdAt:stamp,editOf:old?.id||''},author));
    try{assertBudgetRedistributions([p])}catch(error){p.budgetMoves=backup;toast(error.message);return false}
    budgetMoveEditing='';save();render();toast(old?'Budget move updated':'Budget moved');return true;
  }
  function cancelBudgetMoveEdit(){budgetMoveEditing='';renderBudgets()}
  function renderAccountReserves(p,w){
    const reserved=walletReservedTotal(p,w),available=walletAvailable(p,w);
    $('#reserveSummary').innerHTML='<div><small>Total balance</small><strong>'+money(effectiveWalletBalance(p,w))+'</strong></div><div><small>Reserved</small><strong>'+money(reserved)+'</strong></div><div><small>Available</small><strong>'+money(available)+'</strong></div>';
    $('#reserveList').innerHTML=(w.reserves||[]).map(reserve=>{const balance=reserveBalance(p,w,reserve),spendable=reserveSpendable(p,w,reserve);return '<article class="reserve-row"><span class="reserve-mark">◉</span><span class="reserve-copy"><strong>'+esc(reserve.name||'Reserve')+'</strong><small>'+money(balance)+' reserved'+(spendable<balance?' · '+money(spendable)+' available to spend':'')+'</small></span><span class="reserve-actions"><button class="budget-edit-btn" type="button" data-reserve-action="add" data-wallet-id="'+esc(w.id)+'" data-reserve-id="'+esc(reserve.id)+'">Add</button><button class="budget-edit-btn" type="button" data-reserve-action="release" data-wallet-id="'+esc(w.id)+'" data-reserve-id="'+esc(reserve.id)+'" '+(spendable<=0?'disabled':'')+'>Release</button><button class="budget-edit-btn" type="button" data-reserve-action="spend" data-wallet-id="'+esc(w.id)+'" data-reserve-id="'+esc(reserve.id)+'" '+(spendable<=0?'disabled':'')+'>Spend</button></span></article>'}).join('')||'<div class="empty-state">No reserved money. Reserve part of this account balance when you need it.</div>';
  }
  function reserveForm(mode,walletId,reserveId){
    const w=wallet(walletId),r=reserveById(w,reserveId);if(!w)return;
    if(mode==='spend'){openTransaction('expense',cats('expense')[0]?.id,w.id,r?.id);return}
    if(mode==='new'||mode==='add'){
      const create=mode==='new', title=create?'Create reserve':'Add reserved money';
      const content='<form id="reserveForm" data-mode="'+mode+'" data-wallet-id="'+esc(w.id)+'" data-reserve-id="'+esc(r?.id||'')+'">'+(create?'<div class="form-field"><label>Reserve name</label><input name="name" required maxlength="60" placeholder="e.g. Emergency fund"></div>':'<p class="date-edit-summary">Adding money to '+esc(r?.name||'reserve')+'</p>')+'<div class="form-field"><label>Amount from '+esc(w.name)+' · '+money(walletAvailable(profile(),w))+' available</label><input name="amount" type="number" min="0.01" step="any" inputmode="decimal" required></div><div class="form-field"><label>Comment · optional</label><input name="comment" maxlength="140" placeholder="Optional note"></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary" type="submit">'+(create?'Reserve money':'Add to reserve')+'</button></div></form>';
      openModal(title,content);return;
    }
    const balance=r&&reserveSpendable(profile(),w,r)||0;if(!r)return;
    openModal('Release reserve','<form id="reserveForm" data-mode="release" data-wallet-id="'+esc(w.id)+'" data-reserve-id="'+esc(r.id)+'"><p class="date-edit-summary">'+esc(r.name)+' · '+money(balance)+' available to release.</p><div class="form-field"><label>Amount</label><input name="amount" type="number" min="0.01" max="'+balance+'" step="any" inputmode="decimal" required></div><div class="form-field"><label>Comment · optional</label><input name="comment" maxlength="140"></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary" type="submit">Release money</button></div></form>');
  }
  function saveReserve(form,fd){
    const p=profile(),mode=form.dataset.mode,w=wallet(form.dataset.walletId),amount=Number(fd.get('amount'));if(!p||!w||!(amount>0)||!Number.isFinite(amount)){toast('Enter a valid amount');return false}
    const originalReserves=Array.isArray(w.reserves)?clone(w.reserves):null,originalEvents=Array.isArray(w.reserveEvents)?clone(w.reserveEvents):null;
    let reserve=reserveById(w,form.dataset.reserveId);if(mode==='new'&&amount>walletAvailable(p,w)+1e-8){toast('There is not enough available account money to reserve that amount');return false}
    if(mode==='release'&&(!reserve||amount>reserveSpendable(p,w,reserve)+1e-8)){toast('That amount is no longer available to release');return false}
    if(mode==='new'){w.reserves=w.reserves||[];reserve={id:uid(),name:String(fd.get('name')||'').trim(),createdAt:new Date().toISOString(),...budgetMoveAuthor()};if(!reserve.name){toast('Enter a reserve name');return false}w.reserves.push(reserve)}
    if(mode==='add'&&(!reserve||amount>walletAvailable(p,w)+1e-8)){toast('There is not enough available account money to reserve that amount');return false}
    w.reserveEvents=w.reserveEvents||[];w.reserveEvents.push(Object.assign({id:uid(),reserveId:reserve.id,kind:mode==='release'?'release':'add',amount,comment:String(fd.get('comment')||'').trim(),date:date(),createdAt:new Date().toISOString()},budgetMoveAuthor()));
    try{assertReserveIntegrity([p])}catch(error){if(originalReserves)w.reserves=originalReserves;else delete w.reserves;if(originalEvents)w.reserveEvents=originalEvents;else delete w.reserveEvents;toast(error.message);return false}
    save();closeModal();render();toast(mode==='release'?'Money released':'Money reserved');return true;
  }
  function copyPreviousMonthBudgets(){
    const p=profile(),parts=(budgetMonth||keyMonth(new Date())).split('-').map(Number),previousDate=new Date(parts[0],parts[1]-2,1),previousKey=keyMonth(previousDate);
    if(!p)return;const originals=new Map(cats('expense').map(c=>[c.id,categoryBudgetSetting(c,previousKey)])),overrides=new Map(Array.from(originals,([id,setting])=>[id,setting.configured?setting.amount:null]));if(cats('expense').some(c=>effectiveCategoryBudgetSetting(p,c.id,budgetMonth,'',overrides).amount<-1e-8)||cats('expense').filter(c=>!c.parentId).some(c=>categoryRootBudgetSetting(p,c.id,budgetMonth,overrides).amount<-1e-8)){toast('The previous month’s original limits conflict with this month’s redistributions. Edit or undo the move first.');return}cats('expense').forEach(c=>{c.monthlyBudgets=Object.assign({},c.monthlyBudgets||{},{[budgetMonth]:overrides.get(c.id)})});
    save();renderBudgets();toast('Copied '+previousKey+' limits to '+budgetMonth);
  }
  function renderDebts(){
    const ds=profile()?.debts||[],owed=ds.filter(d=>d.direction==='owed_to_me').reduce((n,d)=>n+d.amount,0),owing=ds.filter(d=>d.direction==='owed_by_me').reduce((n,d)=>n+d.amount,0);
    $('#debtOverview').innerHTML='<article class="debt-hero"><small>Coming back to you</small><strong>'+money(owed)+'</strong><small>Across '+ds.filter(d=>d.direction==='owed_to_me').length+' balances</small></article><article class="debt-hero"><small>To pay back</small><strong>'+money(owing)+'</strong><small>Across '+ds.filter(d=>d.direction==='owed_by_me').length+' balances</small></article>';
    $('#debtsList').innerHTML=ds.map(d=>'<div class="debt-row"><span class="debt-avatar">'+esc(initials(d.name))+'</span><span><strong>'+esc(d.name)+'</strong><small>'+(d.direction==='owed_to_me'?'Owes you':'You owe')+(d.note?' · '+esc(d.note):'')+'</small></span><span class="debt-amount">'+money(d.amount)+'<small>Open balance</small></span><button class="debt-action" data-debt-action="'+d.id+'">Update</button></div>').join('')||'<div class="empty-state">No open balances.</div>';
  }
  function renderBudgetHistory(p,monthKeys){
    const host=$('#reportBudgetHistoryRows');if(!host)return;
    const keys=[...new Set(monthKeys||[])],rows=[];
    keys.forEach(monthKey=>(p?.categories||[]).filter(c=>c.type==='expense').forEach(c=>{
      const original=c.parentId?categoryBudgetSetting(c,monthKey):categoryBaseBudgetTreeSetting(p,c.id,monthKey),adjusted=categoryEffectiveLimitSetting(p,c,monthKey),scopes=categoryBudgetScopes(p,c.id,monthKey),actual=adjusted.configured?scopes.reduce((sum,scope)=>sum+scope.spent,0):categoryPeriodSpendFor(p,c.id,'expense',monthKey),overspent=adjusted.configured?Math.max(0,actual-adjusted.amount):0,remaining=adjusted.configured?Math.max(0,adjusted.amount-actual):null;
      if(original.configured||adjusted.configured||actual)rows.push('<tr><td>'+esc(dateLabel(monthKey+'-01',{month:'short',year:'numeric'}))+' · '+esc(c.name)+(c.parentId?' <small>subcategory</small>':'')+'</td><td>'+(original.configured?money(original.amount):'No limit')+'</td><td>'+(adjusted.configured?money(adjusted.amount):'No limit')+'</td><td>'+money(actual)+'</td><td>'+(remaining===null?'—':money(remaining))+'</td><td class="'+(overspent?'budget-over-value':'')+'">'+(adjusted.configured?money(overspent):'—')+'</td></tr>');
    }));
    host.innerHTML=rows.length?'<div class="budget-history-table-wrap"><table class="budget-history-table"><thead><tr><th>Month · category</th><th>Original</th><th>Adjusted</th><th>Actual</th><th>Remaining</th><th>Over</th></tr></thead><tbody>'+rows.join('')+'</table></div>':'<p class="budget-history-empty">No budget or expense history in this period.</p>';
  }
  function renderBudgetMoveHistory(p,monthKeys){
    const host=$('#reportBudgetMoveHistory');if(!host)return;
    const keys=new Set(monthKeys||[]),moves=(p?.budgetMoves||[]).filter(event=>keys.has(event.month||(p?.budgetMoves||[]).find(move=>move.id===event.targetId)?.month)).sort((a,b)=>(b.month||'').localeCompare(a.month||'')||(b.createdAt||'').localeCompare(a.createdAt||''));
    const rows=moves.map(event=>{
      const move=event.kind==='move'?event:(p?.budgetMoves||[]).find(item=>item.kind==='move'&&item.id===event.targetId);if(!move)return '';
      const to=(p?.categories||[]).find(item=>item.id===move.toCategoryId),from=budgetMoveSourceLabel(p,move),destination=to?.name||move.toCategoryName||'Removed category',note=event.kind==='move'?(move.comment||move.reason||move.description||move.note||''):event.comment||'',status=event.kind==='move'&&budgetMoveStatus(p,move.id)==='undone'?' · undone':'',flow=from+' → '+destination,line=event.kind==='undo'?'Undo · '+flow+' · '+money(move.amount)+(note?' · '+note:''):event.kind==='restore'?'Restore · '+flow+' · '+money(move.amount)+(note?' · '+note:''):flow+(note?' · '+note:' · moved '+money(move.amount))+status,recordedAt=event.createdAt||move.createdAt||'',meta=[recordedAt?dateLabel(recordedAt.slice(0,10)):'',event.authorName||move.authorName||'Household member'].filter(Boolean).join(' · ');
      return '<li class="budget-history-move-row"><span class="budget-history-move-text">'+esc(line)+'</span><small class="budget-history-move-meta">'+esc(meta)+'</small></li>';
    }).filter(Boolean).join('');
    host.innerHTML=rows?'<ul class="budget-history-move-list">'+rows+'</ul>':'<p class="budget-history-empty">No redistribution history in this reporting period.</p>';
  }
  function renderReports(){
    const s=sums();$('#reportKpis').innerHTML='<div class="report-kpi"><small>Income this month</small><strong class="income-total">'+money(s.income)+'</strong></div><div class="report-kpi"><small>Expenses this month</small><strong>'+money(s.expense)+'</strong></div><div class="report-kpi"><small>Transfers this month</small><strong class="amount-transfer">'+money(s.transfer)+'</strong></div><div class="report-kpi"><small>Difference</small><strong class="income-total">'+money(s.income-s.expense)+'</strong></div>';
    const plannedTotals={income:0,expense:0,transfer:0},plannedRows=(profile()?.transactions||[]).filter(t=>t.date.slice(0,7)===keyMonth(month)&&isFuturePlanned(t));plannedRows.forEach(t=>{if(Object.prototype.hasOwnProperty.call(plannedTotals,t.type))plannedTotals[t.type]+=Number(t.amount||0)});const plannedParts=[['income','Income'],['expense','Expenses'],['transfer','Transfers']].filter(([type])=>plannedTotals[type]>0).map(([type,label])=>label+' '+money(plannedTotals[type]));$('#plannedReportSummary').hidden=!plannedRows.length;$('#plannedReportSummary').textContent=plannedRows.length?'Planned this month · '+plannedParts.join(' · ')+' · excluded from actual totals':'';
    const count=$('#reportPeriod').value==='six'?6:1,periods=[],reportToday=new Date();
    for(let i=count-1;i>=0;i--){const d=new Date(reportToday.getFullYear(),reportToday.getMonth()-i,1),m=sums(d);periods.push({date:d,label:d.toLocaleDateString('en-US',{month:'short'}),income:m.income,expense:m.expense})}
    const p=profile(),reportMonths=periods.map(period=>keyMonth(period.date)),reportColors=categoryReportColorMap(p),roots=cats('expense').filter(c=>!c.parentId);
    const periodActual=roots.map(c=>({c,n:reportMonths.reduce((sum,key)=>sum+categoryPeriodSpendFor(p,c.id,'expense',key),0),color:reportColors.get(c.id)||c.color||'#7ca984'})).filter(item=>item.n>0);
    const periodBudget=roots.map(c=>({c,n:reportMonths.reduce((sum,key)=>{const setting=categoryEffectiveLimitSetting(p,c,key);return sum+(setting.configured?setting.amount:0)},0),color:reportColors.get(c.id)||c.color||'#7ca984'})).filter(item=>item.n>0);
    const donutMarkup=(items,caption)=>{
      const total=items.reduce((sum,item)=>sum+item.n,0),hasData=items.length>0&&total>0;let angle=0;
      const stops=hasData?items.map(item=>{const start=angle;angle+=item.n/total*100;return esc(item.color)+' '+start+'% '+angle+'%'}):[];
      return '<div class="donut-chart'+(hasData?'':' is-empty')+'"'+(hasData?' style="background:conic-gradient('+stops.join(',')+')"':'')+'><div class="donut-center">'+money(total)+'<small>'+esc(caption)+'</small></div></div>';
    };
    $('#categoryChart').innerHTML=donutMarkup(periodActual,'spent');
    $('#plannedBudgetChart').innerHTML=donutMarkup(periodBudget,'planned');
    const actualById=new Map(periodActual.map(item=>[item.c.id,item.n])),budgetById=new Map(periodBudget.map(item=>[item.c.id,item.n])),sharedCategories=roots.filter(item=>(actualById.get(item.id)||0)>0||(budgetById.get(item.id)||0)>0);
    $('#sharedCategoryLegend').innerHTML=sharedCategories.map(item=>'<div class="report-shared-legend-row"><i style="--legend:'+esc(reportColors.get(item.id)||item.color||'#7ca984')+'"></i><span>'+esc(item.name)+'</span></div>').join('')||'<span class="report-shared-legend-empty">No category spending or budgets in this period.</span>';
    const max=Math.max(1,...periods.map(x=>Math.max(x.income,x.expense)));
    $('#lineChart').innerHTML='<div style="height:190px;display:grid;grid-template-columns:repeat('+periods.length+',1fr);gap:8px;padding:12px 4px 0;border-bottom:1px solid #eef0f1">'+periods.map(x=>'<div style="height:100%;display:grid;grid-template-rows:1fr auto;align-items:end;min-width:0"><div style="height:100%;display:flex;align-items:end;justify-content:center;gap:4px"><i title="Income '+money(x.income)+'" style="width:20%;height:'+Math.max(2,x.income/max*100)+'%;background:#81aa8b;border-radius:4px 4px 0 0"></i><i title="Spending '+money(x.expense)+'" style="width:20%;height:'+Math.max(2,x.expense/max*100)+'%;background:#d6a36c;border-radius:4px 4px 0 0"></i></div><small style="font-size:8px;color:#99a29b;text-align:center;padding:4px 0">'+x.label+'</small></div>').join('')+'</div>';
    $('#reportCategoryDetails').innerHTML=cats('expense').filter(c=>!c.parentId).map(c=>{const categoryColor=reportColors.get(c.id)||c.color||'#7ca984',limit=categoryEffectiveLimitSetting(profile(),c,keyMonth(month)),amount=limit.configured?categoryBudgetScopes(profile(),c.id,keyMonth(month)).reduce((sum,scope)=>sum+scope.spent,0):spent(c.id);return '<div class="detail-budget-row"><span class="category-info"><span class="category-icon" style="background:'+categoryColor+'20;color:'+categoryColor+'">'+esc(c.icon)+'</span><strong>'+esc(c.name)+'</strong></span><span class="detail-track"><i style="width:'+(limit.configured&&limit.amount>0?Math.min(100,amount/limit.amount*100):0)+'%;--track:'+categoryColor+'"></i></span><span class="detail-number">'+money(amount)+(limit.configured?' / '+money(limit.amount):'')+'</span></div>'}).join('');
    renderBudgetHistory(p,reportMonths);renderBudgetMoveHistory(p,reportMonths);
  }
  function renderSettings(){
    $('#currencySetting').value=profile()?.currency||'KZT';$('#currencySetting').disabled=!profile();$('#themeLabel').textContent=state.theme==='dark'?'Dark':'Light';$('#themeSetting').classList.toggle('on',state.theme==='dark');
    $('#demoCleanupPanel').hidden=demoCleanupDone||(!demoTransactionReviewRows().length&&!demoAssetReviewRows().length);
    $('#profileList').innerHTML=state.profiles.map(p=>'<div class="profile-row"><span class="profile-avatar">'+esc(initials(p.name))+'</span><strong>'+esc(p.name)+'</strong><small>'+(p.id===state.current?'Current profile':'Local profile')+'</small></div>').join('')||'<p class="empty-state">No profiles yet.</p>';
    renderTrashSettings();
    updateAccountUI();
  }
  const iconLibrary=[
    ['🏠','Home','house household housing'],['🛒','Shopping cart','groceries shopping basket'],['🚗','Car','car auto transport vehicle'],['🛍️','Shopping bags','shopping retail bags'],['💊','Medicine','healthcare pharmacy medicine pills'],['☕','Coffee','coffee cafe drinks'],['✦','Sparkle','general favorite'],['💼','Briefcase','work business office'],['🌱','Plant','garden plant nature'],['💳','Bank card','banking card debit credit borrowing'],['💵','Cash','banking cash money bills'],['🎁','Gift','gifts presents celebration'],['💀','Skull','skull debt finance loan'],['☠️','Skull and crossbones','skull crossbones debt finance'],
    ['🐱','Cat','cats pets animal'],['🐶','Dog','dogs pets animal'],['🐾','Paw prints','paw pet animal veterinary vet'],['🦴','Pet food','pet food animal supplies'],['🩺','Veterinarian','veterinary vet animal clinic healthcare doctor'],['🐕‍🦺','Service dog','dog pet veterinary animal'],
    ['🎓','Graduation cap','education graduation school university'],['📚','Books','education books reading library'],['✏️','Pencil','education stationery writing school'],['📖','Course book','education courses class learning'],['🖊️','Pen','education stationery writing office'],['📓','Notebook','education stationery notes school'],['📐','Ruler','education stationery geometry school'],['🧑‍🏫','Teacher','education teacher courses class tutor'],['🧮','Abacus','education math learning school'],['🔬','Microscope','education science laboratory research'],
    ['🍎','Apple','food fruit groceries produce'],['🍌','Banana','food fruit groceries produce'],['🍔','Burger','food restaurant fast food'],['🍕','Pizza','food restaurant takeaway'],['🍗','Meal','food dinner meat groceries'],['🍳','Breakfast','food cooking eggs kitchen'],['🍜','Noodles','food soup restaurant'],['🥐','Bakery','food bread pastry groceries'],['🍿','Popcorn','food snack movie cinema'],['🧁','Cupcake','food dessert bakery'],['🥛','Milk','food dairy groceries'],['🥗','Salad','food vegetables healthy groceries'],['🍣','Sushi','food seafood restaurant'],['🫖','Tea pot','food tea cafe drinks'],['🥤','Soft drink','food beverage drinks'],['🍺','Beer','food drinks bar'],['🍸','Cocktail','food drinks bar'],['🍽️','Dining','food restaurant meals'],['🧀','Cheese','food dairy groceries'],['🍯','Honey','food groceries pantry'],
    ['🧺','Basket','shopping market laundry household'],['🏪','Store','shopping shop retail'],['🧾','Installment receipt','shopping banking bill invoice debt installment credit payment'],['📦','Parcel','shopping delivery package'],['🏷️','Price tag','shopping discount sale'],
    ['🚕','Taxi','transport taxi ride'],['🚌','Bus','transport public transit'],['🚆','Train','transport rail transit'],['🚇','Metro','transport subway transit'],['🚲','Bicycle','transport bike cycling'],['🏍️','Motorcycle','transport motorbike'],['🛴','Scooter','transport scooter mobility'],['🚚','Truck','transport moving delivery'],['🚁','Helicopter','transport travel aircraft'],['🚢','Ship','transport boat cruise travel'],['✈️','Airplane','transport travel flight'],['⛽','Fuel','transport gas fuel petrol'],['🅿️','Parking','transport parking car'],['🚦','Traffic','transport road driving'],
    ['🏥','Hospital','healthcare hospital clinic medical'],['🦷','Tooth','healthcare dental dentist'],['🩹','Bandage','healthcare first aid medical'],['🧴','Personal care','healthcare hygiene skincare'],['👓','Glasses','healthcare vision optician'],['🧠','Mind and wellbeing','healthcare therapy wellbeing'],['🦽','Mobility aid','healthcare accessibility mobility'],['🚑','Ambulance','healthcare emergency medical'],['🧘','Wellbeing','healthcare yoga wellness'],
    ['⚽','Soccer','sports football ball'],['🏀','Basketball','sports basketball ball'],['⚾','Baseball','sports baseball'],['🎾','Tennis','sports tennis'],['🎳','Bowling','sports bowling'],['🏋️','Weights','sports gym exercise fitness'],['🏆','Trophy','sports awards competition'],['🎿','Skiing','sports skiing winter'],['🏂','Snowboarding','sports snowboard winter'],['🏸','Badminton','sports badminton'],['🥊','Boxing','sports boxing fitness'],['🚴','Cycling','sports cycling exercise'],['🏊','Swimming','sports swimming pool'],
    ['🎮','Game controller','hobby gaming electronics entertainment'],['🎸','Guitar','hobby music guitar instrument'],['🎹','Piano','hobby music piano instrument'],['🎨','Art palette','hobby art crafts painting'],['🎬','Movie slate','hobby cinema movie entertainment'],['🎥','Video camera','hobby video filming'],['🎲','Dice','hobby games board games'],['🎣','Fishing','hobby fishing outdoors'],['📷','Camera','hobby photography electronics'],['🎧','Headphones','hobby music audio electronics'],['🎤','Microphone','hobby music karaoke'],['🧵','Thread','hobby crafts sewing'],['🪴','Potted plant','hobby garden plants'],['🎼','Music notes','hobby music lessons'],
    ['🎒','Backpack','travel school hiking bag'],['🧳','Suitcase','travel luggage vacation'],['🏖️','Beach','travel vacation holiday'],['🌴','Palm tree','travel tropical vacation'],['🏕️','Camping','travel outdoors camping'],['🗺️','Map','travel navigation trip'],['🏔️','Mountain','travel hiking outdoors'],['🏨','Hotel','travel lodging accommodation'],['🛳️','Passenger ship','travel cruise boat'],['🛫','Departure','travel airport flight'],['⛺','Tent','travel camping outdoors'],
    ['📱','Phone','electronics mobile phone device'],['💻','Laptop','electronics computer device'],['🖥️','Desktop computer','electronics computer monitor'],['📺','Television','electronics tv media'],['🔋','Battery','electronics power device'],['🔌','Plug','electronics electricity power'],['⌚','Watch','electronics wearable time'],['🖨️','Printer','electronics office printing'],['💡','Light bulb','electronics household lighting'],['🎛️','Controls','electronics audio equipment'],['📡','Antenna','electronics communication'],
    ['🧹','Broom','household cleaning home'],['🔧','Wrench','household repair tools maintenance'],['🪛','Screwdriver','household repair tools maintenance'],['🪑','Chair','household furniture home'],['🛏️','Bed','household bedroom furniture'],['🚿','Shower','household water bathroom'],['🧽','Sponge','household cleaning supplies'],['🔑','Key','household locksmith home'],['🧯','Fire extinguisher','household safety home'],['🗑️','Trash bin','household waste cleaning'],['🪟','Window','household home repair'],['🪞','Mirror','household home decor'],['🛠️','Tools','household repair maintenance'],
    ['🎈','Balloon','gifts party celebration'],['🎂','Birthday cake','gifts birthday celebration'],['💐','Flowers','gifts flowers celebration'],['💌','Greeting card','gifts card celebration'],
    ['👕','T-shirt','clothing apparel clothes'],['👗','Dress','clothing apparel fashion'],['👟','Sneakers','clothing shoes footwear'],['👠','Heels','clothing shoes fashion'],['🧥','Coat','clothing outerwear apparel'],['👖','Jeans','clothing pants apparel'],['🧦','Socks','clothing apparel'],['🧤','Gloves','clothing winter apparel'],['🧢','Cap','clothing hat apparel'],['🧣','Scarf','clothing winter apparel'],['👞','Shoes','clothing footwear apparel'],
    ['🏦','Bank','banking finance money credit'],['🏧','ATM','banking cash withdrawal credit'],['🪙','Coins','banking savings money'],['💰','Money bag','banking savings finance'],['💸','Debt payment','banking payments finance debt repayment loan credit'],['🪪','Identity card','banking identity documents'],['💱','Currency exchange','banking currency exchange'],['📈','Investments','banking finance investments'],['🔒','Secure account','banking security finance']
  ];
  const iconDetails=new Map();iconLibrary.forEach(([glyph,label,terms])=>{if(!iconDetails.has(glyph))iconDetails.set(glyph,{label,terms})});
  const iconSet=Array.from(iconDetails.keys());
  function iconPickerMarkup(selected){
    const options=iconSet.slice();if(selected&&!iconDetails.has(selected))options.unshift(selected);
    const buttons=options.map(glyph=>{const info=iconDetails.get(glyph)||{label:'Current icon',terms:'saved current selection'},name=info.label+' '+info.terms;return '<button class="icon-option '+(icon===glyph?'selected':'')+'" type="button" data-icon="'+esc(glyph)+'" data-icon-terms="'+esc(name.toLowerCase())+'" aria-label="'+esc(info.label)+'" title="'+esc(info.label)+'" aria-pressed="'+(icon===glyph)+'">'+esc(glyph)+'</button>'}).join('');
    return '<div class="icon-picker"><input class="icon-search" type="search" data-icon-search placeholder="Search icons" aria-label="Search icons"><div class="icon-options" role="group" aria-label="Available icons">'+buttons+'</div><p class="icon-search-empty" hidden>No matching icons.</p></div>';
  }
  const colors=['#7ca984','#d3a46f','#8670b4','#78a5bb','#d07e74','#91a9ce','#c594b2','#8b9b71','#488e78','#bd7550','#617bb0','#c56b83','#9c8751','#6e9db0','#a8739d','#647d62','#cd9d42','#4f999a','#a45f59','#827da8'];
  const reportFallbackColors=['#91aed0','#d59db5','#a69acc','#94b59c','#e2c66d','#82afb1','#d08e82','#a0aed0','#c2a47c','#9e8fad','#92a89a','#c48b9f'];
  function colorToHex(value){
    if(typeof value!=='string'||!/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(value))return null;
    return value.length===4?'#'+[...value.slice(1)].map(char=>char+char).join('').toLowerCase():value.toLowerCase();
  }
  function pastelReportColor(value){
    const hex=colorToHex(value);if(!hex)return null;
    const rgb=[1,3,5].map(index=>parseInt(hex.slice(index,index+2),16)/255),max=Math.max(...rgb),min=Math.min(...rgb),delta=max-min;
    let hue=0;if(delta){if(max===rgb[0])hue=60*(((rgb[1]-rgb[2])/delta)%6);else if(max===rgb[1])hue=60*((rgb[2]-rgb[0])/delta+2);else hue=60*((rgb[0]-rgb[1])/delta+4)}
    if(hue<0)hue+=360;
    const saturation=.44,lightness=.70,chroma=(1-Math.abs(2*lightness-1))*saturation,x=chroma*(1-Math.abs((hue/60)%2-1)),offset=lightness-chroma/2;
    const sector=hue/60,base=sector<1?[chroma,x,0]:sector<2?[x,chroma,0]:sector<3?[0,chroma,x]:sector<4?[0,x,chroma]:sector<5?[x,0,chroma]:[chroma,0,x];
    return '#'+base.map(channel=>Math.round((channel+offset)*255).toString(16).padStart(2,'0')).join('');
  }
  function hslReportColor(hue){
    const h=((hue%360)+360)%360/360,s=.36,l=.72,k=n=>(n+h*12)%12,a=s*Math.min(l,1-l),channel=n=>l-a*Math.max(-1,Math.min(k(n)-3,Math.min(9-k(n),1)));
    return '#'+[channel(0),channel(8),channel(4)].map(value=>Math.round(255*value).toString(16).padStart(2,'0')).join('');
  }
  function stableFallbackColor(id,used){
    let hash=0;for(const char of String(id||''))hash=(hash*31+char.charCodeAt(0))>>>0;
    for(let offset=0;offset<reportFallbackColors.length;offset++){
      const candidate=reportFallbackColors[(hash+offset*7)%reportFallbackColors.length];
      if(!used.has(candidate.toLowerCase()))return candidate;
    }
    for(let offset=0;offset<360;offset++){
      const candidate=hslReportColor((hash+offset*137)%360);
      if(!used.has(candidate.toLowerCase()))return candidate;
    }
    return '#91a8bd';
  }
  function categoryReportColorMap(p){
    const items=(p?.categories||[]).filter(c=>c.type==='expense'&&!c.archived),map=new Map(),roots=items.filter(c=>!c.parentId||!items.some(parent=>parent.id===c.parentId)).slice().sort((a,b)=>String(a.id).localeCompare(String(b.id))),usedRoots=new Set();
    const roleColors={debt:'#e2c66d',gifts:'#d59db5',food:'#94b59c',transport:'#91aed0',health:'#a69acc',education:'#a0aed0',home:'#c2a47c'};
    const choose=(item,used)=>{const role=roleColors[String(item.name||'').trim().toLowerCase()],preferred=role||pastelReportColor(item.color),color=preferred&&!used.has(preferred.toLowerCase())?preferred:stableFallbackColor(item.id,used);used.add(color.toLowerCase());map.set(item.id,color);return color};
    roots.forEach(root=>choose(root,usedRoots));
    const depth=item=>{let value=0,parent=item.parentId,seen=new Set([item.id]);while(parent&&!seen.has(parent)){seen.add(parent);value++;parent=items.find(c=>c.id===parent)?.parentId||''}return value};
    items.filter(item=>!map.has(item.id)).sort((a,b)=>depth(a)-depth(b)||String(a.id).localeCompare(String(b.id))).forEach(item=>{
      const parentColor=map.get(item.parentId)||'#91a8bd',used=new Set([parentColor.toLowerCase()]);
      items.filter(sibling=>sibling.parentId===item.parentId&&map.has(sibling.id)).forEach(sibling=>used.add(map.get(sibling.id).toLowerCase()));choose(item,used);
    });
    return map;
  }
  function defaultCategoryColor(type,parentId=''){
    if(type!=='expense')return colors[0];const p=profile(),used=new Set();
    (p?.categories||[]).filter(item=>item.type==='expense'&&!item.archived&&(parentId?item.parentId===parentId:!item.parentId)).forEach(item=>{if(item.color)used.add(String(item.color).toLowerCase())});
    if(parentId){const parent=cat(parentId);if(parent?.color)used.add(String(parent.color).toLowerCase())}
    return colors.find(candidate=>!used.has(candidate.toLowerCase()))||stableFallbackColor(parentId||uid(),used);
  }
  function categoryForm(type,id,parentId){
    const old=id&&cat(id),selectedParent=old?old.parentId||'':parentId||'',excluded=id?descendantCategoryIds(profile(),id):new Set(),parentChoices=(profile()?.categories||[]).filter(c=>c.type===type&&c.id!==id&&!excluded.has(c.id));icon=old&&old.icon||iconSet[0];color=old&&old.color||defaultCategoryColor(type,selectedParent);
    const parentOptions='<option value="" '+(!selectedParent?'selected':'')+'>None · top level</option>'+(selectedParent&&!parentChoices.some(c=>c.id===selectedParent)?'<option value="'+esc(selectedParent)+'" selected>Existing parent · unavailable</option>':'')+parentChoices.map(c=>'<option value="'+esc(c.id)+'" '+(selectedParent===c.id?'selected':'')+'>'+(c.parentId?'↳ ':'')+esc(c.name)+(c.archived?' · archived':'')+'</option>').join('');
    const budgetContext=old&&type==='expense'?(()=>{const p=profile(),period=budgetMonth||keyMonth(new Date()),fallback=categoryDefaultLimitSetting(old),original=categoryOriginalMonthLimitSetting(p,old,period),adjusted=categoryEffectiveLimitSetting(p,old,period),changed=original.configured!==adjusted.configured||original.amount!==adjusted.amount;return '<div class="category-budget-context" aria-label="Budget limits"><div><small>Default limit</small><strong>'+esc(budgetLimitText(fallback))+'</strong></div><div><small>Original monthly · '+esc(dateLabel(period+'-01',{month:'short',year:'numeric'}))+'</small><strong>'+(changed&&original.configured?'<del>'+esc(money(original.amount))+'</del>':esc(budgetLimitText(original)))+'</strong></div><div><small>Adjusted monthly · '+esc(dateLabel(period+'-01',{month:'short',year:'numeric'}))+'</small><strong>'+esc(budgetLimitText(adjusted))+'</strong></div><small class="category-budget-context-note">Monthly limits can be changed in Report → Budgets.</small></div>'})():'';
    return '<form id="categoryForm" data-type="'+type+'" data-id="'+(id||'')+'"><div class="form-field"><label>Name</label><input name="name" required value="'+esc(old&&old.name||'')+'" placeholder="e.g. Family outings"></div><div class="form-field"><label>Subcategory of</label><select name="parentId">'+parentOptions+'</select></div><div class="form-field"><label>Icon</label>'+iconPickerMarkup(icon)+'</div><div class="form-field"><label>Color</label><div class="color-options">'+colors.map(c=>'<button class="color-option '+(color===c?'selected':'')+'" type="button" style="background:'+c+'" data-color="'+c+'"></button>').join('')+'</div></div>'+(type==='expense'?'<div class="form-field"><label>Default monthly limit · optional</label><input type="number" name="budget" min="0" value="'+(old&&old.budget!==undefined&&old.budget!==null?esc(old.budget):'')+'" placeholder="No limit"><small>Used for months without a saved monthly limit. Zero is a configured zero limit.</small></div>'+budgetContext:'')+'<div class="modal-actions">'+(old?'<button type="button" class="button button-outline" data-archive-category="'+id+'">'+(old.archived?'Restore category':'Archive category')+'</button>':'<button type="button" class="button button-outline" data-cancel>Cancel</button>')+'<button class="button button-primary">'+(old?'Save changes':'Add category')+'</button></div></form>';
  }
  function walletForm(id){
    const old=id&&wallet(id);icon=old&&old.icon||'💳';color=old&&old.color||'#d8eee2';
    return '<form id="walletForm" data-id="'+(id||'')+'"><div class="form-field"><label>Account name</label><input name="name" required value="'+esc(old&&old.name||'')+'" placeholder="e.g. Travel savings"></div><div class="form-field"><label>Icon</label>'+iconPickerMarkup(icon)+'</div><div class="form-field"><label>Color</label><div class="color-options">'+colors.map(c=>'<button class="color-option '+(color===c?'selected':'')+'" type="button" style="background:'+c+'" data-color="'+c+'"></button>').join('')+'</div></div><div class="form-field"><label>Current balance</label><input name="balance" type="number" required value="'+(old?walletBalance(old):0)+'"></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary">Save account</button></div></form>';
  }
  function openDebt(){
    openModal('Add a debt','<form id="debtForm"><div class="form-field"><label>Who or what?</label><input name="name" required placeholder="A person or loan"></div><div class="form-grid"><div class="form-field"><label>Direction</label><select name="direction"><option value="owed_to_me">They owe me</option><option value="owed_by_me">I owe them</option></select></div><div class="form-field"><label>Remaining amount</label><input name="amount" type="number" min="1" required></div></div><div class="form-field"><label>Note · optional</label><input name="note" placeholder="A little context"></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary">Save debt</button></div></form>');
  }
  function openProfileForm(){openModal(state.profiles.length?'Add a profile':'Create your first profile','<form id="profileForm"><div class="form-field"><label>Profile name</label><input name="name" required maxlength="80" placeholder="e.g. Household budget"></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary">Create profile</button></div></form>')}
  function ensureProfile(){if(profile())return true;openProfileForm();return false}
  function exportCsv(){
    const p=profile(),rows=[['date','type','flow','status','name','category','wallet','to_wallet','amount','note','author','created_at']];
    (p?.transactions||[]).forEach(t=>rows.push([t.date,t.type,t.incomeSourceEffect==='receipt'?'income-receipt':t.transferKind==='income-allocation'?'income-allocation':t.type==='transfer'?'account-transfer':t.type,isFuturePlanned(t)?'Planned':'Actual',t.name||'',cat(t.categoryId)&&cat(t.categoryId).name||'',wallet(t.walletId)&&wallet(t.walletId).name||'',wallet(t.toWalletId)&&wallet(t.toWalletId).name||'',t.amount,t.note||'',t.authorName||'',t.createdAt||'']));
    const text=rows.map(r=>r.map(x=>'"'+String(spreadsheetSafe(x)).replace(/"/g,'""')+'"').join(',')).join('\r\n'),a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([text],{type:'text/csv'}));a.download='cocoin-transactions.csv';a.click();URL.revokeObjectURL(a.href);toast('CSV downloaded');
  }
  const demoWalletSignatures={kaspi:{name:'Kaspi Gold',icon:'💳',color:'#d8eee2',balance:325000},cash:{name:'Cash',icon:'💵',color:'#fbefda',balance:48500},savings:{name:'Rainy day',icon:'🌱',color:'#edf0df',balance:210000}};
  const demoCategorySignatures={salary:{name:'Salary',type:'income',icon:'💼',color:'#8a73b7'},freelance:{name:'Freelance',type:'income',icon:'✦',color:'#a28acb'},homecat:{name:'Home',type:'expense',icon:'🏠',color:'#7ca984',budget:160000},groceries:{name:'Groceries',type:'expense',icon:'🛒',color:'#d3a46f',budget:65000},transport:{name:'Transport',type:'expense',icon:'🚗',color:'#7ba6bc',budget:25000},shopping:{name:'Shopping',type:'expense',icon:'🛍️',color:'#c792ad',budget:28000},health:{name:'Health',type:'expense',icon:'💊',color:'#d48475',budget:15000},everyday:{name:'Everyday',type:'expense',icon:'☕',color:'#b49b7b',budget:12000}};
  const demoDebtSignatures={dana:{name:'Dana',direction:'owed_to_me',amount:25000,note:'Weekend cabin'},laptop:{name:'Laptop',direction:'owed_by_me',amount:180000,note:'Monthly payments'}};
  function isDemoCategory(c){const s=demoCategorySignatures[c.id];return !!s&&Object.keys(s).every(k=>c[k]===s[k])&&!c.parentId}
  function isDemoWallet(w){const s=demoWalletSignatures[w.id];return !!s&&w.name===s.name&&w.icon===s.icon&&w.color===s.color&&Number(w.balance)===s.balance}
  function isDemoDebt(d){const s=demoDebtSignatures[d.id];return !!s&&Object.keys(s).every(k=>d[k]===s[k])}
  function isDemoTransaction(t){
    const day=Number((t.date||'').slice(8,10));
    if(t.type==='income'&&t.categoryId==='salary'&&t.walletId==='kaspi'&&t.name==='Monthly salary'&&[460000,465000,470000,475000,480000,485000].includes(Number(t.amount))&&day===1)return true;
    if(t.type==='expense'&&t.categoryId==='homecat'&&t.walletId==='kaspi'&&t.name==='Apartment rent'&&Number(t.amount)===125000&&(day===1||day===3))return true;
    if(t.type==='expense'&&t.categoryId==='groceries'&&t.walletId==='kaspi'&&t.name==='Monthly groceries'&&[51500,53000,54500,56000,57500].includes(Number(t.amount))&&day===8)return true;
    if(t.type==='expense'&&t.categoryId==='transport'&&t.walletId==='kaspi'&&t.name==='Transit card'&&Number(t.amount)===12000&&day===14)return true;
    if(t.type==='income'&&t.categoryId==='freelance'&&t.walletId==='kaspi'&&t.name==='Project work'&&[49000,53000].includes(Number(t.amount))&&day===18)return true;
    const current=[
      ['income','salary','kaspi','Monthly salary',480000,1],['income','freelance','kaspi','Design project',85000,2],
      ['expense','homecat','kaspi','Apartment rent',125000,1],['expense','groceries','kaspi','Weekly groceries',14800,2],
      ['expense','homecat','kaspi','Utilities',18400,2],['expense','transport','kaspi','Ride across town',4500,3],
      ['expense','everyday','cash','Coffee with Dana',1800,3],['expense','groceries','cash','Market vegetables',12950,3]
    ];
    return current.some(x=>t.type===x[0]&&t.categoryId===x[1]&&t.walletId===x[2]&&t.name===x[3]&&Number(t.amount)===x[4]&&day===x[5]);
  }
  function demoTransactionReviewRows(){
    return state.profiles.flatMap(p=>(p.transactions||[]).filter(isDemoTransaction).map(t=>({p,t})));
  }
  function demoAssetReviewRows(){
    return state.profiles.flatMap(p=>[
      ...(p.categories||[]).filter(isDemoCategory).map(item=>({p,item,kind:'category',label:item.type==='income'?'Income category':'Expense category'})),
      ...(p.wallets||[]).filter(isDemoWallet).map(item=>({p,item,kind:'wallet',label:'Account'})),
      ...(p.debts||[]).filter(isDemoDebt).map(item=>({p,item,kind:'debt',label:'Debt'})),
      ...(p.id==='home'&&p.name==="Aida's home"?[{p,item:{id:p.id,name:p.name},kind:'profile',label:'Profile'}]:[])
    ]);
  }
  function openDemoCleanupReview(){
    if(demoCleanupDone)return;
    const rows=demoTransactionReviewRows(),assets=demoAssetReviewRows();
    const txList=rows.length?rows.map(({p,t})=>'<label class="demo-cleanup-row"><input type="checkbox" data-demo-record data-demo-tx-id="'+esc(t.id)+'" data-demo-profile-id="'+esc(p.id)+'"><span><strong>'+esc(t.name||'Transaction')+'</strong><small>Transaction · '+esc(p.name)+' · '+esc(t.date)+' · '+esc(p.currency||'KZT')+' '+esc(t.amount)+'</small></span></label>').join(''):'';
    const assetList=assets.map(({p,item,kind,label})=>'<label class="demo-cleanup-row"><input type="checkbox" data-demo-record data-demo-asset-type="'+kind+'" data-demo-asset-id="'+esc(item.id)+'" data-demo-profile-id="'+esc(p.id)+'"><span><strong>'+esc(item.name)+'</strong><small>'+label+' · '+esc(p.name)+'</small></span></label>').join('');
    const list=txList||assetList?'<div class="demo-cleanup-list">'+txList+assetList+'</div>':'<p class="empty-state">No known sample records were found.</p>';
    openModal('Review demo data','<p class="migration-copy">Only records matching the earlier sample data are listed. Nothing is selected automatically. Choose what to clear; any account or category still used by a kept transaction stays in place. A local backup is saved before changes.</p><div class="migration-compare"><div><strong>'+rows.length+' sample transactions</strong><small>Listed individually for review.</small></div><div><strong>'+assets.length+' sample items</strong><small>Accounts, categories, debts, and the old empty profile.</small></div></div><button type="button" class="button button-outline" data-demo-select-all>Select all listed matches</button>'+list+'<label class="demo-confirm-row"><input type="checkbox" id="confirmDemoReview"><span>I reviewed the list. Save a backup, then clear only my selected records.</span></label><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button type="button" class="button button-primary" data-demo-cleanup-confirm>Clear selected demo data</button></div>',true);
  }
  async function clearReviewedDemoData(){
    const confirmBox=$('#confirmDemoReview');if(!confirmBox||!confirmBox.checked){toast('Review and confirm before clearing');return}
    const removeByProfile=new Map();$$('[data-demo-record]:checked').forEach(box=>{const list=removeByProfile.get(box.dataset.demoProfileId)||{transactions:new Set(),assets:new Set()};if(box.dataset.demoTxId)list.transactions.add(box.dataset.demoTxId);if(box.dataset.demoAssetType)list.assets.add(box.dataset.demoAssetType+':'+box.dataset.demoAssetId);removeByProfile.set(box.dataset.demoProfileId,list)});
    createMigrationBackup('Before one-time demo cleanup');
    let removedTransactions=0,removedAssets=0,removedProfiles=0;
    state.profiles.forEach(p=>{
      p.transactions=p.transactions||[];p.categories=p.categories||[];p.wallets=p.wallets||[];p.debts=p.debts||[];
      const selected=removeByProfile.get(p.id)||{transactions:new Set(),assets:new Set()},before=(p.transactions||[]).length;
      p.transactions=(p.transactions||[]).filter(t=>!selected.transactions.has(t.id));removedTransactions+=before-p.transactions.length;
      const trashedItems=trashFor(p).flatMap(entry=>entry.items||[]),trashedCategoryIds=new Set(trashedItems.filter(x=>x.kind==='category').map(x=>x.item?.id).filter(Boolean)),trashedWalletIds=new Set(trashedItems.filter(x=>x.kind==='account').map(x=>x.item?.id).filter(Boolean)),trashedTransactions=trashedItems.filter(x=>x.kind==='transaction').map(x=>x.item).filter(Boolean);
      const usedCategories=new Set([...p.transactions,...trashedTransactions].flatMap(t=>[t.categoryId,t.subcategoryId,t.incomeSourceId,...(t.sourceBalanceEffects||[]).map(effect=>effect.categoryId)].filter(Boolean)).concat(Array.from(trashedCategoryIds))),knownCategoryIds=new Set(p.categories.filter(isDemoCategory).map(c=>c.id));
      const removableCategories=new Set(p.categories.filter(c=>selected.assets.has('category:'+c.id)&&isDemoCategory(c)&&!usedCategories.has(c.id)&&!p.categories.some(child=>child.parentId===c.id&&!knownCategoryIds.has(child.id))).map(c=>c.id));
      p.categories=p.categories.filter(c=>!removableCategories.has(c.id));removedAssets+=removableCategories.size;
      const usedWallets=new Set([...p.transactions,...trashedTransactions].flatMap(t=>[t.walletId,t.toWalletId].filter(Boolean)).concat(Array.from(trashedWalletIds)));
      const removableWallets=new Set(p.wallets.filter(w=>selected.assets.has('wallet:'+w.id)&&isDemoWallet(w)&&!usedWallets.has(w.id)).map(w=>w.id));
      p.wallets=p.wallets.filter(w=>!removableWallets.has(w.id));removedAssets+=removableWallets.size;
      const oldDebtCount=p.debts.length;p.debts=p.debts.filter(d=>!(selected.assets.has('debt:'+d.id)&&isDemoDebt(d)));removedAssets+=oldDebtCount-p.debts.length;
    });
    state.profiles=state.profiles.filter(p=>{const selected=removeByProfile.get(p.id);const empty=!(p.transactions||[]).length&&!(p.categories||[]).length&&!(p.wallets||[]).length&&!(p.debts||[]).length&&!trashFor(p).length&&!(p.deletionLog||[]).length;if(selected?.assets.has('profile:'+p.id)&&p.id==='home'&&p.name==="Aida's home"&&empty){removedProfiles++;return false}return true});
    if(!state.profiles.some(p=>p.id===state.current))state.current=state.profiles[0]?.id||'';
    demoCleanupDone=true;localStorage.setItem(DEMO_CLEANUP_DONE_KEY,'done');
    save();closeModal();render();renderSettings();
    if(householdId){clearTimeout(syncTimer);syncTimer=null;await syncToCloud();try{await saveMemberSettings()}catch(error){updateAccountUI('Demo cleanup saved. Its one-time setting could not sync. '+(error.message||''),'error')}}
    toast('Selected demo data cleared · '+removedTransactions+' transactions, '+removedAssets+' items, '+removedProfiles+' profiles');
  }
  function parseCsv(text){
    const rows=[];let row=[],field='',quoted=false;
    for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'&&quoted&&text[i+1]==='"'){field+='"';i++}else if(c==='"')quoted=!quoted;else if(c===','&&!quoted){row.push(field);field=''}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(x=>x))rows.push(row);row=[];field=''}else field+=c}
    row.push(field);if(row.some(x=>x))rows.push(row);return rows;
  }
  document.addEventListener('click',(e)=>{
    const overrunReview=e.target.closest('[data-budget-overrun-review]');if(overrunReview){clearBudgetOverspendConfirmation(overrunReview.closest('form'));return}
    const overrunConfirm=e.target.closest('[data-budget-overrun-confirm]');if(overrunConfirm){const form=overrunConfirm.closest('form');if(form){form.dataset.budgetConfirmed='true';form.requestSubmit()}return}
    const digit=e.target.closest('[data-key-digit]');if(digit){updateQuickAmount('digit',digit.dataset.keyDigit);return}
    const keyAction=e.target.closest('[data-key-action]');if(keyAction){updateQuickAmount(keyAction.dataset.keyAction);return}
    const subcategoryChoice=e.target.closest('[data-subcategory-select]');if(subcategoryChoice){const picker=subcategoryChoice.closest('[data-subcategory-picker]');updateSubcategoryPicker(picker,picker.dataset.parentId,subcategoryChoice.dataset.subcategorySelect);return}
    const addSubcategory=e.target.closest('[data-subcategory-add]');if(addSubcategory){const picker=addSubcategory.closest('[data-subcategory-picker]'),editor=picker?.querySelector('[data-subcategory-create]');if(editor){editor.hidden=false;editor.querySelector('[data-subcategory-name]')?.focus()}return}
    const saveSubcategory=e.target.closest('[data-subcategory-save]');if(saveSubcategory){addSubcategoryFromPicker(saveSubcategory);return}
    const cancelSubcategory=e.target.closest('[data-subcategory-cancel]');if(cancelSubcategory){const editor=cancelSubcategory.closest('[data-subcategory-create]');if(editor){editor.hidden=true;const input=editor.querySelector('[data-subcategory-name]');if(input)input.value=''}return}
    const n=e.target.closest('[data-view]');if(n){setView(n.dataset.view);return}
    const reportTab=e.target.closest('[data-report-section]');if(reportTab){setReportSection(reportTab.dataset.reportSection);return}
    if(e.target.closest('#copyPreviousBudgets')){copyPreviousMonthBudgets();return}
    const editBudgetMove=e.target.closest('[data-edit-budget-move]');if(editBudgetMove){budgetMoveEditing=editBudgetMove.dataset.editBudgetMove;renderBudgets();$('#budgetMoveForm').scrollIntoView({behavior:'smooth',block:'center'});$('#budgetMoveAmount').focus();return}
    const undoMove=e.target.closest('[data-undo-budget-move]');if(undoMove){undoBudgetMove(undoMove.dataset.undoBudgetMove);return}
    const restoreMove=e.target.closest('[data-restore-budget-move]');if(restoreMove){restoreBudgetMove(restoreMove.dataset.restoreBudgetMove);return}
    if(e.target.closest('#budgetMoveCancel')){cancelBudgetMoveEdit();return}
    if(e.target.closest('#createReserve')){if(detailSelection?.kind==='account')reserveForm('new',detailSelection.id);return}
    const reserveAction=e.target.closest('[data-reserve-action]');if(reserveAction){reserveForm(reserveAction.dataset.reserveAction,reserveAction.dataset.walletId,reserveAction.dataset.reserveId);return}
    const go=e.target.closest('[data-go]');if(go){setView(go.dataset.go);return}
    const addc=e.target.closest('[data-add-category]');if(addc){if(!ensureProfile())return;openModal('Add a category',categoryForm(addc.dataset.addCategory));return}
    const ct=e.target.closest('.category-card');if(ct){openItemDetails('category',ct.dataset.categoryId);return}
    if(e.target.closest('#detailBack')){setView('overview');return}
    if(e.target.closest('#detailEdit')){editDetailItem();return}
    if(e.target.closest('#detailAdd')){if(!detailSelection)return;if(detailSelection.kind==='account')openTransaction('expense','',detailSelection.id);else{const item=cat(detailSelection.id);if(item)openTransaction(item.type,item.id)}return}
    if(e.target.closest('#detailAddSubcategory')){const parent=detailSelection?.kind==='category'&&cat(detailSelection.id);if(parent)openModal('Add subcategory',categoryForm(parent.type,'',parent.id));return}
    const duplicateTransaction=e.target.closest('[data-duplicate-transaction]');if(duplicateTransaction){openTransactionDuplicate(duplicateTransaction.dataset.duplicateTransaction);return}
    const editTransaction=e.target.closest('[data-edit-transaction]');if(editTransaction){openTransactionEditor(editTransaction.dataset.editTransaction);return}
    const deleteChoice=e.target.closest('[data-delete-choice]');if(deleteChoice){applyDeleteChoice(deleteChoice.dataset.deleteChoice);return}
    const modalTrash=e.target.closest('#modalTrash');if(modalTrash){openDeleteConfirmation(modalTrash.dataset.deleteKind,modalTrash.dataset.deleteId);return}
    const deleteTx=e.target.closest('[data-delete-transaction]');if(deleteTx){openDeleteConfirmation('transaction',deleteTx.dataset.deleteTransaction);return}
    const restoreTx=e.target.closest('[data-restore-transaction]');if(restoreTx){const t=profile()?.transactions?.find(x=>x.id===restoreTx.dataset.restoreTransaction);if(t){t.archived=false;save();render();toast('Transaction restored')}return}
    const restoreTrash=e.target.closest('[data-restore-trash-id]');if(restoreTrash){restoreTrashEntry(restoreTrash.dataset.restoreTrashProfile,restoreTrash.dataset.restoreTrashId);return}
    const arrange=e.target.closest('[data-toggle-category-arrange]');if(arrange){categoryArrangeMode=!categoryArrangeMode;$('#modalBody').innerHTML=categoryManagerMarkup();return}
    const accountArrange=e.target.closest('[data-toggle-wallet-arrange]');if(accountArrange){categoryArrangeMode=!categoryArrangeMode;$('#modalBody').innerHTML=walletManagerMarkup();return}
    const moveCategoryButton=e.target.closest('[data-move-category]');if(moveCategoryButton){moveCategory(moveCategoryButton.dataset.moveCategory,Number(moveCategoryButton.dataset.direction));return}
    const moveWalletButton=e.target.closest('[data-move-wallet]');if(moveWalletButton){moveWallet(moveWalletButton.dataset.moveWallet,Number(moveWalletButton.dataset.direction));return}
    const ec=e.target.closest('[data-edit-category]');if(ec){const existing=cat(ec.dataset.editCategory);openModal('Edit category',categoryForm(existing&&existing.type||'expense',ec.dataset.editCategory));return}
    if(e.target.closest('#activityAdd')){openTransaction('expense');return}
    if(e.target.closest('#addWallet')){if(!ensureProfile())return;openModal('Add an account',walletForm());return}
    const wc=e.target.closest('.wallet-card');if(wc){openItemDetails('account',wc.dataset.walletId);return}
    if(e.target.closest('#prevMonth')){month=new Date(month.getFullYear(),month.getMonth()-1,1);render();return}
    if(e.target.closest('#nextMonth')){month=new Date(month.getFullYear(),month.getMonth()+1,1);render();return}
    if(e.target.closest('#themeToggle,#themeSetting')){state.theme=state.theme==='dark'?'light':'dark';document.body.classList.toggle('dark',state.theme==='dark');save();renderSettings();return}
    if(e.target.closest('#addDebt')){if(!ensureProfile())return;openDebt();return}
    const debt=e.target.closest('[data-debt-action]');if(debt){const d=profile()?.debts?.find(x=>x.id===debt.dataset.debtAction);if(d)openModal('Update balance','<form id="paymentForm" data-id="'+d.id+'"><p style="font-size:11px;color:#78838b">Current balance: '+money(d.amount)+'</p><div class="form-field"><label>Amount paid or received</label><input name="amount" type="number" min="1" max="'+d.amount+'" required></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary">Update balance</button></div></form>');return}
    if(e.target.closest('#exportCsv')){exportCsv();return}
    if(e.target.closest('#exportStatistics,#exportStatisticsSettings')){openStatisticsExport();return}
    if(e.target.closest('#downloadBackup')){downloadJsonBackup().catch(error=>{updateAccountUI('Backup could not be downloaded. '+(error.message||''),'error');toast('Backup download failed')});return}
    const cloudChoice=e.target.closest('[data-cloud-choice]');if(cloudChoice){if(cloudChoice.dataset.cloudChoice==='shared'&&pendingCloudReview){createMigrationBackup('Before loading shared household');setCloudData(pendingCloudReview.state.profiles,pendingCloudReview.revision);closeModal();watchCloud().then(()=>updateAccountUI('Loaded shared household. Local backup is available on this device.','ready'));}else closeModal();return}
    const createSource=e.target.closest('[data-create-source]');if(createSource){const chosen=createSource.dataset.createSource==='legacy'&&pendingLegacyData?pendingLegacyData:state;closeModal();createHouseholdWith(chosen);return}
    const acceptButton=e.target.closest('[data-accept-invite]');if(acceptButton){finishAcceptInvite(acceptButton.dataset.acceptInvite);return}
    if(e.target.closest('[data-copy-invite]')){navigator.clipboard?.writeText($('#inviteCodeValue').textContent).then(()=>toast('Invitation code copied')).catch(()=>toast('Select and copy the invitation code'));return}
    const exportFormat=e.target.closest('[data-export-format]');if(exportFormat){const form=$('#statisticsExportForm');if(form.reportValidity()){const d=new FormData(form),entire=d.get('rangeMode')==='all';if(!entire&&d.get('from')>d.get('to')){toast('Choose a valid date range');return}exportStatistics(d.get('from'),d.get('to'),d.get('scope'),exportFormat.dataset.exportFormat,entire).catch(error=>{updateAccountUI('Export failed. Your saved data remains unchanged. '+(error.message||''),'error');toast('Export failed')})}return}
    if(e.target.closest('[data-restore-confirm]')){restoreBackup();return}
    if(e.target.closest('#addProfile')){openProfileForm();return}
    if(e.target.closest('[data-auth-action="signup"]')){signUp();return}
    if(e.target.closest('#syncNow')){syncToCloud();return}
    if(e.target.closest('#signOut')){if(supabaseClient)supabaseClient.auth.signOut().then(({error})=>{if(error)throw error;cloudUser=null;updateAccountUI('Signed out. Your browser copy remains saved on this device.');toast('Signed out')}).catch(error=>updateAccountUI('Sign-out failed. '+(error.message||''),'error'));return}
    if(e.target.closest('#profileSwitch')){if(!state.profiles.length){openProfileForm();return}openModal('Your profiles','<div class="profile-picker">'+state.profiles.map(p=>'<button class="profile-picker-option" type="button" data-switch-profile="'+p.id+'"><span class="profile-avatar">'+esc(initials(p.name))+'</span><span><strong>'+esc(p.name)+'</strong><small>'+(p.id===state.current?'Current profile':'Personal profile')+'</small></span><span class="profile-picker-check">'+(p.id===state.current?'✓':'')+'</span></button>').join('')+'<div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Close</button><button type="button" class="button button-primary" id="addProfile">＋ Add a profile</button></div></div>');return}
    if(e.target.closest('[data-create-profile]')){openProfileForm();return}
    if(e.target.closest('#manageCategories')){if(!ensureProfile())return;categoryArrangeMode=false;openModal('Manage categories',categoryManagerMarkup(),true);return}
    if(e.target.closest('#manageAccounts')){if(!ensureProfile())return;categoryArrangeMode=false;openModal('Manage accounts',walletManagerMarkup(),true);return}
    if(e.target.closest('#reviewDemoCleanup')){openDemoCleanupReview();return}
    if(e.target.closest('[data-demo-cleanup-confirm]')){clearReviewedDemoData();return}
    if(e.target.closest('[data-demo-select-all]')){$$('[data-demo-record]').forEach(box=>box.checked=true);return}
    if(e.target.closest('#closeModal,[data-cancel]')){closeModal();return}
    const tab=e.target.closest('[data-modal-type]');if(tab){const type=tab.dataset.modalType;openModal(type==='transfer'?'Move money':type==='income'?'Record income':'New transaction',transactionForm(type));updateFormSubcategoryPickers($('#transactionForm'));return}
    const ic=e.target.closest('[data-icon]');if(ic){icon=ic.dataset.icon;$$('[data-icon]').forEach(x=>{const selected=x===ic;x.classList.toggle('selected',selected);x.setAttribute('aria-pressed',String(selected))});return}
    const co=e.target.closest('[data-color]');if(co){color=co.dataset.color;$$('[data-color]').forEach(x=>x.classList.toggle('selected',x===co));return}
    const switchProfile=e.target.closest('[data-switch-profile]');if(switchProfile){state.current=switchProfile.dataset.switchProfile;save();closeModal();render();toast('Profile switched');return}
    const archive=e.target.closest('[data-archive-category]');if(archive){const item=cat(archive.dataset.archiveCategory),restore=!!item?.archived;if(restore){archiveCategory(archive.dataset.archiveCategory,true);toast('Category restored')}else openDeleteConfirmation('category',archive.dataset.archiveCategory);return}
    const restoreCategory=e.target.closest('[data-restore-category]');if(restoreCategory){archiveCategory(restoreCategory.dataset.restoreCategory,true);return}
    const archivedWallet=e.target.closest('[data-archive-wallet]');if(archivedWallet){openDeleteConfirmation('account',archivedWallet.dataset.archiveWallet);return}
    const restoreWallet=e.target.closest('[data-restore-wallet]');if(restoreWallet){archiveWallet(restoreWallet.dataset.restoreWallet,true);return}
    const editWallet=e.target.closest('[data-edit-wallet]');if(editWallet){openModal('Edit account',walletForm(editWallet.dataset.editWallet));return}
    if(e.target.closest('[data-add-wallet]')){openModal('Add an account',walletForm());return}
  });
  document.addEventListener('pointerup',e=>{
    if(e.pointerType!=='touch')return;
    const choice=e.target.closest('[data-subcategory-select]'),picker=choice?.closest('[data-subcategory-picker]');
    if(picker)updateSubcategoryPicker(picker,picker.dataset.parentId,choice.dataset.subcategorySelect);
  });
  document.addEventListener('input',e=>{
    const search=e.target.closest('[data-icon-search]');if(!search)return;
    const picker=search.closest('.icon-picker'),terms=search.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);let matches=0;
    picker.querySelectorAll('[data-icon]').forEach(button=>{const visible=terms.every(term=>button.dataset.iconTerms.includes(term));button.hidden=!visible;if(visible)matches++});
    const empty=picker.querySelector('.icon-search-empty');if(empty)empty.hidden=matches>0;
  });
  document.addEventListener('submit',(e)=>{
    e.preventDefault();const f=e.target,fd=new FormData(f),p=profile();
    if(f.id==='authForm'){signIn();return}
    if(f.id==='memberSettingsForm'){
      memberDisplayName=String(fd.get('displayName')||'').trim();
      rpc('update_my_member_settings',{p_display_name:memberDisplayName,p_preferences:{theme:state.theme,current:state.current,demoCleanupDone}}).then(()=>{const m=householdMembers.find(x=>x.userId===cloudUser.id);if(m)m.displayName=memberDisplayName;renderSettings();toast('History name saved')}).catch(error=>updateAccountUI('Could not save your name. '+(error.message||''),'error'));return;
    }
    if(f.id==='householdInviteForm'){makeHouseholdInvite(String(fd.get('email')||'').trim());return}
    if(f.id==='acceptInviteForm'){acceptInvite(String(fd.get('code')||'').trim());return}
    if(f.id==='createHouseholdForm'){beginCreateHousehold(fd.get('name'));return}
    if(f.id==='statisticsExportForm'){
      const entire=fd.get('rangeMode')==='all';if(!entire&&fd.get('from')>fd.get('to')){toast('Choose a valid date range');return}
      exportStatistics(fd.get('from'),fd.get('to'),fd.get('scope'),'csv',entire).catch(error=>{updateAccountUI('Export failed. Your saved data remains unchanged. '+(error.message||''),'error');toast('Export failed')});return;
    }
    if(f.id==='transactionEditForm'){if(confirmBudgetBeforeSubmission(f,fd))return;saveTransactionEdit(f,fd);return}
    if(f.id==='transactionDuplicateForm'){
      if(confirmBudgetBeforeSubmission(f,fd))return;saveTransactionEntry({type:f.dataset.type,transferKind:f.dataset.transferKind,incomeSourceId:fd.get('incomeSourceId'),amount:fd.get('amount'),walletId:fd.get('walletId'),toWalletId:fd.get('toWalletId'),categoryId:fd.get('categoryId'),subcategoryId:fd.get('subcategoryId'),reserveId:fd.get('reserveId'),reserveAmount:fd.get('reserveAmount'),name:fd.get('comment'),date:fd.get('date')});return;
    }
    if(f.id==='budgetMoveForm'){saveBudgetMove(f,fd);return}
    if(f.id==='reserveForm'){saveReserve(f,fd);return}
    if(f.id==='monthlyBudgetForm'){
      if(!p){toast('Create a profile first');return}
      const controls=Array.from(f.querySelectorAll('[data-budget-category]'));
      if(controls.some(input=>!input.reportValidity()))return;
      const overrides=new Map(controls.map(input=>[input.dataset.budgetCategory,input.value===''?null:Number(input.value)]));
      if(Array.from(overrides.values()).some(value=>value!==null&&(!Number.isFinite(value)||value<0))||cats('expense').some(c=>effectiveCategoryBudgetSetting(p,c.id,budgetMonth,'',overrides).amount<-1e-8)||cats('expense').filter(c=>!c.parentId).some(c=>categoryRootBudgetSetting(p,c.id,budgetMonth,overrides).amount<-1e-8)){toast('These original limits would make an active redistribution negative. Edit or undo the move first.');return}
      controls.forEach(input=>{const c=cat(input.dataset.budgetCategory);if(!c)return;c.monthlyBudgets=Object.assign({},c.monthlyBudgets||{},{[budgetMonth]:overrides.get(c.id)})});
      save();render();toast('Monthly limits saved');return;
    }
    if(f.id==='transactionForm'){
      const type=$('.type-tab.active',f).dataset.modalType;
      if(confirmBudgetBeforeSubmission(f,fd))return;saveTransactionEntry({type,amount:fd.get('amount'),walletId:fd.get('walletId'),toWalletId:fd.get('toWalletId'),categoryId:fd.get('categoryId'),subcategoryId:fd.get('subcategoryId'),reserveId:fd.get('reserveId'),reserveAmount:fd.get('reserveAmount'),name:fd.get('comment'),date:fd.get('date')});return;
    }
    if(f.id==='quickTransactionForm'){
      if(confirmBudgetBeforeSubmission(f,fd))return;saveTransactionEntry({type:f.dataset.type,transferKind:f.dataset.transferKind,incomeSourceId:f.dataset.incomeSourceId,amount:fd.get('amount'),walletId:f.dataset.walletId,toWalletId:f.dataset.toWalletId,categoryId:f.dataset.categoryId,subcategoryId:fd.get('subcategoryId'),reserveId:fd.get('reserveId'),reserveAmount:fd.get('reserveAmount'),name:fd.get('comment'),date:fd.get('date')});return;
    }
    if(f.id==='categoryForm'){
      if(!p){openProfileForm();return}p.categories=p.categories||[];p.transactions=p.transactions||[];
      const id=f.dataset.id,old=id&&cat(id),i=p.categories.findIndex(c=>c.id===id),previous=i<0?null:clone(p.categories[i]),obj=Object.assign({},old||{},{id:id||uid(),name:fd.get('name').trim(),type:f.dataset.type,parentId:fd.get('parentId')||'',icon:icon,color:color,archived:!!(old&&old.archived)});
      if(f.dataset.type==='expense'){const raw=String(fd.get('budget')??'').trim();if(raw!==''&&(!Number.isFinite(Number(raw))||Number(raw)<0)){toast('Enter a valid default limit');return}setCategoryDefaultBudget(obj,raw===''?null:Number(raw))}
      if(i<0)p.categories.push(obj);else p.categories[i]=obj;try{assertBudgetRedistributions([p])}catch(error){if(i<0)p.categories.pop();else p.categories[i]=previous;toast(error.message);return}save();closeModal();render();toast('Category saved');return;
    }
    if(f.id==='walletForm'){
      if(!p){openProfileForm();return}p.wallets=p.wallets||[];
      const id=f.dataset.id,old=wallet(id),displayedBalance=Number(fd.get('balance'))||0;if(old&&(old.reserves||[]).length&&displayedBalance<walletReservedTotal(p,old)+plannedWalletOutflow(p,old.id)+1e-8){toast('The account balance cannot be lower than reserved money and planned spending');return}const obj={id:id||uid(),name:fd.get('name').trim(),icon:icon,color:color,balance:old?displayedBalance-walletPendingEffect(p,id):displayedBalance};if(old)Object.assign(old,obj);else p.wallets.push(obj);save();closeModal();render();toast('Wallet saved');return;
    }
    if(f.id==='debtForm'){if(!p){openProfileForm();return}p.debts=p.debts||[];p.debts.push({id:uid(),name:fd.get('name').trim(),direction:fd.get('direction'),amount:Number(fd.get('amount')),note:fd.get('note').trim()});save();closeModal();render();toast('Debt saved');return}
    if(f.id==='paymentForm'){const d=p.debts.find(x=>x.id===f.dataset.id);if(d){d.amount=Math.max(0,d.amount-Number(fd.get('amount')));if(!d.amount)p.debts=p.debts.filter(x=>x.id!==d.id)}save();closeModal();render();toast('Debt balance updated');return}
    if(f.id==='profileForm'){const p2={id:uid(),name:fd.get('name').trim(),currency:'KZT',categories:[],wallets:[],transactions:[],debts:[],trash:[],deletionLog:[]};state.profiles.push(p2);state.current=p2.id;save();closeModal();render();toast('Profile created');return}
  });
  document.addEventListener('click',(e)=>{
    if(suppressDraggedClick&&e.target.closest('.category-card,.wallet-card')){
      e.preventDefault();e.stopImmediatePropagation();suppressDraggedClick=false;clearTimeout(suppressClickTimer);suppressClickTimer=null;
    }
  },true);
  document.addEventListener('pointerdown',(e)=>{const card=e.target.closest('.category-card,.wallet-card');if(card)startMoneyGesture(e,card)},{passive:true});
  document.addEventListener('pointermove',updateMoneyGesture,{passive:false});
  document.addEventListener('pointerup',(e)=>finishMoneyGesture(e,false));
  document.addEventListener('pointercancel',(e)=>finishMoneyGesture(e,true));
  window.addEventListener('blur',cancelMoneyGesture);
  $('#activitySearch').addEventListener('input',renderActivity);$('#typeFilter').addEventListener('change',renderActivity);$('#reportPeriod').addEventListener('change',renderReports);
  $('#detailSearch').addEventListener('input',renderItemDetails);$('#detailTypeFilter').addEventListener('change',renderItemDetails);$('#detailFrom').addEventListener('change',renderItemDetails);$('#detailTo').addEventListener('change',renderItemDetails);
  $('#budgetMonth').addEventListener('change',e=>{if(/^\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)){budgetMonth=e.target.value;budgetMoveEditing='';renderBudgets()}});
  $('#monthInput').addEventListener('change',(e)=>{const parts=e.target.value.split('-').map(Number);if(parts.length===2&&parts[0]&&parts[1]){month=new Date(parts[0],parts[1]-1,1);render()}});
  $('#currencySetting').addEventListener('change',(e)=>{const p=profile();if(!p)return;p.currency=e.target.value;save();render();toast('Currency updated')});
  $('#importCsv').addEventListener('change',(e)=>{
    const file=e.target.files&&e.target.files[0];if(!file)return;
    if(!ensureProfile()){e.target.value='';return}
    file.text().then(text=>{const rows=parseCsv(text),heads=(rows.shift()||[]).map(x=>x.trim().toLowerCase());let count=0;const p=profile();if(!p)return;p.transactions=p.transactions||[];p.categories=p.categories||[];p.wallets=p.wallets||[];
      const fingerprints=new Set(p.transactions.map(t=>[t.date,t.type,t.amount,t.walletId,t.toWalletId||'',t.categoryId||'',(t.name||'').trim().toLowerCase()].join('|')));
      rows.forEach(r=>{const get=k=>r[heads.indexOf(k)]||'',amount=Number(get('amount')),type=get('type').toLowerCase(),flow=get('flow').toLowerCase(),d=get('date'),incomeReceipt=type==='income'&&flow==='income-receipt',incomeAllocation=type==='transfer'&&flow==='income-allocation',planned=get('status').toLowerCase()==='planned'||d>date();if(!(amount>0)||!['income','expense','transfer'].includes(type)||!parseDateKey(d))return;
        const categoryType=incomeReceipt||incomeAllocation?'income':type,c=p.categories.find(x=>x.name.toLowerCase()===get('category').toLowerCase()&&x.type===categoryType),sub=get('subcategory')&&c?p.categories.find(x=>x.parentId===c.id&&x.name.toLowerCase()===get('subcategory').toLowerCase()&&x.type===categoryType):null,w=incomeReceipt?(get('wallet')?p.wallets.find(x=>x.name.toLowerCase()===get('wallet').toLowerCase()):null):p.wallets.find(x=>x.name.toLowerCase()===get('wallet').toLowerCase())||p.wallets[0],to=p.wallets.find(x=>x.name.toLowerCase()===get('to_wallet').toLowerCase());if((!incomeReceipt&&!w)||(incomeReceipt&&get('wallet')&&!w)||((incomeReceipt||incomeAllocation)&&!c)||(incomeAllocation&&!w)||(get('subcategory')&&!sub))return;
        const fingerprint=[d,type,amount,w&&w.id||'',to&&to.id||'',c&&c.id||'',sub&&sub.id||'',get('name').trim().toLowerCase()].join('|');if(fingerprints.has(fingerprint))return;fingerprints.add(fingerprint);
        const createdAt=new Date().toISOString(),authorName=memberDisplayName||cloudUser?.user_metadata?.full_name||'',t={id:uid(),date:d,type:type,name:get('name'),amount:amount,categoryId:c&&c.id||'',categoryName:c&&c.name||'',categoryIcon:c&&c.icon||'',categoryColor:c&&c.color||'',createdAt,authorId:cloudUser&&cloudUser.id||null,authorName,updatedAt:createdAt,updatedBy:cloudUser&&cloudUser.id||null,updatedByName:authorName};setTransactionSubcategorySnapshot(t,sub);if(planned){t.planned=true;t.balanceEffectsApplied=false}
        if(incomeReceipt){t.incomeSourceId=c.id;t.incomeSourceEffect='receipt';if(w){t.walletId=w.id;t.walletName=w.name;if(!planned)w.balance+=amount}}
        else if(incomeAllocation){const effects=sourceBalanceEffects(p,c.id,amount);if(!effects)return;t.transferKind='income-allocation';t.incomeSourceId=c.id;t.sourceBalanceEffects=effects;t.walletId=w.id;t.walletName=w.name;if(!planned)w.balance+=amount}
        else{t.walletId=w.id;t.walletName=w.name;if(type==='income'&&!planned)w.balance+=amount;else if(type==='expense'&&!planned)w.balance-=amount;else if(type==='transfer'&&to){t.toWalletId=to.id;t.toWalletName=to.name;if(!planned){w.balance-=amount;to.balance+=amount}}}
        p.transactions.push(t);count++;
      });save();render();toast(count+' transaction'+(count===1?'':'s')+' imported');
    }).catch(()=>toast('Could not read the CSV'));e.target.value='';
  });
  $('#importBackup').addEventListener('change',(e)=>{const file=e.target.files&&e.target.files[0];if(!file)return;file.text().then(text=>reviewRestore(JSON.parse(text))).catch(()=>toast('Could not read this JSON backup'));e.target.value=''});
  $('#modalBackdrop').addEventListener('click',(e)=>{if(e.target.id==='modalBackdrop')closeModal()});
  document.addEventListener('keydown',(e)=>{
    if(e.key==='Escape'){cancelMoneyGesture();closeModal();return}
    if($('#modalBackdrop').hidden||!$('#quickTransactionForm'))return;
    if(editableKeyboardTarget(e.target)||e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return;
    if(/^\d$/.test(e.key)){updateQuickAmount('digit',e.key);e.preventDefault()}
    else if(e.key==='Backspace'){updateQuickAmount('backspace');e.preventDefault()}
    else if(e.key==='Delete'){updateQuickAmount('clear');e.preventDefault()}
    else if(e.key==='Enter'&&!$('.quick-confirm').disabled){$('.quick-confirm').click();e.preventDefault()}
  });
  window.addEventListener('offline',()=>updateAccountUI('Offline · changes are saved locally and queued for sync.','offline'));
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshAtLocalDateChange()});
  window.addEventListener('online',()=>{
    if(cloudUser&&householdId){updateAccountUI('Internet restored · retrying saved changes.','pending');syncToCloud();saveMemberSettings().catch(error=>updateAccountUI('Member settings remain local until sync succeeds. '+(error.message||''),'error'))}
    else if(cloudUser){updateAccountUI('Internet restored · reconnecting to the household.','pending');hydrateCloud(cloudUser)}
    else updateAccountUI('Internet restored.','ready');
  });
  if(navigator.storage?.persist)navigator.storage.persist().catch(()=>{});
  if('serviceWorker' in navigator)navigator.serviceWorker.register(new URL('./service-worker.js',window.location.href),{scope:new URL('./',window.location.href).pathname,updateViaCache:'none'}).catch(()=>{});
  const cloudConfig=window.TALLY_SUPABASE_CONFIG||{};
  document.body.classList.toggle('cloud-hydrating',!!navigator.onLine&&!!window.supabase&&!!cloudConfig.url&&!!cloudConfig.publishableKey);
  document.body.classList.toggle('dark',state.theme==='dark');render();refreshAtLocalDateChange();updateAccountUI(localRecoverySaved?'Sync failed · unreadable local data was preserved in browser recovery storage. Export current data before continuing.':navigator.onLine?'Connecting to Supabase…':'Offline · saved on this device.',localRecoverySaved?'error':navigator.onLine?'pending':'offline');initializeSupabase();
})();
