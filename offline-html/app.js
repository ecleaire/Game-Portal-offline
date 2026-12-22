function uiError(message,name){const error=new DOMException(message,name);error.userMessage=message;return error;}
const appCollator=new Intl.Collator('ja');
const $ = selector => document.querySelector(selector);
// A completed write may restore focus only if no newer interaction superseded it.
let interactionRevision=0;
for(const type of ['pointerdown','keydown'])document.addEventListener(type,()=>{interactionRevision++;},true);
const editionLabel=$('#homeLink .app-edition')||document.createElement('span');editionLabel.className='app-edition';editionLabel.textContent=launcherEdition==='player'?'プレイ専用':'クリエイター';$('#homeLink').append(editionLabel);
for(const duplicate of document.querySelectorAll('#homeLink .app-edition'))if(duplicate!==editionLabel)duplicate.remove();
if(launcherEdition==='player'){
  $('#playAttachments').hidden=true;
  const deny=()=>{throw uiError('ゲームの追加・変更はクリエイター版で行ってください。','NotAllowedError');};
  const writeSave=library.writeFile;
  library.writeFile=async(directory,name,value)=>{
    const path=directory.nativeDesktop?directory.desktopPath:(await root?.resolve(directory))?.join('/');
    if(path==='リアクション記録'&&/^reactions-[a-f0-9]{32}\.json$/.test(name))return writeSave(directory,name,value);
    if(!/^\.gameportal\/(?:shared-saves|reactions)\/[a-f0-9]{32}$/.test(path||'')||!/^([a-f0-9]{32})\.json$/.test(name))return deny();
    return writeSave(directory,name,value);
  };
  for(const key of ['ensureLibraryId','saveMetadata','saveGameSettings','retrySettingsSave','postGame'])library[key]=deny;
  for(const key of ['replaceGameContent','restoreGameContent'])updateTools[key]=deny;
  maintenance.restoreSettingsHistory=deny;informationTools.applyInformationImport=deny;
  $('#enableEditing').disabled=true;
}
// Keep only the initial UI shell; copy the bundled runtime lazily on export.
const exportRuntimeNode=$('#runtime'),exportAppNode=document.currentScript;
function initialLauncherShell(node){
  const copy=node.cloneNode(false);
  if(node===document.documentElement)copy.removeAttribute("data-theme");
  if(node===exportRuntimeNode){copy.textContent='__PORTAL_EXPORT_RUNTIME__';return copy;}
  if(node===exportAppNode){copy.textContent='__PORTAL_EXPORT_APP__';return copy;}
  for(const child of node.childNodes)copy.append(initialLauncherShell(child));return copy;
}
const originalLauncher='<!doctype html>\n'+initialLauncherShell(document.documentElement).outerHTML;
let nativeBridge=null,nativeRetry=false,nativeReadAbort=null;
try{
  nativeBridge=nativeTools.nativePageConnection(location.href,history.state,performance.getEntriesByType('navigation')[0]?.type);
  if(nativeBridge)rememberNativePageConnection();
  else clearNativePageConnection();
}catch{nativeBridge=nativeTools.nativeConnection(location.href);}
function rememberNativePageConnection(url=location.href.split('#')[0]){const page=location.href.split('#')[0];history.replaceState({...history.state,gamePortalNative:{page,fragment:'#native='+new URL(nativeBridge.origin).port+'.'+nativeBridge.token}},'',url);}
function clearNativePageConnection(){try{const {gamePortalNative,...state}=history.state||{};history.replaceState(state,'',location.href);}catch{}}
function launcherSource(){return originalLauncher.replace('__PORTAL_EXPORT_RUNTIME__',()=>exportRuntimeNode.textContent).replace('__PORTAL_EXPORT_APP__',()=>exportAppNode.textContent);}
function applyTheme(value){const theme=value==='light'?'light':'dark';document.documentElement.dataset.theme=theme;$('#colorTheme').value=theme;}
applyTheme(document.documentElement.dataset.theme);
$('#colorTheme').onchange=()=>{applyTheme($('#colorTheme').value);try{localStorage.setItem('game-portal.offline-theme',$('#colorTheme').value);}catch{status('表示モードをこのPCに記憶できませんでした。開き直すとダークモードに戻る場合があります。');}};
window.addEventListener('storage',event=>{if(event.key==='game-portal.offline-theme')applyTheme(event.newValue);});
const folderScope=location.pathname;
let portableConnection=null,connectionError='',lastFolderRevision='',folderWatchPromise=null,folderChannel=null,folderWatchAbort=null;
let folderWatchRetryAt=0,folderWatchRetryDelay=5000,folderWatchErrorMessage='';
try{portableConnection=folderSharing.connectionInfo(JSON.parse($('#folderConnection').textContent));}catch(error){connectionError=error.message;}
try{folderChannel=new BroadcastChannel('game-portal-folder:'+(folderSharing.creatorScope(folderScope)||folderScope));folderChannel.onmessage=event=>{
  if(event.data?.type==='catalog-changed'){if(event.data.libraryId===localLibrary)requestCatalogCheck();}
  else void checkSharedFolder();
};}catch{}

let root = null, remembered = null, metadata = null, games = [], editing = null, busy = false, localLibrary = null;
let folderRecovery=null,folderRecoveryPromise=null,folderRecoveryAbort=null;
let automaticConnectionFailures=0,automaticConnectionPaused=false,startupConnection=null,manualConnection=null;
let folderMemoryBlocked=false,writePermissionRestricted=false;
function pauseAutomaticConnection(){automaticConnectionPaused=true;folderRecovery=null;folderRecoveryAbort?.abort();folderWatchAbort?.abort();}
function failedAutomaticConnection(){
  if(++automaticConnectionFailures>=3){pauseAutomaticConnection();syncStatus('自動接続を停止しました。設定から保存先を選び直せます。');}
}
function cancelFolderConnection(){
  const reason=uiError('接続待ちを中止しました。設定から保存先を選び直せます。','NativeReadCancelled');
  pauseAutomaticConnection();if(starting)startupConnection?.abort(reason);nativeReadAbort?.abort(reason);manualConnection?.abort(reason);root?.cancelReads?.();nativeTools.cancelFolderReads?.();
  if(starting)initialized();status('接続待ちを中止しました。設定から保存先を選び直せます。');
}
const transientFolderError=readTasks.isTransientFolderReadError;
function queueFolderRecovery(error){
  const handle=root||remembered;
  if(automaticConnectionPaused||!handle||compatibilityProblem||!transientFolderError(error)||settingsReceipts.length)return;
  if(folderRecovery?.handle!==handle)folderRecovery={handle,root,libraryId:localLibrary,next:performance.now()+15000,delay:15000};
}
async function recoverFolderConnection(){
  const job=folderRecovery;
  if(!job||folderRecoveryPromise||performance.now()<job.next||starting||busy||syncPromise||folderWatchPromise||closingPlayer||activePlay||openedGame||pendingSave||flushing||settingsReceipts.length||contentTarget?.contentPending||games.some(game=>game.contentPending)||document.hidden||document.querySelector('dialog[open]'))return;
  if(root!==job.root||localLibrary!==job.libraryId||!root&&remembered!==job.handle||compatibilityProblem){folderRecovery=null;return;}
  const controller=new AbortController();folderRecoveryAbort=controller;nativeReadControls();
  job.delay=Math.min(job.delay*2,60000);job.next=performance.now()+job.delay;
  const previousStatus=$('#status').textContent;
  folderRecoveryPromise=(async()=>{
    try{
      controller.signal.throwIfAborted();
      await connectRememberedRead(job.handle,false,{expectedLibrary:job.libraryId||portableConnection?.libraryId,preserveSearch:true,signal:controller.signal});
      if(folderRecovery===job)folderRecovery=null;
      if($('#status').textContent===previousStatus)status('');
      writeControls();
    }catch(error){
      if(controller.signal.aborted)return;
      failedAutomaticConnection();
      if(error.name==='NotAllowedError'){folderRecovery=null;remembered=job.handle;$('#reconnect').hidden=false;syncStatus(reconnectHint);writeControls();return;}
      if(!transientFolderError(error)){folderRecovery=null;syncPaused=true;compatibilityFailure(error);reportError(error);writeControls();}
    }
  })();
  try{await folderRecoveryPromise;}finally{folderRecoveryPromise=null;if(folderRecoveryAbort===controller)folderRecoveryAbort=null;nativeReadControls();}
}
setInterval(()=>{void recoverFolderConnection();},5000);
window.addEventListener('hashchange',()=>{if(nativeBridge&&(!root||root.nativeReadOnly)&&['','#main','#libraryTitle'].includes(location.hash))try{rememberNativePageConnection(location.href);}catch{}});
let temporaryPlay = false;
let openedGame = null, stopGame = null, pendingSave = null, saveTimer, flushing = null, activePlay = null, closingPlayer = false;
let actionCompletion=null,playerRequest=null,playerReloadWorker=null,playerCloseOperation=null;
let saveFileRead=null;
let editingEnabled = launcherEdition!=='player', editingPreference=editingEnabled, starting = true;
let informationState=null,informationController=null,importedInformationThumbnail=undefined,informationImageRevision=0;
let inspectionRoot = null, inspectionReport = null, selectedHistory = null, capturedImage = null;
let usageReport=null,usageController=null,usageLimit=60;
let postSelection = [], editImageRevision = 0;
const presetLow=document.documentElement.dataset.performance==='low';
const limitedHardware=(navigator.deviceMemory>0&&navigator.deviceMemory<=4)||(navigator.hardwareConcurrency>0&&navigator.hardwareConcurrency<=4);
const lowResourceMode=presetLow||limitedHardware;
if(lowResourceMode)document.documentElement.dataset.performance='low';
const cardBatch=presetLow?12:limitedHardware?24:60;
let postCheckController,contentCheckController;
let postCheck=null,postCheckRevision=0,cropBitmap=null,renderLimit=cardBatch,searchTimer;
let imageProcessing=false,imageError='',playRevision=0,gameLoading=null;
let settingsReceipts=[];
let contentTarget=null,contentSelection=[],contentCheck=null,contentCheckRevision=0;
function contentControls(){
  $('#confirmContentUpdate').disabled=!editingEnabled||syncPaused||!contentTarget||!contentCheck?.valid||!!contentTarget.contentPending;
  $('#restoreContent').disabled=!editingEnabled||syncPaused||!contentTarget?.contentPrevious||!!contentTarget.contentPending;
  $('#verifyContentUpdate').hidden=!contentTarget?.contentPending;
  for(const input of document.querySelectorAll('#updateContent input'))input.disabled=!!contentTarget?.contentPending;
}
let syncPromise=null, syncController=null, syncPaused=false, compatibilityProblem='',folderWatchStarted=0;
let pyxelRuntime=null;
function compatibilityFailure(error){
  if(error.code!=='LIBRARY_INCOMPATIBLE')return;
  compatibilityProblem=error.message;syncPaused=true;
  $('#compatibilityNotice').textContent=numberedMessage(error);$('#compatibilityNotice').hidden=false;
  $('#compatibilityStatus').textContent=numberedMessage(error);syncStatus(numberedMessage(error));
  if($('#player').open)$('#playerStatus').textContent=numberedMessage(error);
}
function showLibraryCompatibility(info){
  if(compatibilityProblem&&$('#playerStatus').textContent===errorTools.describeError({code:'LIBRARY_INCOMPATIBLE',message:compatibilityProblem}).display)$('#playerStatus').textContent='互換性を確認しました。プレイ中のゲームは続けられます。';
  compatibilityProblem='';$('#compatibilityNotice').hidden=true;
  $('#compatibilityStatus').textContent=info?`このHTML：v${compatibilityTools.LAUNCHER_VERSION} ／ このフォルダーの必要版：v${info.minLauncherVersion} 以上（対応しています）`:'互換性情報は未設定です。追加・編集を有効にすると保存します。共有する全PCのHTMLを先に交換してください。';
}
async function checkLibraryCompatibility(handle=root,signal=null){
  try{
    const info=await compatibilityTools.checkCompatibility(handle);
    signal?.throwIfAborted();
    showLibraryCompatibility(info);
    return info;
  }catch(error){if(!signal?.aborted)compatibilityFailure(error);throw error;}
}
const syncStatus=message=>{$('#syncStatus').textContent=message;$('#syncStatus').hidden=!syncPaused||!!compatibilityProblem;};
function libraryIdentityError(){
  const error=new Error('保管フォルダーのIDが変わりました。設定からフォルダーを指定し直してください。');
  error.code='LIBRARY_ID_CHANGED';
  return error;
}
function pauseForLibraryIdentityChange(error){
  if(error.code!=='LIBRARY_ID_CHANGED'||!root)return;
  folderRecovery=null;
  syncPaused=true;
  $('#reconnect').hidden=false;
  syncStatus(numberedMessage(error));
}
async function requireLibraryConnection(forWrite=false,signal=null){
  if(forWrite&&launcherEdition==='player')throw new Error('ゲームの追加・変更はクリエイター版で行ってください。');
  if(!root||syncPaused)throw new Error(compatibilityProblem||'保管フォルダーへの接続を確認し、再読み込み・再接続してください。');
  const folder=root,id=localLibrary;await checkLibraryCompatibility(folder,signal);signal?.throwIfAborted();
  const found=await library.loadLibraryId(folder);signal?.throwIfAborted();
  if(root!==folder||localLibrary!==id)throw uiError('保存先が変わりました。','AbortError');
  if(id&&found!==id){const error=libraryIdentityError();pauseForLibraryIdentityChange(error);throw error;}
}

// Do not overwrite preferences left by an earlier release on startup.
for(const key of ['game-portal.remember-folder','game-portal.auto-sync']){
  try{if(localStorage.getItem(key)===null)localStorage.setItem(key,'true');}catch{}
}
const pendingSettings=path=>settingsReceipts.some(a=>a.libraryId===localLibrary&&a.gamePath===path);
let retrySettingsReceipt=null;
library.setSettingsSaveObserver(async(stage,attempt)=>{
  const receipt={...attempt,libraryId:attempt.libraryId||localLibrary};
  if(stage==='cancelled'&&retrySettingsReceipt)await localState.trackSettingsReceipt(retrySettingsReceipt,false,receipt);
  else await localState.trackSettingsReceipt(receipt,stage!=='started',stage==='started'?retrySettingsReceipt:null);
  settingsReceipts=await localState.loadSettingsReceipts();if($('#edit').open)updateEditDirty();
  if(stage==='confirmed'&&attempt.kind!=='post')announceCatalogChange();
});
function renderSaveVerification(rebuild=false){
  $('#saveVerificationNotice').hidden=!settingsReceipts.length;$('#saveVerificationNoticeText').textContent=`保存結果未確認の操作が${settingsReceipts.length}件あります。再保存せず確認してください。`;
  if(rebuild){$('#saveVerificationResults').replaceChildren();for(const receipt of settingsReceipts){const box=document.createElement('div');box.className='maintenance-item';const path=document.createElement('strong');path.textContent=receipt.gamePath;const text=document.createElement('p');text.textContent=receipt.libraryId===localLibrary?'この保管フォルダーで確認できます。':'保存した保管フォルダーを指定してください。';box.append(path,text);$('#saveVerificationResults').append(box);}}
  $('#verifySettingsSaves').disabled=!root||!settingsReceipts.some(a=>a.libraryId===localLibrary);
  for(const button of document.querySelectorAll('[data-verify-settings]'))button.hidden=!settingsReceipts.some(a=>a.libraryId===localLibrary);
}
function openSaveVerification(){renderSaveVerification(true);$('#saveVerification').showModal();}
$('#openSaveVerification').onclick=openSaveVerification;
for(const button of document.querySelectorAll('[data-verify-settings]'))button.onclick=openSaveVerification;
$('#verifySettingsSaves').onclick=()=>{
  if(busy||playerRequest)return;
  const folder=root,permission=folder?requestFolderPermission(folder,editingEnabled?'readwrite':'read').then(value=>({value}),error=>({error})):null;
  return action(async()=>{
  await requireLibraryConnection(editingEnabled);
  if(!root)throw new Error('保存した保管フォルダーを指定してください。');
  if(root!==folder)throw new Error('保存先が変わりました。もう一度確認してください。');
  const grant=await permission;if(grant.error)throw grant.error;if(grant.value!=='granted')throw new Error('保管フォルダーへのアクセスを許可してください。');
  settingsReceipts=await localState.loadSettingsReceipts();const results=[];let confirmedAny=false;
  for(const receipt of [...settingsReceipts].filter(a=>a.libraryId===localLibrary)){
    const result=await library.verifySettingsSave(root,receipt);const box=document.createElement('div');box.className='maintenance-item';const label=document.createElement('strong');label.textContent=receipt.gamePath;const text=document.createElement('p');
    if(result.state==='confirmed'){
      if(receipt.uploadFolder){if(!editingEnabled)throw new Error('追加済み作品を一覧へ反映するには編集を有効にしてください。');if(!/^game-[0-9a-f-]+$/.test(receipt.uploadFolder)||receipt.gamePath.split('/')[0]!==receipt.uploadFolder)throw new Error('投稿確認の保存先が一致しません。');const dir=await root.getDirectoryHandle(receipt.uploadFolder);try{await dir.removeEntry('.gameportal-uploading');}catch(error){if(error.name!=='NotFoundError')throw error;}}
      await localState.trackSettingsReceipt(receipt,true);settingsReceipts=await localState.loadSettingsReceipts();confirmedAny=true;text.textContent='保存済みを確認しました。再保存は不要です。';
      if(editing?.path===receipt.gamePath&&$('#edit').open){$('#history').close();$('#edit').close();}
      if(receipt.kind==='capture')$('#capture').close();if(receipt.kind==='post')$('#post').close();
    }else{
      text.textContent=result.state==='not-saved'?'今回の保存内容は反映されていません。入力・履歴を確認してから、必要な場合に手動で保存してください。':'現在の設定は保存予定とも保存前とも異なります。他の変更を上書きせず、再読み込みと設定履歴を確認してください。';
      if(receipt.kind==='post')text.textContent+=' 投稿フォルダーは点検で確認できます。作品を自動で削除・再投稿しません。';
      if(result.state==='not-saved'){
        const retry=document.createElement('button');retry.className='secondary';retry.dataset.retrySettings='';retry.textContent='履歴の保存内容を再試行';retry.disabled=!editingEnabled;retry.onclick=()=>writeAction(async()=>{
          await requireLibraryConnection(true);if(!editingEnabled)throw new Error('設定で編集を有効にしてください。');
          if((await library.verifySettingsSave(root,receipt)).state!=='not-saved')throw new Error('現在の設定が変わりました。保存結果をもう一度確認してください。');
          retrySettingsReceipt=receipt;
          try{await library.retrySettingsSave(root,receipt);}finally{retrySettingsReceipt=null;}
          settingsReceipts=await localState.loadSettingsReceipts();
          if(receipt.uploadFolder){const dir=await root.getDirectoryHandle(receipt.uploadFolder);try{await dir.removeEntry('.gameportal-uploading');}catch(error){if(error.name!=='NotFoundError')throw error;}$('#post').close();}
          if(editing?.path===receipt.gamePath){$('#history').close();$('#edit').close();}if(receipt.kind==='capture')$('#capture').close();text.textContent='履歴の保存内容を保存しました。';retry.remove();return savedResult('履歴の保存内容を保存しました。');
        });box.append(retry);
      }
      const done=document.createElement('button');done.className='secondary';done.textContent='結果を確認しました';done.onclick=()=>action(async()=>{await localState.trackSettingsReceipt(receipt,true);settingsReceipts=await localState.loadSettingsReceipts();renderSaveVerification(true);return '確認記録を閉じました。設定は変更していません。';});box.append(done);
    }
    box.prepend(label,text);results.push(box);
  }
  renderSaveVerification();$('#saveVerificationResults').replaceChildren(...results);
  if(confirmedAny)return savedResult('保存済みを確認しました。再保存は不要です。');
  return '現在の設定との比較が完了しました。結果を確認してください。';
});};
const cardCache=new Map();
function resetCards(){renderReadAbort?.abort();for(const url of imageURLs)URL.revokeObjectURL(url);imageURLs=[];cardCache.clear();renderLimit=cardBatch;}
let editBaseline = '';
function editValues() {
  return JSON.stringify([...['editTitle','editEnvironment','editTags','editDescription','editInstructions','cropZoom','cropX','cropY'].map(id=>$('#'+id).value),$('#clearImage').checked,$('#enableCrop').checked,[...$('#editImage').files].map(f=>[f.name,f.size,f.lastModified]),$('#newTag').value,informationImageRevision,$('#editAuthor').value,$('#editGroup').value,$('#editNoSave').checked]);
}
function hasEditChanges(){return $('#edit').open && editValues()!==editBaseline;}
function updateEditDirty(){
  $('#editDirty').hidden=!hasEditChanges();
  $('#editSaveState').textContent=editing&&pendingSettings(editing.path)?'結果未確認：再保存せず「保存結果を確認」してください':editing?.settingsError?'確認が必要：作品情報を読み取れません':hasEditChanges()?'未保存：保存ボタンで確定します':editing?.settingsText?'保存済み':'変更なし：保存すると作品情報ファイルへ反映します';
  const current=JSON.parse(editValues()),before=JSON.parse(editBaseline||'[]');
  for(const [name,indexes] of Object.entries({Basic:[0,1,2,11,13,14,15],Description:[3,4],Image:[5,6,7,8,9,10,12]})){
    const dirty=!!editBaseline&&indexes.some(i=>JSON.stringify(current[i])!==JSON.stringify(before[i]));
    const tab=$('#tab'+name);tab.dataset.dirty=String(dirty);tab.setAttribute('aria-description',dirty?'未保存の変更があります':'');
  }
}
function confirmEditClose(){return !hasEditChanges()||confirm('未保存の変更を破棄して閉じますか？ ゲーム本体と保存済みの設定は残ります。');}
$('#editForm').addEventListener('input',updateEditDirty);
$('#editForm').addEventListener('change',updateEditDirty);
// Migrate the old default-OFF preference once. A user's new explicit OFF
// choice remains respected; the Player edition never enables editing.
try { const saved=localStorage.getItem('game-portal.creator-editing.v2');if(saved!==null)editingPreference=saved==='true'; } catch {}
editingEnabled=editingPreference=launcherEdition!=='player'&&editingPreference;
function saveEditingPreference(value){
  editingPreference=launcherEdition!=='player'&&value;
  try{localStorage.setItem('game-portal.creator-editing.v2',String(editingPreference));localStorage.setItem('game-portal.offline-editing',String(editingPreference));}catch{}
}
let imageURLs = [], selectedTags = new Set(), renderRevision = 0, renderReadAbort = null;
let statusTimer;
const transientStatuses=new Set(["ゲーム本体の更新を確認しました。情報・ID・セーブは保持し、更新前のセーブを退避しました。「起動を再試行」で新版を開けます。","前のゲーム本体へ戻しました。ゲーム情報は保持し、変更前のセーブを退避しました。「起動を再試行」で開けます。","本体更新が保存済みであることを確認しました。再更新は不要です。","確認待ちの本体更新はありません。","一覧を更新しました。","作品情報を保存しました。","設定履歴から復元しました。","サムネイルを保存しました。","履歴の保存内容を保存しました。","保存済みを確認しました。再保存は不要です。","使うセーブを共有しました。","選択をキャンセルしました。","容量確認を中止しました。","使用容量を確認しました。","ゲームの追加が完了しました。作品情報を設定できます。","確認記録を閉じました。設定は変更していません。","セーブを読み込みました。ゲームは一覧から開けます。","セーブを復元しました。本体の版は変更していません。「起動を再試行」で再開できます。","共有用HTMLを保存しました。別PCでは初回だけ案内されたフォルダーを選んでください。","このPCに記憶した投稿先を削除しました。現在の接続とセーブは保持しています。次にフォルダーを選ぶと自動で記憶します。"]);
const status = message => {
  clearTimeout(statusTimer);$('#status').textContent=message;
  $('#operationErrorDetail').hidden=true;$('#operationErrorDetail').open=false;$('#operationErrorText').textContent='';
  document.querySelectorAll('[data-dialog-status]').forEach(node=>{node.textContent=node.closest('dialog').open?message:'';});
  if(transientStatuses.has(message))statusTimer=setTimeout(()=>{
    for(const node of document.querySelectorAll('#status,[data-dialog-status],#playerStatus'))if(node.textContent===message)node.textContent='';
  },message==='一覧を更新しました。'?10000:20000);
};
function numberedMessage(error, message=error.message, fallback){
 return recordFailure(error,fallback,message).display;
}
const recentErrorCodes=[];
const failureHistory=[];
function recordFailure(error,fallback,caption){
 const info=errorTools.describeError(error,fallback);
 if(caption!==undefined)info.display=caption+'（エラー番号 '+info.number+'）';
 const display=info.display.slice(0,4096);
 const now=Date.now(),previous=failureHistory[0];
 const message=String(info.message).slice(0,1000);
 const details=info.details.slice(0,3000);
 if(previous&&previous.code===info.code&&previous.message===message&&previous.details===details&&previous.display===display&&now-previous.at<1000)return info;
 const item={time:new Date(now).toISOString(),number:info.number,code:info.code};
 // Only these allowlisted fields may appear in exported reports.
 recentErrorCodes.push(item);
 if(recentErrorCodes.length>30)recentErrorCodes.shift();
 failureHistory.unshift({...item,at:now,message,details,display});
 failureHistory.length=Math.min(30,failureHistory.length);
 refreshFailures();
 return info;
}
function failureDetails(item,label){
 const box=document.createElement('details');
 box.className='failure-details';
 const add=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;box.append(node);return node;};
 add('summary',label);
 add('p',item.message);
 add('p','対処方法　'+errorTools.recoveryHint(item.code));
 add('p',new Date(item.time).toLocaleString('ja-JP')+' / v'+compatibilityTools.LAUNCHER_VERSION+' / '+item.number+' / '+item.code).className='hint';
 if(item.details&&item.details!==item.message){
   const tech=add('details','');
   const title=document.createElement('summary');title.textContent='技術情報を表示';
   const pre=document.createElement('pre');pre.textContent=item.details;
   tech.append(title,pre);
 }
 return box;
}
function refreshFailures(){
 $('#failureCount').textContent=failureHistory.length+'件';
 $('#clearFailures').hidden=!failureHistory.length;
 const list=$('#failureList');
 if(!failureHistory.length){list.textContent='記録されたエラーはありません。';return;}
 if(!$('#recentFailures').open){list.replaceChildren();return;}
 // The empty state is a text node, not included in list.children.
 if(list.firstChild?.nodeType===Node.TEXT_NODE)list.replaceChildren();
 const existing=new Map([...list.children].map(node=>[node.failureItem,node]));
 const nodes=failureHistory.map(item=>{
   if(existing.has(item))return existing.get(item);
   const node=failureDetails(item,new Date(item.time).toLocaleTimeString('ja-JP')+'　'+item.number+'　'+item.message.slice(0,52));
   node.failureItem=item;return node;
 });
 for(const child of [...list.children])if(!nodes.includes(child))child.remove();
 nodes.forEach((node,i)=>{if(list.children[i]!==node)list.insertBefore(node,list.children[i]||null);});
}
$('#recentFailures').ontoggle=refreshFailures;
$('#clearFailures').onclick=()=>{
 recentErrorCodes.length=failureHistory.length=0;
 document.querySelectorAll('[data-inline-failure]').forEach(node=>node.remove());
 refreshFailures();
 $('#teacherSummary').textContent=$('#teacherTools').open?teacherReport():'';
 $('#recentFailures summary').focus();
};
for(const statusNode of document.querySelectorAll('#playerStatus,#attachmentStatus,#postCheck,#updateCheck,#syncStatus,[data-dialog-status]')){
 let inline;
 new MutationObserver(()=>{
   inline?.remove();
   const match=/（エラー番号 (GP-\d{4})）$/.exec(statusNode.textContent);
   if(!match||statusNode.hidden)return;
   // Observer callbacks run after other controls may have reported the same code.
   const item=failureHistory.find(entry=>entry.number===match[1]&&entry.display===statusNode.textContent);
   if(!item)return;
   inline=failureDetails(item,'エラーの詳細');
   inline.dataset.inlineFailure='';
   statusNode.after(inline);
 }).observe(statusNode,{childList:true,attributes:true,attributeFilter:['hidden']});
}

const health = {storage:'unknown', input:'unknown', playback:'unknown'};
async function inspectLocalStorage() {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!Number.isFinite(estimate?.quota) || !Number.isFinite(estimate?.usage)) return;
    health.storage = estimate.quota - estimate.usage < 10*1024*1024 ? 'low' : 'ok';
    $('#storageWarning').hidden = health.storage !== 'low';
  } catch { health.storage='unknown'; }
}
health.input = typeof MessageChannel === 'function' && !!globalThis.crypto?.randomUUID ? 'ok' : 'unavailable';
void inspectLocalStorage();
window.addEventListener('pageshow',event=>{if(event.persisted) void inspectLocalStorage();});
function reportError(error){
 const info=recordFailure(error);status(info.display);
 $('#operationErrorDetail').hidden=false;$('#operationErrorText').textContent='v'+compatibilityTools.LAUNCHER_VERSION+' / '+info.number+' / '+info.code+'\n'+errorTools.recoveryHint(info.code)+'\n'+info.details;
}
async function rememberedScope(scope){
  let record=await localState.cacheHandle(null,true,scope);
  const legacy=folderSharing.legacyScope(scope);
  if(!record&&legacy){const old=await localState.cacheHandle(null,true,legacy);if(old?.scope===legacy)record={...old,scope};}
  return record;
}
async function cacheHandle(value,remember=true){
  const creatorScope=folderSharing.creatorScope(folderScope);
  const [creator,cached]=await Promise.all([creatorScope&&creatorScope!==folderScope?rememberedScope(creatorScope):null,value?null:rememberedScope(folderScope)]);
  const sourceRevision=creator?.handle?(creator.revision||'legacy'):null;
  let record=value?await localState.cacheHandle(value,remember,folderScope,sourceRevision):cached;
  if(value){lastFolderRevision=record.revision;folderChannel?.postMessage('changed');}
  else if(creator?.requiresSelection||creator?.handle&&record?.sourceRevision!==sourceRevision)record={...creator,scope:folderScope};
  return record;
}

function folderSharingControls(){
  $('#exportSharedLauncher').disabled=!root||!localLibrary||syncPaused;
  const hint=portableConnection?(portableConnection.path||portableConnection.name):'';
  $('#folderSuggestion').hidden=!!root||!hint;$('#folderSuggestion').textContent=hint?'保存先：'+hint:'';
  $('#sharedConnectionHint').textContent=hint?'このHTMLの保存先：'+hint:'';
}
async function checkSharedFolder(){
  const available=()=>performance.now()>=folderWatchRetryAt&&!folderMemoryBlocked&&!automaticConnectionPaused&&!folderRecovery&&!root?.nativeReadOnly&&!folderRecoveryPromise&&!syncPromise&&!starting&&!busy&&!closingPlayer&&!activePlay&&!pendingSave&&!flushing&&!document.querySelector('dialog[open]')&&!settingsReceipts.length&&!contentTarget?.contentPending&&!games.some(game=>game.contentPending)&&!document.hidden;
  if(folderWatchPromise||!available())return;
  const controller=new AbortController(),watchRoot=root;folderWatchAbort=controller;folderWatchStarted=performance.now();nativeReadControls();
  const progress=setTimeout(()=>nativeReadControls(),1500);
  const idle=readTasks.readIdleDeadline(12000,()=>controller.abort(uiError('保存先の確認が応答しません。再接続するか、保存先を選び直してください。','TimeoutError')));
  const read=operation=>readTasks.readWithSignal(operation,controller.signal);
  let watchFailed=false;
  folderWatchPromise=(async()=>{
    try{
      const record=await read(()=>cacheHandle());if(!available()||!record?.handle||record.scope&&record.scope!==folderScope)return;
      if(record.revision&&record.revision===lastFolderRevision){
        // Another tab may have granted permission since the initial restore.
        if(!folderRecovery&&!syncPaused&&!compatibilityProblem&&remembered&&!$('#reconnect').hidden&&await read(()=>remembered.isSameEntry(record.handle))&&await read(()=>remembered.queryPermission({mode:'read'}))==='granted'&&available())await connectRememberedRead(remembered,false,{signal:controller.signal,onActivity:idle.pulse,finishReading:idle.stop});
        return;
      }
      if(root&&await read(()=>root.isSameEntry(record.handle))){lastFolderRevision=record.revision;return;}
      if(!available()||root!==watchRoot)return;
      await (async()=>{
        const permission=await read(()=>record.handle.queryPermission({mode:'read'}));
        controller.signal.throwIfAborted();if(!available()||root!==watchRoot)return;
        if(permission!=='granted'){
          remembered=record.handle;automaticPermissionAttempted=false;lastFolderRevision=record.revision;$('#reconnect').hidden=false;status('保存先へのアクセス許可が必要です。「保存先に再接続する」を押してください。');return;
        }
        await connectRememberedRead(record.handle,true,{signal:controller.signal,onActivity:idle.pulse,finishReading:idle.stop});
        // Only acknowledge a shared selection once it has been opened.
        if(root===record.handle&&!controller.signal.aborted)lastFolderRevision=record.revision;
      })();
    }catch(error){if(root!==watchRoot||controller.signal.aborted&&controller.signal.reason?.name!=='TimeoutError')return;watchFailed=true;folderWatchRetryAt=performance.now()+folderWatchRetryDelay;folderWatchRetryDelay=Math.min(folderWatchRetryDelay*2,60000);lastFolderRevision='';folderWatchErrorMessage='保存先の共有を確認できません。ホームで間隔をあけて再確認します。設定から選び直すこともできます：'+error.message;status(folderWatchErrorMessage);}
  })();
  try{await folderWatchPromise;}finally{if(!watchFailed){folderWatchRetryAt=0;folderWatchRetryDelay=5000;if(folderWatchErrorMessage&&$('#status').textContent===folderWatchErrorMessage)status('');folderWatchErrorMessage='';}idle.stop();clearTimeout(progress);folderWatchPromise=null;if(folderWatchAbort===controller)folderWatchAbort=null;if(!busy)writeControls();nativeReadControls();void recoverFolderConnection();void syncWhenHomeIdle();void syncCatalogAutomatically();}
}
setInterval(()=>{void checkSharedFolder();},5000);
window.addEventListener('focus',()=>{void checkSharedFolder();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void checkSharedFolder();});

