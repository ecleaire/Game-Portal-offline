import {chromium,expect} from '@playwright/test';
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import assert from 'node:assert/strict';
const server=createServer((req,res)=>{
 if(!['/GAME-PORTAL.html','/GAME-PORTAL-PLAY.html'].includes(req.url))return res.writeHead(404).end();
 res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});createReadStream(req.url.slice(1)).pipe(res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
try{
 const ctx=await browser.newContext(),c=await ctx.newPage(),p=await ctx.newPage();
 const url='http://127.0.0.1:'+server.address().port+'/GAME-PORTAL';
 for(const page of [c,p]){
   page.on('pageerror',e=>console.log(e.message));
   await page.goto(url+(page===p?'-PLAY':'')+'.html');
   await page.waitForSelector('html[data-ready=true]',{timeout:8000});
   await page.evaluate(async()=>{
     FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';
     FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';
     window.showDirectoryPicker=async()=>navigator.storage.getDirectory();
   });
 }
 await p.click('header [data-screen-lock]');
 await p.evaluate(()=>document.querySelector('#settingsButton').click());
 assert.equal(await p.locator('#settings').evaluate(el=>el.open),false);
 await p.click('header [data-screen-lock]');
 await p.click('#appFull');
 await expect(p.locator('#appFull')).toHaveText('全画面解除');
 await p.click('#appFull');
 await expect(p.locator('#appFull')).toHaveText('アプリ全画面');
 await c.evaluate(async()=>{
   const folder=await navigator.storage.getDirectory();
   await library.ensureLibraryId(folder);
   await library.writeFile(folder,'MyGame.html','<h1>Hello</h1>');
   await connect(folder);
   editingEnabled=true;
 });
 await c.click('#settingsButton');
 await c.click('#profileEditor summary',{timeout:4000});
 await c.selectOption('#profileTheme','light');await c.selectOption('#profileSize','compact');
 await c.locator('#eventTools summary').click();
 await c.selectOption('#idleMinutes','5');await c.check('#warmGames');
 await c.evaluate(()=>$('#profileVolume').value='35');
 const download=c.waitForEvent('download');await c.click('#exportProfile');
 const path=await (await download).path();
 await c.click('#publishProfile');
 await expect(c.locator('#profileStatus')).toContainText('保存しました');
 await p.evaluate(async()=>{localStorage.setItem('test-sentinel','keep');await connect(await navigator.storage.getDirectory());});
 await p.click('#settingsButton');
 await expect(p.locator('#profileEditor')).toHaveCount(0);
 await expect(p.locator('#eventTools')).toBeHidden();
 await expect(p.locator('#importProfile')).toBeVisible();
 const read=()=>p.evaluate(()=>[currentProfile(),localStorage.getItem('test-sentinel'),games.length]);
 const expected=[{type:'game-portal-player-v1',theme:'light',size:'compact',volume:35,idle:'5',warm:true,event:false},'keep',1];
 assert.deepEqual(await read(),expected);
 await p.setInputFiles('#importProfile',path);
 await expect(p.locator('#profileStatus')).toContainText('適用しました');
 await p.setInputFiles('#importProfile',{name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...expected[0],path:'bad'}))});
 await expect(p.locator('#profileStatus')).toContainText('失敗');
 assert.deepEqual(await read(),expected);
 await p.reload();await p.waitForSelector('html[data-ready=true]');
 await expect(p.locator('html')).toHaveAttribute('data-theme','light');
 console.log('Settings roundtrip passed');
}finally{await browser.close();server.close()}
