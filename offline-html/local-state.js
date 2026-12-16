// Folder handles, saves and bounded verification receipts stay in this profile.
// Browser permissions and handles are never transferred to another PC.
let database;
function openDatabase() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('game-portal-offline-folder-v1', 3);
    let expired=false;const timeout=setTimeout(()=>{expired=true;reject(new Error('このPCの保存領域から応答がありません。Chromeを開き直して再試行してください。'));},8000);
    request.onupgradeneeded = () => {
      if(expired){request.transaction.abort();return;}
      if (request.result.objectStoreNames.contains('libraries')) request.result.deleteObjectStore('libraries');
      for (const name of ['settings', 'saves']) if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
      request.transaction.objectStore('settings').delete('folder');
    };
    request.onerror = () => {clearTimeout(timeout);reject(request.error);};
    request.onblocked = () => {expired=true;clearTimeout(timeout);reject(new Error('以前のランチャーを閉じてから再読み込みしてください。'));};
    request.onsuccess = () => { clearTimeout(timeout);const db = request.result;if(expired){db.close();return;} db.onversionchange = () => { db.close(); database = null; }; resolve(db); };
  }).catch(error => { database = null; throw error; });
  return database;
}
async function access(name, mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode); let result;
    const request = operation(tx.objectStore(name)); request.onsuccess = () => { result = request.result; };
    const timeout=mode==='readonly'?setTimeout(()=>{reject(new Error('このPCの保存情報を読み込めませんでした。もう一度操作してください。'));try{tx.abort();}catch{}},8000):null;
    tx.oncomplete = () => {clearTimeout(timeout);resolve(result);}; tx.onabort = () => {clearTimeout(timeout);reject(tx.error || new Error('このPCへ保存できませんでした。'));}; tx.onerror = () => {};
  });
}
// A broken IndexedDB blob area must not require deleting the database that
// contains saves. Use an independent, handle-only store after that specific
// failure. Once recovered, a scope stays here until explicitly forgotten.
let folderDatabase;
function openFolderDatabase(){
  if(!folderDatabase)folderDatabase=new Promise((resolve,reject)=>{
    const request=indexedDB.open('game-portal-folder-recovery-v1',1);let expired=false;
    const timer=setTimeout(()=>{expired=true;reject(new Error('保存先の記憶から応答がありません。Chromeを開き直してください。'));},8000);
    request.onupgradeneeded=()=>{if(expired){request.transaction.abort();return;}request.result.createObjectStore('selections');};
    request.onerror=()=>{clearTimeout(timer);reject(request.error);};
    request.onblocked=()=>{expired=true;clearTimeout(timer);reject(new Error('ほかのランチャーを閉じ、保存先の記憶を再試行してください。'));};
    request.onsuccess=()=>{clearTimeout(timer);const db=request.result;if(expired){db.close();return;}db.onversionchange=()=>{db.close();folderDatabase=null;};resolve(db);};
  }).catch(error=>{folderDatabase=null;throw error;});
  return folderDatabase;
}
const folderKey=scope=>scope===null?'folder':['folder',scope];
async function recoveredFolder(scope,record=undefined,forget=false,clear=false){
  const db=await openFolderDatabase(),writing=record!==undefined||forget||clear;
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('selections',writing?'readwrite':'readonly'),store=tx.objectStore('selections');let result,failure;
    const timer=writing?null:setTimeout(()=>{reject(new Error('保存先の記憶を読み込めませんでした。'));try{tx.abort();}catch{}},8000);
    const fail=error=>{failure=error;try{tx.abort();}catch{clearTimeout(timer);reject(error);}};
    try{
      if(clear)store.clear();
      else if(record!==undefined){
        store.put({active:true,record},folderKey(scope));
        if(scope!==null)store.put({active:true,pointer:scope},'folder');
        result={active:true,record};
      }else if(forget){
        store.put({active:true,record:null},folderKey(scope));
        const request=store.get('folder');request.onsuccess=()=>{try{if(request.result?.pointer===scope)store.put({active:true,record:null},'folder');}catch(error){fail(error);}};
      }else{
        const request=store.get(folderKey(scope));request.onsuccess=()=>{
          const value=request.result;
          if(scope===null&&value?.active&&typeof value.pointer==='string'){
            const pointed=store.get(folderKey(value.pointer));pointed.onsuccess=()=>{result=pointed.result;};
          }else result=value;
        };
      }
    }catch(error){fail(error);}
    tx.oncomplete=()=>{clearTimeout(timer);resolve(result);};tx.onabort=()=>{clearTimeout(timer);reject(failure||tx.error||new Error('保存先を記憶できませんでした。'));};tx.onerror=()=>{};
  });
}
async function clearRecoveredGlobal(){
  const db=await openFolderDatabase();return new Promise((resolve,reject)=>{const tx=db.transaction('selections','readwrite');tx.objectStore('selections').delete('folder');tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);tx.onerror=()=>{};});
}
export async function cacheHandle(value, remember = true, scope = null, sourceRevision = null) {
  const recovery=await recoveredFolder(scope);
  if(!value)return recovery?.active?recovery.record:scope===null?access('settings','readonly',store=>store.get('folder')):scopedFolder(scope);
  const record={name:value.name,revision:crypto.randomUUID(),scope,...(sourceRevision?{sourceRevision}:{}),...(remember?{handle:value}:{})};
  const recover=async()=>{
    try{await recoveredFolder(scope,record);return record;}
    catch(cause){
      if(/Failed to write blobs/i.test(cause?.message||''))try{await recoveredFolder(scope,{...record,handle:undefined,requiresSelection:true});}catch{}
      throw new Error('保存先を記憶できませんでした。ゲームとセーブは消していません。次回は保存先を選び直してください。',{cause});
    }
  };
  if(recovery?.active)return recover();
  try{
    if(scope===null)await access('settings','readwrite',store=>store.put(record,'folder'));
    else await scopedFolder(scope,record);
  }catch(error){
    if(!/Failed to write blobs/i.test(error?.message||''))throw error;
    // A metadata-only marker on repeated blob failure prevents restoring an
    // older selection after restart. No saved games are removed.
    return recover();
  }
  await clearRecoveredGlobal();
  return record;
}
export async function forgetHandle(scope = null) {
  if(scope!==null){if((await recoveredFolder(scope))?.active)await recoveredFolder(scope,undefined,true);return scopedFolder(scope,null,true);}
  await access('settings','readwrite',store=>{
    const scan=store.openKeyCursor();scan.onsuccess=()=>{const cursor=scan.result;if(!cursor)return;const key=cursor.key;if(Array.isArray(key)&&key.length===2&&key[0]==='folder'&&typeof key[1]==='string')store.delete(key);cursor.continue();};
    return store.delete('folder');
  });
  await recoveredFolder(null,undefined,false,true);
}
async function scopedFolder(scope,record=null,forget=false){
  if(typeof scope!=='string')throw new Error('保存先の記憶を確認してください。');
  const db=await openDatabase(),writing=!!record||forget;
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('settings',writing?'readwrite':'readonly'),store=tx.objectStore('settings'),key=['folder',scope];
    let legacy,scoped,result,error;
    const timeout=writing?null:setTimeout(()=>{reject(new Error('このPCの保存先を読み込めませんでした。もう一度操作してください。'));try{tx.abort();}catch{}},8000);
    const fail=cause=>{error=cause;try{tx.abort();}catch{clearTimeout(timeout);reject(cause);}};
    try{
      const previous=store.get('folder');
      previous.onsuccess=()=>{
        legacy=previous.result;
        try{
          if(record){
            // Keep the previous path when upgrading from a single-slot cache.
            // Preserve the legacy slot too, so older open copies can still notify peers.
            if(legacy&&typeof legacy.scope==='string'&&legacy.scope!==scope)store.put(legacy,['folder',legacy.scope]);
            store.put(record,key);store.put(record,'folder');result=record;
          }else if(forget){
            store.delete(key);if(!legacy?.scope||legacy.scope===scope)store.delete('folder');
          }
        }catch(cause){fail(cause);}
      };
      if(!writing){const request=store.get(key);request.onsuccess=()=>{scoped=request.result;};}
    }catch(cause){fail(cause);}
    tx.oncomplete=()=>{clearTimeout(timeout);resolve(writing?result:legacy&&(!legacy.scope||legacy.scope===scope)?legacy:scoped||null);};
    tx.onabort=()=>{clearTimeout(timeout);reject(error||tx.error||new Error('保存先の記憶を更新できませんでした。'));};tx.onerror=()=>{};
  });
}
function validReceipt(v){return v&&v.schema===1&&(typeof v.libraryId==='string'&&/^[0-9a-f]{32}$/.test(v.libraryId))&&(typeof v.id==='string'&&/^[0-9a-f]{32}$/.test(v.id))&&typeof v.gamePath==='string'&&v.gamePath.length>0&&v.gamePath.length<=1000&&(typeof v.historyName==='string'&&/^[0-9a-f-]+\.json$/.test(v.historyName))&&(typeof v.expectedHash==='string'&&/^[0-9a-f]{64}$/.test(v.expectedHash))&&(v.beforeHash===null||(typeof v.beforeHash==='string'&&/^[0-9a-f]{64}$/.test(v.beforeHash)))&&['edit','capture','restore','post'].includes(v.kind)&&(v.uploadFolder===null||(typeof v.uploadFolder==='string'&&/^game-[0-9a-f-]+$/.test(v.uploadFolder)));}
// Missing storage is distinct from corruption; holes are not valid receipts.
function validReceipts(value){return Array.isArray(value)&&value.length<=1000&&Array.from(value).every(validReceipt);}
export async function loadSettingsReceipts(){const value=await access('settings','readonly',s=>s.get('save-receipts'));if(value===undefined)return [];if(!validReceipts(value))throw new Error('このPCの保存確認記録を確認してください。');return value;}
export async function trackSettingsReceipt(attempt,remove=false,replaces=null){
  if(!validReceipt(attempt))throw new Error('保存確認記録の形式を確認してください。');
  if(replaces&&(remove||!validReceipt(replaces)||['libraryId','gamePath','id'].some(key=>attempt[key]!==replaces[key])))throw new Error('置き換える保存確認記録が一致しません。');
  const db=await openDatabase();return new Promise((resolve,reject)=>{const tx=db.transaction('settings','readwrite'),store=tx.objectStore('settings'),request=store.get('save-receipts');
    request.onsuccess=()=>{const existing=request.result===undefined?[]:request.result;if(!validReceipts(existing)){tx.abort();return;}
      const sameReplacement=a=>replaces&&['schema','libraryId','gamePath','id','historyName','expectedHash','beforeHash','kind','uploadFolder'].every(key=>a[key]===replaces[key]);
      if(replaces&&!existing.some(sameReplacement)){tx.abort();return;}
      const next=existing.filter(a=>!sameReplacement(a)&&!(a.libraryId===attempt.libraryId&&a.historyName===attempt.historyName));if(!remove){if(next.length>=1000||next.some(a=>a.libraryId===attempt.libraryId&&a.gamePath===attempt.gamePath)){tx.abort();return;}next.push(attempt);}store.put(next,'save-receipts');};tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||new Error('保存確認記録を作成できません。保存結果未確認の操作や、このPCの保存領域を確認してください。'));tx.onerror=()=>{};
  });
}
export function validSave(data) {
  return data && typeof data === 'object' && (Object.getPrototypeOf(data)===Object.prototype||Object.getPrototypeOf(data)===null) && Object.keys(data).length <= 1000 &&
    Object.values(data).every(v => typeof v === 'string') && new TextEncoder().encode(JSON.stringify(data)).length <= 500000;
}
export async function loadLocalSave(libraryId, gameId) {
  const value = await access('saves', 'readonly', store => store.get([libraryId, gameId]));
  if (value === undefined) return {};
  if (!validSave(value)) throw new Error('このPCのセーブ形式を確認してください。');
  return value;
}
export async function writeLocalSave(libraryId, gameId, data) {
  if (!validSave(data)) throw new Error('セーブのサイズ・形式を確認してください。');
  // Validate the stored record before replacing it and verify the clone before
  // commit. A mismatch aborts the entire transaction, retaining the old save.
  const snapshot=JSON.stringify(data),copy=JSON.parse(snapshot);
  if(!validSave(copy))throw new Error('セーブの内容を確認してください。');
  const db=await openDatabase();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction('saves','readwrite'),store=tx.objectStore('saves'),key=[libraryId,gameId];
    let failure;
    const fail=error=>{failure=error;tx.abort();};
    tx.onabort=()=>reject(failure||tx.error||new Error('セーブを確認できませんでした。'));
    tx.oncomplete=()=>resolve();
    const previous=store.get(key);
    previous.onsuccess=()=>{
      try{
        if(previous.result!==undefined&&!validSave(previous.result))throw new Error('元のセーブが破損しているため上書きしませんでした。セーブ履歴を確認してください。');
        store.put(copy,key);
        const check=store.get(key);
        check.onsuccess=()=>{
          try{
            if(!validSave(check.result)||JSON.stringify(check.result)!==snapshot)throw new Error('保存内容が一致しないため変更を取り消しました。');
          }catch(error){fail(error);}
        };
      }catch(error){fail(error);}
    };
  });
}
const BACKUP_LIMIT = 10;
const backupReasons = ['before-update', 'before-content-restore', 'before-save-restore', 'manual'];
function backupKey(libraryId, gameId) {
  if (![libraryId, gameId].every(id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id))) throw new Error('セーブ退避先の作品IDを確認してください。');
  return ['save-backups', libraryId, gameId];
}
export function validSaveBackups(value) {
  return Array.isArray(value) && value.length <= BACKUP_LIMIT && new Set(value.map(v => v?.id)).size === value.length && Array.from(value).every(v =>
    v && v.schema === 1 && typeof v.id === 'string' && /^[a-f0-9-]{36}$/.test(v.id) &&
    typeof v.createdAt === 'string' && Number.isFinite(Date.parse(v.createdAt)) && backupReasons.includes(v.reason) &&
    typeof v.contentRevision === 'string' && v.contentRevision.length <= 100 && validSave(v.data));
}
export async function loadSaveBackups(libraryId, gameId) {
  const value = await access('settings', 'readonly', store => store.get(backupKey(libraryId, gameId)));
  if (value === undefined) return [];
  if (!validSaveBackups(value)) throw new Error('このPCのセーブ退避履歴が壊れています。自動で上書きせず、ブラウザーの保存データを確認してください。');
  return value;
}
// Read the current save and history, then commit both together when replacing a save.
// No schema upgrade: older compatible HTML keeps these independent settings keys.
async function changeSaveBackups(libraryId, gameId, reason, contentRevision, {restoreId = null, importedSave} = {}) {
  const key = backupKey(libraryId, gameId);
  if (!backupReasons.includes(reason) || typeof contentRevision !== 'string' || contentRevision.length > 100) throw new Error('セーブ退避の種類・本体情報を確認してください。');
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['settings', 'saves'], 'readwrite'), settings = tx.objectStore('settings'), saves = tx.objectStore('saves');
    const historyRequest = settings.get(key), saveRequest = saves.get([libraryId, gameId]);
    let completed = 0, result, failure;
    const ready = () => {
      if (++completed !== 2) return;
      try {
        const history = historyRequest.result === undefined ? [] : historyRequest.result;
        const current = saveRequest.result === undefined ? {} : saveRequest.result;
        if (!validSaveBackups(history) || !validSave(current)) throw new Error('セーブまたは退避履歴の形式を確認してください。既存データは変更しません。');
        const selected = restoreId === null ? null : history.find(item => item.id === restoreId);
        if (restoreId !== null && !selected) throw new Error('選択した退避データが見つかりません。履歴を開き直してください。');
        const backup = { schema: 1, id: crypto.randomUUID(), createdAt: new Date().toISOString(), reason, contentRevision, data: current };
        settings.put([backup, ...history].slice(0, BACKUP_LIMIT), key);
        const replacement = selected ? selected.data : importedSave;
        if (replacement !== undefined) saves.put(replacement, [libraryId, gameId]);
        result = replacement ?? backup;
      } catch (error) { failure = error; tx.abort(); }
    };
    historyRequest.onsuccess = ready; saveRequest.onsuccess = ready;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error('このPCにセーブを退避・復元できません。空き容量を確認してください。'));
    tx.onerror = () => {};
  });
}
export async function backupLocalSave(libraryId, gameId, reason, contentRevision = 'original') {
  return changeSaveBackups(libraryId, gameId, reason, contentRevision);
}
export async function restoreLocalSaveBackup(libraryId, gameId, backupId, contentRevision = 'original') {
  if (typeof backupId !== 'string' || !backupId) throw new Error('復元する退避データを選んでください。');
  return changeSaveBackups(libraryId, gameId, 'before-save-restore', contentRevision, {restoreId: backupId});
}
export async function importLocalSave(libraryId, gameId, data, contentRevision = 'original') {
  if (!validSave(data)) throw new Error('セーブのサイズ・形式を確認してください。');
  return changeSaveBackups(libraryId, gameId, 'before-save-restore', contentRevision, {importedSave: data});
}
export async function acquirePlaySession(libraryId, gameId) {
  if(!navigator.locks?.request)throw new Error('このブラウザーではゲームの起動に必要な機能が使えません。PC版ChromeでHTMLを開いてください。');
  let release;
  const held = new Promise(resolve => { release = resolve; });
  return new Promise((resolve, reject) => {
    navigator.locks.request(`game-portal-play-${libraryId}-${gameId}`, { ifAvailable: true }, async lock => {
      if (!lock) { reject(new Error('このゲームは別のタブで起動中です。終了してから開いてください。')); return; }
      resolve(release); await held;
    }).catch(reject);
  });
}
export async function saveDeviceId(){
  const db=await openDatabase();return new Promise((resolve,reject)=>{const tx=db.transaction('settings','readwrite'),store=tx.objectStore('settings'),request=store.get('save-sync-device');let value;
    request.onsuccess=()=>{value=request.result;if(value===undefined){value=crypto.randomUUID().replaceAll('-','');store.put(value,'save-sync-device');}else if(typeof value!=='string'||!/^[a-f0-9]{32}$/.test(value))tx.abort();};
    tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error||new Error('このPCの同期IDを確認してください。'));tx.onerror=()=>{};
  });
}
const canonicalSave=data=>JSON.stringify(Object.fromEntries(Object.keys(data).sort().map(key=>[key,data[key]])));
const emptySync=()=>({schema:1,base:null,clock:{},pending:null});
function validSync(value,libraryId,gameId){
  const clock=v=>v&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)&&Object.keys(v).length<=128&&Object.entries(v).every(([k,n])=>/^[a-f0-9]{32}$/.test(k)&&Number.isSafeInteger(n)&&n>0);
  if(!value||value.schema!==1||!clock(value.clock)||value.base!==null&&(typeof value.base!=='string'||value.base.length>500000))return false;
  if(value.base!==null)try{if(!validSave(JSON.parse(value.base)))return false;}catch{return false;}
  const p=value.pending;return p===null||p&&p.schema===1&&p.libraryId===libraryId&&p.gameId===gameId&&typeof p.revision==='string'&&typeof p.deviceId==='string'&&/^[a-f0-9]{32}$/.test(p.revision)&&/^[a-f0-9]{32}$/.test(p.deviceId)&&clock(p.clock)&&p.clock[p.deviceId]>0&&typeof p.createdAt==='string'&&Number.isFinite(Date.parse(p.createdAt))&&validSave(p.data);
}
export async function loadSaveSync(libraryId,gameId){
  backupKey(libraryId,gameId);const db=await openDatabase();return new Promise((resolve,reject)=>{const tx=db.transaction(['settings','saves'],'readonly'),a=tx.objectStore('saves').get([libraryId,gameId]),b=tx.objectStore('settings').get(['save-sync',libraryId,gameId]);
    tx.oncomplete=()=>{const data=a.result===undefined?{}:a.result,state=b.result===undefined?emptySync():b.result;if(!validSave(data)||!validSync(state,libraryId,gameId)){reject(new Error('このPCのセーブ同期記録を確認してください。'));return;}resolve({data,state});};tx.onabort=()=>reject(tx.error);tx.onerror=()=>{};
  });
}
export async function commitSaveSync(libraryId,gameId,expected,state,data=expected.data){
  const historyKey=backupKey(libraryId,gameId);if(!validSync(state,libraryId,gameId)||!validSave(data))throw new Error('セーブ同期の形式を確認してください。');
  const db=await openDatabase();return new Promise((resolve,reject)=>{const tx=db.transaction(['settings','saves'],'readwrite'),settings=tx.objectStore('settings'),saves=tx.objectStore('saves'),a=saves.get([libraryId,gameId]),b=settings.get(['save-sync',libraryId,gameId]),c=settings.get(historyKey);let ready=0,failure;
    const apply=()=>{if(++ready!==3)return;try{
      const current=a.result===undefined?{}:a.result,previous=b.result===undefined?emptySync():b.result,history=c.result===undefined?[]:c.result;
      if(!validSave(current)||!validSync(previous,libraryId,gameId)||!validSaveBackups(history))throw new Error('セーブまたは退避履歴を確認してください。');
      if(canonicalSave(current)!==canonicalSave(expected.data)||JSON.stringify(previous)!==JSON.stringify(expected.state))throw new Error('このPCのセーブが変わりました。同期を再試行してください。');
      if(canonicalSave(current)!==canonicalSave(data)){
        settings.put([{schema:1,id:crypto.randomUUID(),createdAt:new Date().toISOString(),reason:'before-save-restore',contentRevision:'shared-save',data:current},...history].slice(0,BACKUP_LIMIT),historyKey);
        saves.put(data,[libraryId,gameId]);
      }
      settings.put(state,['save-sync',libraryId,gameId]);
    }catch(error){failure=error;tx.abort();}};
    a.onsuccess=apply;b.onsuccess=apply;c.onsuccess=apply;tx.oncomplete=()=>resolve();tx.onabort=()=>reject(failure||tx.error||new Error('セーブ同期をこのPCへ記録できません。'));tx.onerror=()=>{};
  });
}

