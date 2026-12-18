const maximumPerKind = {image:10, pdf:10, project:1};
const maximumProjectBytes = 200 * 1024 * 1024;
const maximumBytes = 20 * 1024 * 1024;
const storedName = /^[a-f0-9]{32}-([^/\\\u0000-\u001f]+\.(?:png|jpe?g|pdf|zip|sb3))$/iu;

function fileKind(name) {
  if (/\.(?:zip|sb3)$/i.test(name)) return 'project';
  return /\.pdf$/i.test(name) ? 'pdf' : /\.(?:png|jpe?g)$/i.test(name) ? 'image' : null;
}

function checkCounts(entries) {
  if (['image', 'pdf'].some(kind => entries.filter(entry => entry.kind === kind).length > maximumPerKind[kind])) {
    throw new Error('添付ファイルは作品ごとに画像とPDFを各10件まで追加できます。');
  }
  if (entries.filter(entry => entry.kind === 'project').length > maximumPerKind.project) {
    throw new Error('制作ファイルは作品ごとに1件まで追加できます。');
  }
}

async function checkFile(file, name) {
  const kind = fileKind(name);
  if (!kind) throw new Error('PNG・JPEG・JPG・PDF・ZIP・SB3を選んでください。');
  const limit = kind === 'project' ? maximumProjectBytes : maximumBytes;
  if (!file.size || file.size > limit) throw new Error(kind === 'project' ? '制作ファイルは200 MB以内にしてください。' : '添付ファイルは1件20 MB以内にしてください。');
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = /\.png$/i.test(name);
  const signature = kind === 'project' ? [80, 75, 3, 4] : kind === 'pdf' ? [37, 80, 68, 70, 45] : png ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  if (!signature.every((byte, index) => bytes[index] === byte)) {
    throw new Error('ファイルの内容と拡張子が一致しません：' + name);
  }
  return kind === 'project' ? 'application/zip' : kind === 'pdf' ? 'application/pdf' : png ? 'image/png' : 'image/jpeg';
}

export async function validateAttachments(files) {
  const entries = files.map(file => ({file, kind: fileKind(file.name)}));
  checkCounts(entries);
  for (const {file} of entries) await checkFile(file, file.name);
}

function checkGameId(gameId) {
  if (typeof gameId !== 'string' || !/^[a-f0-9]{32}$/.test(gameId)) throw new Error('作品IDを確認できません。');
}

async function attachmentFolder(root, gameId, create = false, kind = 'attachments') {
  checkGameId(gameId);
  try {
    for (const name of ['.gameportal', kind, gameId]) {
      root = await root.getDirectoryHandle(name, {create});
    }
    return root;
  } catch (error) {
    if (!create && error.name === 'NotFoundError') return null;
    throw error;
  }
}

async function getCurrentFile(folder, key) {
  try { return await (await folder?.getFileHandle(key))?.getFile() ?? null; }
  catch (error) { if (error.name === 'NotFoundError') return null; throw error; }
}

async function attachmentVersion(folder, key, file) {
  try {
    const handle = await folder?.getFileHandle(key);
    if (!handle) return null;
    if (typeof handle.getFileInfo === 'function') {
      const info = await handle.getFileInfo();
      if (info.modified !== undefined && info.modified !== '') {
        return {size:info.size, modified:info.modified};
      }
    }
    const snapshot = file ?? await handle.getFile();
    return {size:snapshot.size, modified:snapshot.lastModified};
  } catch (error) {
    if (error.name === 'NotFoundError') return null;
    throw error;
  }
}

function sameAttachmentVersion(first, second) {
  return !!first && first.size === second.size && first.modified === second.modified;
}

async function hashFile(file) {
  if (!file || !file.size || file.size > maximumProjectBytes) throw new Error('添付ファイルのサイズを確認できません。');
  const digest = bytes => crypto.subtle.digest('SHA-256', bytes);
  let value;
  if (file.size <= maximumBytes) {
    value = await digest(await file.arrayBuffer());
  } else {
    const blockSize = 1024 * 1024;
    const hashes = new Uint8Array(Math.ceil(file.size / blockSize) * 32);
    for (let offset = 0; offset < file.size; offset += blockSize) {
      const block = await file.slice(offset, offset + blockSize).arrayBuffer();
      hashes.set(new Uint8Array(await digest(block)), offset / blockSize * 32);
    }
    value = await digest(hashes);
  }
  return Array.from(new Uint8Array(value), x => x.toString(16).padStart(2, '0')).join('');
}

async function verifyFile(folder, key, expected) {
  const file = await getCurrentFile(folder, key);
  if (!file || await hashFile(file) !== expected) throw new Error('添付ファイルの保存内容が一致しません。');
}

