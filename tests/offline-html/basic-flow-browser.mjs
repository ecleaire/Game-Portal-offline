import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {readFile,mkdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
const html=await readFile('offline-release/GAME-PORTAL.html'),server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=await mkdtemp(join(tmpdir(),'portal-basic-flow-browser-'));
const browser=await chromium.launchPersistentContext(profile,{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,headless:true,viewport:{width:1280,height:960}});
try{
 const page=await browser.newPage({viewport:{width:1280,height:960}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(()=>{try{localStorage.setItem('game-portal.remember-folder','false');}catch{}});await page.goto('http://127.0.0.1:'+server.address().port);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await mkdir('offline-release/ui-checks',{recursive:true});await expect(page.locator('#filters')).toBeHidden();await page.screenshot({path:'offline-release/ui-checks/simple-start.png',fullPage:true});
 await page.evaluate(async()=>{window.testRoot=await(await navigator.storage.getDirectory()).getDirectoryHandle('basic-flow',{create:true});window.showDirectoryPicker=async()=>window.testRoot;});await page.locator('#settingsButton').click();await page.locator('#chooseFolder').click();await page.locator('#settingsButton').click();await page.screenshot({path:'offline-release/ui-checks/simple-settings.png',fullPage:true});await page.locator('#enableEditing').check();await page.locator('#settings [data-close]').click();
 const game={name:'basic.html',mimeType:'text/html',buffer:Buffer.from('<h1>Basic game</h1><script>document.body.dataset.previous=localStorage.getItem("level")||"none";localStorage.setItem("level","saved");</script>')};
 // An empty change is different from cancelling a picker that retains its FileList.
 await page.locator('#postButton').click();
 await expect(page.locator('#post')).toBeVisible();
 await page.locator('#postFiles').setInputFiles(game);
 await expect(page.locator('#confirmPost')).toBeEnabled();
 await page.locator('#postFiles').setInputFiles([]);
 assert.equal(await page.locator('#confirmPost').isDisabled(),true);
 await expect(page.locator('#postSummary')).toBeHidden();
 await page.locator('#postAttachments').setInputFiles({name:'private.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4')});
 assert.equal(await page.evaluate(async()=>{
   const post=document.querySelector('#post');
   const original=requestFolderPermission;
   requestFolderPermission=async()=> 'granted';
   post.querySelector('[data-close]').click();
   try {await document.querySelector('#postButton').onclick();} finally {requestFolderPermission=original;}
   if(!post.open)throw Error('Post did not reopen');
   return document.querySelector('#postAttachments').files.length;
 }),0);
 await page.locator('#post [data-close]').click();
 // Older validation must not replace the newer file selection's result.
 await page.evaluate(()=>{window.originalUnpack=preview.unpackPrivateZip;preview.unpackPrivateZip=async(...args)=>{await new Promise(r=>window.finishOldCheck=r);return window.originalUnpack(...args);};});await page.locator('#postButton').click();await expect(page.locator('#post')).toBeVisible();await page.locator('#postFiles').setInputFiles({name:'old.zip',mimeType:'application/zip',buffer:Buffer.from('broken')});await page.waitForFunction(()=>!!window.finishOldCheck);await page.locator('#postFiles').setInputFiles(game);await expect(page.locator('#confirmPost')).toBeEnabled();await page.evaluate(()=>{preview.unpackPrivateZip=window.originalUnpack;window.finishOldCheck();});await expect(page.locator('#postTechnicalCheck')).toContainText('基本チェック完了');await expect(page.locator('#postDetails')).not.toHaveAttribute('open');await page.screenshot({path:'offline-release/ui-checks/simple-post.png',fullPage:true});
 // Duplicate submit and cancel/Escape while copying produce exactly one game.
 await page.evaluate(()=>{window.originalPost=library.postGame;window.postCalls=0;library.postGame=async(...args)=>{window.postCalls++;await new Promise(r=>window.finishPost=r);return window.originalPost(...args);};});await page.locator('#confirmPost').evaluate(b=>{b.click();b.click();});await page.waitForFunction(()=>!!window.finishPost);await expect(page.locator('#postFiles')).toBeDisabled();await page.locator('#post [data-close]').click();await page.keyboard.press('Escape');await expect(page.locator('#post')).toBeVisible();await page.evaluate(()=>{library.postGame=window.originalPost;window.finishPost();});await expect(page.locator('#edit')).toBeVisible();await page.waitForFunction(()=>!busy);assert.equal(await page.evaluate(()=>window.postCalls),1);assert.equal(await page.evaluate(async()=>{let n=0;for await(const dir of window.testRoot.values())if(dir.name.startsWith('game-'))n++;return n;}),1);
 const settings=()=>page.evaluate(async()=>JSON.parse(await(await library.getFile(root,games[0].path+'.gameportal.json')).text()));const original=await settings();
 await page.locator('#editEnvironment').fill('');await page.locator('#editTitle').fill('   ');await page.getByRole('button',{name:'保存',exact:true}).click();await expect(page.locator('#edit')).toBeHidden();await page.waitForFunction(()=>!busy);
 assert.ok((await settings()).title);assert.equal((await settings()).developmentEnvironment,'');
 await page.evaluate(()=>editGame(games[0]));await page.locator('#editTitle').fill('Basic checked');await page.locator('#editEnvironment').fill('HTML / JavaScript');
 await page.locator('#tabImage').click();await page.locator('#editImage').setInputFiles({name:'bad.png',mimeType:'image/png',buffer:Buffer.from('not an image')});await expect(page.locator('#imageStatus')).toContainText('画像を読み取れません');await expect(page.locator('#saveGameSettings')).toBeDisabled();assert.equal((await settings()).thumbnail,null);
 const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=64;c.height=36;c.getContext('2d').fillRect(0,0,64,36);return c.toDataURL().split(',')[1];});await page.evaluate(()=>{window.originalBitmap=window.createImageBitmap;window.createImageBitmap=(...args)=>new Promise(r=>window.finishImage=()=>r(window.originalBitmap(...args)));});await page.locator('#editImage').setInputFiles({name:'good.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});await page.waitForFunction(()=>!!window.finishImage);await expect(page.locator('#saveGameSettings')).toBeDisabled();await page.locator('#editForm').evaluate(f=>f.requestSubmit());assert.equal((await settings()).title,original.title);await page.evaluate(()=>{window.createImageBitmap=window.originalBitmap;window.finishImage();});await expect(page.locator('#imageStatus')).toContainText('完了');await expect(page.locator('#saveGameSettings')).toBeEnabled();
 // Freeze visible controls and store the initial submit snapshot, even if code changes the DOM later.
 await page.evaluate(()=>{window.originalSettingsSave=library.saveGameSettings;window.settingsCalls=0;library.saveGameSettings=async(...args)=>{window.settingsCalls++;await new Promise(r=>window.finishSettings=r);return window.originalSettingsSave(...args);};});await page.locator('#saveGameSettings').evaluate(b=>{b.click();b.click();});await page.waitForFunction(()=>!!window.finishSettings);await expect(page.locator('#editTitle')).toBeDisabled();await expect(page.locator('#enableEditing')).toBeDisabled();await page.locator('#editTitle').evaluate(e=>e.value='Changed during save');await page.locator('#cancelEdit').click();await page.keyboard.press('Escape');await expect(page.locator('#edit')).toBeVisible();await page.evaluate(()=>{library.saveGameSettings=window.originalSettingsSave;window.finishSettings();});await expect(page.locator('#edit')).toBeHidden();assert.equal(await page.evaluate(()=>window.settingsCalls),1);assert.equal((await settings()).title,'Basic checked');await expect(page.getByRole('heading',{name:'Basic checked',exact:true})).toBeVisible();
 const card=page.locator('.card');
 // Fail before iframe setup, then recover from the same player.
 await page.evaluate(()=>{
   const check=compatibilityTools.checkCompatibility;
   compatibilityTools.checkCompatibility=async(...args)=>{
     compatibilityTools.checkCompatibility=check;
     throw new DOMException('Game folder temporarily disconnected','NetworkError');
   };
 });
 await card.locator('.game-title-link').click();
 await expect(page.locator('#player')).toBeVisible();
 await expect(page.locator('#playerStatus')).toContainText('Game folder temporarily disconnected');
 await expect(page.locator('#retryPlaying')).toBeEnabled();
 await page.locator('#retryPlaying').click();
 await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Basic game');
 await page.locator('#closePlayer').click();
 await expect(card.locator('.game-title-link')).toBeFocused();
 // Reject oversized entries before allocating buffers, including files placed directly in the library.
 for(const kind of ['html','zip','pyxapp']){
  await page.evaluate(kind=>{window.entryReadCount=0;window.realEntry=games[0].handle;window.realKind=games[0].kind;games[0].kind=kind;games[0].handle={getFile:async()=>({size:(kind==='pyxapp'?51:2049)*1024*1024,arrayBuffer:async()=>{window.entryReadCount++;return new ArrayBuffer(0);}})};},kind);
  await card.locator('.game-title-link').click();await page.waitForFunction(()=>!busy);assert.equal(await page.evaluate(()=>window.entryReadCount),0,'oversized '+kind+' must not allocate');await expect(page.locator('#playerStatus')).toContainText('以内');assert.equal(await page.evaluate(()=>activePlay),null);await page.locator('#closePlayer').click();await page.evaluate(()=>{games[0].handle=window.realEntry;games[0].kind=window.realKind;});
 }
 // Returning during a slow game read must cancel the launch and release the session.
 for(const fail of [false,true]){await page.evaluate(fail=>{window.finishGameRead=null;window.originalGameHandle=games[0].handle;games[0].handle={getFile:async()=>{await new Promise(r=>window.finishGameRead=r);if(fail)throw new DOMException('Canceled read failed later','NetworkError');return window.originalGameHandle.getFile();}};},fail);await card.locator('.game-title-link').click();await page.waitForFunction(()=>!!window.finishGameRead);await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();await page.evaluate(()=>{games[0].handle=window.originalGameHandle;window.finishGameRead();});await page.waitForFunction(()=>!busy);assert(await page.evaluate(()=>activePlay===null&&stopGame===null));await expect(page.locator('#status')).toHaveText('');}
 // Canceling while retry refreshes the library must cancel both successful and failed late refreshes.
 for(const fail of [false,true]){
  await page.evaluate(()=>{window.retryEntry=games[0].handle;games[0].handle={getFile:async()=>{throw new DOMException('Initial retry read failure','NetworkError');}};});await card.locator('.game-title-link').click();await expect(page.locator('#retryPlaying')).toBeVisible();
  await page.evaluate(fail=>{window.originalRetryMetadata=library.loadMetadata;window.finishRetryRefresh=null;library.loadMetadata=async(...args)=>{await new Promise(resolve=>window.finishRetryRefresh=resolve);if(fail)throw new DOMException('Late retry refresh disconnected','NetworkError');return window.originalRetryMetadata(...args);};},fail);
  await page.locator('#retryPlaying').click();await page.waitForFunction(()=>!!window.finishRetryRefresh);await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();await page.waitForFunction(()=>!busy);await page.evaluate(()=>{library.loadMetadata=window.originalRetryMetadata;window.finishRetryRefresh();});await page.waitForFunction(()=>!busy);await expect(page.locator('#player')).toBeHidden();assert(await page.evaluate(()=>activePlay===null&&stopGame===null));await expect(page.locator('#status')).toHaveText('');await page.evaluate(()=>games[0].handle=window.retryEntry);
 }
 // A retry refresh error is visible in the open player and the next retry can recover.
 await page.evaluate(()=>{window.retryEntry=games[0].handle;games[0].handle={getFile:async()=>{throw new DOMException('Initial retry read failure','NetworkError');}};});await card.locator('.game-title-link').click();await expect(page.locator('#retryPlaying')).toBeVisible();await page.evaluate(()=>{window.originalRetryMetadata=library.loadMetadata;library.loadMetadata=async()=>{throw new DOMException('Retry metadata disconnected','NetworkError');};});await page.locator('#retryPlaying').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#playerStatus')).toContainText('Retry metadata disconnected');await expect(page.locator('#retryPlaying')).toBeEnabled();await page.evaluate(()=>{library.loadMetadata=window.originalRetryMetadata;window.retrySyncAborted=false;syncController=new AbortController();syncPromise=new Promise(resolve=>syncController.signal.addEventListener('abort',()=>{window.retrySyncAborted=true;syncPromise=null;resolve();},{once:true}));});await page.locator('#retryPlaying').click();await page.waitForFunction(()=>!busy);await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Basic game');await expect(page.frameLocator('#frame').locator('h1')).toBeVisible();await page.locator('#closePlayer').click();
 assert.equal(await page.evaluate(()=>window.retrySyncAborted),true,'retry must cancel a background scan instead of waiting for it');
 // A concurrent play lock failure remains visible in the player, and release allows a clean retry.
 await page.evaluate(()=>{games[0].handle={getFile:async()=>{throw new DOMException('Initial retry lock fixture','NetworkError');}};});await card.locator('.game-title-link').click();await expect(page.locator('#retryPlaying')).toBeVisible();await page.evaluate(async()=>window.releaseRetryLock=await localState.acquirePlaySession(localLibrary,games[0].id));await page.locator('#retryPlaying').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#playerStatus')).toContainText('別のタブで起動中');assert.equal(await page.evaluate(()=>activePlay),null);await expect(page.locator('#retryPlaying')).toBeEnabled();await page.evaluate(()=>window.releaseRetryLock());await page.locator('#retryPlaying').click();await page.waitForFunction(()=>!busy);await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Basic game');await expect(page.frameLocator('#frame').locator('h1')).toBeVisible();assert.equal((await settings()).id,original.id);await page.locator('#closePlayer').click();
 // Read failure offers a fresh retry with the same game ID and save scope.
 await page.evaluate(()=>{games[0].handle={getFile:async()=>{throw new DOMException('Game read disconnected','NetworkError');}};});await card.locator('.game-title-link').click();await expect(page.locator('#playerStatus')).toContainText('ゲームを開けません');await expect(page.locator('#retryPlaying')).toBeVisible();await page.locator('#retryPlaying').click();await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Basic game');await expect(page.frameLocator('#frame').locator('h1')).toBeVisible();await page.waitForFunction(()=>!busy);await expect(page.locator('#retryPlaying')).toBeHidden();assert.equal((await settings()).id,original.id);
 await page.locator('#importSave').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{bad')});await expect(page.locator('#status')).toContainText('セーブJSONを読み取れません');await expect(page.frameLocator('#frame').locator('h1')).toBeVisible();
 // Failed import must preserve the previous save and expose a working restart.
 const prior=await page.evaluate(async()=>{await flushSave();return localState.loadLocalSave(localLibrary,games[0].id);});await page.evaluate(()=>{window.originalImportWrite=localState.importLocalSave;localState.importLocalSave=async(...args)=>{if(args[2].level==='rejected')throw new DOMException('Simulated full disk','QuotaExceededError');return window.originalImportWrite(...args);};});page.once('dialog',d=>d.accept());await page.locator('#importSave').setInputFiles({name:'rejected.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({schema:1,gameId:original.id,data:{level:'rejected'}}))});await expect(page.locator('#playerStatus')).toContainText('既存のセーブは保持');await expect(page.locator('#retryPlaying')).toBeVisible();await expect(page.locator('#exportSave')).toBeDisabled();await expect(page.locator('#importSaveButton')).toBeDisabled();assert.deepEqual(await page.evaluate(()=>localState.loadLocalSave(localLibrary,games[0].id)),prior);await page.evaluate(()=>{localState.importLocalSave=window.originalImportWrite;});await page.locator('#retryPlaying').click();await expect(page.frameLocator('#frame').locator('body')).toHaveAttribute('data-previous',prior.level);await page.waitForFunction(()=>!busy);await expect(page.locator('#importSaveButton')).toBeEnabled();
 // Returning during an approved save import never reopens the game afterwards.
 await page.evaluate(()=>{window.originalImport=localState.importLocalSave;localState.importLocalSave=async(...args)=>{if(args[2].level==='imported'){await new Promise(r=>window.finishImport=r);}return window.originalImport(...args);};});page.once('dialog',d=>d.accept());await page.locator('#importSave').setInputFiles({name:'good.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({schema:1,gameId:original.id,data:{level:'imported'}}))});await page.waitForFunction(()=>!!window.finishImport);await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();await page.evaluate(()=>{localState.importLocalSave=window.originalImport;window.finishImport();});await page.waitForFunction(()=>!busy);await expect(page.locator('#player')).toBeHidden();assert(await page.evaluate(()=>activePlay===null&&stopGame===null));await card.locator('.game-title-link').click();await page.waitForFunction(()=>!busy);await expect(page.frameLocator('#frame').locator('body')).toHaveAttribute('data-previous','imported');await page.locator('#closePlayer').click();
 await page.locator('#settingsButton').click();await page.locator('#enableEditing').uncheck();await page.locator('#settings [data-close]').click();await card.locator('.game-title-link').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#editPlaying')).toBeHidden();await expect(page.locator('#captureButton')).toBeHidden();await page.locator('#closePlayer').click();
 await card.locator('.game-title-link').click();
 await expect(page.locator('#player .game-format')).toHaveText('HTML');
 await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Basic game');
 await page.locator('#closePlayer').click();
 // Alt+Enter is handled in the focused game, including when already fullscreen.
 await card.locator('.game-title-link').click();
 await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Basic game');
 await page.locator('#frame').focus();
 await page.keyboard.press('Alt+Enter');
 await page.waitForFunction(()=>document.fullscreenElement===document.querySelector('#gameViewport'),null,{timeout:5000});
 await page.keyboard.press('Alt+Enter');
 await page.waitForFunction(()=>!document.fullscreenElement,null,{timeout:5000});
 await page.locator('#closePlayer').click();
 await page.evaluate(async()=>{
   await library.writeFile(root,'AutoCover.html','<canvas width="320" height="180"></canvas><script>const c=document.querySelector("canvas").getContext("2d");c.fillStyle="blue";c.fillRect(0,0,320,180);c.fillStyle="red";c.fillRect(160,0,160,180)</script>');
   await library.writeFile(root,'WebGL-test.html','<p>Could not get WebGL context: this browser or environment may not support WebGL.</p>');
   await refresh();
 });
 const autoCard=page.locator('.card').filter({hasText:'AutoCover'});
 await autoCard.locator('.game-title-link').click();
 await page.waitForFunction(()=>!!stopGame);
 await page.evaluate(()=>{const capture=stopGame.capture;stopGame.capture=async auto=>{stopGame.capture=capture;throw Error('canvas not ready');};});
 await expect(autoCard.locator('.cover img')).toHaveAttribute('src',/^data:image\/webp/,{timeout:14000});
 const captureResult=await page.evaluate(async()=>{
   const size=async data=>{const img=new Image();img.src=data;await img.decode();return img.width;};
   const pending=stopGame.capture(true).then(()=>false,()=>true);
   const manual=await stopGame.capture();
   const auto=await stopGame.capture(true);
   const keys=['auto-a','auto-b','auto-a'];
   await localState.autoCover(keys[0],auto);
   const hits=await Promise.all(keys.map(k=>localState.autoCover(k)));
   return [await pending,await size(manual),await size(auto),hits[0]===auto,hits[2]===auto,hits[1]===null];
 });
 expect(captureResult).toEqual([true,960,384,true,true,true]);
 await page.locator('#closePlayer').click();
 await page.evaluate(async()=>{await root.removeEntry('AutoCover.html');await refresh();});
 await page.locator('.game-title-link').filter({hasText:'WebGL-test'}).click();
 await expect(page.locator('#playerStatus')).toContainText('GP-4003');
 await page.locator('#playerStatus + .failure-details > summary').click();
 await expect(page.locator('#playerStatus + .failure-details')).toContainText('WEBGL_FAILED');
 await expect(page.locator('#retryPlaying')).toBeVisible();
 await page.locator('#closePlayer').click();
 await page.evaluate(async()=>{await root.removeEntry('WebGL-test.html'); await refresh();});
 // A real failed scan uses a provisional path ID. Restore the original
 // sidecar and ensure retry opens the saved identity, not the fallback.
 const savedSettings=await page.evaluate(async()=>{
   const game=games[0], path=game.path+'.gameportal.json';
   const text=await (await library.getFile(root,path)).text();
   await library.writeFile(root,path,'{');
   await refresh();
   return {path,text,id:game.id,provisional:games[0].id};
 });
 assert.notEqual(savedSettings.provisional,savedSettings.id);
 await card.locator('.game-title-link').click();
 await expect(page.locator('#playerStatus')).toContainText('JSON');
 await expect(page.locator('#loadStage')).toBeHidden();
 await page.evaluate(({path,text})=>library.writeFile(root,path,text),savedSettings);
 await page.locator('#retryPlaying').click();
 await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Basic game');
 assert.equal(await page.evaluate(()=>activePlay.game.id),savedSettings.id);
 await expect(page.frameLocator('#frame').locator('body')).toHaveAttribute('data-previous','saved');
 await page.locator('#closePlayer').click();
 // A previously known ID must not switch to another game in the same path.
 await card.locator('.game-title-link').click();
 await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Basic game');
 await page.evaluate(({path})=>library.writeFile(root,path,'{'),savedSettings);
 await page.locator('#reloadPlaying').click();
 await expect(page.locator('#playerStatus')).toContainText('JSON');
 await page.evaluate(async({path})=>{
   const parts=path.split('/'), name=parts.pop();
   let folder=root;
   for(const part of parts) folder=await folder.getDirectoryHandle(part);
   await folder.removeEntry(name);
 },savedSettings);
 await page.locator('#retryPlaying').click();
 await expect(page.locator('#playerStatus')).toContainText('作品設定が見つかりません');
 assert.equal(await page.evaluate(()=>openedGame.id),savedSettings.id);
 assert.equal(await page.evaluate(()=>activePlay),null);
 await page.evaluate(({path,text})=>library.writeFile(root,path,JSON.stringify({...JSON.parse(text),id:'b'.repeat(32)})),savedSettings);
 await page.locator('#retryPlaying').click();
 await expect(page.locator('#playerStatus')).toContainText('作品IDが変わりました');
 assert.equal(await page.evaluate(()=>activePlay),null);
 await page.evaluate(({path,text})=>library.writeFile(root,path,text),savedSettings);
 await page.locator('#retryPlaying').click();
 await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Basic game');
 await page.locator('#closePlayer').click();
 // A missing sidecar must not open a session against a stale catalogue identity.
 await page.evaluate(()=>{
   const load=library.loadGameSettings;
   library.loadGameSettings=async(...args)=>{
     library.loadGameSettings=load;
     return {data:null,text:null};
   };
 });
 await card.locator('.game-title-link').click();
 await expect(page.locator('#playerStatus')).toContainText('作品設定が見つかりません');
 assert.equal(await page.evaluate(()=>activePlay),null);
 await page.locator('#retryPlaying').click();
 await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Basic game');
 await page.locator('#closePlayer').click();
 await page.evaluate(async()=>{
   await library.writeFile(root,'Example.exe','non-executable test fixture');
   await refresh();
 });
 const exeCard=page.locator('.card').filter({hasText:'Example'});
 await expect(exeCard.locator('.game-format')).toHaveText('EXE');
 await exeCard.locator('.game-title-link').click();
 await expect(page.locator('#player .game-format')).toHaveText('EXE');
 await page.locator('#closePlayer').click();
 assert.deepEqual(errors,[]);console.log('Basic flow passed: upload validation races, duplicate submit, copy/save cancellation guards, invalid name/image/JSON prevention, image-loading guard, frozen save snapshot, canceled launch, retry and canceled restart with saves retained.');
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});}
