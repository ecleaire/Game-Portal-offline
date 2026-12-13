import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
const html=await readFile('offline-release/GAME-PORTAL.html'),player=await readFile('offline-release/GAME-PORTAL-PLAY.html'),server=createServer((q,r)=>{r.setHeader('Content-Type','text/html');r.end(q.url==='/player'?player:html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=await mkdtemp(join(tmpdir(),'portal-first-play-'));
const browser=await chromium.launchPersistentContext(profile,{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,headless:true});
try{
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{try{localStorage.setItem('game-portal.remember-folder','false');}catch{}FileSystemDirectoryHandle.prototype.queryPermission=async options=>options?.mode==='readwrite'&&window.readonlyFirstPlay?'prompt':'granted';FileSystemDirectoryHandle.prototype.requestPermission=async()=>{window.permissionRequests=(window.permissionRequests||0)+1;if(window.readonlyFirstPlay&&!window.allowFirstWrite)return 'denied';window.readonlyFirstPlay=false;return 'granted';};});
 await page.addInitScript(()=>{if(window===top)localStorage.setItem('game-portal.creator-editing.v2','false');});await page.goto('http://127.0.0.1:'+server.address().port);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});
 await expect(page.locator('#empty')).toContainText('ゲームのカードを押す');
 await expect(page.locator('#empty')).toBeVisible();
 await expect(page.locator('#refresh')).toBeHidden();
 await page.getByRole('button',{name:'はじめての使い方',exact:true}).click();
 await expect(page.locator('#help')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.locator('#help')).toBeHidden();
 await page.evaluate(async()=>{const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('first-play',{create:true});window.showDirectoryPicker=async options=>{window.chosenMode=options.mode;window.pickerBeforeSync=!!window.finishPickerSync;if(!navigator.userActivation.isActive)throw new DOMException('Gesture expired','SecurityError');return dir;};await library.writeFile(dir,'game.html','<body data-first="played"><script>document.body.dataset.saved=localStorage.getItem("level")||"none";localStorage.setItem("level","first-save");</script>Game</body>');});
 await expect(page.locator('#settings')).toBeHidden();await page.evaluate(()=>{syncPromise=new Promise(resolve=>window.finishPickerSync=resolve);});await page.locator('#setupFolder').click();assert.equal(await page.evaluate(()=>window.pickerBeforeSync),true);await page.evaluate(()=>{window.finishPickerSync();syncPromise=null;window.finishPickerSync=null;});await page.waitForFunction(()=>!busy);const id=await page.evaluate(()=>localLibrary);assert.match(id,/^[a-f0-9]{32}$/);assert.equal(await page.evaluate(()=>window.chosenMode),'read');assert.equal(await page.evaluate(()=>editingEnabled),false);await expect(page.locator('#initializeForPlay')).toHaveCount(0);
 await expect(page.locator('#storageNotice')).toBeHidden();await expect(page.locator('#libraryInfo')).toBeHidden();await expect(page.locator('#postReason')).toBeHidden();await page.locator('.game-title-link').click();await page.waitForFunction(()=>!busy);await expect(page.frameLocator('#frame').locator('body')).toHaveAttribute('data-first','played');await expect(page.locator('#editPlaying')).toBeHidden();
 await page.waitForFunction(()=>activePlay?.latest?.level==='first-save');await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);await page.locator('.game-title-link').click();await page.waitForFunction(()=>!busy);await expect(page.frameLocator('#frame').locator('body')).toHaveAttribute('data-saved','first-save');assert.equal(await page.evaluate(()=>localLibrary),id);
 assert.equal(await page.evaluate(async()=>await(await library.getFile(root,'game.html')).text()),'<body data-first="played"><script>document.body.dataset.saved=localStorage.getItem("level")||"none";localStorage.setItem("level","first-save");</script>Game</body>');
 await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);
 // An old remembered readonly grant is repaired on play without a separate setup button.
 await page.evaluate(async()=>{const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('old-readonly',{create:true});await library.writeFile(dir,'other.html','<body data-first="repaired">Other</body>');window.showDirectoryPicker=async()=>dir;window.readonlyFirstPlay=true;});
 await page.locator('#settingsButton').click();await page.locator('#chooseFolder').click();await page.waitForFunction(()=>!busy);assert.equal(await page.evaluate(()=>localLibrary),null);await page.locator('.game-title-link').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#playerStatus')).toContainText('保存許可');assert.equal(await page.evaluate(()=>library.loadLibraryId(root)),null);await expect(page.locator('#retryPlaying')).toBeVisible();
 await page.evaluate(()=>{window.allowFirstWrite=true;});await page.locator('#retryPlaying').click();await page.waitForFunction(()=>!busy);await expect(page.frameLocator('#frame').locator('body')).toHaveAttribute('data-first','repaired');assert.match(await page.evaluate(()=>localLibrary),/^[a-f0-9]{32}$/);assert.equal(await page.evaluate(()=>editingEnabled),false);assert.equal(await page.evaluate(()=>window.permissionRequests),2);
 await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);
 // Restoration with a previously granted write permission never opens a prompt.
 await page.evaluate(async()=>{const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('restored-grant',{create:true});await library.writeFile(dir,'last.html','Last');window.permissionRequests=0;await connect(dir,false,true);});assert.match(await page.evaluate(()=>localLibrary),/^[a-f0-9]{32}$/);assert.equal(await page.evaluate(()=>window.permissionRequests),0);

 // Read-only destinations work, and aborts identify the stage without changing folders.
 await page.evaluate(()=>{window.savedPickerRoot=root;window.showDirectoryPicker=async options=>{window.chosenMode=options.mode;return savedPickerRoot;};FileSystemDirectoryHandle.prototype.queryPermission=async options=>options?.mode==='readwrite'?'denied':'granted';window.oldWritable=FileSystemFileHandle.prototype.createWritable;FileSystemFileHandle.prototype.createWritable=()=>{throw new Error('Readonly must not write');};});
 await page.locator('#settingsButton').click();await page.locator('#chooseFolder').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#settings')).toBeHidden();assert.equal(await page.evaluate(()=>window.chosenMode),'read');assert.equal(await page.evaluate(()=>root.name),'restored-grant');
 await page.evaluate(()=>window.showDirectoryPicker=async()=>{throw new DOMException('Simulated picker refusal','AbortError');});await page.locator('#settingsButton').click();await page.locator('#chooseFolder').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#status')).toContainText('フォルダー選択が完了しませんでした');assert.equal(await page.evaluate(()=>root.name),'restored-grant');
 await page.evaluate(()=>{window.showDirectoryPicker=async()=>savedPickerRoot;window.oldLoadMetadata=library.loadMetadata;library.loadMetadata=async()=>{throw new DOMException('Simulated disconnected share','AbortError');};});await page.locator('#chooseFolder').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#status')).toContainText('フォルダーは選択されましたが');assert.equal(await page.evaluate(()=>root.name),'restored-grant');await page.evaluate(()=>{library.loadMetadata=window.oldLoadMetadata;FileSystemFileHandle.prototype.createWritable=window.oldWritable;});
 // Recover from picker refusal using a dropped directory; never consume the store after awaits.
 await expect(page.locator('#folderSelectionHelp')).toHaveAttribute('open','');
 await page.evaluate(()=>{
   window.dropFolderForTest=(handles)=>{const event=new Event('drop',{bubbles:true,cancelable:true});Object.defineProperty(event,'dataTransfer',{value:{items:handles.map(handle=>({kind:'file',getAsFileSystemHandle:()=>{window.dropAcquired=true;return Promise.resolve(handle);}}))}});document.querySelector('#folderDrop').dispatchEvent(event);return window.dropAcquired;};
   window.oldSyncAbort=new DOMException('Previous folder disconnected','AbortError');
   syncPromise=Promise.reject(oldSyncAbort);syncPromise.catch(()=>{});
 });
 assert.equal(await page.evaluate(()=>dropFolderForTest([savedPickerRoot])),true);
 await page.waitForFunction(()=>!busy);await expect(page.locator('#settings')).toBeHidden();assert.equal(await page.evaluate(()=>root.name),'restored-grant');await page.evaluate(()=>syncPromise=null);
 await page.locator('#settingsButton').click();await page.locator('#folderSelectionHelp').locator(':scope > summary').click();
 await page.evaluate(()=>dropFolderForTest([{kind:'file',name:'game.html'}]));await page.waitForFunction(()=>!busy);await expect(page.locator('#status')).toContainText('ファイルではなく');assert.equal(await page.evaluate(()=>root.name),'restored-grant');
 await page.evaluate(()=>dropFolderForTest([savedPickerRoot,savedPickerRoot]));await page.waitForFunction(()=>!busy);await expect(page.locator('#status')).toContainText('フォルダーを1つ');
 // A native selection also recovers after a previous sync abort instead of being reported as cancelled.
 await page.evaluate(()=>{syncPromise=Promise.reject(oldSyncAbort);syncPromise.catch(()=>{});});await page.locator('#chooseFolder').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#settings')).toBeHidden();await page.evaluate(()=>syncPromise=null);
 // First-open home supports a folder drop, and a failed home picker reveals help.
 await page.evaluate(()=>localState.forgetHandle());await page.reload();await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await expect(page.locator('#setupFolder')).toBeVisible();await expect(page.locator('#settings')).toBeHidden();
 await page.evaluate(()=>window.showDirectoryPicker=async()=>{throw new DOMException('Home picker blocked','SecurityError');});await page.locator('#setupFolder').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#settings')).toBeVisible();await expect(page.locator('#folderSelectionHelp')).toHaveAttribute('open','');await page.locator('#settings [data-close]').click();
 await page.evaluate(async()=>{const handle=await(await navigator.storage.getDirectory()).getDirectoryHandle('restored-grant');const event=new Event('drop',{bubbles:true,cancelable:true});Object.defineProperty(event,'dataTransfer',{value:{items:[{kind:'file',getAsFileSystemHandle:()=>Promise.resolve(handle)}]}});document.querySelector('#emptyState').dispatchEvent(event);});await page.waitForFunction(()=>!busy);await expect(page.locator('#settings')).toBeHidden();assert.equal(await page.evaluate(()=>root.name),'restored-grant');await expect(page.locator('#setupFolder')).toBeHidden();await page.locator('.game-title-link').click();await expect(page.frameLocator('#frame').locator('body')).toContainText('Last');await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);
 // Empty libraries show an actionable next step in both editions.
 for(const path of ['/','/player']){
  await page.evaluate(()=>localState.forgetHandle());
  await page.goto('http://127.0.0.1:'+server.address().port+path);
  await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});
  await page.evaluate(async()=>{
   const store=await navigator.storage.getDirectory();
   const empty=await store.getDirectoryHandle('first-play-empty',{create:true});
   window.showDirectoryPicker=async()=>empty;
  });
  await page.getByRole('button',{name:'ゲームのフォルダーを選ぶ',exact:true}).click();
  await expect(page.locator('#emptyTitle')).toHaveText('このフォルダーにゲームがありません');
  await expect(page.locator('#empty')).toBeVisible();
  await expect(page.locator(path==='/'?'#emptyEdit':'#emptyOtherFolder')).toBeFocused();
  if(path==='/'){
   await page.locator('#emptyEdit').click();
   await expect(page.locator('#enableEditing')).toBeFocused();
   assert.equal(await page.evaluate(()=>editingEnabled),false);
   await page.locator('#settings [data-close]').click();
  }else{
   await expect(page.locator('#emptyEdit')).toBeHidden();
   await expect(page.locator('#emptyPost')).toBeHidden();
  }
  await page.evaluate(async()=>{
   const games=await(await navigator.storage.getDirectory()).getDirectoryHandle('first-play');
   window.showDirectoryPicker=async()=>games;
  });
  await page.getByRole('button',{name:'別のフォルダーを選ぶ',exact:true}).click();
  await expect(page.locator('#emptyState')).toBeHidden();
  await expect(page.locator('.game-title-link')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.frameLocator('#frame').locator('body')).toHaveAttribute('data-first','played');
  await page.locator('#closePlayer').click();
  await page.waitForFunction(()=>!closingPlayer);
 }
 assert.deepEqual(errors,[]);console.log('First play passed: visible setup instructions and help, empty-folder recovery in both editions, offline play/save, readonly repair, picker user activation and cancellation recovery.');
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});}