export async function readBackupPreference(libraryId) {
  return access('settings','readonly',store=>store.get(['library-backup',libraryId]));
}
export async function saveBackupPreference(libraryId,value) {
  return access('settings','readwrite',store=>store.put(value,['library-backup',libraryId]));
}

// Per-library display preferences stay on this PC, separate from game metadata.
export async function loadGameViews(libraryId){
 if(typeof libraryId!=='string'||!/^[a-f0-9]{32}$/.test(libraryId))return [];
 const values=await access('settings','readonly',s=>s.getAll(IDBKeyRange.bound(['game-view',libraryId,''],['game-view',libraryId,'\uffff'])));
 return values.filter(v=>v&&typeof v.id==='string'&&/^[a-f0-9]{32}$/.test(v.id)&&typeof v.favorite==='boolean'&&Number.isSafeInteger(v.lastPlayed)&&v.lastPlayed>=0);
}
export async function updateGameView(libraryId,gameId,change){
 if(!change||typeof change!=='object'||Array.isArray(change)||Object.keys(change).some(k=>!['favorite','played','pinned','folder','seconds'].includes(k))||('favorite'in change&&typeof change.favorite!=='boolean')||('played'in change&&change.played!==true)||
    ('pinned'in change&&typeof change.pinned!=='boolean')||
    ('folder'in change&&(typeof change.folder!=='string'||change.folder.length>48||/[\u0000-\u001f]/.test(change.folder)))||
    ('seconds'in change&&(!Number.isSafeInteger(change.seconds)||change.seconds<1||change.seconds>86400)))throw Error('表示設定の形式を確認してください。');
 if(![libraryId,gameId].every(v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v)))throw Error('ゲーム情報を確認してください。');
 const db=await openDatabase();return new Promise((resolve,reject)=>{
  const tx=db.transaction('settings','readwrite'),store=tx.objectStore('settings'),key=['game-view',libraryId,gameId],request=store.get(key);let result;
  request.onsuccess=()=>{const old=request.result;result={id:gameId,favorite:old?.favorite===true,lastPlayed:Number.isSafeInteger(old?.lastPlayed)&&old.lastPlayed>=0?old.lastPlayed:0,
      pinned:old?.pinned===true,folder:typeof old?.folder==='string'?old.folder:'',
      playCount:Number.isSafeInteger(old?.playCount)?old.playCount:0,
      playSeconds:Number.isSafeInteger(old?.playSeconds)?old.playSeconds:0};
    if (typeof change.favorite==='boolean') result.favorite=change.favorite;
    if (typeof change.pinned==='boolean') result.pinned=change.pinned;
    if (typeof change.folder==='string') result.folder=change.folder;
    if (change.played===true) {
      result.lastPlayed=Date.now();
      result.playCount=Math.min(Number.MAX_SAFE_INTEGER,result.playCount+1);
    }
    if (change.seconds) result.playSeconds=Math.min(Number.MAX_SAFE_INTEGER,result.playSeconds+change.seconds);
    store.put(result,key);};
  tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||Error('このPCに表示設定を保存できませんでした。'));tx.onerror=()=>{};
 });
}

