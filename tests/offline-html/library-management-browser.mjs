import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium,expect} from '@playwright/test';

function examplePDF() {
  const commands = '0 0.5 1 rg 20 20 160 160 re f';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 5 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>',
    '<< /Length ' + commands.length + ' >>\nstream\n' + commands + '\nendstream',
  ];
  objects.push(objects[2].replace('200 200','200 80'));
  let body = '%PDF-1.7\n';
  const offsets = [0];
  objects.forEach((object,i) => {
    offsets.push(body.length);
    body += (i+1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  const start = body.length;
  body += 'xref\n0 5\n0000000000 65535 f \n' +
    offsets.slice(1).map(offset => String(offset).padStart(10,'0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(body);
}

const launcher = await readFile('HTML/クリエイター用/GAME-PORTAL.html');
const server = createServer((_request,response) => {
  response.setHeader('Content-Type','text/html; charset=utf-8');
  response.end(launcher);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
try {
  const page = await browser.newPage({viewport:{width:800,height:720}});
  const pageErrors = [];
  page.on('pageerror',error=>{pageErrors.push(error.message);console.error(error.message);});
  page.on('console',message=>{if(message.type()==='error'||message.type()==='warning')console.error(message.text());});
  page.on('dialog',dialog=>dialog.type()==='prompt'?dialog.accept('教室作品'):dialog.accept());
  await page.goto('http://127.0.0.1:' + server.address().port);
  await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:20000});
  await page.evaluate(async()=>{
    const storage = await navigator.storage.getDirectory();
    window.sourceFolder = await storage.getDirectoryHandle('Games',{create:true});
    window.classFolder = await storage.getDirectoryHandle('Class',{create:true});
    window.backupFolder = await storage.getDirectoryHandle('Backup',{create:true});
    FileSystemDirectoryHandle.prototype.queryPermission = async ()=>'granted';
    FileSystemDirectoryHandle.prototype.requestPermission = async ()=>'granted';
    await library.ensureLibraryId(sourceFolder);
    await library.writeFile(sourceFolder,'Game.html','<h1>Game</h1><script>const c=new AudioContext();const create=c.createGain.bind(c);c.createGain=()=>window.testGain=create();c.createOscillator().connect(c.destination);</script>');
    window.showDirectoryPicker = async ()=>sourceFolder;
  });
  await page.locator('#setupFolder').click();
  const gameLink = page.locator('.game-title-link');
  await gameLink.click();
  const game = page.frameLocator('#frame');
  await expect(game.locator('h1')).toHaveText('Game');
  await page.locator('#playerMoreTools summary').click();
  await page.locator('#muteGame').click();
  await expect.poll(()=>game.locator('body').evaluate(()=>testGain.gain.value)).toBe(0);
  await page.locator('#muteGame').click();
  await expect.poll(()=>game.locator('body').evaluate(()=>testGain.gain.value)).toBe(1);
  await page.locator('#pinGame').click();
  await expect(page.locator('#pinGame')).toHaveAttribute('aria-pressed','true');
  await page.locator('#setFavoriteFolder').click();
  await expect(page.locator('#setFavoriteFolder')).toContainText('教室作品');

  await page.locator('#editPlaying').click();
  await page.locator('#editNoSave').check();
  await page.locator('#editEnvironment').fill('HTML');
  await page.locator('#editAuthor').fill('テスト作者');
  await page.locator('#editGroup').fill('A教室');
  await page.locator('#saveGameSettings').click();
  await expect(page.locator('#playerCredits')).toContainText('テスト作者');
  await page.evaluate(async()=>{
    window.savedGameId=activePlay.game.id;
    await localState.writeLocalSave(localLibrary,savedGameId,{level:'kept'});
    window.noSaveReads=0;
    for(const [obj,key] of [[localState,'loadLocalSave'],[sharedSaves,'syncSave']]){
      const original=obj[key];obj[key]=(...args)=>{window.noSaveReads++;return original(...args);};
    }
  });
  await page.locator('#reloadPlaying').click();
  await page.waitForFunction(()=>!busy&&!gameLoading&&activePlay?.game.noSave&&!!stopGame);
  await expect(page.locator('#restartOptions')).toBeHidden();
  await expect(page.locator('#saveTools')).toBeHidden();
  assert.equal(await page.evaluate(()=>window.noSaveReads),0);
  await page.evaluate(()=>{receiveSave(activePlay,{level:'ignore'});stopGame.waitForSaveMessages=()=>{throw Error('unexpected checkpoint');};});
  await page.locator('#closePlayer').click();
  await expect(page.locator('#player')).toBeHidden();
  assert.deepEqual(await page.evaluate(()=>localState.loadLocalSave(localLibrary,savedGameId)),{level:'kept'});
  await gameLink.click();
  await expect(game.locator('h1')).toHaveText('Game');
  await page.locator('#playAttachments').click();
  await page.locator('#attachmentFiles').setInputFiles({name:'Handout.pdf',mimeType:'application/pdf',buffer:examplePDF()});
  await page.locator('#addAttachments').click();
  await expect(page.frameLocator('#guidePdf').locator('#page')).toHaveText('1 / 2',{timeout:20000});
  await page.getByRole('button',{name:'Handout.pdfをPDF表示'}).click();
  await expect(page.frameLocator('#attachmentPdf').locator('#page')).toHaveText('1 / 2',{timeout:20000});
  assert.deepEqual(await page.frameLocator('#attachmentPdf').locator('canvas').first().evaluate(canvas=>{
    return [...canvas.getContext('2d').getImageData(canvas.width/2,canvas.height/2,1,1).data];
  }),[0,128,255,255]);
  // A failed PDF must release its iframe and keep the download action usable.
  await page.locator('#attachmentFiles').setInputFiles({
    name:'Broken.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF\n'),
  });
  await page.locator('#addAttachments').click();
  await page.getByRole('button',{name:'Broken.pdfをPDF表示'}).click();
  await expect(page.locator('#attachmentStatus')).toContainText('PDFを表示できませんでした',{timeout:20000});
  await expect(page.locator('#attachmentPdf')).toBeHidden();
  await expect(page.getByRole('button',{name:'Broken.pdfをダウンロード'})).toBeEnabled();
  await page.getByRole('button',{name:'Handout.pdfをPDF表示'}).click();
  await expect(page.frameLocator('#attachmentPdf').locator('#page')).toHaveText('1 / 2',{timeout:20000});
  await page.locator('#attachments [data-close]').click();

  const guide=page.locator('#guideSelect');
  await guide.selectOption({index:await guide.locator('option').evaluateAll(items=>items.findIndex(o=>o.textContent.includes('Handout.pdf')))});
  const guidePage=page.frameLocator('#guidePdf').locator('#page');
  await expect(guidePage).toHaveText('1 / 2',{timeout:20000});
  const viewer=page.frameLocator('#guidePdf');
  const scrollToSecond=async()=>{
    await viewer.locator('main').evaluate(el=>el.scrollTop=el.children[1].offsetTop);
    await expect(guidePage).toHaveText('2 / 2');
    await expect(viewer.locator('section').nth(1).locator('canvas')).toBeVisible();
    await viewer.locator('#back').click();
    await expect(guidePage).toHaveText('1 / 2');
  };
  await scrollToSecond();
  const pdfHandle=await guidePage.elementHandle();
  await page.locator('#guideFullscreen').click();
  await expect(page.locator('#guideFullscreen')).toHaveText('全画面解除');
  await scrollToSecond();
  await page.locator('#guideFullscreen').click();
  await expect(page.locator('#guideFullscreen')).toHaveText('全画面表示');
  assert.ok(await pdfHandle.evaluate(node=>node.isConnected));
  await page.evaluate(()=>{window.showDirectoryPicker = async ()=>classFolder;});
  await page.locator('#sharePlaying').click();
  await expect(page.locator('#status')).toContainText('教室用フォルダーに共有しました');
  const shared = await page.evaluate(async ()=>{
    const [entry] = await library.scan(classFolder,{games:{}});
    return {title:entry.title, author:entry.author, attachments:await attachmentTools.listAttachments(classFolder,entry.id)};
  });
  assert.deepEqual(shared,{title:'Game',author:'テスト作者',attachments:[]});
  await page.locator('#deletePlaying').click();
  await expect(gameLink).toHaveCount(0);
  await page.locator('#settingsButton').click();
  await page.locator('#gameTrashButton').click();
  await expect(page.locator('#gameTrash')).toContainText('Game');
  await page.locator('#gameTrash').getByRole('button',{name:'一覧に戻す'}).click();
  await expect(page.locator('#gameTrashRows')).toContainText('削除した作品はありません');
  await page.locator('#gameTrash [data-close]').click();
  await page.locator('#libraryBackupButton').click();
  await page.evaluate(()=>{window.showDirectoryPicker = async ()=>backupFolder;});
  await page.locator('#chooseBackupDestination').click();
  await page.locator('#startLibraryBackup').click();
  await expect(page.locator('#backupProgress')).toContainText('バックアップ完了');
  const archived = await page.evaluate(async ()=>{
    for await (const snapshot of backupFolder.values()) {
      const result = await snapshot.getDirectoryHandle('library');
      return await (await library.getFile(result,'Game.html')).text();
    }
  });
  await page.evaluate(()=>{window.showDirectoryPicker = async ()=>(await navigator.storage.getDirectory()).getDirectoryHandle('other-backup',{create:true});});
  await page.locator('#chooseBackupDestination').click();
  await expect(page.locator('#backupDestination')).toHaveText('other-backup');
  await expect(page.locator('#backupProgress')).toBeEmpty();
  await page.locator('#libraryBackup [data-close]').click();
  await page.locator('#distributeLibrary').click();
  await page.locator('#makeDistribution').click();
  await expect(page.locator('#distributionSteps')).toBeVisible();
  await expect(page.locator('#distributionResult')).toContainText('class-');
  assert.match(archived,/<h1>Game<\/h1>/);
  assert.deepEqual(pageErrors,[]);
  console.log('Library completion passed: volume, local organization and statistics, author, rendered PDF, class copy, recoverable deletion and verified backup.');
} finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
