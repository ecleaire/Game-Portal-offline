import {chromium,expect} from '@playwright/test';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
// Chromium 153 can terminate while connecting the OPFS fixture in a detached popup.
// Run this flow in stable Chrome on the hosted Windows and macOS runners.
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH;
const channel=process.env.PORTAL_WINDOW_TEST_CHANNEL;
const browser=await chromium.launch(executablePath?{executablePath}:{channel});
try{
 for(const file of ['GAME-PORTAL.html','GAME-PORTAL-PLAY.html']){
  const context=await browser.newContext();
  const page=await context.newPage(),errors=[];
  context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  await context.setOffline(true);
  await page.goto(pathToFileURL(file).href);
  await page.waitForSelector('html[data-ready=true]');
  await page.evaluate(()=>{window.picks=0;window.showDirectoryPicker=async()=>{window.picks++;throw new DOMException('cancel','AbortError');};});
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>window.picks===1&&!busy,null,{timeout:5000});
  await page.evaluate(()=>{
    folderRecovery={next:Infinity};automaticConnectionPaused=true;
    dispatchEvent(new Event('online'));
    if(folderRecovery.next!==Infinity)throw Error('cancelled retry');
    automaticConnectionPaused=false;
    const oldBusy=busy;busy=true;
    dispatchEvent(new Event('online'));
    if(!Number.isFinite(folderRecovery.next)||folderRecoveryPromise)throw Error('busy retry');
    folderRecovery.next=Infinity;
    document.dispatchEvent(new Event('visibilitychange'));
    if(folderRecovery.next!==Infinity)throw Error('retry throttle');
    lastNetworkRetry=-Infinity;
    document.dispatchEvent(new Event('visibilitychange'));
    if(!Number.isFinite(folderRecovery.next)||folderRecoveryPromise)throw Error('visibility retry');
    folderRecovery=null;busy=oldBusy;
  });
  await expect(page.locator('#settings')).toBeHidden();
  await expect(page.locator('#status')).toContainText('フォルダーは変更していません');
  await page.evaluate(()=>pauseAutomaticConnection());
  await page.locator('#setupFolder').click();
  await page.waitForFunction(()=>window.picks===2&&!busy,null,{timeout:5000});
  assert.equal(await page.evaluate(()=>automaticConnectionPaused),true);
  await expect(page.locator('#empty')).toContainText('自動接続を停止中');
  await expect(page.locator('#settings')).toBeHidden();
  const local=page.waitForEvent('popup',{timeout:10000});
  await page.locator('#appWindow').click();
  const fileWindow=await local;
  await fileWindow.waitForSelector('html[data-ready=true]');
  await expect(fileWindow.locator('#appWindow')).toBeHidden();
  await fileWindow.close();
  // Chrome restricts the synthetic OPFS fixture on file URLs.
  await context.route('http://localhost/**',route=>route.fulfill({path:file,contentType:'text/html'}));
  await context.route('http://localhost/setup',route=>route.fulfill({path:'GAME-PORTAL.html',contentType:'text/html'}));
  await page.goto('http://localhost/setup');
  await page.waitForSelector('html[data-ready=true]');
  await page.evaluate(async()=>{
    const folder=await navigator.storage.getDirectory();
    await library.ensureLibraryId(folder);
    await library.writeFile(folder,'Demo.html','<button onclick="this.textContent=42">Play</button>');
  });
  await page.goto('http://localhost/'+file);
  await page.waitForSelector('html[data-ready=true]');
  await context.addInitScript(()=>Object.defineProperty(navigator,'deviceMemory',{get:()=>2}));
  const opened=page.waitForEvent('popup',{timeout:10000});
  await page.locator('#appWindow').click({timeout:5000});
  const popup=await opened;
  await popup.waitForSelector('html[data-ready=true]',{timeout:10000});
  assert.equal(await popup.evaluate(()=>window.opener===null),true);
  await expect(popup.locator('#appWindow')).toBeHidden();
  await popup.evaluate(async()=>{
    const folder=await navigator.storage.getDirectory();
    FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';
    FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';
    window.showDirectoryPicker=async()=>folder;
  });
  await popup.locator('#setupFolder').click({timeout:5000});
  const card=popup.locator('.game-title-link:visible').first();
  await expect(card).toBeVisible();
  await expect(popup.locator('html')).toHaveAttribute('data-performance','low');
  const like=popup.locator('#reactionChoices [data-key=like]');
  const share=popup.locator('#reactionSend');
  await popup.locator('.react-open').first().click();
  await expect(popup.locator('#reactionChoices button span')).toHaveText(['👍 いいね','✨ すごい','😆 たのしい','🎮 また遊びたい','📣 おうえん']);
  const support=popup.locator('#reactionChoices [data-key=support]');
  // Offline votes survive until the game folder is writable. No export button required.
  await popup.evaluate(()=>{FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'denied';});
  await support.click();
  await expect(popup.locator('#reactionStatus')).toContainText('再試行');
  await popup.evaluate(()=>{
    FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';
    window.dispatchEvent(new Event('online'));
  });
  const archive=()=>popup.evaluate(async()=>{
    const actor=await reactionActor(localLibrary);
    const file=await library.getFile(root,'リアクション記録/reactions-'+actor+'.json');
    return JSON.parse(await file.text());
  });
  await expect.poll(()=>archive().then(p=>p.records[0].counts.support).catch(()=>0)).toBe(1);
  const firstPacket=await archive();
  assert.equal(firstPacket.records[0].history[0][1],'support');
  assert.ok(firstPacket.records[0].history[0][0]>0 && firstPacket.deviceName);
  await popup.evaluate(()=>queueExistingReactions());
  await expect.poll(()=>popup.evaluate(()=>reactionQueue.size)).toBe(0);
  assert.deepEqual(await archive(),firstPacket);
  await expect(support.locator('strong')).toHaveText('1');
  assert.deepEqual(await popup.evaluate(()=>reactionCounts({schema:2,counts:{like:2,wow:3,fun:4,cute:5,cool:6,again:7}})),
    {like:2,wow:3,fun:4,cute:5,cool:6,again:7,support:0});
  await expect(like.locator('strong')).toHaveText('0');
  await like.click();
  await popup.locator('#reactionChoices [data-key=wow]').click();
  await popup.evaluate(()=>FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'denied');
  await share.click();
  await expect(popup.locator('#reactionStatus')).toContainText('端末の記録は残っています');
  await popup.locator('#reactionClose').click();
  await popup.locator('.react-open').first().click();
  await expect(like.locator('strong')).toHaveText('1');
  await popup.evaluate(()=>{FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';});
  await share.click();
  await expect(popup.locator('#reactionStatus')).toContainText('共有先に保存しました');
  await expect(like.locator('strong')).toHaveText('1');
  await popup.evaluate(async()=>{
    const dir=await reactionDir(reactionView,false);
    await library.writeFile(dir,'1'.repeat(32)+'.json',reactionText(reactionView,reactionCounts({schema:1,picks:['like']})));
  });
  await share.click();
  await expect(support.locator('strong')).toHaveText('1');
  await expect(like.locator('strong')).toHaveText('2');
  await like.click();
  await expect(like.locator('strong')).toHaveText('3');
  await like.evaluate(button=>{for(let i=0;i<50;i++)button.click();});
  await expect(like.locator('strong')).toHaveText('53');
  await share.click();
  await expect(popup.locator('#reactionStatus')).toContainText('共有先に保存しました');
  await expect(like.locator('strong')).toHaveText('53');
  const copy=await archive();
  assert.equal(copy.records[0].history.length,54);
  assert.equal(copy.records[0].counts.like,52);
  await popup.locator('#reactions summary').click();
  const exportFile=popup.waitForEvent('download',{timeout:5000});
  await popup.locator('#reactionExport').click();
  const own=await exportFile;
  await popup.locator('#reactionImport').setInputFiles(await own.path());
  await expect(popup.locator('#reactionStatus')).toContainText('集計に反映');
  const packet=await popup.evaluate(()=>reactionPacket(localLibrary));
  assert(!JSON.stringify(packet).includes('Demo'));
  packet.actor='2'.repeat(32);
  const sample=(rev,picks)=>({name:'reaction.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...packet,records:[{libraryId:packet.libraryId,gameId:packet.records[0].gameId,schema:1,rev,picks}]}))});
  await popup.locator('#reactionImport').setInputFiles([sample(1,['like']),sample(1,['like'])]);
  await expect(like.locator('strong')).toHaveText('54');
  await popup.locator('#reactionImport').setInputFiles([sample(2,[]),sample(1,['like'])]);
  await expect(like.locator('strong')).toHaveText('53');
  const summary=popup.waitForEvent('download',{timeout:5000});
  await popup.locator('#reactionSummary').click();
  const totals=JSON.parse(await (await import('node:fs/promises')).readFile(await (await summary).path(),'utf8'));
  assert.equal(totals.作品[0].集計['👍 いいね'],52);
  assert.equal(totals.作品[0].集計['✨ すごい'],1);
  assert.equal(totals.作品[0].集計['📣 おうえん'],1);
  await popup.locator('#reactionImport').setInputFiles(sample(3,['invalid']));
  await expect(popup.locator('#reactionStatus')).toContainText('取り込めません');
  await popup.locator('#reactionClose').click();
  const key=await popup.evaluate(async()=>{
    const game=games[0];
    game.savedWithVersion='0.27.62';recordVersionsForDiagnostics();
    if(!teacherReport().includes('0.27.62')||teacherReport().includes('Demo.html'))throw Error('version or privacy');
    const marker='game-portal.playing.'+JSON.stringify([localLibrary,game.id]);
    localStorage.setItem(marker,'1');
    await localState.writeLocalSave('test','test',{value:'old'});
    const put=IDBObjectStore.prototype.put;
    try{
      IDBObjectStore.prototype.put=function(value,key){return put.call(this,{value:'wrong'},key);};
      let failed=false;
      try{await localState.writeLocalSave('test','test',{value:'new'});}catch{failed=true;}
      if(!failed||(await localState.loadLocalSave('test','test')).value!=='old')throw Error('rollback');
    }finally{IDBObjectStore.prototype.put=put;}
    return marker;
  });
  await popup.locator('#settingsButton').click();
  await popup.locator('#teacherTools summary').click();
  await expect(popup.locator('#teacherSummary')).toContainText('0.27.62');
  const download=popup.waitForEvent('download',{timeout:5000});
  await popup.locator('#teacherDownload').click();
  assert.equal((await download).suggestedFilename(),'GAME-PORTAL-report.txt');
  await popup.keyboard.press('Escape');
  for(const accept of [false,true]){
    let seen=false;
    popup.once('dialog',async dialog=>{seen=dialog.message().includes('前回');await (accept?dialog.accept():dialog.dismiss());});
    await card.click({timeout:5000});
    await popup.waitForFunction(()=>!busy);
    assert(seen);
    if(!accept)await expect(popup.locator('#player')).toBeHidden();
  }
  const playOnly=file==='GAME-PORTAL-PLAY.html';
  if(playOnly){
    await expect(popup.locator('#focusPlay')).toBeHidden();
    await expect(popup.locator('#fullscreen')).toBeVisible();
    await expect(popup.locator('#player')).not.toHaveClass(/wide-play/);
  }else await expect(popup.locator('#focusPlay')).toHaveAttribute('aria-pressed','true');
  const play=popup.frameLocator('#frame').getByRole('button',{name:'Play'});
  await play.click({timeout:5000});
  const result=popup.frameLocator('#frame').getByRole('button',{name:'42'});
  await expect(result).toBeVisible();
  for(const width of [1280,390,800]){
   await popup.setViewportSize({width,height:720});
   await expect(popup.locator('#closePlayer')).toBeInViewport();
   await expect(popup.locator('#reloadPlaying')).toBeInViewport();
   const frameBox=await popup.locator('#frame').boundingBox();
   assert(Math.abs(frameBox.width-frameBox.height*16/9)<2,JSON.stringify(frameBox));
   if(width<=800){
     const overlay=popup.locator('#loadStage');
     await overlay.evaluate(el=>el.hidden=false);
     const rect=await overlay.boundingBox();
     await overlay.evaluate(el=>el.hidden=true);
     for(const key of ['x','y','width','height'])
       assert(Math.abs(rect[key]-frameBox[key])<2,JSON.stringify({rect,frameBox}));
   }
   // A portrait phone cannot fit a 320px-high 16:9 game. Check usable width instead.
   if(width===390)assert(frameBox.width>=width*.8 && frameBox.x+frameBox.width<=width+1,JSON.stringify(frameBox));
   else assert(frameBox.height>320,JSON.stringify(frameBox));
  }
  if(playOnly){
    await popup.locator('#fullscreen').click();
    await popup.waitForFunction(()=>document.fullscreenElement===document.querySelector('#gameViewport'),null,{timeout:5000});
    await popup.evaluate(()=>document.exitFullscreen());
  }else{
    await popup.locator('#focusPlay').click();
    await expect(result).toBeVisible();
    await popup.locator('#focusPlay').click();
  }
  await expect(result).toBeVisible();
  await popup.locator('#reloadPlaying').click();
  await expect(play).toBeVisible();
  await expect(popup.locator('.exit-tip')).toContainText('ESCキー');await popup.locator('#exitToList').click();
  await expect(popup.locator('#player')).toBeHidden();
  assert.equal(await popup.evaluate(k=>localStorage.getItem(k),key),null);
  await popup.close();
  await page.evaluate(()=>{window.open=()=>null;});
  await page.locator('#appWindow').click();
  await expect(page.locator('body')).toContainText('別のウィンドウを開けませんでした');
  assert.deepEqual(errors,[]);
  await context.close();
  console.log(file,'offline launcher, display controls, restart, return, popup fallback passed');
 }
}finally{await browser.close()}
