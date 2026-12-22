// Local event operations. Imported totals never change this device's counters.
// Keep a recoverable snapshot in the launcher profile, outside shared folders.
async function eventBackup(key,value){
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('portal-vote-recovery',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('verified');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('verified',value===undefined?'readonly':'readwrite');
      const table=tx.objectStore('verified');
      if(value!==undefined)table.put(value,key);
      const check=table.get(key);
      tx.oncomplete=()=>resolve(check.result);
      tx.onabort=()=>reject(tx.error);
    });
  }finally{db.close();}
}
function playSnapshot(id){
  if(!viewPreferencesReady||viewsLibrary!==id)return;
  return games.filter(g=>!g.identityConflict&&reactionId.test(g.id)&&gameViews.get(g.id)?.playCount).map(g=>{
    const v=gameViews.get(g.id);
    return [g.id,v.playCount,v.playSeconds||0];
  });
}
function showCopyHealth(){
  if(!localLibrary)return $('#copyHealth').textContent='ゲームフォルダーを開いてください。';
  const prefix=reactionPrefix(localLibrary);
  try{
    const count=Object.keys(localStorage).filter(k=>k.startsWith(prefix)).length;
    const pending=[...reactionQueue].filter(k=>k.startsWith(prefix)).length;
    $('#copyHealth').textContent='このPCの記録 '+count+'作品 ／ フォルダーへの保存待ち '+pending+'作品'+(root?.nativeReadOnly?'（読み取り専用）':'');
  }catch{$('#copyHealth').textContent='端末の保存状態を確認できません。';}
}
$('#retryCopies').onclick=async()=>{
  queueExistingReactions();
  showCopyHealth();
  await flushPendingReactions();
  showCopyHealth();
};
function csvCell(v){
  let s=String(v??'');
  if(/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(s))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}