function nativeReadControls(count=root?.pendingReads||0){
  const connecting=!!(nativeReadAbort||startupConnection&&!startupConnection.signal.aborted&&starting||manualConnection||folderRecoveryAbort||folderWatchAbort&&performance.now()-folderWatchStarted>=1500||busy&&count);
  if(connecting)for(const id of ['helpButton','settingsButton'])$('#'+id).disabled=false;
  for(const id of ['cancelConnection','cancelFolderRead']){const button=$('#'+id);button.hidden=!connecting;button.disabled=!connecting;}
}
for(const id of ['cancelConnection','cancelFolderRead'])$('#'+id).onclick=cancelFolderConnection;
function writeControls() {
  nativeReadControls();
  const nativeRetryNeeded=!!nativeBridge&&nativeRetry&&(!root||root.nativeReadOnly);
  if(nativeRetryNeeded)$('#reconnect').hidden=false;
  const reconnectNeeded=(!!remembered||nativeRetryNeeded)&&!$('#reconnect').hidden;
  $('#reconnect').textContent=nativeRetryNeeded?'自動接続を再試行':'再接続する';
  $('#homeReconnect').textContent=root?.nativeReadOnly?'自動接続を再試行':'アクセスを許可して開く';
  $('#reconnectNotice').hidden=starting||!root||!reconnectNeeded||!!compatibilityProblem;
  $('#setupFolder').textContent=nativeRetryNeeded?'自動接続を再試行':!root&&reconnectNeeded?'前回の保存先を開く':'ゲームのフォルダーを選ぶ';
  folderSharingControls();
  contentControls();
  renderSaveVerification();
  $('#enableEditing').disabled = starting || !!root?.nativeReadOnly;
  $('#nativeFolderNotice').hidden=!root?.nativeReadOnly;
  $('#retryFolderMemory').hidden=!folderMemoryBlocked||!root||!!root.nativeDesktop||!!root.nativeReadOnly;
  $('#folderMemoryStatus').hidden=!folderMemoryBlocked;
  $('#allowFolderEditing').hidden=!writePermissionRestricted||!root||launcherEdition==='player';
  $('#folderRecoveryActions').hidden=$('#allowFolderEditing').hidden&&$('#retryFolderMemory').hidden;
  $('#retryNativeConnection').hidden=!nativeBridge||nativeRetryNeeded||!!root&&!root.nativeReadOnly;
  $('#syncSaves').disabled=!!root?.nativeReadOnly;
  if(openedGame)updatePlayerInfo();else $('#editPlaying').disabled=true;
  $('#orderGames').hidden=!editingEnabled||launcherEdition==='player'||!root||games.length<2;
  $('#bulkPanel').hidden=!editingEnabled||!root||launcherEdition==='player';
  $('#postButton').hidden=!editingEnabled;
  $('#gameTrashButton').disabled = !root || !editingEnabled;
  $('#postButton').disabled = !root || !editingEnabled || settingsReceipts.some(a=>a.libraryId===localLibrary&&a.kind==='post');
  $('#confirmPost').disabled = !root || !editingEnabled || !postCheck?.valid || settingsReceipts.some(a=>a.libraryId===localLibrary&&a.kind==='post');
  const postReason = !root ? '追加するにはフォルダーを選んでください。' : !editingEnabled ? '追加するには「設定」で追加・編集をオンにしてください。' : '';
  $('#postReason').textContent = postReason; $('#postButton').title = postReason; $('#postButton').setAttribute('aria-describedby','postReason');
  $('#inspectionAgain').disabled = !inspectionRoot;
  $('#exportUsage').disabled=!usageReport;$('#usageFilter').disabled=!!usageController||!usageReport;$('#usageSort').disabled=!!usageController||!usageReport;
  $('#measureUsage').disabled=!inspectionRoot;$('#cancelUsage').hidden=!usageController;$('#cancelUsage').disabled=!usageController;
  $('#restoreHistory').disabled = !editingEnabled || !selectedHistory;
  $('#captureButton').disabled = !editingEnabled || !activePlay || !stopGame;
  if(openedGame&&pendingSettings(openedGame.path))$('#captureButton').disabled=true;
  const pendingEdit=!!editing&&pendingSettings(editing.path);$('#saveGameSettings').disabled=pendingEdit||imageProcessing||!!imageError;$('#restoreHistory').disabled||=pendingEdit;
  for(const input of document.querySelectorAll('#edit input,#edit textarea'))input.disabled=pendingEdit;
  for(const [button]of tagControls)button.disabled=pendingEdit||!button.classList.contains('active')&&library.tagsFrom($('#editTags').value).length>=32;
  $('#addTag').disabled=pendingEdit;
  $('#cropFields').disabled=pendingEdit||!$('#enableCrop').checked;
  for(const button of document.querySelectorAll('[data-retry-settings]'))button.disabled=!editingEnabled;
  $('#exportSave').disabled=!activePlay||!stopGame;$('#importSaveButton').disabled=!activePlay||!stopGame;
  $('#captureReason').textContent = !editingEnabled ? '画像を設定するには「設定」で追加・編集を有効にしてください。' : '';
  $('#captureButton').title = $('#captureReason').textContent; $('#captureButton').setAttribute('aria-describedby','captureReason');
  $('#enableEditing').checked = editingEnabled;
  $('#editingState').textContent=editingEnabled?'オン':'オフ';
  $('#modeLabel').textContent = editingEnabled ? '追加・編集' : 'あそぶ';
  $('#editingIndicator').hidden=!editingEnabled;$('#editingIndicator').textContent='編集モード オン';
  document.body.classList.toggle('editing-mode',editingEnabled);
  $('#libraryInfo').hidden=true;$('#filters').hidden=!root||!games.length;
  $('#modeLabel').classList.toggle('editing', editingEnabled);
  $('#refresh').disabled = !root;
  $('#refresh').hidden = !root;
  document.querySelectorAll('[data-play]').forEach(button => { button.disabled = !localLibrary || button.dataset.unavailable === 'true'; });
  $('#storageNotice').hidden = true;
  document.querySelectorAll('[data-edit]').forEach(button => { button.disabled = !editingEnabled || button.dataset.invalid === 'true'; });
  updateEmptyState();
  $('#forgetFolder').disabled=!remembered;
  $('#saveBackupsButton').disabled=!openedGame||!localLibrary;
  if(syncPaused){for(const id of ['restoreContent','confirmContentUpdate','verifyContentUpdate','verifySettingsSaves','postButton','confirmPost','saveGameSettings','restoreHistory','captureButton','editPlaying'])$('#'+id).disabled=true;document.querySelectorAll('[data-play]').forEach(b=>b.disabled=true);$('#postReason').textContent=compatibilityProblem||'共有フォルダーへの接続を確認し、再読み込みまたは再接続してください。';}
  $('#updatePlaying').disabled=syncPaused||!root||!openedGame||!updateTools.canUpdateGame(openedGame)||!!openedGame.settingsError&&!(openedGame.contentError&&openedGame.contentPending)||pendingSettings(openedGame.path);
  informationControls();
  for(const button of document.querySelectorAll('.favorite-button'))button.disabled=busy||!viewPreferencesReady||!localLibrary||!button.dataset.gameId||button.dataset.saving==='true'||favoriteWrites.has(localLibrary+':'+button.dataset.gameId);
  if(starting)document.querySelectorAll('button').forEach(button=>{button.disabled=!button.matches('#helpButton,#settingsButton,[data-close]');});
  updateGameLoadControls();
}
async function action(fn, reconnecting = false, prioritizePlay = false) {
  if (busy||playerRequest&&!prioritizePlay) return; busy = true;
  let finishAction;const completion=new Promise(resolve=>{finishAction=resolve;});actionCompletion=completion;
  folderRecoveryAbort?.abort();
  if(prioritizePlay)syncController?.abort();
  document.body.setAttribute('aria-busy','true');document.body.classList.add('working');
  document.querySelectorAll('button:not([data-close]):not([data-keep-enabled]):not(#helpButton):not(#help button):not(#closePlayer):not(#reloadPlaying):not(#cancelUsage):not(#cancelInformation):not(#cancelGameInformation)').forEach(b => b.disabled = true);
  if(root?.nativeReadOnly||nativeReadAbort)for(const id of ['helpButton','settingsButton'])$('#'+id).disabled=false;
  nativeReadControls();
  document.querySelectorAll('#post input,#updateContent input,#capture input').forEach(input=>input.disabled=true);
  document.querySelectorAll('#edit input,#edit textarea,#enableEditing').forEach(input=>input.disabled=true);
  status('処理しています…');
  try {
    if(syncPromise){try{await syncPromise;}catch(error){if(!reconnecting)throw error;}}
    const result=await fn();status(typeof result==='string'?result:'');
  }
  catch (e) { if(!reconnecting||!root)compatibilityFailure(e);pauseForLibraryIdentityChange(e);if(nativeBridge&&root?.nativeReadOnly&&transientFolderError(e))nativeRetry=true;queueFolderRecovery(e);if(remembered&&(['NotAllowedError','NotReadableError','NetworkError','InvalidStateError','TimeoutError'].includes(e.name)||['SETTINGS_SAVE_UNCONFIRMED','CONTENT_UPDATE_UNCONFIRMED'].includes(e.code)))$('#reconnect').hidden=false;reportError(e);if(e.code==='SETTINGS_SAVE_UNCONFIRMED'){if($('#player').open)$('#playerStatus').textContent=errorTools.describeError(e).display;openSaveVerification();}if(e.code==='CONTENT_UPDATE_UNCONFIRMED'){contentTarget={...contentTarget,contentPending:true};if($('#player').open)$('#playerStatus').textContent=errorTools.describeError(e).display;} }
  finally { busy = false;document.body.setAttribute('aria-busy','false');document.body.classList.remove('working'); document.querySelectorAll('button').forEach(b => b.disabled = false);document.querySelectorAll('#post input,#updateContent input,#capture input').forEach(input=>input.disabled=false);try{writeControls();}finally{if(actionCompletion===completion)actionCompletion=null;finishAction();} }
}
function writeAction(fn){
  if(busy||playerRequest)return;
  const folder=root;
  // Start permission work in the actual Save/Add click, before image decoding,
  // synchronization or a metadata read can consume the user's activation.
  const permission=launcherEdition!=='player'&&editingEnabled&&folder?requestFolderPermission(folder,'readwrite').then(value=>({value}),error=>({error})):null;
  return action(async()=>{
    if(launcherEdition==='player')throw Error('ゲームの追加・変更はクリエイター版で行ってください。');
    if(!folder)throw Error('保存先を選んでください。');
    if(!editingEnabled)throw Error('編集モードを有効にしてください。');
    const result=await permission;if(result.error)throw result.error;
    if(result.value!=='granted')throw Error('書き込みの許可が必要です。「設定」から同じ保存先を選んで編集を許可してください。');
    if(root!==folder)throw Error('保存先が変わりました。もう一度操作してください。');
    writePermissionRestricted=false;return fn();
  });
}
async function refresh({signal,restarting,onProgress}={}) {
  if (!root) return;
  const folder=root,id=localLibrary;await checkLibraryCompatibility(folder,signal);signal?.throwIfAborted();
  const nextLibrary=await library.loadLibraryId(folder);
  signal?.throwIfAborted();if(root!==folder||localLibrary!==id)throw uiError('保存先が変わりました。','AbortError');
  if(id&&nextLibrary!==id){const error=libraryIdentityError();pauseForLibraryIdentityChange(error);throw error;}
  // A direct entry has no nested content selector. Keep the current catalogue
  // snapshot for this restart only, then check other games when back home.
  if (id && restarting && games.length >= 100 && !syncPaused && !folderRecovery &&
      restarting.folder === folder && restarting.path === restarting.entry &&
      !restarting.settingsError && !restarting.contentPending && games.includes(restarting)) {
    const current = await library.loadGameSettings(folder,restarting.path);
    signal?.throwIfAborted();
    if (current.text === restarting.settingsText && !current.data?.deletedAt) {
      const handle = await folder.getFileHandle(restarting.entry);
      signal?.throwIfAborted();
      const verified = await library.loadLibraryId(folder);
      signal?.throwIfAborted();
      if (root !== folder || localLibrary !== id) throw uiError('保存先が変わりました。','AbortError');
      if (verified !== id) {
        const error = libraryIdentityError();
        pauseForLibraryIdentityChange(error);
        throw error;
      }
      restarting.handle = handle;
      requestCatalogCheck();
      return;
    }
  }
  const nextMetadata=await library.loadMetadata(folder),nextGames=await library.scan(folder,nextMetadata,{signal,onProgress});
  signal?.throwIfAborted();
  const verifiedLibrary=await library.loadLibraryId(folder);
  signal?.throwIfAborted();if(root!==folder||localLibrary!==id)throw uiError('保存先が変わりました。','AbortError');
  if(verifiedLibrary!==nextLibrary){const error=libraryIdentityError();pauseForLibraryIdentityChange(error);throw error;}
  localLibrary=nextLibrary;syncPaused=false;folderRecovery=null;$('#reconnect').hidden=true;syncStatus('ゲーム一覧を定期的に自動確認します。セーブの確認はホームで3分操作がないときに行います。');
  metadata=nextMetadata;games=nextGames;
  reconcileSharedSaveIssues();
  // Keep unchanged cards after edits or manual refresh, as background sync does.
  // Legacy file-backed images can change independently of their settings.
  for(const [path,cached] of cardCache)if(cached.game.thumbnail===true)cardCache.delete(path);
  $('#folderName').textContent = root.name; $('#settingFolder').textContent = root.name;
  await render();updatePlayerInfo();
}
const HOME_IDLE_MS=180000;
const sharedSaveIssues=new Map();
const canShareSave=game=>!game.noSave&&!game.settingsError&&game.kind!=='exe'&&game.kind!=='pyxapp';
function reconcileSharedSaveIssues(){
  if(!sharedSaveIssues.size)return;
  const eligible=new Map(games.filter(canShareSave).map(game=>[game.id,game]));
  let changed=false;
  for(const [id,issue] of sharedSaveIssues){
    const current=eligible.get(id);
    if(!current){sharedSaveIssues.delete(id);changed=true;}
    else if(current.title!==issue.game.title){issue.game=current;changed=true;}
  }
  if(!changed)return;
  saveSyncRows();
  $('#sharedSaveStatus').textContent=sharedSaveIssues.size?`${sharedSaveIssues.size}件の確認が必要です。`:'';
}
function saveSyncRows(){
  $('#sharedSaveNotice').hidden=!sharedSaveIssues.size;
  $('#sharedSaveResults').replaceChildren(...[...sharedSaveIssues.values()].map(({game,result,error})=>{
    const row=document.createElement('article');row.className='maintenance-item';
    const title=document.createElement('strong');title.textContent=game.title;
    const note=document.createElement('p');note.textContent=error||result?.reason||'別々のPCでセーブが進みました。自動では上書きしません。使うセーブを選んでください。';row.append(title,note);
    if(result){
      const options=[{revision:'local',label:'このPCのセーブを使う'},...result.heads.map((head,i)=>({revision:head.revision,label:`共有セーブ ${i+1} を使う（${new Date(head.createdAt).toLocaleString('ja-JP')}）`}))];
      for(const option of options){const button=document.createElement('button');button.className='secondary';button.textContent=option.label;
        button.onclick=()=>{if(!confirm('選んだセーブを共有します。変更前のこのPCのセーブは履歴に退避します。よろしいですか？'))return;requestSaveSync(async()=>{
          if(sharedSaveIssues.get(game.id)?.result!==result||!games.some(current=>current.id===game.id&&canShareSave(current)))throw Error('対象のゲームが変わりました。一覧を確認してください。');
          const release=await localState.acquirePlaySession(localLibrary,game.id);try{await sharedSaves.syncSave(root,localLibrary,game.id,library,localState,{resolution:{fingerprint:result.fingerprint,revision:option.revision}});}finally{release();}
          sharedSaveIssues.delete(game.id);saveSyncRows();return '使うセーブを共有しました。';
        });};row.append(button);
      }
    }
    return row;
  }));
}
function requestSaveSync(operation){
  if(busy)return;const folder=root,permission=(folder?requestFolderPermission(folder,'readwrite').catch(error=>({error})):null);
  void action(async()=>{const granted=await permission;if(granted?.error)throw granted.error;if(!folder||granted!=='granted')throw Error('セーブ共有にはフォルダーへの保存許可が必要です。');await requireLibraryConnection();if(root!==folder)throw Error('フォルダーが変わりました。');return operation();},false,true);
}
async function syncAllSaves(signal,onProgress){
  if(root?.nativeReadOnly)return '';
  if(activePlay||openedGame||pendingSave||flushing)throw Error('ゲームを終了してホームに戻ってからセーブを同期してください。');
  const folder=root,libraryId=localLibrary;let count=0;
  for(const game of games){
    signal?.throwIfAborted();if(root!==folder||localLibrary!==libraryId)return;
    if(!canShareSave(game))continue;
    onProgress?.();
    let release;
    try{
      release=await localState.acquirePlaySession(libraryId,game.id);signal?.throwIfAborted();
      const result=await sharedSaves.syncSave(folder,libraryId,game.id,library,localState,{signal});
      if(result.state==='conflict')sharedSaveIssues.set(game.id,{game,result});else{sharedSaveIssues.delete(game.id);if(['uploaded','downloaded'].includes(result.state))count++;}
    }catch(error){if(signal?.aborted)throw signal.reason;sharedSaveIssues.set(game.id,{game,error:error.message});}
    finally{release?.();}
  }
  saveSyncRows();$('#sharedSaveStatus').textContent=sharedSaveIssues.size?`${sharedSaveIssues.size}件の確認が必要です。同期できた作品：${count}件`:`セーブ同期を確認しました（変更 ${count}件）。`;
  return $('#sharedSaveStatus').textContent;
}
$('#syncSaves').onclick=()=>requestSaveSync(()=>syncAllSaves());
$('#openSharedSaves').onclick=()=>{if(!unlockEvent())return;$('#settings').showModal();showEventSettings();jumpSetting($('#sharedSavePanel'));};
let lastHomeActivity=performance.now(),lastHomeSync=0,idleSyncController=null;
let nextCatalogSync=0,catalogNoticeTimer=null;
const catalogNoticeIds=new Set();
function catalogSyncDelay(elapsed=0){return Math.min(300000,Math.max(lowResourceMode?60000:30000,elapsed*6));}
function requestCatalogCheck(){nextCatalogSync=Math.min(nextCatalogSync,performance.now()+1000);}
function announceCatalogChange(){
  if(!localLibrary)return;catalogNoticeIds.add(localLibrary);
  if(catalogNoticeTimer!==null)return;
  catalogNoticeTimer=setTimeout(()=>{catalogNoticeTimer=null;for(const libraryId of catalogNoticeIds)folderChannel?.postMessage({type:'catalog-changed',libraryId});catalogNoticeIds.clear();},250);
}
function homeIsQuiet(){return performance.now()-lastHomeActivity>=2000&&!activePlay&&!stopGame&&!openedGame&&!pendingSave&&!flushing&&!settingsReceipts.length&&!document.querySelector('dialog[open]');}
function homeIsIdle(){return performance.now()-lastHomeActivity>=HOME_IDLE_MS&&!activePlay&&!stopGame&&!openedGame&&!pendingSave&&!flushing&&!settingsReceipts.length&&!document.querySelector('dialog[open]');}
function noteHomeActivity(){lastHomeActivity=performance.now();idleSyncController?.abort();folderRecoveryAbort?.abort();folderWatchAbort?.abort();}
for(const event of ['pointerdown','pointermove','keydown','wheel','input','focusin'])document.addEventListener(event,noteHomeActivity,{capture:true,passive:true});
async function syncLibrary({idle=false,automatic=false}={}){
  if(!root||starting||busy||automaticConnectionPaused||syncPaused||syncPromise||folderRecoveryPromise||closingPlayer||document.hidden||document.querySelector('dialog[open]:not(#player)'))return;
  if((idle||automatic)&&(folderRecovery||folderWatchPromise||contentTarget?.contentPending||games.some(game=>game.contentPending)))return;
  if(idle&&!homeIsIdle())return;
  if(automatic&&!homeIsQuiet())return;
  const folder=root,libraryId=localLibrary,controller=new AbortController();syncController=controller;
  const read=operation=>readTasks.readWithSignal(operation,controller.signal);
  const idleDeadline=readTasks.readIdleDeadline(30000,()=>controller.abort(uiError('自動確認の読み取りが応答しません。接続を確認し、保存先を選び直してください。','TimeoutError')));
  let lastProgress=-Infinity;
  const onProgress=()=>{
    const now=performance.now();
    if(now-lastProgress<1000)return;
    lastProgress=now;idleDeadline.pulse();
  };
  if(idle||automatic)idleSyncController=controller;
  syncPromise=(async()=>{
    try{
      await read(()=>checkLibraryCompatibility(folder,controller.signal));
      controller.signal.throwIfAborted();
      const nextId=await read(()=>library.loadLibraryId(folder));
      if(libraryId&&nextId!==libraryId)throw libraryIdentityError();
      const nextMetadata=await read(()=>library.loadMetadata(folder));
      onProgress();
      const nextGames=await read(()=>library.scan(folder,nextMetadata,{signal:controller.signal,onProgress}));
      onProgress();
      controller.signal.throwIfAborted();
      if(await read(()=>library.loadLibraryId(folder))!==nextId)throw libraryIdentityError();
      if(root!==folder||busy||document.hidden||document.querySelector('dialog[open]:not(#player)')||idle&&!homeIsIdle()||automatic&&!homeIsQuiet())return;
      const changed=localLibrary!==nextId||!await read(()=>syncTools.sameLibraryView(games,nextGames,{signal:controller.signal}));
      controller.signal.throwIfAborted();
      if(root!==folder||busy||document.hidden||document.querySelector('dialog[open]:not(#player)')||idle&&!homeIsIdle()||automatic&&!homeIsQuiet())return;
      metadata=nextMetadata;games=nextGames;localLibrary=nextId;if(changed)queueExistingReactions();else retryReactions();
      if(changed){reconcileSharedSaveIssues();await render();updatePlayerInfo();writeControls();}
      if(idle){controller.signal.throwIfAborted();await syncAllSaves(controller.signal,onProgress);}
      syncStatus('共有フォルダー確認済み：'+new Date().toLocaleTimeString('ja-JP')+(changed?'（変更を反映しました）':''));
    }catch(error){if(root!==folder||controller.signal.aborted&&error===controller.signal.reason&&error?.name!=='TimeoutError')return;compatibilityFailure(error);syncPaused=true;queueFolderRecovery(error);$('#reconnect').hidden=false;syncStatus((folderRecovery?'保存先との接続を確認しています。接続が戻ると自動で再開します：':'自動確認を停止しました。再読み込み・再接続で再開：')+error.message);if(!busy)writeControls();}
  })();
  try{await syncPromise;}finally{idleDeadline.stop();syncPromise=null;if(syncController===controller)syncController=null;if(idleSyncController===controller)idleSyncController=null;}
}
async function syncWhenHomeIdle(){
  if(folderWatchPromise||folderRecovery)return;
  if(!homeIsIdle()||performance.now()-lastHomeSync<HOME_IDLE_MS||!root||starting||busy||automaticConnectionPaused||syncPaused||syncPromise||closingPlayer||document.hidden)return;
  lastHomeSync=performance.now();await syncLibrary({idle:true});
}
setInterval(()=>{void syncWhenHomeIdle();},5000);
async function syncCatalogAutomatically(){
  if(folderWatchPromise||folderRecovery)return;
  if(performance.now()<nextCatalogSync||!homeIsQuiet()||!root||starting||busy||automaticConnectionPaused||syncPaused||syncPromise||folderRecoveryPromise||closingPlayer||document.hidden)return;
  const started=performance.now();nextCatalogSync=started+catalogSyncDelay();
  try{await syncLibrary({automatic:true});}finally{nextCatalogSync=performance.now()+catalogSyncDelay(performance.now()-started);}
}
// Stagger background scans when a classroom launches all PCs together.
setInterval(()=>{void syncCatalogAutomatically();},5000 + Math.floor(Math.random()*1500));
document.addEventListener('visibilitychange',()=>{if(!document.hidden)requestCatalogCheck();});
async function savedResult(message){
  announceCatalogChange();
  try{await refresh();if($('#player').open)$('#playerStatus').textContent=message;return message;}
  catch(error){if(remembered)$('#reconnect').hidden=false;const warning=message+' 一覧更新だけ失敗しました。再保存せず、接続を確認して「再読み込み」を押してください：'+error.message;if($('#player').open)$('#playerStatus').textContent=warning;return warning;}
}
function selectEditTab(name){
  $('#editContent').scrollTop=0;
  for(const part of ['Basic','Description','Image']){const active=part===name;$('#panel'+part).hidden=!active;$('#tab'+part).setAttribute('aria-selected',String(active));$('#tab'+part).tabIndex=active?0:-1;}
  $('#edit').scrollTop=0;
}
for(const part of ['Basic','Description','Image']){
  $('#tab'+part).onclick=()=>selectEditTab(part);
  $('#tab'+part).onkeydown=event=>{const tabs=['Basic','Description','Image'];let at=tabs.indexOf(part);if(event.key==='ArrowRight')at=(at+1)%3;else if(event.key==='ArrowLeft')at=(at+2)%3;else if(event.key==='Home')at=0;else if(event.key==='End')at=2;else return;event.preventDefault();selectEditTab(tabs[at]);$('#tab'+tabs[at]).focus();};
}
function resetCropState(){if(cropBitmap)cropBitmap.close();cropBitmap=null;$('#cropControls').hidden=true;$('#cropControls').open=false;$('#enableCrop').checked=false;$('#cropFields').disabled=true;$('#cropZoom').value='1';$('#cropX').value='50';$('#cropY').value='50';$('#cropZoomValue').textContent='1.00倍';}
function drawThumbnail(ctx,bitmap,crop,adjustment=null){
  if(crop){const r=improvements.cropRect(bitmap.width,bitmap.height,adjustment?.zoom??$('#cropZoom').value,adjustment?.x??$('#cropX').value,adjustment?.y??$('#cropY').value);ctx.drawImage(bitmap,r.x,r.y,r.width,r.height,0,0,960,540);}
  else{const scale=Math.min(960/bitmap.width,540/bitmap.height),w=bitmap.width*scale,h=bitmap.height*scale;ctx.drawImage(bitmap,(960-w)/2,(540-h)/2,w,h);}
}
function renderCropPreview(){
  if(!cropBitmap)return;const canvas=document.createElement('canvas');canvas.width=960;canvas.height=540;
  drawThumbnail(canvas.getContext('2d'),cropBitmap,$('#enableCrop').checked);$('#editImagePreview').src=canvas.toDataURL('image/webp',.85);$('#editImagePreview').hidden=false;$('#cropZoomValue').textContent=Number($('#cropZoom').value).toFixed(2)+'倍';updateEditDirty();
}
$('#enableCrop').onchange=()=>{$('#cropFields').disabled=!$('#enableCrop').checked;renderCropPreview();};
for(const id of ['cropZoom','cropX','cropY'])$('#'+id).oninput=renderCropPreview;
$('#resetCrop').onclick=()=>{$('#cropZoom').value='1';$('#cropX').value='50';$('#cropY').value='50';renderCropPreview();};
$('#edit').addEventListener('close',()=>{if($('#edit').open)return;editImageRevision++;resetCropState();$('#editImage').value='';});
async function connect(handle,request=false,restoring=false,shared=false,signal=null,options={}){
  try{return await connectFolder(handle,request,restoring,shared,signal,options);}
  catch(error){
    if(error.code==='LIBRARY_ID_CHANGED'&&root&&handle!==root){
      const current=root;
      const same=await readTasks.readWithSignal(()=>current.isSameEntry(handle),signal).catch(()=>false);
      if(!same||root!==current)throw new Error(error.message,{cause:error});
    }
    if(error.code==='LIBRARY_INCOMPATIBLE'&&!signal?.aborted){
      const current=root;
      const sameFolder=!current||current===handle||await readTasks.readWithSignal(()=>current.isSameEntry(handle),signal).catch(()=>false);
      if(sameFolder&&root===current&&!signal?.aborted)compatibilityFailure(error);
    }
    throw error;
  }
}
async function connectFolder(handle, request = false, restoring = false, shared = false, signal = null, {expectedLibrary=null,preserveSearch=false,readOnlySelection=false,manualSelection=false,finishReading=()=>{},onActivity=()=>{}}={}) {
  if(!restoring||manualSelection)status('ゲームの一覧を確認しています…');
  signal?.throwIfAborted();
  const read=operation=>readTasks.readWithSignal(operation,signal);
  if(connectionError)throw new Error(connectionError);
  const mode = restoring||readOnlySelection ? 'read' : editingEnabled || request ? 'readwrite' : 'read';
  const permission = await read(()=>request ? requestFolderPermission(handle,mode) : handle.queryPermission({ mode }));
  signal?.throwIfAborted();
  if (permission !== 'granted') throw uiError('保管フォルダーへのアクセスを許可してください。','NotAllowedError');
  // Validate a candidate independently of the active folder's status.
  await read(()=>compatibilityTools.checkCompatibility(handle));
  const scannedLibrary=await read(()=>library.loadLibraryId(handle));
  signal?.throwIfAborted();
  if(launcherEdition==='player'&&!scannedLibrary)await read(()=>library.checkLibraryRoot(handle));
  if(launcherEdition==='player'&&!scannedLibrary)throw new Error('この保存先は準備が必要です。クリエイター版で一度開いて初回設定を済ませてください。');
  if(expectedLibrary&&scannedLibrary!==expectedLibrary){const error=new Error('保存先のIDが変わりました。設定からフォルダーを確認してください。');error.code='LIBRARY_ID_CHANGED';throw error;}
  if(portableConnection&&scannedLibrary!==portableConnection.libraryId)throw new Error('このHTMLの保存先と違います。「'+portableConnection.name+'」のフォルダーを選んでください。');
  let lastProgress=0;
  const scanProgress=progress=>{if(signal?.aborted)return;onActivity();if((!restoring||manualSelection)&&performance.now()-lastProgress>=200){lastProgress=performance.now();status(progress.total?'ゲーム情報を確認中：'+progress.prepared+' / '+progress.total+'件':'フォルダーを確認中：'+progress.visited+'項目');}};
  const next = await read(()=>library.loadMetadata(handle)), nextGames = await read(()=>library.scan(handle, next,{signal,onProgress:scanProgress}));
  signal?.throwIfAborted();
  if(await read(()=>library.loadLibraryId(handle))!==scannedLibrary)throw new Error('読み込み中に保管フォルダーが変わりました。もう一度接続してください。');
  signal?.throwIfAborted();
  const initialize=launcherEdition!=='player'&&(manualSelection||!signal)&&((editingEnabled&&!restoring&&!readOnlySelection)||(!scannedLibrary&&await read(()=>handle.queryPermission({mode:'readwrite'}))==='granted'));
  signal?.throwIfAborted();finishReading();
  if (!await flushSave()) throw new Error('このPCへのセーブを完了してからフォルダーを切り替えてください。');
  signal?.throwIfAborted();
  // Timed automatic restoration is read-only; initialization remains an explicit connection operation.
  const nextLocalLibrary = initialize ? await library.ensureLibraryId(handle,scannedLibrary) : scannedLibrary;
  const info=await read(()=>compatibilityTools.checkCompatibility(handle));
  if(await read(()=>library.loadLibraryId(handle))!==nextLocalLibrary)throw libraryIdentityError();
  signal?.throwIfAborted();
  if(scannedLibrary&&scannedLibrary!==nextLocalLibrary){
    if(handle===root)throw libraryIdentityError();
    throw new Error('読み込み中に選んだフォルダーのIDが変わりました。もう一度選び直してください。');
  }
  editingEnabled=!handle.nativeReadOnly&&editingPreference;$('#enableEditing').checked=editingEnabled;
  resetCards();root = handle; localLibrary = nextLocalLibrary; remembered = handle; automaticPermissionAttempted=false; if(!preserveSearch){resetSearch();sharedSaveIssues.clear();saveSyncRows();$('#sharedSaveStatus').textContent='';}folderRecovery=null;
  nextCatalogSync=performance.now()+catalogSyncDelay();
  nativeRetry=false;
  automaticConnectionPaused=false;automaticConnectionFailures=0;
  if(!handle.nativeReadOnly)clearNativePageConnection();
  if(!restoring){folderMemoryBlocked=false;writePermissionRestricted=false;}
  let cacheError='';try{if(!shared&&!restoring)await cacheHandle(handle,true);}catch(error){folderMemoryBlocked=true;cacheError=' 保存先をこのPCに記憶できませんでした。現在の保存先は使えます。「設定」で記憶を再試行してください。次回は保存先を選び直してください：'+error.message;}
  syncPaused=false;$('#reconnect').hidden = true;
  showLibraryCompatibility(info);
  $('#sharedFolderPath').value=portableConnection?.path||'';try{$('#sharedFolderPath').value=localStorage.getItem('game-portal.folder-path.'+localLibrary)||$('#sharedFolderPath').value;}catch{}
  if(!preserveSearch)sortLibrary=null;
  metadata = next; games = nextGames; queueExistingReactions(); reconcileSharedSaveIssues(); $('#folderName').textContent = handle.name; $('#settingFolder').textContent = handle.name;
  $('#folderSelectionError').hidden=true;$('#folderSelectionErrorText').textContent='';
  await loadFolderProfile(handle,signal);
  await render(); if(!signal)$('#settings').close();syncStatus(('ゲーム一覧を定期的に自動確認します。セーブの確認はホームで3分操作がないときに行います。')+cacheError);
  return cacheError.trim();
}
async function filterByGameTag(tag){
  if(busy||closingPlayer)return;
  if($('#player').open){await $('#closePlayer').onclick();if($('#player').open)return;}
  await action(async()=>{resetSearch();selectedTags.add(tag);await render();});
  $('#activeFilters button')?.focus();
}
function gameTagButton(tag){
  const button=document.createElement('button');button.type='button';button.className='tag game-tag';button.textContent=tag;button.setAttribute('aria-label',tag+'で絞り込む');
  button.onclick=event=>{event.stopPropagation();void filterByGameTag(tag).catch(error=>reportError(error));};return button;
}
const fittedTagWidths=new WeakMap();
function fitCardTags(){
  const size=$('#games').dataset.size, rows=[];
  // Keep layout reads together. Alternating writes and measurements per tag
  // forces the browser to lay out the entire grid hundreds of times.
  for(const row of document.querySelectorAll('#games .tags:not([hidden])')){
    const width=row.clientWidth,key=size+':'+width;
    if(!width||fittedTagWidths.get(row)===key)continue;
    const items=[...row.querySelectorAll('.game-tag')],more=row.querySelector('.game-tags-more');
    if(items.length&&more)rows.push({row,width,key,items,more});
  }
  for(const {items,more} of rows){
    for(const item of items)if(item.hidden)item.hidden=false;
    if(more.hidden)more.hidden=false;
  }
  let pending=[];
  for(const state of rows){
    const {items,row,width}=state;
    const gap=parseFloat(getComputedStyle(row).columnGap)||0;
    const sums=[0];
    for(const item of items)sums.push(sums.at(-1)+Math.max(item.getBoundingClientRect().width,item.scrollWidth+2));
    let count=items.length;
    if(sums[count]+gap*(count-1)>width){
      // Skip prefixes that cannot fit even without the overflow button.
      do { count--; } while(count && sums[count]+gap*count>width);
      if(count)pending.push(state);
    }
    Object.assign(state,{sums,gap,count});
  }
  while(pending.length){
    for(const {items,more,count} of pending)more.textContent='＋'+(items.length-count);
    pending=pending.filter(state=>{
      const {more,width,sums,gap,count}=state;
      if(sums[count]+gap*count+more.getBoundingClientRect().width<=width)return false;
      return --state.count>0;
    });
  }
  for(const {row,items,count,more,key} of rows){
    for(let i=count;i<items.length;i++)items[i].hidden=true;
    const remaining=items.length-count;
    more.hidden=!remaining;
    if(more.textContent!=='＋'+remaining)more.textContent='＋'+remaining;
    more.setAttribute('aria-label','残り'+remaining+'件のタグをゲーム情報で見る');
    fittedTagWidths.set(row,key);
  }
}
let cardTagWidth=-1;
new ResizeObserver(entries=>{const width=entries[0]?.contentRect.width;if(width===cardTagWidth)return;cardTagWidth=width;requestAnimationFrame(fitCardTags);}).observe($('#games'));
let gameViews=new Map(),viewsLibrary=null,viewPreferencesReady=false,viewPreferenceNoticeRevision=0;
const favoriteWrites=new Set();
function folderOrder(){
 const ids=metadata?.gameOrder;
 return Array.isArray(ids)&&ids.length&&ids.every(id=>typeof id==='string')?ids:null;
}
function defaultGameSort(){return folderOrder()?'manual':'name-asc';}
function applyFolderOrder(list){
 const rank=new Map((folderOrder()||[]).map((id,index)=>[id,index]));
 return list.sort((a,b)=>(rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
}
$('#orderGames').onclick=()=>{
 if(!editingEnabled||launcherEdition==='player'||busy||!root)return;
 const dialog=$('#gameOrder'),list=$('#orderList'),folder=root,base=metadata,libraryId=localLibrary;
 const entries=applyFolderOrder([...games].sort((a,b)=>appCollator.compare(a.title,b.title)));
 if(entries.some(g=>g.identityConflict||!g.id)||new Set(entries.map(g=>g.id)).size!==entries.length){
   status('作品IDの重複を解消してから並べ替えてください。');return;
 }
 let source,mark;
 const clear=()=>{mark?.classList.remove('before','after');mark=null;};
 const end=()=>{clear();source?.classList.remove('moving');source=null;};
 function number(){
   [...list.children].forEach((li,i)=>{
     li.firstChild.textContent='⠿ '+(i+1);
     li.querySelector('.up').disabled=i===0;
     li.querySelector('.down').disabled=i===entries.length-1;
   });
 }
 function move(from,to){
   if(!to||from===to||busy)return;
   if(from.compareDocumentPosition(to)&Node.DOCUMENT_POSITION_FOLLOWING)to.after(from);
   else to.before(from);
   number();
   from.scrollIntoView({block:'nearest'});
 }
 list.replaceChildren();
 for(const game of entries){
   const li=document.createElement('li'),label=document.createElement('span');
   li.dataset.id=game.id;
   label.textContent=game.title;
   const path=document.createElement('small');
   path.textContent=game.path;
   label.append(path);
   li.append(document.createElement('strong'),label);
   for(const key of ['up','down']){
     const button=document.createElement('button');
     button.className='secondary '+key;
     button.textContent=key==='up'?'↑':'↓';
     button.setAttribute('aria-label',game.title+(key==='up'?'を上へ':'を下へ'));
     button.onclick=()=>move(li,key==='up'?li.previousElementSibling:li.nextElementSibling);
     li.append(button);
   }
   li.draggable=true;
   li.ondragstart=e=>{
     source=li;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-portal-order',game.id);
     li.classList.add('moving');
   };
   li.ondragover=e=>{
     if(!source)return;
     e.preventDefault();clear();
     if(li===source)return;
     mark=li;
     li.classList.add(source.compareDocumentPosition(li)&Node.DOCUMENT_POSITION_FOLLOWING?'after':'before');
   };
   li.ondragleave=e=>{if(mark===li&&!li.contains(e.relatedTarget))clear();};
   li.ondragend=end;
   li.ondrop=e=>{if(source){e.preventDefault();const from=source;end();move(from,li);}};
   list.append(li);
 }
 number();
 $('#orderCancel').onclick=()=>dialog.close();
 $('#orderSave').onclick=()=>{
   if(busy||playerRequest)return;
   const gameOrder=[...list.children].map(li=>li.dataset.id);
   dialog.close();
   return writeAction(async()=>{
     if(folder!==root||libraryId!==localLibrary||metadata!==base||!libraryId||await library.loadLibraryId(root)!==libraryId)
       throw Error('保存先が変わりました。一覧を更新してください。');
     const next={...base,gameOrder};
     await library.saveMetadata(folder,next);
     const saved=await library.loadMetadata(folder);
     if(saved.revision!==next.revision||JSON.stringify(saved.gameOrder)!==JSON.stringify(gameOrder))
       throw Error('表示順の保存を確認できません。一覧を更新してください。');
     metadata=saved;
     resetSearch();
     await render();
     return 'ゲームの順番を保存しました。ほかのPCでは一覧を更新してください。';
   });
 };
 dialog.showModal();
 list.scrollTop=0;
};
let sortBeforeRecent='name-asc',sortLibrary=null;
function syncViewSort(){
 const sort=$('#sortGames');
 if(viewPreferencesReady && $('#libraryView').value==='recent'){
  if(sort.value!=='played')sortBeforeRecent=sort.value;
  sort.value='played';
 }else if(sort.value==='played')sort.value=sortBeforeRecent;
}
function viewPreferenceError(error,loading=false){viewPreferenceNoticeRevision++;$('#viewPreferenceNotice').hidden=false;$('#viewPreferenceMessage').textContent=(loading?'このPCのお気に入り・履歴を確認できませんでした。確認できるまで全ゲームを表示します。':'表示設定を保存できませんでした。表示設定を再読込してから再試行してください。')+'元の情報は変更していません：'+error.message;}
$('#retryGameViews').onclick=()=>{viewsLibrary=null;void render().catch(viewPreferenceError);};
async function changeGameView(game,change,id=localLibrary){
 if(id!==localLibrary||!id||!game?.id)return;
 const noticeRevision=viewPreferenceNoticeRevision;
 // A finished write (or its error) belongs to the folder that started it.
 let value;try{value=await localState.updateGameView(id,game.id,change);}catch(error){if(localLibrary!==id)return;throw error;}
 if(localLibrary!==id)return;
 gameViews.set(game.id,value);

 // Apply only a successful explicit pin, never a delayed play-history write.
 if(change.pinned===true && value.pinned){
  if($('#sortGames').value==='played')sortBeforeRecent='pinned';
  else $('#sortGames').value='pinned';
 }
 if (openedGame?.id === game.id) renderPlayerPreferences(openedGame);
 if(viewPreferencesReady&&noticeRevision===viewPreferenceNoticeRevision)$('#viewPreferenceNotice').hidden=true;await render();
}
function renderPlayerPreferences(game) {
  const view = gameViews.get(game.id);
  const pinned = view?.pinned === true;
  const pin = $('#pinGame');
  pin.setAttribute('aria-pressed', String(pinned));
  pin.textContent = pinned ? '固定を解除' : '一覧の先頭に固定';
  $('#setFavoriteFolder').textContent = view?.favorite && view.folder ? 'お気に入り：' + view.folder : 'お気に入りフォルダー';
  const stats = $('#playerUsage');
  const minutes = Math.floor((view?.playSeconds || 0) / 60);
  stats.hidden = launcherEdition==='player' || !view?.playCount;
  stats.textContent = !stats.hidden ? 'このPCでの起動 ' + view.playCount + '回 ／ ' + minutes + '分' : '';
}

$('#pinGame').onclick = () => {
  const game = openedGame;
  if (!game || busy) return;
  return action(() => changeGameView(game,{pinned:!gameViews.get(game.id)?.pinned}));
};
$('#setFavoriteFolder').onclick = () => {
  const game = openedGame;
  if (!game || busy) return;
  const value = prompt('お気に入りフォルダー名を入力してください。空欄で分類を解除します。',gameViews.get(game.id)?.folder || '');
  if (value === null) return;
  const folder = value.trim();
  if (folder.length > 48) return reportError(new Error('フォルダー名は48文字以内にしてください。'));
  return action(() => changeGameView(game,folder ? {folder,favorite:true} : {folder}));
};
function renderFavoriteFolders() {
  const select = $('#libraryView');
  const selected = select.value;
  const wanted = [...new Set(games.map(game => gameViews.get(game.id)).filter(view => view?.favorite && view.folder).map(view => view.folder))]
    .sort((a,b) => a.localeCompare(b,'ja'));
  const existing = [...select.options].filter(option => option.value.startsWith('folder:'));
  if (existing.map(option => option.value).join('\u0000') === wanted.map(folder => 'folder:' + folder).join('\u0000')) return;
  for (const option of existing) option.remove();
  for (const folder of wanted) select.add(new Option('お気に入り：' + folder, 'folder:' + folder));
  select.value = [...select.options].some(option => option.value === selected) ? selected : 'all';
}
// Reactions are local first. Only the explicit share gesture writes to a library.
const reactionTypes=[['like','👍 いいね'],['wow','✨ すごい'],['fun','😆 たのしい'],['again','🎮 また遊びたい'],['support','📣 おうえん']];
// Retain old votes in records without counting them as a different reaction.
const legacyReactionKeys=['like','wow','fun','cute','cool','again'];
const storedReactionKeys=[...legacyReactionKeys,'support'];
const reactionId=/^[0-9a-f]{32}$/;
let reactionView=null;
const reactionWrites=new Set();
const reactionPrefix=id=>'game-portal.reactions.'+id+'.';
const collectionKey=id=>'game-portal.reaction-imports.'+id;
const reactionIdentityKey=id=>'game-portal.reaction-identity.'+id;
const reactionDeviceKey='game-portal.reaction-device-name';
const deviceField=$('#reactionDeviceName');
try{deviceField.value=localStorage.getItem(reactionDeviceKey)||'';}catch{}
deviceField.oninput=()=>{
  try{
    localStorage.setItem(reactionDeviceKey,deviceField.value.trim());
    queueExistingReactions();
    $('#reactionDeviceStatus').textContent='端末名を保存しました。書き出し時の名前を全履歴に適用します。';
  }catch{$('#reactionDeviceStatus').textContent='端末名を保存できません。空き容量を確認してください。';}
};
async function reactionActor(id){
  const actor=localStorage.getItem(reactionIdentityKey(id));
  if(actor!==null){
    if(!reactionId.test(actor))throw Error('リアクションの端末記録を確認してください。');
    return actor;
  }
  return library.gameId('reactions/'+id+'/'+await localState.saveDeviceId());
}
async function restoreReactionBackup(id,packet){
  validatePacket(packet,id);
  if(!packet.records.length)throw Error('記録がありません。');
  const actor=await reactionActor(id);
  if(localLibrary!==id||!root||activePlay||busy||reactionWrites.size)throw Error('一覧の読み込み完了後にやり直してください。');
  const prefix=reactionPrefix(id),identity=reactionIdentityKey(id),changes=[];
  if(actor!==packet.actor){
    if(localStorage.getItem(identity)!==null||Object.keys(localStorage).some(key=>key.startsWith(prefix)))
      throw Error('別の端末の記録があるため上書きしません。合計する場合は集計ファイルとして取り込んでください。');
    changes.push([identity,null,packet.actor]);
  }
  let updated=0;
  for(const record of packet.records){
    const key=prefix+record.gameId,raw=localStorage.getItem(key);
    let merged=record;
    if(raw!==null){
      const old=parseReaction(raw,{id,game:{id:record.gameId}}),previous=JSON.parse(raw);
      const counts=reactionCounts(record);
      if(storedReactionKeys.some(k=>previous.rev>record.rev?old[k]<counts[k]:old[k]>counts[k]))
        throw Error('回数が競合しています。両方の記録を保管してください。');
      merged=newerReaction(previous,record,{protectHistory:true});
      if(merged.rev===previous.rev&&(merged.history?.length||0)<=(previous.history?.length||0))continue;
    }
    changes.push([key,raw,reactionText({id,game:{id:record.gameId}},reactionCounts(merged),merged.rev,merged.history,merged.title)]);
    updated++;
  }
  const applied=[];
  try{
    for(const change of changes){
      const [key,before,after]=change;
      if(localStorage.getItem(key)!==before)throw Error('競合');
      localStorage.setItem(key,after);
      applied.push(change);
    }
  }catch{
    for(const [key,before,after] of applied.reverse()){
      if(localStorage.getItem(key)===after){
        if(before===null)localStorage.removeItem(key);else localStorage.setItem(key,before);
      }
    }
    throw Error('保存できません。ほかの画面を閉じ、空き容量を確認して再試行してください。');
  }
  for(const {node,game} of cardCache.values())showReactionStrip(node.querySelector('.react-open'),game);
  if(updated)queueExistingReactions();
  return updated;
}
$('#exportReactionFile').onclick=$('#backupReactions').onclick=async event=>{
  const id=localLibrary,exportAll=event.currentTarget.id==='exportReactionFile',status=exportAll?$('#exportReactionStatus'):$('#backupReactionsStatus');
  try{
    if(!root||!reactionId.test(id))throw Error('ゲームのフォルダーを選んでください。');
    const packet=await reactionPacket(id);
    if(localLibrary!==id||(!packet.records.length&&!(exportAll&&packet.plays?.length)))throw Error('この保存先に書き出せる記録がありません。');
    const data=JSON.stringify(packet);
    if(new Blob([data]).size>4000000)throw Error('記録が大きすぎます。');
    reactionDownload('reactions-'+packet.actor+'.json',data);
    status.textContent=packet.records.length+'作品分を書き出しました。'+(packet.plays?.length?' 起動履歴 '+packet.plays.length+'作品。':'');
  }catch(error){status.textContent=error.message;}
};
$('#restoreReactions').onchange=async event=>{
  const file=event.target.files[0],id=localLibrary,status=$('#backupReactionsStatus');
  event.target.value='';
  if(!file)return;
  try{
    if(!root||!reactionId.test(id))throw Error('元と同じゲームのフォルダーを選んでください。');
    if(file.size>4000000)throw Error('4MB以内の引き継ぎファイルを選んでください。');
    const packet=JSON.parse(await file.text());
    validatePacket(packet,id);
    if(!confirm('このPCの旧版で書き出したリアクションを引き継ぎますか？ 別のPCの集計には使わないでください。'))return;
    const count=await restoreReactionBackup(id,packet);
    status.textContent=count?count+'作品分を引き継ぎました。':'同じか新しい記録があるため、回数は変更しませんでした。';
  }catch(error){status.textContent=error instanceof SyntaxError?'引き継ぎ用JSONを選んでください。':error.message;}
};
function validatePacket(packet,id){
  if(packet?.deviceName!==undefined&&(typeof packet.deviceName!=='string'||packet.deviceName.length>32))throw Error('端末名を確認してください。');
  if(packet?.exportedAt!==undefined&&(!Number.isSafeInteger(packet.exportedAt)||packet.exportedAt<0||packet.exportedAt>253402268399999))throw Error('出力日時を確認してください。');
  if(packet?.type!=='portal-reactions-v1'||packet.libraryId!==id||typeof packet.actor!=='string'||!reactionId.test(packet.actor)||
     !Array.isArray(packet.records)||packet.records.length>5000)throw Error('同じ保存先のリアクションファイルを選んでください。');
  const seen=new Set();
  for(const record of packet.records){
    if(typeof record?.gameId!=='string'||!reactionId.test(record.gameId)||seen.has(record.gameId))throw Error('作品IDを確認してください。');
    seen.add(record.gameId);const remaining=parseReaction(JSON.stringify(record),{id,game:{id:record.gameId}});
    if(record.title!==undefined&&(typeof record.title!=='string'||record.title.length>512))throw Error('作品名を確認してください。');
    if(record.history===undefined)continue;
    if(!Array.isArray(record.history)||record.history.length>record.rev)throw Error('履歴件数を確認してください。');
    for(const entry of record.history){
      if(!Array.isArray(entry)||entry.length!==2)throw Error('履歴の形式を確認してください。');
      const [ms,key]=entry;
      if(!Number.isSafeInteger(ms)||ms<0||ms>253402268399999||
         !reactionTypes.some(([k])=>k===key)||--remaining[key]<0)throw Error('リアクションの日時・種類・回数を確認してください。');
    }
  }
}
function reactionCollection(id){
  const items=JSON.parse(localStorage.getItem(collectionKey(id))??'[]');
  if(!Array.isArray(items)||items.length>1024)throw Error('集計記録を確認してください。');
  for(const item of items)validatePacket(item,id);
  return items;
}
// Each history is a suffix ending at rev. Match by sequence, not timestamp:
// multiple presses can have the same millisecond even on one device.
function newerReaction(previous,next,{protectHistory=false}={}){
  if(!previous)return next;
  const [older,latest]=previous.rev<=next.rev?[previous,next]:[next,previous];
  const before=reactionCounts(older),after=reactionCounts(latest);
  const delta=latest.rev-older.rev;
  if(!delta&&storedReactionKeys.some(k=>before[k]!==after[k]))throw Error('同じ端末の記録が競合しています。');
  const left=older.history||[],right=latest.history||[];
  if(!left.length)return latest;
  if(delta>right.length){
    if(protectHistory&&latest===next)throw Error('履歴に空白があります。途中の記録から順に読み込んでください。');
    return latest;
  }
  const overlap=Math.min(left.length,right.length-delta);
  for(let i=1;i<=overlap;i++){
    const [time,type]=left[left.length-i],other=right[right.length-delta-i];
    if(time!==other[0]||type!==other[1])throw Error('日時の記録が競合しています。両方の記録を保管してください。');
  }
  if(delta){
    for(let i=right.length-delta;i<right.length;i++)before[right[i][1]]++;
    if(storedReactionKeys.some(k=>before[k]!==after[k]))throw Error('回数と履歴が一致しません。');
  }
  if(overlap===left.length)return latest;
  return {...latest,history:left.slice(0,left.length-overlap).concat(right)};
}
async function reactionPacket(id){
  const prefix=reactionPrefix(id),records=[];
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    if(!key?.startsWith(prefix))continue;
    const record=JSON.parse(localStorage.getItem(key));
    if(prefix+record.gameId!==key)throw Error('端末の記録を確認してください。');
    // Resolve titles from the receiving library, never export local filenames.
    const {title,...portable}=record;
    records.push(portable);
  }
  const packet={type:'portal-reactions-v1',libraryId:id,actor:await reactionActor(id),deviceName:deviceField.value.trim(),exportedAt:Date.now(),records};
  packet.plays=playSnapshot(id);
  validatePacket(packet,id);
  return packet;
}
async function collectReactions(id,files){
  if(!files.length||files.length>128||files.reduce((sum,f)=>sum+f.size,0)>4000000)throw Error('一度に128件、合計4MBまで選べます。');
  const packets=[];
  for(const file of files){
    const packet=JSON.parse(await file.text());
    validatePacket(packet,id);packets.push(packet);
  }
  const items=new Map();
  for(const packet of mergeReactionPackets([...reactionCollection(id),...packets])){
    const records=packet.records.map(record=>({schema:2,libraryId:id,gameId:record.gameId,rev:record.rev,counts:reactionCounts(record),history:record.history,title:record.title}));
    const item={type:'portal-reactions-v1',actor:packet.actor,libraryId:id,deviceName:packet.deviceName,exportedAt:packet.exportedAt,records};
    validatePacket(item,id);items.set(packet.actor,item);
  }
  if(items.size>1024||id!==localLibrary)throw Error('集計できません。');
  localStorage.setItem(collectionKey(id),JSON.stringify([...items.values()]));
}
function reactionDownload(name,body){
  const url=URL.createObjectURL(new Blob([body],{type:name.endsWith('.csv')?'text/csv;charset=utf-8':'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
$('#reactionExport').onclick=async()=>{
  const view=reactionView;if(!view||view.blocked)return;
  try{
    const packet=await reactionPacket(view.id);
    if(!packet.records.length)throw Error('empty');
    reactionDownload('reactions-'+packet.actor+'.json',JSON.stringify(packet));
    $('#reactionStatus').textContent='この端末の全作品分を書き出しました。USBや同期フォルダーで集計用PCへ渡せます。';
  }catch{$('#reactionStatus').textContent='書き出せる端末の記録を確認できません。';}
};
$('#reactionImport').onchange=async event=>{
  const view=reactionView,files=[...event.target.files];event.target.value='';
  if(!view||view.blocked||!files.length)return;
  try{
    await collectReactions(view.id,files);
    if(reactionView!==view)return;
    $('#reactionStatus').textContent='集計に反映しました。同じ端末の同じ反応は1件として数えます。';
    await refreshReactions(view);
  }catch{$('#reactionStatus').textContent='取り込めません。同じ保存先のファイル、記録の競合、端末の空き容量を確認してください。';}
};
// Fold each device's snapshots in revision order even when files arrive out of order.
function mergeReactionPackets(packets){
  const groups=new Map();
  for(const packet of packets){
    if(!groups.has(packet.actor))groups.set(packet.actor,{metadata:packet,games:new Map()});
    const group=groups.get(packet.actor);
    if((packet.exportedAt||0)>=(group.metadata.exportedAt||0))group.metadata=packet;
    for(const r of packet.records){
      if(!group.games.has(r.gameId))group.games.set(r.gameId,[]);
      group.games.get(r.gameId).push(r);
    }
  }
  return [...groups.values()].map(({metadata,games})=>{
    const records=[];
    for(const revisions of games.values()){
      revisions.sort((a,b)=>a.rev-b.rev||(b.history?.length||0)-(a.history?.length||0));
      records.push(revisions.reduce((prior,r)=>newerReaction(prior,r)));
    }
    return {...metadata,records};
  });
}
function reactionReport(packets,scope){
  packets=mergeReactionPackets(packets);
  const rows=new Map(),actors=new Set();
  for(const packet of packets){
    actors.add(packet.actor);
    for(const record of packet.records){
      if(!rows.has(record.gameId))rows.set(record.gameId,new Map());
      const byActor=rows.get(record.gameId);
      byActor.set(packet.actor,record);
    }
  }
  if(!rows.size&&!packets.some(p=>p.plays?.length))throw Error('リアクションの記録がありません。');
  const labels=reactionTypes.map(([,label])=>label);
  const empty=()=>Object.fromEntries(labels.map(label=>[label,0]));
  const report={対象:scope,保存先ID:packets[0].libraryId,集計日時UTC:new Date().toISOString(),履歴:[],時間別:[],日時不明:[],端末数:actors.size,総数:0,種類別:empty(),作品:[]};
  const devices=new Map();
  for(const packet of packets){
    const old=devices.get(packet.actor);
    if(old&&old.exportedAt>=(packet.exportedAt||0))continue;
    devices.set(packet.actor,{端末ID:packet.actor,端末名:packet.deviceName?.trim()||'PC-'+packet.actor.slice(0,8),
      exportedAt:packet.exportedAt||0,出力日時UTC:packet.exportedAt?new Date(packet.exportedAt).toISOString():null,合計:0,集計:empty()});
  }
  report.端末別=[...devices.values()];
  const hours=new Map(),labelByKey=new Map(reactionTypes);
  const names=new Map(games.map(game=>[game.id,game.title]));
  for(const [gameId,byActor] of rows){
    const counts=empty();
    let total=0;
    const title=names.get(gameId)||[...byActor.values()].find(r=>r.title)?.title||'一覧にない作品';
    for(const [actor,record] of byActor){
      const values=reactionCounts(record),unknown={...values};
      const device=devices.get(actor);
      const history=record.history||[];
      let seq=record.rev-history.length;
      for(const [ms,key] of history){
        const time=new Date(ms+9*3600000).toISOString().slice(0,23).replace('T',' ');
        const label=labelByKey.get(key);
        report.履歴.push({日時JST:time,端末ID:actor,端末名:device.端末名,作品ID:gameId,作品名:title,種類:label,増加数:1,作品内連番:++seq});
        unknown[key]--;
        const hour=time.slice(0,13)+':00',bucket=hour+gameId;
        if(!hours.has(bucket))hours.set(bucket,{時間JST:hour,作品ID:gameId,作品名:title,合計:0,集計:empty()});
        const group=hours.get(bucket);
        group.合計++;
        group.集計[label]++;
      }
      for(const [key,label] of reactionTypes)if(unknown[key])report.日時不明.push({端末ID:actor,端末名:device.端末名,作品ID:gameId,作品名:title,種類:label,回数:unknown[key]});
      for(const [key,label] of reactionTypes){
        device.合計+=values[key];
        device.集計[label]+=values[key];
        counts[label]+=values[key];
        report.種類別[label]+=values[key];
        total+=values[key];
      }
    }
    if(!Number.isSafeInteger(report.総数+total))throw Error('合計が大きすぎます。');
    report.総数+=total;
    report.作品.push({作品名:title,作品ID:gameId,合計:total,集計:counts});
  }
  report.履歴.sort((a,b)=>a.日時JST.localeCompare(b.日時JST));
  report.時間別=[...hours.values()].sort((a,b)=>a.時間JST.localeCompare(b.時間JST));
  report.作品.sort((a,b)=>b.合計-a.合計);
  return report;
}
function renderReactionReport(report){
  const table=document.createElement('table');
  const labels=Object.keys(report.種類別);
  const row=(cells,tag='td')=>{
    const tr=table.insertRow();
    for(const value of cells){
      const cell=document.createElement(tag);
      cell.textContent=typeof value==='number'?value.toLocaleString('ja-JP'):value;
      tr.append(cell);
    }
  };
  row(['作品名','合計',...labels],'th');
  row(['全作品',report.総数,...Object.values(report.種類別)],'th');
  for(const item of report.作品)row([item.作品名==='一覧にない作品'?item.作品名+' '+item.作品ID.slice(0,8):item.作品名,item.合計,...Object.values(item.集計)]);
  const details=document.createElement('details'),summary=document.createElement('summary');
  summary.textContent='時間別・作品別（日本時間）　履歴 '+report.履歴.length+' 回 ／ 日時不明 '+(report.総数-report.履歴.length)+' 回';
  details.append(summary);
  details.ontoggle=()=>{
    if(!details.open||details.children.length>1)return;
    const hourly=table.cloneNode(false);
    const add=cells=>{
      const tr=hourly.insertRow();
      for(const value of cells)tr.insertCell().textContent=value;
    };
    add(['日本時間','作品名','合計',...labels]);
    for(const item of report.時間別.slice(-100).reverse())add([item.時間JST,item.作品名,item.合計,...Object.values(item.集計)]);
    details.append('直近100行を表示。全件と1回ごとの明細は集計結果のJSONに保存されます。',hourly);
  };
  const pcs=document.createElement('details'),heading=document.createElement('summary'),list=table.cloneNode(false);
  heading.textContent='端末別の集計（'+report.端末数+'台）';
  const line=values=>{
    const tr=list.insertRow();
    for(const value of values)tr.insertCell().textContent=value;
  };
  line(['端末名','識別ID','合計',...labels]);
  for(const pc of report.端末別)line([pc.端末名,pc.端末ID.slice(0,8),pc.合計,...Object.values(pc.集計)]);
  pcs.append(heading,list);
  $('#reactionTable').replaceChildren(table,pcs,details);
  $('#reactionReportStatus').textContent=report.端末数+'端末・'+report.作品.length+'作品　合計 '+report.総数.toLocaleString('ja-JP')+' 回';
  const save=$('#saveReactionReport');
  save.hidden=false;
  save.onclick=()=>reactionDownload('reaction-totals.json',JSON.stringify(report,null,2));
}
function resetReactionReport(){
  $('#csvReport').hidden=true;$('#csvReport').onclick=null;$('#collectionStatus').textContent='';
  $('#reactionTable').replaceChildren();
  $('#reactionReportStatus').textContent='';
  $('#saveReactionReport').hidden=true;
  $('#saveReactionReport').onclick=null;
}
$('#settings').addEventListener('close',resetReactionReport);
$('#reactionFiles').onchange=async event=>{
  const input=event.target,files=[...input.files],id=localLibrary;
  input.value='';
  if(!files.length)return;
  resetReactionReport();
  input.disabled=true;
  try{
    if(!root||!reactionId.test(id))throw Error('ゲームのフォルダーを先に開いてください。');
    if(files.length>128||files.reduce((n,f)=>n+f.size,0)>16000000)throw Error('128ファイル・合計16MB以内で選択してください。');
    const packets=[];
    for(const file of files){
      const packet=JSON.parse(await file.text());
      validatePacket(packet,id);
      packets.push(packet);
    }
    if(id!==localLibrary||!$('#settings').open)return;
    eventReport(packets,id);
  }catch(error){
    $('#reactionReportStatus').textContent=error instanceof SyntaxError?'各PCで書き出したJSONを選んでください。':error.message;
  }finally{input.disabled=false;}
};
$('#reactionSummary').onclick=async()=>{
  const view=reactionView;
  if(!view||view.blocked)return;
  try{
    const own=await reactionPacket(view.id);
    const packets=[...reactionCollection(view.id),own];
    const report=reactionReport(packets,'この端末と取り込み済みの記録');
    reactionDownload('reaction-totals.json',JSON.stringify(report,null,2));
    $('#reactionStatus').textContent='作品名と合計を書き出しました。共有先だけの反応は含みません。';
  }catch{$('#reactionStatus').textContent='合計を書き出せません。集計ファイルを確認してください。';}
};
function applyTotals(view,records){
  const totals=Object.fromEntries(reactionTypes.map(([key])=>[key,0]));
  if(view.raw&&view.actor)records.set(view.actor,newerReaction(records.get(view.actor),JSON.parse(view.raw)));
  for(const record of records.values()){
    const values=reactionCounts(record);
    for(const [key] of reactionTypes)totals[key]+=values[key];
  }
  view.totals=totals;drawReactions(view);
}
function reactionCounts(record){
  if(record.schema===1&&Array.isArray(record.picks)&&record.picks.length<=legacyReactionKeys.length&&
     new Set(record.picks).size===record.picks.length&&record.picks.every(key=>legacyReactionKeys.includes(key)))
    return Object.fromEntries(storedReactionKeys.map(key=>[key,Number(record.picks.includes(key))]));
  const values=record.counts;
  if(record.schema===2&&values&&!Array.isArray(values)){
    const keys=Object.hasOwn(values,'support')?storedReactionKeys:legacyReactionKeys;
    if(Object.keys(values).length===keys.length&&keys.every(key=>Object.hasOwn(values,key)&&
       Number.isSafeInteger(values[key])&&values[key]>=0&&values[key]<=1e12))
      return Object.fromEntries(storedReactionKeys.map(key=>[key,values[key]??0]));
  }
  throw Error('リアクションの回数を確認してください。');
}
function parseReaction(raw,view){
  const record=JSON.parse(raw);
  if(!Number.isSafeInteger(record?.rev)||record.rev<1||record.libraryId!==view.id||record.gameId!==view.game.id)
    throw Error('リアクションの形式を確認してください。');
  return reactionCounts(record);
}
function reactionText(view,counts,rev=1,history,title){
  return JSON.stringify({schema:2,libraryId:view.id,gameId:view.game.id,rev,counts,history,title});
}
async function reactionDir(view,create){
  if(view.folder!==root||localLibrary!==view.id||syncPaused||await library.loadLibraryId(view.folder)!==view.id)throw Error('保存先を確認してください。');
  try{
    let dir=view.folder;
    for(const part of ['.gameportal','reactions',view.game.id])dir=await dir.getDirectoryHandle(part,{create});
    return dir;
  }catch(error){if(!create&&error.name==='NotFoundError')return null;throw error;}
}
async function readReactionFile(handle,view){
  const file=await handle.getFile();
  if(file.size>1024)throw Error('リアクションのサイズを確認してください。');
  const raw=await file.text();parseReaction(raw,view);return JSON.parse(raw);
}
function drawReactions(view){
  if(view!==reactionView)return;
  for(const button of $('#reactionChoices').children){
    button.firstChild.textContent=button.dataset.label;
    button.lastChild.textContent=String((view.totals||view.counts)[button.dataset.key]);
    button.disabled=view.blocked;
  }
  $('#reactionSend').disabled=view.blocked||!view.raw||reactionWrites.has(view.key)||!!view.folder?.nativeReadOnly;
}
async function refreshReactions(view){
  const attempt=++view.read;
  view.totals=null;drawReactions(view);
  const notice=$('#reactionStatus');
  const timer=setTimeout(()=>{
    if(view===reactionView&&view.read===attempt)notice.textContent='共有先を確認中です。端末・取り込み分のみ表示しています。';
  },8000);
  try{
    const records=new Map();
    for(const packet of reactionCollection(view.id)){
      const record=packet.records.find(r=>r.gameId===view.game.id);
      if(record)records.set(packet.actor,record);
    }
    view.actor=await reactionActor(view.id);
    if(view.read!==attempt||view!==reactionView)return;
    applyTotals(view,records);
    const dir=await reactionDir(view,false);
    let count=0;
    if(dir)for await(const entry of dir.values()){
      if(view!==reactionView||attempt!==view.read)return;
      if(++count>1024)throw Error('集計上限');
      if(entry.kind!=='file'||!/^([a-f0-9]{32})\.json$/.test(entry.name))continue;
      const actor=entry.name.slice(0,-5);records.set(actor,newerReaction(records.get(actor),await readReactionFile(entry,view)));
    }
    if(view!==reactionView||attempt!==view.read)return;
    applyTotals(view,records);
  }catch{
    if(view!==reactionView||attempt!==view.read)return;
    notice.textContent='集計の一部を確認できません。端末と取り込み済みの記録のみ表示します。';
  }finally{clearTimeout(timer);}
}
function showReactionStrip(button,game,counts){
  if(!button)return;
  if(game.identityConflict){
    button.disabled=true;
    button.textContent='作品IDが重複しています';
    button.title='作品を区別できないためリアクションは利用できません。';
    button.setAttribute('aria-label',button.title);
    return;
  }
  if(!counts)try{
    const raw=localStorage.getItem(reactionPrefix(localLibrary)+game.id);
    counts=raw?parseReaction(raw,{id:localLibrary,game}):{};
  }catch{counts=null;}
  const value=key=>counts?(counts[key]??0):'–';
  const details=reactionTypes.map(([key,label])=>label+' '+value(key)).join('、');
  button.title='この端末の回数：'+details;
  button.setAttribute('aria-label',game.title+'にリアクション。'+button.title);
  button.replaceChildren(...reactionTypes.map(([key,label])=>{
    const item=document.createElement('span');
    item.textContent=label.split(' ')[0]+' '+value(key);
    return item;
  }));
}
window.addEventListener('storage',event=>{
  if(!localLibrary||event.key&&!event.key.startsWith(reactionPrefix(localLibrary)))return;
  if(openedGame && (!event.key||event.key===reactionPrefix(localLibrary)+openedGame.id))
    showPlayReactions(openedGame);
  for(const {node,game} of cardCache.values()){
    if(!event.key||event.key===reactionPrefix(localLibrary)+game.id)
      showReactionStrip(node.querySelector('.react-open'),game);
  }
});
// Rebuild the queue from this profile on every connection, including pre-sync versions.
const reactionQueue=new Set(),freshVotes=new Set();
let reactionRetryTimer,reactionRetryAt=Infinity;
function queueExistingReactions(){
  if(!root||!reactionId.test(localLibrary))return;
  const prefix=reactionPrefix(localLibrary);
  try{
    for(const key of Object.keys(localStorage)){
      if(key.startsWith(prefix)&&reactionId.test(key.slice(prefix.length)))reactionQueue.add(key);
    }
    retryReactions();
  }catch{/* Storage access errors are reported by the reaction controls. */}
}
function retryReactions(delay=350){
  const at=Date.now()+delay;
  if(at>=reactionRetryAt)return;
  clearTimeout(reactionRetryTimer);
  reactionRetryAt=at;
  reactionRetryTimer=setTimeout(()=>{
    reactionRetryAt=Infinity;
    void flushPendingReactions();
  },delay);
}

// One importable snapshot per device. Keep the existing per-game counters for live totals.
async function saveReactionArchive(folder,id){
  const actor=await reactionActor(id);
  const name='reactions-'+actor+'.json';
  async function write(){
    const check=()=>{if(root!==folder||localLibrary!==id||folder.nativeReadOnly||syncPaused)throw Error('changed');};
    check();
    if(await library.loadLibraryId(folder)!==id)throw Error('library');
    check();
    const dir=await folder.getDirectoryHandle('リアクション記録',{create:true});
    const records=new Map();
    let previous;
    try{
      const file=await (await dir.getFileHandle(name)).getFile();
      if(file.size>4000000)throw Error('size');
      if(!file.size)throw new SyntaxError('empty');
      if(file.size){
        previous=JSON.parse(await file.text());
        validatePacket(previous,id);
        if(previous.actor!==actor)throw Error('device');
        for(const r of previous.records)records.set(r.gameId,r);
      }
    }catch(error){
      if(error instanceof SyntaxError){
        const broken=await (await dir.getFileHandle(name)).getFile();
        if(broken.size>4000000)throw error;
        const raw=await broken.text();
        if(raw){try{JSON.parse(raw);throw Error('changed');}catch(e){if(!(e instanceof SyntaxError))throw e;}}
        const verified=await eventBackup(id+actor);
        if(verified){
          previous=JSON.parse(verified);
          validatePacket(previous,id);
          if(previous.actor!==actor)throw error;
          for(const r of previous.records)records.set(r.gameId,r);
        }else if(raw)throw error;
        if(raw)await eventBackup('broken-'+id+actor,raw);
        previous=undefined;
      }else if(error.name!=='NotFoundError')throw error;
    }
    let deviceName=localStorage.getItem(reactionDeviceKey)?.trim();
    if(!deviceName&&folder.deviceName)deviceName=await folder.deviceName().catch(()=>'');
    deviceName=deviceName||previous?.deviceName||'PC-'+actor.slice(0,8);
    check();
    const versions=new Map();
    for(const game of games){
      if(game.identityConflict||!reactionId.test(game.id))continue;
      const raw=localStorage.getItem(reactionPrefix(id)+game.id);
      if(!raw)continue;
      // Isolate invalid PC records. Keep the last verified folder copy for that game.
      let record;
      try{
        const {rev,history}=JSON.parse(raw);
        record={schema:2,libraryId:id,gameId:game.id,rev,counts:parseReaction(raw,{id,game}),history,title:game.title?.slice(0,512)};
        validatePacket({type:'portal-reactions-v1',actor,libraryId:id,records:[record]},id);
      }catch{continue;}
      const {rev,counts}=record;
      const prior=records.get(game.id);
      if(prior){
        const old=reactionCounts(prior);
        if(prior.rev>rev||storedReactionKeys.some(k=>old[k]>counts[k]||prior.rev===rev&&old[k]!==counts[k]))continue;
        try{record=newerReaction(prior,record,{protectHistory:true});}catch{continue;}
      }
      records.set(game.id,record);
      versions.set(game.id,rev);
    }
    const packet={type:'portal-reactions-v1',actor,libraryId:id,deviceName,exportedAt:Date.now(),records:[...records.values()]};
    validatePacket(packet,id);
    if(!versions.size)return versions;
    const unchanged=previous?.deviceName===deviceName&&JSON.stringify(previous.records)===JSON.stringify(packet.records);
    const body=JSON.stringify(packet);
    if(new Blob([body]).size>4000000)throw Error('size');
    check();
    try{if(await eventBackup(id+actor,body)!==body)throw Error('backup');}catch{ /* Folder copy still works when IndexedDB is full. */ }
    check();
    if(unchanged)return versions;
    await library.writeFile(dir,name,body);
    if(await (await (await dir.getFileHandle(name)).getFile()).text()!==body)throw Error('mismatch');
    return versions;
  }
  return navigator.locks?navigator.locks.request('reaction-archive:'+id,write):write();
}

async function saveReactionCopy(view,raw){
  const {folder,id,key,game}=view;
  const counts=parseReaction(raw,view),rev=JSON.parse(raw).rev;
  const actor=await reactionActor(id),name=actor+'.json';
  const check=()=>{
    if(root!==folder||localLibrary!==id||syncPaused||folder.nativeReadOnly||
       game.identityConflict||localStorage.getItem(key)!==raw)throw Error('changed');
  };
  async function write(){
    check();
    const dir=await reactionDir(view,true);
    let prior;
    try{
      const handle=await dir.getFileHandle(name);
      // A failed first createWritable can leave an empty placeholder.
      if((await handle.getFile()).size)prior=await readReactionFile(handle,view);
    }catch(error){if(error.name!=='NotFoundError')throw error;}
    if(prior){
      const old=reactionCounts(prior);
      if(prior.rev>rev||storedReactionKeys.some(k=>old[k]>counts[k]))throw Error('newer');
      newerReaction(prior,{schema:2,rev,counts});
    }
    check();
    if(!prior||prior.rev!==rev){
      // The live totals index stays compact. Detailed histories belong in the archive.
      const shared=JSON.stringify({schema:2,libraryId:id,gameId:game.id,rev,counts});
      await library.writeFile(dir,name,shared);
      const saved=await readReactionFile(await dir.getFileHandle(name),view);
      if(JSON.stringify(saved)!==shared)throw Error('mismatch');
    }
    check();
    if(localStorage.getItem(key)===raw){reactionQueue.delete(key);freshVotes.delete(key);}else retryReactions();
  }
  if(navigator.locks)await navigator.locks.request('reaction-copy:'+key,write);
  else await write();
}

function copyNotice(view,ok){
  if(view.folder!==root||view.id!==localLibrary)return;
  const message=view.folder.nativeReadOnly?'このPCに保存済み。書き込み可能なゲームフォルダーに接続すると同期します。':'このPCに保存済み。ゲームフォルダーへの保存は再試行します。';
  if(reactionView?.key===view.key)
    $('#reactionStatus').textContent=ok?'この端末とゲームフォルダーに保存しました。':message;
  if(openedGame?.id!==view.game.id)return;
  const notice=$('#playReactionNotice');
  if(ok){
    if(notice.dataset.pending===view.key){
      notice.hidden=true;notice.replaceChildren();delete notice.dataset.pending;
    }
    return;
  }
  if(!notice.hidden)return;
  notice.dataset.pending=view.key;
  notice.hidden=false;
  notice.textContent=message;
  if(!view.folder.nativeReadOnly){
    const button=document.createElement('button');
    button.textContent='書き込みを許可して再試行';
    button.onclick=async()=>{
      if(view.folder!==root||localLibrary!==view.id)return;
      try{if(await requestFolderPermission(root,'readwrite')==='granted')retryReactions(0);}catch{}
    };
    notice.append(button);
  }
}

let reactionFlush;
async function flushPendingReactions(){
  if(reactionFlush){
    await reactionFlush;
    if(reactionFlush)return reactionFlush;
  }
  clearTimeout(reactionRetryTimer);
  reactionRetryAt=Infinity;
  reactionFlush=writePendingReactions();
  try{await reactionFlush;}finally{reactionFlush=null;showCopyHealth();}
}
async function writePendingReactions(){
  const folder=root,id=localLibrary;
  if(!folder||!reactionId.test(id))return;
  const prefix=reactionPrefix(id);
  const keys=[...reactionQueue].filter(key=>key.startsWith(prefix));
  if(!keys.length)return;
  const catalog=new Map(games.map(game=>[game.id,game]));
  if(!keys.some(key=>{const g=catalog.get(key.slice(prefix.length));return g&&!g.identityConflict;}))return;
  let versions;
  try{
    if(syncPaused||folder.nativeReadOnly||await folder.queryPermission({mode:'readwrite'})!=='granted')throw Error('permission');
    versions=await saveReactionArchive(folder,id);
  }catch{
    for(const game of [openedGame,reactionView?.game]){
      if(game&&keys.includes(prefix+game.id))copyNotice({id,folder,game,key:prefix+game.id},false);
    }
    if(folder===root&&localLibrary===id&&!folder.nativeReadOnly)retryReactions(15000);
    return;
  }
  let retry=false;
  for(const pending of keys){
    if(root!==folder||localLibrary!==id||syncPaused)return;
    const game=catalog.get(pending.slice(prefix.length));
    if(!game||game.identityConflict||!reactionId.test(game.id))continue;
    const key=reactionPrefix(id)+game.id,view={folder,id,key,game};
    if(reactionWrites.has(key)){retry=true;continue;}
    reactionWrites.add(key);
    try{
      const raw=localStorage.getItem(key);
      if(!raw){reactionQueue.delete(key);continue;}
      if(versions.get(game.id)!==JSON.parse(raw).rev)throw Error('changed');
      await saveReactionCopy(view,raw);
      copyNotice(view,true);
    }catch{
      retry=true;
      copyNotice(view,false);
    }finally{
      reactionWrites.delete(key);
      if(reactionView?.key===key)drawReactions(reactionView);
    }
  }
  if(retry&&folder===root&&localLibrary===id&&!folder.nativeReadOnly)retryReactions(15000);
}
window.addEventListener('online',()=>retryReactions());

function addReaction(view,type){
  if(view.game.identityConflict||view.id!==localLibrary||localStorage.getItem(view.key)!==view.raw)return false;
  const counts={...view.counts,[type]:view.counts[type]+1};
  const previous=view.raw?JSON.parse(view.raw):null;
  const history=previous?.history||[];
  history.push([Date.now(),type]);
  const raw=reactionText(view,counts,(previous?.rev||0)+1,history);
  parseReaction(raw,view);
  localStorage.setItem(view.key,raw);
  view.raw=raw;view.counts=counts;
  reactionQueue.add(view.key);
  freshVotes.add(view.key);
  retryReactions();
  showReactionStrip(cardCache.get(view.game.path)?.node.querySelector('.react-open'),view.game,counts);
  return true;
}

function showPlayReactions(game){
  const row=$('#playReactions'), notice=$('#playReactionNotice');
  const id=localLibrary, key=reactionPrefix(id)+game.id;
  delete notice.dataset.pending;
  row.hidden=!!game.identityConflict||!reactionId.test(id)||!reactionId.test(game.id);
  notice.hidden=true;
  if(row.hidden)return;
  const view={game,id,key};
  function read(){
    view.raw=localStorage.getItem(key);
    view.counts=view.raw===null?reactionCounts({schema:1,picks:[]}):parseReaction(view.raw,view);
  }
  function failed(){
    notice.hidden=false;
    notice.textContent='リアクションを保存できません。端末の記録と空き容量を確認してください。';
  }
  try{read();}catch{
    row.replaceChildren();
    notice.textContent='この端末のリアクションを読み込めません。';
    notice.hidden=false;
    const retry=document.createElement('button');
    retry.type='button';
    retry.className='secondary';
    retry.textContent='リアクションを再読み込み';
    retry.onclick=event=>{
      if(!notice.contains(retry)||notice.hidden||openedGame?.id!==game.id||localLibrary!==id||playerRequest)return;
      showPlayReactions(openedGame);
      if(!notice.hidden)notice.querySelector('button')?.focus({preventScroll:true});
      else if(event.detail && canExpandGame())$('#frame').focus({preventScroll:true});
      else row.querySelector('button')?.focus({preventScroll:true});
    };
    notice.append(retry);
    return;
  }
  // The list can retain an unavailable count after a transient storage
  // failure. Reuse the successful read without scanning other cards.
  const cached=cardCache.get(game.path);
  if(cached?.game.id===game.id)showReactionStrip(cached.node.querySelector('.react-open'),cached.game,view.counts);
  if(row.dataset.reactionKey===key && row.children.length===reactionTypes.length){
    for(const item of row.children)item.lastChild.textContent=String(view.counts[item.dataset.key]);
    return;
  }
  row.dataset.reactionKey=key;
  row.replaceChildren(...reactionTypes.map(([type,label])=>{
    const button=document.createElement('button'),count=document.createElement('strong');
    button.type='button';button.className='secondary';button.dataset.key=type;
    count.textContent=String(view.counts[type]);button.append(label+' ',count);
    button.onclick=event=>{
      if(openedGame?.id!==game.id||openedGame.identityConflict||row.hidden||localLibrary!==id||!row.contains(button))return;
      try{
        read();
        if(!addReaction(view,type))throw Error('changed');
        for(const item of row.children)item.lastChild.textContent=String(view.counts[item.dataset.key]);
        notice.hidden=true;
      }catch{failed();}
      if(!event.detail || playerRequest || !$('#player').open)return;
      // The loading iframe may be replaced. Restore input on the new frame
      // only if this click is still the user's most recent interaction.
      if(gameLoading && !gameLoading.cancelled && !$('#loadStage').hidden){
        gameLoading.focusRevision=interactionRevision;
      }else if(canExpandGame() && !guideExpanded()){
        $('#frame').focus({preventScroll:true});
      }
    };
    return button;
  }));
}
function openReactions(game){
  if(!game||game.identityConflict||busy||!root)return;
  const id=localLibrary,key=reactionPrefix(id)+game.id;
  const view=reactionView={game,folder:root,id,key,counts:reactionCounts({schema:1,picks:[]}),read:0,totals:null,blocked:!reactionId.test(id)||!reactionId.test(game.id)};
  const notice=$('#reactionStatus');
  $('#reactionGame').textContent=game.title;
  notice.textContent='押した回数はこの端末に保存されます。';
  try{
    view.raw=localStorage.getItem(key);
    if(view.raw!==null)view.counts=parseReaction(view.raw,view);
    if(view.blocked)notice.textContent='保存先の初期設定をクリエイター用で完了してください。';
    else if(view.raw!==null)notice.textContent='この端末の回数を読み込みました。';
  }catch{view.blocked=true;notice.textContent='端末の記録を読み取れないため、上書きを停止しました。';}
  $('#reactionChoices').replaceChildren(...reactionTypes.map(([type,label])=>{
    const button=document.createElement('button');
    button.type='button';button.className='secondary';button.dataset.key=type;button.dataset.label=label;
    button.append(document.createElement('span'),document.createElement('strong'));
    button.onclick=()=>{
      if(view.blocked||view!==reactionView)return;
      try{
        if(!addReaction(view,type)){notice.textContent='別の画面で変更されました。開き直してください。';return;}
        if(view.totals)view.totals[type]++;
        drawReactions(view);
        notice.textContent=label+' ＋1（この端末で'+view.counts[type]+'回）。ゲームフォルダーにも自動保存します。';
      }catch{notice.textContent='端末に保存できませんでした。空き容量を確認してください。';}
    };
    return button;
  }));
  drawReactions(view);
  $('#reactions').showModal();
  if(!view.blocked)void refreshReactions(view);
}

$('#reactionClose').onclick=()=>$('#reactions').close();
$('#reactions').onclose=()=>{if(!$('#reactions').open)reactionView=null;};
$('#reactionRefresh').onclick=()=>{if(reactionView&&!reactionView.blocked)void refreshReactions(reactionView);};
$('#reactionSend').onclick=async()=>{
  const view=reactionView;
  if(!view||view.blocked||reactionWrites.has(view.key)||view.folder.nativeReadOnly)return;
  const notice=$('#reactionStatus'),raw=view.raw;
  reactionWrites.add(view.key);drawReactions(view);
  notice.textContent='共有先に保存中…';
  try{
    if(await requestFolderPermission(view.folder,'readwrite')!=='granted')throw Error('permission');
    const versions=await saveReactionArchive(view.folder,view.id);
    if(versions.get(view.game.id)!==JSON.parse(raw).rev)throw Error('changed');
    await saveReactionCopy(view,raw);
    if(view===reactionView){
      notice.textContent=view.raw===raw?'この端末と共有先に保存しました。':'最新の変更はこの端末だけに保存されています。';
      void refreshReactions(view);
    }
  }catch{
    if(view===reactionView)notice.textContent='共有先への保存を確認できません。端末の記録は残っています。接続と書き込み許可を確認し、再度保存してください。';
  }finally{reactionWrites.delete(view.key);if(reactionView)drawReactions(reactionView);}
};

function updateFavoriteButton(button,game){const selected=gameViews.get(game.id)?.favorite===true;button.textContent=selected?'★ お気に入り':'☆ お気に入り';button.setAttribute('aria-pressed',String(selected));button.setAttribute('aria-label',game.title+(selected?'のお気に入りを解除':'をお気に入りに追加'));button.disabled=busy||!viewPreferencesReady||!localLibrary||!game.id||button.dataset.saving==='true'||favoriteWrites.has(localLibrary+':'+game.id);}
function toggleFavorite(button,game){
 const libraryId=localLibrary,key=libraryId+':'+game.id;
 if(!libraryId||button.dataset.saving==='true'||favoriteWrites.has(key))return;
 const current=games.find(g=>g.id===game.id&&g.path===game.path);if(!current)return;
 const restoreFocus=document.activeElement===button,focusRevision=++interactionRevision;
 favoriteWrites.add(key);button.dataset.saving='true';button.disabled=true;
 void changeGameView(current,{favorite:!gameViews.get(game.id)?.favorite},libraryId).catch(viewPreferenceError).finally(()=>{
  favoriteWrites.delete(key);delete button.dataset.saving;updateFavoriteButton(button,current);
  let replacement=null;
  if(localLibrary===libraryId){
   const buttons=[...document.querySelectorAll('.favorite-button')].filter(node=>node.dataset.gameId===game.id);
   for(const node of buttons){const latest=games.find(g=>g.id===game.id&&g.path===node.dataset.gamePath);if(latest)updateFavoriteButton(node,latest);}
   replacement=buttons.find(node=>node.dataset.gamePath===game.path)||null;
  }
  if(restoreFocus&&localLibrary===libraryId&&focusRevision===interactionRevision&&document.activeElement===document.body)(replacement||$('#libraryView')).focus({preventScroll:true});
 });
}
if(launcherEdition==='player'){
  // Keep quick views beside search; reuse the existing inputs and handlers.
  const filters=$('#filters'), details=$('#filterDetails');
  const extras=document.createElement('div');
  extras.className='player-library-options';
  extras.append($('#cardSize').closest('label'),$('#randomGame').parentElement);
  details.querySelector('summary').firstChild.textContent='もっと探す ';
  details.querySelector('summary').after(extras);
  filters.prepend($('#libraryViewTools'));
  $('#libraryView').parentElement.firstChild.textContent='表示 ';
  $('#libraryView').options[0].textContent='すべてのゲーム';
  $('#settingsTitle').after($('#appVersion'));
}
try{const size=localStorage.getItem('game-portal.card-size');if(['normal','compact','large'].includes(size))$('#cardSize').value=size;}catch{}
$('#cardSize').onchange=()=>{const size=$('#cardSize').value;$('#games').dataset.size=size;requestAnimationFrame(fitCardTags);try{localStorage.setItem('game-portal.card-size',size);}catch{status('表示サイズはこの画面に適用しました。このPCへの記憶はできませんでした。');}};
document.addEventListener('keydown',event=>{
  if(event.key!=='/'||event.repeat||event.isComposing||event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||
     document.querySelector('dialog[open]')||event.target.closest?.('input,textarea,select,[contenteditable]')||
     !$('#search').getClientRects().length||$('#search').disabled)return;
  event.preventDefault();
  $('#search').focus();
  $('#search').select();
});
$('#libraryView').onchange=()=>{syncViewSort();renderLimit=cardBatch;render().catch(e=>reportError(e));};
window.addEventListener('focus',()=>{if(root&&!busy&&!$('#player').open){viewsLibrary=null;void render().catch(e=>reportError(e));}});
function showLocalSave(state,message){$('#playSaveStatus').hidden=false;$('#playSaveStatus').dataset.state=state;$('#playSaveText').textContent=message;$('#retryLocalSave').hidden=state!=='failed';$('#forceClosePlayer').hidden=state!=='failed';}
$('#retryLocalSave').onclick = () => action(async () => {
  if (!await saveBeforeLeavingPlayer()) return 'セーブを確認できませんでした。ゲームを開いたまま再試行してください。';
  showLocalSave('saved','このPCに保存済み');
  $('#playerStatus').textContent = '';
  return 'このPCにセーブを保存しました。';
});
function archiveProgress(report){
  let last=-Infinity;
  return (bytes,total,count,files)=>{
    const now=performance.now();
    if(count!==files && now-last<250)return;
    last=now;
    const percent=count===files ? 100 : total ? Math.min(99,Math.floor(100*bytes/total)) : 0;
    report(percent+'%・'+usageSize(bytes)+' / '+usageSize(total)+'・'+count+' / '+files+'ファイル',percent);
  };
}
function loadingStage(task,name,active=true){
 if(gameLoading!==task||task.cancelled)return;task.stages||=new Set();active?task.stages.add(name):task.stages.delete(name);
 const stage=$('#loadStage');stage.hidden=!task.stages.size;$('#loadDetail').textContent=[...task.stages].join('・')+(task.zipProgress?'：'+task.zipProgress:'');
 if(task.zipProgress||task.html){
   const bar=task.progressBar ||= document.createElement('progress');
   bar.max=100;
   if(task.zipProgress)bar.value=task.zipPercent;
   else if(Number.isFinite(task.htmlPercent)){
     bar.value=task.htmlPercent;
     $('#loadDetail').append('：'+task.htmlPercent+'%');
   }else bar.removeAttribute('value');
   bar.setAttribute('aria-label',task.zipProgress?'ZIPの展開':task.htmlPercent!=null?'HTMLファイルの読み込み':'ゲームの起動');
   $('#loadDetail').append(bar);
 }
}

async function readHtmlEntry(file,task,signal,pulse){
  signal.throwIfAborted();
  if(!(file instanceof Blob)||typeof FileReader==='undefined')return file.arrayBuffer();
  const reader=new FileReader();
  const abort=()=>reader.abort();
  signal.addEventListener('abort',abort,{once:true});
  try{
    return await new Promise((resolve,reject)=>{
      reader.onerror=()=>reject(reader.error);
      reader.onabort=()=>reject(signal.reason);
      reader.onload=()=>resolve(reader.result);
      reader.onprogress=event=>{
        if(signal.aborted||!event.lengthComputable||!event.total)return;
        pulse();
        const percent=Math.floor(event.loaded/event.total*100);
        if(task.htmlPercent===percent)return;
        task.htmlPercent=percent;
        loadingStage(task,'HTMLを読み込み中');
      };
      reader.readAsArrayBuffer(file);
    });
  }finally{
    signal.removeEventListener('abort',abort);
    task.htmlPercent=null;
  }
}
let catalogueFilterGames=null,catalogueDataGames=null,catalogueFilterKey='',catalogueTags=[],catalogueTagCounts=new Map(),knownTagsGames=null,tagLimit=120;
const tagCategoryByName=new Map(tagPresets.map(tag=>[tag.name,tag.category]));
function renderKnownTags(){
 if(knownTagsGames===games)return;
 const fragment=document.createDocumentFragment();
 for(const tag of [...new Set(games.flatMap(game=>game.tags))].sort((a,b)=>appCollator.compare(a,b))){const option=document.createElement('option');option.value=tag;fragment.append(option);}
 $('#knownTags').replaceChildren(fragment);knownTagsGames=games;
}
function renderCatalogueFilters(){
 if(catalogueFilterGames!==games){
  // A peer can remove the final use of an active tag while the filter panel is closed.
  for(const tag of selectedTags){
    if(!games.some(game=>game.tags.includes(tag)))selectedTags.delete(tag);
  }
  catalogueFilterGames=games;catalogueDataGames=null;catalogueFilterKey='';
  $('#tagFilterArea').hidden=!games.some(game=>game.tags.length);
  if(!$('#filterDetails').open){$('#tagFilters').replaceChildren();$('#tagMore').hidden=true;}
  const selectedEnvironment=$('#environmentFilter').value;if(selectedEnvironment&&!games.some(game=>game.developmentEnvironment===selectedEnvironment))$('#environmentFilter').value='';
  knownTagsGames=null;$('#knownTags').replaceChildren();if($('#edit').open)renderKnownTags();
 }
 if(!$('#filterDetails').open)return;
 if(catalogueDataGames!==games){
  catalogueTags=[...new Set(games.flatMap(game=>game.tags))].sort((a,b)=>appCollator.compare(a,b));catalogueTagCounts=new Map();
  for(const game of games)for(const tag of game.tags)catalogueTagCounts.set(tag,(catalogueTagCounts.get(tag)||0)+1);
  const environment=$('#environmentFilter').value;$('#environmentFilter').replaceChildren(new Option('すべての開発環境',''));
  for(const name of [...new Set(games.map(game=>game.developmentEnvironment).filter(Boolean))].sort((a,b)=>appCollator.compare(a,b)))$('#environmentFilter').append(new Option(name,name));
  $('#environmentFilter').value=[...$('#environmentFilter').options].some(option=>option.value===environment)?environment:'';
  $('#tagFilterArea').hidden=!catalogueTags.length;
  const category=$('#tagCategory').value;$('#tagCategory').replaceChildren(new Option('すべての分類',''));
  for(const name of [...new Set(tagPresets.map(tag=>tag.category)),'マイタグ'])$('#tagCategory').append(new Option(name,name));$('#tagCategory').value=category;
  catalogueDataGames=games;
 }
 // Only open filters aggregate and construct candidates. Search itself still
 // examines every game and tag, including candidates beyond the visible page.
 const key=JSON.stringify([$('#tagSearch').value,$('#tagCategory').value,[...selectedTags],tagLimit]);
 if(catalogueFilterKey===key)return;
 const category=$('#tagCategory').value,query=$('#tagSearch').value.normalize('NFKC').toLocaleLowerCase();
 const previousTags=new Map([...$('#tagFilters').children].map(button=>[button.getAttribute('aria-label'),button])),visibleTags=[];let matching=0;
 for(const tag of catalogueTags){
  if(query&&!tag.normalize('NFKC').toLocaleLowerCase().includes(query)||category&&(tagCategoryByName.get(tag)||'マイタグ')!==category)continue;
  if(++matching>tagLimit)continue;
  const button=previousTags.get(tag)||document.createElement('button');button.type='button';button.className='tag'+(selectedTags.has(tag)?' active':'');button.textContent=tag+' '+catalogueTagCounts.get(tag);button.setAttribute('aria-label',tag);button.setAttribute('aria-pressed',String(selectedTags.has(tag)));
  button.onclick=()=>{selectedTags.has(tag)?selectedTags.delete(tag):selectedTags.add(tag);render().catch(error=>reportError(error));};visibleTags.push(button);
 }
 const wanted=new Set(visibleTags);for(const button of [...$('#tagFilters').children])if(!wanted.has(button))button.remove();
 visibleTags.forEach((button,index)=>{const current=$('#tagFilters').children[index];if(current!==button)$('#tagFilters').insertBefore(button,current||null);});
 $('#tagFilterSummary').textContent=`${catalogueTags.length}タグ中 ${matching}件`+(matching>tagLimit?`・先頭${tagLimit}件を表示`:'');$('#tagMore').hidden=matching<=tagLimit;
 catalogueFilterKey=key;
}
$('#filterDetails').addEventListener('toggle',()=>{if($('#filterDetails').open)render().catch(error=>reportError(error));});
$('#tagMore').onclick=()=>{tagLimit+=120;render().catch(error=>reportError(error));};
function showCardImage(cover,src){
  const img=document.createElement('img');img.loading='lazy';img.decoding='async';img.alt='';img.src=src;cover.replaceChildren(img);
}
function coverKey(game){
  return JSON.stringify([localLibrary,game.id,game.path,game.contentRevision,game.entry,game.title]);
}
function defaultCover(game,cover){
  const key=coverKey(game);
  const hue=Array.from(game.title).reduce((n,c)=>(n*31+c.codePointAt(0))%360,200);
  cover.style.setProperty('--sky',String(hue));
  cover.style.background='radial-gradient(circle at 75% 33%,#fff9ce 0 8%,transparent 8.5%),linear-gradient(155deg,hsl('+hue+',70%,26%),hsl('+(hue+34)+',75%,57%) 72%,#ffb789)';
  const label=document.createElement('span');
  label.textContent=Array.from(game.title).length>14?Array.from(game.title).slice(0,13).join('')+'…':game.title;
  label.className='cover-name';
  cover.replaceChildren(label);
  if(game.kind==='exe'||!localLibrary)return;
  localState.autoCover(key).then(data=>{
    if(data&&cover.firstChild===label&&coverKey(game)===key)showCardImage(cover,data);
  }).catch(()=>{});
}
async function makeCover(session,game,failed){
  if(game.thumbnail||!localLibrary)return;
  const key=coverKey(game);
  const playerAtStart=stopGame;
  const current=()=>activePlay===session&&playerAtStart&&stopGame===playerAtStart&&!failed()&&!playerRequest&&!closingPlayer&&
    !session.game.thumbnail&&coverKey(session.game)===key&&document.visibilityState==='visible';
  try{
    if(await localState.autoCover(key))return;
    for(const wait of [2500,3500,6000,10000,15000]){
      await new Promise(done=>setTimeout(done,wait));
      if(!current())return;
      let data;
      try{data=await playerAtStart.capture(true);}
      catch{if(!current())return;continue;}
      if(!current()||typeof data!=='string'||data.length>120000||!data.startsWith('data:image/webp;base64,'))return;
      const img=new Image();img.src=data;await img.decode();
      if(!current()||img.naturalWidth!==384||img.naturalHeight!==216)return;
      const canvas=document.createElement('canvas');canvas.width=384;canvas.height=216;
      const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,384,216);
      const pixels=ctx.getImageData(0,0,384,216).data;
      let varied=0;
      for(let i=0;i<pixels.length;i+=16){
        if(pixels[i+3]>100&&Math.abs(pixels[i]-pixels[0])+Math.abs(pixels[i+1]-pixels[1])+Math.abs(pixels[i+2]-pixels[2])>55)varied++;
      }
      if(varied<1200)continue;
      const src=data;
      if(!current()||src.length>120000||!src.startsWith('data:image/webp;base64,'))return;
      const cached=cardCache.get(game.path);
      if(cached&&!cached.game.thumbnail&&coverKey(cached.game)===key)showCardImage(cached.cover,src);
      await localState.autoCover(key,src);
      return;
    }
  }catch{} // A missing canvas or unavailable cache must not interrupt play.
}
async function loadCardThumbnails(jobs,folder,controller){
  if (!jobs.length) return;
  // Read visible covers before the rest of a long, scrolled catalogue.
  const visible = [], deferred = [];
  for (const job of jobs) {
    const bounds = job.cover.getBoundingClientRect();
    (bounds.bottom > 0 && bounds.top < innerHeight ? visible : deferred).push(job);
  }
  for(const {game,cover} of [...visible,...deferred]){
    if (controller.signal.aborted) return;
    if ($('#player').open) {
      await new Promise(resolve=>{
        const resume=()=>{
          controller.signal.removeEventListener('abort',resume);
          $('#player').removeEventListener('close',resume);
          resolve();
        };
        controller.signal.addEventListener('abort',resume,{once:true});
        $('#player').addEventListener('close',resume,{once:true});
      });
    }
    if(controller.signal.aborted||root!==folder)return;
    // Legacy image files can live on an unavailable NAS. Keep the cards
    // usable during the wait, and stop the queue if the storage stalls.
    const timeout=setTimeout(()=>controller.abort(uiError('サムネイルの読み込みが応答しません。','TimeoutError')),8000);
    try{
      const path=`.gameportal/thumbnails/${game.id}.webp`;
      const file=await readTasks.readWithSignal(()=>library.getFile(folder,path,{signal:controller.signal}),controller.signal);
      if(controller.signal.aborted||root!==folder)return;
      if(file.size<=2*1024*1024){
        const url=URL.createObjectURL(file);imageURLs.push(url);showCardImage(cover,url);
      }
    }catch{/* Keep the placeholder and retry on a later render. */}
    finally{clearTimeout(timeout);}
  }
}
let recordedVersions=[];
function recordVersionsForDiagnostics(){
  recordedVersions=[...new Set(games.map(game=>game.savedWithVersion).filter(Boolean))].sort();
}
async function render() {
  recordVersionsForDiagnostics();
  const revision = ++renderRevision, folder = root,viewLibrary=localLibrary;
  renderReadAbort?.abort();const thumbnailRead=new AbortController();renderReadAbort=thumbnailRead;
  if(viewsLibrary!==localLibrary){
    const noticeRevision=viewPreferenceNoticeRevision;
    let values=[],loadError=null;try{values=await localState.loadGameViews(localLibrary);}catch(error){loadError=error;}
    if(revision!==renderRevision||root!==folder||localLibrary!==viewLibrary)return;
    viewPreferencesReady=!loadError;if(loadError)viewPreferenceError(loadError,true);else if(noticeRevision===viewPreferenceNoticeRevision)$('#viewPreferenceNotice').hidden=true;
    gameViews=new Map(values.map(v=>[v.id,v]));viewsLibrary=localLibrary;
  }
  $('#libraryViewTools').hidden=!root;$('#games').dataset.size=$('#cardSize').value;
  const manual=$('#sortGames option[value=manual]');
  if(folderOrder()&&(manual.hidden||sortLibrary!==localLibrary)){
    $('#sortGames').value='manual';
    sortBeforeRecent='manual';
  }else if(!folderOrder()&&$('#sortGames').value==='manual')$('#sortGames').value='name-asc';
  manual.hidden=!folderOrder();
  if(viewPreferencesReady && sortLibrary!==localLibrary){
    sortLibrary=localLibrary;
    if(!folderOrder() && $('#sortGames').value==='name-asc' && games.some(game=>gameViews.get(game.id)?.pinned))$('#sortGames').value='pinned';
  }
  syncViewSort();
  renderCatalogueFilters();
  const keyword = $('#search').value.trim().toLocaleLowerCase();
  let matches;
  try{matches=await searchTools.searchGamesAsync(games,{query:keyword,scope:$('#searchScope').value,kind:$('#kindFilter').value,environment:$('#environmentFilter').value,tags:selectedTags,tagMatch:$('#tagMatch').value,sort:$('#sortGames').value==='manual'?'name-asc':$('#sortGames').value},{signal:thumbnailRead.signal});}
  catch(error){if(thumbnailRead.signal.aborted)return;throw error;}
  if(thumbnailRead.signal.aborted||revision!==renderRevision||root!==folder||localLibrary!==viewLibrary)return;
  renderFavoriteFolders();
  $('#libraryView').disabled=!viewPreferencesReady;const view=viewPreferencesReady?$('#libraryView').value:'all';$('#sortGames').disabled=view==='recent';$('#sortGames option[value=played]').hidden=view!=='recent';
  if(view==='unplayed')matches=matches.filter(g=>!gameViews.get(g.id)?.playCount);
  if(view==='favorites')matches=matches.filter(g=>gameViews.get(g.id)?.favorite);
  if (view.startsWith('folder:')) matches = matches.filter(game => {
    const preference = gameViews.get(game.id);
    return preference?.favorite && preference.folder === view.slice(7);
  });
  if($('#sortGames').value==='manual')applyFolderOrder(matches);
  if ($('#sortGames').value === 'pinned') {
    matches.sort((a,b) => Number(!!gameViews.get(b.id)?.pinned) - Number(!!gameViews.get(a.id)?.pinned));
  }
  if(view==='recent')matches=matches.filter(g=>gameViews.get(g.id)?.lastPlayed>0).sort((a,b)=>gameViews.get(b.id).lastPlayed-gameViews.get(a.id).lastPlayed||a.title.localeCompare(b.title,'ja')).slice(0,30);
  const playable=matches.filter(game=>!game.settingsError&&game.kind!=='exe');
  const random=$('#randomGame');random.hidden=!playable.length;
  random.onclick=()=>{
    if(root!==folder||localLibrary!==viewLibrary||!playable.length)return;
    const selected=playable[Math.floor(Math.random()*playable.length)];
    const current=games.find(game=>game.id===selected.id&&game.path===selected.path&&!game.settingsError);
    if(current)return action(()=>playGame(current),false,true);
  };
  $('#count').textContent = String(matches.length); $('#emptyState').hidden = matches.length > 0;
  $('#loadMore').hidden=matches.length<=renderLimit;$('#loadMore').textContent=`さらに表示（残り${Math.max(0,matches.length-renderLimit)}件）`;
  const visibleCards=[],thumbnailJobs=[];
  $('#clearFilters').hidden = !keyword && !selectedTags.size && !$('#tagSearch').value && !$('#tagCategory').value && !$('#kindFilter').value && !$('#environmentFilter').value && $('#searchScope').value==='all' && $('#tagMatch').value==='all' && $('#sortGames').value===defaultGameSort() && $('#libraryView').value==='all';
  $('#searchSummary').textContent=`${games.length}件中 ${matches.length}件を表示`+(matches.length>renderLimit?`・先頭${renderLimit}件（続きは「さらに表示」）`:'')+(selectedTags.size?`・選択タグ ${selectedTags.size}件（${$('#tagMatch').value==='any'?'いずれか一致':'すべて一致'}）`:'');
  $('#count').setAttribute('aria-label',matches.length+'件');
  renderActiveFilters();
  updateEmptyState();
  $('#emptyReset').hidden=!root||!games.length||matches.length>0;
  for (const game of matches.slice(0,renderLimit)) {
    const cached=cardCache.get(game.path);
    if(cached&&syncTools.sameCardView(cached.viewKey,game)){cached.game=game;cardCache.delete(game.path);cardCache.set(game.path,cached);const favorite=cached.node.querySelector('.favorite-button');if(favorite)updateFavoriteButton(favorite,game);if(game.thumbnail===true&&!cached.cover.firstElementChild)thumbnailJobs.push({game,cover:cached.cover});visibleCards.push(cached.node);continue;}
    const article = document.createElement('article'); article.className = 'card';
    const cover = document.createElement('div'); cover.className = 'cover'; cover.textContent = '▶\uFE0E';
    if (typeof game.thumbnail === 'string') showCardImage(cover,game.thumbnail);
    else if(game.thumbnail===true)thumbnailJobs.push({game,cover});
    else defaultCover(game,cover);
    const body = document.createElement('div'); body.className = 'cardbody';
    const title = document.createElement('h2'); title.textContent = game.title;
    const type = document.createElement('p'); type.className = 'type'; type.textContent = game.developmentEnvironment || (game.kind === 'pyxapp' ? 'Pyxel' : game.kind === 'exe' ? 'Windowsゲーム' : 'Webゲーム');
    const tags = document.createElement('div'); tags.className = 'tags';
    for(const tag of game.tags)tags.append(gameTagButton(tag));tags.hidden=!game.tags.length;
    const playCurrent=(event)=>{
      const current=games.find(item=>item.path===game.path&&item.id===game.id);
      if(!current)return;
      const direct=event?.isTrusted && (event.currentTarget===open || event.currentTarget===thumb)
        && current.kind==='exe' && game.kind==='exe' && nativeBridge && !/Mac/i.test(navigator.platform);
      return action(async()=>{
        await playGame(current);
        if (direct && openedGame===current && !current.settingsError && !syncPaused &&
            !playerRequest && $('#player').open && !closingPlayer) await launchOpenedNative();
      },false,true);
    };
    if(game.tags.length){const more=document.createElement('button');more.type='button';more.className='tag game-tags-more';more.textContent='＋'+game.tags.length;more.setAttribute('aria-label','すべてのタグをゲーム情報で見る');more.onclick=playCurrent;tags.append(more);}
    const open=document.createElement('a');open.href='#player';open.className='game-title-link';const titleText=document.createElement('span');titleText.className='game-title-text';titleText.textContent=game.title;open.append(titleText);open.onclick=event=>{event.preventDefault();playCurrent(event);};title.replaceChildren(open);
    const thumb=document.createElement('a');thumb.href='#player';thumb.className='game-thumb-link';thumb.tabIndex=-1;thumb.setAttribute('aria-label',game.title+'の画面を開く');thumb.onclick=open.onclick;thumb.append(cover);
    const favorite=document.createElement('button');favorite.type='button';favorite.className='secondary favorite-button';favorite.dataset.gameId=game.id||'';favorite.dataset.gamePath=game.path;updateFavoriteButton(favorite,game);favorite.onclick=event=>{event.stopPropagation();toggleFavorite(favorite,game);};
    if (launcherEdition === 'player') body.append(type);
    else {
      const formats = document.createElement('div');
      formats.className = 'game-formats';
      formats.append(gameFormatBadge(game),type);
      body.append(formats);
    }
    body.append(title,tags);
    if(game.description){const summary=document.createElement('p');summary.className='game-summary';summary.textContent=game.description.slice(0,100)+(game.description.length>100?'…':'');body.append(summary);}
    if(game.settingsError){const warning=document.createElement('p');warning.className='hint';warning.textContent='設定の確認が必要です：'+game.settingsError;body.append(warning);}
    const actions=document.createElement('div');actions.className='card-reactions';
    const react=document.createElement('button');react.type='button';react.className='secondary react-open';
    showReactionStrip(react,game);
    react.onclick=()=>openReactions(games.find(g=>g.id===game.id&&g.path===game.path));
    const materials=document.createElement('button');
    materials.type='button';materials.className='secondary card-materials';
    materials.textContent='📄 資料';
    materials.setAttribute('aria-label',game.title+'の資料');
    materials.setAttribute('aria-haspopup','dialog');
    materials.onclick=()=>{
      if(busy)return;
      const current=games.find(g=>g.id===game.id&&g.path===game.path);
      if(!current||current.identityConflict){status('作品の識別情報を確認できません。一覧を更新してください。');return;}
      openAttachments(current);
    };
    actions.append(favorite,react,materials);body.append(actions);
    article.onclick=event=>{if(!event.target.closest('a,button,input,select,textarea'))open.onclick(event);};
    article.append(thumb,body);cardCache.set(game.path,{game,viewKey:syncTools.cardViewKey(game),node:article,cover});visibleCards.push(article);
  }
  if(revision!==renderRevision)return;
  const wanted=new Set(visibleCards);for(const card of [...$('#games').children])if(!wanted.has(card))card.remove();
  visibleCards.forEach((card,index)=>{const current=$('#games').children[index];if(current!==card)$('#games').insertBefore(card,current||null);});fitCardTags();
  const paths=new Set(games.map(game=>game.path));for(const path of cardCache.keys())if(!paths.has(path))cardCache.delete(path);
  const offscreen=[...cardCache].filter(([,cached])=>!wanted.has(cached.node)&&!cached.node.contains(document.activeElement));
  for(const [path]of offscreen.slice(0,Math.max(0,offscreen.length-cardBatch)))cardCache.delete(path);
  const retained=new Set([...cardCache.values()].flatMap(({node})=>[...node.querySelectorAll('img')].map(img=>img.src)));
  imageURLs=imageURLs.filter(url=>{if(retained.has(url))return true;URL.revokeObjectURL(url);return false;});
  void loadCardThumbnails(thumbnailJobs,folder,thumbnailRead);
}
function editGame(game) {
  if (!editingEnabled || game.settingsError) return;
  importedInformationThumbnail=undefined;informationImageRevision=0;$('#gameInformationNotice').textContent='';
  autoEnvironmentTag=game.tags.includes(game.developmentEnvironment)?game.developmentEnvironment:'';
  $('#newTag').value='';$('#newTagStatus').textContent='';
  showGameFormat($('#editHeading'),game);
  editing = game; $('#editEnvironment').value = game.developmentEnvironment; $('#editSettingsPath').textContent = game.path + '.gameportal.json'; $('#editTitle').value = game.title; $('#editTags').value = game.tags.join(', '); $('#editImage').value = ''; $('#clearImage').checked = false; renderTagChoices(); $('#edit').showModal();
  $('#editNoSave').checked=game.noSave===true;
  $('#noSaveField').hidden=game.kind==='exe'||game.kind==='pyxapp';
  $('#editAuthor').value=game.author || '';$('#editGroup').value=game.group || '';
  $('#editDescription').value=game.description || '';$('#editInstructions').value=game.instructions || '';
  updateFormCounters();
  $('#postEditNotice').hidden=true;
  $('#editHeading').textContent='ゲームを編集';$('#cancelEdit').textContent='キャンセル';
  $('#editTarget').textContent=game.title;$('#editTarget').title=game.title;
  editImageRevision++;$('#editImagePreview').hidden=typeof game.thumbnail!=='string';if(typeof game.thumbnail==='string')$('#editImagePreview').src=game.thumbnail;else $('#editImagePreview').removeAttribute('src');
  resetCropState();selectEditTab('Basic');editBaseline=editValues();updateEditDirty();$('#editDirty').hidden=true;$('#edit').scrollTop=0;$('#editTitle').focus({preventScroll:true});
  updateEditDirty();
  imageProcessing=false;imageError='';$('#editImage').setCustomValidity('');$('#imageStatus').textContent='';
  if(!busy)writeControls();
}
function gameFormatBadge(game) {
  const badge = document.createElement('span');
  badge.className = 'game-format';
  badge.dataset.format = game.kind;
  badge.textContent = ({exe:'EXE',html:'HTML',zip:'HTML（ZIP）',pyxapp:'PYXAPP'})[game.kind] || '形式不明';
  badge.title = 'ゲーム形式：' + badge.textContent;
  return badge;
}

function showGameFormat(anchor, game) {
  if (launcherEdition === 'player') return;
  const previous = anchor.previousElementSibling;
  if (previous?.classList.contains('game-format')) previous.remove();
  anchor.before(gameFormatBadge(game));
}

function updatePlayerInfo(){
  if(!openedGame)return;
  const latest=games.find(g=>g.path===openedGame.path&&g.id===openedGame.id);if(latest)openedGame=latest;
  const native=openedGame.kind==='exe',mac=/Mac/i.test(navigator.platform);
  $('#nativeLaunch').hidden=!native;$('#nativeLaunch').disabled=busy||mac||!nativeBridge||!!openedGame.settingsError||syncPaused;
  $('#nativeReason').hidden=!native||(!mac&&!!nativeBridge);$('#nativeReason').textContent=mac?'Windows用のEXEゲームはMacでは動きません。HTML・ZIPなどのWeb版を使ってください。':nativeBridge?'':'EXEを使うときは、同じフォルダーのGAME-PORTAL-WINDOWS.exeを開いてください。メイン画面はこのHTMLのままです。';
  $('#playerMoreTools').hidden=native;$('#saveBackupsButton').hidden=native||temporaryPlay||!!openedGame.noSave;$('#fullscreen').hidden=native;$('#reloadPlaying').hidden=native;
  if(activePlay&&activePlay.game.id===openedGame.id)activePlay.game=openedGame;
  showGameFormat($('#playerEnvironment'),openedGame);
  $('#playerTitle').title=$('#playerTitle').textContent=openedGame.title;$('#playerEnvironment').textContent=openedGame.developmentEnvironment?'作成ツール：'+openedGame.developmentEnvironment:'';$('#playerEnvironment').hidden=!openedGame.developmentEnvironment;
  const credits = [openedGame.author, openedGame.group].filter(Boolean);
  $('#playerCredits').hidden = !credits.length;
  $('#playerCredits').textContent = credits.join(' ／ ');
  renderPlayerPreferences(openedGame);
  showPlayReactions(openedGame);
  $('#playerDescription').textContent=openedGame.description||'';$('#playerInstructions').textContent=openedGame.instructions||'';
  $('#playerDescription').closest('section').hidden=!openedGame.description;$('#playerInstructions').closest('section').hidden=!openedGame.instructions;
  $('#playerTags').replaceChildren(...openedGame.tags.map(gameTagButton));
  $('#editPlaying').disabled=busy||!editingEnabled||!!openedGame.settingsError||pendingSettings(openedGame.path);
  $('#sharePlaying').hidden=!editingEnabled||native;
  $('#sharePlaying').disabled=busy||!latest||!!openedGame.settingsError||!!openedGame.contentPending;
  $('#deletePlaying').hidden=!editingEnabled;
  $('#deletePlaying').disabled=busy||!latest||!!openedGame.settingsError||!!openedGame.contentPending||pendingSettings(openedGame.path);
  $('#editPlaying').hidden=!editingEnabled;$('#captureButton').hidden=!editingEnabled||native;$('#captureReason').hidden=!editingEnabled||native;$('#editPlayingReason').hidden=!editingEnabled;
  $('#editPlayingReason').textContent=openedGame.settingsError?'設定の確認が必要です。「ライブラリ点検」を確認してください。':!editingEnabled?'編集するには「設定」で追加・編集を有効にしてください。':'';
  $('#updatePlaying').hidden=!editingEnabled||native;$('#updatePlayingReason').hidden=!editingEnabled||native;
  $('#updatePlayingReason').textContent=launcherEdition==='player'?'':!updateTools.canUpdateGame(openedGame)?'直接配置した作品は保管フォルダー内で差し替え、一覧を更新してください。':openedGame.contentPending?'前回の本体更新の結果が未確認です。「本体を更新」から確認してください。':openedGame.contentWarning||'';
}
let tagControls = [], autoEnvironmentTag='';
function addEnvironmentTag(){
  const environment=$('#editEnvironment').value.trim();
  if(!environment||environment.length>32||/[,、\n]/.test(environment)){updateFormCounters();return;}
  const tags=[...new Set($('#editTags').value.split(/[,、\n]/).map(s=>s.trim()).filter(Boolean))].filter(tag=>tag!==autoEnvironmentTag||tag===environment);
  if(!tags.includes(environment))tags.push(environment);
  $('#editTags').value=tags.join(', ');autoEnvironmentTag=environment;updateTagChoices();updateFormCounters();
}
$('#editEnvironment').addEventListener('change',()=>{addEnvironmentTag();renderTagChoices();updateEditDirty();});
function updateTagChoices() {
  const raw=[...new Set($('#editTags').value.split(/[,、\n]/).map(s=>s.trim()).filter(Boolean))];
  $('#editTags').setCustomValidity(raw.length>32?'タグは32件までにしてください。':raw.some(t=>t.length>32)?'タグは1件32文字以内にしてください。':'');
  const picked = new Set(library.tagsFrom($('#editTags').value));
  $('#tagCount').textContent = `${picked.size} / 32`;
  for (const [button, name] of tagControls) {
    const active = picked.has(name); button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('active', active); button.disabled = !active && picked.size >= 32;
  }
}
function renderTagChoices() {
  renderKnownTags();
  const box = $('#tagCategories'); box.replaceChildren(); tagControls = [];
  const presets = [...tagPresets], known = new Set(presets.map(t => t.name));
  for (const name of new Set([...games.flatMap(g => g.tags), ...library.tagsFrom($('#editTags').value)])) {
    if (!known.has(name)) presets.push({ name, category: 'マイタグ' });
  }
  const selected = new Set(library.tagsFrom($('#editTags').value));
  for (const category of new Set(presets.map(t => t.category))) {
    const details = document.createElement('details'), summary = document.createElement('summary'); summary.textContent = category;
    const choices = presets.filter(t => t.category === category); details.open = choices.some(t => selected.has(t.name)) || (!selected.size && category === 'ジャンル');
    const chips = document.createElement('div'); chips.className = 'tags';
    for (const { name } of choices) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'tag'; button.textContent = name;
      button.onclick = () => {
        const picked = new Set(library.tagsFrom($('#editTags').value));
        if (picked.has(name)) picked.delete(name); else if (picked.size < 32) picked.add(name);
        $('#editTags').value = [...picked].join(', '); updateTagChoices();
        updateEditDirty();
      };
      tagControls.push([button, name]); chips.append(button);
    }
    details.append(summary, chips); box.append(details);
  }
  updateTagChoices();
}
$('#editTags').addEventListener('input', updateTagChoices);
function addCustomTag(){
  if(busy||!editingEnabled||!editing||pendingSettings(editing.path))return false;
  const input=$('#newTag'),name=input.value.trim(),message=$('#newTagStatus');
  if(!name){message.textContent='タグ名を入力してください。';input.focus();return false;}
  if(name.length>32||/[,、\r\n]/.test(name)){message.textContent='タグは1つずつ、32文字以内で入力してください。';input.focus();return false;}
  const raw=[...new Set($('#editTags').value.split(/[,、\n]/).map(s=>s.trim()).filter(Boolean))];
  if(raw.includes(name)){input.value='';message.textContent='このタグは追加済みです。';updateEditDirty();return true;}
  if(raw.length>=32){message.textContent='タグは32こまでです。使わないタグを外してから追加してください。';input.focus();return false;}
  $('#editTags').value=[...raw,name].join(', ');input.value='';renderTagChoices();updateEditDirty();message.textContent='「'+name+'」を追加しました。保存するとほかのゲームでも選べます。';input.focus();return true;
}
$('#addTag').onclick=addCustomTag;
$('#newTag').addEventListener('input',()=>{$('#newTagStatus').textContent='';});
$('#newTag').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();addCustomTag();}});
function updateFormCounters(){
  for(const [id,limit]of[['editTitle',120],['editDescription',2000],['editInstructions',4000]])$('#'+id+'Count').textContent=$('#'+id).value.length+' / '+limit;

  const environment=$('#editEnvironment').value.trim();$('#editEnvironment').setCustomValidity(environment.length>32||/[,、\n]/.test(environment)?'作成ツールは区切り文字を使わず32文字以内で入力してください。':'');
}
for(const id of ['editTitle','editEnvironment','editDescription','editInstructions'])$('#'+id).addEventListener('input',updateFormCounters);
async function decodeThumbnail(file) {
  if (file.size > 10 * 1024 * 1024 || !/\.(png|jpe?g|webp)$/i.test(file.name) && !['image/png','image/jpeg','image/webp'].includes(file.type)) throw new Error('画像はJPG・PNG・WebPの10MB以内で選択してください。');
  return createImageBitmap(file);
}
async function thumbnail(file,adjust=false,adjustment=null) {
  const bitmap = await decodeThumbnail(file);
  try {
    const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 540;
    drawThumbnail(canvas.getContext('2d'),bitmap,adjust&&(adjustment?.enabled??$('#enableCrop').checked),adjustment);
    return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('画像を処理できません。')), 'image/webp', .85));
  } finally { bitmap.close(); }
}
async function flushSave() {
  clearTimeout(saveTimer);
  if (flushing) { const success = await flushing; return success && pendingSave ? flushSave() : success; }
  flushing = (async () => {
    while (pendingSave) {
      const pending = pendingSave; pendingSave = null;
      try { showLocalSave('saving','未保存：このPCに保存しています…');await localState.writeLocalSave(pending.libraryId, pending.id, pending.data);if(!pendingSave)showLocalSave('saved','このPCに保存済み'); }
      catch (error) {
        void inspectLocalStorage();if (!pendingSave) pendingSave = pending;showLocalSave('failed','未保存：'+errorTools.describeError(error,'LOCAL_SAVE_FAILED').display+' 画面を閉じずに保存を再試行してください。');
        $('#playerStatus').textContent = numberedMessage(error,'このPCへセーブできません。画面を閉じずに保存先の空き容量を確認し、「← ゲーム一覧」を再試行してください：' + error.message,'LOCAL_SAVE_FAILED');
        return false;
      }
    }
    return true;
  })();
  try { return await flushing; } finally { flushing = null; }
}
// Only touch a marker after acquiring this library/game's play lock.
let recoveryStatus='未検出';
function previousSession(session){
  session.markerKey='game-portal.playing.'+JSON.stringify([session.libraryId,session.game.id]);
  try{return localStorage.getItem(session.markerKey)!==null;}
  catch{recoveryStatus='端末の記録を利用できません';return false;}
}
function markPlaying(session){
  if(!session.markerKey)return;
  try{localStorage.setItem(session.markerKey,'1');session.marked=true;}
  catch{recoveryStatus='端末の記録を利用できません';}
}
function finishPlaying(session){
  if(!session?.marked||pendingSave||flushing)return;
  try{localStorage.removeItem(session.markerKey);}
  catch{recoveryStatus='終了記録を更新できません';}
}
function receiveSave(session, data) {
  if (activePlay !== session || session.supportsSave===false || session.temporary || !localState.validSave(data)) return;
  session.latest = data;showLocalSave('pending','未保存：このPCへの保存待ちです。');
  pendingSave = { libraryId: session.libraryId, id: session.game.id, data }; clearTimeout(saveTimer);
  if (document.hidden) void flushSave();
  else saveTimer = setTimeout(flushSave, 150);
}
async function saveBeforeLeavingPlayer() {
  const player = stopGame;
  const session = activePlay;
  let confirmed = true;
  if (session?.supportsSave && !session.temporary && player) {
    // A failed checkpoint must stop the reload loop, just like a timeout.
    try { confirmed = await player.waitForSaveMessages(); }
    catch { confirmed = false; }
  }
  const saved = await flushSave();
  if (!saved) return false;
  if (confirmed || stopGame !== player || activePlay !== session) return true;
  showLocalSave('failed', 'ゲームから最後のセーブを確認できませんでした。少し待ってから再試行してください。');
  $('#playerStatus').textContent = '最後のセーブを確認できません。もう一度操作するか、未保存の進行を破棄して終了できます。';
  return false;
}
let catalogueScroll = 0;
function stopPlayer(preserveLoad=false, {retainPlayLock=false} = {}) {
  clearPlayGuide();
  if((document.fullscreenElement||document.webkitFullscreenElement)===$('#gameViewport')){
    try{(document.exitFullscreen||document.webkitExitFullscreen).call(document)?.catch(()=>{});}catch{}
  }
  fullscreenGame = null;
  clearTimeout(activePlay?.startupNoticeTimer);
  $('#gameResponse')?.remove();
  if (document.pointerLockElement) document.exitPointerLock?.();
  if(!preserveLoad)$('#loadStage').hidden=true;$('#playSaveStatus').hidden=true;
  if(gameLoading&&!preserveLoad){gameLoading.controller.abort();gameLoading=null;}
  playRevision++;
  if (activePlay?.startedAt !== undefined) {
    const session = activePlay;
    const seconds = Math.min(86400, Math.floor((performance.now() - session.startedAt) / 1000));
    if (seconds > 0) void changeGameView(session.game,{seconds},session.libraryId).catch(viewPreferenceError);
  }
  try { if (stopGame) stopGame(); } finally { stopGame = null; finishPlaying(activePlay);if (!retainPlayLock) activePlay?.release(); activePlay = null; updateGameLoadControls(); }
}
// HTML-only preferences never change folder identity or game save keys.
const htmlLauncher=!nativeBridge && ['file:','http:','https:'].includes(location.protocol);
const separateWindow=location.hash==='#portal-window';
const focusKey='game-portal.focus.'+launcherEdition;
let widePlay=separateWindow, launcherWindow=null;
try{const value=localStorage.getItem(focusKey);if(value!==null)widePlay=value==='1';}catch{}
$('#appWindow').hidden=!htmlLauncher||separateWindow;
$('#appWindow').onclick=()=>{
  if(!htmlLauncher||busy||starting||pendingSave||flushing||document.querySelector('dialog[open]'))return;
  try{
    if(launcherWindow&&!launcherWindow.closed){launcherWindow.focus();return;}
    const target=new URL(location.href);
    target.hash='portal-window';
    const width=Math.max(360,Math.min(1440,screen.availWidth-48));
    const height=Math.max(400,Math.min(960,screen.availHeight-64));
    const child=window.open('about:blank','_blank','popup=yes,resizable=yes,scrollbars=yes,width='+width+',height='+height);
    if(!child)throw Error('popup');
    try{child.opener=null;child.location.replace(target.href);launcherWindow=child;}
    catch(error){child.close();throw error;}
    status('専用ウィンドウを開きました。元の一覧もそのまま使えます。');
  }catch{status('別のウィンドウを開けませんでした。この画面でも遊べます。Chrome のポップアップ設定を確認してください。');}
};
// A network event only advances an existing read retry, never a write or a permission prompt.
let lastNetworkRetry=-Infinity;
function resumePendingFolderRead(){
  const now=performance.now();
  if(document.hidden||!htmlLauncher||nativeBridge||!folderRecovery||automaticConnectionPaused||folderRecoveryPromise||now-lastNetworkRetry<15000)return;
  lastNetworkRetry=now;
  folderRecovery.next=now;
  void recoverFolderConnection();
}
window.addEventListener('online',resumePendingFolderRead);
document.addEventListener('visibilitychange',resumePendingFolderRead);
function setPlayLayout(){
  const available=launcherEdition!=='player'&&htmlLauncher&&!!openedGame&&openedGame.kind!=='exe';
  const wide=available&&widePlay;
  $('#focusPlay').hidden=!available;
  $('#focusPlay').textContent=wide?'詳細に戻す':'画面を広げる';
  $('#focusPlay').setAttribute('aria-pressed',String(wide));
  $('#player').classList.toggle('wide-play',wide);
}
$('#focusPlay').onclick=()=>{
  widePlay=!widePlay;
  try{localStorage.setItem(focusKey,widePlay?'1':'0');}catch{}
  setPlayLayout();
  $('#player').scrollTop=0;
  if(!$('#frame').hidden)$('#frame').focus({preventScroll:true});
};
function canExpandGame(){
  return !!activePlay && !!stopGame && !playerRequest && !$('#frame').hidden &&
    $('#loadStage').hidden && $('#retryPlaying').hidden;
}
function updateGameLoadControls(){
  $('#fullscreen').disabled=!canExpandGame();
  setPlayLayout();
  $('#reloadPlaying').disabled=!openedGame||openedGame.kind==='exe';
  const runningWithSaves = launcherEdition==='creator' && !!activePlay?.supportsSave && !!stopGame;
  const temporary = runningWithSaves && activePlay.temporary;
  const noSaveButton = $('#restartWithoutSave');
  $('#restartOptions').hidden = !runningWithSaves;
  $('#restartSaveHint').hidden = temporary;
  $('#temporaryPlayNotice').hidden = !temporary;
  if (runningWithSaves) $('#reloadPlaying').setAttribute('aria-describedby', temporary ? 'temporaryPlayNotice' : 'restartSaveHint');
  else $('#reloadPlaying').removeAttribute('aria-describedby');
  noSaveButton.textContent = temporary ? '保存済みの進行に戻る' : 'セーブなしで最初から';
  noSaveButton.disabled = busy || !!gameLoading || !!playerRequest;
  if($('#player').open)$('#closePlayer').disabled=false;
  $('#player').setAttribute('aria-busy',String(!!gameLoading||!!playerRequest));
}
function interruptPlayerReads(){
  saveFileRead?.abort();
  folderRecoveryAbort?.abort();folderWatchAbort?.abort();syncController?.abort();idleSyncController?.abort();
  const folder=gameLoading?.folder;
  if(gameLoading){gameLoading.cancelled=true;gameLoading.controller.abort();if(gameLoading.folder?.nativeReadOnly)gameLoading.folder.cancelReads?.();}
  if(root!==folder&&(root?.nativeReadOnly||root?.nativeDesktop))root.cancelReads?.();
}
function requestPlayerOperation(kind,temporary=temporaryPlay){
  if (!gameLoading && playerRequest?.kind === kind && playerRequest.temporary === temporary) return playerRequest;
  const guide=activePlay?.guide ?? gameLoading?.guide ?? playerRequest?.guide;
  playerRequest={kind,game:openedGame,folder:root,libraryId:localLibrary,temporary,guide};
  interruptPlayerReads();$('#loadStage').hidden=true;$('#playerStatus').textContent=kind==='reload'?'ゲームを再起動しています…':'一覧へ戻っています…';updateGameLoadControls();
  return playerRequest;
}
function retainPlayerAfterSaveFailure(){
  playerRequest=null;
  // The running iframe survived the cancelled navigation. Resume its UI
  // only after the checkpoint result, without reopening any file reads.
  if(gameLoading?.cancelled && stopGame)gameLoading.resumeFrame?.();
}
function runPlayerReloads(){
  if(playerReloadWorker)return playerReloadWorker;
  playerReloadWorker=(async()=>{
    while(playerRequest?.kind==='reload'){
      const request=playerRequest;
      const saved = await saveBeforeLeavingPlayer();
      if (playerRequest !== request) continue;
      if (!saved) { retainPlayerAfterSaveFailure(); return; }
      stopPlayer();$('#frame').hidden=true;$('#playerStatus').textContent='ゲームを再起動しています…';
      // A cancelled read settles promptly. A started write must finish before
      // another action or play session can begin; the List button stays usable.
      await actionCompletion;
      if(playerRequest!==request)continue;
      if(!$('#player').open||root!==request.folder||localLibrary!==request.libraryId){playerRequest=null;return;}
      await action(async()=>{if(playerRequest===request)await playGame(request.game,{refreshFirst:true,temporary:request.temporary,guide:request.guide});},false,true);
      if(playerRequest===request)playerRequest=null;
    }
  })().finally(()=>{playerReloadWorker=null;updateGameLoadControls();if(playerRequest?.kind==='reload')return runPlayerReloads();});
  return playerReloadWorker;
}
function reloadPlayer(){
  if(window.portalScreenLock)return;
  if(!openedGame||openedGame.kind==='exe' && $('#retryPlaying').hidden)return;
  requestPlayerOperation('reload');return runPlayerReloads();
}
async function playGame(game,{refreshFirst=false,temporary=false,guide}={}){
  if(window.portalScreenLock==='home')return;
  const focusRevision=interactionRevision;
  if (!$('#player').open) catalogueScroll = window.scrollY;
  if(!await flushSave())return;
  stopPlayer();const task={html:game.kind==='html',guide,focusRevision,folder:root,controller:new AbortController(),cancelled:false};gameLoading=task;loadingStage(task,'フォルダーを確認中');
  temporaryPlay=temporary;openedGame=game;$('#frame').hidden=true;$('#retryPlaying').hidden=true;$('#playerStatus').textContent='';updatePlayerInfo();
  if(!$('#player').open)$('#player').showModal();updateGameLoadControls();
  try {
    if (refreshFirst) {
      await readLaunchPart(task.controller.signal,(signal,onProgress)=>refresh({signal,restarting:game,onProgress}));
      task.controller.signal.throwIfAborted();
      // A failed settings read gives the card a path-derived placeholder.
      // Only an unambiguous, repaired entry may replace that placeholder.
      const latest=games.find(item=>item.path===game.path && item.kind===game.kind);
      if (!latest) throw new Error('作品が移動・削除されています。ゲーム一覧を確認してください。');
      // A missing or unreadable sidecar cannot establish a changed identity.
      // Keep the last known ID across repeated retries, even for path-based IDs.
      if (latest.provisionalId || ((game.provisionalId || game.settingsText != null) && latest.settingsText == null)) {
        openedGame = game;
        throw latest.settingsError ? new Error(latest.settingsError) : missingLaunchSettings();
      }
      if (latest.id!==game.id && (!game.provisionalId || game.identityConflict)) {
        throw new Error('作品IDが変わりました。ゲーム一覧を確認してください。');
      }
      if (game.provisionalId) {
        if (latest.settingsError || latest.identityConflict) {
          openedGame=game;
          throw new Error(latest.settingsError || '作品IDが重複しています。');
        }
        openedGame=latest;
      }
      game=latest;
    }
    await loadGame(game,task);
  }
  catch(error){
    if(task.cancelled)return;
    if(gameLoading===task)$('#loadStage').hidden=true;
    if($('#player').open&&openedGame?.path===game.path){
      $('#playerStatus').textContent=numberedMessage(error);
      $('#retryPlaying').hidden=false;
    }
    throw error;
  }
  finally{if(gameLoading===task&&!stopGame){gameLoading=null;updateGameLoadControls();}}
}
function missingLaunchSettings() {
  return new Error('作品設定が見つかりません。設定ファイルの復元後に起動を再試行してください。');
}

