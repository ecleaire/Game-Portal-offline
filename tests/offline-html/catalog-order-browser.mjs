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
  creator.setDefaultTimeout(6000);
  await creator.evaluate(async()=>{for(const name of ['Alpha','Beta','Gamma'])await library.writeFile(root,name+'.html','<h1>Game</h1>');});
  await creator.locator('#refresh').click();
  const titles=p=>p.locator('.card h2').allTextContents();
  await creator.waitForFunction(()=>!busy&&games.length===3);
  const initial=await titles(creator);
  assert.equal(initial.length,3);
  await creator.locator('#orderGames').click();
  const rows=creator.locator('#orderList li');
  await rows.first().dragTo(rows.last());
  await creator.locator('#orderSave').click();
  await creator.waitForFunction(()=>!busy);
  const expected=[initial[1],initial[2],initial[0]];
  assert.deepEqual(await titles(creator),expected);
  const player=await connect('player');
  await expect(player.locator('#orderGames')).toBeHidden();
  assert.deepEqual(await titles(player),expected);
  await creator.locator('#orderGames').click();
  await rows.first().locator('.down').click();
  await creator.locator('#orderCancel').click();
  await creator.locator('#refresh').click();
  await creator.waitForFunction(()=>!busy);
  assert.deepEqual(await titles(creator),expected);
  await player.keyboard.press('/');
  await expect(player.locator('#search')).toBeFocused();
  await player.keyboard.press('/');
  await expect(player.locator('#search')).toHaveValue('/');
  await player.locator('#search').fill('');
  await player.locator('.game-title-link').first().click();
  await expect(player.locator('#player')).toBeVisible();
  await player.locator('#closePlayer').focus();
  await player.keyboard.press('/');
  await expect(player.locator('#search')).not.toBeFocused();
  await player.locator('#closePlayer').click();
  await expect(player.locator('#player')).toBeHidden();
  console.log('Folder order passed: drag, player, cancel, refresh');
}finally{await browser.close();server.close();await rm(profile,{recursive:true,force:true});}
