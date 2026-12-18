import {test} from 'node:test';
import assert from 'node:assert/strict';
import {syncSave,saveText,saveHeads} from '../offline-html/shared-saves.js';
import {validSave,commitSaveSync} from '../offline-html/local-state.js';
const libraryId='a'.repeat(32),gameId='b'.repeat(32);
function folder(){
  const files=new Map(),dirs=new Map();
  return {files,dirs,queryPermission:async()=> 'granted',async getDirectoryHandle(name,{create=false}={}){if(!dirs.has(name)){if(!create)throw new DOMException('Missing','NotFoundError');dirs.set(name,folder());}return dirs.get(name);},async getFileHandle(name){if(!files.has(name))throw new DOMException('Missing','NotFoundError');return {name,kind:'file',getFile:async()=>new File([files.get(name)],name)};},async removeEntry(name){files.delete(name);},async *values(){for(const name of files.keys())yield await this.getFileHandle(name);}};
}
function client(device='1'.repeat(32),data={}){
  let current={data,state:{schema:1,base:null,clock:{},pending:null}};const backups=[];
  return {validSave,backups,loadSaveSync:async()=>structuredClone(current),saveDeviceId:async()=>device,
    async commitSaveSync(l,g,expected,state,data=expected.data){assert.deepEqual(current,expected);if(saveText(data)!==saveText(current.data))backups.push(current.data);current=structuredClone({data,state});},
    edit(data){current.data=structuredClone(data);},peek:()=>structuredClone(current)};
}
function fixture(){const root=folder();let actualId=libraryId,hook=null;const tools={loadLibraryId:async()=>actualId,writeFile:async(dir,name,text)=>{await hook?.(dir,name,text);dir.files.set(name,text);}};return {root,tools,setId:value=>actualId=value,setHook:value=>hook=value,run:(local,options)=>syncSave(root,libraryId,gameId,tools,local,options),dir:()=>root.dirs.get('.gameportal')?.dirs.get('shared-saves')?.dirs.get(gameId)};}
test('shared saves move between independent PCs, preserve local backup and retain concurrent progress',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{level:'1'}),b=client('2'.repeat(32));
  assert.equal((await f.run(a)).state,'uploaded');assert.equal((await f.run(b)).state,'downloaded');assert.deepEqual(b.peek().data,{level:'1'});
  a.edit({level:'2'});await f.run(a);await f.run(b);assert.deepEqual(b.peek().data,{level:'2'});assert.deepEqual(b.backups.at(-1),{level:'1'});
  a.edit({level:'A'});b.edit({level:'B'});await f.run(a);const conflict=await f.run(b);assert.equal(conflict.state,'conflict');assert.deepEqual(b.peek().data,{level:'B'});
  await f.run(b,{resolution:{revision:'local',fingerprint:conflict.fingerprint}});await f.run(a);assert.deepEqual(a.peek().data,{level:'B'});assert.deepEqual(a.backups.at(-1),{level:'A'});
});
test('initial different saves require a choice, and stale choices do not overwrite newer shared progress',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{v:'A'}),b=client('2'.repeat(32),{v:'B'});await f.run(a);const conflict=await f.run(b);assert.equal(conflict.state,'conflict');
  a.edit({v:'C'});await f.run(a);await assert.rejects(f.run(b,{resolution:{revision:'local',fingerprint:conflict.fingerprint}}),/変わりました/);assert.deepEqual(b.peek().data,{v:'B'});
  const next=await f.run(b);await f.run(b,{resolution:{revision:next.heads[0].revision,fingerprint:next.fingerprint}});assert.deepEqual(b.peek().data,{v:'C'});assert.deepEqual(b.backups.at(-1),{v:'B'});
});
test('concurrent publications create separate files and conflict without data loss or clock-based winner',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{v:'base'}),b=client('2'.repeat(32));await f.run(a);await f.run(b);a.edit({v:'A'});b.edit({v:'B'});
  let entered=0,release;const gate=new Promise(r=>release=r);f.setHook(async()=>{if(++entered===2)release();await gate;});await Promise.all([f.run(a),f.run(b)]);f.setHook(null);
  assert.equal(f.dir().files.size,3);assert.equal((await f.run(a)).state,'conflict');assert.equal((await f.run(b)).state,'conflict');assert.deepEqual(a.peek().data,{v:'A'});assert.deepEqual(b.peek().data,{v:'B'});
  const heads=saveHeads([...f.dir().files.values()].map(JSON.parse));assert.equal(heads.length,2);
});
test('uncertain shared close persists one intent and verifies the same file on retry',async()=>{
  for(const mode of ['empty','truncated','committed']){
    const f=fixture(),a=client('1'.repeat(32),{v:'keep'});f.setHook(async(dir,name,text)=>{dir.files.set(name,mode==='committed'?text:mode==='truncated'?text.slice(0,Math.floor(text.length/2)):'');throw new DOMException('Disconnected','NetworkError');});
    await assert.rejects(f.run(a),/共有結果/);const revision=a.peek().state.pending.revision;assert.deepEqual(a.peek().data,{v:'keep'});f.setHook(null);await f.run(a);assert.equal(a.peek().state.pending,null);assert(f.dir().files.has(revision+'.json'));assert.equal(f.dir().files.size,1);
  }
});
test('an uncertain write never overwrites unrelated data at the pending revision',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{v:'keep'});
  f.setHook(async(dir,name)=>{dir.files.set(name,'unexpected data');throw new DOMException('Disconnected','NetworkError');});
  await assert.rejects(f.run(a),/共有結果/);
  f.setHook(()=>assert.fail('must not overwrite unrelated data'));
  await assert.rejects(f.run(a),/確認記録が一致しません/);
  assert.deepEqual(a.peek().data,{v:'keep'});
  assert(a.peek().state.pending);
  assert.deepEqual([...f.dir().files.values()],['unexpected data']);
});
test('identity changes, corruption, permissions and cancellation never replace the local save',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{v:'keep'});f.setId('c'.repeat(32));await assert.rejects(f.run(a),/ID/);assert.equal(f.dir(),undefined);f.setId(libraryId);
  f.root.queryPermission=async()=> 'prompt';await assert.rejects(f.run(a),/許可/);assert.deepEqual(a.peek().data,{v:'keep'});f.root.queryPermission=async()=> 'granted';await f.run(a);
  const [name]=f.dir().files.keys(),original=f.dir().files.get(name);f.dir().files.set(name,'{broken');await assert.rejects(f.run(a),/壊れ/);assert.deepEqual(a.peek().data,{v:'keep'});f.dir().files.set(name,original);
  const controller=new AbortController();controller.abort();await assert.rejects(f.run(a,{signal:controller.signal}),e=>e.name==='AbortError');
});
test('empty/unchanged and play-time pull checks never write; snapshot retention stays bounded',async()=>{
  const f=fixture(),a=client('1'.repeat(32));assert.equal((await f.run(a)).state,'unchanged');assert.equal(f.dir(),undefined);
  a.edit({v:'local'});assert.equal((await f.run(a,{pullOnly:true})).state,'local');assert.equal(f.dir(),undefined);
  for(let i=0;i<40;i++){a.edit({v:String(i)});await f.run(a);}assert(f.dir().files.size<=12);const b=client('2'.repeat(32));await f.run(b);assert.deepEqual(b.peek().data,{v:'39'});
});
test('a rolled-back or deleted shared folder cannot replace newer local progress or reset its clock',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{v:'1'});await f.run(a);const original=[...f.dir().files];a.edit({v:'2'});await f.run(a);
  f.dir().files.clear();for(const [name,text]of original)f.dir().files.set(name,text);
  let conflict=await f.run(a,{pullOnly:true});assert.equal(conflict.state,'conflict');assert.deepEqual(a.peek().data,{v:'2'});
  f.dir().files.clear();conflict=await f.run(a);assert.equal(conflict.state,'conflict');await f.run(a,{resolution:{revision:'local',fingerprint:conflict.fingerprint}});
  assert.equal(a.peek().state.clock['1'.repeat(32)],3);assert.deepEqual(a.peek().data,{v:'2'});
});
test('conflict choices detect externally changed contents even when the snapshot filename is unchanged',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{v:'A'}),b=client('2'.repeat(32),{v:'B'});await f.run(a);const conflict=await f.run(b),[name]=f.dir().files.keys(),record=JSON.parse(f.dir().files.get(name));record.data={v:'externally changed'};f.dir().files.set(name,JSON.stringify(record));
  await assert.rejects(f.run(b,{resolution:{revision:record.revision,fingerprint:conflict.fingerprint}}),/変わりました/);assert.deepEqual(b.peek().data,{v:'B'});
});

