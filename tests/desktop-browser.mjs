import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,readdir,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium,expect} from '@playwright/test';
if(process.platform!=='win32'){console.log('Desktop WebView2 test requires Windows.');process.exit(0);}
const temp=await mkdtemp(join(tmpdir(),'portal-desktop-')),disk=join(temp,'standalone','ゲーム # +'),id='a'.repeat(32),exe=join(temp,'standalone','GAME-PORTAL.exe');
let profile=join(temp,'profile'),processHandle,browser,page;const desktopLogs=[];
async function start(initial){
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const ready=join(temp,'ready-'+port+'.json');processHandle=spawn(exe,['--profile',profile,'--debug-port',String(port),'--ready-file',ready,'--test-mode',...(initial?['--library',disk]:[])],{windowsHide:true,stdio:'pipe'});
 for(let n=0;n<250;n++){try{await readFile(ready);break;}catch{if(processHandle.exitCode!==null)throw Error('Desktop exited: '+processHandle.exitCode);if(n===249)throw Error('Desktop did not become ready');await delay(100);}}
 browser=await chromium.connectOverCDP('http://127.0.0.1:'+port);for(let n=0;n<150;n++){page=browser.contexts()[0]?.pages().find(p=>p.url().includes('gameportal.desktop.invalid'));if(page)break;await delay(100);}assert(page,'Desktop page');page.on('console',m=>{if(m.type()==='error')desktopLogs.push(m.text().replace(/root=[a-f0-9]+/g,'root=[redacted]'));});page.on('requestfailed',r=>desktopLogs.push(r.url().split('?')[0]+' '+r.failure()?.errorText));await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:20000});
}
async function close({waitForSave=true}={}){
 if(waitForSave)await page.waitForFunction(()=>!busy&&!syncPromise&&!pendingSave&&!flushing);
 await page.evaluate(()=>chrome.webview.postMessage({id:2147483646,op:'closeWindow'}));
 const deadline=Date.now()+15000;while(processHandle.exitCode===null&&Date.now()<deadline)await delay(100);assert.notEqual(processHandle.exitCode,null,'Desktop closes after saves');await browser.close().catch(()=>{});browser=null;processHandle=null;
}
try{
 await mkdir(join(temp,'standalone'));await copyFile(resolve(process.env.PORTAL_DESKTOP_EXE||'GAME-PORTAL.exe'),exe);assert.deepEqual(await readdir(join(temp,'standalone')),['GAME-PORTAL.exe']);
 await mkdir(join(disk,'.gameportal'),{recursive:true});await writeFile(join(disk,'.gameportal','library-id.json'),JSON.stringify({schema:1,id}));await writeFile(join(disk,'game.html'),'<!doctype html><h1>Desktop play</h1><script>localStorage.setItem("desktop-save","retained");localStorage.propertySave=42;</script>');
 const metadataTemporary=join(disk,'game.html.gameportal.json~RFb5be5.TMP');await writeFile(metadataTemporary,'NAS replacement leftover');
 await start(false);
 await page.waitForFunction(()=>!busy&&!syncPromise);
 assert.equal(await page.evaluate(async()=>{
   const original=saveBeforeLeavingPlayer;
   try {
     saveBeforeLeavingPlayer=async()=>{interactionRevision++;return true;};
     return await window.desktopCanClose();
   } finally {saveBeforeLeavingPlayer=original;}
 }),false,'input during final save cancels exit');
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await expect(page.locator('.card')).toHaveCount(0);
 // CDP delivers actual on-disk directory files to WebView2, including native AdditionalObjects paths.
 const box=await page.locator('#emptyState').boundingBox(),cdp=await browser.contexts()[0].newCDPSession(page),point={x:box.x+box.width/2,y:box.y+box.height/2},data={items:[],files:[disk],dragOperationsMask:2};
 for(const type of ['dragEnter','dragOver','drop'])await cdp.send('Input.dispatchDragEvent',{type,...point,data});
 await expect(page.locator('.card')).toHaveCount(1);assert.equal(await page.evaluate(()=>root.nativeDesktop),true);assert.equal(await page.evaluate(()=>localLibrary),id);
 // Invalid capabilities must fail before touching a disconnected/corrupt library.
 const identityFile=join(disk,'.gameportal','library-id.json'),identityText=await readFile(identityFile,'utf8');assert.equal(await readFile(metadataTemporary,'utf8'),'NAS replacement leftover','listing must preserve inaccessible metadata leftovers');
 await writeFile(identityFile,'broken library record');
 try{const denied=await page.evaluate(async()=>{const r=await fetch('/io/read?root='+root.desktopToken+'&path=game.html',{headers:{'X-Game-Portal-Desktop':'invalid'}});return r.json();});assert.equal(denied.name,'NotAllowedError','unauthorized IO must not inspect library state');}
 finally{await writeFile(identityFile,identityText);}
 await page.locator('#settingsButton').click();await expect(page.locator('#folderDrop')).toBeVisible();
 const dropBox=await page.locator('#folderDrop').boundingBox(),dropPoint={x:dropBox.x+dropBox.width/2,y:dropBox.y+dropBox.height/2};for(const type of ['dragEnter','dragOver','drop'])await cdp.send('Input.dispatchDragEvent',{type,...dropPoint,data:{items:[],files:[join(disk,'game.html')],dragOperationsMask:2}});await expect(page.locator('#status')).toContainText('ファイルではなく');assert.equal(await page.evaluate(()=>localLibrary),id);
 await page.locator('#desktopFolderPath').fill('relative-path');await page.locator('#desktopConnectPath').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#status')).toContainText('フルパス');assert.equal(await page.evaluate(()=>localLibrary),id);
 await page.locator('#desktopFolderPath').fill('"'+disk+'"');await page.locator('#desktopFolderPath').press('Enter');await page.waitForFunction(()=>!busy);await expect(page.locator('.card')).toHaveCount(1);await expect(page.locator('#settings')).toBeHidden();
 await expect(page.locator('#appFull')).toHaveAttribute('aria-pressed','false');
 await page.click('#appFull');
 await expect(page.locator('#appFull')).toHaveText('全画面解除');
 await page.locator('.game-title-link').click();await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Desktop play');assert.equal(await page.frameLocator('#frame').locator('body').evaluate(()=> 'serviceWorker' in navigator),false,'unsupported service workers are feature-detected without relaxing the opaque sandbox');await page.waitForFunction(()=>activePlay?.latest?.['desktop-save']==='retained');
 await page.click('#player [data-screen-lock]');
 await page.evaluate(()=>{document.querySelector('#closePlayer').click();document.querySelector('#reloadPlaying').click();});
 await expect(page.locator('#player')).toBeVisible();
 await expect(page.locator('#player [data-screen-lock]')).toHaveText('ロック解除');
 await page.click('#player [data-screen-lock]');
 await page.evaluate(()=>{window.beforeReload=activePlay;});await page.locator('#reloadPlaying').click();await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Desktop play');await page.waitForFunction(()=>!busy&&activePlay!==window.beforeReload&&!gameLoading);assert.equal(await page.frameLocator('#frame').locator('body').evaluate(()=>localStorage.getItem('desktop-save')),'retained');await page.evaluate(()=>{window.normalPriorityRefresh=refresh;window.priorityRefreshCalls=0;refresh=async options=>{if(++priorityRefreshCalls===1)await new Promise(resolve=>window.releasePriorityRefresh=resolve);return normalPriorityRefresh(options);};window.beforePriority=activePlay;});await page.locator('#reloadPlaying').click();await page.waitForFunction(()=>!!window.releasePriorityRefresh);await expect(page.locator('#reloadPlaying')).toBeEnabled();await page.locator('#reloadPlaying').click();await page.waitForFunction(()=>!busy&&!gameLoading&&activePlay!==beforePriority&&!playerReloadWorker);assert.equal(await page.evaluate(()=>priorityRefreshCalls),2);await page.evaluate(()=>{refresh=normalPriorityRefresh;releasePriorityRefresh();});await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);
 await expect(page.locator('#appFull')).toHaveText('全画面解除');
 await page.click('#appFull');
 await expect(page.locator('#appFull')).toHaveText('アプリ全画面');assert.equal(await page.evaluate(async()=> (await localState.loadLocalSave(localLibrary,games[0].id))['desktop-save']),'retained');
 await page.locator('#settingsButton').click();await page.locator('#enableEditing').check();await page.waitForFunction(()=>!busy);await page.locator('#settings [data-close]').click();await page.locator('#postButton').click();await page.locator('#postFiles').setInputFiles({name:'new.html',mimeType:'text/html',buffer:Buffer.from('<h1>Native upload</h1>')});await expect(page.locator('#confirmPost')).toBeEnabled();await page.locator('#confirmPost').click();await expect(page.locator('#edit')).toBeVisible();await page.waitForFunction(()=>!busy);await page.locator('#editTitle').fill('Desktop added');await page.locator('#editEnvironment').fill('HTML / JavaScript');await page.locator('#saveGameSettings').click();await expect(page.locator('#edit')).toBeHidden();await page.waitForFunction(()=>!busy);await expect(page.locator('.card')).toHaveCount(2);
 const added=await page.evaluate(()=>games.find(g=>g.title==='Desktop added'));assert(added);const metadata=JSON.parse(await readFile(join(disk,...(added.path+'.gameportal.json').split('/')),'utf8'));assert.equal(metadata.title,'Desktop added');
 // Game sandboxes cannot use the top-level host messaging capability.
 await page.getByRole('link',{name:'Desktop added',exact:true}).click();await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Native upload');const child=page.frames().find(f=>f!==page.mainFrame());assert.equal(await child.evaluate(()=>{try{return typeof parent.desktopHost;}catch{return 'blocked';}}),'blocked');await child.evaluate(token=>{try{chrome.webview.postMessage({id:444,op:'remove',root:token,path:'game.html'});}catch{}},await page.evaluate(()=>root.desktopToken));await delay(200);assert((await readFile(join(disk,'game.html'),'utf8')).includes('Desktop play'));await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);
 // Closing before the debounce fires must still publish the last click.
 const reactionFile=await page.evaluate(async()=>{
   const game=games[0],id=localLibrary,key=reactionPrefix(id)+game.id;
   const actor=await reactionActor(id);
   // A damaged second game's local entry must not block the healthy one.
   localStorage.setItem(reactionPrefix(id)+games[1].id,'{');
   if(!addReaction({id,game,key,raw:null,counts:reactionCounts({schema:1,picks:[]})},'like'))throw Error('vote failed');
   return 'reactions-'+actor+'.json';
 });
 assert.deepEqual(errors,[]);await close();
 assert.equal(JSON.parse(await readFile(join(disk,'リアクション記録',reactionFile),'utf8')).records[0].counts.like,1);
 for(let n=0;n<3;n++){await start(false);await expect(page.locator('.card')).toHaveCount(2);assert.equal(await page.evaluate(()=>localLibrary),id);assert.equal(await page.evaluate(()=>editingEnabled),true);assert.equal(await page.evaluate(async()=> (await localState.loadLocalSave(localLibrary,games.find(g=>g.path==='game.html').id))['desktop-save']),'retained');await page.reload();await expect(page.locator('html')).toHaveAttribute('data-ready','true');await expect(page.locator('.card')).toHaveCount(2);await close();}
 const shared=JSON.parse(await readFile(join(temp,'standalone','GAME-PORTAL-CONNECTION.json'),'utf8'));assert.equal(shared.libraryId,id);assert.equal(shared.path,'ゲーム # +');assert(!JSON.stringify(shared).includes(temp));
 // Simulate an old edition killed after creating its directory lock.
 const legacyGate=join(temp,'standalone','.gameportal-connection.lock');await rm(legacyGate);await mkdir(legacyGate);
 await start(false);await page.locator('#settingsButton').click();page.once('dialog',dialog=>{assert.match(dialog.message(),/すべてのPC.*旧版/);return dialog.dismiss();});await page.locator('#desktopShareConnection').click();await page.waitForFunction(()=>!busy);assert((await readdir(join(temp,'standalone'))).includes('.gameportal-connection.lock'));assert.deepEqual(JSON.parse(await readFile(join(temp,'standalone','GAME-PORTAL-CONNECTION.json'),'utf8')),shared);
 let confirmations=0;const acceptRecovery=dialog=>{confirmations++;return dialog.accept();};page.on('dialog',acceptRecovery);await page.locator('#desktopShareConnection').click();await page.waitForFunction(()=>!busy);page.off('dialog',acceptRecovery);assert.equal(confirmations,2,'legacy unlock and shared destination each require confirmation');assert.equal((await readFile(legacyGate)).length,0,'recovery creates stable file lock');await page.locator('#settings [data-close]').click();await close();
 await start(false);await page.locator('#settingsButton').click();page.once('dialog',dialog=>dialog.accept());await page.locator('#desktopShareConnection').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#desktopSharedConnection')).toContainText('未設定のPC');await page.locator('#settings [data-close]').click();await close();
 await start(false);assert.equal(await page.evaluate(async()=>(await localState.loadLocalSave(localLibrary,games.find(g=>g.path==='game.html').id)).propertySave),'42','property-style saves survive real WebView2 restarts');
 await page.getByRole('link',{name:'game',exact:true}).click();
 const gameBody=page.frameLocator('#frame').locator('body');
 await expect(gameBody.locator('h1')).toHaveText('Desktop play');
 await page.waitForFunction(()=>!busy&&!pendingSave&&!flushing);
 await gameBody.evaluate(()=>{
  const send=MessagePort.prototype.postMessage;
  let pending;
  MessagePort.prototype.postMessage=function(message,...args){
   if(message?.type==='save'){pending=message;return;}
   if(message?.type==='save-checkpoint-ack'&&pending){
    send.call(this,pending);
    pending=null;
   }
   return send.call(this,message,...args);
  };
  localStorage.setItem('native-close-save','queued');
 });
 await close({waitForSave:false});
 await start(false);
 assert.equal(await page.evaluate(async()=>(await localState.loadLocalSave(localLibrary,games.find(g=>g.path==='game.html').id))['native-close-save']),'queued','native window close drains the last save message');
 await close();
 profile=join(temp,'other-pc-profile');await start(false);await expect(page.locator('.card')).toHaveCount(2);assert.equal(await page.evaluate(()=>localLibrary),id);assert.equal(await page.evaluate(()=>editingEnabled),true);assert.equal(await page.evaluate(async()=> (await localState.loadLocalSave(localLibrary,games.find(g=>g.path==='game.html').id))?.['desktop-save']),undefined,'personal save is not copied with a connection');await close();profile=join(temp,'profile');
 // Native games use the same identity/compatibility validation and their own working directory.
 const fixture=join(disk,'native-fixture');await mkdir(fixture);const source=join(temp,'fixture.cs');await writeFile(source,'using System.IO;using System.Threading;class Fixture{static void Main(){File.WriteAllText("started.txt",File.ReadAllText("support.dat"));Thread.Sleep(3000);}}');
 execFileSync(join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),['/nologo','/target:winexe','/out:'+join(fixture,'fixture.exe'),source],{stdio:'pipe'});await writeFile(join(fixture,'support.dat'),'desktop-native-working-directory');
 await start(false);await page.locator('#refresh').click();await page.waitForFunction(()=>!busy);await expect(page.locator('.card')).toHaveCount(3);await page.getByRole('link',{name:'native-fixture',exact:true}).click();const nativeLaunch=page.locator('.playerbar').getByRole('button',{name:'ゲームを起動',exact:true});await expect(nativeLaunch).toBeEnabled();await expect(page.locator('#nativeReason')).toBeHidden();await page.waitForFunction(()=>!busy);await expect(page.locator('#playerStatus')).toContainText('別ウィンドウで起動しました');
 await expect.poll(async()=>readFile(join(fixture,'started.txt'),'utf8').catch(()=>null)).toBe('desktop-native-working-directory');
 assert.match(await page.evaluate(async()=>{try{await nativeTools.launchNative(nativeBridge,localLibrary,games.find(g=>g.kind==='exe'));return 'unexpected';}catch(e){return e.message;}}),/起動中/);
 await delay(3200);await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);await close();
 console.log('Desktop WebView2 passed: standalone EXE, real folder drag/drop and quoted path connection, invalid path retains library, real Windows reads/writes, play/save, upload/edit, sandbox separation, three restart/reload cycles, native EXE working directory and duplicate-launch prevention.');
}catch(error){if(page)console.error('Desktop failure logs:',desktopLogs);if(page)console.error('Desktop failure state:',await page.evaluate(()=>({status:document.querySelector('#status')?.textContent,body:document.body.innerText.slice(0,1000),root:typeof root==='undefined'?null:root?.name})).catch(()=>null));throw error;}finally{await browser?.close().catch(()=>{});if(processHandle){processHandle.kill();await new Promise(r=>processHandle.exitCode!==null||processHandle.signalCode!==null?r():processHandle.once('exit',r));}await rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