async function checkLaunchSettings(game) {
  const current = await library.loadGameSettings(root,game.path);
  if (game.settingsText != null && !current.data) {
    throw missingLaunchSettings();
  }
  if (current.data?.id && current.data.id !== game.id) throw new Error('作品のIDが変更されています。一覧を更新してください。');
  if (current.data?.deletedAt) throw new Error('この作品は削除されています。一覧を更新してください。');
}

// Bound only read-only operations. Shared save commits and play locks must
// drain normally, even when a parallel asset read times out.
async function readLaunchPart(parent,operation){
  parent.throwIfAborted();
  const controller=new AbortController();
  const cancel=()=>controller.abort(parent.reason);
  parent.addEventListener('abort',cancel,{once:true});
  const idle=readTasks.readIdleDeadline(120000,()=>controller.abort(
    uiError('ゲームの読み込みが応答しません。接続を確認して再試行してください。','TimeoutError')));
  try{
    return await readTasks.readWithSignal(()=>operation(controller.signal,idle.pulse),controller.signal);
  }finally{
    idle.stop();
    parent.removeEventListener('abort',cancel);
  }
}

async function acquireLaunchLock(libraryId,gameId,signal){
  // Web Locks may grant the request after the player has already moved on.
  let pending;
  try{
    return await readLaunchPart(signal,()=>pending=localState.acquirePlaySession(libraryId,gameId));
  }catch(error){
    if(pending)void Promise.resolve(pending).then(release=>release(),()=>{});
    throw error;
  }
}

