import {chromium,expect} from '@playwright/test';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||undefined});
try{
 for(const file of ['GAME-PORTAL.html','GAME-PORTAL-PLAY.html']){
  const context=await browser.newContext();
  const page=await context.newPage();
  const start=async()=>{
    await page.goto(pathToFileURL(file).href);
    await page.waitForSelector('html[data-ready=true]',{timeout:8000});
    await page.evaluate(()=>{root={};localLibrary='a'.repeat(32);});
  };
  await start();
  const packet={type:'portal-reactions-v1',actor:'c'.repeat(32),libraryId:'a'.repeat(32),records:[
    {schema:1,libraryId:'a'.repeat(32),gameId:'b'.repeat(32),rev:1,picks:['like']},
    {schema:2,libraryId:'a'.repeat(32),gameId:'d'.repeat(32),rev:4,counts:{like:0,wow:3,fun:0,cute:0,cool:0,again:0,support:1}}
  ]};
  await page.evaluate(()=>document.querySelector('#settings').showModal());
  await page.locator('#reactionTransfer summary').click();
  page.on('dialog',d=>d.accept());
  const load=async data=>page.locator('#restoreReactions').setInputFiles({name:'old.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  const status=page.locator('#backupReactionsStatus');
  await load(packet);
  await expect(status).toContainText('2作品分');
  await page.evaluate(()=>{
    const game={id:'b'.repeat(32)},key=reactionPrefix(localLibrary)+game.id,raw=localStorage.getItem(key);
    if(!addReaction({id:localLibrary,game,key,raw,counts:parseReaction(raw,{id:localLibrary,game})},'like'))throw Error('reaction');
  });
  await load(packet);
  await expect(status).toContainText('変更しません');
  await load({...packet,actor:'e'.repeat(32)});
  await expect(status).toContainText('上書きしません');
  await load({...packet,libraryId:'f'.repeat(32)});
  await expect(status).toContainText('同じ保存先');
  const download=page.waitForEvent('download',{timeout:5000});
  await page.locator('#backupReactions').click();
  assert.equal((await download).suggestedFilename(),'reactions-'+packet.actor+'.json');
  await page.locator('#reactionTotals summary').click();
  await page.locator('#reactionDeviceName').fill('教室A-01');
  const own=page.waitForEvent('download',{timeout:5000});
  await page.locator('#exportReactionFile').click();
  const ownFile=await (await own).path();
  const other={...packet,actor:'e'.repeat(32)};
  const json=value=>({name:'pc.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
  const first=JSON.parse(await (await import('node:fs/promises')).readFile(ownFile,'utf8'));
  if(file.includes('PLAY')){
    await expect(page.locator('#reactionFiles')).toBeHidden();
    await expect(page.locator('#roster')).toBeHidden();
  }else{
  await page.locator('#reactionFiles').setInputFiles([json(first),json(other),json(other),json(packet)]);
  await expect(page.locator('#reactionReportStatus')).toContainText('2端末・2作品　合計 11 回');
  const result=page.waitForEvent('download',{timeout:5000});
  await page.locator('#saveReactionReport').click();
  const report=JSON.parse(await (await import('node:fs/promises')).readFile(await (await result).path(),'utf8'));
  assert.equal(report.総数,11);
  assert.equal(report.履歴.length,1);
  assert.equal(report.履歴[0].端末ID,packet.actor);
  assert.equal(report.時間別[0].集計['👍 いいね'],1);
  assert.equal(report.日時不明.reduce((sum,r)=>sum+r.回数,0),10);
  assert.equal(report.履歴[0].端末名,'教室A-01');
  assert.equal(report.端末別.find(pc=>pc.端末名==='教室A-01').合計,6);
  await page.locator('#reactionTable summary').first().click();
  await expect(page.locator('#reactionTable details').first()).toContainText('教室A-01');
  await page.locator('#reactionTable summary').last().click();
  await expect(page.locator('#reactionTable details table').last()).toContainText('いいね');
  const check=await page.evaluate(p=>{
    const r=p.records.find(x=>x.gameId.startsWith('b'));
    r.history=[[Date.UTC(2026,11,18,14,59,59),'like'],[Date.UTC(2026,11,18,15),'like']];
    validatePacket(p,p.libraryId);
    const result=reactionReport([p,p],'test');
    r.history[1][1]='wow';
    try{validatePacket(p,p.libraryId);return null;}catch{return result.時間別.map(x=>x.時間JST);}
  },first);
  assert.deepEqual(check,['2026-12-18 23:00','2026-12-19 00:00']);
  assert.equal(report.種類別['👍 いいね'],3);
  assert.deepEqual(report.作品.map(x=>x.合計),[8,3]);
  }
  await page.reload();
  await page.waitForSelector('html[data-ready=true]');
  const saved=await page.evaluate(()=>reactionPacket('a'.repeat(32)));
  assert.equal(saved.actor,packet.actor);
  assert.equal(saved.records.find(x=>x.gameId.startsWith('b')).counts.like,2);
  assert.equal(saved.records.find(x=>x.gameId.startsWith('d')).counts.support,1);
  // A counts-only backup may be followed by the complete snapshot at the same revision.
  const detailed=structuredClone(saved);
  detailed.records.find(x=>x.gameId.startsWith('d')).history=[[1234,'support']];
  const restored=await page.evaluate(async p=>{
    root={};localLibrary=p.libraryId;
    const changed=await restoreReactionBackup(localLibrary,p);
    const repeated=await restoreReactionBackup(localLibrary,p);
    return {changed,repeated,packet:await reactionPacket(localLibrary)};
  },detailed);
  assert.equal(restored.changed,1);
  assert.equal(restored.repeated,0);
  assert.deepEqual(restored.packet.records.find(x=>x.gameId.startsWith('d')).history,[[1234,'support']]);
  const merged=await page.evaluate(async p=>{
    const old=p.records.find(x=>x.gameId.startsWith('d'));
    const newer={...old,rev:5,counts:{...old.counts,like:1},history:[[5678,'like']]};
    const last={...newer,rev:6,counts:{...newer.counts,fun:1},history:[[5678,'fun']]};
    const snapshot=r=>({...p,records:[r]});
    const reports=[[old,newer,old],[newer,old,newer],[last,old,newer,last]].map(list=>{
      const report=reactionReport(list.map(snapshot),'test');
      return [report.総数,report.履歴.map(row=>row.作品内連番)];
    });
    let conflict=false;
    try{newerReaction(old,{...old,history:[[7890,'support']]});}catch{conflict=true;}
    await restoreReactionBackup(p.libraryId,snapshot(newer));
    const history=JSON.parse(localStorage.getItem(reactionPrefix(p.libraryId)+old.gameId)).history;
    return {reports,conflict,history};
  },detailed);
  assert.deepEqual(merged,{reports:[[5,[4,5]],[5,[4,5]],[6,[4,5,6]]],conflict:true,history:[[1234,'support'],[5678,'like']]});
  console.log(file,'migration passed');
  await context.close();
 }
}finally{await browser.close()}
