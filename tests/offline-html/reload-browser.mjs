import {chromium,expect} from '@playwright/test';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {packageWebFiles} from '../../assets/zip-upload.js';
const pyxelApp=await packageWebFiles([new File(['main.py'],'app/.pyxapp_startup_script'),new File(['import pyxel\nfrom js import document\npyxel.init(32,32)\ndocument.body.dataset.started="yes"\npyxel.run(lambda:None,lambda:pyxel.cls(3))\n'],'app/main.py')]);
const pyxelBytes=[...new Uint8Array(await pyxelApp.arrayBuffer())];
const files={creator:await readFile('GAME-PORTAL.html'),player:await readFile('GAME-PORTAL-PLAY.html')};
const server=createServer((q,r)=>{r.setHeader('Content-Type','text/html');r.end(files[q.url==='/player'?'player':'creator']);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=await mkdtemp(join(tmpdir(),'portal-reload-'));
const context=await chromium.launchPersistentContext(profile,{headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
try{
 await context.addInitScript(()=>{if(top!==window)return;FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';localStorage.setItem('game-portal.remember-folder','false');});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 for(const edition of ['creator','player']){
  await page.goto('http://127.0.0.1:'+server.address().port+'/'+edition);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});
  await page.evaluate(async edition=>{window.fixtureRoot=await(await navigator.storage.getDirectory()).getDirectoryHandle('reload',{create:true});if(edition==='creator')await library.ensureLibraryId(fixtureRoot);window.fixtureSource=title=>'<h1>'+title+'</h1><output></output><script>document.querySelector("output").textContent=localStorage.score||"none";document.body.dataset.boot=String(Math.random());</script>';const handle=await fixtureRoot.getFileHandle('Game.html',{create:true}),writer=await handle.createWritable();await writer.write(fixtureSource('Original'));await writer.close();window.showDirectoryPicker=async()=>fixtureRoot;},edition);
  await page.locator('#setupFolder').click();await page.waitForFunction(()=>!busy);
  await page.locator('#settingsButton').click();
  await page.evaluate(()=>reportError(new Error('DO_NOT_EXPORT private-folder')));
  await page.locator('#recentFailures > summary').click();
  await expect(page.locator('#failureCount')).toHaveText('1件');
  await page.locator('#failureList > details > summary').first().click();
  await expect(page.locator('#failureList')).toContainText('DO_NOT_EXPORT');
  await expect(page.locator('#failureList')).toContainText('対処方法');
  const download=page.waitForEvent('download');await page.locator('#exportDiagnostics').click();
  const report=await readFile(await (await download).path(),'utf8');assert(!report.includes('DO_NOT_EXPORT'));assert.equal(JSON.parse(report).errors.length,1);
  await page.evaluate(()=>{for(let i=0;i<34;i++)recordFailure(new Error('failure-'+i));});
  await expect(page.locator('#failureList > details')).toHaveCount(30);
  await expect(page.locator('#failureList > details').first()).toContainText('failure-33');
  await page.locator('#clearFailures').click();
  await expect(page.locator('#failureCount')).toHaveText('0件');
  const diagnostics=await page.evaluate(async()=>{
    const first=numberedMessage(new Error('first-failure'));
    document.querySelector('#playerStatus').textContent=first;
    document.querySelector('#attachmentStatus').textContent=numberedMessage(new Error('second-failure'));
    await Promise.resolve();
    return [document.querySelector('#failureList').textContent.includes('記録されたエラーはありません。'),
      document.querySelector('#playerStatus + .failure-details')?.textContent.includes('second-failure'),
      document.querySelector('#playerStatus + .failure-details')?.textContent.includes('first-failure')];
  });
  assert.deepEqual(diagnostics,[false,false,true]);
  await page.locator('#clearFailures').click();
  await expect(page.locator('#settings [data-dialog-status] + .failure-details')).toHaveCount(0);
  await page.evaluate(()=>{document.querySelector('#playerStatus').textContent='';document.querySelector('#attachmentStatus').textContent='';});
  await page.keyboard.press('Escape');await page.locator('#search').fill('Game');await expect(page.locator('#activeFilters')).toContainText('キーワード：Game');await expect(page.locator('#games article')).toHaveCount(1);if(edition==='player')await page.locator('#filterDetails summary').click();
  await page.locator('#randomGame').click();
  if(edition==='player'){
    await expect(page.locator('#focusPlay')).toBeHidden();
    await expect(page.locator('#player')).not.toHaveClass(/wide-play/);
    await expect(page.locator('#fullscreen')).toBeVisible();
  }
  const body=page.frameLocator('#frame').locator('body'),reload=page.getByRole('button',{name:'ゲームを再起動',exact:true});await expect(body.locator('h1')).toHaveText('Original');await expect(reload).toBeEnabled();
  assert.equal(await reload.evaluate(b=>b.previousElementSibling.id),'fullscreen');await expect(page.locator('#frame')).toHaveCSS('opacity','1');
  await expect(page.locator('#frame')).toHaveCSS('pointer-events','auto');
  const firstBoot=await body.getAttribute('data-boot');
  await body.evaluate(body=>document.addEventListener('keydown',event=>body.dataset.lastKey=event.key));
  await page.waitForFunction(()=>gameLoading===null);
  await page.keyboard.press('ArrowDown');
  await expect(body).toHaveAttribute('data-last-key','ArrowDown');
  await page.locator('#fullscreen').click();
  await page.waitForFunction(()=>document.fullscreenElement===document.querySelector('#gameViewport'));
  const originalSize=page.viewportSize();
  for(const [width,height] of [[1024,768],[1440,600]]){
    await page.setViewportSize({width,height});
    await expect.poll(()=>body.evaluate(()=>[innerWidth,innerHeight])).toEqual([Math.round(Math.min(width,height*16/9)),Math.round(Math.min(height,width*9/16))]);
  }
  await page.setViewportSize(originalSize);
  await page.keyboard.press('ArrowRight');
  await expect(body).toHaveAttribute('data-last-key','ArrowRight');
  await page.evaluate(()=>document.exitFullscreen());
  await page.locator('#playerMoreTools > summary').click();
  await page.locator('#playerHelpButton').click();
  // Check before the deferred dialog close event, without waiting for focus.
  await page.evaluate(()=>{
    window.helpFocus=[];
    new MutationObserver(()=>{
      if(!document.querySelector('#help').open) helpFocus.push(document.activeElement.id);
    }).observe(document.querySelector('#help'),{attributes:true,attributeFilter:['open']});
  });
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(()=>helpFocus),['frame']);
  await page.locator('#playerHelpButton').click();
  await page.locator('#help [data-close]').first().click();
  assert.deepEqual(await page.evaluate(()=>helpFocus),['frame','frame']);
  await expect(page.locator('#help')).toBeHidden();
  await expect(page.locator('#frame')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(body).toHaveAttribute('data-last-key','ArrowLeft');
  await page.locator('#playerMoreTools > summary').click();
  // A late initialization update must not disable the two priority controls.
  await page.evaluate(()=>{starting=true;writeControls();});await expect(reload).toBeEnabled();await expect(page.locator('#closePlayer')).toBeEnabled();await page.evaluate(()=>{starting=false;writeControls();});
  // Save failures must keep the running document and pending save intact.
  await page.evaluate(()=>{window.normalSave=localState.writeLocalSave;localState.writeLocalSave=async()=>{throw Error('Simulated full disk');};});
  await body.evaluate(()=>localStorage.score='keep');await page.waitForFunction(()=>activePlay?.latest?.score==='keep');
  await reload.click();await page.waitForFunction(()=>!busy);await expect(page.locator('#playerStatus')).toContainText('このPCへセーブできません');assert.equal(await body.getAttribute('data-boot'),firstBoot);assert.equal(await page.evaluate(()=>pendingSave.data.score),'keep');
  await page.evaluate(()=>localState.writeLocalSave=normalSave);
  // Re-read the changed game file, without reloading the launcher or losing saves.
  await page.evaluate(async()=>{const file=await fixtureRoot.getFileHandle('Game.html');const writer=await file.createWritable();await writer.write(fixtureSource('Updated'));await writer.close();window.launcherMarker=123;});
  await reload.click();await expect(body.locator('h1')).toHaveText('Updated');await expect(body.locator('output')).toHaveText('keep');await expect(reload).toBeEnabled();assert.notEqual(await body.getAttribute('data-boot'),firstBoot);assert.equal(await page.evaluate(()=>launcherMarker),123);
  // A new Reload interrupts an unresolved earlier refresh; late results stay stale.
  await page.evaluate(()=>{window.normalRefresh=refresh;window.refreshCalls=0;refresh=async options=>{if(++refreshCalls===1)await new Promise(resolve=>window.releaseRefresh=resolve);return normalRefresh(options);};window.beforePriorityFrame=document.getElementById('frame');});
  await reload.click();await page.waitForFunction(()=>!!window.releaseRefresh);await expect(reload).toBeEnabled();await expect(page.locator('#closePlayer')).toBeEnabled();
  await reload.click();await page.waitForFunction(()=>document.getElementById('frame')!==beforePriorityFrame&&document.getElementById('player').getAttribute('aria-busy')==='false');await expect(body.locator('output')).toHaveText('keep');assert.equal(await page.evaluate(()=>refreshCalls),2);const priorityBoot=await body.getAttribute('data-boot');
  await page.evaluate(()=>{refresh=normalRefresh;releaseRefresh();});await page.waitForFunction(()=>!busy&&!playerReloadWorker);assert.equal(await body.getAttribute('data-boot'),priorityBoot);
  // List overrides a queued Reload without waiting for an old filesystem read.
  await page.evaluate(()=>{window.releaseRefresh=null;refresh=async options=>{await new Promise(resolve=>window.releaseRefresh=resolve);return normalRefresh(options);};});
  await reload.click();await page.waitForFunction(()=>!!window.releaseRefresh);await page.evaluate(()=>{document.getElementById('reloadPlaying').click();document.getElementById('closePlayer').click();});await expect(page.locator('#player')).toBeHidden();await page.waitForFunction(()=>!busy&&!closingPlayer&&!playerReloadWorker);await page.evaluate(()=>{refresh=normalRefresh;releaseRefresh();});assert.equal(await page.evaluate(()=>activePlay),null);await expect(page.locator('#player')).toBeHidden();
  // Reload is also available during the initial game read, before an iframe exists.
  await page.evaluate(()=>{const game=games.find(game=>game.path==='Game.html'),handle=game.handle;game.handle={getFile:async()=>{await new Promise(resolve=>window.releaseEntry=resolve);return handle.getFile();}};});
  await page.locator('.game-title-link').filter({hasText:'Game'}).click();await page.waitForFunction(()=>!!window.releaseEntry);await expect(reload).toBeEnabled();await reload.click();await expect(body.locator('h1')).toHaveText('Updated');await page.waitForFunction(()=>!playerReloadWorker&&document.getElementById('player').getAttribute('aria-busy')==='false');const entryBoot=await body.getAttribute('data-boot');await page.evaluate(()=>releaseEntry());assert.equal(await body.getAttribute('data-boot'),entryBoot);
  // Latest intent wins while an actual local save is committing: Close then Reload.
  await page.locator('#playerMoreTools > summary').click();
  await page.evaluate(()=>{window.finishLocalSave=null;localState.writeLocalSave=async(...args)=>{await new Promise(resolve=>window.finishLocalSave=resolve);return normalSave(...args);};});
  await body.evaluate(()=>localStorage.score='priority');await page.waitForFunction(()=>!!window.finishLocalSave);const saveBoot=await body.getAttribute('data-boot');await page.locator('#closePlayer').click();await reload.click();await expect(page.locator('#closePlayer')).toBeEnabled();await page.locator('#exportSave').click();assert.equal(await page.evaluate(()=>busy),false,'a lower-priority export must not start ahead of the requested reload');assert.equal(await body.getAttribute('data-boot'),saveBoot);await expect(page.locator('#player')).toBeVisible();
  await page.evaluate(()=>{localState.writeLocalSave=normalSave;finishLocalSave();});await expect(body.locator('output')).toHaveText('priority');await page.waitForFunction(()=>!playerReloadWorker&&!closingPlayer);await expect(page.locator('#player')).toBeVisible();
  // Reload then Close retains the save and does not reopen after the write finishes.
  await page.evaluate(()=>{window.finishLocalSave=null;localState.writeLocalSave=async(...args)=>{await new Promise(resolve=>window.finishLocalSave=resolve);return normalSave(...args);};});
  await body.evaluate(()=>localStorage.score='last-close');await page.waitForFunction(()=>!!window.finishLocalSave);await reload.click();await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeVisible();await page.evaluate(()=>{localState.writeLocalSave=normalSave;finishLocalSave();});await expect(page.locator('#player')).toBeHidden();await page.waitForFunction(()=>!playerReloadWorker&&!closingPlayer&&!busy);
  // A started shared-save commit keeps its play lock; List still cancels the queued restart.
  await page.evaluate(()=>{window.normalSharedSave=sharedSaves.syncSave;window.finishSharedCommit=null;let first=true;sharedSaves.syncSave=async(...args)=>{if(first){first=false;await new Promise(resolve=>window.finishSharedCommit=resolve);return {state:'local'};}return normalSharedSave(...args);};});
  await page.locator('.game-title-link').filter({hasText:'Game'}).click();await page.waitForFunction(()=>!!window.finishSharedCommit);await reload.click();assert.equal(await page.evaluate(()=>busy),true);assert.equal(await page.evaluate(async()=>{try{const release=await localState.acquirePlaySession(localLibrary,openedGame.id);release();return false;}catch{return true;}}),true);
  await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();assert.equal(await page.evaluate(()=>busy),true);await page.evaluate(()=>{sharedSaves.syncSave=normalSharedSave;finishSharedCommit();});await page.waitForFunction(()=>!busy&&!playerReloadWorker&&!closingPlayer);await expect(page.locator('#player')).toBeHidden();
  await page.locator('.game-title-link').filter({hasText:'Game'}).click();await expect(body.locator('output')).toHaveText('last-close');
  await expect(page.locator('#playerMoreTools')).not.toHaveAttribute('open','');
  if(edition==='player'){
    await expect(page.locator('#restartOptions')).toBeHidden();
    await expect(page.locator('#playSaveStatus')).toBeHidden();
    await expect(page.locator('#playerUsage')).toBeHidden();
    await expect(page.locator('#playAttachments')).toBeHidden();
    await expect(reload).not.toHaveAttribute('aria-describedby','restartSaveHint');
    await reload.click();await page.waitForFunction(()=>!playerReloadWorker);
    await expect(body.locator('output')).toHaveText('last-close');
    await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);
  }else{
  await expect(page.locator('#restartSaveHint')).toBeVisible();
  await page.getByRole('button',{name:'セーブなしで最初から',exact:true}).click();
  await expect(body.locator('output')).toHaveText('none');await expect(page.locator('#temporaryPlayNotice')).toBeVisible();
  await body.evaluate(()=>localStorage.score='discard');await reload.click();await expect(body.locator('output')).toHaveText('none');await page.waitForFunction(()=>!playerReloadWorker);
  await page.locator('#playerMoreTools > summary').click();await expect(page.locator('#saveTools')).toBeHidden();
  await expect(page.locator('#restartSaveHint')).toBeHidden();
  await page.getByRole('button',{name:'保存済みの進行に戻る',exact:true}).click();
  await expect(body.locator('output')).toHaveText('last-close');await expect(page.locator('#temporaryPlayNotice')).toBeHidden();await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);
  }
  // Hold a save in the frame until its checkpoint response. Teardown without
  // confirmation would discard a save while the parent has nothing queued.
  await page.locator('.game-title-link').filter({hasText:'Game'}).click();
  await expect(body.locator('output')).toHaveText('last-close');
  const expectedSave = 'queued-' + edition;
  await body.evaluate((_, score) => {
    const send = MessagePort.prototype.postMessage;
    let queued;
    MessagePort.prototype.postMessage = function(message,...args) {
      if (message?.type === 'save' && message.data?.score === score) {
        queued = structuredClone(message);
        return;
      }
      if (message?.type === 'save-checkpoint-ack' && queued) {
        send.call(this,queued);
        queued = undefined;
      }
      return send.call(this,message,...args);
    };
    localStorage.score=score;
  },expectedSave);
  assert.equal(await page.evaluate(()=>pendingSave),null);
  await reload.click();
  await expect(body.locator('output')).toHaveText(expectedSave);
  await body.evaluate(()=>{
    const send = MessagePort.prototype.postMessage;
    window.restoreSavePort = () => { MessagePort.prototype.postMessage = send; };
    MessagePort.prototype.postMessage = function(message,...args) {
      if (message?.type !== 'save-checkpoint-ack') return send.call(this,message,...args);
    };
  });
  await page.locator('#closePlayer').click();
  await expect(page.locator('#playerStatus')).toContainText('最後のセーブを確認できません');
  await expect(page.locator('#forceClosePlayer')).toBeVisible();
  await expect(body.locator('output')).toHaveText(expectedSave);
  await body.evaluate(()=>restoreSavePort());
  await page.evaluate(()=>{
    const original=stopGame.waitForSaveMessages;
    window.checkpointAttempts=0;
    stopGame.waitForSaveMessages=()=>{
      if(++window.checkpointAttempts===1)return Promise.reject(new Error('checkpoint unavailable'));
      return original();
    };
  });
  const bootBeforeFailure=await body.getAttribute('data-boot');
  await reload.click();
  await page.waitForFunction(()=>window.checkpointAttempts && !playerReloadWorker && !playerRequest);
  assert.equal(await page.evaluate(()=>window.checkpointAttempts),1);
  await expect(body).toHaveAttribute('data-boot',bootBeforeFailure);
  await expect(page.locator('#playerStatus')).toContainText('最後のセーブを確認できません');
  await page.locator('#retryLocalSave').click();
  await expect(page.locator('#playSaveText')).toHaveText('このPCに保存済み');
  assert.equal(await page.evaluate(()=>window.checkpointAttempts),2);
  await page.locator('#closePlayer').click();
  await expect(page.locator('#player')).toBeHidden();
  await page.waitForFunction(()=>!closingPlayer);
  await page.locator('#search').fill('');await page.waitForTimeout(200);
  // Pyxel must obtain a fresh rendered document on repeated reloads, including fallback codecs.
  await context.addInitScript(()=>{Uint8Array.fromBase64=undefined;Uint8Array.prototype.toBase64=undefined;});
  await page.evaluate(async bytes=>{const handle=await fixtureRoot.getFileHandle('Tiny.pyxapp',{create:true}),writer=await handle.createWritable();await writer.write(new Uint8Array(bytes));await writer.close();await refresh();},pyxelBytes);
  await page.locator('.game-title-link').filter({hasText:'Tiny'}).click();
  for(let cycle=0;cycle<3;cycle++){
   const game=page.frameLocator('#frame');
   await expect(game.locator('#pyxel-prompt')).toBeVisible({timeout:90000});
   await expect(page.locator('#restartOptions')).toBeHidden();
   if(cycle===0)await game.locator('#canvas').click();
   else{
    const start=game.getByRole('button',{name:'ゲームを開始',exact:true});
    await expect(start).toHaveAttribute('tabindex','0');
    await game.locator('#canvas').focus();
    await page.keyboard.press('Tab');
    await expect(start).toBeFocused();
    await page.keyboard.press(cycle===1?'Enter':'Space');
   }
   await expect(game.locator('body')).toHaveAttribute('data-started','yes',{timeout:30000});await expect(reload).toBeEnabled();
   assert.equal(await page.locator('#frame').getAttribute('sandbox'),'allow-scripts allow-pointer-lock');
   if(cycle<2){await page.evaluate(()=>window.previousGameFrame=document.getElementById('frame'));await reload.click();await page.waitForFunction(()=>document.getElementById('frame')!==window.previousGameFrame);assert.equal(await page.evaluate(()=>previousGameFrame.isConnected),false);}
  }
  await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);
 }
 assert.deepEqual(errors,[]);console.log('Reload passed in Creator and Player: adjacent button, same-game fresh files, retained save, save-failure protection, no launcher reload, priority Reload/List during reads, latest-intent switching during local saves, shared-commit lock retention, close during restart and three real Pyxel starts per edition.');
}finally{await context.close();await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
