import {chromium,expect} from '@playwright/test';
import {readFile,mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
const html=await readFile('offline-release/GAME-PORTAL.html'),playerHtml=await readFile('GAME-PORTAL-PLAY.html');
const server=createServer((q,r)=>r.end(q.url==='/player'?playerHtml:html));await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=await mkdtemp(join(tmpdir(),'portal-search-'));let context;
try{
 context=await chromium.launchPersistentContext(profile,{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,headless:true});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});const batch=await page.evaluate(()=>cardBatch);assert([24,60].includes(batch));
 await page.evaluate(async()=>{
  const root=await(await navigator.storage.getDirectory()).getDirectoryHandle('検索追加検証',{create:true});window.showDirectoryPicker=async()=>root;
  for(const [name,title,tags] of [['one.html','検索テスト',['パズル','1人用','長いタグ'.repeat(8)]],['two.html','別の作品',['アクション']]]){
   await library.writeFile(root,name,'<h1>Game ready</h1>');
   await library.writeFile(root,name+'.gameportal.json',JSON.stringify({schema:1,id:await library.gameId(name),title,tags,developmentEnvironment:'Godot',description:'キーワード概要',instructions:'矢印キー',thumbnail:null}));
  }
 });
 await page.locator('#setupFolder').click();await page.waitForFunction(()=>!busy);
 await expect(page.locator('.card')).toHaveCount(2);
 for(const width of [150,360,150]){
  const rows=await page.evaluate(width=>{
   const rows=[...document.querySelectorAll('#games .tags')];
   for(const row of rows)row.style.width=width+'px';
   fitCardTags();
   return rows.map(row=>{
    const more=row.querySelector('.game-tags-more');
    const hidden=row.querySelectorAll('.game-tag[hidden]').length;
    return {hidden,valid:more.hidden===(hidden===0)&&more.textContent==='＋'+hidden};
   });
  },width);
  assert.equal(rows.length,2);
  assert(rows.every(row=>row.valid));
  if(width===150)assert(rows.some(row=>row.hidden>0));
 }
 await page.evaluate(()=>{for(const row of document.querySelectorAll('#games .tags'))row.style.width='';fitCardTags();});
 await page.locator('#search').focus();await page.keyboard.press('Tab');await expect(page.locator('#filterDetails summary')).toBeFocused();await page.keyboard.press('Enter');
 await page.locator('#searchScope').selectOption('description');await page.locator('#search').fill('キーワード');await expect(page.locator('.card')).toHaveCount(2);
 await page.locator('#search').fill('存在しない');await expect(page.locator('.card')).toHaveCount(0);
 const keywordChip=page.locator('#activeFilters').getByRole('button',{name:'キーワード：存在しないを解除',exact:true});
 await keywordChip.focus();
 await page.evaluate(()=>refresh());
 await expect(keywordChip).toBeFocused();
 await page.keyboard.press('Enter');
 await expect(page.locator('#search')).toHaveValue('');
 await expect(page.locator('.card')).toHaveCount(2);
 await page.locator('#clearFilters').click();await expect(page.locator('.card')).toHaveCount(2);
 const puzzleTag=page.locator('#tagFilters').getByRole('button',{name:'パズル',exact:true});await puzzleTag.focus();await page.keyboard.press('Enter');await expect(page.locator('.card')).toHaveCount(1);await expect(puzzleTag).toBeFocused();await page.keyboard.press('Space');await expect(puzzleTag).toHaveAttribute('aria-pressed','false');await expect(page.locator('.card')).toHaveCount(2);
 await expect(page.locator('#clearFilters')).toBeHidden();
 await mkdir('offline-release/ui-checks',{recursive:true});
 let cases=0;
 for(const theme of ['dark','light'])for(const [width,height,font] of [[1920,1080,15],[1280,720,15],[800,600,15],[640,400,15],[390,700,15],[320,568,15],[640,480,24],[320,568,24]]){
  await page.setViewportSize({width,height});await page.evaluate(({theme,font})=>{applyTheme(theme);document.documentElement.style.fontSize=font+'px';document.querySelector('#filterDetails').open=true;},{theme,font});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),`${theme}/${width}/${font}: document overflow`);
  for(const selector of ['#searchScope','#kindFilter','#environmentFilter','#tagMatch','#sortGames','#tagSearch','#tagCategory','#filterDetails summary']){
   const control=page.locator(selector);await control.scrollIntoViewIfNeeded();
   assert(await control.evaluate(e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return e===hit||e.contains(hit);}),`${selector}: covered ${width}/${font}`);
  }
  // Controls must remain usable after scrolling through long tag lists.
  await page.locator('#tagSearch').fill('パズル');await expect(page.locator('#tagFilters button:visible')).toHaveCount(1);await page.locator('#tagSearch').fill('');
  if(width===390&&font===15){await page.locator('#filterDetails summary').scrollIntoViewIfNeeded();await page.screenshot({path:`offline-release/ui-checks/search-${theme}.png`});}
  await page.locator('.game-title-link').filter({hasText:'検索テスト'}).click();await page.waitForFunction(()=>!busy);await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Game ready');
  for(const selector of ['#fullscreen','#reloadPlaying','#closePlayer']){
   const button=page.locator(selector);await button.scrollIntoViewIfNeeded();const box=await button.boundingBox();assert(box.height>=48);
   assert(await button.evaluate(e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return e===hit||e.contains(hit);}),`${selector}: covered ${width}/${font}`);
  }
  assert(await page.locator('#player').evaluate(e=>e.scrollWidth<=e.clientWidth+2),`player overflow ${width}/${font}`);
  if(theme==='dark'&&width===1280){
   await page.locator('#fullscreen').click();await page.waitForFunction(()=>document.fullscreenElement?.id==='gameViewport');
   await page.evaluate(()=>document.exitFullscreen());await page.waitForFunction(()=>!document.fullscreenElement);
   await page.evaluate(()=>document.querySelector('#gameViewport').requestFullscreen=()=>Promise.reject(new Error('全画面を許可できません')));
   await page.locator('#fullscreen').click();await expect(page.locator('#playerStatus')).toHaveText('全画面を許可できません（エラー番号 GP-4002）');
   await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Game ready');
   await page.evaluate(()=>{const frame=document.querySelector('#gameViewport');frame.requestFullscreen=undefined;frame.webkitRequestFullscreen=undefined;});
   await page.locator('#fullscreen').click();
   await expect(page.locator('#playerStatus')).toContainText('この環境では全画面表示を利用できません');
   await page.evaluate(()=>{document.querySelector('#gameViewport').webkitRequestFullscreen=()=>{window.legacyFullscreenRequested=true;};});
   await page.locator('#fullscreen').click();
   assert.equal(await page.evaluate(()=>window.legacyFullscreenRequested),true);
   await page.evaluate(()=>delete document.querySelector('#gameViewport').webkitRequestFullscreen);
   await page.evaluate(()=>delete document.querySelector('#gameViewport').requestFullscreen);
  }
  await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();cases++;
 }
 await page.emulateMedia({reducedMotion:'reduce'});await page.locator('.card').first().hover();assert.equal(await page.locator('.card').first().evaluate(e=>getComputedStyle(e).transform),'none');
 // Exercise pagination using real folder entries, then keyboard tag changes in Player too.
 await page.evaluate(async()=>{for(let i=0;i<125;i++)await library.writeFile(root,'Bulk-'+String(i).padStart(3,'0')+'.html','<h1>Bulk fixture</h1>');await refresh();});
 await expect(page.locator('.card')).toHaveCount(batch);for(let visible=batch;visible<127;){await page.locator('#loadMore').click();visible=Math.min(127,visible+batch);await expect(page.locator('.card')).toHaveCount(visible);}await expect(page.locator('#loadMore')).toBeHidden();assert.equal(new Set(await page.locator('.game-title-link').allTextContents()).size,127);
 const lastCard=page.locator('.game-title-link').last();
 const lastTitle=await lastCard.innerText();
 await lastCard.click();
 await expect(page.frameLocator('#frame').locator('h1')).toBeVisible();
 await page.locator('#reloadPlaying').click();
 await page.waitForFunction(()=>!busy&&!playerRequest);
 await expect(page.frameLocator('#frame').locator('h1')).toBeVisible();
 await page.locator('#closePlayer').click();
 await expect(page.locator('.card')).toHaveCount(127);
 await expect(lastCard).toHaveText(lastTitle);
 await expect(lastCard).toBeFocused();

 await page.locator('#search').fill('Bulk');await expect(page.locator('#count')).toHaveText('125');await page.locator('#clearFilters').click();await expect(page.locator('.card')).toHaveCount(batch);
 const peer=await context.newPage();peer.on('pageerror',e=>errors.push(e.message));await peer.goto('http://127.0.0.1:'+server.address().port+'/player');await expect(peer.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await peer.evaluate(async()=>{const folder=await(await navigator.storage.getDirectory()).getDirectoryHandle('検索追加検証');window.showDirectoryPicker=async()=>folder;});await peer.locator('#setupFolder').click();await peer.waitForFunction(()=>!busy);await peer.locator('#search').focus();await peer.keyboard.press('Tab');await expect(peer.locator('#filterDetails summary')).toBeFocused();await peer.keyboard.press('Enter');
 const playerTag=peer.locator('#tagFilters').getByRole('button',{name:'パズル',exact:true});await playerTag.focus();for(const key of ['Enter','Space','Enter','Space']){await peer.keyboard.press(key);await expect(playerTag).toBeFocused();}await expect(playerTag).toHaveAttribute('aria-pressed','false');await expect(peer.locator('#count')).toHaveText('127');await peer.close();
 assert.deepEqual(errors,[]);console.log(`Search/readability passed: ${cases} theme/viewport/font cases; keyboard opening and repeated tag changes in both editions, 127-game pagination without duplicates, zero results, clear, tag search, control hit targets, fullscreen entry/exit and denial preserving play, repeated play/return. Native picker remains simulated.`);
}finally{await context?.close();await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});}
