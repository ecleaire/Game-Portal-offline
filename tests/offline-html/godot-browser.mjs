import {chromium,expect} from '@playwright/test';
import {readFile,mkdtemp,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createServer} from 'node:http';import {gzipSync} from 'node:zlib';import assert from 'node:assert/strict';
const version=process.argv.find(arg=>arg.startsWith('--version='))?.slice(10);
if(version && (!/^4\.(?:4|5|6|7|8)(?:\.\d+)?$/.test(version) || process.argv.includes('--large'))) throw Error('Expected --version=4.x[.y] for a standard Web export');
// A real, locally authored scene exported with Godot; the official engine
// is prepared separately and never included in the product/source archive.
const pages={creator:gzipSync(await readFile('HTML/クリエイター用/GAME-PORTAL.html')),player:gzipSync(await readFile('HTML/プレイ用/GAME-PORTAL-PLAY.html'))},large=process.argv.includes('--large'),game=await readFile(version?`.tools/godot/matrix/${version}.zip`:large?'.tools/godot/Godot-large.zip':'.tools/godot/Godot.zip');
const server=createServer((q,r)=>{const zip=q.url==='/fixture.zip',body=zip?game:pages[q.url.slice(1)];if(!body){r.writeHead(404);r.end();return;}r.writeHead(200,{'Content-Type':zip?'application/zip':'text/html; charset=utf-8',...(zip?{}:{'Content-Encoding':'gzip'})});r.end(body);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const temp=await mkdtemp(join(tmpdir(),'portal-godot-'));
// Match normal Chrome usage. Chromium can terminate an off-record renderer
// when OPFS handles and a WebGL/WASM game are torn down together.

try{for(const role of ['creator','player']){
 const context=await chromium.launchPersistentContext(join(temp,role),{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});try{
 await context.addInitScript(()=>{FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';});
 if(large)await context.addInitScript(()=>{
   Object.defineProperty(navigator,'deviceMemory',{get:()=>4});
   Object.defineProperty(navigator,'hardwareConcurrency',{get:()=>2});
   if(window===parent){
     window.addEventListener('message',e=>{
       if(e.data?.type==='offline-bootstrap-ready')e.source.postMessage({type:'other-message'},'*');
     });
   }else{
     const create=URL.createObjectURL.bind(URL);
     window.testUrlSizes=[];
     URL.createObjectURL=blob=>{testUrlSizes.push(blob.size);return create(blob);};
   }
 });
 const page=await context.newPage(),logs=[],errors=[],external=[];page.on('console',m=>logs.push(m.text()));page.on('pageerror',e=>errors.push(e.message));page.on('crash',()=>errors.push('Browser renderer crashed'));if(large){const cdp=await context.newCDPSession(page);await cdp.send('Emulation.setCPUThrottlingRate',{rate:4});}await page.goto('http://127.0.0.1:'+server.address().port+'/'+role);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:20000});
 const parentCapability=await page.evaluate(()=> 'serviceWorker' in navigator);
 await page.evaluate(async()=>{const folder=await(await navigator.storage.getDirectory()).getDirectoryHandle('actual-godot',{create:true}),metadata=await folder.getDirectoryHandle('.gameportal',{create:true});for(const [dir,name,bytes]of[[metadata,'library-id.json',JSON.stringify({schema:1,id:'a'.repeat(32)})],[folder,'Godot.zip',await(await fetch('/fixture.zip')).arrayBuffer()]]){const w=await(await dir.getFileHandle(name,{create:true})).createWritable();await w.write(bytes);await w.close();}window.showDirectoryPicker=async()=>folder;});
 await page.locator('#setupFolder').click();await page.waitForFunction(()=>!busy);await expect(page.locator('.card')).toHaveCount(1);
 if(role==='creator')await expect(page.locator('.card .game-format')).toHaveText('HTML（ZIP）');
 else await expect(page.locator('.game-format')).toHaveCount(0);
 if (large && role === 'creator') {
  await page.evaluate(async () => {
   const blob = await (await fetch('/fixture.zip')).blob();
   const file = new File([blob], 'large-3d.zip');
   file.arrayBuffer = () => { throw Error('Full archive read during submission'); };
   const result = await improvements.checkUpload([file], library, preview, maintenance.localResources);
   if (result.bytes <= 50 * 1024 * 1024 || result.expandedBytes < result.bytes) throw Error('Large archive accounting');
   const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('actual-godot');
   await library.postGame(folder, [file], {...preview,unpackPrivateZip(){throw Error('Duplicate validation of the same immutable file');}});
  });
 }
 page.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url());});
 await page.evaluate(()=>{const start=player.startPlayer;player.startPlayer=(frame,options,...rest)=>{const wasm=[...options.files].find(([name])=>name.endsWith('.wasm'))?.[1];if(!(wasm instanceof Blob)||wasm.type!=='application/wasm'||!(options.files.get('index.html') instanceof Uint8Array))throw Error('ZIP must hand off large WASM as a typed Blob and HTML as bytes');return start(frame,options,...rest);};});
 for(let cycle=0;cycle<(large?5:version?3:2);cycle++){
  logs.length=0;
  if(cycle)await page.evaluate(()=>{window.oldFixtureFrame=document.querySelector('#frame');});
  if(cycle>0 && cycle%2===0){
   await page.locator('#closePlayer').click();
   await expect(page.locator('#player')).toBeHidden();
   await page.waitForFunction(()=>!busy&&!closingPlayer&&!activePlay);
   await page.locator('.game-title-link').first().click();
  }else if(cycle)await page.locator('#reloadPlaying').click();
  else await page.locator('.game-title-link').click();
  await expect.poll(()=>logs.some(line=>line.includes(large||version?'GODOT_3D_FIXTURE_READY':'GODOT_FIXTURE_READY')),{timeout:60000}).toBe(true).catch(async error=>{console.error(logs.slice(-12),errors,await page.locator('#playerStatus').textContent());throw error;});
  if(cycle)assert(await page.evaluate(()=>!oldFixtureFrame.isConnected&&oldFixtureFrame.contentWindow===null));
  await page.evaluate(()=>delete window.oldFixtureFrame);
  const frame=page.frameLocator('#frame');await expect(frame.locator('canvas')).toBeVisible();assert.equal(await frame.locator('body').evaluate(()=> 'serviceWorker' in navigator),false);
  assert.equal(await frame.locator('body').evaluate(()=>{try{void parent.document;return false;}catch{return true;}}),true);
  if(large){
   assert(await page.evaluate(()=>limitedHardware));
   const result=await frame.locator('body').evaluate(async()=>{
    const size=155*1024*1024, count=()=>testUrlSizes.filter(n=>n===size).length;
    const before=count();
    for(let i=0;i<2;i++){const r=await fetch('textures.bin');await r.body.cancel();}
    return [before,count()];
   });
   assert.deepEqual(result,[0,1],'create the unused 155 MiB asset URL only on demand and reuse it');
  }
  if(cycle)assert.equal(await frame.locator('body').evaluate(()=>localStorage.getItem('godot-test-save')),String(cycle-1));
  await frame.locator('body').evaluate((_,value)=>localStorage.setItem('godot-test-save',value),String(cycle));await page.waitForFunction(value=>activePlay?.latest?.['godot-test-save']===value,String(cycle));
  assert.equal(await page.evaluate(()=> 'serviceWorker' in navigator),parentCapability,'game guard must not alter parent navigator');
 }
 await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 console.log('Real Godot '+(version||'4.3')+' Web ZIP passed ('+role+'): scene-ready, canvas, reload, save, isolated parent and no external requests.');
 }finally{await context.close();}
}}finally{await new Promise(resolve=>server.close(resolve));await rm(temp,{recursive:true,force:true});}