async function listFolder(folder, signal, withVersion = false) {
  const files = [];
  if (!folder) return files;
  for await (const entry of folder.values()) {
    signal?.throwIfAborted();
    const match = entry.kind === 'file' && storedName.exec(entry.name);
    if (!match) continue;
    const version = withVersion ? await attachmentVersion(folder, entry.name) : null;
    signal?.throwIfAborted();
    if (withVersion && !version) continue;
    files.push({key: entry.name, name: match[1], kind: fileKind(match[1]),
      ...(version ?? {})});
  }
  return files.sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.key.localeCompare(b.key));
}

export async function listAttachments(root, gameId, signal, withVersion = false) {
  signal?.throwIfAborted();
  const folder = await attachmentFolder(root, gameId);
  const files = await listFolder(folder, signal, withVersion);
  if (!files.length) return files;
  const order = await readOrder(folder);
  signal?.throwIfAborted();
  // Stable fallback keeps the original image-then-PDF order for old libraries.
  const rank = file => order.get(file.key.slice(0,32)) ?? (order.size + ['image','pdf','project'].indexOf(file.kind));
  return files.sort((a,b)=>rank(a)-rank(b));
}

async function readOrder(folder) {
  const file = await getCurrentFile(folder, 'order.json');
  if (file && file.size <= 2048) {
    try {
      const data = JSON.parse(await file.text());
      if (data?.schema === 1 && Array.isArray(data.ids) && data.ids.length <= 20 && new Set(data.ids).size === data.ids.length &&
          data.ids.every(id=>typeof id==='string' && /^[a-f0-9]{32}$/.test(id)))
        return new Map(data.ids.map((id,i)=>[id,i]));
    } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  }
  return new Map();
}

export async function moveMaterial(root, gameId, expected, index, direction, writeFile) {
  const folder = await attachmentFolder(root,gameId);
  const keys = async () => (await listAttachments(root,gameId)).filter(f=>f.kind!=='project').map(f=>f.key);
  const current = await keys();
  const dest = index + direction;
  if (!folder || !Number.isInteger(index) || !Number.isInteger(direction) || direction===0 || !current[index] || !current[dest] ||
      expected.length!==current.length || current.some((key,i)=>key!==expected[i]))
    throw new Error('資料が変更されています。資料一覧を開き直してください。');
  const [moved]=current.splice(index,1);
  current.splice(dest,0,moved);
  const ids = current.map(key=>key.slice(0,32));
  await writeFile(folder,'order.json',JSON.stringify({schema:1,ids}));
  // A missing or truncated order file can yield the same default listing.
  const stored = await readOrder(folder);
  if (stored.size !== ids.length || ids.some((id,i)=>stored.get(id)!==i) ||
      JSON.stringify(await keys())!==JSON.stringify(current))
    throw new Error('資料の順番を確認できませんでした。資料一覧を開き直してください。');
}

export async function addAttachments(root, gameId, files, writeFile) {
  if (!files.length) return;
  await validateAttachments(files);
  const available = await root.availableBytes?.();
  if (Number.isSafeInteger(available) && available >= 0 && available < files.reduce((sum,file) => sum + file.size, 0)) {
    throw new Error('添付ファイルを保存する空き容量が足りません。');
  }
  const folder = await attachmentFolder(root, gameId, true);
  checkCounts([...await listFolder(folder), ...files.map(file => ({kind: fileKind(file.name)}))]);
  const added = [];
  try {
    for (const file of files) {
      const normalized = file.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
      const extension = normalized.slice(normalized.lastIndexOf('.'));
      const basename = Array.from(normalized.slice(0, -extension.length)).slice(0, 45).join('') || '添付';
      const key = crypto.randomUUID().replaceAll('-', '') + '-' + basename + extension;
      const digest = await hashFile(file);
      const entry = {key,digest};
      added.push(entry);
      await writeFile(folder, key, file);
      const saved = await getCurrentFile(folder,key);
      if (saved) entry.digest = await hashFile(saved);
      if (!saved || entry.digest !== digest) throw new Error('添付ファイルの保存内容が一致しません。');
    }
    // Recheck after writing in case another PC added attachments concurrently.
    checkCounts(await listFolder(folder));
  } catch (error) {
    let cleanupFailed = false;
    for (const {key,digest} of added) {
      try {
        const current = await getCurrentFile(folder,key);
        if (!current) continue;
        // Failed writes can leave an empty placeholder at this batch’s UUID.
        if (current.size ? await hashFile(current) !== digest : (await attachmentVersion(folder,key))?.size !== 0) {
          cleanupFailed = true;
          continue;
        }
        await folder.removeEntry(key);
      }
      catch (cleanup) { if (cleanup.name !== 'NotFoundError') cleanupFailed = true; }
    }
    if (cleanupFailed) throw new Error('添付ファイルの保存結果を確認できません。一覧を開き直して確認してください。', {cause: error});
    throw error;
  }
}

