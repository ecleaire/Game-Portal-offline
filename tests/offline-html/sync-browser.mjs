import {chromium,expect} from '@playwright/test';
import {readFile,mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
const html=await readFile('offline-release/GAME-PORTAL.html'),server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=await mkdtemp(join(tmpdir(),'portal-sync-profile-'));
const browser=await chromium.launchPersistentContext(profile,{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,headless:true});
try{
 const context=browser,page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.clock.install();
 // OPFS stands in for a shared folder. Permission restoration uses the real IDB clone.
 await context.addInitScript(()=>{FileSystemDirectoryHandle.prototype.queryPermission=async options=>localStorage.getItem('test-permission')==='prompt'?'prompt':window.readOnlySync&&options?.mode==='readwrite'?'denied':'granted';FileSystemDirectoryHandle.prototype.requestPermission=async()=>{localStorage.removeItem('test-permission');return 'granted';};});
 await context.addInitScript(()=>{window.syncClickTrace=[];document.addEventListener('click',e=>syncClickTrace.push({tag:e.target.tagName,id:e.target.id,cls:e.target.className,text:e.target.textContent?.slice(0,50)}),true);});
 const origin='http://127.0.0.1:'+server.address().port;await page.goto(origin);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});
 await page.evaluate(async()=>{const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('shared',{create:true});window.showDirectoryPicker=async()=>dir;const w=await(await dir.getFileHandle('first.html',{create:true})).createWritable();await w.write('<h1>First</h1>');await w.close();});
 await page.locator('#settingsButton').click();await page.locator('#chooseFolder').click();await page.locator('#settingsButton').click();await page.locator('#enableEditing').check();await page.waitForFunction(()=>!busy);await page.locator('#settings [data-close]').click();
 const id=await page.evaluate(()=>localLibrary);await page.evaluate(async()=>{await localState.writeLocalSave(localLibrary,games[0].id,{level:'keep'});});
 await page.reload();await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await expect(page.locator('#folderName')).toHaveText('shared');assert.equal(await page.evaluate(()=>localLibrary),id);
 // A second page writes into the same backing folder, with no launcher write from sync.
 const peer=await context.newPage();await peer.goto(origin);await expect(peer.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});
 await peer.evaluate(async()=>{await library.writeFile(root,'second.html','<h1>Second</h1>');const other=(await library.scan(root,await library.loadMetadata(root))).find(g=>g.path==='second.html');await library.saveGameSettings(root,other,{...other,thumbnail:null,title:'Second info',tags:['own'],description:'Other overview',instructions:'Other controls'});window.secondSettings=await(await(await root.getFileHandle('second.html.gameportal.json')).getFile()).text();const canvas=document.createElement('canvas');canvas.width=32;canvas.height=18;canvas.getContext('2d').fillRect(0,0,32,18);window.sharedImage=canvas.toDataURL('image/webp');await library.saveGameSettings(root,games[0],{...games[0],thumbnail:window.sharedImage,title:'Renamed',tags:['new'],developmentEnvironment:'Shared engine',description:'Shared overview',instructions:'Shared controls'});});
 await page.bringToFront();await page.evaluate(()=>{window.readOnlySync=true;window.originalWrite=FileSystemFileHandle.prototype.createWritable;FileSystemFileHandle.prototype.createWritable=function(){throw new Error('Sync must not write');};});
 // Periodic catalogue checks no longer wait for three idle minutes. Advance
 // with real IO settling between checks so a long fake jump cannot manufacture
 // a deadline while native filesystem promises are still queued.
 await page.locator('body').dispatchEvent('pointermove');
 for(let tick=0;tick<8;tick++){await page.clock.fastForward(5000);await page.waitForFunction(()=>!syncPromise&&!folderWatchPromise);}
 await expect(page.getByRole('heading',{name:'Renamed',exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'Second info',exact:true})).toBeVisible();
 await expect(page.locator('.card').filter({has:page.getByRole('heading',{name:'Renamed',exact:true})}).locator('.cover img')).toHaveAttribute('src',await peer.evaluate(()=>window.sharedImage));
 assert.equal(await page.evaluate(async()=>await(await(await root.getFileHandle('second.html.gameportal.json')).getFile()).text()),await peer.evaluate(()=>window.secondSettings));
 async function setPeerTags(tags){
   await peer.evaluate(async tags=>{
     await refresh();
     const game=games.find(item=>item.path==='first.html');
     await library.saveGameSettings(root,game,{...game,tags});
   },tags);
   await page.bringToFront();
   await page.evaluate(()=>syncLibrary());
 }
 await setPeerTags(['new','temporary']);
 await page.evaluate(async()=>{selectedTags.add('new');selectedTags.add('temporary');await render();});
 await expect(page.locator('.card')).toHaveCount(1);
 await expect(page.locator('#activeFilters')).toContainText('temporary');
 await setPeerTags(['new']);
 await expect(page.getByRole('heading',{name:'Renamed',exact:true})).toBeVisible();
 await expect(page.locator('#activeFilters')).not.toContainText('temporary');
 await expect(page.locator('#activeFilters')).toContainText('タグ：new');
 await expect(page.locator('.card')).toHaveCount(1);
 await page.locator('#clearFilters').click();
 await expect(page.locator('.card')).toHaveCount(2);
 const unchanged=await page.locator('.card').first().elementHandle();
 for(let cycle=0;cycle<3;cycle++){await page.evaluate(()=>syncLibrary());assert.equal(await unchanged.evaluate(el=>el.isConnected),true,'repeated unchanged sync must retain the displayed card');}
 // Manual refresh and post-edit refresh should retain unchanged cards and images too.
 const retainedImage=await page.locator('.card').first().locator('img').elementHandle();
 for(let cycle=0;cycle<3;cycle++){await page.evaluate(()=>refresh());assert.equal(await unchanged.evaluate(el=>el.isConnected),true,'refresh must retain unchanged cards');assert.equal(await retainedImage.evaluate(el=>el.isConnected),true,'refresh must retain unchanged images');}
 // Routine folder checks must not briefly expose connection-progress controls.
 assert.equal(await page.evaluate(async()=>{const button=document.getElementById('cancelConnection'),descriptor=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'hidden');let shown=0;Object.defineProperty(button,'hidden',{configurable:true,get(){return descriptor.get.call(this);},set(value){if(value===false)shown++;descriptor.set.call(this,value);}});try{for(let cycle=0;cycle<20;cycle++)await checkSharedFolder();return shown;}finally{delete button.hidden;}}),0);
 // Changing one game retains every other card, image and keyboard focus.
 const secondCard=await page.locator('.card').filter({has:page.getByRole('heading',{name:'Second info',exact:true})}).elementHandle();
 await page.locator('.card').filter({has:page.getByRole('heading',{name:'Renamed',exact:true})}).locator('.game-title-link').focus();
 await peer.evaluate(async()=>{await refresh();const game=games.find(game=>game.path==='second.html');await library.saveGameSettings(root,game,{...game,description:'Updated quietly'});window.secondSettings=await(await(await root.getFileHandle('second.html.gameportal.json')).getFile()).text();});
 await page.evaluate(()=>syncLibrary());assert.equal(await unchanged.evaluate(node=>node.isConnected),true);assert.equal(await unchanged.evaluate(node=>node.contains(document.activeElement)),true);assert.equal(await secondCard.evaluate(node=>node.isConnected),false);await expect(page.locator('.card').filter({has:page.getByRole('heading',{name:'Second info',exact:true})})).toContainText('Updated quietly');
 const manuallyChanged=await page.locator('.card').filter({has:page.getByRole('heading',{name:'Second info',exact:true})}).elementHandle();
 await peer.evaluate(async()=>{await refresh();const game=games.find(g=>g.path==='second.html');await library.saveGameSettings(root,game,{...game,description:'Updated manually'});window.secondSettings=await(await(await root.getFileHandle('second.html.gameportal.json')).getFile()).text();});
 await page.evaluate(()=>refresh());assert.equal(await unchanged.evaluate(node=>node.isConnected),true);assert.equal(await retainedImage.evaluate(node=>node.isConnected),true);assert.equal(await manuallyChanged.evaluate(node=>node.isConnected),false);await expect(page.locator('.card').filter({has:page.getByRole('heading',{name:'Second info',exact:true})})).toContainText('Updated manually');
 // No background reads while settings, work, saves or confirmation receipts exist.
 await page.evaluate(()=>{window.guardedOriginalScan=library.scan;window.guardedScans=0;library.scan=async(...args)=>{window.guardedScans++;return window.guardedOriginalScan(...args);};});
 await page.locator('#settingsButton').click();await page.clock.fastForward(200000);assert.equal(await page.evaluate(()=>window.guardedScans),0);await page.locator('#settings [data-close]').click();
 for(const flag of ['busy','pendingSave','flushing','settingsReceipts']){
  await page.evaluate(flag=>{window.guardBefore={busy,pendingSave,flushing,settingsReceipts};if(flag==='busy')busy=true;else if(flag==='pendingSave')pendingSave={};else if(flag==='flushing')flushing=Promise.resolve(true);else settingsReceipts=[{}];},flag);
  await page.clock.fastForward(200000);assert.equal(await page.evaluate(()=>window.guardedScans),0);
  await page.evaluate(()=>{({busy,pendingSave,flushing,settingsReceipts}=window.guardBefore);noteHomeActivity();});
 }
 await page.evaluate(()=>library.scan=window.guardedOriginalScan);
 // Resumed input aborts an idle refresh without pausing the folder connection.
 await page.evaluate(()=>{window.idleOriginalScan=library.scan;library.scan=async(...args)=>{const signal=args[2]?.signal;window.idleStarted=true;await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{window.idleAborted=true;reject(signal.reason);},{once:true}));return idleOriginalScan(...args);};lastHomeActivity=performance.now()-181000;lastHomeSync=performance.now()-181000;void syncWhenHomeIdle();});await page.waitForFunction(()=>window.idleStarted);await page.locator('body').dispatchEvent('pointermove');await page.waitForFunction(()=>!syncPromise);assert.equal(await page.evaluate(()=>window.idleAborted&&!syncPaused),true);await page.evaluate(()=>library.scan=window.idleOriginalScan);
 // Starting a game cancels a background scan rather than waiting for every game.
 await page.evaluate(()=>{window.priorityScan=library.scan;library.scan=async(...args)=>{const signal=args[2]?.signal;if(signal){window.priorityScanStarted=true;await new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>{window.priorityScanCancelled=true;reject(signal.reason);},{once:true});});}return priorityScan(...args);};void syncLibrary();});await page.waitForFunction(()=>window.priorityScanStarted);
 await page.locator('.card').filter({has:page.getByRole('heading',{name:'Renamed',exact:true})}).locator('.game-title-link').click();await page.waitForFunction(()=>!busy);await expect(page.frameLocator('#frame').getByRole('heading',{name:'First',exact:true})).toBeVisible();assert.equal(await page.evaluate(()=>window.priorityScanCancelled),true);assert.equal(await page.evaluate(()=>syncPaused),false);assert.equal(await page.evaluate(()=>syncPromise),null);
 await page.evaluate(()=>{library.scan=async(...args)=>{window.playIdleScan=true;return window.priorityScan(...args);};});await page.clock.fastForward(200000);assert.equal(await page.evaluate(()=>!!window.playIdleScan),false);
 await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);await page.evaluate(()=>library.scan=window.priorityScan);await page.evaluate(()=>syncLibrary());assert.equal(await page.evaluate(()=>syncPaused),false);
 await page.evaluate(()=>{FileSystemFileHandle.prototype.createWritable=window.originalWrite;window.readOnlySync=false;});
 await peer.evaluate(async()=>{await library.writeFile(root,'pending/.gameportal-uploading','pending');await library.writeFile(root,'pending/index.html','<h1>Pending</h1>');});await page.bringToFront();await page.evaluate(()=>syncLibrary());await expect(page.getByRole('heading',{name:'pending',exact:true})).toHaveCount(0);
 await peer.evaluate(async()=>{await(await root.getDirectoryHandle('pending')).removeEntry('.gameportal-uploading');});await page.evaluate(()=>syncLibrary());await expect(page.getByRole('heading',{name:'pending',exact:true})).toBeVisible();await page.locator('#search').fill('new');
 await page.waitForFunction(()=>!busy&&!closingPlayer);await page.locator('.card').filter({has:page.getByRole('heading',{name:'Renamed',exact:true})}).locator('.game-title-link').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#player')).toBeVisible();await expect(page.locator('#playerDescription')).toHaveText('Shared overview');await expect(page.locator('#playerInstructions')).toHaveText('Shared controls');await expect(page.locator('#playerEnvironment')).toHaveText('作成ツール：Shared engine');await expect(page.locator('#playerTags')).toHaveText('new');await page.locator('#editPlaying').click();await page.locator('#editTitle').fill('Unsaved draft');
 await peer.evaluate(async()=>{await refresh();const game=games.find(g=>g.path==='first.html');await library.saveGameSettings(root,game,{...game,thumbnail:null,title:'Changed elsewhere',tags:['elsewhere']});});await page.bringToFront();await page.clock.fastForward(200000);await page.evaluate(()=>syncLibrary());await expect(page.locator('#editTitle')).toHaveValue('Unsaved draft');
 page.once('dialog',d=>d.accept());await page.locator('#cancelEdit').click();await page.evaluate(()=>syncLibrary());await expect(page.locator('#playerTitle')).toHaveText('Changed elsewhere');assert.equal(await page.evaluate(async()=>await(await(await root.getFileHandle('second.html.gameportal.json')).getFile()).text()),await peer.evaluate(()=>window.secondSettings));await page.locator('#closePlayer').click();
 await expect(page.locator('#player')).toBeHidden();
 await expect(page.locator('#search')).toHaveValue('new');await page.locator('#search').fill('');
 // One unreadable metadata file must not publish a partial list or change IDs.
 await page.evaluate(()=>{window.normalGetFile=FileSystemFileHandle.prototype.getFile;FileSystemFileHandle.prototype.getFile=function(...args){if(this.name==='first.html.gameportal.json')throw new DOMException('Disconnected','NetworkError');return normalGetFile.apply(this,args);};});
 await page.evaluate(()=>syncLibrary());await expect(page.locator('#syncStatus')).toContainText('自動で再開');assert.equal(await page.evaluate(()=>!!folderRecovery),true);await expect(page.locator('#postButton')).toBeDisabled();await expect(page.getByRole('heading',{name:'Changed elsewhere',exact:true})).toBeVisible();
 await page.evaluate(async()=>{FileSystemFileHandle.prototype.getFile=normalGetFile;folderRecovery.next=0;await recoverFolderConnection();});
 await expect(page.locator('#postButton')).toBeEnabled();assert.equal(await page.evaluate(()=>localLibrary),id);
 // Permission prompts do not run on startup; reconnect requires a user click.
 await page.evaluate(()=>localStorage.setItem('test-permission','prompt'));await page.reload();await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await expect(page.locator('#folderName')).toHaveText('未選択');await page.locator('#settingsButton').click();await expect(page.locator('#reconnect')).toBeVisible();await mkdir('offline-release/ui-checks',{recursive:true});await page.screenshot({path:'offline-release/ui-checks/shared-folder-settings.png',fullPage:true});await page.locator('#reconnect').click();await expect(page.locator('#folderName')).toHaveText('shared');
 // A replacement during a manual scan must pause operations just like a
 // replacement detected by a periodic scan. The first identity read still succeeds.
 await page.evaluate(()=>{
  window.realScan=library.scan;
  library.scan=async(folder,meta,options)=>{
   const result=await realScan(folder,meta,options);
   await library.writeFile(folder,'.gameportal/library-id.json',JSON.stringify({schema:1,id:'b'.repeat(32)}));
   return result;
  };
 });
 await page.locator('#refresh').click();await page.waitForFunction(()=>!busy);
 await expect(page.locator('#postButton')).toBeDisabled();
 await expect(page.locator('#syncStatus')).toContainText('IDが変わりました');
 assert.equal(await page.evaluate(()=>localLibrary),id);
 await expect(page.getByRole('heading',{name:'Changed elsewhere',exact:true})).toBeVisible();
 await page.evaluate(async()=>{library.scan=realScan;await library.writeFile(root,'.gameportal/library-id.json',JSON.stringify({schema:1,id:localLibrary}));});
 await page.locator('#refresh').click();await expect(page.locator('#postButton')).toBeEnabled();
 // ID replacement must block editing without overwriting the current list or save scope.
 await page.evaluate(async()=>{window.oldId=localLibrary;await library.writeFile(root,'.gameportal/library-id.json',JSON.stringify({schema:1,id:'a'.repeat(32)}));});await page.evaluate(()=>syncLibrary());await expect(page.locator('#syncStatus')).toContainText('IDが変わりました');assert.equal(await page.evaluate(()=>localLibrary),id);await expect(page.locator('#postButton')).toBeDisabled();await page.locator('.game-title-link').first().click();await page.waitForFunction(()=>!busy);await expect(page.locator('#frame')).toBeHidden();assert.equal(await page.evaluate(()=>activePlay),null);await expect(page.locator('#playerStatus')).toContainText('接続');await page.locator('#closePlayer').click();
 await page.evaluate(async()=>{await library.writeFile(root,'.gameportal/library-id.json',JSON.stringify({schema:1,id:window.oldId}));});await page.locator('#refresh').click();
 await page.locator('#settingsButton').click();await page.locator('#folderMemoryDetails summary').click();await page.locator('#forgetFolder').click();assert.equal(await page.evaluate(()=>localState.cacheHandle()),undefined);assert.deepEqual(await page.evaluate(()=>localState.loadLocalSave(localLibrary,games.find(g=>g.path==='first.html').id)),{level:'keep'});await page.locator('#settings [data-close]').click();await page.reload();await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await expect(page.locator('#folderName')).toHaveText('未選択');assert.deepEqual(errors,[]);
 console.log('Shared folder UI passed: persistent handle/reload, timer reflects peer edits and posts, read-only sync, unchanged cards, edit deferral, disconnect/recovery, permission reconnect, ID mismatch and forget without deleting saves. Physical NAS remains untested.');
}catch(error){for(const page of browser.pages())console.error('Sync failure state:',await page.evaluate(()=>({playerOpen:document.querySelector('#player')?.open,syncPaused,autoPaused:automaticConnectionPaused,nextCatalogSync,now:performance.now(),activity:lastHomeActivity,watch:!!folderWatchPromise,recovery:!!folderRecovery,scan:!!syncPromise,busy,editingEnabled,closingPlayer,status:document.querySelector('#status')?.textContent,clicks:window.syncClickTrace?.slice(-8),issues:[...sharedSaveIssues.values()].map(x=>({error:x.error,result:x.result?.state,reason:x.result?.reason})),pending:!!pendingSave,revision:playRevision})).catch(()=>null));throw error;}finally{await browser.close();await rm(profile,{recursive:true,force:true});await new Promise(r=>server.close(r));}
