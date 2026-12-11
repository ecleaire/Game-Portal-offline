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
const pdf={name:'説明.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF\n')};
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
  await creator.locator('#post summary').filter({hasText:'添付ファイル（任意）'}).click();
  await creator.locator('#postAttachments').setInputFiles([image,pdf]);
  await creator.locator('#confirmPost').click();
  await expect(creator.locator('#edit')).toBeVisible();
  await creator.waitForFunction(()=>!busy);
  await creator.locator('#editAttachments').click();
  const dialog=creator.locator('#attachments');
  await expect(dialog.getByText('画像（1 / 10）')).toBeVisible();
  await expect(dialog.getByText('PDF（1 / 10）')).toBeVisible();
  await dialog.getByRole('button',{name:'操作.pngを見る'}).click();
  await expect.poll(()=>creator.locator('#attachmentImage').evaluate(img=>img.naturalWidth)).toBe(1);
  creator.once('dialog',event=>event.accept());
  await dialog.getByRole('button',{name:'操作.pngを削除'}).click();
  await expect(dialog.getByText('画像（0 / 10）')).toBeVisible();
  await creator.locator('#attachmentFiles').setInputFiles({...image,name:'追加.PNG'});
  await creator.locator('#addAttachments').click();
  await expect(dialog.getByText('追加.PNG')).toBeVisible();
  await dialog.getByRole('button',{name:'閉じる',exact:true}).click();
  await creator.locator('#cancelEdit').click();
  const player=await connect('player');
  await player.locator('.game-title-link').click();
  await expect(player.frameLocator('#frame').locator('h1')).toHaveText('Game body');
  await player.locator('#playAttachments').click();
  await expect(player.locator('#attachmentEditor')).toBeHidden();
  const playerFiles=player.locator('#attachments');
  await expect(playerFiles.getByText('追加.PNG')).toBeVisible();
  await expect(playerFiles.getByRole('button',{name:/を削除/})).toHaveCount(0);
  const [download]=await Promise.all([player.waitForEvent('download'),playerFiles.getByRole('button',{name:'説明.pdfをダウンロード'}).click()]);
  assert.equal(download.suggestedFilename(),pdf.name);
  assert.deepEqual(await readFile(await download.path()),pdf.buffer);
  await playerFiles.locator('[data-close]').click();
  await expect(player.locator('#frame')).toBeFocused();
  await player.locator('#playAttachments').click();
  await expect(playerFiles.getByText('追加.PNG')).toBeVisible();
  await player.keyboard.press('Escape');
  await expect(player.locator('#frame')).toBeFocused();
  console.log('Attachments passed: optional submission, image preview, individual deletion and addition, read-only Player and PDF download.');
}finally{
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
  await rm(profile,{recursive:true,force:true});
}