test('canceling stalled shared-save reads settles before the disk responds and never imports late data',async()=>{
  for(const stage of ['identity','directory','enumeration','file','text']){
    const f=fixture(),a=client('1'.repeat(32),{v:'remote'}),b=client('2'.repeat(32));await f.run(a);
    let release,entered;const started=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
    const stall=async()=>{entered();await gate;};
    if(stage==='identity'){const original=f.tools.loadLibraryId;f.tools.loadLibraryId=async()=>{await stall();return original();};}
    else if(stage==='directory'){const original=f.root.getDirectoryHandle;f.root.getDirectoryHandle=async function(...args){await stall();return original.apply(this,args);};}
    else{const dir=f.dir(),original=dir.values;dir.values=async function*(){if(stage==='enumeration')await stall();for await(const entry of original.call(this)){const get=entry.getFile;entry.getFile=async()=>{if(stage==='file')await stall();const file=await get();if(stage==='text')file.text=async()=>{await stall();return f.dir().files.get(entry.name);};return file;};yield entry;}};}
    const controller=new AbortController(),work=f.run(b,{signal:controller.signal}),settled=work.then(()=>false,error=>error.name==='AbortError');await started;controller.abort();
    const canceled=await Promise.race([settled,new Promise(resolve=>setTimeout(()=>resolve(false),100))]);release();await settled;assert.equal(canceled,true,stage+' read must stop waiting');assert.deepEqual(b.peek().data,{});assert.deepEqual(b.backups,[]);
  }
});

