import { checkCompatibility, ensureCompatibility, LAUNCHER_VERSION } from './compatibility.js';
import { resolveGameContent } from './updates.js';
import {nativeLayout,validateExe,isLauncherEntry} from './native-tools.js';
import {isTransientFolderReadError,readWithSignal} from './read-task.js';
const MAX_FILES = 500, MAX_BYTES = 200 * 1024 * 1024;
// These belong to launcher metadata, not the game's resource tree. A failed
// Windows/SMB replacement can leave an RF file that another PC cannot read.
export function isGamePortalSidecar(name) {
  return /\.gameportal\.json(?:$|~RF[0-9a-f]{1,32}\.tmp$|\.desktop-[0-9a-f]{64}\.tmp$|\.crswap$)/i.test(name);
}
export function safePath(value) {
  if (typeof value !== 'string' || !value || value.length > 1000 || value.split('/').some(p => !p || p === '.' || p === '..' || /[\\:\x00-\x1f<>"|?*]/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p))) throw new Error('安全に扱えないファイル名です。');
  return value.split('/');
}
// Validate the whole destination tree, not just each filename. Windows folds
// case for directories too; macOS also equates canonical Unicode spellings.
// Compare normalized keys only: preserve every original filename on disk.
// Portal records must never come from game uploads.
export function uploadPaths(input) {
  const files=[...input],relative=files.some(file=>!!file.webkitRelativePath);
  if(relative&&files.some(file=>!file.webkitRelativePath||file.webkitRelativePath.split('/')[0]!==files[0].webkitRelativePath.split('/')[0]))throw new Error('同じフォルダーのファイルをまとめて選び直してください。');
  const paths=files.map(file=>relative?file.webkitRelativePath.split('/').slice(1).join('/'):file.name),nodes=new Map();
  for(const path of paths){
    const parts=safePath(path);
    if(parts.some(part=>/^\.gameportal(?:$|[-.])/i.test(part)||isGamePortalSidecar(part)))throw new Error('管理用ファイルが含まれています。ゲームの書き出しフォルダーだけを選んでください。');
    for(let i=1;i<=parts.length;i++){
      const name=parts.slice(0,i).join('/'),key=name.normalize('NFC').toLowerCase(),kind=i===parts.length?'file':'directory',previous=nodes.get(key);
      if(previous&&(previous.name!==name||previous.kind!==kind||kind==='file'))throw new Error('同じ名前または保存先が重なるファイル・フォルダーがあります。名前を変更して選び直してください。');
      nodes.set(key,{name,kind});
    }
  }
  return paths;
}
export async function getFile(root, path, {signal}={}) {
  const parts = safePath(path); let folder = root;
  for (const part of parts.slice(0, -1)) {
    signal?.throwIfAborted();
    folder = await folder.getDirectoryHandle(part);
  }
  signal?.throwIfAborted();
  const handle=await folder.getFileHandle(parts.at(-1));
  signal?.throwIfAborted();
  return handle.nativeDesktop?handle.getFile({signal}):handle.getFile();
}
export async function writeFile(root, path, content) {
  const parts = safePath(path); let folder = root;
  for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true });
  const handle = await folder.getFileHandle(parts.at(-1), { create: true });
  const writer = await handle.createWritable({ mode: 'exclusive' });
  try { await writer.write(content); await writer.close(); }
  catch (error) { await writer.abort().catch(() => {}); throw error; }
}
function parseLibraryId(text) {
  let data;try { data=JSON.parse(text); } catch { throw new Error('保管フォルダーのID設定が壊れています。'); }
  if (!data || data.schema !== 1 || typeof data.id !== 'string' || !/^[a-f0-9]{32}$/.test(data.id)) throw new Error('保管フォルダーのID設定を確認してください。');
  return data.id;
}
export async function loadLibraryId(root) {
  await checkCompatibility(root);
  try { const file = await getFile(root, '.gameportal/library-id.json'); if (file.size > 1024) throw new Error('保管フォルダーのID設定が大きすぎます。'); return parseLibraryId(await file.text()); }
  catch (error) { if (error.name === 'NotFoundError') return null; throw error; }
}
export async function ensureLibraryId(root, expectedId=null) {
  await checkLibraryRoot(root);
  const existing = await loadLibraryId(root);
  if(expectedId && existing!==expectedId)throw Object.assign(new Error('保管フォルダーのIDが変わりました。保存先を確認し、接続し直してください。'),{code:'LIBRARY_ID_CHANGED'});
  await ensureCompatibility(root); if (existing) return existing;
  const folder = await root.getDirectoryHandle('.gameportal', { create: true });
  const handle = await folder.getFileHandle('library-id.json', { create: true });
  const writer = await handle.createWritable({ mode: 'exclusive' });
  try {
    const readCurrent=async()=>{
      // The native Mac writer exposes an empty ID through its original handle
      // until the first commit. Reopening the path would fail before it exists.
      const file=await handle.getFile();
      if(file.size>1024)throw new Error('保管フォルダーのID設定が大きすぎます。');
      return file.text();
    };
    const text = await readCurrent();
    if (text) { const id = parseLibraryId(text); await writer.abort(); return id; }
    const id = crypto.randomUUID().replaceAll('-', '');
    await writer.write(JSON.stringify({ schema: 1, id }, null, 2));
    const current=await readCurrent();
    if(current){
      const peerId=parseLibraryId(current);
      await writer.abort();
      return peerId;
    }
    await writer.close();
    if (await loadLibraryId(root) !== id) throw new Error('初期設定中に別の更新がありました。フォルダーを選び直してください。');
    return id;
  } catch (error) { await writer.abort().catch(() => {}); throw error; }
}
export async function loadMetadata(root) {
  try {
    const file = await getFile(root, '.gameportal/library.json');
    if (file.size > 2 * 1024 * 1024) throw new Error('管理情報のサイズが大きすぎます。');
    let data;try { data = JSON.parse(await file.text()); } catch { throw new Error('旧管理情報のJSONが壊れています。'); }
    if (!data || data.schema !== 1 || !data.games || Array.isArray(data.games) || typeof data.games !== 'object') throw new Error('管理情報の形式を確認してください。');
    return data;
  } catch (e) { if (e.name === 'NotFoundError') return { schema: 1, revision: null, games: {} }; throw e; }
}
export async function saveMetadata(root, data) {
  const current = await loadMetadata(root);
  if (current.revision !== data.revision) throw new Error('別の画面で管理情報が更新されています。「再読み込み」してから編集してください。');
  const next = { ...data, revision: crypto.randomUUID() };
  const text=JSON.stringify(next,null,2);
  if(new Blob([text]).size>2*1024*1024)throw Error('管理情報のサイズが大きすぎます。');
  await writeFile(root,'.gameportal/library.json',text);
  data.revision = next.revision;
}
export function tagsFrom(text) {
  return [...new Set(String(text).split(/[,、\n]/).map(s => s.trim()).filter(Boolean))].slice(0, 32).map(s => s.slice(0, 32));
}
export function parseGameSettings(text, path = '') {
    if (new TextEncoder().encode(text).length > 2 * 1024 * 1024) throw new Error('ゲーム設定のサイズが大きすぎます。');
    let data;try { data = JSON.parse(text); } catch { throw new Error('ゲーム設定のJSONが壊れています。'); }
    if (!data || data.schema !== 1 || typeof data.id !== 'string' || !/^[a-f0-9]{32}$/.test(data.id) ||
      typeof data.title !== 'string' || !data.title.trim() || data.title.length > 120 ||
      !Array.isArray(data.tags) || data.tags.length > 32 || data.tags.some(t => typeof t !== 'string' || t.length > 32) ||
      typeof data.developmentEnvironment !== 'string' || data.developmentEnvironment.length > 120 ||
      (data.noSave !== undefined && typeof data.noSave !== 'boolean') ||
      (data.description !== undefined && (typeof data.description !== 'string' || data.description.length > 2000)) ||
      (data.instructions !== undefined && (typeof data.instructions !== 'string' || data.instructions.length > 4000)) ||
      ['author','group'].some(key => data[key] !== undefined &&
        (typeof data[key] !== 'string' || data[key].length > 80)) ||
      (data.createdAt !== undefined &&
        (typeof data.createdAt !== 'string' || !Number.isFinite(Date.parse(data.createdAt)))) ||
      (data.deletedAt !== undefined && data.deletedAt !== null &&
        (typeof data.deletedAt !== 'string' || !Number.isFinite(Date.parse(data.deletedAt)))) ||
      (data.thumbnail !== null && (typeof data.thumbnail !== 'string' || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(data.thumbnail)))) {
      throw new Error('ゲーム設定の形式を確認してください：' + path + '.gameportal.json');
    }
    return {...data,description:data.description ?? '',instructions:data.instructions ?? ''};
}
export async function loadGameSettings(root, path, entryFolder) {
  safePath(path);
  const settingsPath=path+'.gameportal.json';
  try {
    const file = entryFolder
      ? await getFile(entryFolder,safePath(settingsPath).at(-1))
      : await getFile(root,settingsPath);
    if (file.size > 2 * 1024 * 1024) throw new Error('ゲーム設定のサイズが大きすぎます。');
    const text = await file.text(), data = parseGameSettings(text, path);
    return { data, text };
  } catch (error) { if (error.name === 'NotFoundError') return { data: null, text: null }; throw error; }
}
let settingsSaveObserver=async()=>{};
export function setSettingsSaveObserver(observer){settingsSaveObserver=observer;}
const settingsDigest=async text=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(b=>b.toString(16).padStart(2,'0')).join('');
function unconfirmedSettingsSave(attempt,cause){const error=new Error('保存結果未確認です。書き込みが反映されている可能性があります。再保存せず、接続を戻して「保存結果を確認」を押してください。'+(cause?.message?' '+cause.message:''));error.code='SETTINGS_SAVE_UNCONFIRMED';error.attempt=attempt;return error;}
export async function verifySettingsSave(root,attempt){
  if(!attempt||attempt.schema!==1||!/^[0-9a-f]{32}$/.test(attempt.id)||!/^[0-9a-f-]+\.json$/.test(attempt.historyName)||!/^[0-9a-f]{64}$/.test(attempt.expectedHash)||attempt.beforeHash!==null&&!/^[0-9a-f]{64}$/.test(attempt.beforeHash))throw new Error('保存確認の記録が不正です。');
  safePath(attempt.gamePath);
  if(attempt.libraryId&&await loadLibraryId(root)!==attempt.libraryId)throw new Error('保存した保管フォルダーを選んでください。別のライブラリでは確認できません。');
  const historyFile=await getFile(root,`.gameportal/history/${attempt.id}/${attempt.historyName}`);
  if(historyFile.size>12*1024*1024)throw new Error('保存確認の履歴が大きすぎます。');
  const history=JSON.parse(await historyFile.text());
  if(history.schema!==1||history.gamePath!==attempt.gamePath||typeof history.after!=='string'||await settingsDigest(history.after)!==attempt.expectedHash)throw new Error('保存確認の履歴が一致しません。');
  if((history.before===null?null:typeof history.before==='string'?await settingsDigest(history.before):'invalid')!==attempt.beforeHash)throw new Error('保存前の確認記録が一致しません。');
  const desired=parseGameSettings(history.after,attempt.gamePath);if(desired.id!==attempt.id)throw new Error('保存確認の作品IDが一致しません。');
  let actual=null;try{const file=await getFile(root,attempt.gamePath+'.gameportal.json');if(file.size>2*1024*1024)throw new Error('現在の設定が大きすぎます。');actual=await file.text();}catch(error){if(error.name!=='NotFoundError')throw error;}
  const hash=actual===null||actual===''&&attempt.beforeHash===null?null:await settingsDigest(actual);
  if(hash===attempt.expectedHash)return {state:'confirmed',game:desired};
  if(hash===attempt.beforeHash)return {state:'not-saved',game:desired};
  return {state:'changed'};
}
export async function saveGameSettings(root, game, values, options={}) {
  await checkCompatibility(root);
  let current;
  if(options.retryAttempt){
    if(options.retryAttempt.gamePath!==game.path||options.retryAttempt.id!==game.id||(await verifySettingsSave(root,options.retryAttempt)).state!=='not-saved')throw new Error('現在の設定が変わりました。再保存せず、保存結果を確認してください。');
    if(options.retryAttempt.beforeHash===null){let text=null;try{const file=await getFile(root,game.path+'.gameportal.json');if(file.size>2*1024*1024)throw new Error('現在の設定が大きすぎます。');text=await file.text();}catch(error){if(error.name!=='NotFoundError')throw error;}if(text!==null&&text!=='')throw new Error('現在の設定が変わりました。');current={data:null,text:null};}
  }
  current||=await loadGameSettings(root, game.path);
  if (current.text !== game.settingsText) throw new Error('このゲームの設定が更新されています。「再読み込み」してから編集してください。');
  if(!Array.isArray(values.tags)||values.tags.length>32||values.tags.some(tag=>typeof tag!=='string'||tag.trim().length>32))throw new Error('タグは32こまで、1つ32文字以内で設定してください。');
  const next = { ...current.data, schema: 1, id: game.id, title: values.title.trim(),
    tags: tagsFrom(values.tags.join(',')), developmentEnvironment: values.developmentEnvironment.trim(),
    description: values.description ?? current.data?.description ?? '', instructions: values.instructions ?? current.data?.instructions ?? '',
    thumbnail: values.thumbnail, savedWithVersion: LAUNCHER_VERSION, updatedAt: new Date().toISOString() };
  if(typeof values.noSave==='boolean')next.noSave=values.noSave;
  if (typeof next.description !== 'string' || next.description.length > 2000 || typeof next.instructions !== 'string' || next.instructions.length > 4000) throw new Error('概要は2000文字、操作方法は4000文字以内で入力してください。');
  next.description=next.description.trim();next.instructions=next.instructions.trim();
  if (!next.title || next.title.length > 120 || next.developmentEnvironment.length > 120 ||
    (next.thumbnail !== null && (typeof next.thumbnail !== 'string' || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(next.thumbnail)))) throw new Error('ゲーム設定の入力内容を確認してください。');
  for (const key of ['author','group']) {
    if (!Object.hasOwn(values,key)) continue;
    if (typeof values[key] !== 'string' || values[key].length > 80) throw new Error('作者名・所属は80文字以内にしてください。');
    next[key] = values[key].trim();
  }
  if (options.kind === 'post' && !next.createdAt) next.createdAt = next.updatedAt;
  if (Object.hasOwn(values, 'deletedAt')) {
    next.deletedAt = values.deletedAt;
    if (next.deletedAt !== null &&
        (typeof next.deletedAt !== 'string' || !Number.isFinite(Date.parse(next.deletedAt)))) {
      throw new Error('作品の削除日時を確認できません。');
    }
  }
  const text = JSON.stringify(next, null, 2) + '\n';
  if (new TextEncoder().encode(text).length > 2 * 1024 * 1024) throw new Error('ゲーム設定のサイズが大きすぎます。');
  if (next.tags.length > 12 || next.deletedAt) {
    await ensureCompatibility(root, {extendedTags: next.tags.length > 12, gameTrash: !!next.deletedAt});
  }
  const attempt={schema:1,id:game.id,gamePath:game.path,libraryId:options.libraryId||null,historyName:crypto.randomUUID()+'.json',expectedHash:await settingsDigest(text),beforeHash:current.text===null?null:await settingsDigest(current.text),kind:options.kind||'edit',uploadFolder:options.uploadFolder||null};
  const parts = safePath(game.path + '.gameportal.json'); let folder = root;
  for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part);
  const filename = parts.at(-1);
  const readLive = async()=> (await folder.getFileHandle(filename)).getFile();
  let tracked=false;
  const track=async()=>{
    const history = { schema: 1, gamePath: game.path, before: current.text, after: text, savedAt: new Date().toISOString() };
    await writeFile(root, `.gameportal/history/${game.id}/${attempt.historyName}`, JSON.stringify(history, null, 2));
    await settingsSaveObserver('started',attempt);tracked=true;
  };
  // Creating a file handle can leave an empty file even when opening or writing
  // its stream fails. Record the initial intent before creating that file so
  // every ambiguous placeholder has the existing explicit recovery path.
  const initial=current.text===null;
  if(initial)await track();
  let writer;
  try {
    const handle=await folder.getFileHandle(filename, { create: true });
    writer=await handle.createWritable({ mode: 'exclusive' });
  } catch (error) {
    if(initial)throw unconfirmedSettingsSave(attempt,error);
    if(error.name==='NoModificationAllowedError')throw new Error('このゲームの設定は別の画面で保存中です。少し待って再読み込みしてください。');
    throw error;
  }
  let closing=false;
  try {
    const checkBaseline=async()=>{
      const live=await readLive();
      if(live.size>2*1024*1024||await live.text()!==(current.text??''))throw new Error('このゲームの設定が更新されています。「再読み込み」してから編集してください。');
    };
    await checkBaseline();
    if(!tracked)await track();
    await writer.write(text);
    // A client using a different locking mechanism may save during staging.
    await checkBaseline();
    closing=true;await writer.close();
  } catch (error) {
    let aborted;
    try { await writer.abort(); aborted = true; } catch { aborted = false; }
    if (closing || initial || (tracked && !aborted)) throw unconfirmedSettingsSave(attempt,error);
    if (tracked) await settingsSaveObserver('cancelled',attempt).catch(()=>{});
    throw error;
  }
  try{if(await(await readLive()).text()!==text)throw new Error('保存後の設定が一致しません。');}
  catch(error){throw unconfirmedSettingsSave(attempt,error);}
  await settingsSaveObserver('confirmed',attempt).catch(()=>{});
}
export async function retrySettingsSave(root,attempt){
  const result=await verifySettingsSave(root,attempt);if(result.state!=='not-saved')throw new Error('未反映と確認できた保存だけ再試行できます。保存済みや別の変更を上書きしません。');
  const previous=attempt.beforeHash===null?null:(await loadGameSettings(root,attempt.gamePath)).text;
  await saveGameSettings(root,{path:attempt.gamePath,id:attempt.id,settingsText:previous},result.game,{kind:attempt.kind,uploadFolder:attempt.uploadFolder,retryAttempt:attempt,libraryId:attempt.libraryId});
}
export function validatePyxapp(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 22 || bytes.length > 50 * 1024 * 1024) throw new Error('PYXAPPは50MB以内にしてください。');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--) if (view.getUint32(at,true) === 0x06054b50) { end = at; break; }
  if (end < 0 || view.getUint16(end+4,true) || view.getUint16(end+6,true)) throw new Error('PyxelでpackageしたPYXAPPを選択してください。');
  const count = view.getUint16(end+10,true), size = view.getUint32(end+12,true), start = view.getUint32(end+16,true);
  if (!count || count > MAX_FILES || start + size > end) throw new Error('PYXAPPの構造・ファイル数を確認してください。');
  let at = start, total = 0, startup = false; const names = new Set();
  for (let i = 0; i < count; i++) {
    if (at+46 > end || view.getUint32(at,true)!==0x02014b50) throw new Error('PYXAPPが壊れています。');
    const length=view.getUint16(at+28,true), extra=view.getUint16(at+30,true), comment=view.getUint16(at+32,true);
    const method=view.getUint16(at+10,true), flags=view.getUint16(at+8,true);
    if (at+46+length+extra+comment>end || (flags&1) || ![0,8].includes(method)) throw new Error('対応していないPYXAPPです。');
    const name=new TextDecoder().decode(bytes.subarray(at+46,at+46+length)); safePath(name.replace(/\/$/,''));
    const normalized=name.toLowerCase(); if(names.has(normalized))throw new Error('PYXAPP内のファイル名が重複しています。'); names.add(normalized);
    total+=view.getUint32(at+24,true); if(total>MAX_BYTES)throw new Error('PYXAPPの展開後サイズは200MB以内にしてください。');
    if(name.endsWith('/.pyxapp_startup_script'))startup=true;
    at+=46+length+extra+comment;
  }
  if (!startup || at !== start+size) throw new Error('PYXAPPの起動情報がありません。Pyxelでpackageしてください。');
}
export function embeddedPyxel(html) {
  if (!/pyxel\.js/i.test(html) || !/launchPyxel|pyxel-play/i.test(html)) return null;
  const match = html.match(/base64\s*[:=]\s*(["'])([A-Za-z0-9+/=]+)\1/);
  return match ? match[2] : null;
}
// Packaged games may still have a custom shell using local assets. Inspect
// bounded chunks, skipping base64-only blocks without allocating strings.
function referencesLocalFiles(bytes) {
  const decoder = new TextDecoder();
  const reference = /(?:<(?:script|img|link|audio|video|source|iframe|embed)\b[^<>]{0,4096}?\s(?:src|href|poster)\s*=\s*["']?|<object\b[^<>]{0,4096}?\sdata\s*=\s*["']?|\bfetch\s*\(\s*["']|:\s*url\(\s*["']?)(?![+]|data:|blob:|https?:|#|\/\/)[^"'\s<>)]/i;
  const size=128*1024;
  for(let offset=0;offset<bytes.length;offset+=size){
    const block=bytes.subarray(offset,offset+size+4608);
    if((block.includes(60)||block.includes(40)) && reference.test(decoder.decode(block)))return true;
  }
  return false;
}
// Only recognize packaged exports. Ordinary HTML can depend on sibling pages.
export function standaloneExport(bytes, requireEmbeddedAssets = false) {
  const decoder = new TextDecoder();
  const tail = decoder.decode(bytes.subarray(-8192));
  // Only known all-in-one templates can omit the asset directory walk.
  // A plain Web export or a loader referencing an external project needs it.
  if (requireEmbeddedAssets) {
    if (tail.includes('scaffolding.loadProject(') && tail.includes('getProjectData()')) {
      return tail.includes('const buffer = projectDecodeBuffer;') &&
        tail.includes('Scaffolding.JSZip.loadAsync(data)') && tail.includes("findFileInZip('project.json')") &&
        !referencesLocalFiles(bytes);
    }
    if (!tail.includes('engine.startGame(') || !tail.includes('GODOT_CONFIG')) return false;
    const prefix = decoder.decode(bytes.subarray(0, 512 * 1024));
    if(prefix.includes('<script type="application/octet-stream" data-embedded="index.wasm">') &&
        decoder.decode(bytes.subarray(-524288)).includes('const embeddedFiles = Object.create(null);') &&
        tail.includes('"index.pck":') && !referencesLocalFiles(bytes))return true;
    if (!prefix.includes("const data={'index.wasm':'H4sI")) return false;
    const loader = decoder.decode(bytes.subarray(-512 * 1024));
    if (!loader.includes('const orig=window.fetch.bind(window);') ||
        !loader.includes("new DecompressionStream('gzip')")) return false;
    // Base64 contains no apostrophes. Look for the PCK without decoding
    // the entire WASM and project into another large string.
    const marker = "','index.pck':'H4sI";
    for (let i=bytes.indexOf(39); i!==-1; i=bytes.indexOf(39,i+1)) {
      if (bytes[i+1]===44 && bytes[i+2]===39 && decoder.decode(bytes.subarray(i,i+marker.length))===marker) return !referencesLocalFiles(bytes);
    }
    return false;
  }
  return (tail.includes('engine.startGame(') && tail.includes('GODOT_CONFIG') &&
    decoder.decode(bytes.subarray(0, 512 * 1024)).includes("const data={'index.wasm':'H4sI")) ||
    (tail.includes('scaffolding.loadProject(') && tail.includes('getProjectData()'));
}
export function embeddedPyxelBytes(bytes) {
  // The required marker is ASCII. Avoid making a full decoded copy of large
  // single-file HTML games just to discover that they are not Pyxel exports.
  const marker = 'pyxel.js';
  for (let dot = bytes.indexOf(46, 5); dot !== -1 && dot + 2 < bytes.length; dot = bytes.indexOf(46, dot + 1)) {
    let index = 0;
    for (; index < marker.length; index++) {
      const byte = bytes[dot - 5 + index];
      if ((byte >= 65 && byte <= 90 ? byte + 32 : byte) !== marker.charCodeAt(index)) break;
    }
    if (index === marker.length) return embeddedPyxel(new TextDecoder().decode(bytes));
  }
  return null;
}
// Bounded, session-only cache: unchanged paths need no repeated WebCrypto
// work on periodic NAS scans. IDs and the on-disk format remain identical.
const pathIds=new Map(),libraryCollator=new Intl.Collator('ja');
export async function gameId(path) {
  if(pathIds.has(path)){const cached=pathIds.get(path);pathIds.delete(path);pathIds.set(path,cached);return cached;}
  const pending=crypto.subtle.digest('SHA-256',new TextEncoder().encode(path)).then(bytes=>[...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,32));
  pathIds.set(path,pending);if(pathIds.size>1024)pathIds.delete(pathIds.keys().next().value);
  try{return await pending;}catch(error){if(pathIds.get(path)===pending)pathIds.delete(path);throw error;}
}
function incompleteLibrary() {
  return new Error('作成途中のフォルダーです。コピー完了後の「library」を選び直してください。');
}

function backupContainerError() {
  return new Error('配布・バックアップの親フォルダーです。中の「library」を選んでください。');
}

// A renamed package retains its manifest. Ordinary game assets may also
// be named complete.json, so require the package layout and record format.
async function isBackupContainer(folder) {
  let file;
  try {
    const handle = await folder.getFileHandle('complete.json');
    await folder.getDirectoryHandle('library');
    file = await handle.getFile();
  } catch (error) {
    if (['NotFoundError','TypeMismatchError'].includes(error.name)) return false;
    throw error;
  }
  if (file.size > 4096) return false;
  const text = await file.text();
  let data;
  try { data = JSON.parse(text); } catch { return false; }
  return data?.schema === 1 && /^[a-f0-9]{32}$/.test(data.libraryId) &&
    Number.isSafeInteger(data.files) && Number.isSafeInteger(data.bytes) &&
    Number.isFinite(Date.parse(data.createdAt));
}

export async function checkLibraryRoot(folder, inspectManifest=true) {
  if (/^GAME-PORTAL-backup-(?:class-)?\d{4}-\d{2}-\d{2}-[a-f0-9-]{36}$/i.test(folder.name)) {
    throw backupContainerError();
  }
  if (inspectManifest && await isBackupContainer(folder)) throw backupContainerError();
  try { await folder.getFileHandle('.gameportal-uploading'); }
  catch (error) { if (error.name === 'NotFoundError') return; throw error; }
  throw incompleteLibrary();
}

export async function scan(root, metadata, {signal,onProgress,includeDeleted=false} = {}) {
  const games = [], candidates = []; let visited = 0,prepared=0;
  const progress=()=>{signal?.throwIfAborted();onProgress?.({visited,prepared,total:candidates.length});};
  const read=operation=>readWithSignal(operation,signal);
  async function add(path, title, kind, handle, folder, entry) {
    let settings, settingsError = '';
    try { settings = await read(()=>loadGameSettings(root, path, folder)); }
    catch (error) {
      if(isTransientFolderReadError(error))throw error;
      settings = { data: null, text: null, unreadable:true }; settingsError = error.message;
    }
    signal?.throwIfAborted();
    const saved = settings.data || (Object.hasOwn(metadata.games, path) ? metadata.games[path] : {});
    const replacement=await read(()=>resolveGameContent(root,path,{safePath,getFile})),id=settings.data?.id||await gameId(path);
    if(replacement.contentError)settingsError= replacement.contentError;
    if(replacement.contentGameId&&replacement.contentGameId!==id)settingsError='ゲーム本体と作品情報のIDが一致しません。';
    return { id, settingsText: settings.text, provisionalId:settings.unreadable === true, settingsError, path, kind, handle, folder, entry, title: typeof saved?.title === 'string' && saved.title.trim() ? saved.title.slice(0, 120) : title,
      tags: Array.isArray(saved?.tags) ? tagsFrom(saved.tags.filter(t => typeof t === 'string').join(',')) : [],
      noSave: settings.data?.noSave===true,
      developmentEnvironment: settings.data?.developmentEnvironment || (kind === 'pyxapp' ? 'Pyxel' : ''),
      description: typeof saved?.description === 'string' ? saved.description.slice(0,2000) : '',
      instructions: typeof saved?.instructions === 'string' ? saved.instructions.slice(0,4000) : '',
      author: settings.data?.author || '', group: settings.data?.group || '', createdAt: settings.data?.createdAt || '',
      savedWithVersion: typeof saved?.savedWithVersion==='string'&&/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(saved.savedWithVersion)?saved.savedWithVersion:null,
      updatedAt: settings.data?.updatedAt || '', deletedAt: settings.data?.deletedAt || null,
      thumbnail: settings.data ? saved.thumbnail : saved?.thumbnail === true,...replacement,settingsError };
  }
  async function walk(folder, prefix = '', depth = 0) {
    signal?.throwIfAborted();
    if (!depth) await read(()=>checkLibraryRoot(folder, false));
    else try { await read(()=>folder.getFileHandle('.gameportal-uploading')); return; } catch (error) { if (error.name !== 'NotFoundError') throw error; }
    const entries = []; for await (const entry of folder.values()) { signal?.throwIfAborted(); if (!depth&&entry.kind==='directory'&&entry.name==='リアクション記録')continue; if (entry.name === '.gameportal-uploading') { if (!depth) throw incompleteLibrary(); return; } if (++visited > 10000) throw new Error('ファイルが多すぎます。ゲーム専用のフォルダーを選択してください。'); if (!entry.name.startsWith('.') && entry.name !== '__MACOSX' && !isLauncherEntry(entry.name) && !(entry.kind === 'directory' && entry.name.startsWith('GAME-PORTAL-backup-'))) entries.push(entry);progress(); }
    if (entries.some(e => e.kind === 'file' && e.name === 'complete.json') &&
        entries.some(e => e.kind === 'directory' && e.name === 'library') &&
        await read(() => isBackupContainer(folder))) {
      if (!depth) throw backupContainerError();
      return;
    }
    const html = entries.filter(e => e.kind === 'file' && /\.html?$/i.test(e.name));
    let native=null;try{native=nativeLayout(entries.filter(e=>e.kind==='file').map(e=>e.name));}catch{}
    const entry = native ? entries.find(e=>e.name===native.entry) : html.find(e => /^index\.html?$/i.test(e.name)) || (html.length === 1 ? html[0] : null);
    if (depth > 0 && entry) { candidates.push([prefix + entry.name, folder.name, native?'exe':'html', entry, folder, entry.name]); return; }
    for (const file of entries.filter(e => e.kind === 'file')) {
      const ext = file.name.split('.').at(-1).toLowerCase();
      if (['html', 'htm', 'zip', 'pyxapp','exe'].includes(ext)) candidates.push([prefix + file.name, file.name.replace(/\.[^.]+$/, ''), ext === 'htm' ? 'html' : ext, file, folder, file.name]);
    }
    if (depth < 8) for (const dir of entries.filter(e => e.kind === 'directory')) await walk(dir, prefix + dir.name + '/', depth + 1);
  }
  await read(()=>walk(root));
  // Overlap metadata I/O on shared folders, with a small fixed concurrency.
  let next = 0, failure;
  await Promise.all(Array.from({length: Math.min(4,candidates.length)},async()=>{
    while(!failure&&next<candidates.length){
      const index=next++;
      try{signal?.throwIfAborted();games[index]=await add(...candidates[index]);signal?.throwIfAborted();prepared++;progress();}catch(error){failure ||= error;}
    }
  }));
  if(failure)throw failure;
  signal?.throwIfAborted();
  const ids = new Map(); for (const game of games) ids.set(game.id, (ids.get(game.id) || 0) + 1);
  for (const game of games) if (ids.get(game.id) > 1) { game.identityConflict = true; game.settingsError = '同じ作品IDのゲームが複数あります。別作品として追加する場合は「投稿」を使用してください。'; }
  const visible = includeDeleted ? games : games.filter(game => !game.deletedAt);
  return visible.sort((a,b) => libraryCollator.compare(a.title, b.title));
}
export async function setGameDeleted(root, game, deleted) {
  if (game.settingsError || game.identityConflict || game.contentPending) {
    throw new Error('先に作品設定や本体更新の状態を確認してください。');
  }
  if (Boolean(game.deletedAt) === deleted) throw new Error('作品の状態を一覧で確認してください。');
  const parts = safePath(game.path);
  let folder = root;
  for (const part of parts.slice(0,-1)) folder = await folder.getDirectoryHandle(part);
  await folder.getFileHandle(parts.at(-1));
  const current = await loadGameSettings(root, game.path);
  if (current.text !== game.settingsText || (current.data?.id ?? await gameId(game.path)) !== game.id) {
    throw new Error('別の画面で作品が変更されました。一覧を更新してください。');
  }
  let thumbnail = typeof game.thumbnail === 'string' ? game.thumbnail : null;
  if (!current.data && game.thumbnail === true) {
    try {
      const file = await getFile(root,'.gameportal/thumbnails/' + game.id + '.webp');
      if (file.size > 1500 * 1024) throw new Error('以前のサムネイルが大きすぎます。');
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      thumbnail = 'data:image/webp;base64,' + btoa(binary);
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
    }
  }
  const values = current.data ?? {
    title: game.title, tags: game.tags, developmentEnvironment: game.developmentEnvironment,
    description: game.description, instructions: game.instructions,
    thumbnail,
  };
  await saveGameSettings(root, game, {...values, deletedAt: deleted ? new Date().toISOString() : null});
}
export async function readTree(folder, preloaded = new Map(), {fileBacked = false,signal,concurrency=4,otherGames,onProgress} = {}) {
  signal?.throwIfAborted();
  const read=async operation=>{const result=await readWithSignal(operation,signal);onProgress?.();return result;};
  const entries = []; let bytes = 0, visited = 0;
  async function walk(dir, prefix = '', depth = 0) {
    if(depth>20)throw new Error('ゲームのフォルダー階層が深すぎます。書き出したゲームだけを選んでください。');
    for await (const entry of dir.values()) {
      signal?.throwIfAborted();
      onProgress?.();
      if(++visited>10000)throw new Error('フォルダー内の項目が多すぎます。書き出したゲームだけを選んでください。');
      if (entry.name.startsWith('.') || entry.name === '__MACOSX') continue;
      const path = prefix + entry.name;
      if (entry.kind==='directory' && entry.name.startsWith('GAME-PORTAL-backup-')) continue;
      if (otherGames?.has(path) && !preloaded.has(path)) continue;
      safePath(path);
      if (entry.kind === 'directory') await walk(entry, path + '/', depth + 1);
      else {
        if (/\.(zip|pyxapp|exe)$/i.test(path) || isGamePortalSidecar(entry.name) || isLauncherEntry(entry.name)) continue;
        if (entries.length >= MAX_FILES) throw Object.assign(new Error('ゲーム素材が500ファイルを超えています。作品ごとにフォルダーを分けてください。'),{code:'UPLOAD_LIMIT'});
        entries.push({path, entry});
      }
    }
  }
  await walk(folder);
  const limit=Number.isInteger(concurrency)?Math.min(4,Math.max(1,concurrency)):4;
  let largeNativeFiles=0;
  const directSizes=new Map();
  // Native reads copy data over the bridge. Reserve the whole game before any
  // resource bodies are fetched; ordinary browser File snapshots remain lazy.
  if(entries.some(({entry})=>typeof entry.getFileInfo==='function')){
    let index=0,failed;
    await Promise.all(Array.from({length:Math.min(limit,entries.length)},async()=>{
      while(!failed&&!signal?.aborted&&index<entries.length){
        const {path,entry}=entries[index++];
        try{const ready=preloaded.get(path),size=ready?ready.byteLength:typeof entry.getFileInfo==='function'?(await read(()=>entry.getFileInfo())).size:0;
          if(!Number.isSafeInteger(size)||size<0)throw new Error('ファイルのサイズを確認できません。');
          if(fileBacked && !ready && size>=1024*1024 && /\.(wasm|pck)$/i.test(path) && typeof entry.getPlaybackFile==='function')
            directSizes.set(path,size);
          if(!ready && size>=16*1024*1024)largeNativeFiles++;
          if(size>0x7fffffff)throw new Error('起動補助で扱えるサイズは1ファイル2GB未満です。');
        }catch(error){failed ||= error;}
      }
    }));
    signal?.throwIfAborted();
    if(failed)throw failed;
  }
  // Reserve bytes before allocating buffers; preserve traversal order.
  const contents = new Array(entries.length); let next = 0, failure;
  await Promise.all(Array.from({length: Math.min(largeNativeFiles>1 ? (limit<=2?1:2) : limit, entries.length)}, async () => {
    while (!failure && !signal?.aborted && next < entries.length) {
      const index = next++, {path, entry} = entries[index];
      try {
        const ready = preloaded.get(path), file = ready ? null : await read(()=>directSizes.has(path)
          ? entry.getPlaybackFile(signal) : entry.nativeDesktop?entry.getFile({signal}):entry.getFile());
        if(directSizes.has(path) && file.size!==directSizes.get(path))throw new Error('読み込み中に素材が変更されました。コピー完了後に再試行してください。');
        bytes += ready ? ready.byteLength : file.size;
        if (!fileBacked && bytes > MAX_BYTES) throw new Error('メモリ内のプレビューは200MB以内にしてください。');
        // Keep large assets file-backed. Only HTML/CSS need rewriting as text.
        // File snapshots are acquired anew for every launch, never cached.
        contents[index] = ready || (fileBacked && !/\.(?:html?|css)$/i.test(path) ? file : new Uint8Array(await read(()=>file.arrayBuffer())));
      } catch (error) { failure ||= error; }
    }
  }));
  signal?.throwIfAborted();
  if (failure) throw failure;
  return new Map(entries.map(({path}, index) => [path, contents[index]]));
}
export async function postGame(root, files, packageTools, onProgress = () => {}, options = {}) {
  await checkCompatibility(root);
  files = [...files];
  onProgress({phase:'validate',current:0,total:files.length});
  if (!files.length || files.length > MAX_FILES) throw new Error('投稿は500ファイル以内にしてください。');
  if (files.some(file=>!Number.isSafeInteger(file.size)||file.size<0||file.size>0x7fffffff)) throw new Error('1ファイル2GB未満の作品を選んでください。');
  const single = files.length === 1 && !files[0].webkitRelativePath;
  if(single&&/\.pyxapp$/i.test(files[0].name)&&files[0].size>50*1024*1024)throw new Error('PYXAPPは50MB以内にしてください。');
  if (single && !/\.(html?|zip|pyxapp|exe)$/i.test(files[0].name)) throw new Error('HTML・ZIP・PYXAPP・EXEを選択してください。');
  const paths = uploadPaths(files);
  const native=single?/\.exe$/i.test(files[0].name)?{entry:paths[0],root:''}:null:nativeLayout(paths);
  if(native)await validateExe(files[paths.indexOf(native.entry)]);
  if (!single && !native && !packageTools.webArchiveLayout(paths)) throw new Error('起動用HTML、またはEXEと素材をまとめたフォルダーを選んでください。');
  if (single && /\.zip$/i.test(files[0].name) && !packageTools.isVerifiedArchive?.(files[0])) {
    try { await packageTools.unpackPrivateZip(files[0],undefined,{fileBacked:true,concurrency:2}); }
    catch (error) {
      if (error.message === 'web_export_required') throw new Error('起動用HTMLがありません。GodotはWeb書き出しのHTML・JS・WASM・PCKをまとめてZIPにしてください。');
      if (error.message === 'invalid_preview') throw new Error('ZIPを読み取れません。破損していないWeb書き出しのZIPを選び直してください。');
      throw error;
    }
  }
  if (single && /\.pyxapp$/i.test(files[0].name)) validatePyxapp(await files[0].arrayBuffer());
  const available = await root.availableBytes?.();
  if (Number.isSafeInteger(available) && available >= 0 && available < files.reduce((sum,file) => sum + file.size, 0)) {
    throw new Error('ゲームを保存する空き容量が足りません。');
  }
  const title = (single ? files[0].name.replace(/\.[^.]+$/, '') : files[0].webkitRelativePath.split('/')[0]).slice(0, 120);
  const name = 'game-' + crypto.randomUUID();
  const dir = await root.getDirectoryHandle(name, { create: true });
  try {
    await writeFile(dir, '.gameportal-uploading', '投稿準備中');
    onProgress({phase:'copy',current:0,total:files.length});
    for (let i = 0; i < files.length; i++) {
      const original = files[i];
      await writeFile(dir, paths[i], original);
      const saved = await getFile(dir, paths[i]);
      if (saved.size !== original.size) throw new Error('追加したファイルのサイズが一致しません：' + paths[i]);
      // Compare bounded chunks so verification doesn't allocate the whole game.
      const block = 1024 * 1024;
      for(let from=0; from<original.size; from+=block){
        const [left,right]=await Promise.all([original.slice(from,from+block).arrayBuffer(),saved.slice(from,from+block).arrayBuffer()]);
        const a=new Uint8Array(left), b=new Uint8Array(right);
        if(a.length!==b.length || a.some((byte,index)=>byte!==b[index])) throw new Error('追加したファイルの内容が一致しません：' + paths[i]);
      }
      onProgress({phase:'copy',current:i+1,total:files.length});
    }
    const layout = single ? null : native || packageTools.webArchiveLayout(paths);
    const entry = single ? paths[0] : layout.root + layout.entry;
    const relative = name + '/' + entry;
    onProgress({phase:'settings',current:files.length,total:files.length});
    await saveGameSettings(root, { path: relative, id: crypto.randomUUID().replaceAll('-', ''), settingsText: null },
      { title, tags: [], thumbnail: null, developmentEnvironment: /\.pyxapp$/i.test(entry) ? 'Pyxel' : '', ...options.values },{kind:'post',uploadFolder:name,libraryId:options.libraryId});
    await dir.removeEntry('.gameportal-uploading');
    return relative;
  } catch (e) { if(e.code!=='SETTINGS_SAVE_UNCONFIRMED')try{await root.removeEntry(name,{recursive:true});}catch{const failure=new Error(e.message+' 追加途中のフォルダーが残っている可能性があります。接続を戻して「ライブラリ点検」で確認してください。',{cause:e});failure.name=e.name;throw failure;}throw e; }
}

export {validateExe};
