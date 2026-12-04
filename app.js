(() => {
  'use strict';
  const KEY = 'tally-finance-v2';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const uid = () => Math.random().toString(36).slice(2, 10);
  const today = new Date();
  const date = (day) => today.getFullYear() + '-' + String(today.getMonth()+1).padStart(2,'0') + '-' + String(day || today.getDate()).padStart(2,'0');
  const dateOffset = (months,day) => { const d=new Date(today.getFullYear(),today.getMonth()+months,day||1); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const starter = () => ({
    theme:'light', current:'home', profiles:[{
      id:'home',name:"Aida's home",currency:'KZT',
      categories:[
        {id:'salary',name:'Salary',type:'income',icon:'💼',color:'#8a73b7'},
        {id:'freelance',name:'Freelance',type:'income',icon:'✦',color:'#a28acb'},
        {id:'homecat',name:'Home',type:'expense',icon:'🏠',color:'#7ca984',budget:160000},
        {id:'groceries',name:'Groceries',type:'expense',icon:'🛒',color:'#d3a46f',budget:65000},
        {id:'transport',name:'Transport',type:'expense',icon:'🚗',color:'#7ba6bc',budget:25000},
        {id:'shopping',name:'Shopping',type:'expense',icon:'🛍️',color:'#c792ad',budget:28000},
        {id:'health',name:'Health',type:'expense',icon:'💊',color:'#d48475',budget:15000},
        {id:'everyday',name:'Everyday',type:'expense',icon:'☕',color:'#b49b7b',budget:12000}
      ],
      wallets:[
        {id:'kaspi',name:'Kaspi Gold',icon:'💳',color:'#d8eee2',balance:325000},
        {id:'cash',name:'Cash',icon:'💵',color:'#fbefda',balance:48500},
        {id:'savings',name:'Rainy day',icon:'🌱',color:'#edf0df',balance:210000}
      ],
      transactions:[
        {id:uid(),date:date(1),type:'income',categoryId:'salary',name:'Monthly salary',amount:480000,walletId:'kaspi'},
        {id:uid(),date:date(2),type:'income',categoryId:'freelance',name:'Design project',amount:85000,walletId:'kaspi'},
        {id:uid(),date:date(1),type:'expense',categoryId:'homecat',name:'Apartment rent',amount:125000,walletId:'kaspi'},
        {id:uid(),date:date(2),type:'expense',categoryId:'groceries',name:'Weekly groceries',amount:14800,walletId:'kaspi'},
        {id:uid(),date:date(2),type:'expense',categoryId:'homecat',name:'Utilities',amount:18400,walletId:'kaspi'},
        {id:uid(),date:date(3),type:'expense',categoryId:'transport',name:'Ride across town',amount:4500,walletId:'kaspi'},
        {id:uid(),date:date(3),type:'expense',categoryId:'everyday',name:'Coffee with Dana',amount:1800,walletId:'cash'},
        {id:uid(),date:date(3),type:'expense',categoryId:'groceries',name:'Market vegetables',amount:12950,walletId:'cash'}
      ],
      debts:[
        {id:'dana',name:'Dana',direction:'owed_to_me',amount:25000,note:'Weekend cabin'},
        {id:'laptop',name:'Laptop',direction:'owed_by_me',amount:180000,note:'Monthly payments'}
      ]
    }]
  });
  const fresh = localStorage.getItem(KEY) === null;
  let state;
  try { state=JSON.parse(localStorage.getItem(KEY)) || starter(); } catch (_) { state=starter(); }
  if (!state.profiles || !state.profiles.length) state=starter();
  if (fresh) {
    const p=state.profiles[0];
    for(let i=1;i<=5;i++){
      p.transactions.push({id:uid(),date:dateOffset(-i,1),type:'income',categoryId:'salary',name:'Monthly salary',amount:455000+i*5000,walletId:'kaspi'});
      p.transactions.push({id:uid(),date:dateOffset(-i,3),type:'expense',categoryId:'homecat',name:'Apartment rent',amount:125000,walletId:'kaspi'});
      p.transactions.push({id:uid(),date:dateOffset(-i,8),type:'expense',categoryId:'groceries',name:'Monthly groceries',amount:50000+i*1500,walletId:'kaspi'});
      p.transactions.push({id:uid(),date:dateOffset(-i,14),type:'expense',categoryId:'transport',name:'Transit card',amount:12000,walletId:'kaspi'});
      if(i%2===0)p.transactions.push({id:uid(),date:dateOffset(-i,18),type:'income',categoryId:'freelance',name:'Project work',amount:45000+i*2000,walletId:'kaspi'});
    }
  }
  let view='overview', reportSection='overview', month=new Date(today.getFullYear(),today.getMonth(),1), color='#7ca984', icon='✦', toastTimer;
  let moneyGesture=null, suppressDraggedClick=false, suppressClickTimer=null, categoryArrangeMode=false;
  let supabaseClient=null, cloudUser=null, syncTimer=null, syncing=false, syncAgain=false, cloudChannel=null;
  const profile=()=>state.profiles.find(p=>p.id===state.current)||state.profiles[0];
  const save=()=>{localStorage.setItem(KEY,JSON.stringify(state));if(supabaseClient&&cloudUser){clearTimeout(syncTimer);syncTimer=setTimeout(()=>{syncTimer=null;syncToCloud()},650)}};
  const canonical=(value)=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);
  const money=(n)=>new Intl.NumberFormat('en-US',{style:'currency',currency:profile().currency||'KZT',currencyDisplay:'narrowSymbol',maximumFractionDigits:0}).format(Number(n)||0);
  const cats=(type)=>profile().categories.filter(c=>c.type===type);
  const cat=(id)=>profile().categories.find(c=>c.id===id);
  const wallet=(id)=>profile().wallets.find(w=>w.id===id);
  const keyMonth=(d)=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
  const transactions=(d)=>profile().transactions.filter(t=>t.date.slice(0,7)===keyMonth(d||month));
  const sums=(d)=>transactions(d).reduce((a,t)=>{if(t.type==='income')a.income+=t.amount;if(t.type==='expense')a.expense+=t.amount;return a},{income:0,expense:0});
  const totalWallets=()=>profile().wallets.reduce((n,w)=>n+Number(w.balance||0),0);
  const spent=(id)=>transactions().filter(t=>t.type==='expense'&&t.categoryId===id).reduce((n,t)=>n+t.amount,0);
  const monthName=()=>month.toLocaleDateString('en-US',{month:'long',year:'numeric'});
  const initials=(n)=>n.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase();
  const toast=(s)=>{const e=$('#toast');e.textContent=s;e.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.classList.remove('show'),2300)};
  const saveRender=()=>{save();render();};
  function updateAccountUI(message,kind){
    const status=$('#syncStatus');if(!status)return;
    if(message!==undefined){status.textContent=message;status.className='sync-status'+(kind?' '+kind:'')}
    const form=$('#authForm'),signed=$('#signedInActions');
    form.hidden=!!cloudUser;signed.hidden=!cloudUser;
    if(cloudUser){$('#signedInLabel').textContent='Signed in as '+cloudUser.email}
    else $$('#authForm input,#authForm button').forEach(el=>{el.disabled=!supabaseClient});
    $('.sync-chip strong').textContent=cloudUser?'Synced to your account':'Saved on this device';
    $('.sync-chip small').textContent=cloudUser?'Private · your Supabase account':'Private · local storage';
    $('#storageFootnote').innerHTML=(cloudUser?'Synced to your account':'Saved on this device')+' <span class="lock">♢</span>';
  }
  async function syncToCloud(){
    if(!supabaseClient||!cloudUser)return;
    if(syncing){syncAgain=true;return}
    syncing=true;updateAccountUI('Saving your encrypted connection to Supabase…');
    let saved=false;
    try{
      const result=await supabaseClient.from('finance_data').upsert({user_id:cloudUser.id,data:state,updated_at:new Date().toISOString()},{onConflict:'user_id'});
      if(result.error)throw result.error;
      saved=true;updateAccountUI('Synced just now. Watching for updates from your other devices.','ready');
    }catch(error){updateAccountUI('Sync failed. Check the table setup and your Supabase project settings. '+(error.message||''),'error')}
    finally{syncing=false;if(syncAgain){syncAgain=false;syncTimer=setTimeout(()=>{syncTimer=null;syncToCloud()},300)}}
    return saved;
  }
  async function watchCloud(user){
    if(cloudChannel)await supabaseClient.removeChannel(cloudChannel);
    cloudChannel=supabaseClient.channel('tally-finance-'+user.id).on('postgres_changes',{event:'*',schema:'public',table:'finance_data',filter:'user_id=eq.'+user.id},payload=>{
      const remote=payload.new&&payload.new.data;if(!remote||!Array.isArray(remote.profiles)||canonical(remote)===canonical(state))return;
      if(syncTimer){updateAccountUI('This browser has unsaved changes. They will sync after saving.');return}
      state=remote;localStorage.setItem(KEY,JSON.stringify(state));render();updateAccountUI('Updated from your other device.','ready');
    }).subscribe(status=>{
      if(status==='SUBSCRIBED')updateAccountUI('Synced just now. Watching for updates from your other devices.','ready');
      else if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')updateAccountUI('Cloud saves work, but live updates are disconnected. Check Supabase Realtime settings.','error');
    });
  }
  async function stopCloudWatch(){
    if(cloudChannel&&supabaseClient){await supabaseClient.removeChannel(cloudChannel);cloudChannel=null}
  }
  async function hydrateCloud(user){
    cloudUser=user;updateAccountUI('Checking your secure cloud copy…');
    try{
      const result=await supabaseClient.from('finance_data').select('data').eq('user_id',user.id).maybeSingle();
      if(result.error)throw result.error;
      const remote=result.data&&result.data.data;
      if(remote&&Array.isArray(remote.profiles)){
        const loadRemote=confirm('A saved copy exists in your Supabase account. Choose OK to load it on this device. Choose Cancel to upload this browser’s current data to your account.');
        if(loadRemote){state=remote;localStorage.setItem(KEY,JSON.stringify(state));render();updateAccountUI('Your Supabase data is loaded on this device.','ready')}
        else await syncToCloud();
      }else await syncToCloud();
      await watchCloud(user);
    }catch(error){updateAccountUI('Your account is connected, but sync could not read finance_data. Run supabase/schema.sql and check its row-level security policies. '+(error.message||''),'error')}
  }
  async function initializeSupabase(){
    const config=window.TALLY_SUPABASE_CONFIG||{};
    if(!window.supabase||!config.url||!config.publishableKey){updateAccountUI('Supabase is not connected yet. Configure the project URL and publishable key for this app to enable sync.');return}
    try{
      supabaseClient=window.supabase.createClient(config.url,config.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
      updateAccountUI('Supabase is ready. Sign in or create a free account.','ready');
      supabaseClient.auth.onAuthStateChange((event,session)=>{
        cloudUser=session&&session.user||null;
        if(event==='SIGNED_OUT'){cloudUser=null;stopCloudWatch();updateAccountUI('Signed out. Your browser copy remains saved on this device.')}
        else if(cloudUser)updateAccountUI('Signed in. Checking your data…','ready');
        else updateAccountUI('Supabase is ready. Sign in or create a free account.','ready');
      });
      const result=await supabaseClient.auth.getSession();
      if(result.error)throw result.error;
      if(result.data.session)await hydrateCloud(result.data.session.user);
    }catch(error){supabaseClient=null;updateAccountUI('Supabase setup could not start. Check the project URL and publishable key. '+(error.message||''),'error')}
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
      const result=await supabaseClient.auth.signUp({email:$('#authEmail').value.trim(),password:$('#authPassword').value,options:{emailRedirectTo:new URL('./',window.location.href).href}});
      if(result.error)throw result.error;$('#authPassword').value='';
      if(result.data.session){await hydrateCloud(result.data.user);toast('Account created')}
      else updateAccountUI('Check your email to confirm your account, then sign in.','ready');
    }catch(error){updateAccountUI('Account creation failed. '+(error.message||''),'error')}
  }
  function txRow(t){
    const c=cat(t.categoryId), w=wallet(t.walletId);
    const label=t.type==='transfer'?(t.name||'Wallet transfer'):(t.name||c&&c.name||'Transaction');
    const meta=t.type==='transfer'?(w&&w.name||'Wallet')+' → '+(wallet(t.toWalletId)&&wallet(t.toWalletId).name||'Wallet'):(c&&c.name||'Uncategorized')+' · '+(w&&w.name||'Wallet')+' · '+t.date;
    const sign=t.type==='income'?'+':t.type==='expense'?'−':'';
    return '<div class="transaction-row"><span class="transaction-icon">'+esc(c&&c.icon||'⇄')+'</span><span class="transaction-copy"><strong>'+esc(label)+'</strong><small>'+esc(meta)+'</small></span><span class="transaction-amount '+(t.type==='income'?'amount-income':t.type==='transfer'?'amount-transfer':'amount-expense')+'">'+sign+money(t.amount)+'</span></div>';
  }
  function render(){
    const p=profile(), s=sums(), lastDay=new Date(month.getFullYear(),month.getMonth()+1,0).getDate();
    $('#profileName').textContent=p.name;$('.profile-avatar').textContent=initials(p.name);
    $('#monthLabel').textContent=month.toLocaleDateString('en-US',{month:'short'})+' 1 – '+lastDay+', '+month.getFullYear();
    $('#monthInput').value=keyMonth(month);
    $('#incomeColumnTotal').textContent=money(s.income);
    $('#walletColumnTotal').textContent=money(totalWallets());
    $('#expenseColumnTotal').textContent=money(s.expense);
    $('#incomeCategories').innerHTML=cats('income').filter(c=>!c.parentId).map(categoryTile).join('')||'<p class="grid-empty">Add an income source</p>';
    $('#expenseCategories').innerHTML=cats('expense').filter(c=>!c.parentId).map(categoryTile).join('')||'<p class="grid-empty">Add an expense category</p>';
    $('#walletList').innerHTML=p.wallets.map(w=>'<button class="wallet-card" type="button" data-wallet-id="'+esc(w.id)+'" aria-label="'+esc(w.name)+', '+esc(money(w.balance))+'"><span class="wallet-icon" style="background:'+esc(w.color)+'">'+esc(w.icon)+'</span><span class="wallet-name">'+esc(w.name)+'</span><strong class="wallet-balance">'+money(w.balance)+'</strong></button>').join('')||'<p class="grid-empty">Add an account</p>';
    if(view==='activity')renderActivity();
    if(view==='reports'){renderReports();renderBudgets();renderDebts();setReportPanels()}
    if(view==='settings')renderSettings();
  }
  function categoryTile(c){
    const b=Number(c.budget||0), amount=categoryTotal(c.id,c.type), children=profile().categories.filter(x=>x.parentId===c.id).length;
    return '<button class="category-card" type="button" data-category-id="'+esc(c.id)+'" data-type="'+c.type+'" aria-label="'+esc(c.name)+', '+esc(money(amount))+'"><span class="category-icon" style="background:'+esc(c.color)+'20;color:'+esc(c.color)+'">'+esc(c.icon)+'</span><span class="category-name">'+esc(c.name)+(children?'<span class="nested-count">'+children+'</span>':'')+'</span><strong class="category-amount">'+money(amount)+'</strong>'+(b?'<small class="category-budget">of '+money(b)+' limit</small>':'')+'</button>';
  }
  function categoryTotal(id,type){
    const ids=new Set([id]);let changed=true;
    while(changed){changed=false;profile().categories.forEach(c=>{if(c.parentId&&ids.has(c.parentId)&&!ids.has(c.id)){ids.add(c.id);changed=true}})}
    return transactions().filter(t=>t.type===type&&ids.has(t.categoryId)).reduce((n,t)=>n+t.amount,0);
  }
  function currencyGlyph(){
    const parts=new Intl.NumberFormat('en-US',{style:'currency',currency:profile().currency||'KZT',currencyDisplay:'narrowSymbol'}).formatToParts(0);
    return (parts.find(x=>x.type==='currency')||{}).value||profile().currency||'¤';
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
    let type,categoryId='',walletId='',toWalletId='',left,right;
    if(source.kind==='income'){
      type='income';categoryId=source.id;walletId=target.id;left=cat(source.id);right=wallet(target.id);
    }else if(target.kind==='expense'){
      type='expense';walletId=source.id;categoryId=target.id;left=wallet(source.id);right=cat(target.id);
    }else{
      type='transfer';walletId=source.id;toWalletId=target.id;left=wallet(source.id);right=wallet(target.id);
    }
    const label=type==='income'?'Record income':type==='expense'?'Record expense':'Transfer money';
    const detail=(left&&left.name||'')+' → '+(right&&right.name||'');
    const html='<form class="quick-transaction" id="quickTransactionForm" data-type="'+type+'" data-category-id="'+categoryId+'" data-wallet-id="'+walletId+'" data-to-wallet-id="'+toWalletId+'"><div class="quick-context"><div class="quick-context-icons"><span class="quick-context-icon">'+esc(left&&left.icon||'◉')+'</span><span class="quick-context-arrow">→</span><span class="quick-context-icon">'+esc(right&&right.icon||'◉')+'</span></div><span class="quick-context-copy"><strong>'+label+'</strong><small>'+esc(detail)+'</small></span></div><input type="hidden" name="amount" value=""><div class="quick-amount" aria-live="polite"><span class="quick-amount-currency">'+esc(currencyGlyph())+'</span><strong class="quick-amount-value" id="quickAmountValue">0</strong></div><div class="quick-keypad" role="group" aria-label="Amount keypad">'+['1','2','3','4','5','6','7','8','9'].map(n=>'<button type="button" class="quick-key" data-key-digit="'+n+'">'+n+'</button>').join('')+'<button type="button" class="quick-key utility" data-key-action="backspace" aria-label="Delete last digit">⌫</button><button type="button" class="quick-key" data-key-digit="0">0</button><button type="button" class="quick-key utility" data-key-action="clear">C</button></div><div class="quick-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button type="submit" class="button button-primary quick-confirm" disabled>Confirm</button></div></form>';
    openModal(label,html,false);
  }
  function saveTransactionEntry(entry){
    const amount=Number(entry.amount),w=wallet(entry.walletId);if(!(amount>0)||!Number.isFinite(amount)||!w){toast('Enter an amount');return false;}
    const t={id:uid(),date:entry.date||date(),type:entry.type,amount:amount,walletId:w.id,name:String(entry.name||'').trim()};
    if(entry.type==='transfer'){
      const destination=wallet(entry.toWalletId);if(!destination||destination.id===w.id){toast('Choose two different accounts');return false;}
      t.toWalletId=destination.id;t.name=t.name||'Account transfer';w.balance=Number(w.balance||0)-amount;destination.balance=Number(destination.balance||0)+amount;
    }else if(entry.type==='income'||entry.type==='expense'){
      const category=cat(entry.categoryId);if(!category||category.type!==entry.type){toast('Choose a matching category');return false;}
      t.categoryId=category.id;w.balance=Number(w.balance||0)+(entry.type==='income'?amount:-amount);
    }else return false;
    profile().transactions.push(t);save();closeModal();render();toast(entry.type==='transfer'?'Transfer recorded':'Transaction recorded');return true;
  }
  function updateQuickAmount(action,digit){
    const form=$('#quickTransactionForm');if(!form)return;
    const input=$('[name="amount"]',form);let value=input.value||'';
    if(action==='clear')value='';else if(action==='backspace')value=value.slice(0,-1);else if(digit!==undefined&&value.length<12)value=(value==='0'?'':value)+digit;
    value=value.replace(/^0+(?=\d)/,'');input.value=value;
    $('#quickAmountValue').textContent=value?new Intl.NumberFormat('en-US',{maximumFractionDigits:0}).format(Number(value)):'0';
    $('.quick-confirm',form).disabled=!(Number(value)>0);
  }
  function categoryManagerMarkup(){
    return '<div class="manage-cats"><div class="manage-cats-tools"><p>'+(categoryArrangeMode?'Use arrows to change order':'Category order is managed here.')+'</p><button type="button" class="button button-outline" data-toggle-category-arrange>'+(categoryArrangeMode?'Done':'Reorder')+'</button></div>'+['income','expense'].map(type=>'<h3 style="font:600 10px Manrope;color:#87918d;margin:14px 0 6px">'+(type==='income'?'INCOME':'EXPENSES')+'</h3>'+cats(type).map((c,index)=>'<div class="profile-row"><span class="category-icon">'+esc(c.icon)+'</span><strong>'+esc(c.name)+'</strong>'+(categoryArrangeMode?'<span class="category-order-controls"><button type="button" data-move-category="'+c.id+'" data-direction="-1" aria-label="Move '+esc(c.name)+' up" '+(index===0?'disabled':'')+'>↑</button><span class="category-order-number">'+(index+1)+'</span><button type="button" data-move-category="'+c.id+'" data-direction="1" aria-label="Move '+esc(c.name)+' down" '+(index===cats(type).length-1?'disabled':'')+'>↓</button></span>':'<button class="budget-edit-btn" data-edit-category="'+c.id+'">Edit</button>')+'</div>').join('')+'<button class="button button-outline" data-add-category="'+type+'">＋ Add '+type+' category</button>').join('')+'</div>';
  }
  function moveCategory(id,direction){
    const p=profile(),item=cat(id);if(!item)return;
    const group=p.categories.filter(c=>c.type===item.type),index=group.findIndex(c=>c.id===id),other=group[index+direction];if(!other)return;
    const from=p.categories.findIndex(c=>c.id===id),to=p.categories.findIndex(c=>c.id===other.id);[p.categories[from],p.categories[to]]=[p.categories[to],p.categories[from]];
    save();render();$('#modalBody').innerHTML=categoryManagerMarkup();
  }
  function setReportPanels(){
    $$('[data-report-panel]').forEach(p=>{const active=p.dataset.reportPanel===reportSection;p.classList.toggle('active',active);p.hidden=!active});
    $$('.report-tab').forEach(b=>b.classList.toggle('active',b.dataset.reportSection===reportSection));
  }
  function setView(next){
    if(next==='budgets'||next==='debts'){reportSection=next;next='reports'}
    view=next;$$('.view').forEach(v=>v.classList.toggle('active',v.id===next+'View'));
    $$('.nav-item').forEach(b=>{const active=b.dataset.view===next;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
    document.title='Tally — '+({overview:'Dashboard',activity:'History',reports:'Report',settings:'Settings'})[next];
    render();window.scrollTo(0,0);
  }
  function setReportSection(next){
    reportSection=next;
    if(view!=='reports')setView('reports');else{renderReports();renderBudgets();renderDebts();setReportPanels();window.scrollTo(0,0)}
  }
  function openModal(title,html,wide){
    $('#modalTitle').textContent=title;$('#modal').classList.toggle('wide',!!wide);$('#modal').classList.toggle('quick-modal',html.includes('quick-transaction'));$('#modalBody').innerHTML=html;$('#modalBackdrop').hidden=false;document.body.style.overflow='hidden';
    const first=$('input:not([type=hidden]),select', $('#modalBody'));if(first)first.focus();
  }
  function closeModal(){ $('#modalBackdrop').hidden=true;document.body.style.overflow='';categoryArrangeMode=false; }
  function optCats(type,selected){
    return cats(type).map(c=>'<option value="'+esc(c.id)+'" '+(selected===c.id?'selected':'')+'>'+esc(c.name)+'</option>').join('');
  }
  function optWallets(selected){
    return profile().wallets.map(w=>'<option value="'+esc(w.id)+'" '+(selected===w.id?'selected':'')+'>'+esc(w.name)+' · '+money(w.balance)+'</option>').join('');
  }
  function transactionForm(type,categoryId,walletId){
    type=type||'expense';const transfer=type==='transfer';const cid=categoryId||cats(type)[0]&&cats(type)[0].id;
    const from=walletId||profile().wallets[0]&&profile().wallets[0].id,to=profile().wallets.find(w=>w.id!==from);
    return '<form id="transactionForm"><div class="type-tabs">'+['expense','income','transfer'].map(t=>'<button type="button" class="type-tab '+(t===type?'active':'')+'" data-modal-type="'+t+'">'+(t==='transfer'?'Transfer':t[0].toUpperCase()+t.slice(1))+'</button>').join('')+'</div><div class="form-grid"><div class="form-field full"><label>Amount</label><input name="amount" type="number" min="1" step="1" placeholder="0" required></div>'+(transfer?'<div class="form-field"><label>From wallet</label><select name="walletId">'+optWallets(from)+'</select></div><div class="form-field"><label>To wallet</label><select name="toWalletId">'+optWallets(to&&to.id)+'</select></div>':'<div class="form-field"><label>'+(type==='income'?'Income source':'Category')+'</label><select name="categoryId">'+optCats(type,cid)+'</select></div><div class="form-field"><label>Wallet</label><select name="walletId">'+optWallets(walletId)+'</select></div>')+'<div class="form-field"><label>Date</label><input name="date" type="date" value="'+date()+'" required></div><div class="form-field"><label>What was it for?</label><input name="name" maxlength="50" placeholder="A little note"></div></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary" type="submit">Save transaction</button></div></form>';
  }
  function openTransaction(type,cid,wid){openModal(type==='transfer'?'Move money':'New transaction',transactionForm(type,cid,wid));}
  function renderActivity(){
    const q=($('#activitySearch').value||'').toLowerCase(),filter=$('#typeFilter').value;
    const list=profile().transactions.slice().filter(t=>(filter==='all'||t.type===filter)&&((t.name||'')+' '+(cat(t.categoryId)&&cat(t.categoryId).name||'')+' '+(t.note||'')).toLowerCase().includes(q)).sort((a,b)=>b.date.localeCompare(a.date));
    $('#activityList').innerHTML=list.map(txRow).join('')||'<div class="empty-state">No transactions found. Try another search.</div>';
  }
  function renderBudgets(){
    const cc=cats('expense'),s=sums().expense,total=cc.reduce((n,c)=>n+Number(c.budget||0),0);
    $('#budgetSummary').innerHTML='<article class="summary-card"><div class="summary-top"><span>Spent this month</span></div><strong>'+money(s)+'</strong><small>Across '+cc.length+' categories</small></article><article class="summary-card"><div class="summary-top"><span>Monthly limits</span></div><strong>'+money(total)+'</strong><small>Flexible, when you need them</small></article><article class="summary-card"><div class="summary-top"><span>Left to spend</span></div><strong>'+money(total-s)+'</strong><small>A gentle guide, not a rule</small></article>';
    $('#budgetsList').innerHTML=cc.map(c=>'<div class="budget-category-row"><div class="budget-cat"><span class="category-icon" style="background:'+c.color+'20;color:'+c.color+'">'+esc(c.icon)+'</span><span><strong>'+esc(c.name)+'</strong><small>'+money(spent(c.id))+' spent this month</small></span></div><span class="budget-row-track"><i style="width:'+(c.budget?Math.min(100,spent(c.id)/c.budget*100):0)+'%;background:'+c.color+'"></i></span><span class="budget-row-number">'+(c.budget?money(spent(c.id))+' / '+money(c.budget):'No limit')+'</span><button class="budget-edit-btn" data-edit-category="'+c.id+'">'+(c.budget?'Edit limit':'Set a limit')+'</button></div>').join('');
  }
  function renderDebts(){
    const ds=profile().debts,owed=ds.filter(d=>d.direction==='owed_to_me').reduce((n,d)=>n+d.amount,0),owing=ds.filter(d=>d.direction==='owed_by_me').reduce((n,d)=>n+d.amount,0);
    $('#debtOverview').innerHTML='<article class="debt-hero"><small>Coming back to you</small><strong>'+money(owed)+'</strong><small>Across '+ds.filter(d=>d.direction==='owed_to_me').length+' balances</small></article><article class="debt-hero"><small>To pay back</small><strong>'+money(owing)+'</strong><small>Across '+ds.filter(d=>d.direction==='owed_by_me').length+' balances</small></article>';
    $('#debtsList').innerHTML=ds.map(d=>'<div class="debt-row"><span class="debt-avatar">'+esc(initials(d.name))+'</span><span><strong>'+esc(d.name)+'</strong><small>'+(d.direction==='owed_to_me'?'Owes you':'You owe')+(d.note?' · '+esc(d.note):'')+'</small></span><span class="debt-amount">'+money(d.amount)+'<small>Open balance</small></span><button class="debt-action" data-debt-action="'+d.id+'">Update</button></div>').join('')||'<div class="empty-state">No open balances.</div>';
  }
  function renderReports(){
    const s=sums();$('#reportKpis').innerHTML='<div class="report-kpi"><small>Income this month</small><strong class="income-total">'+money(s.income)+'</strong></div><div class="report-kpi"><small>Expenses this month</small><strong>'+money(s.expense)+'</strong></div><div class="report-kpi"><small>Difference</small><strong class="income-total">'+money(s.income-s.expense)+'</strong></div>';
    const rows=cats('expense').map(c=>({c:c,n:spent(c.id)})).filter(x=>x.n).sort((a,b)=>b.n-a.n),sum=rows.reduce((n,x)=>n+x.n,0);let angle=0,stops=[];
    rows.forEach(x=>{const a=angle;angle+=x.n/sum*100;stops.push(x.c.color+' '+a+'% '+angle+'%')});
    $('#categoryChart').innerHTML=rows.length?'<div class="donut-wrap"><div class="donut-chart" style="background:conic-gradient('+stops.join(',')+')"><div class="donut-center">'+money(sum)+'<small>spent</small></div></div><div class="donut-legend">'+rows.slice(0,5).map(x=>'<div class="donut-legend-row"><span><i style="--legend:'+x.c.color+'"></i>'+esc(x.c.name)+'</span><strong>'+Math.round(x.n/sum*100)+'%</strong></div>').join('')+'</div></div>':'<div class="chart-empty">Add an expense to see your spending breakdown.</div>';
    const count=$('#reportPeriod').value==='six'?6:1,periods=[];
    for(let i=count-1;i>=0;i--){const d=new Date(today.getFullYear(),today.getMonth()-i,1),m=sums(d);periods.push({label:d.toLocaleDateString('en-US',{month:'short'}),income:m.income,expense:m.expense})}
    const max=Math.max(1,...periods.map(x=>Math.max(x.income,x.expense)));
    $('#lineChart').innerHTML='<div style="height:190px;display:grid;grid-template-columns:repeat('+periods.length+',1fr);gap:8px;padding:12px 4px 0;border-bottom:1px solid #eef0f1">'+periods.map(x=>'<div style="height:100%;display:grid;grid-template-rows:1fr auto;align-items:end;min-width:0"><div style="height:100%;display:flex;align-items:end;justify-content:center;gap:4px"><i title="Income '+money(x.income)+'" style="width:20%;height:'+Math.max(2,x.income/max*100)+'%;background:#81aa8b;border-radius:4px 4px 0 0"></i><i title="Spending '+money(x.expense)+'" style="width:20%;height:'+Math.max(2,x.expense/max*100)+'%;background:#d6a36c;border-radius:4px 4px 0 0"></i></div><small style="font-size:8px;color:#99a29b;text-align:center;padding:4px 0">'+x.label+'</small></div>').join('')+'</div>';
    $('#reportCategoryDetails').innerHTML=cats('expense').map(c=>'<div class="detail-budget-row"><span class="category-info"><span class="category-icon" style="background:'+c.color+'20;color:'+c.color+'">'+esc(c.icon)+'</span><strong>'+esc(c.name)+'</strong></span><span class="detail-track"><i style="width:'+(c.budget?Math.min(100,spent(c.id)/c.budget*100):0)+'%;--track:'+c.color+'"></i></span><span class="detail-number">'+money(spent(c.id))+(c.budget?' / '+money(c.budget):'')+'</span></div>').join('');
  }
  function renderSettings(){
    $('#currencySetting').value=profile().currency||'KZT';$('#themeLabel').textContent=state.theme==='dark'?'Dark':'Light';$('#themeSetting').classList.toggle('on',state.theme==='dark');
    $('#profileList').innerHTML=state.profiles.map(p=>'<div class="profile-row"><span class="profile-avatar">'+esc(initials(p.name))+'</span><strong>'+esc(p.name)+'</strong><small>'+(p.id===state.current?'Current profile':'Local profile')+'</small></div>').join('');
    updateAccountUI();
  }
  const iconSet=['🏠','🛒','🚗','🛍️','💊','☕','✦','💼','🌱','💳','💵','🎁'];
  const colors=['#7ca984','#d3a46f','#8670b4','#78a5bb','#d07e74','#91a9ce','#c594b2','#8b9b71'];
  function categoryForm(type,id){
    const old=id&&cat(id);icon=old&&old.icon||iconSet[0];color=old&&old.color||colors[0];
    return '<form id="categoryForm" data-type="'+type+'" data-id="'+(id||'')+'"><div class="form-field"><label>Name</label><input name="name" required value="'+esc(old&&old.name||'')+'" placeholder="e.g. Family outings"></div><div class="form-field"><label>Subcategory of</label><select name="parentId"><option value="">None · top level</option>'+cats(type).filter(c=>c.id!==id).map(c=>'<option value="'+c.id+'" '+(old&&old.parentId===c.id?'selected':'')+'>'+esc(c.name)+'</option>').join('')+'</select></div><div class="form-field"><label>Icon</label><div class="icon-options">'+iconSet.map(i=>'<button class="icon-option '+(icon===i?'selected':'')+'" type="button" data-icon="'+i+'">'+i+'</button>').join('')+'</div></div><div class="form-field"><label>Color</label><div class="color-options">'+colors.map(c=>'<button class="color-option '+(color===c?'selected':'')+'" type="button" style="background:'+c+'" data-color="'+c+'"></button>').join('')+'</div></div>'+(type==='expense'?'<div class="form-field"><label>Monthly limit · optional</label><input type="number" name="budget" min="0" value="'+(old&&old.budget||'')+'" placeholder="No limit"></div>':'')+'<div class="modal-actions">'+(old?'<button type="button" class="button button-outline" data-delete-category="'+id+'">Delete category</button>':'<button type="button" class="button button-outline" data-cancel>Cancel</button>')+'<button class="button button-primary">'+(old?'Save changes':'Add category')+'</button></div></form>';
  }
  function walletForm(id){
    const old=id&&wallet(id);icon=old&&old.icon||'💳';color=old&&old.color||'#d8eee2';
    return '<form id="walletForm" data-id="'+(id||'')+'"><div class="form-field"><label>Account name</label><input name="name" required value="'+esc(old&&old.name||'')+'" placeholder="e.g. Travel savings"></div><div class="form-field"><label>Icon</label><div class="icon-options">'+iconSet.map(i=>'<button class="icon-option '+(icon===i?'selected':'')+'" type="button" data-icon="'+i+'">'+i+'</button>').join('')+'</div></div><div class="form-field"><label>Color</label><div class="color-options">'+colors.map(c=>'<button class="color-option '+(color===c?'selected':'')+'" type="button" style="background:'+c+'" data-color="'+c+'"></button>').join('')+'</div></div><div class="form-field"><label>Current balance</label><input name="balance" type="number" required value="'+(old?old.balance:0)+'"></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary">Save account</button></div></form>';
  }
  function openDebt(){
    openModal('Add a debt','<form id="debtForm"><div class="form-field"><label>Who or what?</label><input name="name" required placeholder="A person or loan"></div><div class="form-grid"><div class="form-field"><label>Direction</label><select name="direction"><option value="owed_to_me">They owe me</option><option value="owed_by_me">I owe them</option></select></div><div class="form-field"><label>Remaining amount</label><input name="amount" type="number" min="1" required></div></div><div class="form-field"><label>Note · optional</label><input name="note" placeholder="A little context"></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary">Save debt</button></div></form>');
  }
  function exportCsv(){
    const p=profile(),rows=[['date','type','name','category','wallet','to_wallet','amount','note']];
    p.transactions.forEach(t=>rows.push([t.date,t.type,t.name||'',cat(t.categoryId)&&cat(t.categoryId).name||'',wallet(t.walletId)&&wallet(t.walletId).name||'',wallet(t.toWalletId)&&wallet(t.toWalletId).name||'',t.amount,t.note||'']));
    const text=rows.map(r=>r.map(x=>'"'+String(x).replace(/"/g,'""')+'"').join(',')).join('\r\n'),a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([text],{type:'text/csv'}));a.download='tally-transactions.csv';a.click();URL.revokeObjectURL(a.href);toast('CSV downloaded');
  }
  function parseCsv(text){
    const rows=[];let row=[],field='',quoted=false;
    for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'&&quoted&&text[i+1]==='"'){field+='"';i++}else if(c==='"')quoted=!quoted;else if(c===','&&!quoted){row.push(field);field=''}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(x=>x))rows.push(row);row=[];field=''}else field+=c}
    row.push(field);if(row.some(x=>x))rows.push(row);return rows;
  }
  document.addEventListener('click',(e)=>{
    const digit=e.target.closest('[data-key-digit]');if(digit){updateQuickAmount('digit',digit.dataset.keyDigit);return}
    const keyAction=e.target.closest('[data-key-action]');if(keyAction){updateQuickAmount(keyAction.dataset.keyAction);return}
    const n=e.target.closest('[data-view]');if(n){setView(n.dataset.view);return}
    const reportTab=e.target.closest('[data-report-section]');if(reportTab){setReportSection(reportTab.dataset.reportSection);return}
    const go=e.target.closest('[data-go]');if(go){setView(go.dataset.go);return}
    const addc=e.target.closest('[data-add-category]');if(addc){openModal('Add a category',categoryForm(addc.dataset.addCategory));return}
    const ct=e.target.closest('.category-card');if(ct){openTransaction(ct.dataset.type,ct.dataset.categoryId);return}
    const arrange=e.target.closest('[data-toggle-category-arrange]');if(arrange){categoryArrangeMode=!categoryArrangeMode;$('#modalBody').innerHTML=categoryManagerMarkup();return}
    const moveCategoryButton=e.target.closest('[data-move-category]');if(moveCategoryButton){moveCategory(moveCategoryButton.dataset.moveCategory,Number(moveCategoryButton.dataset.direction));return}
    const ec=e.target.closest('[data-edit-category]');if(ec){const existing=cat(ec.dataset.editCategory);openModal('Edit category',categoryForm(existing&&existing.type||'expense',ec.dataset.editCategory));return}
    if(e.target.closest('#activityAdd')){openTransaction('expense');return}
    if(e.target.closest('#addWallet')){openModal('Add an account',walletForm());return}
    const wc=e.target.closest('.wallet-card');if(wc){openModal('Wallet',walletForm(wc.dataset.walletId));return}
    if(e.target.closest('#prevMonth')){month=new Date(month.getFullYear(),month.getMonth()-1,1);render();return}
    if(e.target.closest('#nextMonth')){month=new Date(month.getFullYear(),month.getMonth()+1,1);render();return}
    if(e.target.closest('#themeToggle,#themeSetting')){state.theme=state.theme==='dark'?'light':'dark';document.body.classList.toggle('dark',state.theme==='dark');save();renderSettings();return}
    if(e.target.closest('#addDebt')){openDebt();return}
    const debt=e.target.closest('[data-debt-action]');if(debt){const d=profile().debts.find(x=>x.id===debt.dataset.debtAction);if(d)openModal('Update balance','<form id="paymentForm" data-id="'+d.id+'"><p style="font-size:11px;color:#78838b">Current balance: '+money(d.amount)+'</p><div class="form-field"><label>Amount paid or received</label><input name="amount" type="number" min="1" max="'+d.amount+'" required></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary">Update balance</button></div></form>');return}
    if(e.target.closest('#exportCsv')){exportCsv();return}
    if(e.target.closest('#addProfile')){openModal('Add a profile','<form id="profileForm"><div class="form-field"><label>Profile name</label><input name="name" required placeholder="e.g. My household"></div><div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Cancel</button><button class="button button-primary">Create profile</button></div></form>');return}
    if(e.target.closest('[data-auth-action="signup"]')){signUp();return}
    if(e.target.closest('#syncNow')){syncToCloud();return}
    if(e.target.closest('#signOut')){if(supabaseClient)supabaseClient.auth.signOut().then(({error})=>{if(error)throw error;cloudUser=null;updateAccountUI('Signed out. Your browser copy remains saved on this device.');toast('Signed out')}).catch(error=>updateAccountUI('Sign-out failed. '+(error.message||''),'error'));return}
    if(e.target.closest('#profileSwitch')){openModal('Your profiles','<div class="profile-picker">'+state.profiles.map(p=>'<button class="profile-picker-option" type="button" data-switch-profile="'+p.id+'"><span class="profile-avatar">'+esc(initials(p.name))+'</span><span><strong>'+esc(p.name)+'</strong><small>'+(p.id===state.current?'Current profile':'Personal profile')+'</small></span><span class="profile-picker-check">'+(p.id===state.current?'✓':'')+'</span></button>').join('')+'<div class="modal-actions"><button type="button" class="button button-outline" data-cancel>Close</button><button type="button" class="button button-primary" id="addProfile">＋ Add a profile</button></div></div>');return}
    if(e.target.closest('#manageCategories')){categoryArrangeMode=false;openModal('Manage categories',categoryManagerMarkup(),true);return}
    if(e.target.closest('#closeModal,[data-cancel]')){closeModal();return}
    const tab=e.target.closest('[data-modal-type]');if(tab){openModal(tab.dataset.modalType==='transfer'?'Move money':'New transaction',transactionForm(tab.dataset.modalType));return}
    const ic=e.target.closest('[data-icon]');if(ic){icon=ic.dataset.icon;$$('[data-icon]').forEach(x=>x.classList.toggle('selected',x===ic));return}
    const co=e.target.closest('[data-color]');if(co){color=co.dataset.color;$$('[data-color]').forEach(x=>x.classList.toggle('selected',x===co));return}
    const switchProfile=e.target.closest('[data-switch-profile]');if(switchProfile){state.current=switchProfile.dataset.switchProfile;save();closeModal();render();toast('Profile switched');return}
    const del=e.target.closest('[data-delete-category]');if(del){const id=del.dataset.deleteCategory;if(confirm('Remove this category? Existing transactions will stay in your history.')){const p=profile();p.categories=p.categories.filter(c=>c.id!==id&&c.parentId!==id);p.transactions.forEach(t=>{if(t.categoryId===id)t.categoryId='' });save();closeModal();render();toast('Category removed')}return}
  });
  document.addEventListener('submit',(e)=>{
    e.preventDefault();const f=e.target,fd=new FormData(f),p=profile();
    if(f.id==='authForm'){signIn();return}
    if(f.id==='transactionForm'){
      const type=$('.type-tab.active',f).dataset.modalType;
      saveTransactionEntry({type,amount:fd.get('amount'),walletId:fd.get('walletId'),toWalletId:fd.get('toWalletId'),categoryId:fd.get('categoryId'),name:fd.get('name'),date:fd.get('date')});return;
    }
    if(f.id==='quickTransactionForm'){
      saveTransactionEntry({type:f.dataset.type,amount:fd.get('amount'),walletId:f.dataset.walletId,toWalletId:f.dataset.toWalletId,categoryId:f.dataset.categoryId});return;
    }
    if(f.id==='categoryForm'){
      const id=f.dataset.id,obj={id:id||uid(),name:fd.get('name').trim(),type:f.dataset.type,parentId:fd.get('parentId')||'',icon:icon,color:color};
      if(Number(fd.get('budget'))>0)obj.budget=Number(fd.get('budget'));const i=p.categories.findIndex(c=>c.id===id);if(i<0)p.categories.push(obj);else p.categories[i]=obj;save();closeModal();render();toast('Category saved');return;
    }
    if(f.id==='walletForm'){
      const id=f.dataset.id,obj={id:id||uid(),name:fd.get('name').trim(),icon:icon,color:color,balance:Number(fd.get('balance'))||0},old=wallet(id);if(old)Object.assign(old,obj);else p.wallets.push(obj);save();closeModal();render();toast('Wallet saved');return;
    }
    if(f.id==='debtForm'){p.debts.push({id:uid(),name:fd.get('name').trim(),direction:fd.get('direction'),amount:Number(fd.get('amount')),note:fd.get('note').trim()});save();closeModal();render();toast('Debt saved');return}
    if(f.id==='paymentForm'){const d=p.debts.find(x=>x.id===f.dataset.id);if(d){d.amount=Math.max(0,d.amount-Number(fd.get('amount')));if(!d.amount)p.debts=p.debts.filter(x=>x.id!==d.id)}save();closeModal();render();toast('Debt balance updated');return}
    if(f.id==='profileForm'){const p2={id:uid(),name:fd.get('name').trim(),currency:'KZT',categories:[],wallets:[],transactions:[],debts:[]};state.profiles.push(p2);state.current=p2.id;save();closeModal();render();toast('Profile created');return}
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
  $('#monthInput').addEventListener('change',(e)=>{const parts=e.target.value.split('-').map(Number);if(parts.length===2&&parts[0]&&parts[1]){month=new Date(parts[0],parts[1]-1,1);render()}});
  $('#currencySetting').addEventListener('change',(e)=>{profile().currency=e.target.value;save();render();toast('Currency updated')});
  $('#importCsv').addEventListener('change',(e)=>{
    const file=e.target.files&&e.target.files[0];if(!file)return;
    file.text().then(text=>{const rows=parseCsv(text),heads=(rows.shift()||[]).map(x=>x.trim().toLowerCase());let count=0;
      rows.forEach(r=>{const get=k=>r[heads.indexOf(k)]||'',amount=Number(get('amount')),type=get('type').toLowerCase(),d=get('date');if(!(amount>0)||!['income','expense','transfer'].includes(type)||!/^\d{4}-\d{2}-\d{2}$/.test(d))return;
        const p=profile(),c=p.categories.find(x=>x.name.toLowerCase()===get('category').toLowerCase()&&x.type===type),w=p.wallets.find(x=>x.name.toLowerCase()===get('wallet').toLowerCase())||p.wallets[0],to=p.wallets.find(x=>x.name.toLowerCase()===get('to_wallet').toLowerCase());if(!w)return;
        const t={id:uid(),date:d,type:type,name:get('name'),amount:amount,walletId:w.id,categoryId:c&&c.id||''};if(type==='income')w.balance+=amount;else if(type==='expense')w.balance-=amount;else if(to){t.toWalletId=to.id;w.balance-=amount;to.balance+=amount}p.transactions.push(t);count++;
      });save();render();toast(count+' transaction'+(count===1?'':'s')+' imported');
    }).catch(()=>toast('Could not read the CSV'));e.target.value='';
  });
  $('#modalBackdrop').addEventListener('click',(e)=>{if(e.target.id==='modalBackdrop')closeModal()});
  document.addEventListener('keydown',(e)=>{
    if(e.key==='Escape'){cancelMoneyGesture();closeModal();return}
    if($('#modalBackdrop').hidden||!$('#quickTransactionForm'))return;
    if(/^\d$/.test(e.key)){updateQuickAmount('digit',e.key);e.preventDefault()}
    else if(e.key==='Backspace'){updateQuickAmount('backspace');e.preventDefault()}
    else if(e.key==='Delete'){updateQuickAmount('clear');e.preventDefault()}
    else if(e.key==='Enter'&&!$('.quick-confirm').disabled){$('.quick-confirm').click();e.preventDefault()}
  });
  document.body.classList.toggle('dark',state.theme==='dark');render();updateAccountUI('Connecting to Supabase…');initializeSupabase();
})();
