const maximumPerKind = 10;
const maximumBytes = 20 * 1024 * 1024;
const storedName = /^[a-f0-9]{32}-([^/\\\u0000-\u001f]+\.(?:png|jpe?g|pdf))$/iu;

function fileKind(name) {
  return /\.pdf$/i.test(name) ? 'pdf' : /\.(?:png|jpe?g)$/i.test(name) ? 'image' : null;
}

function checkCounts(entries) {
  if (['image', 'pdf'].some(kind => entries.filter(entry => entry.kind === kind).length > maximumPerKind)) {
    throw new Error('添付ファイルは作品ごとに画像とPDFを各10件まで追加できます。');
  }
}

async function checkFile(file, name) {
  const kind = fileKind(name);
  if (!kind) throw new Error('PNG・JPEG・JPG・PDFを選んでください。');
  if (!file.size || file.size > maximumBytes) throw new Error('添付ファイルは1件20 MB以内にしてください。');
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const png = /\.png$/i.test(name);
  const signature = kind === 'pdf' ? [37, 80, 68, 70, 45] : png ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  if (!signature.every((byte, index) => bytes[index] === byte)) {
    throw new Error('ファイルの内容と拡張子が一致しません：' + name);
  }
  return kind === 'pdf' ? 'application/pdf' : png ? 'image/png' : 'image/jpeg';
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

async function hashFile(file) {
  if (!file || !file.size || file.size > maximumBytes) throw new Error('添付ファイルのサイズを確認できません。');
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), x => x.toString(16).padStart(2, '0')).join('');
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
    const version = withVersion ? await getCurrentFile(folder, entry.name) : null;
    signal?.throwIfAborted();
    if (withVersion && !version) continue;
    files.push({key: entry.name, name: match[1], kind: fileKind(match[1]),
      ...(version ? {size:version.size, modified:version.lastModified} : {})});
  }
  return files.sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.key.localeCompare(b.key));
}

export async function listAttachments(root, gameId, signal, withVersion = false) {
  signal?.throwIfAborted();
  return listFolder(await attachmentFolder(root, gameId), signal, withVersion);
}

export async function addAttachments(root, gameId, files, writeFile) {
  if (!files.length) return;
  await validateAttachments(files);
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
      added.push(key);
      await writeFile(folder, key, file);
      await verifyFile(folder, key, digest);
    }
    // Recheck after writing in case another PC added attachments concurrently.
    checkCounts(await listFolder(folder));
  } catch (error) {
    let cleanupFailed = false;
    for (const key of added) {
      try { await folder.removeEntry(key); }
      catch (cleanup) { if (cleanup.name !== 'NotFoundError') cleanupFailed = true; }
    }
    if (cleanupFailed) throw new Error('添付ファイルの保存結果を確認できません。一覧を開き直して確認してください。', {cause: error});
    throw error;
  }
}

export async function readAttachment(root, gameId, key, getFile, signal) {
  checkGameId(gameId);
  const match = storedName.exec(key);
  if (!match) throw new Error('添付ファイルを確認できません。');
  const file = await getFile(root, '.gameportal/attachments/' + gameId + '/' + key, {signal});
  const type = await checkFile(file, match[1]);
  return file.slice(0, file.size, type);
}

function attachmentKey(key) {
  if (typeof key !== 'string' || !storedName.test(key)) throw new Error('添付ファイルを確認できません。');
  return key;
}

export async function removeAttachment(root, gameId, row, writeFile) {
  const {size, modified} = row;
  const key = attachmentKey(row.key);
  const folder = await attachmentFolder(root, gameId);
  const first = await getCurrentFile(folder, key);
  if (!first || first.size !== size || first.lastModified !== modified) throw new Error('一覧を開いた後に添付が変わりました。開き直して確認してください。');
  const digest = await hashFile(first);
  const trash = await (await attachmentFolder(root, gameId, true, 'attachment-trash')).getDirectoryHandle(digest, {create:true});
  const prior = await getCurrentFile(trash, key);
  if (!prior) await writeFile(trash, key, first);
  await verifyFile(trash, key, digest);
  const current = await getCurrentFile(folder, key);
  if (!current || current.lastModified !== modified || await hashFile(current) !== digest) {
    throw new Error('削除前に添付が変わりました。元ファイルには手を加えていません。');
  }
  await folder.removeEntry(key);
  if (await getCurrentFile(folder, key)) throw new Error('削除結果を確認できません。添付画面を開き直してください。');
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
      if (!await getCurrentFile(active, row.key)) rows.push({...row,digest:dir.name});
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
  if (await getCurrentFile(active,key)) throw new Error('添付は既に復元されています。一覧を開き直してください。');
  checkCounts([...await listFolder(active), {kind:fileKind(key)}]);
  if (await getCurrentFile(active,key)) throw new Error('添付は既に復元されています。一覧を開き直してください。');
  await writeFile(active,key,backup);
  await verifyFile(active,key,digest);
  // Keep the checked backup, including when removal or restore is interrupted.
}
