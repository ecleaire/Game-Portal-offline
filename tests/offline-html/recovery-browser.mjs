import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {readFile,mkdir} from 'node:fs/promises';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {packageWebFiles} from '../../assets/zip-upload.js';
const html=await readFile('offline-release/GAME-PORTAL.html');const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const profile=await mkdtemp(join(tmpdir(),'portal-recovery-browser-'));
const browser=await chromium.launchPersistentContext(profile,{executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined,headless:true,viewport:{width:1280,height:960}});
try{
 const page=await browser.newPage({viewport:{width:1280,height:960}}),errors=[];page.on('pageerror',e=>errors.push(e.message));const origin='http://127.0.0.1:'+server.address().port;
 await page.addInitScript(()=>{try{localStorage.setItem('game-portal.remember-folder','false');}catch{}});await page.goto(origin);await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await mkdir('offline-release/ui-checks',{recursive:true});
 const setupPicker=()=>page.evaluate(async()=>{const root=await(await navigator.storage.getDirectory()).getDirectoryHandle('recovery',{create:true});window.testRoot=root;window.showDirectoryPicker=async()=>root;window.testWrite=async(name,value)=>{const w=await(await root.getFileHandle(name,{create:true})).createWritable();await w.write(value);await w.close();};});
 await setupPicker();await page.evaluate(async()=>{await window.testWrite('game.html','<h1>Game</h1>');});await page.locator('#settingsButton').click();await page.locator('#chooseFolder').click();await page.locator('#settingsButton').click();await page.locator('#enableEditing').check();await page.locator('#settings [data-close]').click();
 const edit=async(title)=>{await page.waitForFunction(()=>!busy&&!closingPlayer);await page.locator('.card').filter({has:page.getByRole('heading',{name:title,exact:true})}).locator('.game-title-link').click();await expect(page.locator('#player')).toBeVisible();await page.waitForFunction(()=>!busy);await page.locator('#editPlaying').click();};
 const inject=async(mode)=>page.evaluate(mode=>{
  window.originalGetFile=FileSystemFileHandle.prototype.getFile;window.originalWritable=FileSystemFileHandle.prototype.createWritable;window.blockVerification=false;window.mode=mode;
  FileSystemFileHandle.prototype.getFile=function(...args){if(window.blockVerification&&this.name.endsWith('.gameportal.json'))throw new DOMException('Simulated verification disconnect','NetworkError');return window.originalGetFile.apply(this,args);};
  FileSystemFileHandle.prototype.createWritable=function(...args){const pending=window.originalWritable.apply(this,args);if(!this.name.endsWith('.gameportal.json'))return pending;return pending.then(w=>({write:value=>w.write(value),abort:()=>w.abort(),close:async()=>{if(window.mode==='before-close')throw new DOMException('Close result unknown','NetworkError');await w.close();window.blockVerification=true;}}));};
 },mode);
 const restore=()=>page.evaluate(()=>{FileSystemFileHandle.prototype.getFile=window.originalGetFile;FileSystemFileHandle.prototype.createWritable=window.originalWritable;window.blockVerification=false;});
 const cancelEdit=async()=>{page.once('dialog',d=>d.accept());await page.locator('#cancelEdit').click();await page.locator('#closePlayer').click();await expect(page.locator('#player')).toBeHidden();};
 const save=async()=>{await page.getByRole('button',{name:'保存',exact:true}).click();await page.waitForFunction(()=>!busy);};
 await edit('game');await page.locator('#editEnvironment').fill('HTML / JavaScript');await page.locator('#editTitle').fill('Saved once');await inject('readback');await save();await expect(page.locator('#saveVerification')).toBeVisible();await expect(page.locator('#status')).toContainText('保存結果未確認');await expect(page.locator('#editSaveState')).toContainText('結果未確認');await expect(page.locator('#saveGameSettings')).toBeDisabled();assert.equal(await page.evaluate(async()=>(await localState.loadSettingsReceipts()).length),1);
 await page.locator('#verifySettingsSaves').click();await expect(page.locator('#saveVerification [data-dialog-status]')).toContainText('通信に失敗');await expect(page.locator('#operationErrorText')).toContainText('CONNECTION_FAILED');await expect(page.locator('#operationErrorText')).toContainText('Simulated verification disconnect');assert.equal(await page.evaluate(async()=>(await localState.loadSettingsReceipts()).length),1);
 await restore();await page.locator('#verifySettingsSaves').click();await expect(page.locator('#saveVerificationResults')).toContainText('保存済みを確認');await expect(page.locator('#edit')).toBeHidden();assert.equal(await page.evaluate(async()=>(await localState.loadSettingsReceipts()).length),0);await page.waitForFunction(()=>!busy);await page.locator('#saveVerification [data-close]').click();await expect(page.locator('#saveVerification')).toBeHidden();await page.locator('#closePlayer').click();
 // Receipt survives reload after clearing the remembered folder.
 await page.locator('#settingsButton').click();await page.locator('#folderMemoryDetails summary').click();await page.locator('#forgetFolder').click();await page.waitForFunction(()=>!busy);await page.locator('#settings [data-close]').click();await edit('Saved once');await page.locator('#editTitle').fill('Receipt survived reload');await inject('readback');await save();await page.waitForFunction(()=>!busy);await page.locator('#saveVerification [data-close]').click();await expect(page.locator('#saveVerification')).toBeHidden();await expect(page.locator('#edit [data-verify-settings]')).toBeVisible();await restore();await cancelEdit();await page.reload();await expect(page.locator('html')).toHaveAttribute('data-ready','true',{timeout:15000});await expect(page.locator('#saveVerificationNotice')).toBeVisible();assert.equal(await page.locator('#folderName').textContent(),'未選択');await setupPicker();await page.locator('#settingsButton').click();await page.locator('#chooseFolder').click();await page.locator('#openSaveVerification').click();await page.locator('#verifySettingsSaves').click();await expect(page.locator('#saveVerificationResults')).toContainText('保存済みを確認');await page.waitForFunction(()=>!busy);await page.locator('#saveVerification [data-close]').click();await expect(page.locator('#saveVerification')).toBeHidden();
 // A different current setting must never be overwritten by confirmation or acknowledgement.
 await edit('Receipt survived reload');await page.locator('#editTitle').fill('Unknown result draft');await inject('readback');await save();await restore();await page.evaluate(async()=>{const h=await window.testRoot.getFileHandle('game.html.gameportal.json'),data=JSON.parse(await(await h.getFile()).text());data.title='Other editor';const w=await h.createWritable();await w.write(JSON.stringify(data));await w.close();});
 await page.locator('#verifySettingsSaves').click();await expect(page.locator('#saveVerificationResults')).toContainText('とも異なります');await page.screenshot({path:'offline-release/ui-checks/save-result-changed.png',fullPage:true});await page.getByRole('button',{name:'結果を確認しました',exact:true}).click();await page.waitForFunction(()=>!busy);await page.locator('#saveVerification [data-close]').click();await expect(page.locator('#saveVerification')).toBeHidden();await save();await expect(page.locator('#edit [data-dialog-status]')).toContainText('更新されています');assert.equal(await page.evaluate(async()=>JSON.parse(await(await(await window.testRoot.getFileHandle('game.html.gameportal.json')).getFile()).text()).title),'Other editor');await cancelEdit();await page.locator('#refresh').click();
 // Close fails before commit: confirmation reports not-saved; retry remains explicit.
 await edit('Other editor');await page.locator('#editTitle').fill('Explicit retry');await inject('before-close');await save();await restore();await page.locator('#verifySettingsSaves').click();await expect(page.locator('#saveVerificationResults')).toContainText('反映されていません');
 const retryReceipt=await page.evaluate(async()=>(await localState.loadSettingsReceipts())[0]);
 await page.evaluate(()=>{window.realRetry=library.retrySettingsSave;library.retrySettingsSave=async()=>{throw new DOMException('Retry disconnected before writing','NetworkError');};});await page.getByRole('button',{name:'履歴の保存内容を再試行',exact:true}).click();await page.waitForFunction(()=>!busy);assert.deepEqual(await page.evaluate(()=>localState.loadSettingsReceipts()),[retryReceipt],'failed retry must retain its original durable receipt');await page.evaluate(()=>library.retrySettingsSave=window.realRetry);
 await page.evaluate(async receipt=>{
  const candidate={...receipt,historyName:crypto.randomUUID()+'.json'};
  let stale=false;try{await localState.trackSettingsReceipt(candidate,false,{...receipt,expectedHash:'f'.repeat(64)});}catch{stale=true;}if(!stale)throw Error('Stale receipt replacement must fail');
  const originalPut=IDBObjectStore.prototype.put;let quota=false;
  IDBObjectStore.prototype.put=function(value,key){if(key==='save-receipts'){this.transaction.abort();return;}return originalPut.call(this,value,key);};
  try{await localState.trackSettingsReceipt(candidate,false,receipt);}catch{quota=true;}finally{IDBObjectStore.prototype.put=originalPut;}if(!quota)throw Error('Aborted receipt replacement must fail');
  const retained=await localState.loadSettingsReceipts();if(retained.length!==1||retained[0].historyName!==receipt.historyName)throw Error('Atomic failure lost original receipt');
  await localState.trackSettingsReceipt(candidate,false,receipt);const replaced=await localState.loadSettingsReceipts();if(replaced.length!==1||replaced[0].historyName!==candidate.historyName)throw Error('Replacement must remain one record');await localState.trackSettingsReceipt(receipt,false,candidate);
 },retryReceipt);
 // A failure after the new receipt commits must restore the original recovery action.
 await page.evaluate(()=>{window.retryWritable=FileSystemFileHandle.prototype.createWritable;FileSystemFileHandle.prototype.createWritable=function(...args){const pending=window.retryWritable.apply(this,args);if(!this.name.endsWith('.gameportal.json'))return pending;return pending.then(w=>({write:async()=>{throw new DOMException('Retry disk full','QuotaExceededError');},close:()=>w.close(),abort:()=>w.abort()}));};});await page.getByRole('button',{name:'履歴の保存内容を再試行',exact:true}).click();await page.waitForFunction(()=>!busy);assert.deepEqual(await page.evaluate(()=>localState.loadSettingsReceipts()),[retryReceipt]);await page.evaluate(()=>FileSystemFileHandle.prototype.createWritable=window.retryWritable);
 // Unknown close replaces the old receipt atomically and stays recoverable after verification.
 await inject('before-close');await page.getByRole('button',{name:'履歴の保存内容を再試行',exact:true}).click();await page.waitForFunction(()=>!busy);const retryUnknown=await page.evaluate(()=>localState.loadSettingsReceipts());assert.equal(retryUnknown.length,1);assert.notEqual(retryUnknown[0].historyName,retryReceipt.historyName);await restore();await page.locator('#verifySettingsSaves').click();await expect(page.locator('#saveVerificationResults')).toContainText('反映されていません');
 await page.getByRole('button',{name:'履歴の保存内容を再試行',exact:true}).click();await expect(page.locator('#edit')).toBeHidden();await expect(page.locator('#saveVerificationResults')).toContainText('履歴の保存内容を保存しました');assert.equal(await page.evaluate(async()=>(await localState.loadSettingsReceipts()).length),0);await page.waitForFunction(()=>!busy);await page.locator('#saveVerification [data-close]').click();await expect(page.locator('#saveVerification')).toBeHidden();await page.locator('#closePlayer').click();
 // A disconnect during staging can make even the abort result unknown.
 await edit('Explicit retry');
 await page.locator('#editTitle').fill('Disconnected draft');
 await page.evaluate(()=>{
  window.originalWritable=FileSystemFileHandle.prototype.createWritable;
  FileSystemFileHandle.prototype.createWritable=async function(...args){
   const writer=await originalWritable.apply(this,args);
   if(!this.name.endsWith('.gameportal.json'))return writer;
   return {
    async write(value){await writer.write(value);throw new DOMException('Share disconnected','NetworkError');},
    async abort(){await writer.abort();throw new DOMException('Abort result lost','NetworkError');}
   };
  };
 });
 await save();
 await expect(page.locator('#saveVerification')).toBeVisible();
 assert.equal(await page.evaluate(async()=>(await localState.loadSettingsReceipts()).length),1);
 await page.evaluate(async()=>{
  FileSystemFileHandle.prototype.createWritable=originalWritable;
  const file=await testRoot.getFileHandle('game.html.gameportal.json');
  const current=JSON.parse(await(await file.getFile()).text());
  current.title='Connected peer';
  await testWrite(file.name,JSON.stringify(current));
 });
 await page.locator('#verifySettingsSaves').click();
 await expect(page.locator('#saveVerificationResults')).toContainText('とも異なります');
 await expect(page.getByRole('button',{name:'履歴の保存内容を再試行',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'結果を確認しました',exact:true}).click();
 await page.waitForFunction(()=>!busy);
 await page.locator('#saveVerification [data-close]').click();
 await cancelEdit();
 await page.locator('#refresh').click();
 await expect(page.locator('.game-title-link').filter({hasText:'Connected peer'})).toBeVisible();
 // Initial post is not deleted on an uncertain readback and is published only after verification.
 await inject('readback');await page.locator('#postButton').click();await expect(page.locator('#post')).toBeVisible();await page.locator('#postFiles').setInputFiles({name:'recovered-post.html',mimeType:'text/html',buffer:Buffer.from('<h1>Posted</h1>')});await page.locator('#confirmPost').click();await expect(page.locator('#saveVerification')).toBeVisible();await page.waitForFunction(()=>!busy);
 const receipt=await page.evaluate(async()=>(await localState.loadSettingsReceipts())[0]);assert.equal(receipt.kind,'post');assert(await page.evaluate(async folder=>{const dir=await window.testRoot.getDirectoryHandle(folder);await dir.getFileHandle('.gameportal-uploading');return true;},receipt.uploadFolder));await restore();await page.locator('#verifySettingsSaves').click();await expect(page.locator('#saveVerificationResults')).toContainText('保存済みを確認');await expect(page.locator('#post')).toBeHidden();await page.waitForFunction(()=>!busy);await page.locator('#saveVerification [data-close]').click();await expect(page.locator('#saveVerification')).toBeHidden();await expect(page.getByRole('heading',{name:'recovered-post',exact:true})).toBeVisible();assert.equal(await page.evaluate(async folder=>{try{await(await window.testRoot.getDirectoryHandle(folder)).getFileHandle('.gameportal-uploading');return true;}catch(e){if(e.name==='NotFoundError')return false;throw e;}},receipt.uploadFolder),false);
 // A nested CSS dependency is blocked; unknown and external JS references are disclosed, not executed.
 const entries=[['index.html','<link rel="stylesheet" href="css/main.css"><script type="module" src="js/main.js"></script>'],['css/main.css','@import "theme.css";'],['css/theme.css','.x{background:url(../assets/picture.png)}'],['js/main.js','import "./child.js";fetch(variable);fetch("https://example.test/api");'],['js/child.js','export const x=1;']];
 const zip=async values=>Buffer.from(await(await packageWebFiles(values.map(([name,text])=>new File([text],name)))).arrayBuffer());await page.locator('#postButton').click();await expect(page.locator('#post')).toBeVisible();await page.locator('#postFiles').setInputFiles({name:'missing.zip',mimeType:'application/zip',buffer:await zip(entries)});await expect(page.locator('#postCheck')).toContainText('assets/picture.png');await expect(page.locator('#confirmPost')).toBeDisabled();
 await page.locator('#postFiles').setInputFiles({name:'checked.zip',mimeType:'application/zip',buffer:await zip([...entries,['assets/picture.png','pixels']])});await expect(page.locator('#confirmPost')).toBeEnabled();await expect(page.locator('#postCheck')).toContainText('確認が必要なこと');await page.locator('#postWarnings summary').click();await expect(page.locator('#postWarningList')).toContainText('https://example.test/api');await expect(page.locator('#postWarningList')).toContainText('動的');await page.screenshot({path:'offline-release/ui-checks/post-dependency-warnings.png',fullPage:true});await page.locator('#post [data-close]').click();
 assert.deepEqual(errors,[]);console.log('Recovery UI passed: unconfirmed write/read outcomes, blocked resave, persisted receipts across reload, no-overwrite changed settings, explicit retry, retained/published initial post and nested CSS/JS warning disclosure.');
}finally{await browser.close();await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});}
