import assert from 'node:assert/strict';
import {test} from 'node:test';
import {validateAttachments,addAttachments,listAttachments,removeAttachment,listAttachmentTrash,restoreAttachment} from '../offline-html/attachments.js';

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