test('cancellation drains a publication already started but prevents a new intent after device lookup',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{v:'keep'});let release,entered;
  const gate=new Promise(resolve=>release=resolve),started=new Promise(resolve=>entered=resolve);f.setHook(async()=>{entered();await gate;});
  const controller=new AbortController(),work=f.run(a,{signal:controller.signal}),settled=work.then(()=>true,()=>true);await started;controller.abort();
  assert.equal(await Promise.race([settled,new Promise(resolve=>setTimeout(()=>resolve(false),100))]),false,'in-flight publication must keep waiting for confirmation');
  release();await work;assert.equal(a.peek().state.pending,null);assert.deepEqual(a.peek().data,{v:'keep'});assert.equal(f.dir().files.size,1);
  const other=fixture(),b=client('2'.repeat(32),{v:'local'}),abort=new AbortController();b.saveDeviceId=async()=>{abort.abort();return '2'.repeat(32);};await assert.rejects(other.run(b,{signal:abort.signal}),error=>error.name==='AbortError');assert.equal(b.peek().state.pending,null);assert.equal(other.dir(),undefined);
});

test('OS metadata in a shared-save folder cannot block play or sync and is never read or removed',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{level:'1'}),b=client('2'.repeat(32));await f.run(a);
  const dir=f.dir(),snapshot=[...dir.files.keys()][0],metadata=['.DS_Store','Thumbs.db','desktop.ini','._'+snapshot];
  for(const name of metadata)dir.files.set(name,'OS metadata, not JSON');
  const get=dir.getFileHandle;dir.getFileHandle=async function(name,...args){const handle=await get.call(this,name,...args);if(metadata.includes(name))handle.getFile=async()=>{throw Error('Metadata must not be opened');};return handle;};
  assert.equal((await f.run(b,{pullOnly:true})).state,'downloaded');assert.deepEqual(b.peek().data,{level:'1'});
  b.edit({level:'2'});assert.equal((await f.run(b)).state,'uploaded');await f.run(a);assert.deepEqual(a.peek().data,{level:'2'});
  for(const name of metadata)assert.equal(dir.files.get(name),'OS metadata, not JSON');
  for(const name of ['notes.json','unknown.tmp','._notes.json']){dir.files.set(name,'keep');await assert.rejects(f.run(a),/不明なファイル/);assert.equal(dir.files.get(name),'keep');dir.files.delete(name);}
  const values=dir.values;dir.values=async function*(){yield {name:'.DS_Store',kind:'directory'};yield* values.call(this);};await assert.rejects(f.run(a),/不明なファイル/);dir.values=values;
  dir.files.set(snapshot,'{broken');await assert.rejects(f.run(a),/壊れて/);assert.deepEqual(a.peek().data,{level:'2'});
});