export async function readAttachment(root, gameId, key, getFile, signal, allowProject=false) {
  checkGameId(gameId);
  const match = storedName.exec(key);
  if (!match || fileKind(key) === 'project' && !allowProject) throw new Error('添付ファイルを確認できません。');
  const file = await getFile(root, '.gameportal/attachments/' + gameId + '/' + key, {signal});
  const type = await checkFile(file, match[1]);
  return file.slice(0, file.size, type);
}

function attachmentKey(key) {
  if (typeof key !== 'string' || !storedName.test(key)) throw new Error('添付ファイルを確認できません。');
  return key;
}

async function fillEmptyAttachment(folder,key,content) {
  const handle = await folder.getFileHandle(key);
  const writer = await handle.createWritable({mode:'exclusive'});
  try {
    if ((await handle.getFile()).size) throw new Error('添付が変わりました。一覧を開き直してください。');
    await writer.write(content);
    if ((await handle.getFile()).size) throw new Error('添付が変わりました。一覧を開き直してください。');
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}

export async function removeAttachment(root, gameId, row, writeFile) {
  const key = attachmentKey(row.key);
  const folder = await attachmentFolder(root, gameId);
  if (!sameAttachmentVersion(await attachmentVersion(folder, key), row)) {
    throw new Error('一覧を開いた後に添付が変わりました。開き直して確認してください。');
  }
  const first = await getCurrentFile(folder, key);
  if (!first || first.size !== row.size) {
    throw new Error('読み込み中に添付が変わりました。開き直して確認してください。');
  }
  const digest = await hashFile(first);
  const trash = await (await attachmentFolder(root, gameId, true, 'attachment-trash')).getDirectoryHandle(digest, {create:true});
  const prior = await getCurrentFile(trash, key);
  if (!prior) await writeFile(trash, key, first);
  else if (!prior.size) await fillEmptyAttachment(trash,key,first);
  await verifyFile(trash, key, digest);
  const current = await getCurrentFile(folder, key);
  if (!current || await hashFile(current) !== digest || !sameAttachmentVersion(await attachmentVersion(folder, key), row)) {
    throw new Error('削除前に添付が変わりました。元ファイルには手を加えていません。');
  }
  await folder.removeEntry(key);
  if (await attachmentVersion(folder, key)) throw new Error('削除結果を確認できません。添付画面を開き直してください。');
}

export async function listAttachmentTrash(root, gameId, signal) {
  const trash = await attachmentFolder(root, gameId, false, 'attachment-trash');
  if (!trash) return [];
  const active = await attachmentFolder(root, gameId);
  const rows = [];
  for await (const dir of trash.values()) {
    signal?.throwIfAborted();
    if (dir.kind !== 'directory' || !/^[a-f0-9]{64}$/.test(dir.name)) continue;
    const folder = await trash.getDirectoryHandle(dir.name);
    for (const row of await listFolder(folder, signal)) {
      // A backup left by a failed delete/restore must never duplicate a live entry.
      const current = await attachmentVersion(active, row.key);
      if (!current?.size) rows.push({...row,digest:dir.name});
    }
  }
  return rows;
}

export async function restoreAttachment(root, gameId, row, writeFile) {
  const key = attachmentKey(row.key);
  const digest = row.digest;
  if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('復元する添付を確認できません。');
  const trash = (await attachmentFolder(root, gameId, false, 'attachment-trash'));
  if (!trash) throw new Error('復元する添付が見つかりません。');
  const folder = await trash.getDirectoryHandle(digest);
  const backup = await getCurrentFile(folder, key);
  if (await hashFile(backup) !== digest) throw new Error('バックアップの内容が一致しません。');
  const active = await attachmentFolder(root, gameId, true);
  const rows = (await listFolder(active)).filter(item => item.key !== key);
  checkCounts([...rows, {kind:fileKind(key)}]);
  const existing = await getCurrentFile(active,key);
  if (existing?.size) throw new Error('添付は既に復元されています。一覧を開き直してください。');
  if (existing) await fillEmptyAttachment(active,key,backup);
  else await writeFile(active,key,backup);
  await verifyFile(active,key,digest);
  // Keep the checked backup, including when removal or restore is interrupted.
}
