import {chromium,expect} from '@playwright/test';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
const html=await readFile('GAME-PORTAL.html'),server=createServer((q,r)=>r.end(html));await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=await mkdtemp(join(tmpdir(),'portal-cancel-'));let context;
try{
 context=await chromium.launchPersistentContext(profile,{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,headless:true});const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await context.addInitScript(()=>{if(window!==top)return;Object.defineProperty(navigator,'hardwareConcurrency',{get:()=>2});FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';});
 await page.clock.install();await page.goto('http://127.0.0.1:'+server.address().port);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});
 await page.evaluate(async()=>{
  const folder=await(await navigator.storage.getDirectory()).getDirectoryHandle('Library',{create:true});
  await library.writeFile(folder,'helper.js',"document.body.dataset.extra='loaded'");
  const customShell='<script src="helper.js"></script><!-- const buffer = projectDecodeBuffer; Scaffolding.JSZip.loadAsync(data); findFileInZip(\'project.json\'); getProjectData(); scaffolding.loadProject(data); -->';
  for(const title of ['First','Second']){
   await library.writeFile(folder,title+'.html','<h1>'+title+'</h1><button onclick="this.textContent=\'Played\'">Start</button>'+(title==='Second'?customShell:''));
  }
  window.showDirectoryPicker=async()=>folder;
 });await page.locator('#setupFolder').click();await page.waitForFunction(()=>!busy);
 const first=()=>page.locator('.game-title-link').filter({hasText:'First'}),second=()=>page.locator('.game-title-link').filter({hasText:'Second'});
 // Hold a real HTML entry while reporting a deterministic, partial byte count.
 await page.evaluate(()=>{
   const original=FileReader.prototype.readAsArrayBuffer;
   FileReader.prototype.readAsArrayBuffer=function(file){
     if(file.name!=='First.html')return original.call(this,file);
     FileReader.prototype.readAsArrayBuffer=original;
     window.reportHalf=()=>this.onprogress({lengthComputable:true,loaded:50,total:100});
     window.finishHtml=()=>original.call(this,file);
   };
 });
 await first().click();
 await page.waitForFunction(()=>!!window.reportHalf);
 const progress=page.locator('#loadStage progress');
 await expect(progress).toBeVisible();
 assert.equal(await progress.getAttribute('value'),null);
 await page.evaluate(()=>reportHalf());
 await expect(progress).toHaveAttribute('value','50');
 await expect(page.locator('#loadDetail')).toContainText('50%');
 await expect(page.locator('#fullscreen')).toBeDisabled();
 await page.evaluate(()=>{window.emptyExpand=0;document.querySelector('#gameViewport').requestFullscreen=async()=>{window.emptyExpand++;};});
 await page.keyboard.press('Alt+Enter');
 assert.equal(await page.evaluate(()=>window.emptyExpand),0);
 await page.evaluate(()=>finishHtml());
 await expect(page.locator('#fullscreen')).toBeEnabled();
 await expect(page.locator('#loadStage')).toBeHidden();
 await page.locator('#closePlayer').click();
 await page.waitForFunction(()=>!busy&&!playerRequest);
 // Exercise actual input inside each game and preserve the filtered list across repeated returns.
 for(const title of ['Second','First','Second']){
  const search=page.locator('#search');
  await search.fill(title);
  await page.clock.fastForward(500);
  const visibleTitles=page.locator('.game-title-link:visible');
  await expect(visibleTitles).toHaveCount(1);
  await expect(visibleTitles).toContainText(title);
  await visibleTitles.press('Enter');
  const game=page.frameLocator('#frame');
  await expect(game.locator('h1')).toHaveText(title);
  if(title==='Second')await expect(game.locator('body')).toHaveAttribute('data-extra','loaded');
  const start=game.getByRole('button',{name:'Start'});
  await start.click();
  await expect(game.getByRole('button',{name:'Played'})).toBeVisible();
  await page.locator('#closePlayer').click();
  await page.waitForFunction(()=>!closingPlayer&&!busy);
  await expect(page.locator('#player')).toBeHidden();
  await expect(search).toHaveValue(title);
  await expect(visibleTitles).toContainText(title);
 }
 await page.locator('#search').fill('');
 await page.clock.fastForward(500);
 await expect(page.locator('.game-title-link:visible')).toHaveCount(2);
 await page.evaluate(async()=>{window.firstGame=games.find(game=>game.path==='First.html');await localState.writeLocalSave(localLibrary,firstGame.id,{level:'keep'});});
 // Leaving during initial access checks must not open a late permission prompt.
 for(const stage of ['query','request','scan']){
  await page.evaluate(stage=>{
   const id=localLibrary,folder=root,scan=library.scan;
   localLibrary=null;
   window.prompts=0;window.resumeAccess=null;
   const wait=()=>new Promise(resolve=>{window.resumeAccess=resolve;});
   folder.queryPermission=async()=>stage==='scan'?'granted':stage==='query'?wait():'prompt';
   folder.requestPermission=async()=>{window.prompts++;return stage==='request'?wait():'denied';};
   if(stage==='scan')library.scan=wait;
   window.restoreAccess=()=>{
    localLibrary=id;delete folder.queryPermission;delete folder.requestPermission;library.scan=scan;
    window.resumeAccess(stage==='scan'?[]:'prompt');
   };
  },stage);
  await first().click();
  await page.waitForFunction(()=>!!window.resumeAccess);
  await page.locator('#closePlayer').click();
  await expect(page.locator('#player')).toBeHidden();
  await page.waitForFunction(()=>!busy&&!closingPlayer,null,{timeout:4000});
  await page.evaluate(()=>window.restoreAccess());
  assert.equal(await page.evaluate(()=>window.prompts),stage==='request'?1:0);
  await page.locator('.game-title-link').filter({hasText:'Second'}).click();
  await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Second');
  await page.locator('#closePlayer').click();
  await expect(page.locator('#player')).toBeHidden();
 }
 // A delayed browser lock grant must never resurrect an abandoned launch.
 for(const intent of ['list','reload','reload-list','timeout']){
  const heading=page.frameLocator('#frame').locator('h1');
  if(intent==='reload-list'){
   await first().click();
   await expect(heading).toHaveText('First');
  }
  await page.evaluate(()=>{
   const original=localState.acquirePlaySession;
   window.grantDelayed=null;window.releasedDelayed=0;
   localState.acquirePlaySession=()=>{
    localState.acquirePlaySession=original;
    return new Promise(resolve=>{window.grantDelayed=()=>resolve(()=>{window.releasedDelayed++;});});
   };
  });
  await (intent==='reload-list'?page.locator('#reloadPlaying'):first()).click();
  await page.waitForFunction(()=>!!window.grantDelayed);
  const back=intent.endsWith('list');
  if(back){
   await page.locator('#closePlayer').click();
   await expect(page.locator('#player')).toBeHidden();
   await page.waitForFunction(()=>!busy&&!closingPlayer,null,{timeout:4000});
   await page.locator('.game-title-link').filter({hasText:'Second'}).click();
  }else if(intent==='timeout'){
   await page.clock.fastForward(121000);
   await expect(page.locator('#playerStatus')).toContainText('GP-1007');
   await page.locator('#retryPlaying').click();
  }else await page.locator('#reloadPlaying').click();
  await expect(heading).toHaveText(back?'Second':'First');
  await page.evaluate(()=>window.grantDelayed());
  await page.waitForFunction(()=>window.releasedDelayed===1&&!busy&&!playerRequest);
  await expect(heading).toHaveText(back?'Second':'First');
  await page.locator('#closePlayer').click();
  await expect(page.locator('#player')).toBeHidden();
  await page.evaluate(()=>{window.firstGame=games.find(g=>g.path==='First.html');});
  assert.deepEqual(await page.evaluate(()=>localState.loadLocalSave(localLibrary,firstGame.id)),{level:'keep'});
 }
 // A stalled read must release the lock without a user click. A slow ZIP
 // that still reports progress must get a fresh idle interval.
 for(const stage of ['entry','tree','zip','shared','syncState','localSave']){
  await page.evaluate(stage=>{
   const game=games.find(g=>g.path==='First.html');
   window.resumeRead=null;
   const stall=()=>new Promise(resolve=>{window.resumeRead=resolve;});
   if(stage==='shared'){
    const proto=FileSystemDirectoryHandle.prototype,original=proto.getDirectoryHandle;
    proto.getDirectoryHandle=async function(name,...args){
     if(name==='shared-saves')await stall();
     return original.call(this,name,...args);
    };
    window.restoreRead=()=>proto.getDirectoryHandle=original;
   }else if(stage==='syncState'||stage==='localSave'){
    const key=stage==='syncState'?'loadSaveSync':'loadLocalSave',original=localState[key];
    localState[key]=async()=>{await stall();throw Error('late save read');};
    window.restoreRead=()=>localState[key]=original;
   }else if(stage==='entry'){
    const handle=game.handle;
    game.handle={getFile:async()=>{await stall();return handle.getFile();}};
    window.restoreRead=()=>game.handle=handle;
   }else if(stage==='tree'){
    const original=library.readTree;
    library.readTree=async()=>{await stall();throw Error('late read');};
    window.restoreRead=()=>library.readTree=original;
   }else{
    const original=preview.unpackPrivateZip,kind=game.kind;
    game.kind='zip';
    preview.unpackPrivateZip=async(_,progress,options)=>{
     window.nextBytes=()=>options.onBytes(200,1000,0,1);
     await stall();window.nextBytes();throw Error('late ZIP');
    };
    window.restoreRead=()=>{preview.unpackPrivateZip=original;game.kind=kind;};
   }
  },stage);
  await first().click();
  await page.waitForFunction(()=>!!window.resumeRead);
  if(stage==='zip'){
   await page.clock.fastForward(90000);
   await page.evaluate(()=>window.nextBytes());
   await page.clock.fastForward(60000);
   await expect(page.locator('#loadStage')).toContainText('20%');
   await expect(page.locator('#loadStage .wait-copy')).toBeVisible();
   const loadingBox=await page.locator('#loadStage').boundingBox();
   const frameBox=await page.locator('#frame').boundingBox();
   assert.deepEqual(loadingBox,frameBox);
   assert.ok((await page.locator('#closePlayer').boundingBox()).y < loadingBox.y);
   await expect(page.locator('#loadStage rt')).toHaveText(['よ','こ','ちゅう','すこ','ま']);
  }
  await page.clock.fastForward(121000);
  await expect(page.locator('#retryPlaying')).toBeVisible();
  await expect(page.locator('#playerStatus')).toContainText('GP-1007');
  await page.waitForFunction(()=>!busy&&!activePlay&&!gameLoading);
  await page.evaluate(()=>restoreRead());
  if(stage==='entry'){
   await page.evaluate(()=>{
    const scan=library.scan;
    library.scan=()=>new Promise(resolve=>{window.endScan=resolve;});
    window.resetScan=()=>{library.scan=scan;endScan([]);};
   });
   await page.locator('#retryPlaying').click();
   await page.waitForFunction(()=>!!window.endScan);
   await page.clock.fastForward(121000);
   await page.waitForFunction(()=>!busy&&!playerRequest&&!gameLoading);
   await expect(page.locator('#playerStatus')).toContainText('GP-1007');
   await page.evaluate(()=>resetScan());
   await expect(page.locator('.game-title-link')).toHaveCount(2);
  }
  await page.locator('#retryPlaying').click();
  await expect(page.frameLocator('#frame').locator('h1')).toHaveText('First');
  await page.evaluate(()=>resumeRead());
  await page.waitForFunction(()=>!gameLoading&&!busy);
  await expect(page.locator('#retryPlaying')).toBeHidden();
  await page.locator('#closePlayer').click();
  await page.waitForFunction(()=>!closingPlayer&&!busy);
  await page.evaluate(()=>{window.firstGame=games.find(g=>g.path==='First.html');});
  assert.deepEqual(await page.evaluate(()=>localState.loadLocalSave(localLibrary,firstGame.id)),{level:'keep'});
 }
 // Check the real game frame, including held input and the normal save barrier.
 await first().click();
 const body=page.frameLocator('#frame').locator('body');
 await expect(body).toBeVisible();
 await page.waitForFunction(()=>!gameLoading);
 await body.evaluate(()=>{
  window.addEventListener('keyup',event=>{if(event.key==='ArrowLeft')document.body.dataset.released='yes';});
 });
 await body.click();
 await page.keyboard.down('ArrowLeft');
 await page.locator('#reloadPlaying').focus();
 await expect(body).toHaveAttribute('data-released','yes');
 await page.keyboard.up('ArrowLeft');
 await body.click();
 await page.keyboard.press('Alt+l');
 await expect(page.locator('#player')).toBeHidden();
 assert.deepEqual(await page.evaluate(()=>localState.loadLocalSave(localLibrary,firstGame.id)),{level:'keep'});
 // Desktop stat can change even when a small replacement has the same byte count.
 await page.evaluate(async()=>{
   const game=games.find(g=>g.title==='First'),original=game.handle;
   const file=await original.getFile();
   let version=0;
   game.handle={getFile:async()=>file,getFileInfo:async()=>({size:file.size,modified:String(++version)})};
   window.restoreSmallEntry=()=>game.handle=original;
 });
 await first().click();
 await expect(page.locator('#playerStatus')).toContainText('読み込み中にゲームが変更されました');
 await expect(page.locator('#retryPlaying')).toBeVisible();
 await page.evaluate(()=>restoreSmallEntry());
 await page.locator('#closePlayer').press('Control+Shift+l');
 await expect(page.locator('#player')).toBeHidden();
 // Godot's failure notice must never mark a game as successfully started.
 await page.evaluate(()=>{
   const game=games.find(g=>g.title==='First'),original=game.handle;
   window.restoreGodotFixture=()=>game.handle=original;
   game.handle={getFile:async()=>new File(['<div id="status"><progress id="status-progress" style="display:block"></progress><div id="status-notice" style="display:none"></div></div><script>const timer=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>ms===90000?(window.slowGodot=fn,0):timer(fn,ms,...args);</script>'],'First.html')};
 });
 await first().click();
 const notice=page.frameLocator('#frame').locator('#status-notice');
 await notice.waitFor({state:'attached'});
 // The opaque game frame has its own clock. Trigger its deadline after
 // advancing the launcher, rather than relying on cross-frame timer order.
 await page.clock.fastForward(30001);
 await expect.poll(()=>notice.evaluate(()=>typeof window.slowGodot)).toBe('function');
 await notice.evaluate(()=>window.slowGodot());
 await expect(page.locator('#playerStatus')).toContainText('Godotを読み込んでいます');
 assert.equal(await page.evaluate(()=>activePlay?.startedAt),undefined);
 await notice.evaluate(el=>{
   document.querySelector('#status-progress').style.display='none';
   el.textContent='Missing game data';el.style.display='block';
 });
 await expect(page.locator('#retryPlaying')).toBeVisible();
 await expect(page.locator('#playerStatus')).toContainText('Godotの起動に失敗');
 await expect(page.locator('#fullscreen')).toBeDisabled();
 assert.equal(await page.evaluate(()=>activePlay?.startedAt),undefined);
 await page.evaluate(()=>restoreGodotFixture());
 await page.locator('#closePlayer').click();
 await expect(page.locator('#player')).toBeHidden();
 // CSS-driven splashes must wait for the wrapper to close, and a
 // visible error with a stale progress bar must never count as a play.
 for(const failure of [true,false]){
   await page.evaluate(()=>{
     const game=games.find(g=>g.title==='First'),original=game.handle;
     window.restoreGodotFixture=()=>game.handle=original;
     game.handle={getFile:async()=>new File(['<style>.loading{display:block}.failed{display:flex}</style><section><div id="status"><progress class="loading" id="status-progress"></progress><div id="status-notice" hidden></div></div></section>'],'First.html')};
   });
   await first().click();
   await notice.waitFor({state:'attached'});
   await page.clock.fastForward(30001);
   await expect(page.locator('#playerStatus')).toContainText('起動に時間');
   assert.equal(await page.evaluate(()=>activePlay?.startedAt),undefined);
   await notice.evaluate((el,fail)=>{
     if(!fail){el.closest('section').remove();return;}
     el.hidden=false;el.className='failed';el.textContent='Missing data';
   },failure);
   if(failure){
     await expect(page.locator('#retryPlaying')).toBeVisible();
     assert.equal(await page.evaluate(()=>activePlay?.startedAt),undefined);
   }else{
     await page.waitForFunction(()=>!!activePlay?.startedAt);
     await expect(page.locator('#retryPlaying')).toBeHidden();
   }
   await page.evaluate(()=>restoreGodotFixture());
   await page.locator('#closePlayer').click();
   await expect(page.locator('#player')).toBeHidden();
 }
 // Keep save messages live while a delayed startup races with navigation.
 for(const [button,confirmed,late] of [['closePlayer',true],['closePlayer',false],['reloadPlaying',false],['closePlayer',false,true]]){
   await page.evaluate(()=>{
     const start=player.startPlayer;
     window.lateReady=null;
     player.startPlayer=(frame,options,preview,notify)=>{
       player.startPlayer=start;
       const stop=start(frame,options,preview,msg=>{
         if(msg.type==='ready')window.lateReady=()=>notify(msg);
         else notify(msg);
       });
       const checkpoint=stop.waitForSaveMessages;
       stop.waitForSaveMessages=()=>{
         stop.waitForSaveMessages=checkpoint;
         return new Promise(resolve=>{window.finishCheck=resolve;});
       };
       return stop;
     };
   });
   await first().click();
   await page.waitForFunction(()=>!!window.lateReady);
   await page.locator('#'+button).click();
   if(!late)await page.evaluate(()=>lateReady());
   assert.equal(await page.evaluate(()=>activePlay?.startedAt),undefined);
   await page.evaluate(result=>finishCheck(result),confirmed);
   if(late){
     await page.waitForFunction(()=>!playerRequest);
     await expect(page.locator('#loadStage')).toBeVisible();
     await expect(page.locator('#fullscreen')).toBeDisabled();
     await page.evaluate(()=>lateReady());
     await expect(page.locator('#fullscreen')).toBeEnabled();
   }
   if(!confirmed){
     await page.waitForFunction(()=>!playerRequest&&!!activePlay?.startedAt);
     await expect(page.locator('#frame')).toHaveCSS('opacity','1');
     await expect(page.locator('#playerStatus')).toContainText('最後のセーブ');
     await page.locator('#closePlayer').click();
   }
   await expect(page.locator('#player')).toBeHidden();
 }
 // A delayed ready event must not permanently cover a playable frame.
 await page.evaluate(()=>{
   const start=player.startPlayer;
   player.startPlayer=(frame,options,preview,notify)=>{
     player.startPlayer=start;
     return start(frame,options,preview,msg=>{
       if(msg.type==='ready')window.finishStartup=()=>notify(msg);
       else notify(msg);
     });
   };
 });
 await first().click();
 await page.waitForFunction(()=>!!window.finishStartup);
 await page.clock.fastForward(30001);
 await expect(page.locator('#loadStage')).toBeHidden();
 await expect(page.locator('#playerStatus')).toContainText('起動に時間');
 await page.evaluate(()=>finishStartup());
 await expect(page.locator('#playerStatus')).not.toContainText('起動に時間');
 await page.locator('#closePlayer').click();
 await expect(page.locator('#player')).toBeHidden();
 // An unresponsive game must not be discarded or overwrite the saved progress.
 await page.evaluate(()=>{
  const send = MessagePort.prototype.postMessage;
  window.restorePings = ()=>MessagePort.prototype.postMessage = send;
  MessagePort.prototype.postMessage = function(data,...rest){
   if(data?.type!=='ping')return send.call(this,data,...rest);
  };
 });
 await first().click();
 await page.waitForFunction(()=>!gameLoading && !!activePlay);
 await page.clock.fastForward(11000);
 await page.clock.fastForward(11000);
 await expect(page.locator('#gameResponse')).toBeVisible();
 await page.evaluate(()=>restorePings());
 await page.clock.fastForward(11000);
 await expect(page.locator('#gameResponse')).toBeHidden();
 await expect(page.frameLocator('#frame').locator('h1')).toHaveText('First');
 await page.locator('#closePlayer').click();
 await expect(page.locator('#player')).toBeHidden();
 await expect(page.locator('#gameResponse')).toHaveCount(0);
 assert.deepEqual(await page.evaluate(()=>localState.loadLocalSave(localLibrary,firstGame.id)),{level:'keep'});
 // Stop unresolved filesystem reads, archive expansion and compatibility checks, then play another game.
 for(const stage of ['entry','bytes','archive','compatibility'])for(const fail of [false,true]){
  await page.evaluate(({stage,fail})=>{
   window.releaseOld=null;window.restoreOld=null;const wait=()=>new Promise((resolve,reject)=>window.releaseOld=()=>fail?reject(Error('Late cancelled read')):resolve());
   if(stage==='compatibility'){const original=compatibilityTools.checkCompatibility;let first=true;compatibilityTools.checkCompatibility=async(...args)=>{if(first){first=false;await wait();}return original(...args);};window.restoreOld=()=>compatibilityTools.checkCompatibility=original;}
   else if(stage==='archive'){const unpack=preview.unpackPrivateZip,kind=firstGame.kind;firstGame.kind='zip';preview.unpackPrivateZip=async(buffer,progress,options)=>{if(options.concurrency!==2)throw Error('ZIP work must be bounded on low-spec PCs');await wait();return new Map([['index.html',new TextEncoder().encode('<h1>Late</h1>')]]);};window.restoreOld=()=>{firstGame.kind=kind;preview.unpackPrivateZip=unpack;};}
   else {const handle=firstGame.handle;firstGame.handle={getFile:async()=>{if(stage==='entry')await wait();const file=await handle.getFile();return stage==='bytes'?{size:file.size,arrayBuffer:async()=>{await wait();return file.arrayBuffer();}}:file;}};window.restoreOld=()=>firstGame.handle=handle;}
  },{stage,fail});
  await first().click();await page.waitForFunction(()=>!!window.releaseOld);if(stage==='archive')await expect(page.locator('#loadStage')).toContainText('ZIPを展開中');await expect(page.locator('#player .playerbar button:visible').filter({hasText:'← ゲーム一覧'})).toHaveCount(1);await expect(page.locator('#closePlayer')).toBeEnabled();await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();await page.waitForFunction(()=>!busy);await expect(first()).toBeFocused();await page.evaluate(()=>restoreOld());
  await second().click();await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Second');await page.waitForFunction(()=>!busy);await expect(page.locator('#cancelGameLoad')).toHaveCount(0);await expect(page.locator('#closePlayer')).toBeEnabled();await page.evaluate(()=>releaseOld());await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Second');await expect(page.locator('#compatibilityNotice')).toBeHidden();await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer);
  assert.deepEqual(await page.evaluate(()=>localState.loadLocalSave(localLibrary,firstGame.id)),{level:'keep'});
 }
 // Runtime startup (including Pyxel) can be stopped after parent-side reads finish.
 await page.evaluate(()=>{
  window.normalStart=player.startPlayer;
  player.startPlayer=()=>{
   window.runtimeWaiting=true;
   const stop=()=>window.runtimeStopped=true;
   stop.waitForSaveMessages=async()=>true;
   return stop;
  };
 });
 await first().click();await page.waitForFunction(()=>!busy&&window.runtimeWaiting);
 await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();
 assert.equal(await page.evaluate(()=>window.runtimeStopped),true);await page.evaluate(()=>player.startPlayer=normalStart);
 // Ignore the sandbox handshake once to reproduce a stalled browser startup.
 await page.evaluate(()=>{
  window.handshakeBlocked=false;
  window.blockBootstrap=event=>{
   if(event.source!==document.querySelector('#frame').contentWindow||event.data?.type!=='offline-bootstrap-ready')return;
   window.handshakeBlocked=true;
   event.stopImmediatePropagation();
  };
  window.addEventListener('message',blockBootstrap,true);
 });
 await first().click();
 await page.waitForFunction(()=>window.handshakeBlocked);
 await page.clock.fastForward(12500);
 await expect(page.locator('#playerStatus')).toContainText('ゲーム画面が応答しません');
 await expect(page.locator('#retryPlaying')).toBeVisible();
 await expect(page.locator('#closePlayer')).toBeEnabled();
 await expect(page.locator('#frame')).toHaveAttribute('srcdoc','');
 await page.evaluate(()=>window.removeEventListener('message',blockBootstrap,true));
 await page.locator('#retryPlaying').click();
 await expect(page.frameLocator('#frame').locator('h1')).toHaveText('First');
 await page.clock.fastForward(12500);
 await expect(page.locator('#retryPlaying')).toBeHidden();
 await page.locator('#closePlayer').click();
 await expect(page.locator('#player')).toBeHidden();
 assert.deepEqual(await page.evaluate(()=>localState.loadLocalSave(localLibrary,firstGame.id)),{level:'keep'});
 // Silently lose the delivery acknowledgement after a successful postMessage.
 for (const cancel of [true,false]) {
  await page.evaluate(()=>{
   window.deliveryHeld = false;
   const start = player.startPlayer;
   player.startPlayer = (...args)=>{
    player.startPlayer = start;
    const Channel = window.MessageChannel;
    window.MessageChannel = class extends Channel {
     constructor(){
      super();
      this.port1.addEventListener('message', event=>{
       if(event.data?.type !== 'received')return;
       window.deliveryHeld = true;
       event.stopImmediatePropagation();
      });
     }
    };
    try { return start(...args); } finally { window.MessageChannel = Channel; }
   };
  });
  await first().click();
  await page.waitForFunction(()=>window.deliveryHeld);
  if(cancel){
   await page.locator('#closePlayer').click();
   await expect(page.locator('#player')).toBeHidden();
   await second().click();
   await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Second');
   await page.clock.fastForward(31000);
   await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Second');
  }else{
   await page.clock.fastForward(31000);
   await expect(page.locator('#playerStatus')).toContainText('ゲームデータの受信を確認できません');
   await page.locator('#retryPlaying').click();
   await expect(page.frameLocator('#frame').locator('h1')).toHaveText('First');
  }
  await page.locator('#closePlayer').click();
  await expect(page.locator('#player')).toBeHidden();
  assert.deepEqual(await page.evaluate(()=>localState.loadLocalSave(localLibrary,firstGame.id)),{level:'keep'});
 }
 // Save synchronization may already be committing: keep the play lock until it finishes.
 await page.evaluate(()=>{window.normalSync=sharedSaves.syncSave;sharedSaves.syncSave=async()=>{await new Promise(resolve=>window.finishSaveCommit=resolve);return {state:'local'};};});await first().click();await page.waitForFunction(()=>!!window.finishSaveCommit);await page.clock.fastForward(121000);await expect(page.locator('#retryPlaying')).toBeHidden();await page.locator('#closePlayer').click();assert.equal(await page.evaluate(()=>busy),true);assert.equal(await page.evaluate(async()=>{try{const release=await localState.acquirePlaySession(localLibrary,firstGame.id);release();return false;}catch{return true;}}),true);await page.evaluate(()=>{sharedSaves.syncSave=normalSync;finishSaveCommit();});await page.waitForFunction(()=>!busy);assert.equal(await page.evaluate(async()=>{const release=await localState.acquirePlaySession(localLibrary,firstGame.id);release();return true;}),true);
 await first().click();await expect(page.frameLocator('#frame').locator('h1')).toHaveText('First');await page.waitForFunction(()=>!busy);await page.locator('#closePlayer').click();await page.waitForFunction(()=>!closingPlayer&&!folderWatchPromise);
 // Unresponsive folder identity queries cannot hold the watcher forever.
 await page.evaluate(()=>{window.normalSame=FileSystemDirectoryHandle.prototype.isSameEntry;FileSystemDirectoryHandle.prototype.isSameEntry=()=>new Promise(resolve=>window.releaseSame=resolve);lastFolderRevision='force-query';void checkSharedFolder();});await page.waitForFunction(()=>!!window.releaseSame);await page.clock.fastForward(13000);await page.waitForFunction(()=>!folderWatchPromise);await expect(page.locator('#status')).toContainText('応答しません');await expect(page.locator('#settingsButton')).toBeEnabled();await page.evaluate(()=>{FileSystemDirectoryHandle.prototype.isSameEntry=normalSame;releaseSame(false);});
 // User interaction aborts background checks; late results must leave Settings open.
 await page.evaluate(()=>{window.releaseSame=null;FileSystemDirectoryHandle.prototype.isSameEntry=()=>new Promise(resolve=>window.releaseSame=resolve);lastFolderRevision='force-query';void checkSharedFolder();});await page.waitForFunction(()=>!!window.releaseSame);await page.locator('#settingsButton').click();await page.waitForFunction(()=>!folderWatchPromise);await page.evaluate(()=>{FileSystemDirectoryHandle.prototype.isSameEntry=normalSame;releaseSame(false);});await expect(page.locator('#settings')).toBeVisible();await expect(page.locator('#chooseFolder')).toBeEnabled();await page.locator('#settings [data-close]').click();
 assert.equal(await page.evaluate(async()=>{const cache=localState.cacheHandle;let reads=0;localState.cacheHandle=(...args)=>{reads++;return cache(...args);};const target=contentTarget;contentTarget={contentPending:true};await checkSharedFolder();contentTarget=target;games[0].contentPending=true;await checkSharedFolder();delete games[0].contentPending;localState.cacheHandle=cache;return reads;}),0);
 // Existing libraries can restore a revoked read grant from one trusted home click.
 await page.locator('#search').fill('First');await page.clock.fastForward(500);
 await page.evaluate(()=>{window.readRevoked=true;window.denyRead=false;window.readRequests=[];FileSystemDirectoryHandle.prototype.queryPermission=async()=>readRevoked?'prompt':'granted';FileSystemDirectoryHandle.prototype.requestPermission=async options=>{readRequests.push({mode:options.mode,active:navigator.userActivation.isActive});if(denyRead)return 'denied';readRevoked=false;return 'granted';};$('#reconnect').hidden=false;writeControls();});await page.locator('#libraryTitle').click();await page.waitForFunction(()=>!busy);assert.deepEqual(await page.evaluate(()=>readRequests),[{mode:'read',active:true}]);await expect(page.locator('#search')).toHaveValue('First');await expect(page.locator('#reconnect')).toBeHidden();
 await page.evaluate(()=>{readRevoked=true;denyRead=true;$('#reconnect').hidden=false;writeControls();});await page.locator('#libraryTitle').click();await page.waitForFunction(()=>!busy);await page.locator('#libraryTitle').click();assert.equal(await page.evaluate(()=>readRequests.length),2);await page.evaluate(()=>denyRead=false);await page.locator('#homeReconnect').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#search')).toHaveValue('First');assert.equal(await page.evaluate(()=>readRequests.length),3);
 const identity=await page.evaluate(()=>localLibrary);await page.evaluate(()=>{window.normalId=library.loadLibraryId;library.loadLibraryId=async()=> 'f'.repeat(32);$('#reconnect').hidden=false;writeControls();});await page.locator('#homeReconnect').click();await page.waitForFunction(()=>!busy);assert.equal(await page.evaluate(()=>syncPaused),true);assert.equal(await page.evaluate(()=>localLibrary),identity);await page.evaluate(()=>library.loadLibraryId=normalId);await page.locator('#refresh').click();await page.waitForFunction(()=>!busy);assert.equal(await page.evaluate(()=>syncPaused),false);assert.deepEqual(errors,[]);
 console.log('Loading cancellation passed: entry/bytes/ZIP/compatibility late success and failure, immediate return and next game, focus, local saves, runtime stop and save-commit lock retention.');
}finally{await context?.close();await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});}