test('NAS thumbnail directory is ignored without traversal while unknown directories remain errors',async()=>{
 const f=fixture(),a=client('1'.repeat(32),{level:'keep'}),b=client('2'.repeat(32));await f.run(a);const dir=f.dir(),values=dir.values;
 let name='@eaDir';dir.values=async function*(){yield {name,kind:'directory',values(){throw Error('Must not traverse NAS metadata');}};yield* values.call(this);};
 assert.equal((await f.run(b,{pullOnly:true})).state,'downloaded');assert.deepEqual(b.peek().data,{level:'keep'});
 b.edit({level:'next'});assert.equal((await f.run(b)).state,'uploaded');await f.run(a);assert.deepEqual(a.peek().data,{level:'next'});
 for(name of ['unknown','@eaDir-backup','.DS_Store'])await assert.rejects(f.run(a),/不明なファイル/);
 name='@eaDir';const snapshot=[...dir.files.keys()][0];dir.files.set(snapshot,'{broken');await assert.rejects(f.run(a),/壊れて/);
});

test('snapshot IDs must be strings rather than arrays that coerce to valid IDs',async()=>{
 const f=fixture(),a=client('1'.repeat(32),{v:'keep'});await f.run(a);const dir=f.dir(),[name,text]=[...dir.files][0],record=JSON.parse(text);
 for(const key of ['revision','deviceId']){dir.files.set(name,JSON.stringify({...record,[key]:[record[key]]}));await assert.rejects(f.run(client('2'.repeat(32))),/形式・作品ID/);}
});

test('malformed pending IDs are rejected before opening the local database',async()=>{
 const device='1'.repeat(32),record={schema:1,libraryId,gameId,revision:'2'.repeat(32),deviceId:device,clock:{[device]:1},createdAt:new Date().toISOString(),data:{v:'keep'}};
 for(const key of ['revision','deviceId'])await assert.rejects(commitSaveSync(libraryId,gameId,{data:{},state:{}},{schema:1,base:null,clock:{},pending:{...record,[key]:[record[key]]}}),/セーブ同期の形式/);
});


test('stale conflict choices cannot overwrite a local save changed after the choice was shown',async()=>{
 for(const choice of ['local','remote']){
  const f=fixture(),a=client('1'.repeat(32),{v:'remote'}),b=client('2'.repeat(32),{v:'local'});await f.run(a);
  const conflict=await f.run(b),shared=[...f.dir().files];b.edit({v:'new local progress'});
  await assert.rejects(f.run(b,{resolution:{revision:choice==='local'?'local':conflict.heads[0].revision,fingerprint:conflict.fingerprint}}),/変わりました/);
  assert.deepEqual(b.peek().data,{v:'new local progress'});assert.equal(b.peek().state.pending,null);assert.deepEqual(b.backups,[]);assert.deepEqual([...f.dir().files],shared);
  const fresh=await f.run(b);assert.equal(fresh.state,'conflict');assert.notEqual(fresh.fingerprint,conflict.fingerprint);
  await f.run(b,{resolution:{revision:fresh.heads[0].revision,fingerprint:fresh.fingerprint}});
  assert.deepEqual(b.peek().data,{v:'remote'});assert.deepEqual(b.backups.at(-1),{v:'new local progress'});
 }
});

test('local save key ordering alone does not invalidate a conflict choice',async()=>{
 const f=fixture(),a=client('1'.repeat(32),{v:'remote'}),b=client('2'.repeat(32),{alpha:'A',beta:'B'});await f.run(a);const conflict=await f.run(b);
 b.edit({beta:'B',alpha:'A'});await f.run(b,{resolution:{revision:'local',fingerprint:conflict.fingerprint}});assert.deepEqual(b.peek().data,{alpha:'A',beta:'B'});
});

test('a shared folder missing the local branch cannot silently replace a previously synced save',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{v:'base'}),b=client('2'.repeat(32));
  await f.run(a);await f.run(b);
  a.edit({v:'local branch'});await f.run(a);
  const localBranch=[...f.dir().files].find(([,text])=>JSON.parse(text).data.v==='local branch');
  assert(localBranch);
  f.dir().files.delete(localBranch[0]);
  b.edit({v:'other branch'});await f.run(b);
  const before=a.peek(),shared=[...f.dir().files];
  const conflict=await f.run(a,{pullOnly:true});
  assert.equal(conflict.state,'conflict');
  assert.deepEqual(a.peek(),before);
  assert.deepEqual([...f.dir().files],shared);
  await f.run(a,{resolution:{revision:'local',fingerprint:conflict.fingerprint}});
  assert.deepEqual(a.peek().data,{v:'local branch'});
  assert.equal((await f.run(b)).state,'downloaded');
  assert.deepEqual(b.peek().data,{v:'local branch'});
});