function eventReport(packets,id){
  const merged=mergeReactionPackets(packets),day=$('#eventDate').value;
  const report=reactionReport(merged,'選択したファイルの5種類');
  const expected=new Set($('#roster').value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean));
  const names=new Map(games.map(g=>[g.id,g.title]));
  const plays=new Map(),last=new Map(),seen=new Set(),ambiguous=new Set();
  for(const p of merged){
    const ids=new Set();
    if(p.plays!==undefined&&(!Array.isArray(p.plays)||p.plays.length>10000))throw Error('起動記録を確認してください。');
    for(const item of p.plays||[]){
      if(!Array.isArray(item)||item.length!==3||typeof item[0]!=='string'||!reactionId.test(item[0])||ids.has(item[0])||!item.slice(1).every(x=>Number.isSafeInteger(x)&&x>=0))throw Error('起動記録が不正です。');
      const [gid,n,s]=item;ids.add(gid);
      const total=plays.get(gid)||[0,0];
      total[0]+=n;total[1]+=s;
      if(!total.every(Number.isSafeInteger))throw Error('起動記録の合計が大きすぎます。');
      plays.set(gid,total);
    }
  }
  for(const e of report.履歴)last.set(e.端末ID,e.日時JST);
  for(const pc of report.端末別){
    if(seen.has(pc.端末名))ambiguous.add(pc.端末名);
    seen.add(pc.端末名);expected.delete(pc.端末名);
    pc.最終反応JST=last.get(pc.端末ID)||'日時不明';
  }
  report.未回収=[...expected];
  report.起動累計=[...plays].map(([gid,[n,s]])=>({作品ID:gid,作品名:names.get(gid)||gid,起動回数:n,秒:s}));
  if(day){
    report.対象=day+' JST（日時不明分を除外）';
    report.履歴=report.履歴.filter(e=>e.日時JST.startsWith(day));
    report.時間別=report.時間別.filter(e=>e.時間JST.startsWith(day));
    report.日時不明=[];
    const clear=obj=>Object.keys(obj).forEach(k=>obj[k]=0);
    clear(report.種類別);report.総数=report.履歴.length;
    for(const r of [...report.作品,...report.端末別]){r.合計=0;clear(r.集計);}
    const works=new Map(report.作品.map(r=>[r.作品ID,r])),pcs=new Map(report.端末別.map(r=>[r.端末ID,r]));
    for(const e of report.履歴){
      report.種類別[e.種類]++;
      for(const r of [works.get(e.作品ID),pcs.get(e.端末ID)]){r.合計++;r.集計[e.種類]++;}
    }
    report.作品.sort((a,b)=>b.合計-a.合計);
  }
  renderReactionReport(report);
  const status=$('#collectionStatus');
  status.style.whiteSpace='pre-wrap';
  status.textContent=[report.対象,'回収済み '+seen.size+'名称 ／ 未回収 '+([...expected].join('、')||($('#roster').value.trim()?'なし':'予定未設定')),
    ...[...ambiguous].map(n=>'端末名が重複しています：'+n),...report.端末別.map(p=>p.端末名+' ／ 最終反応（全期間） '+p.最終反応JST),
    '起動・時間は全期間（記録のある端末のみ）',...report.起動累計.slice(0,100).map(r=>r.作品名+'　'+r.起動回数+'回 ／ '+r.秒+'秒')].join('\n');
  const csv=$('#csvReport');csv.hidden=false;
  csv.onclick=()=>{
    const rows=[[report.対象],['順位','作品名','作品ID','合計',...Object.keys(report.種類別)],...report.作品.map((r,i)=>[i+1,r.作品名,r.作品ID,r.合計,...Object.values(r.集計)]),
      ['時間JST','作品名','作品ID','合計',...Object.keys(report.種類別)],...report.時間別.map(r=>[r.時間JST,r.作品名,r.作品ID,r.合計,...Object.values(r.集計)]),
      ['全期間','作品ID','起動回数','秒'],...report.起動累計.map(r=>[r.作品名,r.作品ID,r.起動回数,r.秒])];
    reactionDownload('ranking-'+(day||'all')+'.csv','\uFEFF'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n'));
  };
}
$('#eventDate').onchange=resetReactionReport;
$('#roster').oninput=()=>{
  resetReactionReport();
  try{localStorage.setItem('gp.roster.'+localLibrary,$('#roster').value);}catch{}
};

function eventPref(key,def=''){
  try{return localStorage.getItem('gp.event.'+key)??def;}catch{return def;}
}
function showEventSettings(){
  showCopyHealth();
  try{$('#roster').value=localStorage.getItem('gp.roster.'+localLibrary)||'';}catch{}
  $('#bulkPanel').hidden=launcherEdition==='player'||!editingEnabled;

}
function unlockEvent(){
  if(!document.body.hasAttribute('data-event-mode'))return true;
  if(!confirm('イベントモードを解除して設定を変更しますか？'))return false;
  document.body.removeAttribute('data-event-mode');
  return true;
}

