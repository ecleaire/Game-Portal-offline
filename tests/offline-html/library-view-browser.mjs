import {chromium,expect} from '@playwright/test';
import {readFile,mkdtemp,rm,mkdir} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createServer} from 'node:http';import assert from 'node:assert/strict';
const html=await readFile('GAME-PORTAL.html'),playerHtml=await readFile('GAME-PORTAL-PLAY.html'),server=createServer((q,r)=>r.end(q.url==='/player'?playerHtml:html));await new Promise(r=>server.listen(0,'127.0.0.1',r));const dir=await mkdtemp(join(tmpdir(),'library-view-')),context=await chromium.launchPersistentContext(dir,{headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
try{await context.addInitScript(()=>{if(top!==window)return;FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';localStorage.setItem('game-portal.remember-folder','false');});const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));const url='http://127.0.0.1:'+server.address().port;
 // Retain keyboard and concurrent preference-write tests for the hidden legacy control.
 const connect=async()=>{
   if(page.url().endsWith('/player'))await page.addStyleTag({content:'.card .favorite-button{display:block!important}'});
await page.evaluate(async()=>{window.fixtureRoot=await(await navigator.storage.getDirectory()).getDirectoryHandle('library-ui',{create:true});window.showDirectoryPicker=async()=>fixtureRoot;});await page.locator('#settingsButton').click();await page.locator('#chooseFolder').click();await page.waitForFunction(()=>!busy);};
 await page.goto(url);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await page.evaluate(async()=>{const root=await(await navigator.storage.getDirectory()).getDirectoryHandle('library-ui',{create:true});await library.ensureLibraryId(root);for(const name of ['Alpha','Beta'])await library.writeFile(root,name+'.html','<h1>'+name+'</h1><button onclick="localStorage.score=42">Save</button><div id="status"><progress id="status-progress" style="display:block"></progress><div id="status-notice"></div></div><script>addEventListener("load",()=>setTimeout(()=>document.querySelector("progress").remove(),120))</script>');});await connect();
 // Exercise the player on an existing library, without giving it creator privileges.
 const playerPage=await context.newPage();
 await playerPage.addInitScript(()=>{
  if(top!==window)window.readOutput=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'volume').get;
 });
 try{
  const openPlayerLibrary=async()=>{
  await playerPage.goto(url+'/player');
  await expect(playerPage.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});
  await playerPage.evaluate(async()=>{const folder=await(await navigator.storage.getDirectory()).getDirectoryHandle('library-ui');window.showDirectoryPicker=async()=>folder;});
  await playerPage.locator('#settingsButton').click();
  await playerPage.locator('#chooseFolder').click();
  await playerPage.waitForFunction(()=>!busy);
  };
  await openPlayerLibrary();
  const links=playerPage.locator('.game-title-link');
  await expect(links).toHaveText(['Alpha','Beta']);
  await expect(playerPage.locator('.card .favorite-button:visible,.card .card-materials:visible')).toHaveCount(0);
  await expect(playerPage.locator('.card .react-open:visible')).toHaveCount(2);
  const togglePin=async pressed=>{
   await playerPage.getByRole('link',{name:'Beta',exact:true}).click();
   await expect(playerPage.frameLocator('#frame').locator('h1')).toHaveText('Beta');
   await playerPage.waitForFunction(()=>!busy);
   await playerPage.locator('#playerMoreTools summary').click();
   if(pressed){
    const body=playerPage.frameLocator('#frame').locator('body');
    await body.evaluate(()=>{
     window.sound=document.body.appendChild(new Audio());
     sound.volume=0.7;
     window.keys=0;
     window.addEventListener('keydown',e=>{if(e.key==='ArrowLeft')keys++;});
    });
    await playerPage.locator('#muteGame').click();
    await expect.poll(()=>body.evaluate(()=>readOutput.call(sound))).toBe(0);
    const levels=()=>body.evaluate(()=>[readOutput.call(sound),readOutput.call(extra),sound.volume]);
    await body.evaluate(()=>{
     sound.volume=0.4;
     window.extra=new Audio();
     extra.play().catch(()=>{});
    });
    assert.deepEqual(await levels(),[0,0,0.4]);
    await playerPage.locator('#muteGame').click();
    await expect.poll(levels).toEqual([0.4,1,0.4]);
    const adjust=value=>playerPage.locator('#gameVolume').evaluate((input,n)=>{
     input.value=n;input.dispatchEvent(new Event('input'));
    },value);
    await adjust(50);
    await expect.poll(levels).toEqual([0.2,0.5,0.4]);
    await adjust(100);
    await expect.poll(levels).toEqual([0.4,1,0.4]);
    await playerPage.locator('#playerMoreTools summary').click();
    await playerPage.keyboard.press('ArrowLeft');
    await expect.poll(()=>body.evaluate(()=>keys)).toBe(1);
    await body.evaluate(()=>{
     window.commands=[];
     window.addEventListener('keydown',event=>commands.push(event.code));
    });
    await expect(playerPage.locator('#playReactions button')).toHaveCount(5);
    await expect(playerPage.locator('#reactionPrompt')).toBeVisible();
    const sizes=await playerPage.evaluate(()=>['#fullscreen','#playReactions button'].map(sel=>getComputedStyle(document.querySelector(sel)).fontSize));
    assert.equal(sizes[0],sizes[1]);
    const cheer=playerPage.locator('#playReactions [data-key=support]');
    await cheer.click();await cheer.click();
    await expect(cheer.locator('strong')).toHaveText('2');
    await playerPage.evaluate(()=>{
      const game=openedGame;
      const conflict={...game,identityConflict:true};
      const button=document.createElement('button');
      showReactionStrip(button,conflict);
      if(!button.disabled)throw Error('Duplicate ID exposed card counts');
      showPlayReactions(conflict);
      const row=document.querySelector('#playReactions');
      if(document.querySelector('#reactionPrompt').offsetHeight)throw Error('Prompt visible without reactions');
      if(!row.hidden)throw Error('Duplicate ID exposed play counts');
      row.querySelector('[data-key=support]').click();
      showPlayReactions(game);
    });
    await expect(cheer.locator('strong')).toHaveText('2');
    const reactionKey=await playerPage.evaluate(()=>reactionPrefix(localLibrary)+openedGame.id);
    await cheer.focus();
    await page.evaluate(key=>{window.previousVote=localStorage.getItem(key);localStorage.removeItem(key);},reactionKey);
    await expect(cheer.locator('strong')).toHaveText('0');
    await page.evaluate(key=>localStorage.setItem(key,previousVote),reactionKey);
    await expect(cheer.locator('strong')).toHaveText('2');
    await expect(cheer).toBeFocused();
    await playerPage.locator('#frame').focus();
    await expect(playerPage.locator('#frame')).toBeFocused();
    await expect(playerPage.locator('#reactions')).toBeHidden();
    for(const [button,dialog,close] of [

     ['#saveBackupsButton','#saveBackups','#saveBackups [data-close]']
    ]){
     if(dialog==='#saveBackups')await playerPage.locator('#playerMoreTools summary').click();
     for(const escape of [false,true]){
      await playerPage.locator(button).click();
      await expect(playerPage.locator(dialog)).toBeVisible();
      await playerPage.waitForFunction(()=>!busy);
      if(dialog==='#saveBackups' && escape){
       // Deliver a queued close from the previous opening after the new one.
       assert(await playerPage.evaluate(()=>{
        const target=saveBackupTarget;
        document.querySelector('#saveBackups').dispatchEvent(new Event('close'));
        return !!target && saveBackupTarget===target;
       }));
      }
      await body.evaluate(()=>commands.length=0);
      if(escape)await playerPage.keyboard.press('Escape');
      else await playerPage.locator(close).click();
      await playerPage.keyboard.press('ArrowRight');
      await playerPage.keyboard.press('Space');
      await expect(playerPage.locator(dialog)).toBeHidden();
      assert.deepEqual(await body.evaluate(()=>commands),['ArrowRight','Space']);
     }
    }
    await expect(playerPage.locator('#pinGame')).toBeVisible();
   }
   await playerPage.locator('#pinGame').click();
   await expect(playerPage.locator('#pinGame')).toHaveAttribute('aria-pressed',String(pressed));
   await playerPage.locator('#closePlayer').click();
   await expect(playerPage.locator('#player')).toBeHidden();
  };
  await togglePin(true);
  await expect(playerPage.locator('.card').filter({hasText:'Beta'}).locator('.react-open span')).toHaveText(['👍 0','✨ 0','😆 0','🎮 0','📣 2']);
  await expect(links).toHaveText(['Beta','Alpha']);
  await openPlayerLibrary();
  await expect(links).toHaveText(['Beta','Alpha']);
  const view=playerPage.locator('#libraryView'),sort=playerPage.locator('#sortGames');
  await view.selectOption('recent');
  await expect(sort).toHaveValue('played');
  await view.selectOption('all');
  await expect(sort).toHaveValue('pinned');
  await togglePin(false);
  await expect(links).toHaveText(['Alpha','Beta']);
  await playerPage.locator('#filterDetails summary').click();
  await sort.selectOption('name-desc');
  await view.selectOption('recent');
  await playerPage.locator('#activeFilters .filter-chip').click();
  await expect(sort).toHaveValue('name-desc');
  await expect(links).toHaveText(['Beta','Alpha']);
 }finally{await playerPage.close();}
 await page.evaluate(async()=>{const l='c'.repeat(32),g='d'.repeat(32);await Promise.all([localState.updateGameView(l,g,{favorite:true}),localState.updateGameView(l,g,{played:true})]);const [v]=await localState.loadGameViews(l);if(!v.favorite||!v.lastPlayed)throw Error('Concurrent preference update lost');if((await localState.loadGameViews('e'.repeat(32))).length)throw Error('Library preference leak');});
 await expect(page.locator('.card')).toHaveCount(2);await page.locator('.card').filter({hasText:'Alpha'}).locator('.favorite-button').click();await expect(page.locator('.card').filter({hasText:'Alpha'}).locator('.favorite-button')).toHaveAttribute('aria-pressed','true');await page.locator('#libraryView').selectOption('favorites');await expect(page.locator('.card')).toHaveCount(1);
 await page.locator('#activeFilters').getByRole('button',{name:'表示：お気に入りを解除',exact:true}).click();await expect(page.locator('.card')).toHaveCount(2);await page.locator('#cardSize').selectOption('compact');await expect(page.locator('#games')).toHaveAttribute('data-size','compact');
 await page.evaluate(()=>{window.normalLoad=localState.loadLocalSave;localState.loadLocalSave=async(...args)=>{await new Promise(r=>window.releaseLoad=r);return normalLoad(...args);};});await page.locator('.game-title-link').filter({hasText:'Beta'}).click();await page.waitForFunction(()=>!!window.releaseLoad);await expect(page.locator('#loadStage')).toContainText('セーブを確認中');await expect(page.locator('#closePlayer')).toBeEnabled();await page.locator('#closePlayer').focus();await page.keyboard.press('Shift');await page.evaluate(()=>{localState.loadLocalSave=normalLoad;releaseLoad();});await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Beta');await page.waitForFunction(()=>!busy);await expect(page.locator('#fullscreen')).toBeVisible();await expect(page.locator('#reloadPlaying')).toBeVisible();await expect(page.locator('#closePlayer')).toBeVisible();
 await page.evaluate(()=>{window.normalWrite=localState.writeLocalSave;localState.writeLocalSave=async()=>{throw Error('Simulated full disk');};});
 await page.waitForFunction(()=>gameLoading===null);await expect(page.locator('#closePlayer')).toBeFocused();await page.frameLocator('#frame').getByRole('button',{name:'Save',exact:true}).click();await expect(page.locator('#playSaveText')).toContainText('未保存');await expect(page.locator('#retryLocalSave')).toBeVisible();await page.evaluate(()=>localState.writeLocalSave=normalWrite);await page.locator('#retryLocalSave').click();await expect(page.locator('#playSaveText')).toContainText('このPCに保存済み');await page.waitForFunction(()=>gameViews.get(openedGame.id)?.lastPlayed>0);await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();await page.locator('#libraryView').selectOption('recent');await expect(page.locator('.card')).toHaveCount(1);await expect(page.locator('.game-title-link')).toHaveText('Beta');await expect(page.locator('#sortGames')).toBeDisabled();
 await mkdir('offline-release/ui-checks',{recursive:true});await page.screenshot({path:'offline-release/ui-checks/library-recent.png'});
 await page.reload();await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await connect();await expect(page.locator('#cardSize')).toHaveValue('compact');await page.locator('#libraryView').selectOption('favorites');await expect(page.locator('.game-title-link')).toHaveText('Alpha');await page.locator('.favorite-button').focus();await page.keyboard.press('Enter');await expect(page.locator('.card')).toHaveCount(0);await expect(page.locator('#libraryView')).toBeFocused();await page.locator('#libraryView').selectOption('recent');await expect(page.locator('.game-title-link')).toHaveText('Beta');
 await page.goto(url+'/player');await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await connect();await page.locator('#libraryView').selectOption('recent');await expect(page.locator('.game-title-link')).toHaveText('Beta');await expect(page.locator('#postButton')).toBeHidden();await page.locator('.favorite-button').click();await expect(page.locator('.favorite-button')).toHaveAttribute('aria-pressed','true');
 await page.evaluate(()=>{window.normalViewWrite=localState.updateGameView;localState.updateGameView=async()=>{throw Error('Simulated preferences write failure');};});await page.locator('.favorite-button').click();await expect(page.locator('#viewPreferenceNotice')).toBeVisible();await expect(page.locator('.favorite-button')).toHaveAttribute('aria-pressed','true');await page.evaluate(()=>localState.updateGameView=normalViewWrite);await page.locator('#retryGameViews').click();await expect(page.locator('#viewPreferenceNotice')).toBeHidden();
 await page.evaluate(async()=>{window.normalViews=localState.loadGameViews;localState.loadGameViews=async()=>{throw Error('Simulated preferences unavailable');};viewsLibrary=null;await render();});await expect(page.locator('#viewPreferenceNotice')).toBeVisible();await page.evaluate(()=>localState.loadGameViews=normalViews);await page.locator('#retryGameViews').click();await expect(page.locator('#viewPreferenceNotice')).toBeHidden();await expect(page.locator('.favorite-button')).toHaveAttribute('aria-pressed','true');
 await page.locator('.game-title-link').click();await expect(page.frameLocator('#frame').locator('h1')).toHaveText('Beta');await page.waitForFunction(()=>!busy);const beforeLaunch=await page.evaluate(()=>gameViews.get(openedGame.id).lastPlayed);
 await page.evaluate(()=>{window.normalLaunch=nativeTools.launchNative;window.releaseLaunch=null;nativeTools.launchNative=async()=>new Promise(r=>window.releaseLaunch=r);openedGame={...openedGame,kind:'exe'};document.querySelector('#nativeLaunch').onclick();});await page.waitForFunction(()=>!!window.releaseLaunch);await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();await page.evaluate(()=>{nativeTools.launchNative=normalLaunch;releaseLaunch();});await page.waitForFunction(()=>!busy);await expect.poll(()=>page.evaluate(()=>Math.max(...[...gameViews.values()].map(v=>v.lastPlayed)))).toBeGreaterThan(beforeLaunch);
 const snapshot=()=>page.evaluate(async()=>{const out=[];async function walk(dir,prefix=''){for await(const entry of dir.values()){if(entry.kind==='directory')await walk(entry,prefix+entry.name+'/');else out.push([prefix+entry.name,await(await entry.getFile()).text()]);}}await walk(fixtureRoot);return JSON.stringify(out.sort((a,b)=>a[0].localeCompare(b[0])));});const filesBefore=await snapshot();
 await page.evaluate(()=>{window.normalViewWrite=localState.updateGameView;window.viewWriteCalls=0;localState.updateGameView=async(...args)=>{viewWriteCalls++;await new Promise(r=>window.releaseFavorite=r);return normalViewWrite(...args);};});
 await expect(page.locator('#cardSize')).toBeHidden();
 await expect(page.locator('#libraryView')).toBeVisible();
 await page.locator('#filterDetails summary').click();
 await expect(page.locator('#cardSize')).toBeHidden();
 await page.locator('.favorite-button').focus();await page.locator('.favorite-button').evaluate(b=>{b.click();b.click();});await page.waitForFunction(()=>!!window.releaseFavorite);assert.equal(await page.evaluate(()=>viewWriteCalls),1);await page.locator('#libraryView').focus();await page.evaluate(()=>{localState.updateGameView=normalViewWrite;releaseFavorite();});await expect(page.locator('.favorite-button')).toBeEnabled();await expect(page.locator('#libraryView')).toBeFocused();
 for(const width of [320,390,800,1280])for(const size of ['compact','normal','large']){await page.setViewportSize({width,height:800});await page.evaluate(size=>applyProfile({...currentProfile(),size},'テスト'),size);await expect(page.locator('#games')).toHaveAttribute('data-size',size);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await page.locator('.favorite-button').scrollIntoViewIfNeeded();assert(await page.locator('.favorite-button').evaluate(b=>{const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===b||b.contains(hit);}));}
 const peer=await context.newPage();peer.on('pageerror',e=>errors.push(e.message));await peer.goto(url+'/player');await expect(peer.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await peer.evaluate(async()=>{const r=await(await navigator.storage.getDirectory()).getDirectoryHandle('library-ui');window.showDirectoryPicker=async()=>r;});await peer.locator('#settingsButton').click();await peer.locator('#chooseFolder').click();await peer.waitForFunction(()=>!busy);
 const identity=await page.evaluate(()=>({library:localLibrary,game:games.find(g=>g.title==='Beta').id}));await Promise.all([page.evaluate(({library,game})=>localState.updateGameView(library,game,{favorite:true}),identity),peer.evaluate(({library,game})=>localState.updateGameView(library,game,{played:true}),identity)]);
 const record=await peer.evaluate(async({library,game})=>(await localState.loadGameViews(library)).find(v=>v.id===game),identity);assert.equal(record.favorite,true);assert(record.lastPlayed>0);await page.bringToFront();await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await expect(page.locator('.favorite-button')).toHaveAttribute('aria-pressed','true');await peer.close();
 assert.equal(await snapshot(),filesBefore);
 await page.locator('#libraryView').selectOption('all');await expect(page.locator('.card')).toHaveCount(2);await page.evaluate(()=>{window.normalParallelWrite=localState.updateGameView;window.parallelReleases={};localState.updateGameView=async(...args)=>{await new Promise(r=>parallelReleases[args[1]]=r);return normalParallelWrite(...args);};});
 const first=page.locator('.card').filter({hasText:'Alpha'}).locator('.favorite-button'),second=page.locator('.card').filter({hasText:'Beta'}).locator('.favorite-button');await first.focus();await page.keyboard.press('Enter');await second.focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>Object.keys(parallelReleases).length===2);await page.evaluate(()=>parallelReleases[games.find(g=>g.title==='Alpha').id]());await expect(first).toBeEnabled();await expect(first).not.toBeFocused();await page.evaluate(()=>{localState.updateGameView=normalParallelWrite;parallelReleases[games.find(g=>g.title==='Beta').id]();});await expect(second).toBeEnabled();await expect(second).toBeFocused();
 // An older refresh must not clear a newer error or resurrect an obsolete one.
 for(const rolePath of ['/player','/']){
  await page.goto(url+rolePath);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await connect();
 for(const olderFails of [false,true]){
  await page.evaluate(olderFails=>{window.normalRaceViews=localState.loadGameViews;window.raceViewCalls=0;window.releaseOlderViews=null;localState.loadGameViews=async(...args)=>{if(++raceViewCalls===1){const values=await normalRaceViews(...args);await new Promise(resolve=>window.releaseOlderViews=resolve);if(olderFails)throw Error('Older view read failed');return values;}if(!olderFails)throw Error('Newest view read failed');return normalRaceViews(...args);};viewsLibrary=null;window.olderViewRender=render();},olderFails);
  await page.waitForFunction(()=>!!releaseOlderViews);await page.evaluate(()=>render());
  if(olderFails)await expect(page.locator('#viewPreferenceNotice')).toBeHidden();else await expect(page.locator('#viewPreferenceNotice')).toBeVisible();
  await page.evaluate(async()=>{releaseOlderViews();await olderViewRender;localState.loadGameViews=normalRaceViews;});
  if(olderFails){await expect(page.locator('#viewPreferenceNotice')).toBeHidden();await expect(page.locator('.favorite-button').first()).toBeEnabled();}else{await expect(page.locator('#viewPreferenceNotice')).toBeVisible();await expect(page.locator('.favorite-button').first()).toBeDisabled();}
  if(!olderFails){await page.locator('#retryGameViews').click();await expect(page.locator('#viewPreferenceNotice')).toBeHidden();}
 }
 }
 // NAS thumbnail failures must not poison the card cache or block newer searches.
 for(const rolePath of ['/player','/']){
  await page.goto(url+rolePath);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await connect();
  await page.evaluate(async()=>{window.normalThumbnailRead=library.getFile;window.thumbnailCalls=0;library.getFile=async(...args)=>{if(args[1].startsWith('.gameportal/thumbnails/')){thumbnailCalls++;throw Error('Temporary NAS failure');}return normalThumbnailRead(...args);};games.find(g=>g.title==='Alpha').thumbnail=true;resetCards();await render();});
  await expect(page.locator('.card').filter({hasText:'Alpha'}).locator('img')).toHaveCount(0);
  await page.evaluate(async()=>{library.getFile=async(...args)=>args[1].startsWith('.gameportal/thumbnails/')?new File(['image'],'thumbnail.webp',{type:'image/webp'}):normalThumbnailRead(...args);await render();});
  await expect(page.locator('.card').filter({hasText:'Alpha'}).locator('img')).toHaveCount(1);
  await page.evaluate(()=>{resetCards();window.releaseThumbnail=null;library.getFile=async(...args)=>{if(args[1].startsWith('.gameportal/thumbnails/'))return new Promise(r=>window.releaseThumbnail=()=>r(new File(['old'],'thumbnail.webp')));return normalThumbnailRead(...args);};window.stalledRender=render();});
  await page.waitForFunction(()=>!!releaseThumbnail);
  await expect(page.locator('.game-title-link')).toHaveText(['Alpha','Beta'],{timeout:2000});
  await expect(page.locator('.card').filter({hasText:'Alpha'}).locator('img')).toHaveCount(0);
  await page.locator('#search').fill('Beta');await expect(page.locator('.game-title-link')).toHaveText(['Beta']);
  await page.evaluate(async()=>{await stalledRender;releaseThumbnail();library.getFile=normalThumbnailRead;});
  await expect(page.locator('.game-title-link')).toHaveText('Beta');
  await page.clock.install();
  await page.evaluate(()=>{document.querySelector('#search').value='';resetCards();library.getFile=async(...args)=>args[1].startsWith('.gameportal/thumbnails/')?new Promise(()=>{}):normalThumbnailRead(...args);window.timedRender=render();});
  await page.clock.fastForward(8100);await page.evaluate(()=>timedRender);await expect(page.locator('.card')).toHaveCount(2);
  await page.evaluate(async()=>{library.getFile=normalThumbnailRead;games.find(g=>g.title==='Alpha').thumbnail=false;await render();});await page.clock.resume();
  // Unchanged cards should not recalculate every tag's layout on every refresh.
  assert.equal(await page.evaluate(async()=>{
    games=games.map(game=>({...game,tags:['アクション','アドベンチャー','スコアアタック']}));
    await render();
    const original=Element.prototype.getBoundingClientRect;let measurements=0;
    Element.prototype.getBoundingClientRect=function(){if(this.matches('.game-tag,.game-tags-more'))measurements++;return original.call(this);};
    try{await render();await render();return measurements;}
    finally{Element.prototype.getBoundingClientRect=original;}
  }),0);
  await page.evaluate(()=>action(async()=>{throw new DOMException('A write was interrupted','AbortError');}));
  await expect(page.locator('#status')).toContainText('処理が中断');await expect(page.locator('#status')).not.toContainText('選択をキャンセル');await expect(page.locator('#operationErrorDetail')).toBeVisible();await expect(page.locator('#operationErrorText')).toContainText('OPERATION_ABORTED');
  await page.evaluate(()=>action(async()=>{throw new DOMException('Disk quota reached','QuotaExceededError');}));await expect(page.locator('#status')).toContainText('領域が不足');await expect(page.locator('#operationErrorText')).toContainText('STORAGE_FULL');
  await page.evaluate(()=>reportError(new Error('<img src=x onerror="window.errorMarkupExecuted=true">')));assert.equal(await page.locator('#operationErrorText img').count(),0);assert.equal(await page.evaluate(()=>window.errorMarkupExecuted),undefined);
  await page.evaluate(()=>action(async()=> '操作が完了しました。'));await expect(page.locator('#operationErrorDetail')).toBeHidden();await expect(page.locator('#operationErrorText')).toBeEmpty();
 }
 // Metadata refreshes replace cards while a preference write may still be
 // pending. The replacement must remain disabled and regain keyboard focus.
 for(const rolePath of ['/player','/'])for(const fail of [false,true]){
  await page.goto(url+rolePath);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await connect();
  const id=await page.evaluate(async()=>{const game=games.find(g=>g.title==='Beta');await localState.updateGameView(localLibrary,game.id,{favorite:false});viewsLibrary=null;await render();window.normalReplacementWrite=localState.updateGameView;window.replacementWrites=0;window.releaseReplacementWrite=null;localState.updateGameView=async(...args)=>{if('favorite'in args[2]){replacementWrites++;await new Promise(r=>window.releaseReplacementWrite=r);if(window.failReplacementWrite)throw Error('Preference write failed');}return normalReplacementWrite(...args);};return game.id;});
  await page.evaluate(fail=>window.failReplacementWrite=fail,fail);
  const button=page.locator('.favorite-button[data-game-id="'+id+'"]');await button.focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>!!releaseReplacementWrite);
  await page.evaluate(async()=>{games=games.map(g=>g.title==='Beta'?{...g,title:'Beta updated'}:g);await render();writeControls();});
  await expect(button).toBeDisabled();await button.evaluate(node=>node.click());assert.equal(await page.evaluate(()=>replacementWrites),1);
  await page.evaluate(async id=>{await localState.updateGameView(localLibrary,id,{played:true});},id);
  await page.evaluate(()=>{localState.updateGameView=normalReplacementWrite;releaseReplacementWrite();});
  await expect(button).toBeEnabled();await expect(button).toHaveAttribute('aria-label',/Beta updated/);await expect(button).toHaveAttribute('aria-pressed',String(!fail));await expect(button).toBeFocused();
  assert((await page.evaluate(async id=>(await localState.loadGameViews(localLibrary)).find(v=>v.id===id).lastPlayed,id))>0);
  if(fail)await expect(page.locator('#viewPreferenceNotice')).toBeVisible();else await expect(page.locator('#viewPreferenceNotice')).toBeHidden();
 }
 // A successful preference write must not hide a newer read/write failure.
 for(const rolePath of ['/player','/']){
  await page.goto(url+rolePath);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await connect();
  await page.evaluate(async()=>{const g=games.find(g=>g.title==='Alpha');await localState.updateGameView(localLibrary,g.id,{favorite:false});viewsLibrary=null;await render();window.raceAlpha=g.id;window.savedPreferenceWrite=localState.updateGameView;window.savedPreferenceRead=localState.loadGameViews;window.releasePreferenceWrite=null;localState.updateGameView=async(...args)=>{if('favorite'in args[2])await new Promise(r=>window.releasePreferenceWrite=r);return savedPreferenceWrite(...args);};});
  const alpha=page.locator('.card').filter({hasText:'Alpha'}).locator('.favorite-button'),beta=page.locator('.card').filter({hasText:'Beta'}).locator('.favorite-button');
  await alpha.click();await page.waitForFunction(()=>!!releasePreferenceWrite);
  await page.evaluate(async()=>{localState.loadGameViews=async()=>{throw Error('New preference read failed');};viewsLibrary=null;await render();});await expect(page.locator('#viewPreferenceNotice')).toBeVisible();
  await page.evaluate(()=>{localState.updateGameView=savedPreferenceWrite;releasePreferenceWrite();});await expect(alpha).toHaveAttribute('aria-pressed','true');await expect(page.locator('#viewPreferenceNotice')).toBeVisible();await expect(page.locator('#viewPreferenceMessage')).toContainText('New preference read failed');
  await page.evaluate(()=>localState.loadGameViews=savedPreferenceRead);await page.locator('#retryGameViews').click();await expect(alpha).toBeEnabled();await expect(page.locator('#viewPreferenceNotice')).toBeHidden();
  await page.evaluate(()=>{window.releasePreferenceWrite=null;localState.updateGameView=async(...args)=>{if(args[1]===raceAlpha)await new Promise(r=>window.releasePreferenceWrite=r);else throw Error('Other game preference write failed');return savedPreferenceWrite(...args);};});
  await alpha.click();await page.waitForFunction(()=>!!releasePreferenceWrite);await beta.click();await expect(page.locator('#viewPreferenceMessage')).toContainText('Other game preference write failed');
  await page.evaluate(()=>{localState.updateGameView=savedPreferenceWrite;releasePreferenceWrite();});await expect(alpha).toHaveAttribute('aria-pressed','false');await expect(page.locator('#viewPreferenceNotice')).toBeVisible();await expect(page.locator('#viewPreferenceMessage')).toContainText('Other game preference write failed');
  await page.locator('#retryGameViews').click();await expect(page.locator('#viewPreferenceNotice')).toBeHidden();
  await page.evaluate(()=>{window.releasePreferenceRead=null;localState.loadGameViews=async(...args)=>{const values=await savedPreferenceRead(...args);await new Promise(r=>window.releasePreferenceRead=r);return values;};viewsLibrary=null;window.pendingPreferenceRender=render();localState.updateGameView=async()=>{throw Error('Newer preference write failed');};});
  await page.waitForFunction(()=>!!releasePreferenceRead);await beta.click();await expect(page.locator('#viewPreferenceMessage')).toContainText('Newer preference write failed');
  await page.evaluate(async()=>{localState.loadGameViews=savedPreferenceRead;releasePreferenceRead();await pendingPreferenceRender;localState.updateGameView=savedPreferenceWrite;});await expect(page.locator('#viewPreferenceNotice')).toBeVisible();await expect(page.locator('#viewPreferenceMessage')).toContainText('Newer preference write failed');
  await page.locator('#retryGameViews').click();await expect(page.locator('#viewPreferenceNotice')).toBeHidden();
 }
 // A delayed write belongs to its original library, even after a folder switch.
 for(const rolePath of ['/player','/'])for(const fail of [false,true]){
  await page.goto(url+rolePath);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await connect();
  await page.evaluate(async fail=>{const game=games.find(g=>g.title==='Alpha');await localState.updateGameView(localLibrary,game.id,{favorite:false});viewsLibrary=null;await render();window.oldPreferenceIdentity={library:localLibrary,game:game.id};window.originalFolderWrite=localState.updateGameView;window.finishOldFolderWrite=null;localState.updateGameView=async(...args)=>{await new Promise(resolve=>window.finishOldFolderWrite=resolve);if(fail)throw Error('Old folder preference failure');return originalFolderWrite(...args);};const other=await(await navigator.storage.getDirectory()).getDirectoryHandle('other-library',{create:true});const management=await other.getDirectoryHandle('.gameportal',{create:true});for(const [dir,name,text]of [[management,'library-id.json',JSON.stringify({schema:1,id:'f'.repeat(32)})],[other,'Other.html','<h1>Other game</h1>'],[other,'GAME-PORTAL-PLAY.html','launcher'],[other,'GAME-PORTAL-PLAY.exe','launcher']]){const writer=await(await dir.getFileHandle(name,{create:true})).createWritable();await writer.write(text);await writer.close();}window.showDirectoryPicker=async()=>other;},fail);
  await page.locator('.card').filter({hasText:'Alpha'}).locator('.favorite-button').click();await page.waitForFunction(()=>!!finishOldFolderWrite);
  await page.locator('#settingsButton').click();await page.locator('#chooseFolder').click();await page.waitForFunction(()=>!busy);await expect(page.locator('#folderName')).toHaveText('other-library');await expect(page.locator('.game-title-link')).toHaveText('Other');await expect(page.locator('#viewPreferenceNotice')).toBeHidden();
  await page.evaluate(()=>{localState.updateGameView=originalFolderWrite;finishOldFolderWrite();});await page.waitForFunction(()=>favoriteWrites.size===0);
  await expect(page.locator('#viewPreferenceNotice')).toBeHidden();await expect(page.locator('.favorite-button')).toHaveAttribute('aria-pressed','false');
  assert.equal(await page.evaluate(async()=>{const {library,game}=oldPreferenceIdentity;return (await localState.loadGameViews(library)).find(v=>v.id===game).favorite;}),!fail);
 }
 assert.equal(await snapshot(),filesBefore);
 assert.deepEqual(errors,[]);console.log('Library view UI passed: individual view reset, favorites persistence/removal, recent play, compact preference, priority controls, actual save status, keyboard focus recovery, no focus stealing across pending writes, duplicate-click suppression, 12 size/viewport cases, independent windows, no game-folder writes obsolete read success/failure isolation, thumbnail failure recovery, search cancellation of stalled thumbnails and bounded thumbnail waits, abort/quota classification, safe diagnostics and stale-error clearing, replacement-card write guards, keyboard focus recovery and preservation of newer preference failures in both editions.');
}finally{await context.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
