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

async function attachmentFolder(root, gameId, create = false) {
  checkGameId(gameId);
  try {
    for (const name of ['.gameportal', 'attachments', gameId]) {
      root = await root.getDirectoryHandle(name, {create});
    }
    return root;
  } catch (error) {
    if (!create && error.name === 'NotFoundError') return null;
    throw error;
  }
}

async function listFolder(folder, signal) {
  const files = [];
  if (!folder) return files;
  for await (const entry of folder.values()) {
    signal?.throwIfAborted();
    const match = entry.kind === 'file' && storedName.exec(entry.name);
    if (match) files.push({key: entry.name, name: match[1], kind: fileKind(match[1])});
  }
  return files.sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.key.localeCompare(b.key));
}

export async function listAttachments(root, gameId, signal) {
  signal?.throwIfAborted();
  return listFolder(await attachmentFolder(root, gameId), signal);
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
      added.push(key);
      await writeFile(folder, key, file);
      const recorded = await (await folder.getFileHandle(key)).getFile();
      if (recorded.size !== file.size) throw new Error('添付ファイルの保存結果を確認できません。');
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

export async function removeAttachment(root, gameId, key) {
  if (!storedName.test(key)) throw new Error('添付ファイルを確認できません。');
  const folder = await attachmentFolder(root, gameId);
  try { await folder?.removeEntry(key); }
  catch (error) { if (error.name !== 'NotFoundError') throw error; }
}