for(const key of ['idleMinutes','warmGames']){
  const field=$('#'+key);
  if(key==='warmGames')field.checked=eventPref(key)==='true';
  else field.value=eventPref(key,'0');
  field.onchange=()=>{try{localStorage.setItem('gp.event.'+key,key==='warmGames'?String(field.checked):field.value);}catch{status('次回の設定を保存できません。');}};
}
let eventActiveAt=Date.now(),warmedLibrary=null,warming=false;
const idleTip=document.createElement('button');
idleTip.className='idle-tip';idleTip.hidden=true;
$('#player').append(idleTip);
function eventInput(){eventActiveAt=Date.now();idleTip.hidden=true;}
for(const key of ['pointerdown','pointermove','keydown','wheel'])window.addEventListener(key,eventInput,{capture:true,passive:true});
idleTip.onclick=eventInput;
setInterval(()=>{
  if(window.portalScreenLock){eventInput();return;}
  const limit=Number($('#idleMinutes').value)*60000;
  if(launcherEdition!=='player'||!limit||!activePlay?.startedAt||busy||playerRequest||!$('#player').open||document.querySelector('dialog[open]:not(#player)'))return eventInput();
  if(navigator.getGamepads)try{
    if(Array.from(navigator.getGamepads()).some(g=>g&&(g.buttons.some(b=>b.pressed)||g.axes.some(a=>Math.abs(a)>.25))))return eventInput();
  }catch{}
  const left=Math.ceil((limit-(Date.now()-eventActiveAt))/1000);
  if(left<=0){eventInput();void closePlayer();}
  else if(left<=20){idleTip.textContent='あと'+left+'秒で一覧に戻ります。続ける';idleTip.hidden=false;}
},1000);
setInterval(async()=>{
  if(launcherEdition!=='player'||warming||!root||warmedLibrary===root||!$('#warmGames').checked||!homeIsQuiet()||busy||!viewPreferencesReady||viewsLibrary!==localLibrary)return;
  const popular=games.filter(g=>!g.settingsError&&g.kind!=='exe'&&gameViews.get(g.id)?.playCount)
    .sort((a,b)=>gameViews.get(b.id).playCount-gameViews.get(a.id).playCount).slice(0,3);
  if(!popular.length)return;
  warming=true;warmedLibrary=root;
  try{
    for(const game of popular){
      if(root!==warmedLibrary||!homeIsQuiet()||busy||!$('#warmGames').checked)break;
      if(game.handle.nativeDesktop){
        const info=await game.handle.getFileInfo();
        if(!Number.isSafeInteger(info.size)||info.size>2097152)continue;
      }
      const file=await game.handle.getFile();
      await file.slice(0,524288).arrayBuffer();
    }
  }catch{}finally{warming=false;}
},15000);
$('#batchPost').onclick=()=>writeAction(async()=>{
  if(settingsReceipts.some(a=>a.libraryId===localLibrary))throw Error('先に保存結果を確認してください。');
  const field=$('#batchInput'),result=$('#batchResult'),files=[...field.files];
  if(!editingEnabled||launcherEdition==='player'||!root)throw Error('編集モードを有効にしてください。');
  const jobs=new Map(),stem=f=>f.name.replace(/\.[^.]+$/,'').normalize('NFC').toLowerCase();
  for(const f of files.filter(f=>/\.(html?|zip)$/i.test(f.name))){
    if(jobs.has(stem(f))||games.some(g=>g.title.normalize('NFC').toLowerCase()===stem(f)))throw Error('同名の作品があります：'+f.name);
    jobs.set(stem(f),{file:f,docs:[]});
  }
  if(!jobs.size)throw Error('HTML・ZIPを選んでください。');
  for(const f of files.filter(f=>!/\.(html?|zip)$/i.test(f.name))){
    const job=jobs.get(stem(f).split('__')[0]);
    if(!job||!f.name.includes('__')||!/\.(pdf|png|jpe?g)$/i.test(f.name))throw Error('資料名を確認してください：'+f.name);
    job.docs.push(f);
  }
  for(const job of jobs.values())await attachmentTools.validateAttachments(job.docs);
  if(!confirm(jobs.size+'作品を追加しますか？'))return;
  let done=0;
  field.value='';
  try{
  for(const {file,docs} of jobs.values()){
    result.textContent=done+'件登録済み ／ 処理中：'+file.name;
    await requireLibraryConnection(true);
    const path=await library.postGame(root,[file],preview,()=>{});
    announceCatalogChange();
    const game=(await library.loadGameSettings(root,path)).data;
    if(!game?.id)throw Error('登録済みの作品を確認してください。');
    result.textContent=++done+'作品を追加しました。';
    if(docs.length){
      result.textContent+=' 資料の追加中：'+file.name;
      await attachmentTools.addAttachments(root,game.id,docs,library.writeFile);
      result.textContent=done+'作品と関連資料を追加しました。';
    }
  }
  }catch(e){result.textContent+=' ／ 中断：'+e.message;throw e;}
  finally{await refresh();}
});
