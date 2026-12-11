let backupTarget = null;
let backupOperation = null;
let nextBackupTime = 0;
const backupInterval = 24 * 60 * 60 * 1000;
const backupDialog = $('#libraryBackup');
const backupProgress = $('#backupProgress');
const backupSchedule = $('#automaticLibraryBackup');
let lastBackupSource = null;
let sourcePreferenceRead = null;

function backupFolderSelected() {
  return backupTarget?.source === root && backupTarget?.libraryId === localLibrary;
}

async function readBackupPreference() {
  if (!root || !localLibrary || root.nativeDesktop || root.nativeReadOnly) return;
  if (lastBackupSource === root) return sourcePreferenceRead;
  const source = root, libraryId = localLibrary;
  lastBackupSource = source;
  sourcePreferenceRead = (async () => {
    try {
      const value = await localState.readBackupPreference(libraryId);
      if (root !== source || localLibrary !== libraryId || backupFolderSelected()) return;
      backupSchedule.checked = false;
      if (value?.destination?.kind !== 'directory') return;
      backupTarget = {source, libraryId, destination:value.destination};
      nextBackupTime = Number.isFinite(value.nextAt) ? value.nextAt : 0;
      backupSchedule.checked = value.enabled === true;
    } catch {
      lastBackupSource = null;
    }
  })();
  return sourcePreferenceRead;
}

async function storeBackupPreference() {
  if (!backupFolderSelected() || backupTarget.destination.nativeDesktop) return;
  try {
    await localState.saveBackupPreference(localLibrary,{
      destination:backupTarget.destination, enabled:backupSchedule.checked, nextAt:nextBackupTime,
    });
  } catch {
    backupProgress.textContent += ' このPCにバックアップ設定を記憶できませんでした。';
  }
}

function updateBackupControls() {
  const selected = backupFolderSelected();
  $('#backupDestination').textContent = selected ? backupTarget.destination.name : 'バックアップ先を選んでください。';
  $('#startLibraryBackup').disabled = !selected || !!backupOperation;
  backupSchedule.disabled = !selected || !!backupOperation;
  $('#abortLibraryBackup').hidden = !backupOperation;
}

async function runLibraryBackup({automatic=false}={}) {
  if (launcherEdition === 'player' || !backupFolderSelected() || backupOperation) return;
  const target = backupTarget;
  const {source, destination} = target;
  const controller = new AbortController();
  backupOperation = controller;
  updateBackupControls();
  const abortAutomatic = $('#abortAutomaticBackup');
  abortAutomatic.hidden = !automatic;
  backupProgress.textContent = 'ファイルを確認しています…';
  if (automatic) $('#status').textContent = '自動バックアップを準備しています…';
  let lastProgressUpdate = 0;
  try {
    await requireLibraryConnection(false, controller.signal);
    const result = await libraryBackup.backupLibrary(source, destination, library, {
      signal:controller.signal,
      onProgress({phase, completed, total}) {
        if (completed < total && performance.now() - lastProgressUpdate < 300) return;
        lastProgressUpdate = performance.now();
        backupProgress.textContent = (phase === 'copy' ? 'コピー中 ' : '照合中 ') + completed + ' / ' + total;
        if (automatic) $('#status').textContent = '自動バックアップ ' + backupProgress.textContent;
      },
    });
    if (backupTarget === target) nextBackupTime = Date.now() + backupInterval;
    backupProgress.textContent = 'バックアップ完了。' + result.files + 'ファイルを照合しました。保存先 ' + result.name;
    await storeBackupPreference();
    return backupProgress.textContent;
  } catch (error) {
    if (backupTarget === target) {
      nextBackupTime = Date.now() + 60 * 60 * 1000;
      await storeBackupPreference();
    }
    if (controller.signal.aborted) {
      backupProgress.textContent = '中止しました。元のライブラリは保持されています。';
      return backupProgress.textContent;
    }
    backupProgress.textContent = 'バックアップを完了できませんでした。';
    throw error;
  } finally {
    backupOperation = null;
    abortAutomatic.hidden = true;
    updateBackupControls();
  }
}

$('#libraryBackupButton').onclick = async () => {
  if (launcherEdition === 'player' || !root) {
    reportError(new Error('先にゲームの保管フォルダーに接続してください。'));
    return;
  }
  await readBackupPreference();
  if (!backupFolderSelected()) backupSchedule.checked = false;
  updateBackupControls();
  backupDialog.showModal();
};

$('#chooseBackupDestination').onclick = async () => {
  if (busy || launcherEdition === 'player') return;
  const source = root, libraryId = localLibrary;
  try {
    const destination = await window.showDirectoryPicker({mode:'readwrite',id:'game-portal-backups'});
    if (source !== root || libraryId !== localLibrary) throw new Error('ゲームの保管フォルダーが変わりました。');
    if (!backupFolderSelected()) {
      backupSchedule.checked = false;
      nextBackupTime = 0;
    }
    backupTarget = {source, libraryId, destination};
    updateBackupControls();
    await storeBackupPreference();
  } catch(error) {
    if (error.name !== 'AbortError') reportError(error);
  }
};

backupSchedule.onchange = async () => {
  if (backupSchedule.checked) nextBackupTime = Date.now();
  await storeBackupPreference();
};

$('#startLibraryBackup').onclick = async () => {
  await action(runLibraryBackup);
  updateBackupControls();
};
$('#abortLibraryBackup').onclick = () => backupOperation?.abort();
$('#abortAutomaticBackup').onclick = () => backupOperation?.abort();

if (launcherEdition !== 'player') {
  setInterval(async () => {
    if (!root || starting || busy || document.hidden) return;
    await readBackupPreference();
    if (!backupSchedule.checked || !backupFolderSelected() || Date.now() < nextBackupTime) return;
    if (!homeIsIdle() || starting || busy || syncPaused || folderWatchPromise || syncPromise || document.hidden) return;
    const target = backupTarget;
    const permission = await target.destination.queryPermission({mode:'readwrite'}).catch(() => 'denied');
    if (backupTarget !== target || !backupFolderSelected() || !backupSchedule.checked ||
        Date.now() < nextBackupTime || !homeIsIdle() || starting || busy || syncPaused ||
        folderWatchPromise || syncPromise || document.hidden) return;
    if (permission !== 'granted') {
      backupSchedule.checked = false;
      await storeBackupPreference();
      status('自動バックアップを停止しました。設定から保存先を選び直してください。');
      return;
    }
    await action(() => runLibraryBackup({automatic:true}));
    updateBackupControls();
  }, 30000);
}