async function loadGame(game,task) {
  $("#playerMoreTools").open=false;
  const read=operation=>readLaunchPart(task.controller.signal,operation);
  const requested=playRevision;await read(signal=>requireLibraryConnection(false,signal));if(playRevision!==requested)return;loadingStage(task,'フォルダーを確認中',false);loadingStage(task,'ゲームを準備中');
  $('#retryPlaying').hidden=true;
  $('#player').scrollTop=0;
  if(!localLibrary&&!game.settingsError){
    const folder=root,path=game.path;openedGame=game;$('#frame').hidden=true;$('#saveTools').hidden=true;
    $('#playerStatus').textContent='準備しています…';if(!$('#player').open)$('#player').showModal();updatePlayerInfo();
    try{
      let id;
      if(launcherEdition==='player'){
        id=await read(()=>library.loadLibraryId(folder));
        if(!id)throw new Error('保管フォルダーの初期設定が必要です。クリエイター版で同じフォルダーを開いてください。');
      }else{
        const access=await read(()=>folder.queryPermission({mode:'readwrite'}));
        if(root!==folder||playRevision!==requested||task.cancelled)return;
        if(access!=='granted'&&await read(signal=>requestFolderPermission(folder,'readwrite',signal))!=='granted')throw new Error('初回だけフォルダーへの保存許可が必要です。「起動を再試行」を押して許可してください。');
        if(root!==folder||playRevision!==requested||task.cancelled)return;
        // ID creation may write to disk. Only cancel the reads around it.
        id=await library.ensureLibraryId(folder);
      }
      if(root!==folder||playRevision!==requested||task.cancelled)return;
      localLibrary=id;
      queueExistingReactions();
      await read((signal,onProgress)=>refresh({signal,onProgress}));
      if(playRevision!==requested||task.cancelled)return;
      game=games.find(item=>item.path===path);if(!game)throw new Error('ゲームが移動・削除されています。一覧を更新してください。');
    }catch(error){if(!task.cancelled&&playRevision===requested&&$('#player').open){$('#playerStatus').textContent=numberedMessage(error);$('#retryPlaying').hidden=false;}throw error;}
  }
  if(!localLibrary||game.settingsError){
    if(!await flushSave()||playRevision!==requested)return;stopPlayer(true);openedGame=game;$('#frame').hidden=true;$('#saveTools').hidden=true;$('#player').showModal();updatePlayerInfo();
    $('#loadStage').hidden=true;
    $('#playerStatus').textContent=numberedMessage(new Error(game.settingsError||'フォルダーに再接続してください。'));
    $('#retryPlaying').hidden=false;
    return;
  }
  await read(() => checkLaunchSettings(game));
  if (!await flushSave()||playRevision!==requested) return; stopPlayer(true);const launch=playRevision;
  if(game.kind==='exe'){
    $('#loadStage').hidden=true;
    openedGame=game;$('#frame').hidden=true;$('#saveTools').hidden=true;$('#playerStatus').textContent='';
    if(!$('#player').open)$('#player').showModal();updatePlayerInfo();return;
  }
  const session = { libraryId: localLibrary, game, temporary:temporaryPlay, release: await acquireLaunchLock(localLibrary,game.id,task.controller.signal) };
  if(playRevision!==launch||task.cancelled){session.release();return;}
  session.guide=task.guide;
  activePlay = session;openedGame=game;$('#frame').hidden=false;updatePlayerInfo();
  $('#playerTitle').title=$('#playerTitle').textContent = game.title; $('#playerStatus').textContent = ''; $('#player').showModal();
  const unlock=session.release,loadController=task.controller;let loading=true,releaseRequested=false;
  session.release=()=>{loadController.abort();if(loading)releaseRequested=true;else unlock();};
  try {
    const entryLimit=game.kind==='pyxapp'?50:2048;
    const entryInfo = typeof game.handle.getFileInfo==='function' ? await read(()=>game.handle.getFileInfo()) : null;
    if(entryInfo && entryInfo.size>Math.min(0x7fffffff,entryLimit*1024*1024))throw new Error('起動ファイルは'+entryLimit+'MB以内にしてください。ゲームのファイルを確認してください。');
    loadingStage(task,'起動ファイルを取得中');
    const directEntry=(game.kind==='zip'||game.kind==='html') && entryInfo?.size>=4*1024*1024 && typeof game.handle.getPlaybackFile==='function';
    const file = await read(signal=>directEntry ? game.handle.getPlaybackFile(signal) :
      game.handle.nativeDesktop?game.handle.getFile({signal}):game.handle.getFile()); let options;
    if(file.size>Math.min(0x7fffffff,entryLimit*1024*1024))throw new Error('起動ファイルは'+entryLimit+'MB以内にしてください。ゲームのファイルを確認してください。');
    if (file.size === 0) throw new Error('起動ファイルが空です。元のファイルを確認し、コピーが完了してから再試行してください。');
    loadingStage(task,'起動ファイルを取得中',false);
    let htmlBytes=null;
    if(game.kind==='html'){
      loadingStage(task,'HTMLを読み込み中');
      try{htmlBytes=new Uint8Array(await read((signal,pulse)=>readHtmlEntry(file,task,signal,pulse)));}
      finally{loadingStage(task,'HTMLを読み込み中',false);}
    }
    if(htmlBytes && !htmlBytes.some(byte=>byte>32)) throw new Error('ゲームのHTMLが空です。ファイルを確認してください。');
    const bundled = htmlBytes && library.standaloneExport(htmlBytes,true);
    const embedded = htmlBytes && !bundled ? library.embeddedPyxelBytes(htmlBytes) : null;
    const supportsSave=session.supportsSave=!game.noSave&&game.kind!=='pyxapp'&&!embedded;
    $('#saveTools').hidden=!supportsSave||session.temporary;
    if(supportsSave&&!session.temporary&&previousSession(session)){
      recoveryStatus='前回の終了を確認できません';
      const last=await read(()=>localState.loadLocalSave(session.libraryId,game.id));
      if(activePlay!==session||task.cancelled)return;
      const summary=Object.keys(last).length?'このPCの保存済みデータを読み取れました。':'このPCにセーブはありません。';
      if(!confirm('前回は正常な終了を確認できませんでした。\n'+summary+'\n未保存の進行は復元できません。通常のセーブ同期と起動を続けますか？\nキャンセルすると一覧に戻ります。')){
        stopPlayer();$('#player').close();return;
      }
      recoveryStatus='起動前に保存状態を確認済み';
    }
    if (game.kind === 'pyxapp' || embedded) {
      if (file.size > 50 * 1024 * 1024) throw new Error('PYXAPPは50MB以内にしてください。');
      const bytes = embedded ? player.decodeBase64(embedded) : new Uint8Array(await read(()=>file.arrayBuffer())); library.validatePyxapp(bytes);
      pyxelRuntime ||= JSON.parse($('#runtime').textContent);
      options = { kind: 'pyxapp', app: embedded || player.encodeBase64(bytes), runtime: pyxelRuntime };
    } else {
      const [files,saved]=await readTasks.prepareTogether([
        async signal=>{
          if(game.kind!=='zip'){
            if(bundled)return new Map([[game.entry,htmlBytes]]);
            loadingStage(task,'作品フォルダーの素材を確認中');
            // A library root can also contain separate exported games.
            const otherGames = new Set();
            const standalone = library.standaloneExport(htmlBytes);
            for (const sibling of games) {
              if (game.folder === root && sibling.path.includes('/') && sibling.path.split('/')[0].startsWith('game-') && updateTools.canUpdateGame(sibling)) {
                otherGames.add(sibling.path.split('/')[0]);
              }
              if (sibling.folder === game.folder && sibling.kind === 'html' && (standalone || sibling.settingsText) &&
                  sibling.entry !== game.entry) otherGames.add(sibling.entry);
            }
            try{return await readLaunchPart(signal,(readSignal,onProgress)=>library.readTree(game.folder,new Map([[game.entry,htmlBytes]]),{fileBacked:true,signal:readSignal,onProgress,otherGames,concurrency:lowResourceMode?2:4}));}
            finally{loadingStage(task,'作品フォルダーの素材を確認中',false);}
          }
          loadingStage(task,'ZIPを展開中');

          try{return await readLaunchPart(signal,(readSignal,pulse)=>{
            const onBytes=archiveProgress((detail,percent)=>{
              if(readSignal.aborted)return;
              pulse();task.zipProgress=detail;task.zipPercent=percent;loadingStage(task,'ZIPを展開中');
            });
            return preview.unpackPrivateZip(file,pulse,{
              signal:readSignal,onBytes,
              playback:true,concurrency:lowResourceMode?2:4,fileBacked:true});
          });}
          finally{task.zipProgress='';loadingStage(task,'ZIPを展開中',false);}
        },
        async signal=>{
          if(!supportsSave||session.temporary)return undefined;
          loadingStage(task,'セーブを確認中');
          const launchRead=operation=>readLaunchPart(signal,operation);
          const shared=root.nativeReadOnly?{state:'local'}:await sharedSaves.syncSave(root,session.libraryId,game.id,library,localState,{pullOnly:true,signal,launchRead});
          if(shared.state==='conflict'){sharedSaveIssues.set(game.id,{game,result:shared});saveSyncRows();throw Error('セーブが別々のPCで進んでいます。ホームに戻り「設定」→「セーブの共有」で使うセーブを選んでください。');}
          const saved=await launchRead(()=>localState.loadLocalSave(session.libraryId,game.id));loadingStage(task,'セーブを確認中',false);if(launcherEdition==='creator'&&activePlay===session&&!task.cancelled)showLocalSave('ready','自動保存できます');return saved;
        }
      ],loadController.signal);
      if (game.kind === 'html') files.set('index.html', files.get(game.entry));
      options = { kind: game.kind, files, saved };
    }
    // Validate the same entry again after sibling assets and saves have loaded.
    const latest = entryInfo ? await read(()=>game.handle.getFileInfo()) :
      typeof FileSystemFileHandle !== 'undefined' && game.handle instanceof FileSystemFileHandle ? await read(()=>game.handle.getFile()) : null;
    if (latest && ((entryInfo && latest.modified!==entryInfo.modified) || latest.size !== file.size || (entryInfo && entryInfo.size !== file.size) ||
        (latest.lastModified !== undefined && latest.lastModified !== file.lastModified))) {
      throw new Error('読み込み中にゲームが変更されました。コピーの完了後に起動を再試行してください。');
    }
    if (activePlay !== session) return;
    let loadingStatus=$('#playerStatus').textContent,playerReady=false,playerFailed=false;
    // A fresh browsing context releases the previous WASM/graphics document.
    // Reusing a hidden Pyxel frame can leave its new document without a layout.
    const previousFrame=$('#frame'),frame=previousFrame.cloneNode(false);
    // The loading rows collapse on ready. Keep the layout available to WebGL
    // but avoid exposing a moving click target during a fast HTML launch.
    frame.style.opacity='0';
    frame.style.pointerEvents='none';
    const showFrame=()=>{
      if(activePlay!==session||task.cancelled)return;
      frame.style.removeProperty('opacity');
      frame.style.removeProperty('pointer-events');
    };
    const revealTimer=setTimeout(showFrame,500);
    const revealFrame=()=>{
      clearTimeout(revealTimer);
      clearTimeout(session.startupNoticeTimer);
      showFrame();
    };
    let guideStarted=false;
    function openSessionGuide(){
      if(guideStarted||task.cancelled||activePlay!==session)return;
      guideStarted=true;
      void startPlayGuide(game,task.guide,!!task.guide?.key);
    }
    // Some HTML games accept input before their load event ever arrives.
    // Expose the frame without ending the session or faking a ready signal.
    let slowStartup=false;
    function exposeSlowStartup(){
      slowStartup=true;
      if(activePlay!==session||gameLoading!==task||task.cancelled||playerReady||playerFailed||playerRequest)return;
      $('#loadStage').hidden=true;
      updateGameLoadControls();
      openSessionGuide();
      if($('#playerStatus').textContent===loadingStatus){
        loadingStatus='起動に時間がかかっています。ゲーム画面を確認し、動かない場合は「ゲームを再起動」を押してください。';
        $('#playerStatus').textContent=loadingStatus;
      }
    }
    session.startupNoticeTimer=setTimeout(exposeSlowStartup,30000);
    frame.removeAttribute('srcdoc');previousFrame.replaceWith(frame);
    loadingStage(task,'ゲームを準備中',false);
    loadingStage(task,'ゲーム画面を起動中');
    if (file.size) $('#loadDetail').append('（'+usageSize(file.size)+'）');
    const warning = document.createElement('p');
    warning.id = 'gameResponse';
    warning.className = 'notice';
    warning.setAttribute('role','status');
    warning.hidden = true;
    warning.textContent = 'ゲームの応答を待っています。動かない場合は「ゲームを再起動」か「← ゲーム一覧」を押してください。';
    const emergency=document.createElement('button');
    emergency.textContent='強制終了して一覧へ';
    emergency.onclick=()=>{if(activePlay===session&&!flushing&&confirm('未保存の進行を破棄して一覧へ戻りますか？'))void closePlayer(true);};
    warning.append(emergency);
    $('#playLayout').before(warning);
    markPlaying(session);
    let deferredStartup=null;
    task.resumeFrame=()=>{
      if(activePlay!==session)return;
      task.cancelled=false;
      showFrame();
      const pending=deferredStartup;
      deferredStartup=null;
      if(pending)onPlayerMessage(pending);
      else if(slowStartup)exposeSlowStartup();
      else $('#loadStage').hidden=false;
    };
    function onPlayerMessage(message){
      if(message?.type==='activity'){if(activePlay===session)eventInput();return;}
      if (activePlay !== session) return;
      // Keep accepting saves during the checkpoint, but never record a
      // launch or steal focus for a game the user is already leaving.
      if(task.cancelled && playerRequest && message?.type!=='save'){
        if(message?.type==='error'||message?.type==='webgl-failed'||(message?.type==='ready'&&!deferredStartup))deferredStartup=message;
        return;
      }
      if(message?.type==='webgl-failed' && !playerRequest) {
        warning.hidden=true;
        health.playback='failed';
        $('#playerStatus').textContent=recordFailure('WebGLで描画できません。ほかのゲームを閉じて再試行してください。改善しない場合はChromeでHTML版を開き、グラフィックアクセラレーションを確認してください。','WEBGL_FAILED').display;
        $('#retryPlaying').hidden=false;
        $('#loadStage').hidden=true;
        if (gameLoading===task) gameLoading=null;
        updateGameLoadControls();
        playerFailed=true;
        revealFrame();
        return;
      }
      if(message?.type==='toggle-fullscreen') {
        if (!navigator.userActivation || navigator.userActivation.isActive) void toggleGameFullscreen();
        return;
      }
      if(message?.type==='return-list' && !playerRequest && !document.querySelector('dialog[open]:not(#player)')) {
        void closePlayer();
        return;
      }
      if(playerFailed && ['ready','responsive','unresponsive'].includes(message?.type))return;
      if(message?.type==='ready'||message?.type==='error')revealFrame();
      if(message?.type==='unresponsive') health.playback='unresponsive';
      if(message?.type==='responsive'||message?.type==='ready') health.playback='ok';
      if(message?.type==='error') health.playback='failed';
      if(message?.type==='unresponsive' && !playerFailed && !playerRequest) warning.hidden=false;
      if(message?.type==='responsive'||message?.type==='error') warning.hidden=true;
      if(message?.type==='ready'&&!playerFailed){if(gameLoading===task)gameLoading=null;const firstReady=!playerReady;playerReady=true;
        if(firstReady && !task.cancelled && task.focusRevision===interactionRevision && document.hasFocus() && $('#player').contains(document.activeElement) && document.activeElement!==frame) frame.focus({preventScroll:true});
        $('#loadStage').hidden=true;updateGameLoadControls();if(firstReady){openSessionGuide();void makeCover(session,game,()=>playerFailed||!warning.hidden);session.startedAt=performance.now();void changeGameView(game,{played:true}).catch(error=>status('プレイ履歴を記憶できませんでした：'+error.message));}if($('#playerStatus').textContent===loadingStatus)$('#playerStatus').textContent='';$('#retryPlaying').hidden=true;}
      if(message?.type==='error'){if(gameLoading===task)gameLoading=null;playerFailed=true;$('#loadStage').hidden=true;$('#playerStatus').textContent=recordFailure(String(message.message).slice(0,500),'PLAYER_RUNTIME').display;$('#retryPlaying').hidden=false;updateGameLoadControls();}
      if(message?.type==='status'&&!playerReady&&!playerFailed&&$('#playerStatus').textContent===loadingStatus){loadingStatus=String(message.message).slice(0,500);$('#playerStatus').textContent=loadingStatus;}
      if (message?.type === 'save') receiveSave(session, message.data);
    }
    stopGame = player.startPlayer(frame, {...options, volume: currentGameVolume()}, preview, onPlayerMessage);
  } catch (e) { if(activePlay!==session)return;$('#loadStage').hidden=true;stopPlayer();if(task.cancelled)return;$('#playerStatus').textContent='ゲームを開けませんでした。接続・作品のファイルを確認して再試行してください：'+e.message;$('#retryPlaying').hidden=false;throw new Error($('#playerStatus').textContent,{cause:e}); }
  finally{loading=false;if(releaseRequested)unlock();}
}

