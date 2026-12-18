import assert from 'node:assert/strict';
import {test} from 'node:test';
import {moveMaterial,validateAttachments,addAttachments,listAttachments,removeAttachment,listAttachmentTrash,restoreAttachment} from '../offline-html/attachments.js';

function folder(native = false){
  let generatedTimestamp = 0;
  const subfolders=new Map(), files=new Map();
  const missing=()=>new DOMException('missing','NotFoundError');
  return {files,async getDirectoryHandle(name,{create}={}){
    if(!subfolders.has(name)){if(!create)throw missing();subfolders.set(name,folder(native));}
    return subfolders.get(name);
  },async getFileHandle(key){
    if(!files.has(key))throw missing();
    if (native) return {
      getFileInfo:async()=>({size:files.get(key).size, modified:String(files.get(key).lastModified)}),
      getFile:async()=>new File([files.get(key)],key,{lastModified:++generatedTimestamp}),
    };
    return {getFile:async()=>files.get(key)};
  },async removeEntry(key){if(!files.delete(key))throw missing();},
  async *values(){for(const name of subfolders.keys())yield {name,kind:'directory'};for(const name of files.keys())yield {name,kind:'file'};}};
}

const png=(name='画像.png')=>new File([Uint8Array.of(137,80,78,71,13,10,26,10)],name);
const pdf=(name='説明.pdf')=>new File(['%PDF-1.4'],name);
const game='a'.repeat(32), other='b'.repeat(32);
const write=async(dir,key,file)=>dir.files.set(key,file);

test('attachment names with Unicode line separators remain visible and keys cannot traverse folders',async()=>{
  const root=folder();
  await addAttachments(root,game,[pdf('資料\u2028説明.pdf')],write);
  assert.equal((await listAttachments(root,game)).length,1);
  for(const path of ['../file.pdf','dir\\file.png']){
    await assert.rejects(removeAttachment(root,game,{key:game+'-'+path},write),/確認できません/);
  }
});

test('attachments are optional, scoped by game, limited by type, and individually replaceable',async()=>{
  const root=folder();
  assert.deepEqual(await listAttachments(root,game),[]);
  const images=Array.from({length:10},()=>png());
  const pdfs=Array.from({length:10},()=>pdf());
  await addAttachments(root,game,[...images,...pdfs],write);
  const rows=await listAttachments(root,game,undefined,true);
  assert.equal(rows.length,20);
  assert.equal(new Set(rows.map(file=>file.key)).size,20);
  assert.deepEqual(await listAttachments(root,other),[]);
  await assert.rejects(addAttachments(root,game,[png()],write),/各10件/);
  await assert.rejects(addAttachments(root,game,[pdf()],write),/各10件/);
  const removed=rows.find(row=>row.kind==='image');
  await removeAttachment(root,game,removed,write);
  const [backup]=await listAttachmentTrash(root,game);
  assert.equal(backup.key,removed.key);
  await restoreAttachment(root,game,backup,write);
  assert.deepEqual(await listAttachmentTrash(root,game),[]);
  const restored=(await listAttachments(root,game,undefined,true)).find(row=>row.key===removed.key);
  await removeAttachment(root,game,restored,write);
  await addAttachments(root,game,[png('別の画像.PNG')],write);
  const next=await listAttachments(root,game);
  assert.equal(next.length,20);
  assert(!next.some(file=>file.key===removed.key));
  assert(next.some(file=>file.name==='別の画像.PNG'));
  assert.deepEqual(next.filter(file=>file.kind==='pdf').map(file=>file.key),rows.filter(file=>file.kind==='pdf').map(file=>file.key));
});

test('attachments reject same-byte-count corruption and stale deletion',async()=>{
  const root=folder();
  await assert.rejects(addAttachments(root,game,[pdf()],(dir,key)=>write(dir,key,new File(['%PDF-2.0'],'wrong.pdf'))),/一致しません/);
  assert.deepEqual(await listAttachments(root,game),[]);
  await addAttachments(root,game,[pdf()],write);
  const [row]=await listAttachments(root,game,undefined,true);
  const files=await (await(await root.getDirectoryHandle('.gameportal',{})).getDirectoryHandle('attachments',{})).getDirectoryHandle(game,{});
  files.files.set(row.key,new File(['%PDF-1.4'],row.name,{lastModified:row.modified+1}));
  await assert.rejects(removeAttachment(root,game,row,write),/添付が変わりました/);
  const [newRow]=await listAttachments(root,game,undefined,true);
  await assert.rejects(removeAttachment(root,game,newRow,async()=>{throw Error('offline');}),/offline/);
  assert.deepEqual(await listAttachmentTrash(root,game),[]);
  assert.equal((await listAttachments(root,game)).length,1);
});

