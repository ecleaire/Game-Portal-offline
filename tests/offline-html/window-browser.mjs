import {chromium,expect} from '@playwright/test';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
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
  await popup.locator('.game-title-link:visible').first().click({timeout:5000});
  await expect(popup.locator('#focusPlay')).toHaveAttribute('aria-pressed','true');
  const play=popup.frameLocator('#frame').getByRole('button',{name:'Play'});
  await play.click({timeout:5000});
  const result=popup.frameLocator('#frame').getByRole('button',{name:'42'});
  await expect(result).toBeVisible();
  for(const width of [1280,390,800]){
   await popup.setViewportSize({width,height:720});
   await expect(popup.locator('#closePlayer')).toBeInViewport();
   await expect(popup.locator('#reloadPlaying')).toBeInViewport();
   assert((await popup.locator('#frame').boundingBox()).height>320);
  }
  await popup.locator('#focusPlay').click();
  await expect(result).toBeVisible();
  await popup.locator('#focusPlay').click();
  await popup.locator('#reloadPlaying').click();
  await expect(play).toBeVisible();
  await popup.locator('#closePlayer').click();
  await expect(popup.locator('#player')).toBeHidden();
  await popup.close();
  await page.evaluate(()=>{window.open=()=>null;});
  await page.locator('#appWindow').click();
  await expect(page.locator('body')).toContainText('別のウィンドウを開けませんでした');
  assert.deepEqual(errors,[]);
  await context.close();
  console.log(file,'offline launcher, wide play, restart, return, popup fallback passed');
 }
}finally{await browser.close()}