$('#retryPlaying').onclick=reloadPlayer;
$('#reloadPlaying').onclick=reloadPlayer;
function currentGameVolume() {
  return $('#muteGame').getAttribute('aria-pressed') === 'true' ? 0 : Number($('#gameVolume').value) / 100;
}
try {
  const storedVolume = localStorage.getItem('game-portal.volume');
  if (storedVolume !== null && /^\d{1,3}$/.test(storedVolume)) $('#gameVolume').value = storedVolume;
  $('#muteGame').setAttribute('aria-pressed', String(localStorage.getItem('game-portal.muted') === 'true'));
} catch {}
function applyGameVolume() {
  stopGame?.setVolume(currentGameVolume());
  try {
    localStorage.setItem('game-portal.volume', $('#gameVolume').value);
    localStorage.setItem('game-portal.muted', $('#muteGame').getAttribute('aria-pressed'));
  } catch {}
}
$('#gameVolume').oninput = () => {
  $('#muteGame').setAttribute('aria-pressed','false');
  applyGameVolume();
};
$('#muteGame').onclick = () => {
  const button = $('#muteGame');
  button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
  applyGameVolume();
};
$('#forceClosePlayer').onclick = () => {
  if (flushing || $('#forceClosePlayer').hidden) return;
  if (!confirm('このプレイの未保存の進行を破棄して終了しますか？ 前回保存したセーブは残ります。')) return;
  return closePlayer(true);
};
$('#restartWithoutSave').onclick=()=>{
  if(!activePlay?.supportsSave||!stopGame||$('#restartWithoutSave').disabled)return;
  requestPlayerOperation('reload',!activePlay.temporary);return runPlayerReloads();
};
$('#nativeLaunch').onclick=()=>action(launchOpenedNative,false,true);
async function launchOpenedNative(){
  await requireLibraryConnection();if(openedGame?.kind!=='exe'||openedGame.settingsError)throw new Error('ゲームの設定を確認してください。');
  const launchedGame=openedGame,launchedLibrary=localLibrary;
  await checkLaunchSettings(launchedGame);
  if (openedGame !== launchedGame || localLibrary !== launchedLibrary || playerRequest) return;
  try{await nativeTools.launchNative(nativeBridge,launchedLibrary,launchedGame,compatibilityTools.LAUNCHER_VERSION);$('#playerStatus').textContent='Windowsの別ウィンドウで起動しました。';void changeGameView(launchedGame,{played:true},launchedLibrary).catch(error=>reportError(error));}
  catch(error){$('#playerStatus').textContent='EXEを起動できませんでした。起動補助とWindowsのアクセス許可を確認してください：'+error.message;throw new Error($('#playerStatus').textContent,{cause:error});}
}
const helpTopics=[...document.querySelectorAll('.help-index [data-help-topic]')];
function markHelpTopic(id){for(const button of helpTopics){if(button.dataset.helpTopic===id)button.setAttribute('aria-current','location');else button.removeAttribute('aria-current');}}
const helpQuery=$('#helpQuery'),helpAnswers=$('#helpAnswers');
for(const {number,title,hint} of errorTools.errorGuide()){
  const item=document.createElement('details'),heading=document.createElement('summary'),text=document.createElement('p');
  heading.textContent=number+'　'+title;
  text.textContent=hint;
  item.append(heading,text);
  helpAnswers.append(item);
}
function filterHelp(){
  const normalize=value=>value.normalize('NFKC').toLowerCase().replace(/[\s-]/g,'');
  const terms=helpQuery.value.trim().split(/\s+/).map(normalize);
  let count=0;
  for(const item of helpAnswers.children){
    const value=normalize(item.textContent);
    item.hidden=!terms.every(term=>value.includes(term));
    if(!item.hidden)count++;
    item.open=!item.hidden&&!!terms[0];
  }
  $('#helpMatches').textContent=count?count+'件　見出しを押すと対処法を開閉できます。':'該当なし。番号の数字だけ、または短い言葉で探してください。';
}
helpQuery.oninput=filterHelp;
function resetHelp(){ helpQuery.value='';filterHelp(); $('#helpContent').scrollTop=0;$('.help-index').scrollTop=0;$('.help-index').scrollLeft=0;markHelpTopic('helpSetup'); }
for(const id of ['helpButton','playerHelpButton'])$('#'+id).onclick=()=>{if(!$('#help').open){$('#help').showModal();resetHelp();$('#helpTitle').focus({preventScroll:true});}};
for(const button of document.querySelectorAll('[data-help-topic]'))button.onclick=()=>{
  const section=$('#'+button.dataset.helpTopic),content=$('#helpContent');
  if(section.id==='helpTitle')resetHelp();else{content.scrollTop+=section.getBoundingClientRect().top-content.getBoundingClientRect().top;markHelpTopic(section.id);}
  section.focus({preventScroll:true});
};
$('#helpContent').addEventListener('scroll',()=>{
  const content=$('#helpContent'),top=content.getBoundingClientRect().top;let current='helpSetup';
  for(const section of content.querySelectorAll('.help-section')){if(section.getBoundingClientRect().top>top+32)break;current=section.id;}
  if(content.scrollTop>0&&content.scrollHeight-content.clientHeight-content.scrollTop<=2)current='helpTrouble';
  markHelpTopic(current);
},{passive:true});
const settingsDialog=$('#settings');
const settingsNav=settingsDialog.querySelector('.settings-nav');
if(launcherEdition==='player'){
  $('#libraryPanelTitle').textContent='共有とバージョン';
  settingsNav.querySelector('[aria-controls="libraryPanel"]').textContent='共有';
}
const settingLinks=[...settingsNav.querySelectorAll('[data-setting-jump]')];
let settingsJump=null;
function settingsContentTop(){
  return Math.max(settingsDialog.getBoundingClientRect().top,settingsNav.getBoundingClientRect().bottom);
}
function selectSettingSection(){
  const top=settingsContentTop()+24;
  let selected=settingLinks[0];
  for(const link of settingLinks){
    const panel=document.getElementById(link.getAttribute('aria-controls'));
    if(panel.getBoundingClientRect().top<=top)selected=link;
  }
  if(settingsDialog.scrollTop>0&&settingsDialog.scrollTop+settingsDialog.clientHeight>=settingsDialog.scrollHeight-2)selected=settingLinks[settingLinks.length-1];
  if(settingsJump?.position===settingsDialog.scrollTop)selected=settingsJump.link;
  else settingsJump=null;
  for(const link of settingLinks){
    if(link===selected)link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
}
function jumpSetting(panel){
  panel.tabIndex=-1;
  panel.focus({preventScroll:true});
  const offset=panel.getBoundingClientRect().top-settingsContentTop()-16;
  settingsDialog.scrollTop=panel.id==='folderPanel'?0:settingsDialog.scrollTop+offset;
  settingsJump={position:settingsDialog.scrollTop,link:settingLinks.find(link=>link.getAttribute("aria-controls")===panel.id)};
  selectSettingSection();
}
for(const link of settingLinks)link.onclick=()=>jumpSetting(document.getElementById(link.getAttribute('aria-controls')));
settingsDialog.addEventListener('scroll',selectSettingSection,{passive:true});
$('#settingsButton').onclick=()=>{
  if(!unlockEvent())return;
  settingsDialog.showModal();
  showEventSettings();
  settingsJump=null;
  settingsDialog.scrollTop=0;
  selectSettingSection();
};

async function showGameTrash() {
  if (!root || !editingEnabled) throw new Error('保存先に接続して編集モードを有効にしてください。');
  const rows = $('#gameTrashRows');
  rows.replaceChildren();
  if (!$('#gameTrash').open) $('#gameTrash').showModal();
  const list = await library.scan(root, await library.loadMetadata(root), {includeDeleted:true});
  const deleted = list.filter(game => game.deletedAt);
  if (!deleted.length) rows.textContent = '削除した作品はありません。';
  for (const game of deleted) {
    const item = document.createElement('section');
    item.className = 'maintenance-item';
    const title = document.createElement('strong');
    title.textContent = game.title;
    const date = document.createElement('p');
    date.textContent = new Date(game.deletedAt).toLocaleString('ja-JP');
    const restore = document.createElement('button');
    restore.type = 'button';
    restore.className = 'secondary';
    restore.textContent = '一覧に戻す';
    restore.disabled = !!game.settingsError || !!game.contentPending || pendingSettings(game.path);
    restore.onclick = () => {
      if (restore.disabled || pendingSettings(game.path)) return;
      return writeAction(async () => {
        await requireLibraryConnection();
        await library.setGameDeleted(root, game, false);
        await savedResult('作品を一覧に戻しました。');
        await showGameTrash();
        return '作品を一覧に戻しました。';
      });
    };
    item.append(title, date, restore);
    rows.append(item);
  }
}

$('#libraryMaintenanceActions').hidden = launcherEdition === 'player';
$('#gameTrashButton').onclick = () => action(showGameTrash);
$('#sharePlaying').onclick = async () => {
  if (busy || !editingEnabled || !openedGame) return;
  const source = root, game = openedGame;
  try {
    const destination = await window.showDirectoryPicker({mode:'readwrite',id:'game-portal-class-library'});
    if (source !== root || game.id !== openedGame?.id) throw new Error('開いている作品が変わりました。');
    if (await source.isSameEntry?.(destination) || await source.resolve?.(destination) ||
        await destination.resolve?.(source) || await source.containsBackupDestination?.(destination) ||
        await destination.containsBackupDestination?.(source)) {
      throw new Error('現在の保管先とは別の教室用フォルダーを選んでください。');
    }
    if (!confirm('「' + game.title + '」のプレイ用ファイルを「' + destination.name + '」へコピーしますか？ 共有範囲はこのフォルダーのアクセス権限で管理します。')) return;
    await action(async () => {
      if (source !== root || game.id !== openedGame?.id) throw new Error('開いている作品が変わりました。');
      await requireLibraryConnection();
      const current = games.find(item => item.id === game.id && item.path === game.path);
      if (!current || current.settingsError || current.contentPending || current.kind === 'exe') throw new Error('共有できる作品の状態を確認してください。');
      const actual = await library.loadGameSettings(source, current.path);
      if (actual.text !== current.settingsText) throw new Error('作品を更新してから共有してください。');
      const destinationId = await library.ensureLibraryId(destination);
      if (destinationId === localLibrary) throw new Error('同じライブラリIDが割り当てられています。教室用の別フォルダーを選んでください。');
      if (settingsReceipts.some(receipt => receipt.libraryId === destinationId && receipt.kind === 'post')) {
        throw new Error('共有先に保存結果が未確認の作品があります。共有先を開いて確認してください。');
      }
      let files;
      if (current.kind === 'html' && current.path.includes('/')) {
        const tree = await library.readTree(current.folder,new Map(),{fileBacked:true});
        files = [...tree].filter(([name]) => !/\.(?:sb3|godot)$/i.test(name)).map(([name,bytes]) => {
          const file = new File([bytes],name.split('/').at(-1));
          Object.defineProperty(file,'webkitRelativePath',{value:'shared/' + name});
          return file;
        });
      } else files = [await current.handle.getFile()];
      await improvements.checkUpload(files,library,preview,maintenance.localResources);
      await library.postGame(destination,files,preview,() => {},{
        libraryId: destinationId,
        values:{
          title:current.title,tags:current.tags,developmentEnvironment:current.developmentEnvironment,
          author:current.author,group:current.group,description:current.description,
          instructions:current.instructions,thumbnail:typeof current.thumbnail === 'string' ? current.thumbnail : null,
        },
      });
      return '教室用フォルダーに共有しました。';
    });
  } catch (error) {
    if (error.name !== 'AbortError') reportError(error);
  }
};
$('#deletePlaying').onclick = () => {
  const game = openedGame;
  if (!game || !editingEnabled || pendingSettings(game.path)) return;
  if (!confirm('「' + game.title + '」をゲーム一覧から削除しますか？')) return;
  if (!confirm('削除した作品は「設定」の「削除した作品を見る」から戻せます。削除しますか？')) return;
  return writeAction(async () => {
    await requireLibraryConnection();
    await $('#closePlayer').onclick();
    if ($('#player').open) return;
    await library.setGameDeleted(root, game, true);
    return savedResult('作品を削除しました。設定から復元できます。');
  });
};
function teacherReport(){
  const current=compatibilityTools.LAUNCHER_VERSION;
  const checks=[
    recoveryStatus==='前回の終了を確認できません'&&'前回のゲームの保存状態を確認してください。',
    health.playback==='failed'&&'ゲームファイルと保存先を確認してください。',
    compatibilityProblem&&'互換性の警告を解消してから編集してください。',
    recordedVersions.some(v=>v!==current)&&'共有先を使うPCの版を確認してください。',
    (pendingSave||flushing)&&'保存完了まで画面を閉じないでください。',
    settingsReceipts.length&&'作品設定の保存結果を確認してください。',
    sharedSaveIssues.size&&'設定の「セーブの共有」を確認してください。',
    health.storage==='low'&&'端末の空き容量を確認してください。',
    (!root||folderRecovery||syncPaused||automaticConnectionPaused)&&'保存先と接続状態を確認してください。'
  ].filter(Boolean);
  return [
    'GAME PORTAL　講師向け診断　'+new Date().toISOString(),
    '使用版　v'+current+'　'+(launcherEdition==='player'?'プレイ用':'クリエイター用'),
    '表示　'+(presetLow?'軽量設定':limitedHardware?'自動軽量':'標準'),
    '保存先　'+(!root?'未接続':folderRecovery?'復旧待ち':automaticConnectionPaused||syncPaused?'自動処理停止中':'接続中'),
    '一覧の作品数　'+games.length,
    '作品の保存版　'+(recordedVersions.join(' / ')||'記録なし'),
    '終了確認　'+recoveryStatus,
    '保存結果の確認待ち　'+settingsReceipts.length+' 件',
    '共有セーブの要確認　'+sharedSaveIssues.size+' 件',
    '直近のエラー番号　'+(recentErrorCodes.map(e=>e.number).join(' / ')||'なし'),
    '確認事項',...(checks.length?checks:['現在検出した要確認項目はありません。'])
  ].join('\n');
}
$('#htmlGuide').textContent='EXEを起動できない場合は全版ZIPを展開し、HTML → '+(launcherEdition==='player'?'プレイ用 → GAME-PORTAL-PLAY.html':'クリエイター用 → GAME-PORTAL.html')+' をChromeで開きます。保存先を選び直してください。端末内のセーブは自動移行されません。';
$('#teacherTools').ontoggle=()=>{if($('#teacherTools').open)$('#teacherSummary').textContent=teacherReport();};
$('#teacherDownload').onclick=()=>{
  const report=teacherReport();$('#teacherSummary').textContent=report;
  const url=URL.createObjectURL(new Blob(['\ufeff',report],{type:'text/plain;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download='GAME-PORTAL-report.txt';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
};
$('#exportDiagnostics').onclick=()=>{
  const blob=new Blob([JSON.stringify({version:compatibilityTools.LAUNCHER_VERSION,edition:launcherEdition,connected:!!root,lowResourceMode,health,errors:recentErrorCodes},null,2)+'\n'],{type:'application/json'});
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='game-portal-diagnostics.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
};
$('#homeLink').onclick=event=>{
  event.preventDefault();if(busy||starting||closingPlayer||!confirmEditClose())return;
  return action(async()=>{
    if(!await flushSave())return;
    if($('#player').open){await $('#closePlayer').onclick();if($('#player').open)return;}
    for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
    resetSearch();await render();window.scrollTo({top:0});$('#homeLink').focus();
  },false,true);
};
async function chooseFromHome(button, choose) {
  const previousFolder = root;
  await choose();
  if (!root || root === previousFolder || (document.activeElement !== document.body && document.activeElement !== button)) return;
  const next = [$('#emptyPost'), $('#emptyEdit'), $('#emptyOtherFolder')].find(candidate=>!candidate.hidden&&!candidate.disabled);
  ($('.game-title-link') || next || $('#libraryTitle')).focus({preventScroll:true});
}
$('#setupFolder').onclick = () => chooseFromHome($('#setupFolder'), ()=>(remembered||nativeRetry)&&!$('#reconnect').hidden?$('#reconnect').onclick():$('#chooseFolder').onclick());
function updateEmptyState() {
  const emptyFolder = !!root && games.length === 0;
  const canAdd = emptyFolder && launcherEdition === 'creator' && !root.nativeReadOnly;
  const canEdit = canAdd && !syncPaused && !compatibilityProblem;
  $('#emptyTitle').textContent = !root
    ? starting && remembered ? '保存先に接続しています…' : 'フォルダーを選んで遊ぶ'
    : emptyFolder ? 'このフォルダーにゲームがありません' : 'ゲームが見つかりません';
  if(!nativeBridge&&!root&&remembered?.name&&!$('#reconnect').hidden&&!starting)
    $('#emptyTitle').textContent='前回の保存先：'+remembered.name;
  $('#empty').hidden = starting;
  $('#setupFolder').hidden = starting || !!root;
  $('#empty').textContent = !root
    ? 'ゲームが入ったフォルダーを選び、表示されたゲームのカードを押すと遊べます。フォルダーはここにドラッグしても開けます。'
    : !emptyFolder ? '検索する言葉や選択したタグを変えてみてください。'
    : canEdit ? 'このフォルダーにゲームを追加するか、別のフォルダーを選べます。'
    : 'ゲームが入った別のフォルダーを選んでください。';
  $('#emptyHelp').hidden = starting || !!root;
  const resume=!nativeBridge&&!root&&!starting&&remembered&&!$('#reconnect').hidden;
  $('#emptyOtherFolder').hidden = starting || (!emptyFolder&&!resume);
  if(!nativeBridge&&!root&&!starting){
    const shortcut=/Mac/.test(navigator.platform)?'⌘D':'Ctrl+D';
    const pausedHint=remembered?'「前回の保存先を開く」で再接続できます。':'「ゲームのフォルダーを選ぶ」で接続できます。';
    $('#empty').textContent=(automaticConnectionPaused?'自動接続を停止中です。'+pausedHint:resume
      ? 'Enter または「前回の保存先を開く」で再接続します。共有先が変わった場合は別のフォルダーを選べます。'
      : 'Enterでゲームのフォルダーを選ぶか、ここへドラッグしてください。ゲームのカードを押すと遊べます。')
      +' '+shortcut+' でこのページをブックマークできます。';
  }
  $('#emptyEdit').hidden = starting || !canEdit || editingEnabled;
  $('#emptyPost').hidden = starting || !canEdit || !editingEnabled;
}
function resetSearch(){clearTimeout(searchTimer);tagLimit=120;renderLimit=cardBatch;$('#search').value='';$('#tagSearch').value='';$('#tagCategory').value='';selectedTags.clear();$('#searchScope').value='all';$('#kindFilter').value='';$('#environmentFilter').value='';$('#tagMatch').value='all';$('#sortGames').value=defaultGameSort();$('#libraryView').value='all'; }
$('#clearFilters').onclick = () => { resetSearch();render().catch(e => reportError(e));$('#search').focus(); };
$('#emptyReset').onclick=()=>$('#clearFilters').click();
$('#emptyPost').onclick=()=>$('#postButton').click();
$('#emptyOtherFolder').onclick=()=>chooseFromHome($('#emptyOtherFolder'),()=>$('#chooseFolder').onclick());
$('#emptyHelp').onclick=()=>$('#helpButton').click();
$('#emptyEdit').onclick=()=>{
  $('#settingsButton').click();
  $('#enableEditing').focus();
};
let activeFilterSignature=null;
function renderActiveFilters(){
  const filters=[];
  if($('#search').value.trim())filters.push(['キーワード：'+$('#search').value.trim(),()=>$('#search').value='']);
  for(const [id,defaultValue,label]of [['searchScope','all','検索対象'],['kindFilter','','形式'],['environmentFilter','','環境'],['tagMatch','all','タグ条件'],['sortGames',defaultGameSort(),'並び順'],['libraryView','all','表示']]){
    const input=$('#'+id);if(input.value!==defaultValue&&!(id==='sortGames'&&$('#libraryView').value==='recent'))filters.push([label+'：'+input.selectedOptions[0].textContent,()=>input.value=defaultValue]);
  }
  if($('#tagSearch').value)filters.push(['タグ候補の検索：'+$('#tagSearch').value,()=>$('#tagSearch').value='']);
  if($('#tagCategory').value)filters.push(['タグ候補の分類：'+$('#tagCategory').value,()=>$('#tagCategory').value='']);
  for(const tag of selectedTags)filters.push(['タグ：'+tag,()=>selectedTags.delete(tag)]);
  const context=[$('#search').value.trim()&&$('#searchScope').value==='all'?'検索対象：すべて':'',selectedTags.size&&$('#tagMatch').value==='all'?'タグ条件：すべて一致':''].filter(Boolean);
  const signature=JSON.stringify([context,filters.map(([label])=>label)]);
  if(signature===activeFilterSignature)return;
  const area=$('#activeFilters'),focused=area.contains(document.activeElement)?document.activeElement.getAttribute('aria-label'):null;
  activeFilterSignature=signature;
  $('#filterCount').textContent=filters.length?`条件 ${filters.length}件`:'';
  area.hidden=!filters.length;area.replaceChildren();
  for(const text of context){const span=document.createElement('span');span.className='filter-context';span.textContent=text;area.append(span);}
  for(const [label,clear]of filters){const b=document.createElement('button');b.className='filter-chip';b.textContent=label+' ×';b.setAttribute('aria-label',label+'を解除');b.onclick=()=>{clear();render().catch(e=>reportError(e));$('#search').focus();};area.append(b);}
  if(focused){
    const remaining=[...area.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===focused);
    (remaining||$('#search')).focus({preventScroll:true});
  }
}
for(const id of ['searchScope','kindFilter','environmentFilter','tagMatch','sortGames'])$('#'+id).onchange=()=>render().catch(e=>reportError(e));
function folderErrorDetail(error){
 const info=recordFailure(error);
 $('#folderSelectionError').hidden=false;$('#folderSelectionError').open=false;
 $('#folderSelectionErrorText').textContent='v'+compatibilityTools.LAUNCHER_VERSION+' / '+info.number+' / '+info.code+'\n'+errorTools.recoveryHint(info.code)+'\n'+info.details;
}
function requestFolderPermission(handle,mode,signal=null){
 const restricted=error=>error?.name==='SecurityError';
 const adapt=error=>{
  if(restricted(error)){
   automaticPermissionAttempted=true;writePermissionRestricted=true;folderErrorDetail(error);$('#folderSelectionHelp').open=true;
   const message=new Error(launcherEdition==='player'?'この画面ではアクセス許可を更新できません。「設定」から現在と同じ保存先を選び直してください。':'この画面ではアクセス許可を更新できません。「設定」の「同じ保存先を選んで編集を許可」で、現在の保存先を選び直してください。');message.name='SecurityError';message.code='FOLDER_PERMISSION_CONTEXT';return message;
  }
  return error;
 };
 const recover=async error=>{
   signal?.throwIfAborted();
   // A restricted permission prompt does not revoke a grant already held by
   // this handle. Querying it never opens a prompt or grants extra access.
   if(restricted(error))try{if(await handle.queryPermission({mode})==='granted')return 'granted';}catch{}
   signal?.throwIfAborted();
   throw adapt(error);
 };
 try{return Promise.resolve(handle.requestPermission({mode})).catch(recover);}catch(error){return recover(error);}
}
function prepareFolderSelection(){
  if(busy)return false;
  if(starting)cancelFolderConnection();
  // Only a successful connection should resume paused background work.
  folderRecoveryAbort?.abort();folderWatchAbort?.abort();
  return true;
}
function openFolderSelection(selection,homePicker=false) {
  return action(async()=>{
    const {handle,error}=await selection;
    // Chrome can also abort a protected directory. Offer another route without
    // swallowing permission errors or aborts during the subsequent library read.
    if(homePicker&&error?.name==='AbortError'){
      return 'フォルダーは変更していません。もう一度選ぶか、ゲームのフォルダーをここへドラッグしてください。';
    }
    if(error){
      $('#folderSelectionHelp').open=true;
      if(!$('#settings').open)$('#settings').showModal();
      folderErrorDetail(error);
      if(error.name==='AbortError')throw new Error('フォルダー選択が完了しませんでした。選び直すか、下の枠へ保存先フォルダーをドラッグしてください。',{cause:error});
      if(error.name==='SecurityError'||error.name==='NotAllowedError')throw new Error('Chromeがフォルダーへのアクセスを許可しませんでした。ChromeでHTMLを直接開き、ゲーム専用フォルダーを選ぶか、下の枠へドラッグしてください。',{cause:error});
      throw error;
    }
    if(!handle||handle.kind!=='directory')throw new Error('ファイルではなく、ゲームを保管しているフォルダーを1つドラッグしてください。');
    const controller=new AbortController();manualConnection=controller;nativeReadControls();
    const idle=readTasks.readIdleDeadline(30000,()=>controller.abort(uiError('保存先から応答がありません。選び直すか、もう一度ドラッグしてください。','TimeoutError')));
    const finishReading=()=>{idle.stop();if(manualConnection===controller)manualConnection=null;nativeReadControls();};
    let connectionMessage='';
    try{connectionMessage=await connect(handle,false,false,false,controller.signal,{readOnlySelection:true,manualSelection:true,finishReading,onActivity:idle.pulse});}catch(error){
      $('#folderSelectionHelp').open=true;
      if(!$('#settings').open)$('#settings').showModal();
      if(error.name==='AbortError')throw new Error('フォルダーは選択されましたが、接続処理が中断しました。保存先への接続とアクセス権を確認してください。詳細：'+error.message);
      throw error;
    }finally{finishReading();}
    $('#settings').close();
    $('#folderSelectionHelp').open=false;$('#folderSelectionError').hidden=true;$('#folderSelectionErrorText').textContent='';
    return connectionMessage;
  },true);
}
$('#chooseFolder').onclick = () => {
  if(!prepareFolderSelection())return;
  // Open the picker in the click itself; waiting for sync can lose user activation.
  let selection;
  try{
    if(!window.showDirectoryPicker)throw new Error('フォルダー選択に対応したPC版Chromeを使用してください。');
    // Avoid restoring a picker-ID location or passing a stale directory handle.
    selection=Promise.resolve(window.showDirectoryPicker({mode:launcherEdition!=='player'&&editingPreference?'readwrite':'read'})).then(handle=>({handle}),error=>({error}));
  }catch(error){selection=Promise.resolve({error});}
  return openFolderSelection(selection,!nativeBridge&&!$('#settings').open);
};
const folderDrop=$('#folderDrop');
folderDrop.ondragover=event=>{event.preventDefault();if(event.dataTransfer)event.dataTransfer.dropEffect=busy?'none':'link';};
folderDrop.ondrop=event=>{
  event.preventDefault();event.stopPropagation();if(!prepareFolderSelection())return;
  let selection;
  try{
    const items=[...(event.dataTransfer?.items||[])].filter(item=>item.kind==='file');
    if(items.length!==1)throw new Error('ゲームを保管しているフォルダーを1つドラッグしてください。');
    if(!items[0].getAsFileSystemHandle)throw new Error('このChromeではドラッグ接続を利用できません。「フォルダーを選ぶ」を使ってください。');
    // The data store is only available in this drop event; acquire before awaits.
    selection=Promise.resolve(items[0].getAsFileSystemHandle()).then(handle=>({handle}),error=>({error}));
  }catch(error){selection=Promise.resolve({error});}
  return openFolderSelection(selection);
};
// A new PC can connect from the home screen without opening Settings.
$('#emptyState').ondragover=event=>{
  if(!root)return folderDrop.ondragover(event);
  event.preventDefault();if(event.dataTransfer)event.dataTransfer.dropEffect='none';
};
$('#emptyState').ondrop=event=>{
  if(!root)return folderDrop.ondrop(event);
  event.preventDefault();
};
const reconnectHint='ホームの再接続ボタンを押し、Chromeでアクセスを許可してください。';
async function retryNativeConnection(){
  const controller=new AbortController();nativeReadAbort=controller;nativeRetry=true;
  const timer=setTimeout(()=>controller.abort(new Error('自動接続を待ち続けています。NASや起動補助を確認して、もう一度試してください。')),12000);
  try{
    const handle=await readTasks.readWithSignal(()=>nativeTools.nativeFolder(nativeBridge,compatibilityTools.LAUNCHER_VERSION,controller.signal,{onPendingChange:nativeReadControls}),controller.signal);
    if(!handle)throw new Error('GAME-PORTAL-FOLDER.txtに保存先を設定してください。「設定」からフォルダーを選んでも使えます。');
    await readTasks.readWithSignal(()=>connect(handle,false,true,false,controller.signal,{expectedLibrary:root?.nativeReadOnly?localLibrary:null,preserveSearch:!!root}),controller.signal);
    controller.signal.throwIfAborted();$('#settings').close();
  }finally{clearTimeout(timer);if(nativeReadAbort===controller)nativeReadAbort=null;}
}
async function connectRememberedRead(handle,shared=false,options={}){
 const controller=new AbortController(),abort=()=>controller.abort(options.signal.reason);
 if(options.signal?.aborted)abort();else options.signal?.addEventListener('abort',abort,{once:true});
 const idle=readTasks.readIdleDeadline(12000,()=>controller.abort(uiError('保存先への接続を中止しました。もう一度接続するか、設定から保存先を選び直してください。','TimeoutError')));
 try{await connect(handle,false,true,shared,controller.signal,{...options,onActivity:()=>{idle.pulse();options.onActivity?.();},finishReading:()=>{idle.stop();options.finishReading?.();}});controller.signal.throwIfAborted();if(!options.signal)$('#settings').close();if($('#status').textContent===reconnectHint)status('');}
 finally{idle.stop();options.signal?.removeEventListener('abort',abort);}
}
$('#retryNativeConnection').onclick=()=>{if(!busy&&!starting&&nativeBridge&&(!root||root.nativeReadOnly))return action(()=>retryNativeConnection(),true);};
$('#reconnect').onclick = () => {
  if(!busy&&!starting&&nativeBridge&&nativeRetry&&(!root||root.nativeReadOnly))return action(()=>retryNativeConnection(),true);
  if(busy||starting||!remembered)return;
  const handle=remembered,expectedLibrary=handle===root?localLibrary:null,preserveSearch=handle===root;
  // Ask in the trusted gesture, before any await; browsing only needs read access.
  let permission;try{permission=Promise.resolve(requestFolderPermission(handle,'read')).then(value=>({value}),error=>({error}));}catch(error){permission=Promise.resolve({error});}
  return action(async()=>{const result=await permission;if(result.error)throw result.error;if(result.value!=='granted'){
    automaticPermissionAttempted=true;
    if(!nativeBridge&&!root)syncStatus('もう一度試すには「前回の保存先を開く」を押してください。許可画面が出ない場合は「別のフォルダーを選ぶ」で同じ保存先を選び直せます。');
    throw new Error('保存先へのアクセスを許可してください。');
  }
  await connectRememberedRead(handle,false,{expectedLibrary,preserveSearch});},true);
};
let automaticPermissionAttempted=false;
function requestRememberedFromHome(event){
  if(event.type==='keydown'&&(event.isComposing||event.repeat||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey))return;
  if(event.isTrusted&&event.key==='Enter'&&event.target===document.body&&htmlLauncher&&!nativeBridge&&!root&&!remembered&&!busy&&!starting&&!automaticConnectionPaused&&!compatibilityProblem&&!$('#setupFolder').hidden&&!document.querySelector('dialog[open]')){
    event.preventDefault();
    $('#setupFolder').click();
    return;
  }
  const explicitRetry=htmlLauncher&&!nativeBridge&&!root&&event.target===document.body&&event.key==='Enter'&&!$('#setupFolder').hidden;
  if(!event.isTrusted||automaticConnectionPaused||(automaticPermissionAttempted&&!explicitRetry)||starting||busy||!remembered||remembered.nativeReadOnly||activePlay||pendingSave||flushing||settingsReceipts.length||contentTarget?.contentPending||games.some(game=>game.contentPending)||compatibilityProblem||$('#reconnect').hidden||document.querySelector('dialog[open]')||event.target.closest('button,a,input,select,textarea,summary'))return;
  if(event.type==='keydown'&&!['Enter',' '].includes(event.key))return;
  if(event.type==='pointerdown'&&event.button!==0)return;
  if(!document.querySelector('main').contains(event.target)&&event.target!==document.body)return;
  automaticPermissionAttempted=true;
  if(explicitRetry){event.preventDefault();$('#setupFolder').click();return;}
  void $('#reconnect').onclick();
}
document.addEventListener('pointerdown',requestRememberedFromHome,{capture:true});
document.addEventListener('keydown',requestRememberedFromHome,{capture:true});
$('#homeReconnect').onclick=()=>$('#reconnect').onclick();
$('#refresh').onclick = () => action(async()=>{await refresh();return '一覧を更新しました。';});
$('#search').oninput = () => {
  clearTimeout(searchTimer);
  renderReadAbort?.abort();
  renderLimit=cardBatch;
  searchTimer=setTimeout(()=>render().catch(e=>reportError(e)),100);
};
$('#tagSearch').oninput=()=>{tagLimit=120;render().catch(e=>reportError(e));};$('#tagCategory').onchange=()=>{tagLimit=120;render().catch(e=>reportError(e));};
$('#loadMore').onclick=()=>{renderLimit+=cardBatch;render().catch(e=>reportError(e));};
function updatePostSelection() {
  const bytes=postSelection.reduce((sum,file)=>sum+file.size,0);
  $('#postSummary').hidden=!postSelection.length;$('#postCheck').hidden=!postSelection.length;$('#postDetails').hidden=!postSelection.length;
  $('#postSummary').textContent=postSelection.length ? `${postSelection.length}ファイル・${(bytes/1024/1024).toFixed(2)} MB\n${postSelection[0].webkitRelativePath?.split('/')[0] || postSelection[0].name}\n追加先：${root?.name || '未選択'}` : 'ファイルまたはフォルダーを選んでください。まだ追加されていません。';
  $('#confirmPost').disabled=!postCheck?.valid||!root||!editingEnabled||settingsReceipts.some(a=>a.libraryId===localLibrary&&a.kind==='post');
}
function renderPostCheck(result){
  const warnings=[...result.external.map(url=>'外部URL：'+url+'（オフライン実行では通常利用できません）'),...result.unverified];
  $('#postTechnicalCheck').textContent=`基本チェック完了：起動 ${result.entry}・選択 ${result.count}ファイル・参照元 ${result.checkedFiles}件`+(result.expandedBytes===null?'':`・展開／合計 ${(result.expandedBytes/1024/1024).toFixed(2)} MB`)+`。検出できた参照に不足はありません。${warnings.length?`未確認・外部参照 ${warnings.length}件があります。`:'ゲーム内動作は未確認です。'}追加後に起動確認してください。`;
  $('#postCheck').textContent=warnings.length?'確認が必要なことが'+warnings.length+'件あります。':'ファイルを確認しました。追加後に動くか確かめてください。';
  $('#postWarnings').hidden=!warnings.length;$('#postWarnings summary').textContent=`確認が必要なこと（${warnings.length}件）`;$('#postWarningList').replaceChildren();
  for(const warning of warnings.slice(0,30)){const item=document.createElement('li');item.textContent=warning.slice(0,1000);$('#postWarningList').append(item);}if(warnings.length>30){const item=document.createElement('li');item.textContent='ほか'+(warnings.length-30)+'件。未確認の参照は実行して確認してください。';$('#postWarningList').append(item);}
}
function matchesCheckedFiles(selection, fileInput, directoryInput) {
  const current=[...$(fileInput).files,...$(directoryInput).files];
  return selection.length>0 && selection.length===current.length &&
    selection.every((file,index)=>file===current[index]);
}
function resetPostSelection() {
  postCheckController?.abort();
  postCheckRevision++;
  postSelection=[];
  postCheck=null;
  $('#postFiles').value='';
  $('#postDirectory').value='';
  $('#postAttachments').value='';
  $('#postAttachments').closest('details').open=false;
  $('#postDetails').open=false;
  $('#postTechnicalCheck').textContent='';
  $('#postWarnings').hidden=true;
  $('#postWarnings').open=false;
  $('#postWarningList').replaceChildren();
  $('#postCheck').textContent='選択後に起動ファイルと不足ファイルを確認します。';
  updatePostSelection();
}
$('#postButton').onclick = () => {
  if (!editingEnabled || !root || $('#post').open) return;
  resetPostSelection();
  $('#post').showModal();
  status('');
};
document.querySelectorAll('[data-close]').forEach(button => button.onclick = () => {const dialog=button.closest('dialog');if(busy&&['post','edit','capture','history','saveVerification','updateContent','saveBackups','information','attachments','distribution','libraryBackup'].includes(dialog.id)){status('処理中です。完了するまでお待ちください。');return;}if(dialog.id==='edit'&&!confirmEditClose())return;if(dialog.id==='attachments'&&!confirmPendingMaterials())return;dialog.close();});
document.querySelectorAll('#post,#edit,#capture,#history,#saveVerification,#updateContent,#saveBackups,#information,#attachments').forEach(dialog=>dialog.addEventListener('cancel',event=>{if(busy||(dialog.id==='edit'&&!confirmEditClose())||(dialog.id==='attachments'&&!confirmPendingMaterials()))event.preventDefault();}));
for (const id of ['postFiles', 'postDirectory']) $( '#' + id).onchange = event => {
  if(busy||!$('#post').open)return;
  const selected=[...event.target.files];
  if(!selected.length && ($('#postFiles').files.length || $('#postDirectory').files.length))return;
  postSelection=selected;postCheck=null;$('#postTechnicalCheck').textContent='';$(id==='postFiles'?'#postDirectory':'#postFiles').value='';updatePostSelection();
  postCheckController?.abort();
  const revision=++postCheckRevision;$('#postCheck').textContent='ファイルを確認しています…';
  $('#postWarnings').hidden=true;
  $('#postWarningList').replaceChildren();
  if(!selected.length)return;
  postCheckController=new AbortController();
  improvements.checkUpload(selected,library,preview,maintenance.localResources,{
    signal:postCheckController.signal,
    onBytes:archiveProgress(detail=>{if(revision===postCheckRevision)$('#postCheck').textContent='ZIPを確認中：'+detail;})
  }).then(result=>{if(revision!==postCheckRevision)return;postCheck={valid:true,...result};renderPostCheck(result);updatePostSelection();}).catch(error=>{if(revision!==postCheckRevision)return;postCheck={valid:false};$('#postCheck').textContent=recordFailure(error).display;updatePostSelection();});
};
// Native close events can be delivered after the next dialog has opened.
$('#post').addEventListener('close',()=>{if(!$('#post').open)resetPostSelection();});
function resetContentSelection() {
  contentCheckController?.abort();
  contentCheckRevision++;
  contentCheck=null;
  contentSelection=[];
  $('#updateFiles').value='';
  $('#updateDirectory').value='';
  $('#updateWarnings').hidden=true;
  $('#updateWarningList').replaceChildren();
  contentControls();
}
$('#updatePlaying').onclick=()=>{
  if(!editingEnabled||!openedGame||$('#updateContent').open||!updateTools.canUpdateGame(openedGame)||pendingSettings(openedGame.path))return;
  contentTarget=games.find(g=>g.id===openedGame.id&&g.path===openedGame.path)||openedGame;
  resetContentSelection();
  $('#updateTarget').textContent=contentTarget.title+'（現在の起動ファイル：'+contentTarget.entry+'）';
  $('#updateCheck').textContent=contentTarget.contentPending?'更新結果未確認です。再更新せず「更新状態を確認」を押してください。':'新しいゲームを選んでください。選択だけでは保存しません。';
  $('#updateContent').showModal();
};
for(const id of ['updateFiles','updateDirectory'])$('#'+id).onchange=event=>{
  if(busy||!$('#updateContent').open)return;
  const files=[...event.target.files];
  if(!files.length){
    if($('#updateFiles').files.length || $('#updateDirectory').files.length)return;
    resetContentSelection();
    $('#updateCheck').textContent='新しいゲームを選んでください。選択だけでは保存しません。';
    return;
  }
  contentSelection=files;contentCheck=null;
  $('#'+(id==='updateFiles'?'updateDirectory':'updateFiles')).value='';contentCheckController?.abort();contentCheckController=new AbortController();
  const revision=++contentCheckRevision;contentControls();$('#updateCheck').textContent='更新前チェック中…（まだ本体を変更していません）';$('#updateWarnings').hidden=true;
  contentPreflight(files,library,preview,{
    signal:contentCheckController.signal,
    onBytes:archiveProgress(detail=>{if(revision===contentCheckRevision)$('#updateCheck').textContent='更新ZIPを確認中：'+detail;})
  }).then(result=>{
    if(revision!==contentCheckRevision)return;contentCheck={valid:true,...result};$('#updateCheck').textContent=`チェック完了：${result.entry} / ${result.count}ファイル / ${(result.bytes/1024/1024).toFixed(2)}MB`;
    const warnings=[...result.external,...result.unverified];$('#updateWarningList').replaceChildren(...warnings.map(message=>{const item=document.createElement('li');item.textContent=message;return item;}));$('#updateWarnings').hidden=!warnings.length;contentControls();
  }).catch(error=>{if(revision!==contentCheckRevision)return;contentCheck={valid:false};$('#updateCheck').textContent=recordFailure(error).display;contentControls();});
};
$('#updateContent').addEventListener('close',()=>{if(!$('#updateContent').open)resetContentSelection();});
async function withStoppedSave(game,operation){
  const session=activePlay;
  if(session&&(session.libraryId!==localLibrary||session.game.id!==game.id))throw new Error('ゲームが切り替わっています。画面を開き直してください。');
  // Keep the play lock while final saves and the backup transaction commit.
  const release=session?null:await localState.acquirePlaySession(localLibrary,game.id);let stopped=false;
  try{
    if(!await saveBeforeLeavingPlayer())throw new Error('このPCへのセーブを完了してから操作してください。');
    if(stopGame){stopGame();stopGame=null;}stopped=true;playRevision++;
    $('#frame').hidden=true;$('#saveTools').hidden=true;$('#retryPlaying').hidden=false;
    if(!await flushSave())throw new Error('セーブの保存を完了できませんでした。');
    return await operation();
  }finally{if(stopped&&activePlay===session)stopPlayer();release?.();}
}
async function stopForContentUpdate(reason='before-update'){
  await requireLibraryConnection(true);if(!editingEnabled||!contentTarget||pendingSettings(contentTarget.path))throw new Error('編集を有効にし、保存結果未確認の設定を先に確認してください。');
  const game=contentTarget,libraryId=localLibrary;
  try{await withStoppedSave(game,()=>localState.backupLocalSave(libraryId,game.id,reason,game.contentRevision||'original'));}
  catch(error){const recovery=stopGame?'ゲーム画面を閉じずに保存を再試行してください。':'「起動を再試行」で再開できます。';throw new Error('セーブを退避できなかったため、本体は変更していません。このPCの保存領域を確認してください。'+recovery+error.message,{cause:error});}
}
const contentPreflight=async(files,tools,packageTools,options)=>{
  const check=await improvements.checkUpload(files,tools,packageTools,maintenance.localResources,options);
  if(check.kind==='exe')throw new Error('EXEは「ゲームを追加」から追加してください。本体の入れ替えはゲームを終了してから保管フォルダーで行ってください。');
  return check;
};
$('#confirmContentUpdate').onclick=()=>writeAction(async()=>{
  if(!contentCheck?.valid||contentTarget?.contentPending)throw new Error('更新前チェックと前回の更新結果を確認してください。');
  if(!matchesCheckedFiles(contentSelection,'#updateFiles','#updateDirectory')){
    resetContentSelection();
    $('#updateCheck').textContent='ファイルを選び直してください。';
    throw Error('選択が変わったため、ゲームを停止せず更新を中止しました。');
  }
  const files=[...contentSelection],game=contentTarget;await stopForContentUpdate();
  await updateTools.replaceGameContent(root,game,files,localLibrary,library,preview,contentPreflight,progress=>status(`更新ファイルを準備しています：${progress.current} / ${progress.total}`));
  $('#updateContent').close();return savedResult('ゲーム本体の更新を確認しました。情報・ID・セーブは保持し、更新前のセーブを退避しました。「起動を再試行」で新版を開けます。');
});
$('#restoreContent').onclick=()=>writeAction(async()=>{
  const game=contentTarget;await stopForContentUpdate('before-content-restore');await updateTools.restoreGameContent(root,game,localLibrary,library);
  $('#updateContent').close();return savedResult('前のゲーム本体へ戻しました。ゲーム情報は保持し、変更前のセーブを退避しました。「起動を再試行」で開けます。');
});
$('#verifyContentUpdate').onclick=()=>writeAction(async()=>{
  await requireLibraryConnection(true);if(!editingEnabled)throw new Error('確認記録を更新するには編集を有効にしてください。');
  const result=await updateTools.verifyContentUpdate(root,contentTarget,localLibrary,library);
  await refresh();contentTarget=games.find(g=>g.id===contentTarget.id&&g.path===contentTarget.path)||contentTarget;contentControls();
  return result.state==='confirmed'?'本体更新が保存済みであることを確認しました。再更新は不要です。':result.state==='not-saved'?'本体更新は反映されていません。元の本体を保持しています。必要なら手動で更新してください。':result.state==='changed'?'現在の本体設定は確認記録と異なります。他の変更を上書きせず、フォルダーの更新設定を確認してください。':'確認待ちの本体更新はありません。';
});
$('#confirmPost').onclick=()=>writeAction(async()=>{
  await requireLibraryConnection(true);
  if (!root || !editingEnabled) throw new Error('設定で追加・編集を有効にしてください。');
  if(settingsReceipts.some(a=>a.libraryId===localLibrary&&a.kind==='post'))throw new Error('投稿済みの可能性がある作品があります。先に保存結果を確認してください。');
  const selected=[...postSelection];if(!selected.length)throw new Error('追加する作品を選んでください。');
  if(!postCheck?.valid)throw new Error('投稿前チェックを完了してから追加してください。');
  if(!matchesCheckedFiles(selected,'#postFiles','#postDirectory')){
    postCheck=null;postSelection=[];updatePostSelection();
    throw Error('選択が変わったため、追加を中止しました。ファイルを選び直してください。');
  }
  const attachments=[...$('#postAttachments').files];
  await attachmentTools.validateAttachments(attachments);
  const path=await library.postGame(root, selected, preview,progress=>status(progress.phase==='validate'?'作品の形式を確認しています…':progress.phase==='copy'?`ファイルをコピーしています：${progress.current} / ${progress.total}`:'作品情報を保存しています…'));
  announceCatalogChange();
  $('#post').close();
  try {await refresh();}catch(error){throw new Error('ゲームの追加は完了しましたが一覧を更新できません。再投稿せず、接続を確認して「再読み込み」を押してください：'+error.message);}
  const posted=games.find(game=>game.path===path);if(posted){editGame(posted);$('#postEditNotice').hidden=false;$('#editHeading').textContent='ゲーム情報を設定';$('#cancelEdit').textContent='あとで設定';}
  if (attachments.length) {
    if (!posted) throw Error('ゲームは追加済みです。一覧を更新し、作品情報から添付ファイルを追加してください。');
    try {
      await requireLibraryConnection(true);
      await attachmentTools.addAttachments(root, posted.id, attachments, library.writeFile);
    } catch (cause) {
      throw Error('ゲームは追加済みです。作品情報から添付ファイルの保存結果を確認してください。' + cause.message, {cause});
    }
  }
  return attachments.length ? 'ゲームと添付ファイルを追加しました。' : 'ゲームの追加が完了しました。作品情報を設定できます。';
});
function restoreEditImagePreview(){
  const image=importedInformationThumbnail===undefined?editing?.thumbnail:importedInformationThumbnail;
  $('#editImagePreview').hidden=$('#clearImage').checked||typeof image!=='string';
  if(typeof image==='string')$('#editImagePreview').src=image;else $('#editImagePreview').removeAttribute('src');
}
function clearThumbnailError() {
  if (imageError && $('#status').textContent === imageError) status('');
  imageError='';
  $('#editImage').setCustomValidity('');
}
$('#editImage').onchange=async()=>{
  const revision=++editImageRevision,file=$('#editImage').files[0];
  clearThumbnailError();
  if(!file){
    imageProcessing=false;$('#imageStatus').textContent='';
    resetCropState();restoreEditImagePreview();updateEditDirty();if(!busy)writeControls();return;
  }
  imageProcessing=true;$('#imageStatus').textContent='画像を確認しています…';$('#saveGameSettings').disabled=true;
  resetCropState();$('#editImagePreview').hidden=true;
  try {
    const bitmap=await decodeThumbnail(file);
    if(revision!==editImageRevision || !$('#edit').open){bitmap.close();return;}
    cropBitmap=bitmap;
    $('#clearImage').checked=false;
    $('#cropControls').hidden=false;
    renderCropPreview();
  }
  catch(error){if(revision===editImageRevision){imageError=/画像は/.test(error.message)?error.message:'画像を読み取れません。正常なJPG・PNGを選び直すか、サムネイルを解除してください。';$('#editImage').setCustomValidity(imageError);$('#imageStatus').textContent=imageError;status(imageError);}}
  finally{if(revision===editImageRevision){imageProcessing=false;if(!imageError)$('#imageStatus').textContent='画像の読み込みが完了しました。';if(!busy)writeControls();}}
};
$('#clearImage').onchange=()=>{
  editImageRevision++;imageProcessing=false;clearThumbnailError();
  // Undo must discard a pending or failed replacement as well as its preview.
  $('#editImage').value='';resetCropState();
  if($('#clearImage').checked)$('#editImagePreview').hidden=true;
  else restoreEditImagePreview();
  $('#imageStatus').textContent=$('#clearImage').checked?'保存するとサムネイルを外します。チェックを外すと元の画像に戻ります。':'';
  updateEditDirty();
  if(!busy)writeControls();
};
$('#editForm').noValidate=true;
$('#editForm').onsubmit = event => { event.preventDefault();if(busy)return;addEnvironmentTag();if($('#newTag').value.trim()&&!addCustomTag()){selectEditTab('Basic');return;}updateFormCounters();if(imageProcessing||imageError){selectEditTab('Image');status(imageError||'画像の読み込み完了をお待ちください。');return;}if(editing&&pendingSettings(editing.path)){status('再保存せず、先に保存結果を確認してください。');return;}const invalid=[...event.target.elements].find(e=>e.willValidate&&!e.validity.valid);if(invalid){const panel=invalid.closest('[role=tabpanel]');if(panel)selectEditTab(panel.id.replace('panel',''));event.target.reportValidity();return;}
  const values={title:$('#editTitle').value.trim()||editing.path.split('/').pop().replace(/\.[^.]+$/,'').trim().slice(0,120)||editing.title,tags:library.tagsFrom($('#editTags').value),developmentEnvironment:$('#editEnvironment').value,description:$('#editDescription').value,instructions:$('#editInstructions').value,author:$('#editAuthor').value,group:$('#editGroup').value,noSave:$('#editNoSave').checked},imageFile=$('#editImage').files[0],clear=$('#clearImage').checked,adjustment={enabled:$('#enableCrop').checked,zoom:$('#cropZoom').value,x:$('#cropX').value,y:$('#cropY').value};writeAction(async () => {
  if (!editingEnabled) throw new Error('設定で追加・編集を有効にしてください。');
  let image = clear ? null : importedInformationThumbnail===undefined?editing.thumbnail:importedInformationThumbnail;
  const file = imageFile;
  const asDataURL = blob => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
  if (file) image = await asDataURL(await thumbnail(file,true,adjustment));
  else if (image === true) image = await asDataURL(await library.getFile(root, `.gameportal/thumbnails/${editing.id}.webp`));
  await requireLibraryConnection(true);await library.saveGameSettings(root, editing, { ...values,thumbnail: image || null }); $('#edit').close();return savedResult('作品情報を保存しました。');
}); };
function closePlayer(discard = false) {
  if(window.portalScreenLock==='play')return Promise.resolve(false);
  const requested = requestPlayerOperation('close');
  requested.discard = discard;
  if(playerCloseOperation)return playerCloseOperation;
  closingPlayer=true;
  playerCloseOperation=(async()=>{
    let request;
    while (playerRequest?.kind === 'close') {
      request = playerRequest;
      if (request.discard) {
        clearTimeout(saveTimer);
        pendingSave = null;
        break;
      }
      const saved = await saveBeforeLeavingPlayer();
      if (playerRequest !== request) continue;
      if (!saved) { retainPlayerAfterSaveFailure(); return; }
      break;
    }
    if (!request || playerRequest !== request || request.kind !== 'close') return;
    const game = request.game;
    const oldFrame=$('#frame');
    stopPlayer();
    // Remove the old browsing context promptly so a closed game's WASM and
    // WebGL resources can be reclaimed before the next launch.
    const emptyFrame=oldFrame.cloneNode(false);
    emptyFrame.removeAttribute('srcdoc');
    emptyFrame.hidden=true;
    oldFrame.replaceWith(emptyFrame);
    $('#player').close();openedGame=null;playerRequest=null;
    window.scrollTo({top:catalogueScroll,behavior:'instant'});
    if(game){
      const card=cardCache.get(game.path);
      const link=card?.game.id===game.id && card.node.isConnected ? card.node.querySelector('.game-title-link') : null;
      (link || $('#search')).focus({preventScroll:true});
    }
  })().finally(()=>{closingPlayer=false;playerCloseOperation=null;updateGameLoadControls();});
  return playerCloseOperation;
}
$('#closePlayer').onclick = () => closePlayer();
$('#exitToList').onclick = () => $('#closePlayer').click();
document.addEventListener('keydown',event=>{
  if (!$('#player').open || event.repeat || !(event.code === 'KeyL' && !event.isComposing &&
      (event.altKey ? !event.ctrlKey && !event.metaKey && !event.shiftKey : event.shiftKey && (event.ctrlKey || event.metaKey))) || document.querySelector('dialog[open]:not(#player)')) return;
  event.preventDefault();
  void closePlayer();
});
$('#player').addEventListener('cancel', event => { event.preventDefault(); if(guideExpanded())leaveGuide();else $('#closePlayer').click(); });
let fullscreenGame = null;
function focusFullscreenGame() {
  const frame = $('#frame');
  const current = document.fullscreenElement || document.webkitFullscreenElement;
  const returning = !current && fullscreenGame === frame;
  fullscreenGame = current === frame || current === $('#gameViewport') ? frame : null;
  if ((returning || fullscreenGame) && activePlay && !playerRequest && $('#player').open &&
      !document.querySelector('dialog[open]:not(#player)')) frame.focus({preventScroll:true});
}
document.addEventListener('fullscreenchange', focusFullscreenGame);
document.addEventListener('webkitfullscreenchange', focusFullscreenGame);
// The dialog close event can arrive after the next keydown. Restore input
// when the modal disappears, only if focus returned to its player button.
for (const [dialog, opener] of [
  [$('#playerMoreTools'), $('#playerMoreTools summary')],
  [$('#saveBackups'), $('#saveBackupsButton')],
  [$('#help'), $('#playerHelpButton')], [$('#attachments'), $('#playAttachments')],
  [$('#edit'), $('#editPlaying')], [$('#updateContent'), $('#updatePlaying')]
]) {
  new MutationObserver(() => {
    if (!dialog.open && activePlay && !playerRequest && !closingPlayer && $('#player').open && !$('#frame').hidden &&
        document.activeElement === opener) {
      $('#frame').focus({preventScroll:true});
    }
  }).observe(dialog, {attributes:true, attributeFilter:['open']});
}
$('#fullscreen').title='全画面切り替え（Alt＋Enter）';
$('#fullscreen').setAttribute('aria-keyshortcuts','Alt+Enter');
$('#fullscreen').onclick = toggleGameFullscreen;
window.addEventListener('keydown', event => {
  if (!event.isTrusted || event.isComposing || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      event.key !== 'Enter' || !$('#player').open || !activePlay || document.querySelector('dialog[open]:not(#player)')) return;
  event.preventDefault();
  if (!event.repeat) {if(guideExpanded())leaveGuide();else void toggleGameFullscreen();}
}, true);
async function toggleGameFullscreen() {
  if (!canExpandGame() || !$('#player').open ||
      document.querySelector('dialog[open]:not(#player)')) return;
  const frame = $('#frame');
  frame.focus({preventScroll:true});
  try {
    const current = document.fullscreenElement || document.webkitFullscreenElement;
    const viewport=$('#gameViewport');
    if (current === frame || current === viewport) {
      await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      return;
    }
    const request = viewport.requestFullscreen || viewport.webkitRequestFullscreen;
    if (!request) throw new Error('この環境では全画面表示を利用できません。通常サイズで遊べます。');
    await request.call(viewport);
  } catch (error) {
    if (frame === $('#frame') && $('#player').open) $('#playerStatus').textContent = recordFailure(error,'FULLSCREEN_FAILED').display;
  }
};
function initialized() { if(connectionError)status(connectionError);starting = false; document.querySelectorAll('button').forEach(button => { button.disabled = false; }); writeControls(); document.documentElement.dataset.ready = 'true'; }
if (!window.showDirectoryPicker&&!nativeBridge) { status('このブラウザーはフォルダーへの保存に対応していません。PC版Google Chromeを使用してください。'); initialized(); }
else {
const startupAbort=new AbortController();startupConnection=startupAbort;nativeReadControls();
const startupIdle=readTasks.readIdleDeadline(12000,()=>{pauseAutomaticConnection();startupAbort.abort();if(nativeBridge)nativeRetry=true;status('前回の保存先への自動接続を中止しました。保存先を開き直してください。ヘルプ・設定から操作できます。');initialized();});
startupAbort.signal.addEventListener('abort',()=>startupIdle.stop(),{once:true});
Promise.all([cacheHandle(),localState.loadSettingsReceipts()]).then(async([previous,receipts]) => {
  startupAbort.signal.throwIfAborted();
  settingsReceipts=receipts;lastFolderRevision=previous?.revision||'';
  if(previous?.scope&&previous.scope!==folderScope)previous=null;
  // Prefer this page's explicitly selected, already permitted browser folder.
  // A failed or read-only helper must not discard the full browser connection.
  if(nativeBridge&&previous?.scope===folderScope&&previous?.handle&&!previous.handle.nativeDesktop&&!previous.handle.nativeReadOnly){
    const granted=await readTasks.readWithSignal(()=>previous.handle.queryPermission({mode:'read'}),startupAbort.signal);
    if(granted==='granted'){await connect(previous.handle,false,true,false,startupAbort.signal,{onActivity:startupIdle.pulse,finishReading:startupIdle.stop});return;}
  }
  if(nativeBridge){const handle=await nativeTools.nativeFolder(nativeBridge,compatibilityTools.LAUNCHER_VERSION,startupAbort.signal,{onPendingChange:nativeReadControls});startupAbort.signal.throwIfAborted();if(handle){editingEnabled=false;$('#enableEditing').checked=false;await connect(handle,false,true,false,startupAbort.signal,{onActivity:startupIdle.pulse,finishReading:startupIdle.stop});return;}}
  if (previous?.name) $('#settingFolder').textContent = '前回：' + previous.name;
  if(previous?.requiresSelection){folderMemoryBlocked=true;status('前回の保存先を記憶できませんでした。保存先を選び直してください。ゲームとセーブは保持しています。');}
  if(previous?.handle){remembered=previous.handle;$('#reconnect').hidden=false;writeControls();try{const permission=await remembered.queryPermission({mode:'read'});startupAbort.signal.throwIfAborted();if(permission==='granted'){await connect(remembered,false,true,false,startupAbort.signal,{onActivity:startupIdle.pulse,finishReading:startupIdle.stop});}else {syncStatus(reconnectHint);status(reconnectHint);}}catch(error){if(startupAbort.signal.aborted)return;queueFolderRecovery(error);syncStatus('前回の保存先に接続できません。「前回の保存先を開く」から再接続してください：'+error.message);}}
}).catch(error => {if(nativeBridge&&!root)nativeRetry=true;if(!startupAbort.signal.aborted)status((nativeBridge?'自動接続できません。再試行するか、「設定」で保存先を選び直せます：':'このPCの保存機能を確認してください：') + error.message);}).finally(()=>{startupIdle.stop();if(!startupAbort.signal.aborted)initialized();});
}


$('#forgetFolder').onclick=()=>action(async()=>{if(folderSharing.legacyScope(folderScope)||folderSharing.creatorScope(folderScope))await cacheHandle({name:''},false);else await localState.forgetHandle(folderScope);folderMemoryBlocked=false;return 'このPCに記憶した投稿先を削除しました。現在の接続とセーブは保持しています。次にフォルダーを選ぶと自動で記憶します。';});
$('#retryFolderMemory').onclick=()=>action(async()=>{const folder=root;if(!folder)throw Error('保存先を選んでください。');await cacheHandle(folder,true);if(root!==folder)return '';folderMemoryBlocked=false;return 'このPCに保存先を記憶しました。';});
$('#allowFolderEditing').onclick=()=>{
  if(busy||starting||!root||launcherEdition==='player')return;
  const folder=root,id=localLibrary,previousEditing=editingEnabled;
  let selection;try{selection=Promise.resolve(window.showDirectoryPicker({mode:'readwrite'})).then(handle=>({handle}),error=>({error}));}catch(error){selection=Promise.resolve({error});}
  return action(async()=>{
    const {handle,error}=await selection;if(error)throw error;
    if(root!==folder||localLibrary!==id)throw Error('保存先が変わりました。もう一度操作してください。');
    if(!await folder.isSameEntry(handle))throw Error('現在と同じ保存先フォルダーを選んでください。保存先は変更していません。');
    if(await handle.queryPermission({mode:'readwrite'})!=='granted')throw Error('書き込みの許可が必要です。現在と同じ保存先を選び、許可してください。');
    if(await library.loadLibraryId(handle)!==id)throw Error('保存先のIDが変わりました。再接続してください。');
    const previousPreference=editingPreference;
    try{editingPreference=editingEnabled=true;await connect(handle,false,false,false,null,{manualSelection:true});}
    catch(error){editingPreference=previousPreference;editingEnabled=previousEditing;throw error;}
    $('#enableEditing').checked=true;writePermissionRestricted=false;
    saveEditingPreference(true);
    return '同じ保存先への書き込みを許可しました。追加・編集できます。'+(folderMemoryBlocked?' 保存先の記憶は設定から再試行してください。':'');
  });
};

document.addEventListener('visibilitychange',noteHomeActivity);

$('#enableEditing').onchange = () => {
  if(launcherEdition==='player'){$('#enableEditing').checked=false;editingEnabled=false;return;}
  if(busy||starting)return;
  const requested=$('#enableEditing').checked,folder=root;
  const permission=requested&&folder&&!syncPaused?requestFolderPermission(folder,'readwrite').then(value=>({value}),error=>({error})):null;
  return action(async () => {
  if(requested&&syncPaused)throw new Error('保管フォルダーへの接続を確認し、再読み込み・再接続してください。');
  if(permission){const result=await permission;if(result.error)throw result.error;if(root!==folder)throw new Error('保存先が変わりました。編集モードをもう一度オンにしてください。');if(result.value!=='granted')throw new Error('追加・編集には保管フォルダーの書き込み許可が必要です。');}
  if (requested && root) {await requireLibraryConnection(true);localLibrary = await library.ensureLibraryId(root);await checkLibraryCompatibility();}
  editingEnabled = requested;
  saveEditingPreference(editingEnabled);if(editingEnabled)writePermissionRestricted=false;
  if (root) await render(); writeControls();
  });
};
window.addEventListener('beforeunload', event => { if (pendingSave || flushing || hasEditChanges() || busy || freshVotes.size) { event.preventDefault(); event.returnValue = ''; } });
document.addEventListener('visibilitychange', () => { if (document.hidden) {flushSave();if(reactionQueue.size)void flushPendingReactions();} });
window.addEventListener('pagehide', () => { if (pendingSave) void flushSave();if(reactionQueue.size)void flushPendingReactions(); });
writeControls();

$('#exportSave').onclick = () => action(async () => {
  const session = activePlay, currentPlayer = stopGame;
  if (!session || !currentPlayer || !session.supportsSave || session.temporary) throw new Error('セーブに対応するゲームを通常モードで起動してください。');
  const controller=new AbortController();saveFileRead=controller;
  try{
    const stored=session.latest||await readTasks.readWithSignal(()=>localState.loadLocalSave(session.libraryId,session.game.id),controller.signal);
    controller.signal.throwIfAborted();if(activePlay!==session||playerRequest)return;
    const confirmed=await readTasks.readWithSignal(()=>currentPlayer.waitForSaveMessages(),controller.signal);
    controller.signal.throwIfAborted();if(activePlay!==session||playerRequest)return;
    if(!confirmed){
      $('#playerStatus').textContent='最新のセーブを確認できませんでした。少し待ってから「セーブ書き出し」をもう一度押してください。';
      return;
    }
    // An acknowledged checkpoint follows all earlier saves on the same port.
    const data=session.latest||stored;
    const blob = new Blob([JSON.stringify({ schema: 1, gameId: session.game.id, data }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = 'game-save-' + session.game.id + '.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('#playerStatus').textContent='セーブのダウンロードを開始しました。';
  }finally{if(saveFileRead===controller)saveFileRead=null;}
});
$('#importSaveButton').onclick = () => $('#importSave').click();
$('#importSave').onchange = event => action(async () => {
  const session = activePlay, file = event.target.files[0]; event.target.value = '';
  if (!session || !file) return;
  if (file.size > 600000) throw new Error('セーブは600KB以内のJSONを選択してください。');
  const controller=new AbortController();saveFileRead=controller;
  let parsed;
  try{parsed=JSON.parse(await readTasks.readWithSignal(()=>file.text(),controller.signal));}
  catch(error){if(controller.signal.aborted)throw controller.signal.reason;throw new Error('セーブJSONを読み取れません。正常な書き出しファイルを選び直してください。',{cause:error});}
  finally{if(saveFileRead===controller)saveFileRead=null;}
  if(activePlay!==session||playerRequest)return;
  let data=parsed;
  if (parsed?.schema === 1) {
    if (parsed.gameId !== session.game.id) throw new Error('別のゲームのセーブです。');
    data = parsed.data;
  }
  if (!localState.validSave(data)) throw new Error('セーブの形式を確認してください。');
  if (!confirm('このPCの現在のセーブを退避し、選択したファイルに切り替えてゲームを再起動しますか？')) return;
  if (!await saveBeforeLeavingPlayer() || activePlay !== session || playerRequest) return;
  let restart;
  try{
    stopPlayer(false, {retainPlayLock: true});
    restart=playRevision;
    await localState.importLocalSave(session.libraryId,session.game.id,data,session.game.contentRevision||'original');
  }
  catch(error){const message='セーブの読み込みに失敗しました。既存のセーブは保持しています。このPCの保存領域を確認してください。';if(playRevision===restart&&$('#player').open){$('#frame').hidden=true;$('#playerStatus').textContent=message+'「起動を再試行」で元のセーブから再開できます。';$('#retryPlaying').hidden=false;}throw new Error(message,{cause:error});}
  finally{session.release();}
  if(playRevision!==restart||!$('#player').open)return 'セーブを読み込み、変更前のセーブを退避しました。ゲームは一覧から開けます。';
  await playGame(session.game);
});

const issueLabels = {missing:'ファイル不足',config:'設定の確認',duplicate:'重複ID',upload:'投稿途中',package:'作品形式・破損',unreadable:'読み取りエラー',limit:'点検上限'};
function renderInspection() {
  const list=$('#inspectionResults');list.replaceChildren();if(!inspectionReport)return;
  const filter=$('#inspectionFilter').value;
  const issues=inspectionReport.issues.filter(issue=>filter==='all'||issue.kind===filter);
  $('#inspectionSummary').textContent = `${inspectionReport.folder}：${inspectionReport.checked}件の作品を点検、確認事項${inspectionReport.issues.length}件。` + (inspectionReport.complete ? ' 点検完了。' : ' 一部を点検できませんでした。件数は確認できた範囲です。');
  if(!issues.length){const message=document.createElement('p');message.className='hint';message.textContent=inspectionReport.complete?'この範囲に確認事項はありません。':'この表示条件に確認事項はありません。点検できなかった範囲があります。';list.append(message);return;}
  for(const issue of issues){
    const item=document.createElement('article');item.className='maintenance-item';
    const label=document.createElement('strong');label.textContent=issueLabels[issue.kind];
    const path=document.createElement('p');path.className='issue-path';path.textContent=issue.path;
    const message=document.createElement('p');message.textContent=issue.message;
    const remedy=document.createElement('p');remedy.className='hint';remedy.textContent=issue.remedy;
    item.append(label,path,message,remedy);list.append(item);
  }
}
async function runInspection(handle) {
  usageReport=null;usageLimit=60;$('#usagePanel').hidden=true;$('#usageRows').replaceChildren();
  inspectionRoot=handle;inspectionReport=null;$('#inspectionResults').replaceChildren();$('#inspectionSummary').textContent='点検しています…';
  let all=[];
  const report=await maintenance.inspectLibrary(handle,library,preview,list=>{all=list;});
  for(const game of all){
    if(!$('#inspection').open)return;
    try{
      for(const row of await attachmentTools.listAttachments(handle,game.id)){
        if(row.kind==='project')continue;
        const file=await attachmentTools.readAttachment(handle,game.id,row.key,library.getFile);
        if(row.kind==='pdf'){
          if(!(await file.slice(-4096).text()).includes('%%EOF'))throw Error(row.name+' のPDF末尾がありません');
        }else if(typeof createImageBitmap==='function'){
          (await createImageBitmap(file,{resizeWidth:64})).close();
        }
      }
    }catch(e){
      report.complete=false;
      if(report.issues.length<1000)report.issues.push({kind:'unreadable',path:game.path,message:'資料：'+e.message,remedy:'資料を確認し、必要なら登録し直してください。'});
    }
  }
  inspectionReport=report;renderInspection();
}
$('#inspectButton').onclick=()=>{ $('#settings').close(); $('#inspection').showModal();if(root)action(()=>runInspection(root)); };
$('#inspectionFolder').onclick=()=>action(async()=>{
  if(!window.showDirectoryPicker)throw new Error('フォルダー点検に対応したPC版Chromeを使用してください。');
  const handle=await window.showDirectoryPicker({mode:'read',id:'game-portal-inspection'});await runInspection(handle);
});
$('#inspectionAgain').onclick=()=>action(()=>runInspection(inspectionRoot));
$('#inspectionFilter').onchange=renderInspection;

function previewHistory(entry) {
  selectedHistory=entry;const box=$('#historyPreview');box.replaceChildren();
  const title=document.createElement('h3');title.textContent=entry.before.title;
  const env=document.createElement('p');env.className='hint';env.textContent=entry.before.developmentEnvironment || '開発環境：未設定';
  const tags=document.createElement('p');tags.textContent=entry.before.tags.length?entry.before.tags.join('、'):'タグ：未設定';
  if(entry.before.thumbnail){const img=document.createElement('img');img.src=entry.before.thumbnail;img.alt='復元する画像';box.append(img);}
  else {const note=document.createElement('p');note.className='hint';note.textContent='画像：未設定';box.append(note);}
  box.append(title,env,tags);$('#restoreHistory').disabled=!editingEnabled;
  for(const [label,value] of [['概要',entry.before.description],['操作方法',entry.before.instructions]]){const heading=document.createElement('h4');heading.textContent=label;const text=document.createElement('p');text.className='game-text';text.textContent=value||'未設定';box.append(heading,text);}
  document.querySelectorAll('[data-history-name]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.historyName===entry.name)));
}
$('#historyButton').onclick=()=>action(async()=>{
  if(!editing)return;selectedHistory=null;$('#historyEntries').replaceChildren();$('#historyPreview').replaceChildren();$('#history').showModal();
  const result=await maintenance.loadSettingsHistory(root,editing,library);
  $('#historySummary').textContent=result.entries.length?`${result.entries.length}件の履歴。復元する設定を選んでください。`:'この作品の設定履歴はまだありません。';
  if(!result.complete)$('#historySummary').textContent+=' 上限に達したため一部の履歴のみ表示しています。';
  for(const entry of result.entries){
    const item=document.createElement('div');item.className='maintenance-item';
    if(entry.before){const button=document.createElement('button');button.className='secondary history-item';button.dataset.historyName=entry.name;button.textContent=new Date(entry.savedAt).toLocaleString('ja-JP')+' 保存前：'+entry.before.title;button.setAttribute('aria-pressed','false');button.onclick=()=>previewHistory(entry);item.append(button);}
    else{const text=document.createElement('p');text.className='hint';text.textContent=entry.error || '初回保存：以前の設定はありません。';item.append(text);}
    $('#historyEntries').append(item);
  }
});
$('#restoreHistory').onclick=()=>writeAction(async()=>{
  await requireLibraryConnection(true);
  if(!editingEnabled || !selectedHistory || !editing)throw new Error('編集を有効にし、復元する設定を選択してください。');
  if(!confirm('現在の設定と入力中の変更を、この履歴の名前・タグ・画像・開発環境・概要・操作方法に置き換えますか？'))return;
  await maintenance.restoreSettingsHistory(root,editing,selectedHistory.name,library);
  $('#history').close();$('#edit').close();selectedHistory=null;return savedResult('設定履歴から復元しました。');
});
function captureTransform(){
  return ['Zoom','X','Y'].map(name=>Number($('#capture'+name).value)/100);
}
function previewCapture(){
  const [scale,x,y]=captureTransform();
  $('#capturePreview').style.transform='translate('+x*100+'%,'+y*100+'%) scale('+scale+')';
  for(const name of ['Zoom','X','Y'])$('#capture'+name+'Value').textContent=$('#capture'+name).value+'%';
}
function resetCapture(){
  $('#captureZoom').value=100;$('#captureX').value=0;$('#captureY').value=0;
  previewCapture();
}
for(const name of ['Zoom','X','Y'])$('#capture'+name).oninput=previewCapture;
$('#captureReset').onclick=resetCapture;
async function captureData(captured){
  const [scale,x,y]=captureTransform();
  if(scale===1&&!x&&!y)return captured.data;
  const image=new Image();image.src=captured.data;await image.decode();
  const canvas=document.createElement('canvas');canvas.width=960;canvas.height=540;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#101827';ctx.fillRect(0,0,960,540);
  ctx.drawImage(image,960*(x+(1-scale)/2),540*(y+(1-scale)/2),960*scale,540*scale);
  return canvas.toDataURL('image/webp',.9);
}
$('#captureButton').onclick=()=>action(async()=>{
  const session=activePlay;if(!editingEnabled || !session || !stopGame)throw new Error('追加・編集を有効にしてからゲームを起動してください。');
  let data;try { data=await stopGame.capture(); } catch(error) { $('#playerStatus').textContent=numberedMessage(error);throw error; }
  if(activePlay!==session)throw new Error('ゲームが切り替わったため撮影を中止しました。');
  capturedImage={session,data};resetCapture();$('#capturePreview').src=data;$('#capture').showModal();
});
$('#saveCapture').onclick=()=>writeAction(async()=>{
  await requireLibraryConnection(true);
  const captured=capturedImage;
  if(!editingEnabled || !captured || activePlay!==captured.session)throw new Error('もう一度ゲーム画面を撮影してください。');
  const game=captured.session.game;
  const image=await captureData(captured);
  if(capturedImage!==captured||activePlay!==captured.session)throw new Error('撮影画面が変わりました。もう一度撮影してください。');
  await library.saveGameSettings(root,game,{title:game.title,tags:game.tags,developmentEnvironment:game.developmentEnvironment,thumbnail:image},{kind:'capture'});
  $('#capture').close();capturedImage=null;const result=await savedResult('サムネイルを保存しました。');captured.session.game=games.find(g=>g.id===game.id&&g.path===game.path)||game;return result;
});
$('#capture').addEventListener('close',()=>{if($('#capture').open)return;capturedImage=null;$('#capturePreview').removeAttribute('src');});

// A guide has its own lifetime. Closing it must never cancel game reads.
let guideList, guideRead, guideUrl;
function resetGuideViewer(){
  guideRead?.abort();
  guideRead=null;
  $('#guidePdf').hidden=true;
  $('#guidePdf').removeAttribute('srcdoc');
  $('#guideImage').hidden=true;
  $('#guideImage').removeAttribute('src');
  if(guideUrl)URL.revokeObjectURL(guideUrl);
  guideUrl=null;
  $('#guideMessage').hidden=true;
  $('#guideRetry').hidden=true;
  $('#guideRetry').onclick=null;
}
// Restore game input only for pointer activation. Never move focus on a
// delayed read, automatic guide opening or keyboard navigation.
function restoreGuideInput(event,frame=$('#frame'),revision=interactionRevision){
  if(!event?.detail || revision!==interactionRevision || frame!==$('#frame') ||
     !canExpandGame() || guideExpanded() || guideNative() || !$('#player').open ||
     document.querySelector('dialog[open]:not(#player)'))return;
  frame.focus({preventScroll:true});
}
const guideExpanded=()=>$('#playGuide').classList.contains('guide-expanded');
const guideNative=()=>(document.fullscreenElement||document.webkitFullscreenElement)===$('#playGuide');
let guideTransition=false, guideWasNative=false;
function updateGuideSize(expanded){
  $('#playGuide').classList.toggle('guide-expanded',expanded);
  $('#guideFullscreen').textContent=expanded?'全画面解除':'全画面表示';
  $('#guideFullscreen').setAttribute('aria-pressed',String(expanded));
}
async function leaveGuide(){
  updateGuideSize(false);
  if(guideTransition||!guideNative())return;
  guideTransition=true;
  try{await (document.exitFullscreen||document.webkitExitFullscreen).call(document);}
  catch{if(guideNative()&&!$('#playGuide').hidden)updateGuideSize(true);}
  finally{guideTransition=false;guideWasNative=guideNative();}
}
$('#guideFullscreen').onclick=async event=>{
  if(guideExpanded()){
    const frame=$('#frame'),revision=interactionRevision;
    await leaveGuide();
    restoreGuideInput(event,frame,revision);
    return;
  }
  const panel=$('#playGuide');
  if(guideTransition||panel.hidden)return;
  guideTransition=true;
  updateGuideSize(true);
  try{await (panel.requestFullscreen||panel.webkitRequestFullscreen)?.call(panel);}
  catch{/* Keep the in-window layout when native fullscreen is unavailable. */}
  finally{
    guideTransition=false;
    guideFullscreenChanged();
  }
};
function guideFullscreenChanged(){
  // A delayed browser event must not reopen a dismissed guide.
  if(guideNative()){
    guideWasNative=true;
    if(!guideExpanded()||$('#playGuide').hidden)void leaveGuide();
  }else if(guideWasNative){
    guideWasNative=false;
    updateGuideSize(false);
  }
}
document.addEventListener('fullscreenchange',guideFullscreenChanged);
document.addEventListener('webkitfullscreenchange',guideFullscreenChanged);
function clearPlayGuide(){
  if(guideExpanded()||guideNative())void leaveGuide();
  delete $('#playGuide').dataset.orientation;
  guideList?.abort();
  guideList=null;
  resetGuideViewer();
  $('#guideSelect').replaceChildren();
  const select=$('#guideSelect');
  select.disabled=false;
  select.onchange=select.onmousedown=select.onkeydown=select.onblur=null;
  $('#guideToggle').textContent='資料を開く';
  $('#guideToggle').onclick=null;
  $('#guideToggle').hidden=true;
  $('#guideToggle').setAttribute('aria-expanded','false');
  $('#playGuide').hidden=true;
  $('#playLayout').classList.remove('with-guide');
}
function displayMaterials(files){
  if(launcherEdition!=='player')return files;
  const numbers={image:0,pdf:0};
  return files.map(file=>{
    const label=file.kind==='image'?'画像':'PDF';
    return {...file,name:label+' '+(++numbers[file.kind])};
  });
}
async function startPlayGuide(game,previous=activePlay?.guide,recoverMissing=false){
  clearPlayGuide();
  if(game.identityConflict||!game.id)return;
  const folder=root,expectedId=localLibrary,list=new AbortController();
  guideList=list;
  // A remounted share may reuse the same folder handle and attachment keys.
  // Check after each read, before exposing the names or bytes to the viewer.
  async function verifyGuideSource(signal){
    const found=expectedId?await library.loadLibraryId(folder):expectedId;
    signal.throwIfAborted();
    if(root!==folder||localLibrary!==expectedId||found!==expectedId)throw libraryIdentityError();
  }
  async function readGuideList(signal){
    const entries=await attachmentTools.listAttachments(folder,game.id,signal,false);
    signal.throwIfAborted();
    if(entries.length)await verifyGuideSource(signal);
    return entries;
  }
  let files;
  try{
    files=await readLaunchPart(list.signal,readGuideList);
    // Missing folders and empty folders look alike on some shares. Offer
    // recovery only for previously viewed materials or an explicit retry.
    if(recoverMissing&&!files.some(file=>file.kind!=='project')){
      throw new Error('前回の資料が見つかりません。');
    }
  }catch{
    if(list.signal.aborted||root!==folder)return;
    const retry=$('#guideToggle');
    retry.hidden=false;
    retry.textContent='資料を再読み込み';
    retry.onclick=event=>{if(!list.signal.aborted&&root===folder){restoreGuideInput(event);void startPlayGuide(game,{...previous,closed:false},true);}};
    return;
  }
  if(list.signal.aborted||root!==folder)return;
  files=displayMaterials(files.filter(f=>f.kind!=='project'));
  if(!files.length)return;
  const select=$('#guideSelect'),toggle=$('#guideToggle'),panel=$('#playGuide');
  const state={key:previous?.key,kind:previous?.kind,ordinal:previous?.ordinal,closed:previous?.closed===true,pages:previous?.pages??new Map()};
  if(activePlay)activePlay.guide=state;
  function updateChoices(){
    select.replaceChildren(...files.map((f,i)=>new Option((i+1)+' / '+files.length+'　'+f.name,String(i))));
    let index=files.findIndex(file=>file.key===state.key);
    // A replaced attachment receives a new key. Preserve the numbered
    // image/PDF choice, but never reuse the old file's PDF scroll position.
    if(index<0 && state.kind){
      const matches=files.filter(file=>file.kind===state.kind);
      if(matches.length)index=files.indexOf(matches[Math.min(state.ordinal,matches.length-1)]);
    }
    select.selectedIndex=Math.max(0,index);
  }
  updateChoices();
  async function show(refresh=false){
    if(list.signal.aborted||panel.hidden||select.selectedIndex<0)return;
    resetGuideViewer();
    const read=new AbortController(),message=$('#guideMessage');
    guideRead=read;
    message.hidden=false;
    message.textContent='資料を読み込み中…';
    try{
      if(refresh){
        // A replacement in a shared folder has a new storage key.
        // Do not let an obsolete option cancel the fresh listing.
        select.disabled=true;
        const latest=await readLaunchPart(read.signal,readGuideList);
        if(read.signal.aborted||list.signal.aborted||root!==folder)return;
        const materials=displayMaterials(latest.filter(f=>f.kind!=='project'));
        if(!materials.length)throw new Error('資料が見つかりません。共有先を確認してください。');
        files=materials;
        select.disabled=false;
        updateChoices();
        return show();
      }
      // A hidden panel can hold a provisional fallback from a partial listing.
      // Commit the selection only after refreshing, never from that stale option.
      const file=files[select.selectedIndex];
      state.key=file.key;
      state.kind=file.kind;
      state.ordinal=files.slice(0,select.selectedIndex).filter(item=>item.kind===file.kind).length;
      const blob=await readLaunchPart(read.signal,async signal=>{
        const data=await attachmentTools.readAttachment(folder,game.id,file.key,library.getFile,signal,false);
        signal.throwIfAborted();
        await verifyGuideSource(signal);
        return data;
      });
      if(read.signal.aborted)return;
      if(file.kind==='pdf'){
        $('#guidePdf').hidden=false;
        await readLaunchPart(read.signal,signal=>pdfPreview.showPDFInFrame($('#guidePdf'),blob,signal,{
          ...state.pages.get(file.key), lifetime:read.signal,
          onOrientation:wide=>{if(!read.signal.aborted)panel.dataset.orientation=wide?'landscape':'portrait';},
          onControl:action=>{
            if(read.signal.aborted||panel.hidden||playerRequest||!activePlay||!$('#player').open||
                document.querySelector('dialog[open]:not(#player)'))return;
            if(action==='list')void closePlayer();
            if(action==='fullscreen'){
              if(guideExpanded())void leaveGuide();
              else void toggleGameFullscreen();
            }
          },
          onPage:position=>state.pages.set(file.key,position)
        }));
      }else{
        const image=$('#guideImage');
        image.alt=file.name;
        image.src=guideUrl=URL.createObjectURL(blob);
        await readLaunchPart(read.signal,()=>image.decode());
        if(!read.signal.aborted){
          panel.dataset.orientation=image.naturalWidth>image.naturalHeight?'landscape':'portrait';
          image.hidden=false;
        }
      }
      if(!read.signal.aborted)message.hidden=true;
    }catch(error){
      if(read.signal.aborted)return;
      resetGuideViewer();
      select.disabled=false;
      message.hidden=false;
      message.textContent='資料を表示できません。'+numberedMessage(error);
      $('#guideRetry').hidden=false;
      $('#guideRetry').onclick=event=>{
        // The retry button disappears immediately. Keep keyboard navigation
        // inside the guide instead of dropping focus onto the document.
        if(!event.detail||guideExpanded())select.focus({preventScroll:true});
        else restoreGuideInput(event);
        return show(true);
      };
    }
  }
  // A native select's change event does not carry click detail.
  let mouseChoice=null;
  select.onmousedown=event=>{mouseChoice=event.button===0?event:null;};
  select.onkeydown=select.onblur=()=>{mouseChoice=null;};
  select.onchange=()=>{
    const click=mouseChoice;
    mouseChoice=null;
    if(document.activeElement===select)restoreGuideInput(click);
    return show();
  };
  toggle.hidden=false;
  toggle.onclick=event=>{
    const open=panel.hidden;
    if(!open)void leaveGuide();
    state.closed=!open;
    panel.hidden=!open;
    toggle.textContent=open?'資料を閉じる':'資料を開く';
    toggle.setAttribute('aria-expanded',String(open));
    $('#playLayout').classList.toggle('with-guide',open);
    // Automatic opening already has a fresh list. Recheck the share only
    // when the user reopens the panel after a possible replacement.
    if(open)void show(!!event);
    else {resetGuideViewer();select.disabled=false;}
    restoreGuideInput(event);
  };

  if(!state.closed)toggle.onclick();
}

let pendingMaterials=[];
function confirmPendingMaterials(){
  return !pendingMaterials.length||confirm('まだ追加していないファイルが'+pendingMaterials.length+'件あります。選択を破棄して閉じますか？');
}
function renderPendingMaterials(){
  const list=$('#pendingFiles');
  list.replaceChildren();
  $('#pendingMaterials').hidden=!pendingMaterials.length;
  $('#pendingCount').textContent='追加予定（'+pendingMaterials.length+'件）';
  $('#addAttachments').textContent=pendingMaterials.length+'件を追加して保存';
  for(const [index,file] of pendingMaterials.entries()){
    const row=document.createElement('li'),name=document.createElement('span'),remove=document.createElement('button');
    name.textContent=file.name+' ・ '+usageSize(file.size);
    remove.type='button';
    remove.className='secondary';
    remove.textContent='外す';
    remove.setAttribute('aria-label',file.name+'を選択から外す');
    remove.onclick=()=>{
      if(busy)return;
      pendingMaterials.splice(index,1);
      renderPendingMaterials();
      (list.querySelector('button')||$('#attachmentFiles')).focus();
    };
    row.append(name,remove);list.append(row);
  }
}
function queueMaterials(files){
  if(!attachmentTarget||!attachmentEditingAllowed(attachmentTarget)||$('#attachmentEditor').hidden)return;
  if(busy){$('#attachmentStatus').textContent='処理中です。完了後にもう一度ファイルを選んでください。';return;}
  const skipped=[];
  for(const file of files){
    if(!/\.(png|jpe?g|pdf|zip|sb3)$/i.test(file.name)||!file.size||file.size>(/\.(zip|sb3)$/i.test(file.name)?200:20)*1024*1024){
      skipped.push(file.name+'（形式・サイズを確認）');continue;
    }
    if(pendingMaterials.some(item=>item.name===file.name&&item.lastModified===file.lastModified&&item.size===file.size)){
      skipped.push(file.name+'（選択済み）');continue;
    }
    pendingMaterials.push(file);
  }
  renderPendingMaterials();
  $('#attachmentStatus').textContent=skipped.length?'追加予定から除外しました。'+skipped.join('、'):'';
}
$('#attachmentFiles').onchange=event=>{
  const files=[...event.target.files];
  event.target.value='';
  queueMaterials(files);
};
const materialDrop=$('#materialsDrop');
materialDrop.ondragover=event=>{
  event.preventDefault();event.stopPropagation();
  if(!busy)materialDrop.classList.add('dragging');
};
materialDrop.ondragleave=()=>materialDrop.classList.remove('dragging');
materialDrop.ondrop=event=>{
  event.preventDefault();event.stopPropagation();
  materialDrop.classList.remove('dragging');
  queueMaterials([...event.dataTransfer.files]);
};

let attachmentTarget, attachmentRead, attachmentImageUrl;

// Only bound display reads. Never interrupt a write or its verification.
function startAttachmentRead() {
  attachmentRead?.abort();
  const read = new AbortController();
  attachmentRead = read;
  const deadline = readTasks.readIdleDeadline(30000, () => read.abort(
    uiError('添付ファイルの読み込みに時間がかかっています。接続を確認し、開き直してください。', 'TimeoutError')));
  read.signal.addEventListener('abort', deadline.stop, {once:true});
  return {read, stop:deadline.stop};
}

function attachmentReadFailed(target, read, error) {
  if (read.signal.aborted && error.name !== 'TimeoutError') return;
  if (attachmentRead === read && attachmentTarget === target && $('#attachments').open) {
    $('#attachmentStatus').textContent = numberedMessage(error);
  }
}

async function afterAttachmentChange(target, message) {
  if(activePlay?.game.id===target.game.id && target.folder===root && stopGame)void startPlayGuide(target.game);
  const {read, stop} = startAttachmentRead();
  $('#attachmentList').replaceChildren();
  $('#attachmentStatus').textContent = message + ' 一覧を更新しています…';
  try {
    await refreshAttachments(target, read.signal);
    return message;
  } catch (error) {
    return numberedMessage(error, message + ' 一覧を更新できませんでした。再操作せず、添付画面を開き直してください。');
  } finally {
    stop();
  }
}

let imagesInAttachmentList = [];
let currentAttachmentImage = null;
function clearAttachmentPreview() {
  currentAttachmentImage = null;
  const pdf = $('#attachmentPdf');
  pdf.hidden = true;
  pdf.removeAttribute('srcdoc');
  $('#attachmentPreview').hidden = true;
  $('#attachmentCaption').textContent = '';
  $('#attachmentImage').removeAttribute('src');
  if (attachmentImageUrl) URL.revokeObjectURL(attachmentImageUrl);
  attachmentImageUrl = null;
}

function attachmentEditingAllowed(target) {
  return target.folder === root && !target.game.identityConflict && editingEnabled && !syncPaused
    && launcherEdition !== 'player' && !root.nativeReadOnly;
}

async function refreshAttachments(target, signal) {
  const searchingTrash = $('#attachmentTrash').getAttribute('aria-pressed') === 'true';
  const editable = attachmentEditingAllowed(target);
  const files = displayMaterials(await readTasks.readWithSignal(
    () => searchingTrash
      ? attachmentTools.listAttachmentTrash(target.folder, target.game.id, signal)
      : attachmentTools.listAttachments(target.folder, target.game.id, signal, editable), signal));
  if (attachmentTarget !== target || !$('#attachments').open) return;
  imagesInAttachmentList = searchingTrash ? [] : files.filter(file => file.kind === 'image');
  const rows = [];
  const kinds = searchingTrash ? [['image', '画像'], ['pdf', 'PDF']] : [['materials','資料の表示順']];
  if (editable) kinds.push(['project', '制作ファイル']);
  for (const [group, title] of kinds) {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    const items = files.filter(file => group==='materials' ? file.kind!=='project' : file.kind===group);
    heading.textContent = title + '（' + items.length + (searchingTrash ? '件を退避）' : group === 'project' ? ' / 1）' : ' / 10）');
    if(group==='materials'){
      heading.textContent=title+'　';
      for(const [type,name] of [['image','画像'],['pdf','PDF']]){
        const count=document.createElement('span');
        count.textContent=name+'（'+items.filter(f=>f.kind===type).length+' / 10）';
        heading.append(count,' ');
      }
    }
    section.append(heading);
    let dragging=null, marked=null;
    function clearMark(){
      marked?.classList.remove('insert-before','insert-after');
      marked=null;
    }
    function endDrag(){
      clearMark();
      dragging?.row.classList.remove('moving-material');
      dragging=null;
    }
    if(editable && group==='materials' && items.length>1){
      const hint=document.createElement('p');
      hint.className='hint';
      hint.textContent='番号またはファイル名をドラッグして、移動先の行で離すと順番が保存されます。';
      section.append(hint);
    }
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'まだ追加されていません。';
      section.append(empty);
    }
    for (const file of items) {
      const row = document.createElement('div');
      const kind=file.kind;
      row.className = 'attachment-row';
      const label = document.createElement('span');
      const duplicate = items.filter(item => item.name === file.name).length > 1;
      const labelText = duplicate ? file.name + ' · ' + file.key.slice(0, 8) : file.name;
      label.textContent = labelText;
      if (!searchingTrash && Number.isFinite(file.size)) label.title = file.size.toLocaleString() + ' バイト';
      if (searchingTrash) {
        const restore = document.createElement('button');
        restore.type = 'button';
        restore.className = 'secondary';
        restore.textContent = '復元';
        restore.setAttribute('aria-label', labelText + 'を復元');
        restore.onclick = () => {
          if (busy || playerRequest) return;
          return writeAction(async () => {
            await checkAttachmentTarget(target);
            await attachmentTools.restoreAttachment(target.folder, target.game.id, file, library.writeFile);
            return afterAttachmentChange(target, '添付ファイルを復元しました。');
          });
        };
        row.append(label, restore);
        section.append(row);
        continue;
      }
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'secondary';
      open.textContent = kind === 'image' ? '画像を見る' : 'ダウンロード';
      open.setAttribute('aria-label', labelText + (kind === 'image' ? 'を見る' : 'をダウンロード'));
      open.onclick = () => showAttachment(target, file);
      row.append(label, open);
      if (kind === 'pdf') {
        const previewButton = document.createElement('button');
        previewButton.type = 'button';
        previewButton.className = 'secondary';
        previewButton.textContent = 'PDFを表示';
        previewButton.setAttribute('aria-label', labelText + 'をPDF表示');
        previewButton.onclick = () => showAttachment(target, file, true);
        row.append(previewButton);
      }
      if (attachmentEditingAllowed(target)) {
        if(group==='materials' && items.length>1){
          const index=items.indexOf(file);
          const controls=document.createElement('div');
          controls.className='material-order';
          const grip=document.createElement('strong');
          grip.textContent='⠿ '+(index+1);
          controls.append(grip);
          const canMove=()=>!busy&&!playerRequest&&attachmentTarget===target&&row.isConnected&&attachmentEditingAllowed(target);
          function moveBy(delta){
            if(!delta||!canMove())return;
            return writeAction(async()=>{
              await checkAttachmentTarget(target);
              await attachmentTools.moveMaterial(target.folder,target.game.id,items.map(item=>item.key),index,delta,library.writeFile);
              return afterAttachmentChange(target,'資料の表示順を保存しました。');
            });
          }
          for(const handle of [grip,label]){
            handle.draggable=true;
            handle.ondragstart=event=>{
              if(!canMove())return event.preventDefault();
              event.dataTransfer.effectAllowed='move';
              event.dataTransfer.setData('application/x-portal-material',String(index));
              dragging={row,index,moveBy};
              row.classList.add('moving-material');
            };
            handle.ondragend=endDrag;
          }
          row.ondragover=event=>{
            if(!dragging||!canMove())return;
            event.preventDefault();
            clearMark();
            event.dataTransfer.dropEffect=dragging.row===row?'none':'move';
            if(dragging.row===row)return;
            marked=row;
            row.classList.add(index<dragging.index?'insert-before':'insert-after');
          };
          row.ondragleave=event=>{
            if(marked===row&&!row.contains(event.relatedTarget))clearMark();
          };
          row.ondrop=event=>{
            if(!dragging)return;
            event.preventDefault();
            const source=dragging;
            endDrag();
            if(canMove())return source.moveBy(index-source.index);
          };
          for(const direction of [-1,1]){
            const move=document.createElement('button');
            move.type='button';
            move.className='secondary';
            move.textContent=direction<0?'↑ 上へ':'↓ 下へ';
            move.setAttribute('aria-label',labelText+(direction<0?'を上へ':'を下へ'));
            if(!items[index+direction])move.hidden=true;
            move.onclick=()=>moveBy(direction);
            controls.append(move);
          }
          row.prepend(controls);
        }
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'secondary';
        remove.classList.add('remove-material');remove.textContent = '削除';
        remove.setAttribute('aria-label', labelText + 'を削除');
        remove.onclick = () => {
          if (busy || playerRequest || !confirm('「' + labelText + '」を削除して、復元用の保管先に残しますか？')) return;
          attachmentRead?.abort();
          return writeAction(async () => {
            await checkAttachmentTarget(target);
            await attachmentTools.removeAttachment(target.folder, target.game.id, file, library.writeFile);
            clearAttachmentPreview();
            return afterAttachmentChange(target, '添付ファイルを削除しました。');
          });
        };
        row.append(remove);
      }
      section.append(row);
    }
    rows.push(section);
  }
  $('#attachmentList').replaceChildren(...rows);
}

async function showAttachment(target, file, previewPDF=false) {
  if (busy || attachmentTarget !== target) return;
  const {read, stop} = startAttachmentRead();
  clearAttachmentPreview();
  $('#attachmentStatus').textContent = 'ファイルを読み込んでいます…';
  try {
    const blob = await readTasks.readWithSignal(
      () => attachmentTools.readAttachment(target.folder, target.game.id, file.key, library.getFile, read.signal, attachmentEditingAllowed(target)), read.signal);
    if (read.signal.aborted || attachmentTarget !== target || !$('#attachments').open) return;
    if (previewPDF && file.kind === 'pdf') {
      const frame = $('#attachmentPdf');
      frame.hidden = false;
      $('#attachmentStatus').textContent = 'PDFの最初のページを表示しています…';
      await pdfPreview.showPDFInFrame(frame,blob,read.signal);
      if (read.signal.aborted || attachmentRead !== read || !$('#attachments').open) return;
      $('#attachmentStatus').textContent = '';
      frame.scrollIntoView({block:'nearest'});
      return;
    }
    const url = URL.createObjectURL(blob);
    if (file.kind === 'image') {
      attachmentImageUrl = url;
      const image = $('#attachmentImage');
      image.src = url;
      image.alt = file.name;
      try {
        await readTasks.readWithSignal(() => image.decode(), read.signal);
      } catch (error) {
        if (read.signal.aborted) throw read.signal.reason || error;
        throw new Error('画像を表示できません。元の画像を確認してください。' + file.name);
      }
      if (attachmentRead !== read || read.signal.aborted || attachmentTarget !== target || !$('#attachments').open) return;
      currentAttachmentImage = file;
      const index = imagesInAttachmentList.findIndex(item => item.key === file.key);
      $('#previousAttachmentImage').disabled = index <= 0;
      $('#nextAttachmentImage').disabled = index < 0 || index >= imagesInAttachmentList.length - 1;
      $('#attachmentZoom').value = '100';
      $('#attachmentZoom').oninput();
      $('#attachmentCaption').textContent = file.name;
      $('#attachmentPreview').hidden = false;
      $('#attachmentPreview').scrollIntoView({block:'nearest'});
    } else {
      const link = document.createElement('a');
      link.href = url;
      link.download = launcherEdition==='player'&&file.kind==='pdf'?file.name+'.pdf':file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    $('#attachmentStatus').textContent = '';
  } catch (error) {
    if (attachmentRead === read && (previewPDF || file.kind === 'image')) clearAttachmentPreview();
    attachmentReadFailed(target, read, error);
  } finally {
    stop();
  }
}

function moveAttachmentImage(step) {
  if (!currentAttachmentImage || !attachmentTarget) return;
  const index = imagesInAttachmentList.findIndex(file => file.key === currentAttachmentImage.key);
  const next = imagesInAttachmentList[index + step];
  if (index >= 0 && next) void showAttachment(attachmentTarget, next);
}
$('#previousAttachmentImage').onclick = () => moveAttachmentImage(-1);
$('#nextAttachmentImage').onclick = () => moveAttachmentImage(1);
$('#attachmentZoom').oninput = () => {
  const width = Number($('#attachmentZoom').value);
  const image = $('#attachmentImage');
  image.style.width = width === 100 ? '' : width + '%';
  image.classList.toggle('attachment-zoomed', width > 100);
};

async function checkAttachmentTarget(target) {
  if (attachmentTarget !== target || !attachmentEditingAllowed(target)) {
    throw new Error('作品と保存先を開き直してから編集してください。');
  }
  await requireLibraryConnection(true);
  if (!games.some(game => game.path === target.game.path && game.id === target.game.id && !game.identityConflict)) {
    throw new Error('作品が見つかりません。一覧を更新してください。');
  }
}

function openAttachments(game) {
  if (!root || !game || game.identityConflict || $('#attachments').open) return;
  const target = {folder: root, game};
  attachmentTarget = target;
  const {read, stop} = startAttachmentRead();
  clearAttachmentPreview();
  $('#attachmentGame').textContent = game.title;
  const editable=attachmentEditingAllowed(target);
  $('#attachmentEditor').hidden = !editable;
  $('#attachmentTrash').hidden=!editable;
  $('#attachmentHeading').textContent=editable?'資料・制作ファイルの管理':'ゲーム資料';
  $('#materialLibraryTitle').textContent=editable?'登録済み':'画像・PDF';
  $('#attachments').classList.toggle('editing-materials',editable);
  pendingMaterials=[];renderPendingMaterials();
  $('#attachmentTrash').setAttribute('aria-pressed', 'false');
  $('#attachmentTrash').textContent = '削除済み';
  $('#attachmentFiles').parentElement.hidden = false;
  $('#addAttachments').hidden = false;
  $('#attachmentFiles').value = '';
  $('#attachmentList').replaceChildren();
  $('#attachmentStatus').textContent = '添付ファイルを確認しています…';
  $('#attachments').showModal();$('#attachments').scrollTop=0;
  refreshAttachments(target, read.signal).then(() => {
    if (!read.signal.aborted && attachmentTarget === target) $('#attachmentStatus').textContent = '';
  }).catch(error => {
    attachmentReadFailed(target, read, error);
  }).finally(stop);
}

$('#attachments').addEventListener('close', () => {
  if ($('#attachments').open) return;
  attachmentRead?.abort();
  attachmentRead = null;
  attachmentTarget = null;pendingMaterials=[];renderPendingMaterials();
  clearAttachmentPreview();
});
$('#playAttachments').onclick = () => openAttachments(openedGame);
$('#editAttachments').onclick = () => openAttachments(editing);
$('#attachmentTrash').onclick = () => {
  const target = attachmentTarget;
  if (busy || !target || !attachmentEditingAllowed(target)) return;
  const button = $('#attachmentTrash'), trash = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', String(trash));
  button.textContent = trash ? '登録済みに戻る' : '削除済み';
  $('#materialLibraryTitle').textContent=trash?'削除済み・復元':'登録済み';
  $('#attachmentEditor').hidden=trash;
  $('#attachments').classList.toggle('editing-materials',!trash);
  $('#attachmentFiles').parentElement.hidden = trash;
  $('#addAttachments').hidden = trash;
  clearAttachmentPreview();
  const {read, stop} = startAttachmentRead();
  $('#attachmentList').replaceChildren();
  $('#attachmentStatus').textContent = '添付ファイルを確認しています…';
  refreshAttachments(target, read.signal).then(() => {
    if (attachmentRead === read && !read.signal.aborted) $('#attachmentStatus').textContent = '';
  }).catch(error => attachmentReadFailed(target, read, error)).finally(stop);
};
$('#addAttachments').onclick = () => {
  if (busy || playerRequest) return;
  const target = attachmentTarget;
  const files = [...pendingMaterials];
  if (!target || !files.length) {
    $('#attachmentStatus').textContent = '追加する画像・PDF・制作ファイルを選んでください。';
    return;
  }
  attachmentRead?.abort();
  const input = $('#attachmentFiles');
  input.disabled = true;
  return writeAction(async () => {
    await checkAttachmentTarget(target);
    $('#attachmentStatus').textContent=files.length+'件を保存しています…';
    await attachmentTools.addAttachments(target.folder, target.game.id, files, library.writeFile);
    pendingMaterials=[];renderPendingMaterials();
    input.value = '';
    clearAttachmentPreview();
    return afterAttachmentChange(target, '添付ファイルを追加しました。');
  }).finally(() => {input.disabled = false;});
};

$('#editPlaying').onclick=()=>{if(editingEnabled&&openedGame&&!openedGame.settingsError)editGame(openedGame);};

let saveBackupTarget=null;
const saveBackupReasons={'before-update':'本体更新の前','before-content-restore':'前の本体に戻す前','before-save-restore':'セーブ復元の前','before-save-sync':'共有セーブに切り替える前',manual:'手動退避'};
function downloadSaveBackup(gameId,backup){
  const blob=new Blob([JSON.stringify({schema:1,gameId,data:backup.data},null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='game-save-'+gameId+'-backup-'+backup.id+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function renderSaveBackups(){
  const target=saveBackupTarget;if(!target)return;
  const records=await localState.loadSaveBackups(target.libraryId,target.id);
  if(saveBackupTarget!==target||!$('#saveBackups').open)return;
  $('#saveBackupSummary').textContent=records.length?records.length+'件の退避があります（直近10件まで）。本体の版に合うセーブを選んでください。':'このPCには、この作品の退避履歴がまだありません。本体の更新・旧版復元前に作成します。';
  $('#saveBackupRows').replaceChildren(...records.map(backup=>{
    const row=document.createElement('article');row.className='maintenance-item';row.dataset.saveBackup=backup.id;
    const heading=document.createElement('strong');heading.textContent=new Date(backup.createdAt).toLocaleString('ja-JP')+' ／ '+saveBackupReasons[backup.reason];
    const detail=document.createElement('p');detail.textContent='本体：'+(backup.contentRevision==='original'?'初期版':backup.contentRevision)+' ／ '+Object.keys(backup.data).length+'項目 ／ '+new TextEncoder().encode(JSON.stringify(backup.data)).length+'バイト';
    const buttons=document.createElement('div');buttons.className='buttons';
    const download=document.createElement('button');download.className='secondary';download.textContent='JSONに書き出す';download.dataset.exportBackup=backup.id;download.onclick=()=>downloadSaveBackup(target.id,backup);
    const restore=document.createElement('button');restore.textContent='このセーブに戻す';restore.dataset.restoreBackup=backup.id;restore.onclick=()=>action(async()=>{
      await requireLibraryConnection();
      if(saveBackupTarget!==target||localLibrary!==target.libraryId||openedGame?.id!==target.id)throw new Error('作品・保存先が変わりました。履歴を開き直してください。');
      const game=openedGame;
      try{await withStoppedSave(game,()=>localState.restoreLocalSaveBackup(target.libraryId,target.id,backup.id,game.contentRevision||'original'));}
      catch(error){const recovery=stopGame?'ゲーム画面を閉じずに保存を再試行してください。':'「起動を再試行」で再開できます。';throw new Error('セーブの復元を完了できませんでした。変更前のセーブは保持しています。'+recovery+error.message,{cause:error});}
      $('#saveBackups').close();$('#playerStatus').textContent='セーブを復元しました。復元前のセーブも退避しました。「起動を再試行」で再開できます。';
      return 'セーブを復元しました。本体の版は変更していません。「起動を再試行」で再開できます。';
    });
    buttons.append(download,restore);row.append(heading,detail,buttons);return row;
  }));
}
$('#saveBackupsButton').onclick=()=>action(async()=>{
  if(!openedGame||!localLibrary)return;
  saveBackupTarget={libraryId:localLibrary,id:openedGame.id,title:openedGame.title};$('#saveBackupTarget').textContent=saveBackupTarget.title;
  $('#saveBackupRows').replaceChildren();$('#saveBackupSummary').textContent='履歴を読み込んでいます…';$('#saveBackups').showModal();await renderSaveBackups();
});
$('#saveBackups').addEventListener('close',()=>{if($('#saveBackups').open)return;saveBackupTarget=null;$('#saveBackupRows').replaceChildren();});

const usageLabels={active:'選択中の更新版',previous:'前の更新版',other:'それ以外の保存版（準備途中を含む）',unknown:'未分類の保存版'};
function usageSize(value){if(value<1024)return value.toLocaleString('ja-JP')+' B';const units=['KiB','MiB','GiB','TiB','PiB'];let size=value/1024,unit=0;while(size>=1024&&unit<units.length-1){size/=1024;unit++;}return size.toFixed(2)+' '+units[unit];}
function renderUsage(){
  const report=usageReport;if(!report)return;
  const complete=report.complete?'確認完了':'一部確認';
  $('#usagePanel').hidden=false;$('#usageSummary').textContent=report.folder+'：'+usageSize(report.bytes)+' ／ '+report.files.toLocaleString('ja-JP')+'ファイル（'+complete+'）／ '+new Date(report.checkedAt).toLocaleString('ja-JP');
  let rows=report.rows.filter(row=>$('#usageFilter').value==='versions'?row.releases.length:$('#usageFilter').value==='attention'?!row.complete||row.pending||row.uploading:true);
  rows=rows.toSorted($('#usageSort').value==='name'?(a,b)=>a.title.localeCompare(b.title,'ja'):(a,b)=>b.bytes-a.bytes||a.title.localeCompare(b.title,'ja'));
  const shown=rows.slice(0,usageLimit);$('#usageResultsCount').textContent=rows.length+'件中 '+shown.length+'件を表示';$('#usageMore').hidden=shown.length>=rows.length;
  $('#usageWarnings').hidden=!report.warnings.length;$('#usageWarnings').replaceChildren(...report.warnings.map(warning=>{const line=document.createElement('p');line.textContent=warning.path+'：'+warning.message;return line;}));
  $('#usageRows').replaceChildren(...shown.map(row=>{
    const box=document.createElement('article');box.className='maintenance-item';box.dataset.usagePath=row.path;
    const title=document.createElement('strong');title.textContent=row.title+' ／ '+usageSize(row.bytes)+' ／ '+row.files+'ファイル';
    const path=document.createElement('p');path.className='issue-path';path.textContent='保存場所：'+row.path;
    const breakdown=document.createElement('p');breakdown.textContent='初期本体・通常ファイル '+usageSize(row.originalBytes)+' ／ 設定・管理 '+usageSize(row.metadataBytes)+' ／ 選択中の更新版 '+usageSize(row.activeBytes)+' ／ 前の更新版 '+usageSize(row.previousBytes)+' ／ その他の保存版 '+usageSize(row.otherBytes)+' ／ 未分類 '+usageSize(row.unknownBytes);
    box.append(title,path,breakdown);
    if(!row.complete||row.uploading||row.pending){const note=document.createElement('p');note.className='notice';note.textContent=row.pending?'更新結果未確認です。「本体を更新」から更新状態を確認してください。':row.uploading?'投稿途中のフォルダーです。':'このフォルダーは一部を確認できませんでした。';box.append(note);}
    if(row.releases.length){const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='保存版 '+row.releases.length+'件の内訳';details.append(summary);
      for(const release of row.releases.slice(0,100)){const item=document.createElement('p');item.className='issue-path';item.textContent=usageLabels[release.status]+' ／ '+usageSize(release.bytes)+' ／ '+release.files+'ファイル ／ '+release.path;details.append(item);}
      if(row.releases.length>100){const more=document.createElement('p');more.textContent='先頭100件を表示しています。全件は結果のJSONに含みます。';details.append(more);}box.append(details);
    }
    return box;
  }));
}
$('#measureUsage').onclick=()=>action(async()=>{
  if(!inspectionRoot)return;
  const handle=inspectionRoot,controller=new AbortController();usageController=controller;
  $('#cancelUsage').hidden=false;$('#cancelUsage').disabled=false;$('#usagePanel').hidden=false;$('#usagePanel').open=true;
  $('#usageFilter').disabled=true;$('#usageSort').disabled=true;$('#usageSummary').textContent='容量を確認しています…';
  try{
    const result=await usageTools.measureLibraryUsage(handle,library,updateTools,{signal:controller.signal,onProgress:progress=>{if(usageController===controller)$('#usageSummary').textContent='容量を確認しています：'+progress.files+'ファイル ／ '+usageSize(progress.bytes);}});
    if(inspectionRoot!==handle||!$('#inspection').open)return;
    usageReport=result;usageLimit=60;renderUsage();return result.complete?'使用容量を確認しました。':'容量は確認できた範囲だけです。未確認の理由を確認してください。';
  }catch(error){if(error.name==='AbortError'){if(usageReport)renderUsage();else $('#usageSummary').textContent='容量確認を中止しました。';return '容量確認を中止しました。';}throw error;}
  finally{if(usageController===controller)usageController=null;$('#cancelUsage').hidden=true;$('#usageFilter').disabled=false;$('#usageSort').disabled=false;}
});
$('#cancelUsage').onclick=()=>{if(usageController){usageController.abort();$('#usageSummary').textContent='中止しています（現在の読み取り応答を待っています）';}};
$('#inspection').addEventListener('close',()=>usageController?.abort());
for(const id of ['usageFilter','usageSort'])$('#'+id).onchange=()=>{usageLimit=60;renderUsage();};
$('#usageMore').onclick=()=>{usageLimit+=60;renderUsage();};
$('#exportUsage').onclick=()=>{if(!usageReport)return;const blob=new Blob([JSON.stringify({...usageReport,launcherVersion:compatibilityTools.LAUNCHER_VERSION},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='game-portal-usage-'+usageReport.checkedAt.replace(/[:.]/g,'-')+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};

$('#exportSharedLauncher').onclick=()=>action(async()=>{
  await requireLibraryConnection();if(!root||!localLibrary)throw new Error('共有する保存先を選んでください。');
  const path=$('#sharedFolderPath').value,info=folderSharing.connectionInfo({schema:1,libraryId:localLibrary,name:root.name,path});
  const html=folderSharing.portableLauncher(launcherSource(),info);
  try{localStorage.setItem('game-portal.folder-path.'+localLibrary,path);}catch{}
  const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='GAME-PORTAL-SHARED.html';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  return '共有用HTMLを保存しました。別PCでは初回だけ案内されたフォルダーを選んでください。';
});

function editingAccessError(error){reportError(error);if($('#player').open)$('#playerStatus').textContent=numberedMessage(error);}
for(const id of ['postButton','editPlaying','updatePlaying']){
  const button=$('#'+id),proceed=button.onclick;let permissionPending=false;
  button.onclick=()=>{
    if(permissionPending||busy||starting||!editingEnabled||!root)return;
    const folder=root;let permission;permissionPending=true;
    try{permission=Promise.resolve(requestFolderPermission(folder,'readwrite'));}
    catch(error){permissionPending=false;editingAccessError(error);return;}
    return permission.then(result=>{
      if(result!=='granted')throw new Error('ゲームを追加・編集するには保存の許可が必要です。');
      if(root!==folder||busy||starting||!editingEnabled)return;
      return proceed();
    }).catch(editingAccessError).finally(()=>{permissionPending=false;});
  };
}

$('#downloadFolderConfig').onclick=()=>action(()=>{
 const path=$('#sharedFolderPath').value.trim();
 if(!path||/[\r\n\0]/.test(path)||new TextEncoder().encode(path).length>8192||path.startsWith('"')||path.endsWith('"'))throw new Error('保存先のパスを、引用符を付けずに1行で入力してください。');
 const url=URL.createObjectURL(new Blob([path+'\n'],{type:'text/plain;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='GAME-PORTAL-FOLDER.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 return '設定ファイルをHTML・起動補助と同じ場所に置き、自動接続を再試行してください。接続済みの保存先を変える場合は起動補助を開き直します。';
});
