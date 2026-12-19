import {examplePDF} from './example-pdf.mjs';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium,expect} from '@playwright/test';

const pages={
  '/creator':await readFile('HTML/クリエイター用/GAME-PORTAL.html'),
  '/player':await readFile('HTML/プレイ用/GAME-PORTAL-PLAY.html'),
};
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(pages[req.url]);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const profile=await mkdtemp(join(tmpdir(),'portal-attachments-'));
const browser=await chromium.launchPersistentContext(profile,{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,headless:true});
const image={name:'操作.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jwS8AAAAASUVORK5CYII=','base64')};
const pdf={name:'説明.pdf',mimeType:'application/pdf',buffer:examplePDF(true)};
async function connect(role){
  const page=await browser.newPage();
  await page.goto('http://127.0.0.1:'+server.address().port+'/'+role);
  await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:20000});
  await page.evaluate(async()=>{
    const folder=await(await navigator.storage.getDirectory()).getDirectoryHandle('attachments-test',{create:true});
    window.showDirectoryPicker=async()=>folder;
  });
  await page.locator('#setupFolder').click();
  await page.waitForFunction(()=>!busy&&!!root);
  return page;
}

try{
  await browser.addInitScript(()=>{
    FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';
    FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';
  });
  const creator=await connect('creator');
  await creator.locator('#postButton').click();
  await creator.locator('#postFiles').setInputFiles({name:'Test.html',mimeType:'text/html',buffer:Buffer.from('<h1>Game body</h1>')});
  await creator.locator('#post summary').filter({hasText:'ゲーム資料を追加（任意）'}).click();
  await creator.locator('#postAttachments').setInputFiles([image,pdf]);
  await creator.locator('#confirmPost').click();
  await expect(creator.locator('#edit')).toBeVisible();
  await creator.waitForFunction(()=>!busy);
  await expect(creator.locator('#edit .game-format')).toHaveText('HTML');
  await expect(creator.locator('.card .game-format')).toHaveText('HTML');
  await creator.locator('#editAttachments').click();
  const dialog=creator.locator('#attachments');
  await expect(dialog.getByText('画像（1 / 10）')).toBeVisible();
  await expect(dialog.getByText('PDF（1 / 10）')).toBeVisible();
  await expect(creator.locator('#pendingMaterials')).toBeHidden();
  await creator.locator('#materialsDrop').evaluate(el=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File(['sample'],'demo.jpg'));
    dataTransfer.items.add(new File(['sample'],'manual.pdf'));
    el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
  });
  await expect(dialog.locator('#pendingCount')).toContainText('2件');
  await dialog.getByRole('button',{name:'demo.jpgを選択から外す'}).click();
  await expect(dialog.locator('#pendingCount')).toContainText('1件');
  creator.once('dialog',prompt=>prompt.dismiss());
  await dialog.locator('[data-close]').click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'manual.pdfを選択から外す'}).click();
  await expect(dialog.locator('#pendingMaterials')).toBeHidden();
  await dialog.getByRole('button',{name:'操作.pngを見る'}).click();
  await expect.poll(()=>creator.locator('#attachmentImage').evaluate(img=>img.naturalWidth)).toBe(1);
  // A reopen in the same turn must not inherit the previous preview.
  assert.equal(await creator.evaluate(()=>{
    document.querySelector('#attachments').close();
    document.querySelector('#editAttachments').click();
    return document.querySelector('#attachmentPreview').hidden;
  }),true);
  await expect(dialog.getByText('画像（1 / 10）')).toBeVisible();
  // Simulate a slow read that finishes only after deletion on shared storage.
  await creator.evaluate(()=>{
    const read=attachmentTools.readAttachment;
    attachmentTools.readAttachment=async(...args)=>{
      const blob=await read(...args);
      await new Promise(resolve=>window.releasePreview=resolve);
      return blob;
    };
  });
  await dialog.getByRole('button',{name:'操作.pngを見る'}).click();
  await creator.waitForFunction(()=>!!window.releasePreview);
  creator.once('dialog',event=>event.accept());
  await dialog.getByRole('button',{name:'操作.pngを削除'}).click();
  await expect(dialog.getByText('画像（0 / 10）')).toBeVisible();
  await creator.evaluate(async()=>{releasePreview();await new Promise(resolve=>setTimeout(resolve,0));});
  await expect(creator.locator('#attachmentPreview')).toBeHidden();
  await creator.locator('#attachmentTrash').click();
  await expect(dialog.getByRole('button',{name:'操作.pngを復元'})).toBeVisible();
  await dialog.getByRole('button',{name:'操作.pngを復元'}).click();
  await expect(creator.locator('#attachmentStatus')).toContainText('復元しました');
  await creator.locator('#attachmentTrash').click();
  await expect(dialog.getByText('画像（1 / 10）')).toBeVisible();
  // Delay an old listing, then add a file. The old result must not replace the new list.
  await dialog.locator('[data-close]').click();
  await creator.evaluate(()=>{
    const list=attachmentTools.listAttachments;
    attachmentTools.listAttachments=async(...args)=>{
      attachmentTools.listAttachments=list;
      const rows=await list(...args);
      await new Promise(resolve=>window.releaseList=resolve);
      return rows;
    };
  });
  await creator.locator('#editAttachments').click();
  await creator.waitForFunction(()=>!!window.releaseList);
  await creator.locator('#attachmentFiles').setInputFiles({...image,name:'追加.PNG'});
  await creator.locator('#addAttachments').click();
  await expect(dialog.locator('#attachmentList').getByText('追加.PNG')).toBeVisible();
  await creator.evaluate(async()=>{releaseList();await new Promise(resolve=>setTimeout(resolve,0));});
  await expect(dialog.locator('#attachmentList').getByText('追加.PNG')).toBeVisible();
  await creator.evaluate(()=>{
    const list=attachmentTools.listAttachments;
    attachmentTools.listAttachments=async()=>{
      attachmentTools.listAttachments=list;
      throw new DOMException('offline','NetworkError');
    };
  });
  await creator.waitForFunction(()=>!busy);
  await creator.locator('#attachmentFiles').setInputFiles({...pdf,name:'別紙.pdf'});
  await creator.locator('#addAttachments').click();
  await expect(creator.locator('#attachmentStatus')).toContainText('追加しました');
  await expect(creator.locator('#attachmentStatus')).toContainText('一覧');
  await expect(creator.locator('#attachmentFiles')).toHaveValue('');
  await dialog.locator('[data-close]').click();
  await creator.locator('#editAttachments').click();
  await expect(dialog.getByText('別紙.pdf')).toBeVisible();
  await dialog.getByRole('button',{name:'説明.pdfを上へ'}).click();
  await expect(dialog.locator('#attachmentStatus')).toContainText('表示順を保存');
  await creator.waitForFunction(()=>!busy);
  await dialog.locator('[data-close]').click();
  await creator.locator('#editAttachments').click();
  await expect(dialog.locator('.attachment-row span').nth(1)).toHaveText('説明.pdf');
  const labels=dialog.locator('.attachment-row span[draggable=true]');
  const before=await labels.allTextContents();
  assert.ok(before.length>=3);
  await dialog.locator('.material-order strong').first().dragTo(labels.nth(2));
  await expect(labels).toHaveText([before[1],before[2],before[0],...before.slice(3)]);
  await creator.waitForFunction(()=>!busy);
  await dialog.locator('[data-close]').click();
  await creator.locator('#editAttachments').click();
  await expect(labels.nth(2)).toHaveText(before[0]);
  await labels.nth(2).dragTo(labels.first());
  await expect(labels).toHaveText(before);
  await creator.waitForFunction(()=>!busy);
  // Expire only the post-delete display read. A late response cannot undo the result.
  await creator.evaluate(()=>{
    const list=attachmentTools.listAttachments;
    attachmentTools.listAttachments=async()=>{
      attachmentTools.listAttachments=list;
      await new Promise(resolve=>window.finishStalledList=resolve);
      return [];
    };
    const deadline=readTasks.readIdleDeadline;
    readTasks.readIdleDeadline=(ms,expire)=>{
      if(ms===30000) window.expireList=expire;
      return deadline(ms,expire);
    };
  });
  creator.once('dialog',event=>event.accept());
  await dialog.getByRole('button',{name:'別紙.pdfを削除'}).click();
  await creator.waitForFunction(()=>!!window.finishStalledList);
  await creator.evaluate(()=>expireList());
  await creator.waitForFunction(()=>!busy);
  await expect(creator.locator('#attachmentStatus')).toContainText('削除しました');
  await expect(creator.locator('#attachmentStatus')).toContainText('エラー番号');
  await creator.evaluate(()=>finishStalledList());
  await dialog.getByRole('button',{name:'閉じる',exact:true}).click();
  await creator.locator('#cancelEdit').click();
  const player=await connect('player');
  const materials=player.locator('.card-materials');
  await expect(materials).toBeHidden();
  // Exercise the underlying read-only viewer independently of the hidden card control.
  const openViewer=()=>player.evaluate(()=>openAttachments(games[0]));
  await openViewer();
  await expect(player.locator('#attachments').getByText('画像 1',{exact:true})).toBeVisible();
  await expect(player.locator('#attachments').getByRole('button',{name:'PDF 1をダウンロード'})).toBeVisible();
  await expect(player.locator('#attachmentEditor')).toBeHidden();
  await player.evaluate(()=>{
    const original = attachmentTools.readAttachment;
    attachmentTools.readAttachment = async()=>{
      attachmentTools.readAttachment = original;
      return new Blob([new Uint8Array([137,80,78,71,13,10,26,10])],{type:'image/png'});
    };
  });
  const view = player.locator('#attachments').getByRole('button',{name:'画像 1を見る'});
  await view.click();
  await expect(player.locator('#attachmentStatus')).toContainText('画像を表示できません');
  await expect(player.locator('#attachmentPreview')).toBeHidden();
  await view.click();
  await expect(player.locator('#attachmentPreview')).toBeVisible();
  await expect(player.locator('#player')).toBeHidden();
  await player.keyboard.press('Escape');
  await expect(player.locator('#attachments')).toBeHidden();
  await player.evaluate(()=>{
    const list=attachmentTools.listAttachments;
    attachmentTools.listAttachments=async(...args)=>{
      if(args[3]===false && activePlay){
        attachmentTools.listAttachments=list;
        throw Error('temporary listing failure');
      }
      return list(...args);
    };
  });
  // A reaction during the file read must not leave focus on the old frame.
  await player.evaluate(()=>{
    const read=readHtmlEntry;
    readHtmlEntry=async(...args)=>{
      readHtmlEntry=read;
      await new Promise(resolve=>window.resumeEntryRead=resolve);
      return read(...args);
    };
  });
  await player.locator('.game-title-link').click();
  await player.waitForFunction(()=>!!window.resumeEntryRead);
  const support=player.locator('#playReactions [data-key=support]');
  await support.click({timeout:3000});
  await expect(support.locator('strong')).toHaveText('1');
  await player.evaluate(()=>resumeEntryRead());
  await expect(player.frameLocator('#frame').locator('h1')).toHaveText('Game body');
  await player.waitForFunction(()=>!gameLoading);
  await expect(player.locator('#frame')).toBeFocused({timeout:2000});
  const bootBody=player.frameLocator('#frame').locator('body');
  await bootBody.evaluate(el=>document.addEventListener('keydown',event=>el.dataset.bootKey=event.code,{once:true}));
  await player.keyboard.press('ArrowRight');
  await expect(bootBody).toHaveAttribute('data-boot-key','ArrowRight');
  await player.evaluate(()=>{
    const get=Storage.prototype.getItem;
    const key=reactionPrefix(localLibrary)+openedGame.id;
    Storage.prototype.getItem=function(k){
      if(k===key)throw new DOMException('temporary read failure','SecurityError');
      return get.call(this,k);
    };
    try{
      showReactionStrip(cardCache.get(openedGame.path).node.querySelector('.react-open'),openedGame);
      showPlayReactions(openedGame);
    }finally{Storage.prototype.getItem=get;}
  });
  const supportStrip=player.locator('.card .react-open span').last();
  await expect(supportStrip).toContainText('–');
  await player.getByRole('button',{name:'リアクションを再読み込み'}).click();
  await expect(supportStrip).toContainText('1');
  await expect(player.locator('#frame')).toBeFocused();
  await expect(bootBody).toHaveAttribute('data-boot-key','ArrowRight');
  await expect(support.locator('strong')).toHaveText('1');
  await expect(player.locator('.game-format')).toHaveCount(0);
  await expect(player.locator('#guideToggle')).toHaveText('資料を再読み込み');
  await player.evaluate(()=>{
    const list=attachmentTools.listAttachments;
    attachmentTools.listAttachments=async(...args)=>{
      const files=await list(...args);
      attachmentTools.listAttachments=list;
      // The stored key from the first listing disappears before the read.
      return files.map(f=>f.kind==='image'?{...f,key:'removed'}:f);
    };
    window.originalGameFrame=document.querySelector('#frame');
  });
  await player.locator('#guideToggle').click();
  await expect(player.locator('#guideRetry')).toBeVisible();
  await player.locator('#guideSelect').selectOption({index:2});
  await expect(player.locator('#guideRetry')).toBeVisible();
  const checkGameInput=async()=>{
    const body=player.frameLocator('#frame').locator('body');
    await body.evaluate(el=>{
      delete el.dataset.received;
      document.addEventListener('keydown',e=>el.dataset.received=e.code,{once:true});
    });
    await player.keyboard.press('Space');
    await expect(body).toHaveAttribute('data-received','Space',{timeout:2000});
    await expect(player.locator('#playGuide')).toBeVisible();
  };
  await player.locator('#guideRetry').click();
  await checkGameInput();
  await expect(player.locator('#guideImage')).toHaveAttribute('alt','画像 2');
  await expect(player.locator('#guideSelect')).toHaveValue('2');
  await player.locator('#guideSelect').selectOption({index:0});
  await expect(player.locator('#guideRetry')).toBeHidden();
  assert.ok(await player.evaluate(()=>window.originalGameFrame===document.querySelector('#frame')));
  await expect(player.locator('#guideImage')).toBeVisible();
  await expect(player.locator('#guideSelect option')).toHaveText([/画像 1$/,/PDF 1$/,/画像 2$/]);
  await expect(player.locator('#guideImage')).toHaveAttribute('alt','画像 1');
  await expect(player.locator('#updatePlayingReason')).toBeEmpty();
  await expect(player.locator('#playSaveStatus')).toBeHidden();
  // Replace the share identity between file read and display, then restore it.
  await player.evaluate(()=>{
    const read=attachmentTools.readAttachment,load=library.loadLibraryId;
    attachmentTools.readAttachment=async(...args)=>{
      const data=await read(...args);
      attachmentTools.readAttachment=read;
      library.loadLibraryId=async()=>{library.loadLibraryId=load;return 'replacement';};
      return data;
    };
  });
  await player.locator('#guideSelect').selectOption({index:2});
  await expect(player.locator('#guideRetry')).toBeVisible();
  await expect(player.locator('#guideImage')).toBeHidden();
  await player.locator('#guideRetry').click();
  await expect(player.locator('#guideImage')).toHaveAttribute('alt','画像 2');
  await player.locator('#guideSelect').selectOption({index:0});
  await expect(player.locator('#guideImage')).toBeVisible();
  assert.ok(await player.evaluate(()=>window.originalGameFrame===document.querySelector('#frame')));
  // Simulate a mouse choice without opening the platform's native popup.
  const choices=player.locator('#guideSelect');
  await choices.focus();
  await choices.dispatchEvent('mousedown',{button:0,detail:1});
  await choices.selectOption({index:2});
  await checkGameInput();
  await expect(choices).toHaveValue('2');
  await choices.focus();
  await player.keyboard.press('Home');
  await expect(choices).toHaveValue('0');
  await expect(choices).toBeFocused();
  const keyboardToggle=player.locator('#guideToggle');
  await keyboardToggle.focus();
  await player.keyboard.press('Enter');
  await expect(keyboardToggle).toBeFocused();
  await player.keyboard.press('Enter');
  await expect(keyboardToggle).toBeFocused();
  await expect(player.locator('#guideImage')).toBeVisible();
  const box=async id=>player.locator(id).boundingBox();
  const guideButton=player.locator('#guideFullscreen');
  await expect(guideButton).toHaveText('全画面表示');
  expect(await guideButton.evaluate(async button=>{
    const panel=document.querySelector('#playGuide');
    let current=null,release;
    const gate=new Promise(resolve=>{release=resolve;});
    Object.defineProperty(document,'fullscreenElement',{configurable:true,get:()=>current});
    panel.requestFullscreen=async()=>{await gate;current=panel;document.dispatchEvent(new Event('fullscreenchange'));};
    document.exitFullscreen=async()=>{current=null;document.dispatchEvent(new Event('fullscreenchange'));};
    try{
      const entering=button.onclick();
      await button.onclick();
      release();
      await entering;
      return !current&&!panel.classList.contains('guide-expanded');
    }finally{
      delete panel.requestFullscreen;
      delete document.exitFullscreen;
      delete document.fullscreenElement;
    }
  })).toBe(true);
  await guideButton.click();
  await expect(guideButton).toHaveText('全画面解除');
  await expect.poll(async()=> (await box('#playGuide')).width).toBeGreaterThan(player.viewportSize().width*.95);
  await guideButton.click();
  await expect(guideButton).toHaveText('全画面表示');
  await player.waitForFunction(()=>!guideTransition);
  await checkGameInput();
  await player.locator('#guideToggle').click();
  await player.locator('#guideToggle').click();
  await checkGameInput();
  await expect(player.locator('#guideImage')).toBeVisible();
  assert.ok((await box('#guideImage')).height>200);
  assert.deepEqual(await player.locator('#playReactions').evaluate(el=>[getComputedStyle(el).paddingTop,getComputedStyle(el).paddingBottom]),['30px','30px']);
  const oldSize=player.viewportSize();
  for(const [width,height] of [[801,600],[820,540],[1280,720],[1920,1080],[1366,768]]){
    await player.setViewportSize({width,height});
    for(const open of [true,false,true]){
      if(await player.locator('#playGuide').isVisible()!==open)await player.locator('#guideToggle').click();
      const frame=await box('#frame');
      assert.ok(frame.height>200 && Math.abs(frame.width-frame.height*16/9)<2,JSON.stringify(frame));
      assert.ok(frame.y+frame.height<=height+1);
      if(open){
        const guide=await box('#playGuide');
        if(width===801){
          const title=await box('#playerTitle'),toggle=await box('#guideToggle');
          assert.ok(toggle.y<title.y+title.height && title.y<toggle.y+toggle.height,'toolbar wrapped at 801px');
        }
        assert.ok(guide.x>=frame.x+frame.width-1 && guide.y+guide.height<=height+1);
      }
    }
  }
  await player.setViewportSize({width:1900,height:1168});
  await expect.poll(async()=> (await box('#playGuide')).height).toBeGreaterThan(890);
  await player.setViewportSize(oldSize);
  const frameBox=await box('#frame');
  assert.ok((await box('#playGuide')).x>=frameBox.x+frameBox.width-1);
  await expect(player.locator('#guideClose')).toHaveCount(0);
  await expect(player.locator('#guideToggle')).toHaveText('資料を閉じる');
  await player.locator('#guideToggle').click();
  await expect(player.locator('#guideToggle')).toHaveText('資料を開く');
  await expect(player.locator('#playGuide')).toBeHidden();
  // The exit hint can make height the limiting dimension even with the guide open.
  const expanded=await box('#frame'),available=await box('#gameViewport');
  assert.ok(available.width>frameBox.width && expanded.width>=frameBox.width-1);
  assert.ok(Math.abs(expanded.width-Math.min(available.width,available.height*16/9))<2);
  await expect(player.locator('#exitToList')).toBeInViewport();
  await player.locator('#guideToggle').click();
  await expect(player.locator('#guideImage')).toBeVisible();
  // A late PDF failure cannot replace a newly selected image.
  await player.evaluate(()=>{
    const original=pdfPreview.showPDFInFrame;
    pdfPreview.showPDFInFrame=async()=>{
      pdfPreview.showPDFInFrame=original;
      await new Promise(resolve=>window.releasePdf=resolve);
      throw Error('late PDF failure');
    };
  });
  await player.locator('#guideSelect').selectOption({index:1});
  await player.waitForFunction(()=>!!window.releasePdf);
  await player.locator('#guideSelect').selectOption({index:0});
  await expect(player.locator('#guideImage')).toBeVisible();
  await player.evaluate(()=>releasePdf());
  await expect(player.locator('#guideRetry')).toBeHidden();
  await expect(player.locator('#guidePdf')).toBeHidden();
  await expect(player.locator('#guideImage')).toBeVisible();
  // Fail the first render of pages one and two in the isolated PDF fixture.
  await player.locator('#guidePdf').evaluate(frame=>{
    const descriptor=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'srcdoc');
    Object.defineProperty(frame,'srcdoc',{configurable:true,set(value){
      delete this.srcdoc;
      descriptor.set.call(this,value.replace('page = await pdf.getPage(',
        "if(sheet.dataset.number!=='3'&&!sheet.failedOnce){sheet.failedOnce=true;throw Error('temporary canvas failure');} page = await pdf.getPage("));
    }});
  });
  await player.locator('#guideSelect').selectOption({index:1});
  const pdfView=player.frameLocator('#guidePdf');
  await expect(pdfView.locator('#page')).toHaveText('1 / 3',{timeout:20000});
  const retryFirst=pdfView.getByRole('button',{name:'1ページ目を再読み込み'});
  await expect(retryFirst).toBeVisible();
  await pdfView.locator('#forward').click();
  await expect(pdfView.locator('#page')).toHaveText('2 / 3');
  await pdfView.locator('#back').press('Enter');
  await expect(pdfView.locator('main')).toBeFocused();
  await player.keyboard.press('ArrowDown');
  await expect.poll(()=>pdfView.locator('main').evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
  await retryFirst.focus();
  await player.keyboard.press('Enter');
  await expect(pdfView.locator('main')).toBeFocused();
  await expect(pdfView.locator('section').first().locator('canvas')).toBeVisible();
  await pdfView.locator('#forward').click();
  await expect(pdfView.locator('#page')).toHaveText('2 / 3');
  await pdfView.getByRole('button',{name:'2ページ目を再読み込み'}).click({timeout:10000});
  await expect(pdfView.locator('section').nth(1).locator('canvas')).toBeVisible();
  await expect(player.locator('#playGuide')).toHaveAttribute('data-orientation','landscape');
  assert.ok(await player.evaluate(()=>window.originalGameFrame===document.querySelector('#frame')));
  for(const expanded of [false,true,false]){
    if(expanded!==await player.locator('#playGuide').evaluate(el=>el.classList.contains('guide-expanded')))await guideButton.click();
    await expect(pdfView.locator('#page')).toHaveText('2 / 3');
    const sheet=pdfView.locator('section').nth(1).locator('canvas');
    await expect(sheet).toBeVisible();
    assert.ok(await sheet.evaluate(c=>c.clientWidth<=document.querySelector('main').clientWidth+1 && c.getContext('2d').getImageData(5,5,1,1).data[0]===255));
  }
  await player.locator('#guideSelect').selectOption({index:0});
  await expect(player.locator('#guideImage')).toBeVisible();
  await player.locator('#guideSelect').selectOption({index:1});
  await expect(pdfView.locator('#page')).toHaveText('2 / 3',{timeout:20000});
  await player.locator('#guideToggle').click();
  await player.locator('#guideToggle').click();
  await expect(pdfView.locator('#page')).toHaveText('2 / 3',{timeout:20000});
  await pdfView.locator('#forward').press('Enter');
  await expect(pdfView.locator('#page')).toHaveText('3 / 3');
  await expect(pdfView.locator('main')).toBeFocused();
  await expect(pdfView.locator('section').nth(2).locator('canvas')).toBeVisible();
  await expect(player.locator('#playGuide')).toHaveAttribute('data-orientation','portrait');
  await pdfView.locator('main').evaluate(el=>el.scrollTop=el.children[2].offsetTop+el.children[2].offsetHeight*.25);
  const fraction=()=>pdfView.locator('main').evaluate(el=>(el.scrollTop-el.children[2].offsetTop)/el.children[2].offsetHeight);
  await expect.poll(fraction).toBeGreaterThan(.20);
  await player.locator('#guideToggle').click();
  await player.locator('#guideToggle').click();
  await expect(pdfView.locator('#page')).toHaveText('3 / 3',{timeout:20000});
  await expect(pdfView.locator('section').nth(2).locator('canvas')).toBeVisible();
  await expect.poll(fraction).toBeCloseTo(.25,1);
  for(const label of ['全画面解除','全画面表示']){
    await guideButton.click();
    await expect(guideButton).toHaveText(label);
    await expect(pdfView.locator('#page')).toHaveText('3 / 3');
    await expect.poll(fraction).toBeCloseTo(.25,1);
  }
  await player.locator('#reloadPlaying').click();
  await player.waitForFunction(()=>!busy&&!playerRequest&&!gameLoading);
  await expect(pdfView.locator('#page')).toHaveText('3 / 3',{timeout:20000});
  await expect.poll(fraction).toBeCloseTo(.25,1);
  await player.locator('#guideSelect').selectOption({index:2});
  await expect(player.locator('#guideImage')).toHaveAttribute('alt','画像 2');
  // An incomplete listing while closed must not replace the last viewed file.
  await player.locator('#guideToggle').click();
  await player.evaluate(()=>{
    const list=attachmentTools.listAttachments;
    attachmentTools.listAttachments=async(...args)=>{
      if(args[3]===false&&activePlay){
        attachmentTools.listAttachments=list;
        return (await list(...args)).filter(file=>file.kind==='pdf');
      }
      return list(...args);
    };
  });
  await player.locator('#reloadPlaying').click();
  await player.waitForFunction(()=>!busy&&!playerRequest&&!gameLoading);
  await expect(player.locator('#guideSelect option')).toHaveCount(1);
  await expect(player.locator('#playGuide')).toBeHidden();
  await player.locator('#guideToggle').click();
  await expect(player.locator('#guideSelect')).toHaveValue('2');
  await expect(player.locator('#guideImage')).toBeVisible();
  // A temporarily missing share can look like an empty attachments directory.
  await player.evaluate(()=>{
    const list=attachmentTools.listAttachments;
    attachmentTools.listAttachments=async(...args)=>{
      if(args[3]===false&&activePlay){
        attachmentTools.listAttachments=list;
        return [];
      }
      return list(...args);
    };
  });
  await player.locator('#reloadPlaying').click();
  await player.waitForFunction(()=>!busy&&!playerRequest&&!gameLoading);
  await expect(player.locator('#guideToggle')).toHaveText('資料を再読み込み');
  await player.evaluate(()=>{window.beforeGuideRecovery=document.querySelector('#frame');});
  await player.locator('#guideToggle').click();
  await expect(player.locator('#guideSelect')).toHaveValue('2');
  await expect(player.locator('#guideImage')).toBeVisible();
  assert.ok(await player.evaluate(()=>window.beforeGuideRecovery===document.querySelector('#frame')));
  // Restart again while the previous session is still waiting for the guide list.
  await player.evaluate(()=>{
    const list=attachmentTools.listAttachments;
    attachmentTools.listAttachments=async(...args)=>{
      if(args[3]===false&&activePlay){
        attachmentTools.listAttachments=list;
        await new Promise(resolve=>{window.releaseGuideList=resolve;});
        return [];
      }
      return list(...args);
    };
  });
  await player.locator('#reloadPlaying').click();
  await player.waitForFunction(()=>window.releaseGuideList&&!busy&&!playerRequest&&!gameLoading);
  await player.locator('#reloadPlaying').click();
  await player.waitForFunction(()=>!busy&&!playerRequest&&!gameLoading);
  await player.evaluate(()=>window.releaseGuideList());
  await expect(player.locator('#guideSelect')).toHaveValue('2');
  await expect(player.locator('#guideImage')).toBeVisible();
  await player.locator('#guideToggle').click();
  await player.locator('#reloadPlaying').click();
  await player.waitForFunction(()=>!busy&&!playerRequest&&!gameLoading);
  await expect(player.locator('#guideToggle')).toBeVisible();
  await expect(player.locator('#playGuide')).toBeHidden();
  await player.locator('#guideToggle').click();
  await expect(player.locator('#guideImage')).toHaveAttribute('alt','画像 2');
  await expect(player.locator('#guideImage')).toBeVisible();
  // Reordering on another PC should preserve the selected file by key.
  await player.locator('#guideToggle').click();
  await player.evaluate(()=>{
    const list=attachmentTools.listAttachments;
    attachmentTools.listAttachments=async(...args)=>{
      attachmentTools.listAttachments=list;
      return (await list(...args)).reverse();
    };
  });
  await player.locator('#guideToggle').click();
  await expect(player.locator('#guideSelect')).toHaveValue('0');
  await expect(player.locator('#guideImage')).toHaveAttribute('alt','画像 1');
  await player.locator('#guideToggle').click();
  await player.evaluate(()=>{
    const list=attachmentTools.listAttachments;
    attachmentTools.listAttachments=async(...args)=>{
      if(args[3]===false&&activePlay){
        attachmentTools.listAttachments=list;
        throw new Error('share disconnected during restart');
      }
      return list(...args);
    };
  });
  await player.locator('#reloadPlaying').click();
  await expect(player.locator('#guideToggle')).toHaveText('資料を再読み込み');
  await player.locator('#guideToggle').click();
  await expect(player.locator('#guideImage')).toBeVisible();
  await expect(player.locator('#guideSelect')).toHaveValue('2');
  await expect(player.locator('#guideSelect')).toBeEnabled();
  const size=player.viewportSize();
  await player.setViewportSize({width:390,height:800});
  const narrow=await box('#frame');
  assert.ok(narrow.width>200&&Math.abs(narrow.width-narrow.height*16/9)<2,JSON.stringify(narrow));
  assert.ok((await box('#playGuide')).y>=(await box('#frame')).y+(await box('#frame')).height-1);
  await player.setViewportSize(size);
  await expect(player.locator('#playAttachments')).toBeHidden();
  // Keyboard shortcuts must still work when PDF controls own focus.
  await player.locator('#guideSelect').selectOption({index:1});
  await expect(pdfView.locator('#page')).toHaveText('3 / 3',{timeout:20000});
  await guideButton.click();
  await player.waitForFunction(()=>guideExpanded()&&!guideTransition);
  await pdfView.locator('main').focus();
  await player.keyboard.press('Alt+Enter');
  await expect(guideButton).toHaveText('全画面表示',{timeout:2500});
  await player.waitForFunction(()=>!guideTransition);
  await expect(player.locator('#player')).toBeVisible();
  await pdfView.locator('#back').focus();
  await player.keyboard.press('Alt+l');
  await expect(player.locator('#player')).toBeHidden();
  await player.waitForFunction(()=>!busy&&!closingPlayer);
  await openViewer();
  await expect(player.locator('#attachmentEditor')).toBeHidden();
  await expect(player.locator('#attachmentTrash')).toBeHidden();
  const playerFiles=player.locator('#attachments');
  await expect(playerFiles.getByText('画像 1',{exact:true})).toBeVisible();
  await expect(playerFiles.getByRole('button',{name:'別紙.pdfをダウンロード'})).toHaveCount(0);
  await expect(playerFiles.getByRole('button',{name:/を削除/})).toHaveCount(0);
  const [download]=await Promise.all([player.waitForEvent('download'),playerFiles.getByRole('button',{name:'PDF 1をダウンロード'}).click()]);
  assert.equal(download.suggestedFilename(),'PDF 1.pdf');
  assert.deepEqual(await readFile(await download.path()),pdf.buffer);
  await playerFiles.locator('[data-close]').click();
  await expect(playerFiles).toBeHidden();
  await expect(player.locator('.game-format')).toHaveCount(0);
  await openViewer();
  await expect(playerFiles.getByText('画像 1',{exact:true})).toBeVisible();
  await player.keyboard.press('Escape');
  await expect(playerFiles).toBeHidden();
  console.log('Attachments passed: optional submission, image preview, individual deletion and addition, read-only Player and PDF download.');
}finally{
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
  await rm(profile,{recursive:true,force:true});
}