test('read-only play can verify a committed save without publishing a missing or different snapshot',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{v:'keep'});
  f.setHook(()=>{throw new DOMException('Disconnected','NetworkError');});
  await assert.rejects(f.run(a),/共有結果/);
  const before=a.peek(),name=before.state.pending.revision+'.json';
  const text=JSON.stringify(before.state.pending);
  f.root.queryPermission=async()=> 'denied';
  f.setHook(()=>{assert.fail('Read-only confirmation must never write');});

  await assert.rejects(f.run(a,{pullOnly:true}),/前回のセーブ共有/);
  assert.equal(f.dir().files.size,0);
  assert.deepEqual(a.peek(),before);

  f.dir().files.set(name,'different');
  await assert.rejects(f.run(a,{pullOnly:true}),/確認記録が一致しません/);
  assert.equal(f.dir().files.get(name),'different');
  assert.deepEqual(a.peek(),before);

  f.dir().files.set(name,text);
  assert.equal((await f.run(a,{pullOnly:true})).state,'unchanged');
  assert.equal(a.peek().state.pending,null);
  assert.deepEqual(a.peek().data,{v:'keep'});
  assert.deepEqual([...f.dir().files],[[name,text]]);
  assert.deepEqual(a.backups,[]);
});

test('canceling a pending retry stops stalled preflight without touching the receipt or shared files',async()=>{
  for(const stage of ['permission','identity','snapshot']){
    const f=fixture(),a=client('1'.repeat(32),{v:'keep'});
    f.setHook(()=>{throw new DOMException('Disconnected','NetworkError');});
    await assert.rejects(f.run(a),/共有結果/);
    const before=a.peek();
    f.setHook(()=>{assert.fail('Canceled retry must never write');});
    let enter,release;
    const entered=new Promise(resolve=>enter=resolve),gate=new Promise(resolve=>release=resolve);
    const stall=async()=>{enter();await gate;};
    if(stage==='permission')f.root.queryPermission=async()=>{await stall();return 'granted';};
    if(stage==='identity'){
      let reads=0;
      f.tools.loadLibraryId=async()=>{if(++reads===2)await stall();return libraryId;};
    }
    if(stage==='snapshot'){
      const dir=f.dir(),get=dir.getFileHandle;
      dir.getFileHandle=async name=>{await stall();return get.call(dir,name);};
    }
    const controller=new AbortController();
    const work=f.run(a,{signal:controller.signal}).then(()=>false,error=>error.name==='AbortError');
    await entered;
    controller.abort();
    const stopped=await Promise.race([work,new Promise(resolve=>setTimeout(()=>resolve(false),100))]);
    release();
    await work;
    assert.equal(stopped,true,stage+' preflight must cancel promptly');
    assert.deepEqual(a.peek(),before);
    assert.equal(f.dir().files.size,0);
  }
});

test('replacing the shared save directory during a write leaves the local receipt pending',async()=>{
  const f=fixture(),a=client('1'.repeat(32),{v:'keep'});
  f.setHook(()=>{
    const parent=f.root.dirs.get('.gameportal').dirs.get('shared-saves');
    parent.dirs.set(gameId,folder());
  });
  await assert.rejects(f.run(a),/共有結果を確認できません/);
  const {data,state}=a.peek();
  assert.deepEqual(data,{v:'keep'});
  assert(state.pending);
  assert.equal(f.dir().files.size,0);
  f.setHook(null);
  await f.run(a);
  assert(f.dir().files.has(state.pending.revision+'.json'));
  assert.equal(a.peek().state.pending,null);
});

test('launch bounds parallel history reads and preserves the newest snapshot',async()=>{
  const f=fixture(), a=client(), b=client('2'.repeat(32));
  for(let i=1;i<=10;i++){a.edit({level:String(i)});await f.run(a);}
  const dir=f.dir(),get=dir.getFileHandle.bind(dir);
  let active=0,peak=0,reads=0;
  dir.getFileHandle=async name=>{
    const entry=await get(name),read=entry.getFile;
    entry.getFile=async()=>{
      reads++;peak=Math.max(peak,++active);
      await new Promise(resolve=>setImmediate(resolve));
      active--;
      return read();
    };
    return entry;
  };
  await f.run(b,{pullOnly:true});
  assert.equal(reads,10);
  assert.equal(peak,4);
  assert.deepEqual(b.peek().data,{level:'10'});
});
