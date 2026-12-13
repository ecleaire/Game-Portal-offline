// Validate the bytes users download, including signed bundles, before launching
// the two extracted HTML editions. Never execute native files from an archive.
import {readFile,mkdir,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';
import {verifyCodeZip} from '../scripts/verify-code-zip.mjs';

const bytes=await readFile(process.argv[2]),files=verifyCodeZip(bytes);
const tracked=execFileSync('git',['ls-files','-z','README.md','LICENSE','Windows','Mac','HTML','docs','_内部ファイル'],{encoding:'utf8'}).split('\0').filter(name=>name&&name!=='docs/DEVELOPMENT.md');
assert.deepEqual([...files.keys()].sort(),tracked.sort(),'Public ZIP must contain every distribution file');
// GitHub archives use committed bytes. A Windows checkout can legitimately
// have CRLF guide/marker files, so compare Git blobs rather than EOL conversion.
const objectFormat=execFileSync('git',['rev-parse','--show-object-format'],{encoding:'utf8'}).trim();
const objects=new Map(execFileSync('git',['ls-tree','-r','-z','--full-tree','HEAD'],{encoding:'utf8'}).split('\0').filter(Boolean).map(entry=>{const tab=entry.indexOf('\t');return [entry.slice(tab+1),entry.slice(0,tab).split(' ')[2]];}));
const temp=await mkdtemp(join(tmpdir(),'portal-public-zip-'));
const hash=data=>createHash(objectFormat).update('blob '+data.length+'\0').update(data).digest('hex');
try{
 for(const [name,file]of files){
  assert(file.size<=64*1024*1024,'Unexpected oversized file');
  const start=file.offset+30+bytes.readUInt16LE(file.offset+26)+bytes.readUInt16LE(file.offset+28);
  const packed=bytes.subarray(start,start+file.packed);
  assert([0,8].includes(file.method));
  const data=file.method===0?packed:inflateRawSync(packed,{maxOutputLength:64*1024*1024});
  assert.equal(data.length,file.size);assert.equal(hash(data),objects.get(name),'Public file differs from verified commit: '+name);
  if(/^HTML\/(プレイ用|クリエイター用)\/GAME-PORTAL(?:-PLAY)?\.html$/.test(name)){
   const destination=join(temp,...name.split('/'));await mkdir(join(destination,'..'),{recursive:true});await writeFile(destination,data);
  }
 }
 console.log('Actual public Code ZIP: every distribution file matches the verified Git commit byte for byte.');
 const version='v'+JSON.parse(await readFile('package.json','utf8')).version;
 const server=createServer(async(req,res)=>{
  try{const player=req.url==='/player';res.setHeader('Content-Type','text/html');res.end(await readFile(join(temp,'HTML',player?'プレイ用':'クリエイター用',player?'GAME-PORTAL-PLAY.html':'GAME-PORTAL.html')));}catch{res.writeHead(500);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
  for(const role of ['creator','player']){
   const context=await browser.newContext(),page=await context.newPage(),errors=[],external=[];
   page.on('pageerror',error=>errors.push(error.message));
   const origin='http://127.0.0.1:'+server.address().port;
   context.on('request',request=>{
    const url=new URL(request.url());
    if(['http:','https:'].includes(url.protocol)&&url.origin!==origin)external.push(url.href);
   });
   await page.goto(origin+'/creator');
   await expect(page.locator('html')).toHaveAttribute('data-ready','true');
   await page.evaluate(async()=>{
    const folder=await navigator.storage.getDirectory();
    await library.ensureLibraryId(folder);
    await library.writeFile(folder,'Demo.html','<button onclick="this.textContent=42">Play</button>');
    await library.writeFile(folder,'Other.html','<h1>Other</h1>');
   });
   await page.goto(origin+'/'+role);
   await expect(page.locator('html')).toHaveAttribute('data-ready','true');
   const icon=page.locator('#homeLink .portal-icon');
   await expect(icon).toHaveJSProperty('naturalWidth',64);
   const src=await icon.getAttribute('src');
   assert(src.startsWith('data:image/png;base64,'));
   assert.equal(await page.locator('link[rel=icon]').getAttribute('href'),src);
   assert((await readFile('assets/app-icons/'+role+'.ico')).includes(Buffer.from(src.split(',')[1],'base64')));
   await context.setOffline(true);
   assert.equal(await page.evaluate(()=>navigator.onLine),false);
   await expect(page.locator('#appVersion')).toHaveText(version);
   await expect(page.locator('#setupFolder')).toBeVisible();
   await page.getByRole('button',{name:'設定',exact:true}).click();await expect(page.locator('#settings')).toBeVisible();
   assert.equal(await page.evaluate(()=>launcherEdition),role);
   if(role==='player')await expect(page.locator('#enableEditing')).toBeHidden();
   await page.locator('#settings [data-close]').click();
   await page.evaluate(async()=>{
    const folder=await navigator.storage.getDirectory();
    FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';
    FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';
    window.showDirectoryPicker=async()=>folder;
   });
   await page.locator('#setupFolder').click();
   const cards=page.locator('.game-title-link:visible'), search=page.locator('#search');
   await expect(cards).toHaveCount(2);
   await search.fill('Demo');
   await expect(cards).toHaveCount(1);
   for(let visit=0;visit<2;visit++){
    await cards.click();
    const button=page.frameLocator('#frame').getByRole('button',{name:'Play',exact:true});
    await expect(button).toBeVisible({timeout:15000});
    await expect(page.locator('#loadStage')).toBeHidden({timeout:15000});
    await button.click({timeout:15000});
    await expect(page.frameLocator('#frame').getByRole('button',{name:'42'})).toBeVisible();
    await page.locator('#closePlayer').click();
    await expect(page.locator('#player')).toBeHidden();
    await expect(search).toHaveValue('Demo');
    await expect(cards).toHaveText('Demo');
   }
   await search.fill('');
   await expect(cards).toHaveCount(2);
   assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
   console.log('Extracted '+role+' HTML: setup, search, launch, game input, return and replay passed offline.');
   await context.close();
  }
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
}finally{await rm(temp,{recursive:true,force:true});}