// Bounded local preview cache. A slot collision evicts only a disposable image.
// Group card reads issued in one render. Never hold a write lock for thumbnails.
let coverBatch;
function readCoverSlot(name){
  if(!coverBatch){
    const batch=coverBatch=new Map();
    Promise.resolve().then(async()=>{
      coverBatch=null;
      try{
        const db=await openDatabase();
        const tx=db.transaction('settings','readonly');
        const store=tx.objectStore('settings');
        const finish=()=>{for(const item of batch.values())item.resolve(null);};
        const timeout=setTimeout(finish,8000);
        tx.oncomplete=tx.onabort=()=>{clearTimeout(timeout);finish();};
        for(const [slot,item] of batch){
          const request=store.get(slot);
          request.onsuccess=()=>item.resolve(request.result);
          request.onerror=()=>item.resolve(null);
        }
      }catch{for(const item of batch.values())item.resolve(null);}
    });
  }
  if(!coverBatch.has(name)){
    const item={};
    item.promise=new Promise(resolve=>{item.resolve=resolve;});
    coverBatch.set(name,item);
  }
  return coverBatch.get(name).promise;
}
export async function autoCover(key,data){
  let slot=0;
  for(let i=0;i<key.length;i++)slot=(slot*31+key.charCodeAt(i))%257;
  const name='auto-cover:'+slot;
  if(data)return access('settings','readwrite',s=>s.put({key,data},name));
  const hit=await readCoverSlot(name);
  return hit?.key===key&&typeof hit.data==='string'&&hit.data.startsWith('data:image/webp;base64,')?hit.data:null;
}
