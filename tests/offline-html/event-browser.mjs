import {chromium} from '@playwright/test';
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
const server=createServer((req,res)=>{
 if(!['/GAME-PORTAL.html','/GAME-PORTAL-PLAY.html'].includes(req.url))return res.writeHead(404).end();
 res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});createReadStream(req.url.slice(1)).pipe(res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
try{
for(const name of ['GAME-PORTAL.html','GAME-PORTAL-PLAY.html']){
 const page=await browser.newPage();
 page.on('pageerror',e=>console.log(e.message));
 page.on('dialog',d=>d.accept());
 await page.goto('http://127.0.0.1:'+server.address().port+'/'+name);
 await page.waitForSelector('html[data-ready=true]');
 const result=await page.evaluate(async()=>{
  const disk=await navigator.storage.getDirectory();
  root=await disk.getDirectoryHandle('source',{create:true});
  const id=localLibrary='a'.repeat(32);
  const config=await root.getDirectoryHandle('.gameportal',{create:true});
  const writer=await (await config.getFileHandle('library-id.json',{create:true})).createWritable();
  await writer.write(JSON.stringify({schema:1,id}));await writer.close();
  const gid='b'.repeat(32);
  const actor=await reactionActor(id);
  games=[{id:gid,title:'=abc'}];viewsLibrary=id;viewPreferencesReady=true;
  gameViews.set(gid,{playCount:3,playSeconds:66});
  const key=reactionPrefix(id)+gid;
  const counts=reactionCounts({schema:1,picks:[]});counts.like=2;
  const history=[[Date.UTC(2026,0,1,14,59),'like'],[Date.UTC(2026,0,1,15),'like']];
  localStorage.setItem(key,JSON.stringify({schema:2,gameId:gid,libraryId:id,counts,rev:2,history}));
  await saveReactionArchive(root,id);
  const dir=await root.getDirectoryHandle('リアクション記録'),file='reactions-'+actor+'.json';
  await library.writeFile(dir,file,'{');
  await saveReactionArchive(root,id);
  const p=JSON.parse(await (await library.getFile(dir,file)).text());
  p.deviceName='A';p.plays=(await reactionPacket(id)).plays;
  $('#roster').value='A\nB';$('#eventDate').value='2026-01-02';
  eventReport([p,p],id);
  const summary=$('#reactionReportStatus').textContent,collection=$('#collectionStatus').textContent;
  if(launcherEdition==='player')return [summary,collection.includes('未回収 B'),collection.includes('3回 ／ 66秒'),p.records[0].rev];
  await library.writeFile(root,'a.html','before');
  const destination=await disk.getDirectoryHandle('out',{create:true});
  const old=await libraryBackup.backupLibrary(root,destination,library,{distribution:true});
  const base=await (await destination.getDirectoryHandle(old.name)).getDirectoryHandle('library');
  await library.writeFile(root,'a.html','after!');
  const delta=await libraryBackup.backupLibrary(root,destination,library,{distribution:true,base});
  const container=await destination.getDirectoryHandle(delta.name);
  const manifest=JSON.parse(await (await library.getFile(container,'complete.json')).text());
  return [summary,collection.includes('未回収 B'),collection.includes('3回 ／ 66秒'),p.records[0].rev,manifest.changed,await (await library.getFile(container,'changes/a.html')).text(),csvCell('=1')];
 });
 assert.match(result[0],/合計 1 回/);
 if(name.includes('PLAY'))assert.deepEqual(result.slice(1),[true,true,2]);else assert.deepEqual(result.slice(1),[true,true,2,['a.html'],'after!',"\"'=1\""]);
 console.log(name,'recovery, daily aggregation, roster, CSV and delta passed');
 if(name.includes('PLAY')){
   assert.equal(await page.evaluate(()=>{
     applyProfile({...currentProfile(),event:true},'テスト');
     const locked=document.body.hasAttribute('data-event-mode');
     $('#settingsButton').click();
     return locked&&!document.body.hasAttribute('data-event-mode');
   }),true);
 }else{
   const batch=await page.evaluate(async()=>{
     FileSystemDirectoryHandle.prototype.queryPermission=async()=> 'granted';
     FileSystemDirectoryHandle.prototype.requestPermission=async()=> 'granted';
     editingEnabled=true;
     const data=new DataTransfer();
     for(const n of ['C.html','B.html'])data.items.add(new File(['<html><body>OK</body></html>'],n,{type:'text/html'}));
     data.items.add(new File(['%PDF-1.4\\n%%EOF'],'C__guide.pdf',{type:'application/pdf'}));
     $('#batchInput').files=data.files;
     await $('#batchPost').onclick();
     return [$('#batchResult').textContent,games.length];
   });
   console.log('batch',batch);
   assert.equal(batch[1],3);
 }
 await page.close();
}
}finally{await browser.close();server.close()}