test('reject mislabeled and oversized optional files before saving, and undo only the failed batch',async()=>{
  await assert.rejects(validateAttachments([new File(['text'],'fake.pdf')]),/拡張子/);
  await assert.rejects(validateAttachments([new File(['%PDF-1.4',new Uint8Array(20*1024*1024)],'large.pdf')]),/20 MB/);
  const root=folder();
  await addAttachments(root,game,[pdf('previous.pdf')],write);
  await assert.rejects(addAttachments(root,game,[png(),pdf()],async(dir,key,file)=>{
    await write(dir,key,file);
    if(file.name.endsWith('.pdf'))throw Error('disconnected');
  }),/disconnected/);
  assert.deepEqual((await listAttachments(root,game)).map(file=>file.name),['previous.pdf']);
});

test('native listings use disk timestamps for stale checks even when each File read gets a new date',async()=>{
  const root = folder(true);
  await addAttachments(root,game,[pdf()],write);
  const [listed] = await listAttachments(root,game,undefined,true);
  const active = await (await (await root.getDirectoryHandle('.gameportal')).getDirectoryHandle('attachments')).getDirectoryHandle(game);
  active.files.set(listed.key,new File(['%PDF-1.5'],listed.name,{lastModified:Number(listed.modified)+1}));
  await assert.rejects(removeAttachment(root,game,listed,write),/添付が変わりました/);
  const [updated] = await listAttachments(root,game,undefined,true);
  await removeAttachment(root,game,updated,write);
  const [backup] = await listAttachmentTrash(root,game);
  await restoreAttachment(root,game,backup,write);
  assert.equal(await active.files.get(listed.key).text(),'%PDF-1.5');
});

for (const native of [false,true]) {
  test('failed batch preserves a concurrent replacement, native='+native,async()=>{
    const root=folder(native);
    let first;
    await assert.rejects(addAttachments(root,game,[pdf(),png()],async(dir,key,file)=>{
      await write(dir,key,file);
      if (!first) { first=key; return; }
      await write(dir,first,new File(['%PDF-2.0'],first,{lastModified:dir.files.get(first).lastModified}));
      throw Error('disconnected');
    }),/確認/);
    assert.deepEqual((await listAttachments(root,game)).map(row=>row.key),[first]);
  });

  test('moving back to default order requires a valid saved record, native='+native,async()=>{
    const root=folder(native);
    await addAttachments(root,game,[png(),pdf()],write);
    const keys=async()=> (await listAttachments(root,game)).map(row=>row.key);
    const initial=await keys();
    const save=(dir,key,value)=>write(dir,key,new File([value],key));
    await moveMaterial(root,game,initial,0,1,save);
    assert.deepEqual(await keys(),initial.slice().reverse());
    await assert.rejects(moveMaterial(root,game,initial,0,1,save),/変更/);
    await assert.rejects(moveMaterial(root,game,await keys(),0,1,(dir,key)=>save(dir,key,'{')),/確認/);
    await moveMaterial(root,game,await keys(),0,1,save);
    assert.deepEqual(await keys(),initial.slice().reverse());
  });
}

for (const native of [false,true]) {
  test('failed upload leaves no empty material occupying a slot, native='+native,async()=>{
    const root=folder(native);
    await assert.rejects(addAttachments(root,game,[pdf()],async(dir,key)=>{
      await write(dir,key,new File([],key));
      throw Error('quota');
    }),/quota/);
    assert.deepEqual(await listAttachments(root,game),[]);
  });

  test('retry deletion after interrupted backup and restore, native='+native,async()=>{
    const root=folder(native);
    await addAttachments(root,game,[pdf()],write);
    const [row]=await listAttachments(root,game,undefined,true);
    await assert.rejects(removeAttachment(root,game,row,async(dir,key)=>{
      await write(dir,key,new File([],key));
      const get=dir.getFileHandle.bind(dir);
      dir.getFileHandle=async name=>({
        ...await get(name),
        async createWritable({mode}){
          assert.equal(mode,'exclusive');
          let pending;
          return {write:async file=>{pending=file;},close:()=>write(dir,name,pending),abort:async()=>{}};
        }
      });
      throw Error('offline');
    }),/offline/);
    assert.equal((await listAttachments(root,game)).length,1);
    await removeAttachment(root,game,row,write);
    const [backup]=await listAttachmentTrash(root,game);
    await restoreAttachment(root,game,backup,write);
    assert.deepEqual((await listAttachments(root,game)).map(item=>item.key),[row.key]);
  });
}

test('retry aborts when another writer fills the empty backup during repair',async()=>{
  const root=folder();
  await addAttachments(root,game,[pdf()],write);
  const [row]=await listAttachments(root,game,undefined,true);
  let aborted=false;
  await assert.rejects(removeAttachment(root,game,row,async(dir,key)=>{
    await write(dir,key,new File([],key));
    const get=dir.getFileHandle.bind(dir);
    dir.getFileHandle=async name=>({
      ...await get(name),
      createWritable:async()=>({
        write:()=>write(dir,key,pdf()),
        close:async()=>assert.fail('unexpected overwrite'),
        abort:async()=>{aborted=true;}
      })
    });
    throw Error('offline');
  }),/offline/);
  await assert.rejects(removeAttachment(root,game,row,write),/変わりました/);
  assert.equal(aborted,true);
  assert.equal((await listAttachments(root,game)).length,1);
});
