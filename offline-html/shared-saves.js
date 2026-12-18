// Immutable, per-game snapshots: concurrent PCs publish different filenames.
// Vector clocks detect concurrent progress without trusting wall-clock times.
import {readWithSignal} from './read-task.js';
const id=/^[a-f0-9]{32}$/;
export const saveText=data=>JSON.stringify(Object.fromEntries(Object.keys(data).sort().map(key=>[key,data[key]])));
export function validClock(clock){return !!clock&&typeof clock==='object'&&(Object.getPrototypeOf(clock)===Object.prototype||Object.getPrototypeOf(clock)===null)&&Object.keys(clock).length<=128&&Object.entries(clock).every(([key,n])=>id.test(key)&&Number.isSafeInteger(n)&&n>0);}
const covers=(a,b)=>Object.entries(b).every(([key,n])=>(a[key]||0)>=n);
const combine=records=>{const clock={};for(const record of records)for(const [key,n]of Object.entries(record.clock))clock[key]=Math.max(clock[key]||0,n);return clock;};
export function validSnapshot(value,libraryId,gameId,validSave){return !!value&&value.schema===1&&value.libraryId===libraryId&&value.gameId===gameId&&typeof value.revision==='string'&&typeof value.deviceId==='string'&&id.test(value.revision)&&id.test(value.deviceId)&&validClock(value.clock)&&value.clock[value.deviceId]>0&&typeof value.createdAt==='string'&&Number.isFinite(Date.parse(value.createdAt))&&validSave(value.data);}
export function saveHeads(records){return records.filter(a=>!records.some(b=>a!==b&&covers(b.clock,a.clock)&&!covers(a.clock,b.clock)));}
const cancelled=signal=>signal?.throwIfAborted();
async function checkRoot(root,libraryId,tools,signal){if(await readWithSignal(()=>tools.loadLibraryId(root),signal)!==libraryId)throw Error('セーブの共有先IDが変わりました。フォルダーを再接続してください。');}
async function directory(root,gameId,create=false){try{return await(await(await root.getDirectoryHandle('.gameportal',{create})).getDirectoryHandle('shared-saves',{create})).getDirectoryHandle(gameId,{create});}catch(error){if(!create&&error.name==='NotFoundError')return null;throw error;}}
async function readRecords(dir,libraryId,gameId,local,signal,read,parallel=false){
  const records=[];let total=0,count=0;if(!dir)return records;
  // Launch only: bound simultaneous NAS reads and preserve directory order.
  // Keep normal synchronization and all writes sequential.
  const batch=[];
  async function flushBatch(){
    const loaded=await Promise.all(batch.map(async entry=>{
      const file=await read(()=>entry.getFile());total+=file.size;if(file.size>510000||total>16*1024*1024)throw Error('共有セーブの容量が大きすぎます。');
      const text=await read(()=>file.text());let record;try{record=JSON.parse(text);}catch{throw Error('共有セーブが壊れているか保存途中です。保存したPCで同期を再試行してください。');}
      if(!validSnapshot(record,libraryId,gameId,local.validSave)||entry.name!==record.revision+'.json')throw Error('共有セーブの形式・作品IDを確認してください。');
      return record;
    }));
    records.push(...loaded);
    batch.length=0;
  }
  const iterator=dir.values()[Symbol.asyncIterator]();
  for(;;){
    const next=await read(()=>iterator.next());if(next.done)break;const entry=next.value;
    cancelled(signal);
    // Finder/Explorer metadata can accompany copied NAS folders. Never read or
    // delete it, and do not mistake it for a corrupt save. Keep unknown entries
    // and real snapshot validation strict.
    if(entry.kind==='file'&&/^(?:\.DS_Store|Thumbs\.db|desktop\.ini|\._[a-f0-9]{32}\.json)$/i.test(entry.name))continue;
    // Synology creates this thumbnail directory beside files. Do not enter it.
    if(entry.kind==='directory'&&entry.name==='@eaDir')continue;
    if(entry.kind!=='file'||!/^([a-f0-9]{32})\.json$/.test(entry.name))throw Error('共有セーブに不明なファイルがあります。元データを残して確認してください。');
    if(++count>256)throw Error('共有セーブの記録が多すぎます。フォルダーをバックアップして確認してください。');
    batch.push(entry);
    if(batch.length===(parallel ? 4 : 1))await flushBatch();
  }
  if(batch.length)await flushBatch();
  return records;
}
export async function syncSave(root,libraryId,gameId,tools,local,{signal,pullOnly=false,resolution=null,launchRead}={}){
  if(!id.test(libraryId)||!id.test(gameId))throw Error('セーブのライブラリ・作品IDを確認してください。');
  // Only individual startup reads may expire. A commit and any verification
  // of an actual write must settle before releasing the play lock.
  const read=pullOnly && launchRead ? launchRead : operation=>readWithSignal(operation,signal);
  const verifyRoot=()=>read(()=>checkRoot(root,libraryId,tools,signal));
  cancelled(signal);await verifyRoot();
  let current=await read(()=>local.loadSaveSync(libraryId,gameId)),dir=await read(()=>directory(root,gameId));
  const finish=async({verifyOnly=false,preflightSignal}={})=>{
    // Persisted intent makes an uncertain close retry the SAME snapshot only.
    const record=current.state.pending,text=JSON.stringify(record),name=record.revision+'.json';
    const wait=verifyOnly ? read : operation=>readWithSignal(operation,preflightSignal);
    if(!verifyOnly){
      if(await wait(()=>root.queryPermission({mode:'readwrite'}))!=='granted')throw Error('セーブを共有する保存許可が必要です。設定の「今すぐセーブを同期」を押してください。');
      await checkRoot(root,libraryId,tools,preflightSignal);
    }
    let existing=null;
    if(dir)try{
      const handle=await wait(()=>dir.getFileHandle(name));
      const file=await wait(()=>handle.getFile());
      existing=await wait(()=>file.text());
    }catch(error){if(error.name!=='NotFoundError')throw error;}
    // Repair only a truncated prefix of this PC's own pending revision.
    // A complete or unrelated snapshot at the same path requires inspection.
    if(existing!==null&&existing!==text&&!text.startsWith(existing)){
      throw Error('共有セーブの確認記録が一致しません。元データを保持しています。');
    }
    if(verifyOnly){
      if(existing!==text)throw Error('前回のセーブ共有を確認できていません。設定から同期を再試行してください。');
      await verifyRoot();
      cancelled(preflightSignal);
    }else{
      cancelled(preflightSignal);
      if(existing!==text){
        // From the first write onward, drain verification before releasing the play lock.
        dir||=await directory(root,gameId,true);
        await checkRoot(root,libraryId,tools);
        try{await tools.writeFile(dir,name,text);}catch(cause){throw Error('セーブの共有結果を確認できません。このPCのデータと確認記録を残しました。同じPCで同期を再試行してください。',{cause});}
      }
      try {
        const currentDirectory=await directory(root,gameId);
        if(!currentDirectory)throw Error('共有セーブのフォルダーが見つかりません。');
        const savedFile=await (await currentDirectory.getFileHandle(name)).getFile();
        if(await savedFile.text()!==text)throw Error('共有セーブの保存結果が一致しません。');
        await checkRoot(root,libraryId,tools);
        dir=currentDirectory;
      } catch(cause) {
        throw Error('セーブの共有結果を確認できません。このPCのデータと確認記録を残しました。同じPCで同期を再試行してください。',{cause});
      }
    }
    await local.commitSaveSync(libraryId,gameId,current,{schema:1,base:saveText(record.data),clock:record.clock,pending:null});
    current=verifyOnly ? await read(()=>local.loadSaveSync(libraryId,gameId)) : await local.loadSaveSync(libraryId,gameId);
  };
  if(current.state.pending)await finish({verifyOnly:pullOnly,preflightSignal:signal});
  cancelled(signal);
  const records=await readRecords(dir,libraryId,gameId,local,signal,read,pullOnly),heads=saveHeads(records),remoteClock=combine(records),clock=combine([...records,{clock:current.state.clock}]),dataText=saveText(current.data),base=current.state.base;
  // A choice describes both sides. Another tab or a save import can change
  // local progress while the conflict panel remains open. Canonicalize keys so
  // equivalent local saves do not produce a spurious stale-choice warning.
  const observed={libraryId,gameId,records:records.toSorted((a,b)=>a.revision.localeCompare(b.revision)),local:{data:dataText,base,clock:saveText(current.state.clock)}};
  const observedHash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(observed)));
  const fingerprint=[...new Uint8Array(observedHash)].map(n=>n.toString(16).padStart(2,'0')).join('');
  cancelled(signal);
  if(resolution&&resolution.fingerprint!==fingerprint){const error=Error('共有先またはこのPCのセーブが変わりました。「今すぐセーブを同期」で最新の内容を確認し、選び直してください。');error.code='STALE_SAVE_CHOICE';throw error;}
  const distinct=new Set(heads.map(r=>saveText(r.data))),remote=heads[0],dirty=base===null?Object.keys(current.data).length>0:dataText!==base;
  // Different contents may replace this PC's save only if the shared history
  // includes its last synchronized version. A restored share can contain a
  // concurrent branch while missing this version entirely.
  const different=!!remote&&dataText!==saveText(remote.data);
  const missingLocalHistory=different&&!covers(remoteClock,current.state.clock);
  const conflict=distinct.size>1||missingLocalHistory||!remote&&base!==null&&Object.keys(current.data).length>0||different&&dirty&&!covers(current.state.clock,remoteClock);
  if(conflict&&!resolution)return {state:'conflict',heads,fingerprint,reason:missingLocalHistory||!remote?'共有先に、このPCで最後に同期した履歴がありません。このPCのデータを残し、使うセーブを確認してください。':null};
  let chosen=current.data;
  if(resolution){
    if(resolution.revision!=='local'){const selected=heads.find(r=>r.revision===resolution.revision);if(!selected)throw Error('選択したセーブが変わりました。');chosen=selected.data;}
  }else if(remote&&(!dirty||dataText===saveText(remote.data))){
    cancelled(signal);await verifyRoot();
    cancelled(signal);
    await local.commitSaveSync(libraryId,gameId,current,{schema:1,base:saveText(remote.data),clock,pending:null},remote.data);
    return {state:dataText===saveText(remote.data)?'unchanged':'downloaded'};
  }else if(!dirty)return {state:'unchanged'};
  if(pullOnly)return {state:'local'};
  cancelled(signal);
  if(await read(()=>root.queryPermission({mode:'readwrite'}))!=='granted')throw Error('セーブを共有する保存許可が必要です。設定の「今すぐセーブを同期」を押してください。');
  const deviceId=await local.saveDeviceId();clock[deviceId]=(clock[deviceId]||0)+1;
  cancelled(signal);
  const record={schema:1,libraryId,gameId,revision:crypto.randomUUID().replaceAll('-',''),deviceId,clock,createdAt:new Date().toISOString(),data:chosen};
  if(!validSnapshot(record,libraryId,gameId,local.validSave))throw Error('セーブの共有履歴が上限に達しました。元データを残して確認してください。');
  // After persisting this intent, drain publication/verification even if canceled.
  await local.commitSaveSync(libraryId,gameId,current,{...current.state,pending:record},chosen);
  current=await local.loadSaveSync(libraryId,gameId);await finish();
  // Remove only observed ancestors after verified publication, retaining ten
  // snapshots. New concurrent files are never deleted by this pass.
  const generations=value=>Object.values(value.clock).reduce((sum,n)=>sum+n,0);
  const keep=new Set([record.revision,...heads.map(r=>r.revision),...records.toSorted((a,b)=>generations(b)-generations(a)).slice(0,10).map(r=>r.revision)]);
  for(const old of records)if(!keep.has(old.revision)&&covers(record.clock,old.clock))try{await dir.removeEntry(old.revision+'.json');}catch{/* Safe to retain an extra backup. */}
  return {state:'uploaded'};
}
