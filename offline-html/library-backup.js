import {readWithSignal} from './read-task.js';

export async function sameFileContents(first, second, signal) {
  if (first.size !== second.size) return false;
  const chunkSize = 1024 * 1024;
  for (let offset = 0; offset < first.size; offset += chunkSize) {
    signal?.throwIfAborted();
    const end = offset + chunkSize;
    const [left, right] = await readWithSignal(() => Promise.all([
      first.slice(offset, end).arrayBuffer(), second.slice(offset, end).arrayBuffer(),
    ]), signal);
    const a = new Uint8Array(left), b = new Uint8Array(right);
    if (a.length !== b.length || a.some((value, index) => value !== b[index])) return false;
  }
  return true;
}

async function snapshot(directory, tools, signal, prefix = '', state = {seen:0}) {
  const records = [];
  for await (const item of directory.values()) {
    signal?.throwIfAborted();
    if (item.kind === 'directory' && item.name.startsWith('GAME-PORTAL-backup-')) continue;
    if (item.name.endsWith('.crswap')) continue;
    if (++state.seen > 10000) throw new Error('バックアップの項目数が1万件を超えています。');
    if (/^\.gameportal-(?:uploading|content-pending\.json)$/.test(item.name)) {
      throw new Error('保存途中の作品があります。ライブラリ点検で確認してから再試行してください。');
    }
    const path = prefix + item.name;
    if(state.distribution && path==='リアクション記録' && item.kind==='directory')continue;
    if (state.distribution && /(?:^|\/)\.gameportal\/(shared-saves|reactions|history|attachment-trash)$/i.test(path)) continue;
    // Production sources attached to a game are not player materials.
    if (state.distribution && item.kind === 'file' &&
        /(?:^|\/)\.gameportal\/attachments\/[^/]+\/[^/]+\.(zip|sb3)$/i.test(path)) continue;
    if (state.distribution && /\.gameportal\.json$/i.test(path) && item.kind === 'file') {
      const settings = await item.getFile();
      if (settings.size > 2097152) throw new Error('設定ファイルが大きすぎます。' + path);
      const text = await settings.text();
      let data;
      try { data = tools.parseGameSettings(text, path.slice(0, -'.gameportal.json'.length)); }
      catch (error) {
        throw new Error('設定を読み取れません。ライブラリ点検で確認してください。' + path, {cause:error});
      }
      if (data?.deletedAt) {
        throw new Error('削除済み作品があります。配布する作品だけの保管先を用意してください。');
      }
    }
    const parts = tools.safePath(path);
    if (parts.length > 24) throw new Error('フォルダーの階層が深すぎます。');
    if (item.kind === 'directory') {
      records.push({path, kind:'directory'});
      // Avoid spreading thousands of records onto the stack.
      for (const record of await snapshot(item, tools, signal, path + '/', state)) records.push(record);
    } else if (item.kind === 'file') {
      const file = typeof item.getFileInfo === 'function' ? await item.getFileInfo() : await item.getFile();
      const modified = file.modified ?? file.lastModified ?? null;
      records.push({path, kind:'file', size:file.size, modified});
    }
  }
  return records.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export async function backupLibrary(source, destination, tools, {signal, onProgress, availableBytes, distribution=false,base=null}={}) {
  const read = operation => readWithSignal(operation, signal);
  if (!source || !destination || source === destination || await read(() => source.isSameEntry?.(destination)) ||
      await read(() => source.resolve?.(destination)) ||
      await read(() => source.containsBackupDestination?.(destination))) {
    throw new Error('ゲーム保管フォルダーの外にバックアップ先を選んでください。');
  }
  const libraryId = await read(() => tools.loadLibraryId(source));
  if (!libraryId) throw new Error('先にゲームの保存先を初期化してください。');
  let items = await read(() => snapshot(source, tools, signal, '', {seen:0, distribution}));
  const fullItems=items;
  let removed=[];
  if(base){
    if(!distribution||await read(()=>tools.loadLibraryId(base))!==libraryId)throw Error('同じ配布元の旧libraryを選んでください。');
    const old=await read(()=>snapshot(base,tools,signal,'',{seen:0,distribution}));
    const prior=new Map(old.filter(v=>v.kind==='file').map(v=>[v.path,v]));
    const changed=[];
    for(const item of items){
      if(item.kind==='directory'){changed.push(item);continue;}
      const previous=prior.get(item.path);
      prior.delete(item.path);
      if(previous?.size===item.size&&await sameFileContents(await tools.getFile(source,item.path,{signal}),await tools.getFile(base,item.path,{signal}),signal))continue;
      changed.push(item);
    }
    removed=[...prior.keys()];
    items=changed;
  }
  const files = items.filter(item => item.kind === 'file');
  const bytes = files.reduce((total, item) => total + item.size, 0);
  const estimate = await read(() => availableBytes ? availableBytes(destination) : destination.availableBytes?.());
  if (Number.isSafeInteger(estimate) && estimate >= 0 && estimate < bytes) throw new Error('バックアップ先の空き容量が足りません。');
  signal?.throwIfAborted();
  const now = new Date();
  const name = 'GAME-PORTAL-backup-' + (base?'delta-':distribution ? 'class-' : '') + now.toISOString().slice(0,10) + '-' + crypto.randomUUID();
  const container = await destination.getDirectoryHandle(name, {create:true});
  const copy = await container.getDirectoryHandle(base?'changes':'library', {create:true});
  await tools.writeFile(copy, '.gameportal-uploading', 'backup in progress');
  const total = files.length;
  let completed = 0;
  try {
    for (const item of items) {
      signal?.throwIfAborted();
      if (item.kind === 'directory') {
        let dir = copy;
        for (const part of tools.safePath(item.path)) dir = await dir.getDirectoryHandle(part,{create:true});
        continue;
      }
      const original = await read(() => tools.getFile(source, item.path, {signal}));
      if (original.size !== item.size) throw new Error('バックアップ中に保管フォルダーの内容が変わりました。');
      await tools.writeFile(copy, item.path, original);
      onProgress?.({phase:'copy', completed:++completed, total, bytes});
    }
    completed = 0;
    for (const item of files) {
      const [original, saved] = await read(() => Promise.all([
        tools.getFile(source, item.path, {signal}), tools.getFile(copy, item.path, {signal}),
      ]));
      if (!await sameFileContents(original, saved, signal)) throw new Error('コピー内容が一致しません。');
      onProgress?.({phase:'verify', completed:++completed, total, bytes});
    }
    // Check timestamps and membership after content verification. An edit to a
    // file verified earlier must leave this backup incomplete.
    const after = await read(() => snapshot(source, tools, signal, '', {seen:0, distribution}));
    if (JSON.stringify(fullItems) !== JSON.stringify(after) ||
        await read(() => tools.loadLibraryId(source)) !== libraryId) {
      throw new Error('バックアップ中に保管フォルダーの内容が変わりました。');
    }
    signal?.throwIfAborted();
    const manifest = JSON.stringify({schema:1, libraryId, createdAt:now.toISOString(), files:total, bytes,...(base?{delta:true,removed,changed:files.map(f=>f.path)}:{})});
    await tools.writeFile(container, 'complete.json', manifest);
    if (await (await tools.getFile(container, 'complete.json')).text() !== manifest) {
      throw new Error('バックアップの完了記録が一致しません。');
    }
    signal?.throwIfAborted();
    await copy.removeEntry('.gameportal-uploading');
    return {name, files:total, bytes, createdAt:now.toISOString()};
  } catch (error) {
    if (error.name === 'QuotaExceededError') throw new Error('バックアップ先の空き容量が足りません。', {cause:error});
    throw error;
  }
}
