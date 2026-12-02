import {chromium,expect} from '@playwright/test';
import {readFile,mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createServer} from 'node:http';import {gzipSync} from 'node:zlib';import assert from 'node:assert/strict';
const creator=gzipSync(await readFile('offline-release/GAME-PORTAL.html')),player=gzipSync(await readFile('offline-release/GAME-PORTAL-PLAY.html'));
const server=createServer((q,r)=>{if(q.url==='/favicon.ico'){r.writeHead(204);r.end();return;}r.setHeader('Content-Type','text/html; charset=utf-8');r.setHeader('Content-Encoding','gzip');r.end(q.url.includes('GAME-PORTAL-PLAY')?player:creator);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
// Folder persistence is a regular-profile feature; use the same context type
// as the existing cache and Creator/Player sharing regressions.
const profile=await mkdtemp(join(tmpdir(),'portal-folder-memory-'));let context;
try{
 context=await chromium.launchPersistentContext(profile,{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,headless:true});const errors=[];context.setDefaultTimeout(15000);await context.addInitScript(()=>{if(window!==top||!window.FileSystemDirectoryHandle)return;FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';});
 const origin='http://127.0.0.1:'+server.address().port,path='/HTML/'+encodeURIComponent('クリエイター用')+'/GAME-PORTAL.html',playPath='/HTML/'+encodeURIComponent('プレイ用')+'/GAME-PORTAL-PLAY.html';
 const page=await context.newPage();page.on('crash',()=>console.log('::error title=Folder recovery::Renderer crashed'));page.on('pageerror',e=>errors.push(e.message));await page.goto(origin+path);const ready=async()=>expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await ready();
 await page.evaluate(async()=>{const opfs=await navigator.storage.getDirectory();for(const name of ['Alpha','Beta']){const dir=await opfs.getDirectoryHandle(name,{create:true});await library.ensureLibraryId(dir);await library.writeFile(dir,'Game.html','<h1>'+name+'</h1>');}});
 const choose=async name=>{await page.bringToFront();await page.evaluate(name=>{window.showDirectoryPicker=async()=>await(await navigator.storage.getDirectory()).getDirectoryHandle(name);},name);await page.locator('#settingsButton').click();await page.locator('#chooseFolder').click();try{await page.waitForFunction(()=>!busy,null,{timeout:15000});}catch(cause){const state=await page.evaluate(()=>({busy,status:document.querySelector('#status').textContent,blocked:folderMemoryBlocked})).catch(()=>null);throw new Error('Folder selection stalled '+name+': '+JSON.stringify(state)+' / errors: '+errors.join('; ')+' / cause: '+String(cause?.message||cause).slice(-1800),{cause});}await expect(page.locator('#folderName')).toHaveText(name);};
 await choose('Alpha');await choose('Beta');await choose('Alpha');const alphaId=await page.evaluate(()=>localLibrary);await page.evaluate(()=>localState.writeLocalSave(localLibrary,'d'.repeat(32),{keep:'saved progress'}));

 const result=await page.evaluate(async()=>{
   const originalRoot=root,oldId=localLibrary,opfs=await navigator.storage.getDirectory();
   const beta=await opfs.getDirectoryHandle('Beta'),marker='.gameportal/library-id.json';
   const betaId=await library.loadLibraryId(beta),flush=flushSave;
   let code;
   try{
     flushSave=async()=>{
       await library.writeFile(beta,marker,JSON.stringify({schema:1,id:'c'.repeat(32)}));
       return true;
     };
     await connect(beta,false,true,false,null,{expectedLibrary:betaId,readOnlySelection:true});
   }catch(error){code=errorTools.describeError(error).code;}
   finally{flushSave=flush;await library.writeFile(beta,marker,JSON.stringify({schema:1,id:betaId}));}
   return {code,same:root===originalRoot&&localLibrary===oldId,active:document.querySelector('#folderName').textContent,paused:syncPaused};
 });
 assert.deepEqual(result,{code:'LIBRARY_ID_CHANGED',same:true,active:'Alpha',paused:false});
 console.log('PASS: changed target at final adoption refused; original folder remains connected.');
 // Abort asynchronously before publishing a handle, without serializing a
 // transient token into an intentionally aborted native write. Only the old
 // DB fails; recovery still serializes and restores the real handle.
 await page.evaluate(()=>{window.normalPut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(value,key){const tx=this.transaction;if(tx.db.name==='game-portal-offline-folder-v1'&&value?.handle){const request=this.get('__folder-memory-fault__');request.addEventListener('success',()=>{Object.defineProperty(tx,'error',{value:new DOMException('Failed to write blobs.','UnknownError')});try{tx.abort();}catch{}},{once:true});return request;}return normalPut.apply(this,arguments);};});
 await choose('Beta');assert.equal(await page.evaluate(()=>folderMemoryBlocked),false);assert.equal(await page.evaluate(()=>automaticConnectionPaused),false);assert.equal(await page.evaluate(async()=>(await localState.cacheHandle(null,true,folderScope)).handle.name),'Beta');
 assert.equal(await page.evaluate(async()=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('game-portal-offline-folder-v1');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});return new Promise((resolve,reject)=>{const tx=db.transaction('settings'),r=tx.objectStore('settings').get('folder');r.onsuccess=()=>resolve(r.result.handle.name);tx.onabort=()=>reject(tx.error);});}),'Alpha','the failed legacy transaction must roll back');
 await page.reload();await ready();await expect(page.locator('#folderName')).toHaveText('Beta');
 const peer=await context.newPage();peer.on('pageerror',e=>errors.push(e.message));await peer.goto(origin+playPath);await expect(peer.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await expect(peer.locator('#folderName')).toHaveText('Beta');await peer.evaluate(()=>window.showDirectoryPicker=async()=>root);await peer.locator('#settingsButton').click();await peer.locator('#chooseFolder').click();await peer.waitForFunction(()=>!busy);await peer.close();
 assert.deepEqual(await page.evaluate(id=>localState.loadLocalSave(id,'d'.repeat(32)),alphaId),{keep:'saved progress'});
 // Both stores fail for handles: retain only a safe selection-required marker,
 // keep the live folder usable, and never restore a stale selection on reload.
 await page.evaluate(()=>{window.normalPut=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(value,key){if(value?.handle||value?.record?.handle)throw new Error('Failed to write blobs.');return normalPut.apply(this,arguments);};});
 await choose('Alpha');assert.equal(await page.evaluate(()=>folderMemoryBlocked),true);assert.equal(await page.evaluate(()=>automaticConnectionPaused),false);await page.evaluate(()=>connect(root,false,true,false));assert.equal(await page.evaluate(()=>folderMemoryBlocked),true,'read-only reconnection must not forget a memory failure');await page.evaluate(()=>checkSharedFolder());await expect(page.locator('#folderName')).toHaveText('Alpha');
 await page.reload();await ready();await expect(page.locator('#folderName')).toHaveText('未選択');await page.locator('#settingsButton').click();await expect(page.locator('#folderMemoryStatus')).toBeVisible();await page.locator('#settings [data-close]').click();await expect(page.locator('#status')).toContainText('選び直してください');
 const blockedPeer=await context.newPage();await blockedPeer.goto(origin+playPath);await expect(blockedPeer.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await expect(blockedPeer.locator('#folderName')).toHaveText('未選択');await blockedPeer.close();
 await choose('Beta');
 // Retry must not reconnect, replace saves, or switch to a stale cached folder.
 await page.evaluate(()=>{window.normalCache=localState.cacheHandle;localState.cacheHandle=async(...args)=>{if(args[0])throw new DOMException('Cache temporarily unavailable','UnknownError');return normalCache(...args);};});await choose('Alpha');await page.locator('#settingsButton').click();await expect(page.locator('#retryFolderMemory')).toBeVisible();await page.evaluate(()=>localState.cacheHandle=normalCache);await page.locator('#retryFolderMemory').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#retryFolderMemory')).toBeHidden();await expect(page.locator('#folderName')).toHaveText('Alpha');await page.locator('#settings [data-close]').click();
 await page.reload();await ready();await expect(page.locator('#folderName')).toHaveText('Alpha');
 // Already-held grants are usable even if a new request is forbidden. Missing
 // grants require the browser picker, same-entry check and a readwrite grant.
 await page.locator('#settingsButton').click();await page.evaluate(()=>{window.realQuery=root.queryPermission;root.requestPermission=async()=>{throw new DOMException("Not allowed to request permissions in a third-party context.",'SecurityError');};});await page.locator('#enableEditing').check();await page.waitForFunction(()=>!busy);assert.equal(await page.evaluate(()=>editingEnabled),true);await page.locator('#enableEditing').uncheck();await page.waitForFunction(()=>!busy);
 await page.evaluate(()=>{root.queryPermission=async({mode})=>mode==='read'?'granted':'prompt';});await page.locator('#enableEditing').click();await page.waitForFunction(()=>!busy);assert.equal(await page.evaluate(()=>editingEnabled),false);await expect(page.locator('#allowFolderEditing')).toBeVisible();await expect(page.locator('#status')).not.toContainText('Chromeで直接');
 await page.evaluate(()=>{window.showDirectoryPicker=async options=>{window.writePickerMode=options.mode;window.writePickerGesture=navigator.userActivation.isActive;return (await navigator.storage.getDirectory()).getDirectoryHandle('Beta');};});await page.locator('#allowFolderEditing').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#status')).toContainText('同じ保存先');assert.equal(await page.evaluate(()=>editingEnabled),false);await expect(page.locator('#folderName')).toHaveText('Alpha');
 await page.evaluate(()=>{window.showDirectoryPicker=async()=>{throw new DOMException('Canceled','AbortError');};});await page.locator('#allowFolderEditing').click();await page.waitForFunction(()=>!busy);assert.equal(await page.evaluate(()=>editingEnabled),false);
 await page.evaluate(()=>{window.showDirectoryPicker=async options=>{window.writePickerMode=options.mode;window.writePickerGesture=navigator.userActivation.isActive;return (await navigator.storage.getDirectory()).getDirectoryHandle('Alpha');};});await page.locator('#allowFolderEditing').click();await page.waitForFunction(()=>!busy);assert.equal(await page.evaluate(()=>editingEnabled),true);assert.equal(await page.evaluate(()=>writePickerMode),'readwrite');assert.equal(await page.evaluate(()=>writePickerGesture),true);await expect(page.locator('#settings')).toBeHidden();
 await page.reload();await ready();await expect(page.locator('#folderName')).toHaveText('Alpha');assert.deepEqual(await page.evaluate(id=>localState.loadLocalSave(id,'d'.repeat(32)),alphaId),{keep:'saved progress'});
 await page.locator('#settingsButton').click();await page.locator('#folderMemoryDetails summary').click();await page.locator('#forgetFolder').click();await page.waitForFunction(()=>!busy);await page.reload();await ready();await expect(page.locator('#folderName')).toHaveText('未選択');assert.deepEqual(await page.evaluate(id=>localState.loadLocalSave(id,'d'.repeat(32)),alphaId),{keep:'saved progress'});
 assert.deepEqual(errors,[]);await context.close();console.log('Folder memory recovery passed: asynchronous blob-write failure, isolated storage/restart/Player handoff, metadata-only fallback, safe retry/forget, retained saves, third-party-context grants and same-folder write picker.');
}finally{await context?.close().catch(()=>{});await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});await new Promise(resolve=>server.close(resolve));}
