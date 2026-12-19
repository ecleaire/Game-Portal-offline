import {connectionInfo,portableLauncher,legacyScope,creatorScope} from '../offline-html/folder-sharing.js';
import {measureLibraryUsage} from '../offline-html/usage.js';
import * as contentStorage from '../offline-html/updates.js';
import {checkCompatibility,ensureCompatibility,LAUNCHER_VERSION} from '../offline-html/compatibility.js';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safePath, tagsFrom, gameId, validatePyxapp, embeddedPyxel, embeddedPyxelBytes, loadMetadata, saveMetadata, loadGameSettings, saveGameSettings, scan, readTree, postGame, loadLibraryId, ensureLibraryId } from '../offline-html/library.js';
import { validSave, validSaveBackups } from '../offline-html/local-state.js';
import { sameLibraryView,cardViewKey,sameCardView } from '../offline-html/sync.js';
import { replaceGameContent,restoreGameContent,verifyContentUpdate } from '../offline-html/updates.js';

test('shared library comparison ignores fresh handles but detects settings and identity errors',async()=>{
  const game={path:'a.html',id:'one',title:'A',tags:['tag'],settingsText:null,handle:{},folder:{}};
  assert.equal(await sameLibraryView([game],[{...game,handle:{new:true},folder:{new:true}}]),true);
  for(const change of [{title:'B'},{tags:['other']},{settingsText:'changed'},{settingsError:'duplicate ID'},{thumbnail:'image'},{description:'overview'}])assert.equal(await sameLibraryView([game],[{...game,...change}]),false);
  assert.equal(await sameLibraryView([game],[]),false);
});
import { packageWebFiles } from '../assets/zip-upload.js';
import { unpackPrivateZip } from '../assets/private-preview.js';
import * as library from '../offline-html/library.js';
test('card reuse ignores internal revisions and handles but detects visible changes',()=>{
 const game={id:'one',path:'index.html',title:'Game',tags:['2D'],kind:'html',description:'About',thumbnail:null,settingsError:''};
 assert.equal(sameCardView(cardViewKey(game),{...game,handle:{fresh:true},folder:{fresh:true},updatedAt:'later',settingsText:'changed',contentVersion:'new',instructions:'New controls'}),true);
 for(const change of [{title:'New'},{tags:['3D']},{thumbnail:'data:image/png;base64,abc'},{description:'Changed'},{settingsError:'broken'}])assert.equal(sameCardView(cardViewKey(game),{...game,...change}),false);
});
import { inspectLibrary, localResources, loadSettingsHistory, restoreSettingsHistory } from '../offline-html/maintenance.js';
import * as preview from '../assets/private-preview.js';

test('native game size preflight rejects oversized resources before materializing any bodies',async()=>{
  let reads=0;
  const file=(name,size)=>({kind:'file',name,getFileInfo:async()=>({size}),getFile:async()=>{reads++;throw Error('Must not fetch oversized game');}});
  const folder=entries=>({async *values(){yield* entries;}});
  await assert.rejects(readTree(folder([file('a.wasm',110*1024*1024),file('b.pck',2**31)]),new Map(),{fileBacked:true}),/2GB/);
  await assert.rejects(readTree(folder([file('a.wasm',-1)])),/サイズ/);
  assert.equal(reads,0);
});

test('native game folders exceed the former 200MB limit without intermediate buffers',async()=>{
  let reads=0;const entries=['a.wasm','b.pck'].map(name=>({kind:'file',name,getFileInfo:async()=>({size:110*1024*1024}),getFile:async()=>{reads++;return {size:110*1024*1024,arrayBuffer:()=>{throw Error('File-backed resources must stay lazy');}};}}));
  const files=await readTree({async *values(){yield* entries;}},new Map(),{fileBacked:true});assert.equal(reads,2);assert.equal(files.size,2);assert.equal([...files.values()].reduce((sum,file)=>sum+file.size,0),220*1024*1024);
});
import {searchGames} from '../offline-html/search.js';
import {checkUpload,cropRect} from '../offline-html/improvements.js';
import {analyzeDependencies,inspectUploadDependencies} from '../offline-html/dependencies.js';

test('upload preflight detects missing static/Godot resources and malformed archives without a destination or writes',async()=>{
  const file=(name,text)=>new File([text],name,{type:'text/html'});
  await assert.rejects(checkUpload([file('game.html','<script src="game.js"></script>')],library,preview,localResources),/game.js/);
  await assert.rejects(checkUpload([file('game.html','const GODOT_CONFIG = {"fileSizes":{"game.wasm":10}};')],library,preview,localResources),/game.wasm/);
  await assert.rejects(checkUpload([file('broken.zip','invalid')],library,preview,localResources),/ZIPを読み取れません/);
  const zip=await packageWebFiles([file('release/index.html','<script src="game.js"></script>'),new File(['x'],'release/game.js')]);
  const result=await checkUpload([new File([zip],'game.zip')],library,preview,localResources);assert.equal(result.entry,'index.html');assert.deepEqual(result.missing,[]);
  const folder=[file('index.html','<img src="picture.png">'),new File(['pixels'],'picture.png')];for(const f of folder)Object.defineProperty(f,'webkitRelativePath',{value:'release/'+f.name});
  assert.equal((await checkUpload(folder,library,preview,localResources)).entry,'index.html');
  await assert.rejects(checkUpload([{name:'big.zip',size:2**31}],library,preview,localResources),/2GB/);
  await assert.rejects(checkUpload([file('A.html','a'),file('a.html','b')],library,preview,localResources),/同じ名前/);
});
test('oversized single-file uploads fail before buffering or creating destination files',async()=>{
  for(const name of ['large.html','large.zip','large.pyxapp']){
    const memory=memoryFolder();let reads=0;
    await assert.rejects(postGame(memory.root,[{name,size:name.endsWith('.pyxapp')?51*1024*1024:2**31,arrayBuffer:async()=>{reads++;throw Error('must not buffer');}}],preview),name.endsWith('.pyxapp')?/50MB/:/2GB/);
    assert.equal(reads,0);assert.equal(memory.files.size,0);assert.equal(memory.folders.size,0);
  }
});

test('image crop stays inside the source for wide/tall images, endpoints and zoom',()=>{
  for(const [w,h]of [[1200,300],[300,1200],[960,540]])for(const z of [1,2,3])for(const p of [0,50,100]){
    const r=cropRect(w,h,z,p,p);assert(r.x>=0&&r.y>=0&&r.x+r.width<=w+1e-8&&r.y+r.height<=h+1e-8);assert(Math.abs(r.width/r.height-16/9)<1e-8);
  }
  assert.equal(cropRect(1200,540,1,0,50).x,0);assert.equal(cropRect(1200,540,1,100,50).x,240);
});

test('folder uploads reject portal records and conflicting paths before reading or writing',async()=>{
  const selections=[
    ['release/index.html','release/.gameportal-content.json'],
    ['release/index.html','release/index.html.gameportal.json'],
    ['release/index.html','release/.gameportal-versions/old/data'],
    ['release/index.html','release/assets','release/assets/data.bin'],
    ['release/index.html','release/Assets/a.bin','release/assets/b.bin'],
    ['release/index.html','release/IMAGE.png','release/image.png'],
    ['release/index.html','release/ガ.png','release/カ\u3099.png'],
    ['release/index.html','release/café.png','release/cafe\u0301.png'],
    ['release/index.html','release/Café/a.bin','release/cafe\u0301/b.bin'],
    ['release/index.html','release/ガ','release/カ\u3099/data.bin'],
    ['first/index.html','second/data.bin'],
    ['release/index.html','loose.bin']
  ];
  for(const paths of selections){
    let reads=0;const files=paths.map(path=>{const f=new File(['<h1>Game</h1>'],path.split('/').at(-1));if(path.includes('/'))Object.defineProperty(f,'webkitRelativePath',{value:path});f.arrayBuffer=async()=>{reads++;throw Error('must not read');};return f;});
    await assert.rejects(checkUpload(files,library,preview,localResources),/保存先|管理用|同じ名前|フォルダー/);
    const m=memoryFolder();await assert.rejects(postGame(m.root,files,preview),/保存先|管理用|同じ名前|フォルダー/);
    assert.equal(reads,0);assert.equal(m.folders.size,0);assert.equal(m.files.size,0);
  }
  const m=await postedFixture(),files=['index.html','.gameportal-content.json'].map(name=>{const f=new File(['{}'],name);Object.defineProperty(f,'webkitRelativePath',{value:'release/'+name});return f;});
  await assert.rejects(replaceGameContent(m.root,m.game,files,m.id,library,preview,updateCheck),/管理用/);
  assert.equal(m.owner.folders.has('.gameportal-versions'),false);assert.equal(m.owner.files.has('.gameportal-content.json'),false);
});

test('Unicode name collisions stop content updates before creating staging data',async()=>{
  const m=await postedFixture(),before=[...m.owner.files];
  for(const paths of [['index.html','ガ.png','カ\u3099.png'],['index.html','Café/a.bin','cafe\u0301/b.bin']]){
    let reads=0;const files=paths.map(path=>{const file=new File(['game'],path.split('/').at(-1));Object.defineProperty(file,'webkitRelativePath',{value:'release/'+path});file.arrayBuffer=async()=>{reads++;throw Error('Must reject before reading');};return file;});
    await assert.rejects(replaceGameContent(m.root,m.game,files,m.id,library,preview,updateCheck),/同じ名前/);
    assert.equal(reads,0);assert.equal(m.owner.folders.has('.gameportal-versions'),false);assert.deepEqual([...m.owner.files],before);
  }
});

test('upload collision comparison preserves original Unicode names and distinct compatibility characters',()=>{
  const names=['index.html','カ\u3099/絵.png','Ａ.txt','A.txt'];
  const files=names.map(name=>({name:name.split('/').at(-1),webkitRelativePath:'release/'+name}));
  assert.deepEqual(library.uploadPaths(files),names);
  // Canonically identical parent spelling is rejected even with distinct leaves.
  assert.throws(()=>library.uploadPaths([{name:'one',webkitRelativePath:'release/ガ/one'},{name:'two',webkitRelativePath:'release/カ\u3099/two'}]),/同じ名前/);
});

test('game folder traversal bounds empty directories and depth before reading game bytes',async()=>{
  let visited=0,reads=0;
  const empty={name:'empty',kind:'directory',async *values(){}};
  const many={async *values(){for(let i=0;i<10001;i++){visited++;yield {...empty,name:'d'+i};}yield {name:'index.html',kind:'file',getFile:async()=>{reads++;return new File(['game'],'index.html');}};}};
  await assert.rejects(readTree(many),/フォルダー|項目/);assert.equal(visited,10001);assert.equal(reads,0);
  const deep=depth=>({name:'d',kind:'directory',async *values(){if(depth)yield deep(depth-1);else yield {name:'index.html',kind:'file',getFile:async()=>{reads++;return new File(['game'],'index.html');}};}});
  await assert.rejects(readTree(deep(21)),/階層/);assert.equal(reads,0);
  assert.equal(new TextDecoder().decode((await readTree(deep(20))).get('d/'.repeat(20)+'index.html')),'game');
});

test('portable paths reject traversal, alternate streams and Windows aliases', () => {
  for(const path of ['../secret','/secret','x/../secret','C:/secret','x\\y','a:stream','con.txt','x/COM1','x.','x ','a//b','a/\u0000b']) assert.throws(()=>safePath(path));
  assert.deepEqual(safePath('日本語ゲーム/assets/my-file.png'),['日本語ゲーム','assets','my-file.png']);
});

test('search combines scope, format, environment and AND/OR tags without mutating the library', () => {
  const games=[{path:'a',title:'Ａlpha',kind:'html',tags:['action','solo'],developmentEnvironment:'Godot',description:'blue sky',instructions:'Space jump',updatedAt:'2026-10-14T00:00:00Z'},{path:'b',title:'Beta',kind:'zip',tags:['action'],developmentEnvironment:'Scratch',description:'blue ocean',instructions:'mouse',updatedAt:'2026-10-15T00:00:00Z'},{path:'c',title:'Gamma',kind:'pyxapp',tags:['solo'],developmentEnvironment:'Pyxel',description:'green forest',instructions:'Space',updatedAt:''}];
  const names=o=>searchGames(games,o).map(g=>g.title);
  assert.deepEqual(names({query:'alpha GODOT'}),['Ａlpha']);assert.deepEqual(names({query:'Space',scope:'description'}),['Ａlpha','Gamma']);
  assert.deepEqual(names({query:'blue',scope:'title'}),[]);
  assert.deepEqual(names({kind:'zip',environment:'Scratch',query:'blue'}),['Beta']);
  assert.deepEqual(names({tags:['action','solo']}),['Ａlpha']);assert.equal(names({tags:['action','solo'],tagMatch:'any'}).length,3);
  assert.deepEqual(names({sort:'updated'}),['Beta','Ａlpha','Gamma']);assert.deepEqual(names({sort:'name-desc'}),['Gamma','Beta','Ａlpha']);
  assert.deepEqual(games.map(g=>g.path),['a','b','c']);
});
test('relative game IDs survive root relocation and tags are bounded and deduplicated', async () => {
  assert.equal(await gameId('game/main.html'),await gameId('game/main.html'));
  assert.notEqual(await gameId('game/main.html'),await gameId('other/main.html'));
  assert.deepEqual(tagsFrom(' action, パズル、action\nお気に入り '),['action','パズル','お気に入り']);
  assert.equal(tagsFrom(Array.from({length:40},(_,i)=>String(i)).join(',')).length,32);
  assert.equal(tagsFrom('a'.repeat(100))[0].length,32);
});
test('PYXAPP requires valid bounded ZIP directory and Pyxel startup marker', async () => {
  const app=await packageWebFiles([new File(['main.py'],'app/.pyxapp_startup_script'),new File(['import pyxel'],'app/main.py')]);
  const buffer=await app.arrayBuffer(); assert.doesNotThrow(()=>validatePyxapp(buffer));
  assert.throws(()=>validatePyxapp(new Uint8Array(20)));
  const noMarker=await packageWebFiles([new File(['x'],'app/main.py')]);const noMarkerBytes=await noMarker.arrayBuffer();assert.throws(()=>validatePyxapp(noMarkerBytes));
  const encrypted=new Uint8Array(buffer.slice(0)), view=new DataView(encrypted.buffer);
  for(let at=0;at<encrypted.length-46;at++)if(view.getUint32(at,true)===0x02014b50){view.setUint16(at+8,1,true);break;}
  assert.throws(()=>validatePyxapp(encrypted));
  assert.equal(embeddedPyxel('<script src="https://cdn.example/pyxel.js"></script><script>launchPyxel({base64:"YWJjZA=="})</script>'),'YWJjZA==');
  assert.equal(embeddedPyxel('<script>evil({base64:"YWJjZA=="})</script>'),null);
});
test('metadata version and stale revision errors preserve existing files', async () => {
  let text=JSON.stringify({schema:1,revision:'new',games:{}}), writes=0;
  const root={getDirectoryHandle:async()=>root,getFileHandle:async()=>({getFile:async()=>new File([text],'library.json'),createWritable:async()=>({write:async v=>{writes++;text=v;},close:async()=>{},abort:async()=>{}})})};
  await assert.rejects(saveMetadata(root,{schema:1,revision:'old',games:{}}),/更新/);assert.equal(writes,0);
  text=JSON.stringify({schema:2,revision:'new',games:{}});await assert.rejects(loadMetadata(root));assert.equal(writes,0);
  text='{invalid';await assert.rejects(loadMetadata(root));assert.equal(writes,0);
});

function memoryFolder(hooks = {}) {
  const files = new Map(), folders = new Map(), locks = new Set();
  const root = { name: 'games', kind: 'directory',
    getDirectoryHandle: async (name, options) => {
      if (!folders.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      if (!folders.has(name)) { const child = memoryFolder(hooks); child.root.name = name; folders.set(name, child); }
      return folders.get(name).root;
    },
    removeEntry: async name => {await hooks.remove?.(name);files.delete(name);folders.delete(name);},
    getFileHandle: async (name, options) => {
      if (!files.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      if (!files.has(name) && options?.create) files.set(name, '');
      return { name, kind: 'file', getFile: async () => {await hooks.read?.(name,files);return new File([files.get(name)], name, {lastModified:hooks.modified?.(name) ?? 0});}, createWritable: async options => {
        if (locks.has(name)) throw new DOMException('Locked','NoModificationAllowedError');
        if (options?.mode === 'exclusive') locks.add(name);
        await hooks.open?.(name, options, files);
        let pending; return { write: async value => { await hooks.write?.(name, value); pending = value; },
          close: async () => { await hooks.close?.(name,pending,files); files.set(name, pending); locks.delete(name); }, abort: async () => { locks.delete(name); } };
      }};
    }, async *values() { for (const name of files.keys()) yield await root.getFileHandle(name); for (const child of folders.values()) yield child.root; }
  };
  return { root, files, folders };
}

test('unconfirmed readback uses its exact history to classify confirmed, unchanged and changed without writes',async()=>{
  let arm=false,unreadable=false,writes=0;
  const m=memoryFolder({write:async()=>writes++,close:async name=>{if(arm&&name==='one.html.gameportal.json')unreadable=true;},read:async name=>{if(unreadable&&name==='one.html.gameportal.json')throw new DOMException('Disconnected during verification','NetworkError');}});
  m.files.set('one.html','game');let [game]=await scan(m.root,{games:{}});const values={title:'Initial',tags:[],developmentEnvironment:'',thumbnail:null};await saveGameSettings(m.root,game,values);[game]=await scan(m.root,{games:{}});const before=m.files.get('one.html.gameportal.json');arm=true;
  let error;try{await saveGameSettings(m.root,game,{...values,title:'Committed'});}catch(e){error=e;}assert.equal(error.code,'SETTINGS_SAVE_UNCONFIRMED');assert.match(error.message,/再保存せず/);unreadable=false;arm=false;const committed=m.files.get('one.html.gameportal.json'),count=writes;
  assert.equal((await library.verifySettingsSave(m.root,error.attempt)).state,'confirmed');m.files.set('one.html.gameportal.json',before);assert.equal((await library.verifySettingsSave(m.root,error.attempt)).state,'not-saved');
  m.files.set('one.html.gameportal.json',JSON.stringify({...JSON.parse(before),title:'External'}));assert.equal((await library.verifySettingsSave(m.root,error.attempt)).state,'changed');m.files.set('one.html.gameportal.json',committed);
  await assert.rejects(library.verifySettingsSave(m.root,{...error.attempt,expectedHash:'0'.repeat(64)}),/履歴が一致/);await assert.rejects(library.verifySettingsSave(m.root,{...error.attempt,libraryId:'f'.repeat(32)}),/別のライブラリ/);assert.equal(writes,count);
});
test('a close error is unconfirmed whether the stream committed or retained the old settings',async()=>{
  for(const committed of [false,true]){let arm=false;const m=memoryFolder({close:async(name,pending,files)=>{if(arm&&name==='one.html.gameportal.json'){if(committed)files.set(name,pending);throw new DOMException('Lost connection during close','NetworkError');}}});m.files.set('one.html','game');let [game]=await scan(m.root,{games:{}});const values={title:'Before',tags:[],developmentEnvironment:'',thumbnail:null};await saveGameSettings(m.root,game,values);[game]=await scan(m.root,{games:{}});arm=true;let error;try{await saveGameSettings(m.root,game,{...values,title:'After'});}catch(e){error=e;}assert.equal(error.code,'SETTINGS_SAVE_UNCONFIRMED');assert.equal((await library.verifySettingsSave(m.root,error.attempt)).state,committed?'confirmed':'not-saved');}
});
test('an unconfirmed initial post retains copies and the uploading marker instead of deleting a possibly committed game',async()=>{
  const m=memoryFolder({close:async(name,pending,files)=>{if(name.endsWith('.gameportal.json')){files.set(name,pending);throw new DOMException('Close result lost','NetworkError');}}});let error;try{await postGame(m.root,[new File(['<h1>Game</h1>'],'game.html')],{});}catch(e){error=e;}assert.equal(error.code,'SETTINGS_SAVE_UNCONFIRMED');const folder=m.folders.get(error.attempt.uploadFolder);assert(folder.files.has('game.html'));assert(folder.files.has('.gameportal-uploading'));assert.equal((await scan(m.root,{games:{}})).length,0);assert.equal((await library.verifySettingsSave(m.root,error.attempt)).state,'confirmed');
});
test('a same-size post write corruption is rejected without leaving a visible game',async()=>{
  let written=false;const m=memoryFolder({close:async(name)=>{if(name==='game.html')written=true;},read:async(name,files)=>{if(written&&name==='game.html')files.set(name,'<h1>FAIL</h1>');}});
  await assert.rejects(postGame(m.root,[new File(['<h1>Game</h1>'],'game.html')],{}),/内容が一致/);
  assert.equal((await scan(m.root,{games:{}})).length,0);
});
test('dependency checks resolve JS module and document bases and ignore comments, quoted source and regex',()=>{
  const js=`// fetch('comment.png')\nconst text="fetch('string.png')";const regex=/fetch('regex.png')/;import item from './module.js';export {item} from '../other.js';fetch('assets/data.json');new Worker(new URL('./worker.js',import.meta.url));import('./late.js');fetch(prefix+'.json');import('pkg');`;
  const r=analyzeDependencies(js,'js/main.js','js','index.html');assert.deepEqual(r.required.sort(),['js/module.js','other.js','assets/data.json','js/worker.js','js/late.js'].sort());assert(r.unverified.some(v=>v.includes('動的')));assert(r.unverified.some(v=>v.includes('import map')));
  const css=analyzeDependencies(`/* url(no.png) */ @import './theme.css';.a{background:url('../images/a.png?v=2');src:url(data:image/png;base64,x)}`,'css/main.css','css');assert.deepEqual(css.required.sort(),['css/theme.css','images/a.png'].sort());
  const html=analyzeDependencies('<img srcset="one.png 1x, two.png 2x"><style>.a{background:url(bg.png)}</style><script>fetch("https://example.test/data");fetch(variable);</script>','index.html','html');assert.deepEqual(html.required.sort(),['one.png','two.png','bg.png'].sort());assert.equal(html.external.length,1);assert(html.unverified.length>0);
  const embedded='<script>const css="<style>.x{background:url(fake.png)}</style>";const comment="<!-- <img src=fake2.png> -->";fetch("actual.png");</script><!-- <script>fetch("comment.png")</script> -->';assert.deepEqual(analyzeDependencies(embedded,'index.html','html').required,['actual.png']);assert.deepEqual(localResources(embedded,'index.html'),[]);
  assert.deepEqual(analyzeDependencies('<script data="encoded > style=\'url(fake.png)\'"></script><object data="actual.bin"></object>','index.html','html').required,['actual.bin']);
});
test('dependency checks distinguish custom member methods from global resource calls',async()=>{
  const custom=`scores.fetch('best-score');scores?.fetch('optional-score');game.Worker('turn');modules.require('./rule');store.import('./record');store.export('record');model.window.fetch('nested-score');`;
  const result=analyzeDependencies(custom,'js/main.js','js','index.html');
  assert.deepEqual(result.required,[]);assert(result.unverified.length>0);
  const globals=analyzeDependencies(`fetch('a.json');window.fetch('b.json');self.fetch('c.json');globalThis?.fetch('d.json');new window.Worker('worker.js');self.importScripts('extra.js');require('./module.js');import('./late.js');`,'js/main.js','js','index.html');
  assert.deepEqual(globals.required.sort(),['a.json','b.json','c.json','d.json','worker.js','extra.js','js/module.js','js/late.js'].sort());assert.deepEqual(globals.unverified,[]);assert.deepEqual(globals.workerEntries,['worker.js']);
  const checked=await checkUpload([new File(['<script>'+custom+'</script>'],'game.html')],library,preview,localResources);assert.deepEqual(checked.missing,[]);
  await assert.rejects(checkUpload([new File(['<script>window.fetch("missing.json")</script>'],'game.html')],library,preview,localResources),/不足.*missing.json/);
});
test('upload checks follow CSS import chains and JS literal imports, report dynamic/external refs and respect analysis budgets',async()=>{
  const text=(name,value)=>new File([value],name);const files=new Map([['index.html',text('index.html','<link rel="stylesheet" href="css/main.css"><script src="js/main.js"></script>')],['css/main.css',text('main.css','@import "theme.css";')],['css/theme.css',text('theme.css','.x{background:url(../missing.png)}')],['js/main.js',text('main.js','import "./child.js";fetch(variable);fetch("https://example.test/api");')],['js/child.js',text('child.js','import "./main.js";')]]);
  let result=await inspectUploadDependencies(files,'index.html',localResources);assert.deepEqual(result.missing,['missing.png']);assert.equal(result.external.length,1);assert(result.unverified.length>0);assert.equal(result.checkedFiles,5);
  files.set('css/main.css',{size:9*1024*1024,text:async()=>{throw new Error('Must not read over-budget text');}});result=await inspectUploadDependencies(files,'index.html',localResources);assert(result.unverified.some(v=>v.includes('容量上限')));
});
test('worker fetch/importScripts and nested HTML use their own document base',async()=>{
  const f=text=>new File([text],'file');const files=new Map([['index.html',f('<script src="js/main.js"></script><iframe src="pages/child.html"></iframe>')],['js/main.js',f('new Worker(new URL("./worker.js",import.meta.url));')],['js/worker.js',f('importScripts("lib/util.js");fetch("data.json");')],['js/lib/util.js',f('fetch("data.json");')],['js/data.json',f('{}')],['pages/child.html',f('<script>fetch("data.json")</script>')],['pages/data.json',f('{}')]]);
  const r=await inspectUploadDependencies(files,'index.html',localResources);assert.deepEqual(r.missing,[]);assert.deepEqual(r.unverified,[]);
});
test('explicit retry repairs only a verified empty initial placeholder and refuses already saved or changed settings',async()=>{
  let fail=true;const m=memoryFolder({close:async name=>{if(fail&&name==='one.html.gameportal.json')throw new DOMException('Close failed before commit','NetworkError');}});m.files.set('one.html','game');const [game]=await scan(m.root,{games:{}});let error;try{await saveGameSettings(m.root,game,{title:'Desired',tags:[],developmentEnvironment:'',thumbnail:null});}catch(e){error=e;}assert.equal(error.code,'SETTINGS_SAVE_UNCONFIRMED');assert.equal(m.files.get('one.html.gameportal.json'),'');assert.equal((await library.verifySettingsSave(m.root,error.attempt)).state,'not-saved');fail=false;await library.retrySettingsSave(m.root,error.attempt);assert.equal(JSON.parse(m.files.get('one.html.gameportal.json')).title,'Desired');await assert.rejects(library.retrySettingsSave(m.root,error.attempt),/上書きしません/);
});

test('a Godot data-only ZIP is rejected with Web export guidance before library writes', async () => {
  const { root, files, folders } = memoryFolder();
  files.set('existing.html', '<h1>existing</h1>');
  const zip = await packageWebFiles([new File(['game data'], 'project.binary')]);
  await assert.rejects(postGame(root, [new File([await zip.arrayBuffer()], 'snake.zip')], { unpackPrivateZip }), /起動用HTMLがありません.*Web書き出し/);
  assert.equal(folders.size, 0);
  assert.deepEqual([...files], [['existing.html', '<h1>existing</h1>']]);
});
test('failed post cleanup reports its remaining marker and never removes existing games',async()=>{
  const m=memoryFolder({write:async name=>{if(name==='new.html')throw new DOMException('Copy disconnected','NetworkError');},remove:async name=>{if(name.startsWith('game-'))throw new DOMException('Cleanup disconnected','NetworkError');}});m.files.set('existing.html','existing');await assert.rejects(postGame(m.root,[new File(['<h1>New</h1>'],'new.html')],{}),/追加途中.*ライブラリ点検/);assert.equal(m.files.get('existing.html'),'existing');const folder=[...m.folders.values()][0];assert(folder.files.has('.gameportal-uploading'));assert.equal((await scan(m.root,{games:{}})).length,1);
});

test('inspection finds missing files, broken settings, duplicate IDs and hidden uploads without any writes', async () => {
  let writes = 0;
  const {root,files} = memoryFolder({write:async()=>{writes++;}});
  await ensureLibraryId(root);writes=0;
  const settings={schema:1,id:'a'.repeat(32),title:'Example',tags:[],developmentEnvironment:'',thumbnail:null};
  files.set('one.html','<script src="missing.js"></script>');files.set('two.html','<h1>two</h1>');files.set('broken.html','<h1>broken</h1>');
  files.set('one.html.gameportal.json',JSON.stringify(settings));files.set('two.html.gameportal.json',JSON.stringify(settings));
  files.set('broken.html.gameportal.json','{broken');files.set('gone.html.gameportal.json',JSON.stringify({...settings,id:'b'.repeat(32)}));
  const pending=await root.getDirectoryHandle('pending',{create:true});
  const marker=await pending.getFileHandle('.gameportal-uploading',{create:true});const writer=await marker.createWritable();await writer.write('pending');await writer.close();writes=0;
  const before=JSON.stringify([...files]);const report=await inspectLibrary(root,library,preview);
  assert.equal(report.complete,true);assert.equal(report.checked,3);
  for(const kind of ['missing','config','duplicate','upload'])assert.ok(report.issues.some(i=>i.kind===kind),kind);
  assert.equal(report.issues.filter(i=>i.kind==='duplicate').length,2);
  assert.ok(report.issues.some(i=>i.kind==='missing'&&i.message.includes('missing.js')));
  assert.equal(writes,0);assert.equal(JSON.stringify([...files]),before);
});

test('resource inspection handles relative paths and Godot files, ignores comments, inline source and external URLs', () => {
  const html='<script src="../lib/game.js?v=1"></script><script>const text="<img src=\"not-an-asset.png\">";</script><!-- <img src="comment.png"> --><img src="cover.png"><img src="data:image/png;base64,x"><script src="https://example.com/external.js"></script>\nconst GODOT_CONFIG = {"fileSizes":{"game.wasm":10,"game.pck":20}};';
  assert.deepEqual(localResources(html,'games/index.html').sort(),['lib/game.js','games/cover.png','games/game.wasm','games/game.pck'].sort());
});

test('inspection catches explicit IDs that collide with a legacy game without a settings sidecar', async () => {
  const {root,files}=memoryFolder();await ensureLibraryId(root);
  files.set('legacy.html','<h1>legacy</h1>');files.set('new.html','<h1>new</h1>');
  files.set('new.html.gameportal.json',JSON.stringify({schema:1,id:await gameId('legacy.html'),title:'New',tags:[],developmentEnvironment:'',thumbnail:null}));
  const report=await inspectLibrary(root,library,preview);
  assert.equal(report.issues.filter(i=>i.kind==='duplicate').length,2);
});

test('inspection reports data-only ZIPs and unreadable folders without treating a partial scan as healthy', async () => {
  const {root,files}=memoryFolder();await ensureLibraryId(root);
  const zip=await packageWebFiles([new File(['data'],'project.binary')]);
  // memoryFolder returns File objects from strings or Blob-backed values.
  files.set('data.zip',zip);
  const report=await inspectLibrary(root,library,preview);assert.ok(report.issues.some(i=>i.kind==='missing'&&i.message.includes('HTML')));
  const denied={name:'denied',async *values(){throw new DOMException('Access denied','NotAllowedError');},getDirectoryHandle:async()=>{throw new DOMException('Access denied','NotAllowedError');}};
  const partial=await inspectLibrary(denied,library,preview);assert.equal(partial.complete,false);assert.ok(partial.issues.some(i=>i.kind==='unreadable'));
});

test('history restores name, tags, environment and image while retaining the game ID and recording a new history entry', async () => {
  const {root,files}=memoryFolder();files.set('one.html','<h1>one</h1>');
  const first={title:'Before',tags:['tag'],developmentEnvironment:'Godot',description:'Before description',instructions:'Before controls',thumbnail:'data:image/webp;base64,YWJjZA=='};
  let [game]=await scan(root,{games:{}});await saveGameSettings(root,game,first);
  [game]=await scan(root,{games:{}});const id=game.id;await saveGameSettings(root,game,{title:'After',tags:[],developmentEnvironment:'',description:'Changed',instructions:'Changed controls',thumbnail:null});
  [game]=await scan(root,{games:{}});const history=await loadSettingsHistory(root,game,library);
  const entry=history.entries.find(e=>e.before?.title==='Before');assert.ok(entry);
  await restoreSettingsHistory(root,game,entry.name,library);
  const {data}=await loadGameSettings(root,game.path);assert.equal(data.id,id);
  for(const key of Object.keys(first))assert.deepEqual(data[key],first[key]);
  assert.equal((await loadSettingsHistory(root,game,library)).entries.length,3);
});

test('optional descriptions remain compatible with old settings, survive image saves and reject invalid values before writes', async () => {
  const {root,files}=memoryFolder();files.set('one.html','<h1>one</h1>');
  const old={schema:1,id:'a'.repeat(32),title:'Old',tags:[],developmentEnvironment:'',thumbnail:null};files.set('one.html.gameportal.json',JSON.stringify(old));
  assert.equal((await loadGameSettings(root,'one.html')).data.description,'');
  let [game]=await scan(root,{games:{}});assert.equal(game.instructions,'');
  await saveGameSettings(root,game,{...old,description:'概要\n2行目',instructions:'Space：ジャンプ'});
  [game]=await scan(root,{games:{}});await saveGameSettings(root,game,{title:game.title,tags:game.tags,developmentEnvironment:game.developmentEnvironment,thumbnail:'data:image/webp;base64,YWJjZA=='});
  const saved=(await loadGameSettings(root,'one.html')).data;assert.equal(saved.description,'概要\n2行目');assert.equal(saved.instructions,'Space：ジャンプ');
  [game]=await scan(root,{games:{}});const before=files.get('one.html.gameportal.json');
  for(const values of [{description:'a'.repeat(2001)},{instructions:'a'.repeat(4001)},{description:123},{instructions:null}]) {
    if(values.instructions===null){assert.throws(()=>library.parseGameSettings(JSON.stringify({...saved,instructions:null})),/形式/);continue;}
    await assert.rejects(saveGameSettings(root,game,{...saved,...values}),/概要/);assert.equal(files.get('one.html.gameportal.json'),before);
  }
  assert.throws(()=>library.parseGameSettings(JSON.stringify({...old,description:[]})),/形式/);
});

test('history rejects a wrong game ID and stale restore without overwriting current settings', async () => {
  const {root,files}=memoryFolder();files.set('one.html','<h1>one</h1>');
  let [game]=await scan(root,{games:{}});await saveGameSettings(root,game,{title:'Before',tags:[],developmentEnvironment:'',thumbnail:null});
  [game]=await scan(root,{games:{}});await saveGameSettings(root,game,{title:'After',tags:[],developmentEnvironment:'',thumbnail:null});
  [game]=await scan(root,{games:{}});const entry=(await loadSettingsHistory(root,game,library)).entries.find(e=>e.before);
  const concurrent=JSON.parse(files.get(game.path+'.gameportal.json'));concurrent.title='Concurrent';files.set(game.path+'.gameportal.json',JSON.stringify(concurrent));
  await assert.rejects(restoreSettingsHistory(root,game,entry.name,library),/更新されています/);assert.equal(JSON.parse(files.get(game.path+'.gameportal.json')).title,'Concurrent');
  await library.writeFile(root,`.gameportal/history/${game.id}/aaaa.json`,JSON.stringify({schema:1,gamePath:game.path,savedAt:new Date().toISOString(),before:JSON.stringify({...concurrent,id:'f'.repeat(32)})}));
  const forged=(await loadSettingsHistory(root,game,library)).entries.find(e=>e.name==='aaaa.json');assert.match(forged.error,/ID/);
  await assert.rejects(restoreSettingsHistory(root,game,'aaaa.json',library),/ID/);
  await assert.rejects(restoreSettingsHistory(root,game,'../evil.json',library),/ファイル名/);
});
test('per-game files preserve settings, thumbnails and identity without changing other games', async () => {
  const { root, files } = memoryFolder(); files.set('one.html', '<h1>one</h1>'); files.set('two.html', '<h1>two</h1>');
  const metadata = { games: {} }, games = await scan(root, metadata);
  const image = 'data:image/webp;base64,YWJjZA==';
  await saveGameSettings(root, games[0], { title: 'Edited', tags: ['日本語'], developmentEnvironment: 'Godot 4.5', thumbnail: image });
  assert.equal(files.has('two.html.gameportal.json'), false);
  const [first] = (await scan(root, metadata)).filter(g => g.title === 'Edited');
  assert.equal(first.thumbnail, image); assert.equal(first.developmentEnvironment, 'Godot 4.5'); assert.equal(first.id, games[0].id);
  assert.equal((await readTree(root)).has('one.html.gameportal.json'), false);
  await assert.rejects(saveGameSettings(root, games[0], { title: 'Stale', tags: [], developmentEnvironment: '', thumbnail: null }), /更新/);
  const settings = await loadGameSettings(root, 'one.html');
  files.set('one.html.gameportal.json', JSON.stringify({ ...settings.data, title: 'Hand edited' }));
  await assert.rejects(saveGameSettings(root, first, { title: 'Stale', tags: [], developmentEnvironment: '', thumbnail: null }), /更新/);
  assert.equal((await loadGameSettings(root, 'one.html')).data.title, 'Hand edited');
  files.set('one.html.gameportal.json', JSON.stringify({ ...settings.data, schema: 2 }));
  await assert.rejects(loadGameSettings(root, 'one.html'), /形式/);
});
test('legacy metadata remains available until a game is edited into its own settings file', async () => {
  const { root, files } = memoryFolder(); files.set('old.html', 'game');
  const old = { games: { 'old.html': { title: 'Old title', tags: ['old'], thumbnail: true } } };
  const [game] = await scan(root, old); assert.equal(game.title, 'Old title'); assert.equal(game.thumbnail, true);
  await saveGameSettings(root, game, { title: 'New title', tags: game.tags, developmentEnvironment: 'Scratch', thumbnail: null });
  assert.equal((await scan(root, old))[0].title, 'New title'); assert.equal(old.games['old.html'].title, 'Old title');
});

test('offline tag suggestions retain the public portal categories without network dependencies', async () => {
  const presets = JSON.parse(await readFile(new URL('../offline-html/tag-presets.json', import.meta.url)));
  assert.equal(presets.tags.length, 77);
  assert.deepEqual([...new Set(presets.tags.map(t => t.category))], ['ジャンル','プレイ形式','画面・視点','操作','ゲームの特徴','雰囲気・デザイン','開発環境','対応環境']);
  for (const tag of presets.tags) { assert.equal(typeof tag.name,'string'); assert.ok(tag.name.length <= 32); }
});

test('settings keep recovery history and preserve the committed file when the NAS write fails', async () => {
  let fail = false;
  const {root,files,folders} = memoryFolder({ write: async name => { if(fail && name === 'one.html.gameportal.json') throw new Error('NAS disconnected'); } });
  files.set('one.html','game');
  let [game] = await scan(root,{games:{}});
  const values = {title:'Initial',tags:[],developmentEnvironment:'Godot',thumbnail:null};
  await saveGameSettings(root,game,values); [game] = await scan(root,{games:{}});
  const original=files.get('one.html.gameportal.json'); fail=true;
  await assert.rejects(saveGameSettings(root,game,{...values,title:'Unsaved edit'}),/NAS disconnected/);
  assert.equal(files.get('one.html.gameportal.json'),original);
  const history=folders.get('.gameportal').folders.get('history').folders.get(game.id).files;
  const attempts=[...history.values()].map(text=>JSON.parse(text));
  assert.equal(attempts.length,2);
  const failed=attempts.find(item=>JSON.parse(item.after).title==='Unsaved edit');
  assert.equal(failed.before,original);
  fail=false;[game]=await scan(root,{games:{}});const id=game.id;
  await saveGameSettings(root,game,{...values,title:'Recovered after reconnect'});
  [game]=await scan(root,{games:{}});assert.equal(game.id,id);assert.equal(game.title,'Recovered after reconnect');
});
test('settings recheck after acquiring the exclusive writer and reject simultaneous writers', async () => {
  let mutate=false;
  const {root,files} = memoryFolder({ open: async (name,options,stored) => {
    assert.equal(options.mode,'exclusive');
    if(mutate && name==='one.html.gameportal.json') { mutate=false; const current=JSON.parse(stored.get(name));current.title='External edit';stored.set(name,JSON.stringify(current)); }
  }});
  files.set('one.html','game');let [game]=await scan(root,{games:{}});
  const values={title:'Initial',tags:[],developmentEnvironment:'',thumbnail:null};
  await saveGameSettings(root,game,values);[game]=await scan(root,{games:{}});mutate=true;
  await assert.rejects(saveGameSettings(root,game,{...values,title:'Stale edit'}),/更新/);
  assert.equal(JSON.parse(files.get('one.html.gameportal.json')).title,'External edit');
  [game]=await scan(root,{games:{}});
  const results=await Promise.allSettled([saveGameSettings(root,game,{...values,title:'First'}),saveGameSettings(root,game,{...values,title:'Second'})]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.filter(r=>r.status==='rejected').length,1);
});
test('an independent writer committing during staging is not overwritten by a stale edit',async()=>{
  const name='one.html.gameportal.json';
  let peerEdit;
  const m=memoryFolder({write:async path=>{if(peerEdit&&path===name)m.files.set(name,peerEdit);}});
  m.files.set('one.html','game');
  const values={title:'Before',tags:[],developmentEnvironment:'',thumbnail:null};
  let [game]=await scan(m.root,{games:{}});
  await saveGameSettings(m.root,game,values);
  [game]=await scan(m.root,{games:{}});
  peerEdit=JSON.stringify({...JSON.parse(game.settingsText),title:'Saved on another PC'});
  await assert.rejects(saveGameSettings(m.root,game,{...values,title:'Stale edit'}),/更新されています/);
  assert.equal(m.files.get(name),peerEdit);
});

test('a corrupt settings file and duplicate IDs cannot break unrelated games', async () => {
  const {root,files}=memoryFolder();files.set('one.html','one');files.set('two.html','two');
  files.set('one.html.gameportal.json','{invalid');
  const list=await scan(root,{games:{}});assert.equal(list.length,2);
  assert.ok(list.find(g=>g.path==='one.html').settingsError);assert.equal(list.find(g=>g.path==='two.html').settingsError,'');
  files.delete('one.html.gameportal.json');const [game]=await scan(root,{games:{}});
  await saveGameSettings(root,game,{title:'First',tags:[],developmentEnvironment:'',thumbnail:null});
  files.set('two.html.gameportal.json',files.get('one.html.gameportal.json'));
  assert.ok((await scan(root,{games:{}})).every(g=>g.identityConflict));
});
test('posting is hidden until complete and interrupted imports remove only their own folder', async () => {
  let root, seenDuringCopy, fail=false;
  const memory=memoryFolder({write:async name=>{if(name==='Sample.html'){seenDuringCopy=await scan(root,{games:{}});if(fail)throw new Error('NAS disconnected');}}});
  root=memory.root;memory.files.set('existing.html','unchanged');
  await postGame(root,[new File(['<h1>game</h1>'],'Sample.html')],{});
  assert.equal(seenDuringCopy.length,1);assert.equal((await scan(root,{games:{}})).length,2);
  const before=[...memory.folders.keys()]; fail=true;
  await assert.rejects(postGame(root,[new File(['<h1>game</h1>'],'Sample.html')],{}),/NAS disconnected/);
  assert.deepEqual([...memory.folders.keys()],before);assert.equal(memory.files.get('existing.html'),'unchanged');
});

test('local save validation counts UTF-8 bytes and rejects non-string or oversized data', () => {
  assert.equal(validSave({level:'日本語'}),true);
  for(const value of [[],{level:1},{level:'あ'.repeat(180000)},Object.fromEntries(Array.from({length:1001},(_,i)=>[String(i),'value']))]) assert.equal(!!validSave(value),false);
});

test('a newly appearing upload marker also hides a folder during enumeration', async () => {
  const {root,files,folders}=memoryFolder();files.set('complete.html','complete');
  const child=await root.getDirectoryHandle('incomplete',{create:true});
  folders.get('incomplete').files.set('.gameportal-uploading','pending');folders.get('incomplete').files.set('index.html','partial');
  const original=child.getFileHandle;let first=true;
  child.getFileHandle=async(name,...args)=>{if(name==='.gameportal-uploading'&&first){first=false;throw new DOMException('Not visible yet','NotFoundError');}return original(name,...args);};
  assert.deepEqual((await scan(root,{games:{}})).map(game=>game.path),['complete.html']);
});

test('a library ID is initialized once, remains read-only for viewers, and separates libraries', async () => {
  const first=memoryFolder(), second=memoryFolder();
  assert.equal(await loadLibraryId(first.root),null); assert.equal(first.folders.size,0);
  const id=await ensureLibraryId(first.root);assert.match(id,/^[a-f0-9]{32}$/);
  assert.equal(await ensureLibraryId(first.root),id);assert.equal(await loadLibraryId(first.root),id);
  assert.notEqual(await ensureLibraryId(second.root),id);
  first.folders.get('.gameportal').files.set('library-id.json','{invalid');
  await assert.rejects(ensureLibraryId(first.root)); assert.equal(first.folders.get('.gameportal').files.get('library-id.json'),'{invalid');
});

async function postedFixture(hooks={}){
 const memory=memoryFolder(hooks),id=await ensureLibraryId(memory.root);await postGame(memory.root,[new File(['<h1>Original</h1>'],'old.html')],preview);const [game]=await scan(memory.root,{games:{}});return {...memory,game,id,owner:memory.folders.get(game.path.split('/')[0])};
}
const updateCheck=(files,tools,packages)=>checkUpload(files,tools,packages,localResources);

test('a temporary read failure in one game aborts the list; corrupt settings still identify that game',async()=>{
 let blocked='',writes=0;
 const failure=new DOMException('NAS temporarily unavailable','NetworkError');
 const m=await postedFixture({read:async name=>{if(blocked&&name===blocked)throw failure;},write:async()=>writes++});
 const existingWrites=writes,settings=m.game.path.split('/').at(-1)+'.gameportal.json';
 blocked=settings;
 await assert.rejects(scan(m.root,{games:{}}),error=>error===failure);
 blocked='.gameportal-content.json';
 m.owner.files.set(blocked,'{');
 await assert.rejects(scan(m.root,{games:{}}),error=>error===failure);
 blocked='';
 const [game]=await scan(m.root,{games:{}});
 assert.equal(game.id,m.game.id);assert.match(game.settingsError,/ゲーム本体の更新設定/);
 assert.equal(writes,existingWrites);
});
test('content release publishes changed filename without changing information or IDs and restores original bytes',async()=>{
 const m=await postedFixture(),before=m.owner.files.get('old.html.gameportal.json');
 await replaceGameContent(m.root,m.game,[new File(['<h1>New</h1>'],'new.html')],m.id,library,preview,updateCheck);
 let [game]=await scan(m.root,{games:{}});assert.equal(game.id,m.game.id);assert.equal(game.path,m.game.path);assert.equal(await(await game.handle.getFile()).text(),'<h1>New</h1>');assert.equal(m.owner.files.get('old.html.gameportal.json'),before);assert.equal(m.owner.files.get('old.html') instanceof File,true);
 await assert.rejects(replaceGameContent(m.root,m.game,[new File(['stale'],'newer.html')],m.id,library,preview,updateCheck),/他の画面/);
 await restoreGameContent(m.root,game,m.id,library);[game]=await scan(m.root,{games:{}});assert.equal(await(await game.handle.getFile()).text(),'<h1>Original</h1>');assert.equal(game.id,m.game.id);assert.equal(m.owner.files.get('old.html.gameportal.json'),before);
});
test('failed staged copy leaves original playable and never publishes a selector',async()=>{
 let armed=false;const m=await postedFixture({write:async name=>{if(armed&&name==='new.html')throw new DOMException('Disconnected','NetworkError');}});armed=true;
 await assert.rejects(replaceGameContent(m.root,m.game,[new File(['new'],'new.html')],m.id,library,preview,updateCheck),/Disconnected/);const [game]=await scan(m.root,{games:{}});assert.equal(await(await game.handle.getFile()).text(),'<h1>Original</h1>');assert.equal(game.settingsError,'');assert.equal(m.owner.files.has('.gameportal-content.json'),false);
});
test('uncertain selector close is persistent and distinguishes committed and original content without repeating the update',async()=>{
 for(const committed of [false,true]){let armed=false;const m=await postedFixture({close:async(name,pending,files)=>{if(armed&&name==='.gameportal-content.json'){if(committed)files.set(name,pending);throw new DOMException('Close result unknown','NetworkError');}}});armed=true;
 await assert.rejects(replaceGameContent(m.root,m.game,[new File(['new'],'new.html')],m.id,library,preview,updateCheck),error=>error.code==='CONTENT_UPDATE_UNCONFIRMED');assert(m.owner.files.has('.gameportal-content-pending.json'));armed=false;let [game]=await scan(m.root,{games:{}});assert.equal(game.contentPending,true);assert.equal(await(await game.handle.getFile()).text(),committed?'new':'<h1>Original</h1>');assert.equal((await verifyContentUpdate(m.root,game,m.id,library)).state,committed?'confirmed':'not-saved');[game]=await scan(m.root,{games:{}});assert.equal(game.contentPending,false);assert.equal(game.settingsError,'');
 }
});
test('rollback refuses altered backup bytes and a traversal selector only disables its own game',async()=>{
 const m=await postedFixture();await library.writeFile(m.root,'other.html','other');
 await replaceGameContent(m.root,m.game,[new File(['v2'],'second.html')],m.id,library,preview,updateCheck);let game=(await scan(m.root,{games:{}})).find(g=>g.path===m.game.path);
 await replaceGameContent(m.root,game,[new File(['v3'],'third.html')],m.id,library,preview,updateCheck);game=(await scan(m.root,{games:{}})).find(g=>g.path===m.game.path);
 const selector=JSON.parse(m.owner.files.get('.gameportal-content.json')),backup=m.owner.folders.get('.gameportal-versions').folders.get(selector.previous.version);backup.files.set('second.html','tampered');const before=m.owner.files.get('.gameportal-content.json');
 await assert.rejects(restoreGameContent(m.root,game,m.id,library),/更新ファイル/);assert.equal(m.owner.files.get('.gameportal-content.json'),before);
 selector.active.entry='../outside.html';m.owner.files.set('.gameportal-content.json',JSON.stringify(selector));const games=await scan(m.root,{games:{}});assert(games.find(g=>g.path===m.game.path).settingsError);assert.equal(games.find(g=>g.path==='other.html').settingsError,'');
});

test('library inspection checks the active release and detects missing updated files and pending content confirmation',async()=>{
 const m=await postedFixture();await replaceGameContent(m.root,m.game,[new File(['new'],'new.html')],m.id,library,preview,updateCheck);
 assert.equal((await inspectLibrary(m.root,library,preview)).issues.length,0);
 const selector=JSON.parse(m.owner.files.get('.gameportal-content.json'));m.owner.folders.get('.gameportal-versions').folders.get(selector.active.version).files.set('new.html','tampered');
 assert((await inspectLibrary(m.root,library,preview)).issues.some(i=>i.type==='config'||i.kind==='config'));
});

test('failed initial release verification removes only its empty selector and preserves original play',async()=>{
 let armed=false;const m=await postedFixture({close:async(name,pending,files)=>{if(armed&&name==='new.html')files.set(name,'changed');},read:async(name,files)=>{if(armed&&name==='new.html')files.set(name,'changed');}});armed=true;
 await assert.rejects(replaceGameContent(m.root,m.game,[new File(['new'],'new.html')],m.id,library,preview,updateCheck),/更新ファイル/);const [game]=await scan(m.root,{games:{}});assert.equal(game.settingsError,'');assert.equal(await(await game.handle.getFile()).text(),'<h1>Original</h1>');assert.equal(m.owner.files.has('.gameportal-content.json'),false);
});

test('a damaged selector keeps pending confirmation accessible and confirmation never overwrites a different result',async()=>{
 let armed=false;const m=await postedFixture({close:async(name,pending,files)=>{if(armed&&name==='.gameportal-content.json'){files.set(name,pending);throw new DOMException('Unknown close','NetworkError');}}});armed=true;await assert.rejects(replaceGameContent(m.root,m.game,[new File(['new'],'new.html')],m.id,library,preview,updateCheck),e=>e.code==='CONTENT_UPDATE_UNCONFIRMED');armed=false;m.owner.files.set('.gameportal-content.json','{partial');const [game]=await scan(m.root,{games:{}});assert(game.contentError);assert.equal(game.contentPending,true);assert.equal((await verifyContentUpdate(m.root,game,m.id,library)).state,'changed');assert.equal(m.owner.files.get('.gameportal-content.json'),'{partial');assert(m.owner.files.has('.gameportal-content-pending.json'));
});


test('an independent initializer keeps its library ID when another writer is staging',async()=>{
  const peerId='b'.repeat(32),peerRecord=JSON.stringify({schema:1,id:peerId});
  const m=memoryFolder({write(name){
    if(name==='library-id.json')m.folders.get('.gameportal').files.set(name,peerRecord);
  }});
  assert.equal(await ensureLibraryId(m.root),peerId);
  assert.equal(m.folders.get('.gameportal').files.get('library-id.json'),peerRecord);
});
test('reconnecting a known library does not initialize a replacement directory',async()=>{
  const m=memoryFolder();
  await assert.rejects(ensureLibraryId(m.root,'a'.repeat(32)),err=>err.code==='LIBRARY_ID_CHANGED');
  assert.equal(m.folders.size,0);
});
test('initialization can read a virtual empty ID on the open writer handle',async()=>{
  let committed=false;
  const m=memoryFolder({close(name){if(name==='library-id.json')committed=true;}});
  await ensureCompatibility(m.root);
  const folder=m.folders.get('.gameportal').root,open=folder.getFileHandle;
  folder.getFileHandle=async(name,options)=>{
    if(name==='library-id.json'&&!committed&&!options?.create)throw new DOMException('Missing','NotFoundError');
    return open(name,options);
  };
  const id=await ensureLibraryId(m.root);
  assert.equal(await loadLibraryId(m.root),id);
});
test('staged compatibility upgrades preserve peer requirements and abort on disconnect',async()=>{
  for(const disconnect of [false,true]){
    const hooks={},m=memoryFolder(hooks);
    const initial=await ensureCompatibility(m.root);
    const files=m.folders.get('.gameportal').files,original=files.get('compatibility.json');
    const peer=JSON.stringify({...initial,minLauncherVersion:'99.0.0',peer:'keep'});
    hooks.write=name=>{
      if(name!=='compatibility.json')return;
      if(disconnect)hooks.read=()=>{throw new DOMException('Disconnected','NetworkError');};
      else files.set(name,peer);
    };
    await assert.rejects(ensureCompatibility(m.root,{extendedTags:true}),err=>
      disconnect?err.name==='NetworkError':err.code==='LIBRARY_INCOMPATIBLE');
    assert.equal(files.get('compatibility.json'),disconnect?original:peer);
  }
});
test('compatibility reads legacy libraries without writes and initializes a verified minimum only on editing',async()=>{
  let writes=0;const m=memoryFolder({write:()=>writes++});
  assert.equal(await checkCompatibility(m.root),null);assert.equal(m.folders.size,0);assert.equal(writes,0);
  const info=await ensureCompatibility(m.root);assert.equal(info.minLauncherVersion,'0.14.0');assert(info.requiredFeatures.includes('content-selector-v1'));
  const bytes=m.folders.get('.gameportal').files.get('compatibility.json');const count=writes;
  assert.equal((await checkCompatibility(m.root,'0.14.1')).minLauncherVersion,'0.14.0');
  await ensureCompatibility(m.root);assert.equal(writes,count);assert.equal(m.folders.get('.gameportal').files.get('compatibility.json'),bytes);
  assert.equal(LAUNCHER_VERSION,JSON.parse(await readFile(new URL('../package.json',import.meta.url))).version);
});
test('minimum version uses numeric components and rejects older launchers without changing the marker',async()=>{
  const m=memoryFolder();await ensureCompatibility(m.root);const files=m.folders.get('.gameportal').files,original=files.get('compatibility.json');
  for(const version of ['0.9.99','0.13.99','0.14.0-beta'])await assert.rejects(checkCompatibility(m.root,version),e=>e.code==='LIBRARY_INCOMPATIBLE');
  assert.equal((await checkCompatibility(m.root,'0.100.0')).schema,1);assert.equal(files.get('compatibility.json'),original);
});
test('unknown formats, capabilities, damaged and oversized compatibility records fail closed before game writes',async()=>{
  const m=memoryFolder();await ensureCompatibility(m.root);const files=m.folders.get('.gameportal').files,original=JSON.parse(files.get('compatibility.json'));
  for(const record of ['', '{broken',JSON.stringify({...original,schema:2}),JSON.stringify({...original,requiredFeatures:['future-feature']}),JSON.stringify({...original,minLauncherVersion:'9.0.0'}),JSON.stringify({...original,minLauncherVersion:'0.14'}),'x'.repeat(8193)]){
    files.set('compatibility.json',record);
    for(const task of [()=>ensureLibraryId(m.root),()=>saveGameSettings(m.root,{path:'a.html',id:'a'.repeat(32),settingsText:null},{title:'No',tags:[],developmentEnvironment:'',thumbnail:null}),()=>postGame(m.root,[new File(['game'],'a.html')],{})])await assert.rejects(task(),e=>e.code==='LIBRARY_INCOMPATIBLE');
    assert.equal(files.get('compatibility.json'),record);assert.equal(m.files.size,0);assert.equal([...m.folders.keys()].length,1);
  }
});
test('initial compatibility close/readback failures prevent library initialization and retain recovery evidence',async()=>{
  for(const mode of ['close','readback']){
    let committed=false;const m=memoryFolder({close:async(name,pending,files)=>{if(name==='compatibility.json'){files.set(name,pending);committed=true;if(mode==='close')throw new DOMException('Disconnected','NetworkError');}},read:async(name)=>{if(committed&&mode==='readback'&&name==='compatibility.json')throw new DOMException('Disconnected','NetworkError');}});
    await assert.rejects(ensureLibraryId(m.root));assert.equal(m.folders.get('.gameportal').files.has('library-id.json'),false);assert(m.folders.get('.gameportal').files.get('compatibility.json').includes('0.14.0'));
  }
});
test('initial compatibility creation rechecks a concurrent newer requirement and never lowers it',async()=>{
  const data=JSON.stringify({schema:1,minLauncherVersion:'9.0.0',requiredFeatures:['content-selector-v1']});
  const m=memoryFolder({open:async(name,options,files)=>{if(name==='compatibility.json')files.set(name,data);}});
  await assert.rejects(ensureCompatibility(m.root),e=>e.code==='LIBRARY_INCOMPATIBLE');assert.equal(m.folders.get('.gameportal').files.get('compatibility.json'),data);
});


test('save backup validation bounds personal data, record identity, reasons and history length',()=>{
  const record={schema:1,id:crypto.randomUUID(),createdAt:new Date().toISOString(),reason:'before-update',contentRevision:'original',data:{level:'日本語'}};
  assert.equal(validSaveBackups([]),true);assert.equal(validSaveBackups([record]),true);
  for(const value of [null,{},[record,record],Array.from({length:11},()=>({...record,id:crypto.randomUUID()})),[{...record,schema:2}],[{...record,createdAt:'invalid'}],[{...record,reason:'unknown'}],[{...record,contentRevision:'x'.repeat(101)}],[{...record,data:{level:1}}],[{...record,data:{big:'a'.repeat(500001)}}]])assert.equal(!!validSaveBackups(value),false);
});


test('capacity includes root, hidden management, initial files and active/previous/other/empty releases without writes',async()=>{
  let writes=0;const m=await postedFixture({write:()=>writes++});
  await replaceGameContent(m.root,m.game,[new File(['new'],'v2.html')],m.id,library,preview,updateCheck);
  let game=(await scan(m.root,{games:{}}))[0];await replaceGameContent(m.root,game,[new File(['next'],'v3.html')],m.id,library,preview,updateCheck);
  const other=crypto.randomUUID(),empty=crypto.randomUUID(),ownerName=m.game.path.split('/')[0];
  await library.writeFile(m.root,ownerName+'/.gameportal-versions/'+other+'/partial.bin',new Uint8Array(7));
  await(await m.owner.root.getDirectoryHandle('.gameportal-versions')).getDirectoryHandle(empty,{create:true});
  await library.writeFile(m.root,'loose.html','root');await library.writeFile(m.root,'(root)/asset.dat','separate');
  let actualBytes=0,actualFiles=0;async function total(folder){for await(const entry of folder.values()){if(entry.kind==='directory')await total(entry);else{actualFiles++;actualBytes+=(await entry.getFile()).size;}}}await total(m.root);const before=writes;
  const report=await measureLibraryUsage(m.root,library,contentStorage);assert.equal(report.complete,true);assert.equal(report.bytes,actualBytes);assert.equal(report.files,actualFiles);assert.equal(writes,before);
  assert(report.rows.some(row=>row.kind==='management'));assert(report.rows.some(row=>row.path==='.'&&row.bytes===4));assert(report.rows.some(row=>row.path==='(root)'&&row.bytes===8));
  const row=report.rows.find(row=>row.kind==='posted');assert.equal(row.releases.length,4);assert.equal(row.releases.filter(r=>r.status==='active').length,1);assert.equal(row.releases.filter(r=>r.status==='previous').length,1);assert.equal(row.releases.find(r=>r.id===other).status,'other');assert.equal(row.releases.find(r=>r.id===empty).files,0);
  assert.equal(row.bytes,row.originalBytes+row.metadataBytes+row.activeBytes+row.previousBytes+row.otherBytes+row.unknownBytes);assert.equal(JSON.stringify(report).includes('getFileHandle'),false);
});
test('capacity does not classify releases when a selector is damaged or an update is pending',async()=>{
  const m=await postedFixture();await replaceGameContent(m.root,m.game,[new File(['new'],'new.html')],m.id,library,preview,updateCheck);
  const original=m.owner.files.get('.gameportal-content.json');
  for(const pending of [false,true]){
    if(pending){m.owner.files.set('.gameportal-content.json',original);m.owner.files.set('.gameportal-content-pending.json','pending');}else m.owner.files.set('.gameportal-content.json','{broken');
    const report=await measureLibraryUsage(m.root,library,contentStorage),row=report.rows.find(r=>r.kind==='posted');assert.equal(report.complete,false);assert(row.releases.every(r=>r.status==='unknown'));assert(row.unknownBytes>0);assert(report.warnings.length>0);
  }
});
test('capacity marks selector changes during scanning and library ID changes as partial',async()=>{
  const m=await postedFixture();await replaceGameContent(m.root,m.game,[new File(['new'],'new.html')],m.id,library,preview,updateCheck);
  let calls=0;const changed={...contentStorage,describeContentStorage:async(...args)=>{const info=await contentStorage.describeContentStorage(...args);if(++calls>1)info.fingerprint='changed';return info;}};
  const report=await measureLibraryUsage(m.root,library,changed);assert.equal(report.complete,false);assert(report.rows.find(r=>r.kind==='posted').releases.every(r=>r.status==='unknown'));
  const changedTools={...library,getFile:async(...args)=>{const f=await library.getFile(...args);return new File([String(++calls)],f.name);}};const other=await measureLibraryUsage(m.root,changedTools,contentStorage);assert.equal(other.complete,false);assert(other.warnings.some(w=>w.message.includes('ライブラリID')));
});
test('capacity returns an explicit partial result on unreadable files and depth/entry limits',async()=>{
  const m=memoryFolder({read:async name=>{if(name==='bad.dat')throw new DOMException('Offline','NotReadableError');}});m.files.set('bad.dat','bad');m.files.set('good.dat','good');
  await library.writeFile(m.root,Array.from({length:22},(_,i)=>'d'+i).join('/')+'/deep.dat','deep');
  let report=await measureLibraryUsage(m.root,library,contentStorage);assert.equal(report.complete,false);assert.equal(report.bytes,4);assert(report.warnings.some(w=>w.path==='bad.dat'));assert(report.warnings.some(w=>w.message.includes('20階層')));
  const many=memoryFolder();for(let i=0;i<10005;i++)many.files.set(i+'.dat','x');report=await measureLibraryUsage(many.root,library,contentStorage);assert.equal(report.complete,false);assert.equal(report.files,10000);assert.equal(report.visited,10000);assert(report.warnings.some(w=>w.message.includes('10,000')));
});
test('capacity cancellation stops without publishing an empty successful report or writing files',async()=>{
  let writes=0;const m=memoryFolder({write:()=>writes++});for(let i=0;i<100;i++)m.files.set(i+'.dat','x');const controller=new AbortController();
  await assert.rejects(measureLibraryUsage(m.root,library,contentStorage,{signal:controller.signal,onProgress:()=>controller.abort()}),e=>e.name==='AbortError');assert.equal(writes,0);
});
test('capacity accounts for incomplete posts without making them visible or altering markers',async()=>{
  const m=await postedFixture();m.owner.files.set('.gameportal-uploading','pending');const report=await measureLibraryUsage(m.root,library,contentStorage);assert.equal(report.complete,false);assert(report.rows.find(r=>r.kind==='posted').uploading);assert.equal((await scan(m.root,{games:{}})).length,0);assert.equal(m.owner.files.get('.gameportal-uploading'),'pending');
});


test('portable folder hints retain only bounded public connection fields',()=>{
 const value={schema:1,libraryId:'a'.repeat(32),name:'Games',path:'//NAS/Games',handle:{secret:1},saves:{secret:1}};
 assert.deepEqual(connectionInfo(value),{schema:1,libraryId:value.libraryId,name:'Games',path:'//NAS/Games'});
 assert.equal(connectionInfo(null),null);
 for(const changes of [{schema:2},{libraryId:'bad'},{name:null},{path:null},{name:'x'.repeat(128*1024)},{path:'x'.repeat(128*1024)}])assert.throws(()=>connectionInfo({...value,...changes}));
 for(const name of ['', '   ', '.gameportal', '__MACOSX', '日本語 🕹️ # % & + [ゲーム]', '名'.repeat(300)]){
   const hint={schema:1,libraryId:value.libraryId,name,path:'\\\\NAS\\日本語 [共有] # % & +\\'+'a'.repeat(1500)};
   assert.deepEqual(connectionInfo(hint),hint);
 }
});
test('portable launcher escapes script-breaking hints and updates its unique marker only',()=>{
 const source='<html><head><script id="folderConnection" type="application/json">null</script></head><body>UNCHANGED</body></html>';
 const info={schema:1,libraryId:'b'.repeat(32),name:'Games',path:'</script><script>alert(1)</script>'};
 const result=portableLauncher(source,info);assert(!result.includes(info.path));assert(result.endsWith('<body>UNCHANGED</body></html>'));
 const data=result.split('application/json">')[1].split('</script>')[0];assert.deepEqual(JSON.parse(data),info);
 assert.equal(portableLauncher(result,info),result);assert.throws(()=>portableLauncher('bad',info));assert.throws(()=>portableLauncher(source+source,info));
});
test('game loading overlaps at most four reads, preserves paths and reuses only this launch HTML', async () => {
  let active=0, peak=0, reads=0;
  const m=memoryFolder({read:async()=>{reads++;active++;peak=Math.max(peak,active);await new Promise(setImmediate);active--;}});
  m.files.set('index.html','old');for(let n=0;n<12;n++)m.files.set(`data-${n}.bin`,String(n));
  const child=memoryFolder();child.root.name='assets';child.files.set('image.png','image');m.folders.set('assets',child);
  m.files.set('.hidden','skip');m.files.set('index.html.gameportal.json','skip');m.files.set('archive.zip','skip');
  const html=new TextEncoder().encode('current');
  const files=await readTree(m.root,new Map([['index.html',html]]));
  assert.equal(peak,4);assert.equal(active,0);assert.equal(reads,12);
  assert.deepEqual([...files.keys()],['index.html',...Array.from({length:12},(_,n)=>`data-${n}.bin`),'assets/image.png']);
  assert.equal(files.get('index.html'),html);assert.equal(new TextDecoder().decode(files.get('assets/image.png')),'image');
  m.files.set('index.html','updated');assert.equal(new TextDecoder().decode((await readTree(m.root)).get('index.html')),'updated');
});

test('NAS metadata replacement leftovers never enter game resources or uploads, while real resource errors remain visible',async()=>{
  const leftovers=['index.html.gameportal.json~RFb5be5.TMP','INDEX.HTML.GAMEPORTAL.JSON~RF123abc.tmp','index.html.gameportal.json.desktop-'+ 'a'.repeat(64)+'.tmp','index.html.gameportal.json.crswap'];
  let touched=0;
  const blocked=name=>({name,kind:'file',getFileInfo:async()=>{touched++;throw new DOMException('Access denied','NotAllowedError');},getFile:async()=>{touched++;throw new DOMException('Access denied','NotAllowedError');}});
  const good=name=>({name,kind:'file',getFile:async()=>new File(['game bytes'],name)});
  const folder={async *values(){yield good('index.html');for(const name of leftovers)yield blocked(name);yield good('level.tmp');yield good('save.json~RFb5be5.TMP');}};
  for(const fileBacked of [false,true]){const files=await readTree(folder,new Map(),{fileBacked});assert.deepEqual([...files.keys()],['index.html','level.tmp','save.json~RFb5be5.TMP']);}
  assert.equal(touched,0,'ignored files must not be statted or opened');
  for(const name of leftovers)assert.throws(()=>library.uploadPaths([{name}]),/管理用/);
  await assert.rejects(readTree({async *values(){yield blocked('game.wasm');}}),/Access denied/);
});

test('parallel game loading drains in-flight reads on failure and returns no partial game',async()=>{
  let active=0;
  const m=memoryFolder({read:async name=>{active++;await new Promise(setImmediate);active--;if(name==='1.bin')throw new Error('Disconnected');}});
  for(let n=0;n<12;n++)m.files.set(`${n}.bin`,'data');
  await assert.rejects(readTree(m.root),/Disconnected/);assert.equal(active,0);
  const oversized={async *values(){for(let n=0;n<4;n++)yield {name:`${n}.bin`,kind:'file',getFile:async()=>({size:110*1024*1024,arrayBuffer:async()=>new ArrayBuffer(0)})};}};
  await assert.rejects(readTree(oversized),/200MB/);
  const many=memoryFolder();for(let n=0;n<501;n++)many.files.set(`${n}.bin`,'');
  await assert.rejects(readTree(many.root),/500ファイル/);
});
test('nested library scans read fresh settings without reopening the traversed directories',async()=>{
  const m=memoryFolder(), category=await m.root.getDirectoryHandle('教室',{create:true});
  const game=await category.getDirectoryHandle('作品',{create:true});
  const data=m.folders.get('教室').folders.get('作品').files;
  data.set('index.html','<body>Game');
  const settings={schema:1,id:'a'.repeat(32),title:'初回',tags:[],developmentEnvironment:'',thumbnail:null};
  let reopened=0;
  for(const dir of [m.root,category]){
    const open=dir.getDirectoryHandle;
    dir.getDirectoryHandle=(...args)=>{reopened++;return open(...args);};
  }
  for(const title of ['初回','別PCで編集']){
    data.set('index.html.gameportal.json',JSON.stringify({...settings,title}));
    const [item]=await scan(m.root,{games:{}});
    assert.equal(item.folder,game);assert.equal(item.title,title);
  }
  assert.equal(reopened,0);
});
test('library scans overlap four settings reads while preserving duplicate IDs, errors and fresh metadata',async()=>{
  let active=0,peak=0,writes=0;
  const m=memoryFolder({read:async name=>{if(name.endsWith('.gameportal.json')){active++;peak=Math.max(peak,active);await new Promise(setImmediate);active--;}},write:async()=>writes++});
  const shared='a'.repeat(32);
  for(let n=0;n<10;n++){const path=`game-${n}.html`;m.files.set(path,'<body>Game');m.files.set(path+'.gameportal.json',JSON.stringify({schema:1,id:n<2?shared:await gameId(path),title:'Game '+n,tags:[],developmentEnvironment:'Godot',thumbnail:null}));}
  m.files.set('game-9.html.gameportal.json','broken');
  let games=await scan(m.root,{games:{}});assert.equal(peak,4);assert.equal(active,0);assert.equal(games.length,10);assert.equal(games.filter(g=>g.identityConflict).length,2);assert.match(games.find(g=>g.path==='game-9.html').settingsError,/JSON/);assert.equal(writes,0);
  const path='game-2.html.gameportal.json',data=JSON.parse(m.files.get(path));data.title='Updated';m.files.set(path,JSON.stringify(data));games=await scan(m.root,{games:{}});assert.equal(games.find(g=>g.path==='game-2.html').title,'Updated');assert.equal(writes,0);
});
test('file-backed loading avoids binary reads, rewrites HTML/CSS, enforces size limits and reacquires changed files',async()=>{
  const reads=[];
  const entries=new Map([['index.html','<body>Game'],['style.css','body{color:red}'],['game.wasm','wasm'],['game.pck','pck'],['image.png','image'],['script.js','script']]);
  const folder={async *values(){for(const [name,data] of entries){const file=new File([data],name);file.arrayBuffer=async()=>{reads.push(name);return new TextEncoder().encode(data).buffer;};yield {name,kind:'file',getFile:async()=>file};}}};
  const files=await readTree(folder,new Map(),{fileBacked:true});assert.deepEqual(reads.sort(),['index.html','style.css']);assert(files.get('index.html') instanceof Uint8Array);assert(files.get('style.css') instanceof Uint8Array);
  for(const name of ['game.wasm','game.pck','image.png','script.js'])assert(files.get(name) instanceof File);
  entries.set('game.pck','updated-pck');const latest=await readTree(folder,new Map(),{fileBacked:true});assert.equal(await latest.get('game.pck').text(),'updated-pck');assert.equal(await files.get('game.pck').text(),'pck');
  const oversized={async *values(){yield {name:'game.pck',kind:'file',getFile:async()=>({size:201*1024*1024,arrayBuffer:async()=>{throw Error('Must not read oversized data');}})};}};
  assert.equal((await readTree(oversized,new Map(),{fileBacked:true})).get('game.pck').size,201*1024*1024);
});
test('cancelled background scans stop queued reads, drain active reads and never publish a partial list',async()=>{
  const controller=new AbortController();let armed=true,active=0,reads=0;const release=[];
  const m=memoryFolder({read:async name=>{if(armed&&name.endsWith('.gameportal.json')){reads++;active++;await new Promise(resolve=>release.push(resolve));active--;}}});
  for(let n=0;n<20;n++){const path=`game-${n}.html`;m.files.set(path,'Game');m.files.set(path+'.gameportal.json',JSON.stringify({schema:1,id:await gameId(path),title:path,tags:[],developmentEnvironment:'',thumbnail:null}));}
  const pending=scan(m.root,{games:{}},{signal:controller.signal});pending.catch(()=>{});
  while(release.length<4)await new Promise(setImmediate);controller.abort();for(const resolve of release)resolve();
  await assert.rejects(pending,error=>error===controller.signal.reason);assert.equal(active,0);assert.equal(reads,4);
  armed=false;assert.equal((await scan(m.root,{games:{}})).length,20);
  await assert.rejects(scan(m.root,{games:{}},{signal:controller.signal}),error=>error===controller.signal.reason);
});

test('binary codecs preserve full byte values, subarray offsets and old-browser fallbacks',async()=>{
  const {decodeBase64,encodeBase64}=await import('../offline-html/player.js');
  const from=Object.getOwnPropertyDescriptor(Uint8Array,'fromBase64'),to=Object.getOwnPropertyDescriptor(Uint8Array.prototype,'toBase64');
  const vectors=[new Uint8Array(),new Uint8Array([0]),new Uint8Array([255,128]),Uint8Array.from({length:70003},(_,i)=>i%256).subarray(1,70002)];
  try{
    Object.defineProperty(Uint8Array,'fromBase64',{configurable:true,writable:true,value:undefined});Object.defineProperty(Uint8Array.prototype,'toBase64',{configurable:true,writable:true,value:undefined});
    for(const bytes of vectors){const base64=Buffer.from(bytes).toString('base64');assert.equal(encodeBase64(bytes),base64);assert.deepEqual(decodeBase64(base64),bytes);}
    assert.throws(()=>decodeBase64('!!!'));
    let calls=0;Uint8Array.fromBase64=value=>{calls++;return new Uint8Array(Buffer.from(value,'base64'));};Uint8Array.prototype.toBase64=function(){calls++;return Buffer.from(this).toString('base64');};
    for(const bytes of vectors)assert.deepEqual(decodeBase64(encodeBase64(bytes)),bytes);assert.equal(calls,vectors.length*2);
  }finally{if(from)Object.defineProperty(Uint8Array,'fromBase64',from);else delete Uint8Array.fromBase64;if(to)Object.defineProperty(Uint8Array.prototype,'toBase64',to);else delete Uint8Array.prototype.toBase64;}
});

test('legacy decoding bounds temporary binary strings without accepting misplaced padding',async()=>{
 const {decodeBase64}=await import('../offline-html/player.js');
 const descriptor=Object.getOwnPropertyDescriptor(Uint8Array,'fromBase64'),original=globalThis.atob;
 const data=Buffer.alloc(8*1024*1024+1,193),encoded=data.toString('base64');
 let largest=0;
 try{
  Object.defineProperty(Uint8Array,'fromBase64',{configurable:true,value:undefined});
  globalThis.atob=input=>{const text=original(input);largest=Math.max(largest,text.length);return text;};
  assert.deepEqual(Buffer.from(decodeBase64(encoded)),data);
  assert(largest<=24*1024,'largest decoded temporary string: '+largest);
  assert.deepEqual(Buffer.from(decodeBase64(encoded.slice(0,32767)+' \n'+encoded.slice(32767).replace(/=+$/,''))),data);
  assert.throws(()=>decodeBase64('AAAA'.repeat(8191)+'YQ=='+'AAAA'));
  for(const suffix of ['A','A===','A!AA','AA\u00a0A'])assert.throws(()=>decodeBase64('AAAA'.repeat(8192)+suffix));
 }finally{globalThis.atob=original;if(descriptor)Object.defineProperty(Uint8Array,'fromBase64',descriptor);else delete Uint8Array.fromBase64;}
});
test('legacy encoding bounds the temporary binary string for large games',async()=>{
 const {encodeBase64}=await import('../offline-html/player.js');
 const bytes=Uint8Array.from({length:8*1024*1024+1},(_,i)=>i%251);
 Object.defineProperty(bytes,'toBase64',{value:undefined});
 const original=globalThis.btoa;
 let largest=0;
 try{
  globalThis.btoa=value=>{largest=Math.max(largest,value.length);return original(value);};
  assert.equal(encodeBase64(bytes),Buffer.from(bytes).toString('base64'));
  assert(largest<=24*1024,'largest temporary binary string: '+largest);
 }finally{globalThis.btoa=original;}
});
test('deflated ZIP output is exact across chunks and refuses declared size mismatches',async()=>{
  const {deflateRawSync}=await import('node:zlib');const text='<body>'+Array.from({length:90000},(_,n)=>String(n%1000)).join(',')+'</body>';
  const original=Buffer.from(await(await packageWebFiles([new File([text],'index.html')])).arrayBuffer());
  const endAt=original.length-22,centralAt=original.readUInt32LE(endAt+16),start=30+original.readUInt16LE(26)+original.readUInt16LE(28),raw=new TextEncoder().encode(text),packed=deflateRawSync(raw);
  function archive(delta){const header=Buffer.from(original.subarray(0,start)),central=Buffer.from(original.subarray(centralAt,endAt)),end=Buffer.from(original.subarray(endAt));header.writeUInt16LE(8,8);header.writeUInt32LE(packed.length,18);header.writeUInt32LE(raw.length+delta,22);central.writeUInt16LE(8,10);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(raw.length+delta,24);end.writeUInt32LE(start+packed.length,16);return Buffer.concat([header,packed,central,end]);}
  assert.equal(new TextDecoder().decode((await unpackPrivateZip(archive(0))).get('index.html')),text);
  await assert.rejects(unpackPrivateZip(archive(-1)),/invalid_preview/);await assert.rejects(unpackPrivateZip(archive(1)),/invalid_preview/);
});
test('playing a large stored ZIP reads only headers and HTML before handing off its game data',async()=>{
 const body='<h1>Game</h1>',asset=(await import('node:crypto')).randomBytes(8*1024*1024);
 asset[asset.length-1]=173;
 const zip=await packageWebFiles([new File([body],'index.html'),new File([asset],'game.pck')]);
 const input=new Blob([zip]);
 let readBytes=0;
 input.arrayBuffer=()=>assert.fail('whole archive read during launch');
 input.slice=(...args)=>{
  const part=Blob.prototype.slice.apply(input,args);
  part.arrayBuffer=()=>{readBytes+=part.size;return Blob.prototype.arrayBuffer.call(part);};
  return part;
 };
 const files=await unpackPrivateZip(input,undefined,{fileBacked:true});
 assert.equal(new TextDecoder().decode(files.get('index.html')),body);
 assert(readBytes<=65557+2*30+body.length);
 const data=files.get('game.pck');
 assert.equal(data.size,asset.length);
 assert.equal(new Uint8Array(await data.slice(-1).arrayBuffer())[0],173);
 // The longest permitted ZIP comment puts the directory outside the initial tail read.
 const end=new Uint8Array(await zip.slice(-22).arrayBuffer());
 new DataView(end.buffer).setUint16(20,65535,true);
 const commented=new Blob([zip.slice(0,-22),end,new Uint8Array(65535)]);
 const withComment=await unpackPrivateZip(commented,undefined,{fileBacked:true});
 assert.equal(withComment.get('game.pck').size,asset.length);
 const invalid=new Blob([new Uint8Array(4),commented.slice(4)]);
 await assert.rejects(unpackPrivateZip(invalid,undefined,{fileBacked:true}),/invalid_preview/);
});
test('playing ZIPs batches adjacent asset headers and preserves every file',async()=>{
 const small=Array.from({length:240},(_,i)=>new File([Uint8Array.of(i)],'sprite-'+i+'.bin'));
 const large=(await import('node:crypto')).randomBytes(2*1024*1024);
 const archive=await packageWebFiles([new File(['<main/>'],'index.html'),...small,new File([large],'game.pck')]);
 const input=new Blob([archive]);
 let reads=0,bytes=0;
 input.arrayBuffer=()=>assert.fail('whole ZIP read');
 input.slice=(...args)=>{
  const part=Blob.prototype.slice.apply(input,args);
  part.arrayBuffer=()=>{reads++;bytes+=part.size;return Blob.prototype.arrayBuffer.call(part);};
  return part;
 };
 const files=await unpackPrivateZip(input,undefined,{fileBacked:true});
 assert(reads<=4,'expected grouped header reads, got '+reads);
 assert(bytes<90*1024);
 assert.deepEqual([...files.keys()],['index.html',...small.map(f=>f.name),'game.pck']);
 for(let i=0;i<small.length;i++)assert.equal(new Uint8Array(await files.get(small[i].name).arrayBuffer())[0],i);
});
test('playing a ZIP reuses text already fetched alongside nearby headers',async()=>{
 const styles=Array.from({length:120},(_,i)=>new File(['.tile'+i+'{}'],'tile'+i+'.css'));
 const level=(await import('node:crypto')).randomBytes(2*1024*1024);
 const archive=await packageWebFiles([new File(['<main/>'],'index.html'),...styles,new File([level],'level.pck')]);
 const input=new Blob([archive]);
 let reads=0;
 input.slice=(...args)=>{
  const part=Blob.prototype.slice.apply(input,args);
  part.arrayBuffer=()=>{reads++;return Blob.prototype.arrayBuffer.call(part);};
  return part;
 };
 const files=await unpackPrivateZip(input,undefined,{fileBacked:true});
 assert.equal(reads,2,'one ZIP tail and one header batch');
 for(let i=0;i<styles.length;i++)assert.equal(new TextDecoder().decode(files.get(styles[i].name)),'.tile'+i+'{}');
 assert(files.get('level.pck') instanceof Blob);
});
test('ZIP playback reuses only matching compressed WASM, validates sizes and keeps game data fresh',async()=>{
 const {deflateRawSync}=await import('node:zlib');
 const wasm=Buffer.alloc(4*1024*1024+123,57);
 async function snapshot(value,delta=0,pck='one',name='game.wasm'){
  const bytes=Buffer.alloc(wasm.length,value);
  const zip=await packageWebFiles([new File(['<html></html>'],'index.html'),new File([pck],'game.pck'),new File([bytes],name)]);
  const raw=Buffer.from(await zip.arrayBuffer()),endAt=raw.length-22,centralAt=raw.readUInt32LE(endAt+16);
  const central=Buffer.from(raw.subarray(centralAt,endAt)),end=Buffer.from(raw.subarray(endAt));
  let at=0;
  for(let i=0;i<2;i++)at+=46+central.readUInt16LE(at+28)+central.readUInt16LE(at+30)+central.readUInt16LE(at+32);
  const local=central.readUInt32LE(at+42),start=local+30+raw.readUInt16LE(local+26)+raw.readUInt16LE(local+28);
  const header=raw.subarray(0,start),packed=deflateRawSync(bytes);
  header.writeUInt16LE(8,local+8);header.writeUInt32LE(packed.length,local+18);header.writeUInt32LE(bytes.length+delta,local+22);
  central.writeUInt16LE(8,at+10);central.writeUInt32LE(packed.length,at+20);central.writeUInt32LE(bytes.length+delta,at+24);
  end.writeUInt32LE(start+packed.length,16);
  return new File([header,packed,central,end],'game.zip',{lastModified:100});
 }
 const play={fileBacked:true,playback:true};
 const stop=new AbortController();
 const cancelled=await snapshot(57);
 await assert.rejects(unpackPrivateZip(cancelled,undefined,{...play,signal:stop.signal,
  onBytes(bytes,total){if(bytes>=2*1024*1024&&bytes<total)stop.abort();}
 }),{name:'AbortError'});
 const first=(await unpackPrivateZip(await snapshot(57),undefined,play)).get('game.wasm');
 assert.equal(first.type,'application/wasm');
 assert.deepEqual(Buffer.from(await first.arrayBuffer()),wasm);
 await assert.rejects(unpackPrivateZip(await snapshot(57,-1),undefined,play),/invalid_preview/);
 const progress=[];
 const second=await unpackPrivateZip(await snapshot(57,0,'two'),undefined,{...play,onBytes:(...args)=>progress.push(args)});
 assert.equal(second.get('game.wasm'),first);
 assert.equal(await second.get('game.pck').text(),'two');
 assert.equal(progress.at(-1)[0],progress.at(-1)[1]);
 const validated=await unpackPrivateZip(await snapshot(57),undefined,{fileBacked:true});
 assert.notEqual(validated.get('game.wasm'),first);
 const pack=async(value,concurrency=4)=>(await unpackPrivateZip(await snapshot(value,0,'one','data.pck'),undefined,{...play,concurrency})).get('data.pck');
 const firstPack=await pack(57);
 assert.equal(await pack(57),firstPack);
 assert.notEqual(await pack(57,2),firstPack);
 assert.equal(new Uint8Array(await (await pack(58)).arrayBuffer())[0],58);
 const changed=(await unpackPrivateZip(await snapshot(58),undefined,play)).get('game.wasm');
 assert.notEqual(changed,first);
 assert.equal(new Uint8Array(await changed.arrayBuffer())[0],58);
 await assert.rejects(unpackPrivateZip(await snapshot(58,1),undefined,play),/invalid_preview/);
});

test('playing ZIPs keeps large binary assets in Blob storage and checks streamed sizes',async()=>{
 const {deflateRawSync}=await import('node:zlib');
 const body='<h1>Offline ZIP</h1>',asset=Buffer.alloc(2*1024*1024,57),stored=Buffer.from([0,1,2,255]);
 const original=Buffer.from(await (await packageWebFiles([new File([body],'index.html'),new File([stored],'stored.bin'),new File([asset],'game.pck')])).arrayBuffer());
 const endAt=original.length-22,centralAt=original.readUInt32LE(endAt+16),packed=deflateRawSync(asset);
 const centralTemplate=original.subarray(centralAt,endAt);
 let record=0;for(let i=0;i<2;i++)record+=46+centralTemplate.readUInt16LE(record+28)+centralTemplate.readUInt16LE(record+30)+centralTemplate.readUInt16LE(record+32);
 const local=centralTemplate.readUInt32LE(record+42),start=local+30+original.readUInt16LE(local+26)+original.readUInt16LE(local+28);
 function archive(delta){
  const header=Buffer.from(original.subarray(0,start)),central=Buffer.from(centralTemplate),end=Buffer.from(original.subarray(endAt));
  header.writeUInt16LE(8,local+8);header.writeUInt32LE(packed.length,local+18);header.writeUInt32LE(asset.length+delta,local+22);
  central.writeUInt16LE(8,record+10);central.writeUInt32LE(packed.length,record+20);central.writeUInt32LE(asset.length+delta,record+24);
  end.writeUInt32LE(start+packed.length,16);
  return new Blob([header,packed,central,end]);
 }
 const snapshot=archive(0),progress=[];
 const files=await unpackPrivateZip(snapshot,undefined,{fileBacked:true,concurrency:2,onBytes:(...row)=>progress.push(row)});
 const {isVerifiedArchive}=await import('../assets/private-preview.js');
 assert(isVerifiedArchive(snapshot));assert(!isVerifiedArchive(archive(0)));
 assert.deepEqual(progress.at(-1),[asset.length+stored.length+Buffer.byteLength(body),asset.length+stored.length+Buffer.byteLength(body),3,3]);
 assert(progress.some(([bytes,total])=>bytes>0 && bytes<total));
 assert.equal(new TextDecoder().decode(files.get('index.html')),body);
 for(const [name,expected] of [['stored.bin',stored],['game.pck',asset]]){
  assert(files.get(name) instanceof Blob);assert.equal(files.get(name).type,'application/octet-stream');
  assert.deepEqual(Buffer.from(await files.get(name).arrayBuffer()),expected);
 }
 for(const delta of [-1,1])await assert.rejects(unpackPrivateZip(archive(delta),undefined,{fileBacked:true}),/invalid_preview/);
 const normal=await unpackPrivateZip(await archive(0).arrayBuffer());
 assert(normal.get('game.pck') instanceof Uint8Array);assert.deepEqual(Buffer.from(normal.get('game.pck')),asset);
});
test('ZIP and extracted folders share nested wrapper detection without treating macOS metadata as games',async()=>{
  const paths=['Outer/Build/jump.html','Outer/Build/jump.js','Outer/Build/assets/data.bin','.DS_Store','__MACOSX/Outer/._jump.html'];
  assert.deepEqual(preview.webArchiveLayout(paths),{root:'Outer/Build/',entry:'jump.html'});
  assert.deepEqual(preview.webArchiveLayout(['Outer/Build/index.htm','Outer/Build/help.html','Outer/Build/game.js']),{root:'Outer/Build/',entry:'index.htm'});
  assert.equal(preview.webArchiveLayout(['one/index.html','two/index.html']),null);
  assert.equal(preview.webArchiveLayout(['a/'.repeat(8)+'index.html']),null);
  const texts=['<body><script src="jump.js"></script>','fetch("assets/data.bin")','data','metadata','metadata'];
  const input=paths.map((path,i)=>{const file=new File([texts[i]],path.split('/').at(-1));Object.defineProperty(file,'webkitRelativePath',{value:'Extracted/'+path});return file;});
  const zip=await packageWebFiles(input),contents=await unpackPrivateZip(await zip.arrayBuffer());assert.equal(new TextDecoder().decode(contents.get('assets/data.bin')),'data');assert.equal(contents.has('__MACOSX/Outer/._jump.html'),false);assert.equal(contents.has('.DS_Store'),false);
  const check=await checkUpload(input,library,preview,localResources);assert.equal(check.entry,'Outer/Build/jump.html');assert.deepEqual(check.missing,[]);
  const root=memoryFolder();const posted=await postGame(root.root,input,{webArchiveLayout:preview.webArchiveLayout,unpackPrivateZip});const games=await scan(root.root,{games:{}});assert.equal(games.length,1);assert.equal(games[0].path,posted);assert.equal(games[0].entry,'jump.html');assert.equal(games[0].settingsError,'');assert.equal((await readTree(games[0].folder)).has('assets/data.bin'),true);
  const inspection=await inspectLibrary(root.root,library,preview);assert.equal(inspection.issues.some(issue=>issue.path.includes('__MACOSX')),false);
});


test('expanded tags save all 32 tags and guard older readers before metadata changes',async()=>{
 const m=memoryFolder();await ensureCompatibility(m.root);m.files.set('game.html','game');
 const game={path:'game.html',id:'e'.repeat(32),settingsText:null};const tags=Array.from({length:32},(_,i)=>'独自タグ'+i);
 await saveGameSettings(m.root,game,{title:'Many tags',tags,developmentEnvironment:'Godot',thumbnail:null});
 assert.deepEqual(JSON.parse(m.files.get('game.html.gameportal.json')).tags,tags);
 const info=await checkCompatibility(m.root);assert.equal(info.minLauncherVersion,'0.22.0');assert(info.requiredFeatures.includes('extended-tags-v1'));
 await assert.rejects(checkCompatibility(m.root,'0.21.2'),e=>e.code==='LIBRARY_INCOMPATIBLE');await ensureCompatibility(m.root);assert.deepEqual(await checkCompatibility(m.root),info);
});
test('HTML relocation inherits only its known previous filename scope',()=>{
 assert.equal(legacyScope('/Portal/HTML/'+encodeURIComponent('クリエイター用')+'/GAME-PORTAL.html'),'/Portal/GAME-PORTAL.html');
 assert.equal(legacyScope('/Portal/HTML/プレイ用/GAME-PORTAL-PLAY.html'),'/Portal/GAME-PORTAL-PLAY.html');
 for(const path of ['/Portal/other/プレイ用/GAME-PORTAL.html','/Portal/HTML/other/GAME-PORTAL.html','/Portal/HTML/プレイ用/other.html','/Portal/HTML/%ZZ/GAME-PORTAL.html'])assert.equal(legacyScope(path),null);
});

test('plain HTML avoids full decoding; Pyxel detection still uses the complete document',()=>{
 const encode=html=>new TextEncoder().encode(html);
 assert.equal(embeddedPyxelBytes(encode('<h1>通常のゲーム</h1>'+'.abcdefgh'.repeat(250000))),null);
 assert.equal(embeddedPyxelBytes(encode('pyxel.j')),null);
 const pyxel='日本語'.repeat(45000)+'<script src="https://cdn.example/PyXeL.Js"></script><script>launchPyxel({base64:"YWJjZA=="})</script>';
 assert.equal(embeddedPyxelBytes(encode(pyxel)),'YWJjZA==');
 assert.equal(embeddedPyxelBytes(encode('<script src="pyxel.js"></script><script>other({base64:"YWJjZA=="})</script>')),null);
});

test('ZIP cancellation interrupts stalled inflaters and prevents queued entries',async()=>{
 const zip=await packageWebFiles([new File(['<h1>Game</h1>'],'index.html'),...Array.from({length:10},(_,i)=>new File(['asset'],i+'.js'))]);const bytes=Buffer.from(await zip.arrayBuffer()),end=bytes.length-22;let at=bytes.readUInt32LE(end+16);
 for(let i=0;i<11;i++){const local=bytes.readUInt32LE(at+42);bytes.writeUInt16LE(8,at+10);bytes.writeUInt16LE(8,local+8);at+=46+bytes.readUInt16LE(at+28)+bytes.readUInt16LE(at+30)+bytes.readUInt16LE(at+32);}
 const original=globalThis.DecompressionStream;
 let started=0,canceled=0,failFirst=false;
 globalThis.DecompressionStream=class{
  constructor(){
   const fail=++started===1&&failFirst;
   this.readable=new ReadableStream({
    start(controller){if(fail)controller.error(new Error('broken stream'));},
    pull(){return new Promise(()=>{});},
    cancel(){canceled++;}
   });
   this.writable=new WritableStream();
  }
 };
 try{for(const [concurrency,expected] of [[undefined,4],[2,2]]){
  started=0;canceled=0;
  const controller=new AbortController(),work=unpackPrivateZip(bytes,()=>{},{signal:controller.signal,concurrency});
  await new Promise(resolve=>setImmediate(resolve));controller.abort();
  await assert.rejects(work,{name:'AbortError'});assert.equal(started,expected);assert.equal(canceled,expected);
 }
  failFirst=true;started=0;canceled=0;
  await assert.rejects(unpackPrivateZip(bytes,()=>{},{signal:AbortSignal.timeout(1000),concurrency:2}),/broken stream/);
  assert.equal(started,2);assert.equal(canceled,1);
 }
 finally{globalThis.DecompressionStream=original;}
});

test('only matching Creator and Player distribution paths follow the Creator selection',()=>{
 const creator='/Portal/HTML/'+encodeURIComponent('クリエイター用')+'/GAME-PORTAL.html';
 assert.equal(creatorScope(creator),creator);
 assert.equal(creatorScope('/Portal/HTML/'+encodeURIComponent('プレイ用')+'/GAME-PORTAL-PLAY.html'),creator);
 assert.equal(creatorScope('/Portal/GAME-PORTAL-PLAY.html'),'/Portal/GAME-PORTAL.html');
 assert.notEqual(creatorScope('/Else/GAME-PORTAL-PLAY.html'),'/Portal/GAME-PORTAL.html');
 for(const path of ['/Portal/HTML/プレイ用/GAME-PORTAL.html','/Portal/HTML/クリエイター用/GAME-PORTAL-PLAY.html','/Portal/custom.html','/Portal/HTML/%ZZ/GAME-PORTAL-PLAY.html'])assert.equal(creatorScope(path),null);
});

test('decomposed macOS role names still pair without rewriting actual paths',()=>{
 const role='プレイ用'.normalize('NFD'),path='/保存先/HTML/'+encodeURIComponent(role)+'/GAME-PORTAL-PLAY.html';
 assert.equal(creatorScope(path),'/保存先/HTML/'+encodeURIComponent('クリエイター用')+'/GAME-PORTAL.html');
 assert.equal(legacyScope(path),'/保存先/GAME-PORTAL-PLAY.html');
});


test('scans exclude exact launcher files and app bundles before choosing folder entrypoints',async()=>{
 const m=memoryFolder();
 for(const name of ['GAME-PORTAL.html','GAME-PORTAL-PLAY.html','GAME-PORTAL.exe','GAME-PORTAL-PLAY.exe','GAME-PORTAL-WINDOWS.exe','GAME-PORTAL-ADVENTURE.html'])m.files.set(name,'fixture');
 const nested=await m.root.getDirectoryHandle('player',{create:true});await library.writeFile(nested,'GAME-PORTAL-PLAY.html','launcher');
 const mixed=await m.root.getDirectoryHandle('mixed',{create:true});await library.writeFile(mixed,'GAME-PORTAL.exe','launcher');await library.writeFile(mixed,'game.exe','game');
 const app=await m.root.getDirectoryHandle('GAME-PORTAL-PLAY-MOJAVE.app',{create:true});await library.writeFile(app,'index.html','bundled launcher');
 const before=[...m.files];const games=await scan(m.root,{games:{}});
 assert.deepEqual(games.map(game=>game.path).sort(),['GAME-PORTAL-ADVENTURE.html','mixed/game.exe']);assert.deepEqual([...m.files],before);
});


test('library inspection does not read launcher programs, their sidecars or app resources',async()=>{
 const launchers=['GAME-PORTAL.html','GAME-PORTAL-PLAY.html','GAME-PORTAL.exe','GAME-PORTAL-PLAY.exe','GAME-PORTAL-WINDOWS.exe'];
 const m=memoryFolder({read:async name=>{if(launchers.includes(name))throw Error('Launcher must not be inspected');}});
 await library.ensureLibraryId(m.root);for(const name of launchers){m.files.set(name,'launcher');m.files.set(name+'.gameportal.json','not game metadata');}m.files.set('actual.html','<h1>Game</h1>');
 const app=await m.root.getDirectoryHandle('GAME-PORTAL-MAC.app',{create:true});await library.writeFile(app,'index.html','<img src="not-a-game-resource.png">');
 const before=[...m.files],report=await inspectLibrary(m.root,library,preview);
 assert.equal(report.checked,1);assert.equal(report.complete,true);assert.deepEqual(report.issues,[]);assert.deepEqual([...m.files],before);
});

for(const phase of ['handle','open','write'])test('initial settings '+phase+' failure retains a verifiable receipt and can be explicitly recovered',async()=>{
  let fail=true;const m=memoryFolder({write:async name=>{if(fail&&phase==='write'&&name==='one.html.gameportal.json')throw new DOMException('NAS disconnected','NetworkError');}});
  m.files.set('one.html','original game');const get=m.root.getFileHandle;
  m.root.getFileHandle=async(name,options)=>{const handle=await get(name,options);if(name==='one.html.gameportal.json'){
    if(fail&&phase==='handle'&&options?.create)throw new DOMException('Lost handle response','NetworkError');
    const open=handle.createWritable;handle.createWritable=async options=>{if(fail&&phase==='open')throw new DOMException('Cannot open writer','NotAllowedError');return open(options);};
  }return handle;};
  const [game]=await scan(m.root,{games:{}});let failure;
  try{await saveGameSettings(m.root,game,{title:'First edit',tags:[],developmentEnvironment:'Godot',thumbnail:null});}catch(error){failure=error;}
  assert.equal(failure?.code,'SETTINGS_SAVE_UNCONFIRMED');assert.equal(m.files.get('one.html'),'original game');assert.equal(m.files.get('one.html.gameportal.json'),'');
  assert.equal((await library.verifySettingsSave(m.root,failure.attempt)).state,'not-saved');
  fail=false;await library.retrySettingsSave(m.root,failure.attempt);assert.equal(JSON.parse(m.files.get('one.html.gameportal.json')).title,'First edit');assert.equal(JSON.parse(m.files.get('one.html.gameportal.json')).id,game.id);
});
test('failed initial history storage never creates an empty game settings file',async()=>{
  const m=memoryFolder({write:async name=>{if(name.endsWith('.json'))throw new DOMException('History disk full','QuotaExceededError');}});m.files.set('one.html','original game');const [game]=await scan(m.root,{games:{}});
  await assert.rejects(saveGameSettings(m.root,game,{title:'First edit',tags:[],developmentEnvironment:'',thumbnail:null}),/History disk full/);
  assert.equal(m.files.has('one.html.gameportal.json'),false);assert.equal((await scan(m.root,{games:{}}))[0].settingsError,'');
});
test('failed initial receipt storage leaves the game editable and creates no settings placeholder',async()=>{
  const m=memoryFolder();m.files.set('one.html','original game');const [game]=await scan(m.root,{games:{}});
  library.setSettingsSaveObserver(async()=>{throw new DOMException('Receipt storage unavailable','QuotaExceededError');});
  try{await assert.rejects(saveGameSettings(m.root,game,{title:'First edit',tags:[],developmentEnvironment:'',thumbnail:null}),/Receipt storage unavailable/);}
  finally{library.setSettingsSaveObserver(async()=>{});}
  assert.equal(m.files.has('one.html.gameportal.json'),false);assert.equal((await scan(m.root,{games:{}}))[0].settingsError,'');
});
test('initial settings failure preserves a concurrent edit and recovery never overwrites it',async()=>{
  let external;const m=memoryFolder({open:async(name,options,files)=>{if(name==='one.html.gameportal.json')files.set(name,external);}});m.files.set('one.html','original game');const [game]=await scan(m.root,{games:{}});
  external=JSON.stringify({schema:1,id:game.id,title:'Another PC edit',tags:[],developmentEnvironment:'',thumbnail:null});let failure;
  try{await saveGameSettings(m.root,game,{title:'My edit',tags:[],developmentEnvironment:'',thumbnail:null});}catch(error){failure=error;}
  assert.equal(failure?.code,'SETTINGS_SAVE_UNCONFIRMED');assert.equal((await library.verifySettingsSave(m.root,failure.attempt)).state,'changed');
  await assert.rejects(library.retrySettingsSave(m.root,failure.attempt),/上書きしません/);assert.equal(m.files.get('one.html.gameportal.json'),external);assert.equal(m.files.get('one.html'),'original game');
});

test('offline ZIP diagnostics distinguish invalid archives and preserve the reason in the UI',async()=>{
 const {describeError}=await import('../offline-html/errors.js');
 const base=Buffer.from(await (await packageWebFiles([new File(['ok'],'index.html')])).arrayBuffer());
 const end=base.length-22, directory=base.readUInt32LE(end+16);
 for(const [number,modify] of [
  ['GP-3007',b=>b.writeUInt32LE(0,end)],
  ['GP-3008',b=>b.writeUInt16LE(501,end+10)],
  ['GP-3009',b=>b.writeUInt16LE(1,directory+8)],
  ['GP-3010',b=>b.writeUInt16LE(12,directory+10)],
  ['GP-3011',b=>b.writeUInt32LE(201*1024*1024,directory+24)],
 ]){
  const bytes=Buffer.from(base);modify(bytes);
  await assert.rejects(checkUpload([new File([bytes],'demo.zip')],library,preview,localResources),error=>{
   const report=describeError(error);
   return report.number===number && !report.display.includes('invalid_preview');
  });
 }
});

test('a cancelled dependency check does not inspect further resources',async()=>{
 const controller=new AbortController();
 const html=new Blob(['<script src="game.js"></script>']);
 html.text=async()=>{controller.abort();return '<script src="game.js"></script>';};
 const js=new Blob(['code']);js.text=()=>assert.fail('stale script read');
 await assert.rejects(inspectUploadDependencies(new Map([['index.html',html],['game.js',js]]),'index.html',localResources,controller.signal),{name:'AbortError'});
});

test('a ZIP comment containing an end signature does not hide the game entry',async()=>{
 const original=Buffer.from(await (await packageWebFiles([new File(['game'],'index.html')])).arrayBuffer());
 const comment=Buffer.alloc(36,65);comment.writeUInt32LE(0x06054b50,0);
 original.writeUInt16LE(comment.length,original.length-2);
 const archive=new File([original,comment],'commented.zip');
 const files=await unpackPrivateZip(archive,undefined,{fileBacked:true});
 assert.equal(new TextDecoder().decode(files.get('index.html')),'game');
 await preview.checkWebGameZip(archive);
});

test('playback reads a short ZIP tail, skips platform metadata, and falls back for long comments',async()=>{
 const {isVerifiedArchive}=await import('../assets/private-preview.js');
 const original=await packageWebFiles([new File(['game'],'index.html'),new File([(await import('node:crypto')).randomBytes(2*1024*1024)],'game.pck')]);
 for(const commentSize of [0,65535]){
  const end=new Uint8Array(await original.slice(-22).arrayBuffer());new DataView(end.buffer).setUint16(20,commentSize,true);
  const file=new Blob([original.slice(0,-22),end,new Uint8Array(commentSize)]);
  const reads=[],slice=file.slice.bind(file);
  file.slice=(...args)=>{const part=slice(...args);part.arrayBuffer=()=>{reads.push(part.size);return Blob.prototype.arrayBuffer.call(part);};return part;};
  const result=await unpackPrivateZip(file,undefined,{fileBacked:true,playback:true});
  assert.equal(reads[0],4096);assert.equal(reads.includes(65557-4096),commentSize>0);
  assert.equal(result.get('game.pck').size,2*1024*1024);assert.equal(isVerifiedArchive(file),false);
 }
});

test('playback resolves a false end signature in a long ZIP comment just like submission',async()=>{
 const data=(await import('node:crypto')).randomBytes(1100000);
 const zip=await packageWebFiles([new File(['ready'],'index.html'),new File([data],'art.png')]);
 const end=Buffer.from(await zip.slice(-22).arrayBuffer());
 const comment=Buffer.alloc(6000);
 comment.writeUInt32LE(0x06054b50,5900);
 end.writeUInt16LE(comment.length,20);
 const archive=new Blob([zip.slice(0,-22),end,comment]);
 for(const playback of [false,true]){
  const files=await unpackPrivateZip(archive,undefined,{fileBacked:true,playback});
  assert.equal(new TextDecoder().decode(files.get('index.html')),'ready');
  assert.deepEqual(Buffer.from(await files.get('art.png').arrayBuffer()),data);
 }
 // Keep support for writers leaving padding after the real end record.
 const padded=await unpackPrivateZip(new Blob([zip,new Uint8Array(8)]),undefined,{fileBacked:true,playback:true});
 assert.equal(padded.get('art.png').size,data.length);
});

test('large native folder assets use a bounded number of simultaneous transfers',async()=>{
 for(const [concurrency,expected] of [[2,1],[4,2]]){
  let active=0,peak=0;const controller=new AbortController();
  const files=['engine.wasm','scene.pck','level.bin'].map(name=>({kind:'file',name,nativeDesktop:true,
    getFileInfo:async()=>({size:16*1024*1024}),async getFile({signal}){
     assert.equal(signal,controller.signal);peak=Math.max(peak,++active);
     await new Promise(r=>setTimeout(r,2));active--;return {size:16*1024*1024};
    }}));
  const result=await readTree({async *values(){yield* files;}},new Map(),{fileBacked:true,signal:controller.signal,concurrency});
  assert.deepEqual([...result.keys()],files.map(f=>f.name));assert.equal(peak,expected);
 }
});

test('macOS companion payloads are verified on submission and omitted from playback expansion',async()=>{
 const raw=Buffer.from(await (await packageWebFiles([new File(['game'],'index.html'),new File([Buffer.alloc(8*1024*1024)],'copy.bin')])).arrayBuffer());
 for(let p=raw.indexOf('copy.bin');p>=0;p=raw.indexOf('copy.bin',p+8))raw.write('._py.bin',p);
 const file=new Blob([raw]);
 for(const [playback,expectedBytes] of [[true,4],[false,4+8*1024*1024]]){
  let total;const result=await unpackPrivateZip(file,undefined,{fileBacked:true,playback,onBytes:(_,bytes)=>total=bytes});
  assert.equal(total,expectedBytes);assert.deepEqual([...result.keys()],['index.html']);
 }
});

test('works in trash keep their identity and bytes and stale settings cannot move them',async () => {
  const fixture = memoryFolder();
  fixture.files.set('Game.html','<h1>Original</h1>');
  const [original] = await scan(fixture.root,{games:{}});
  await library.setGameDeleted(fixture.root,original,true);
  assert.equal((await scan(fixture.root,{games:{}})).length,0);
  await assert.rejects(library.setGameDeleted(fixture.root,original,true),/変更/);
  await assert.rejects(checkCompatibility(fixture.root,'0.27.42'),/対応/);
  const [deleted] = await scan(fixture.root,{games:{}},{includeDeleted:true});
  assert.equal(deleted.id,original.id);
  assert.equal(deleted.path,original.path);
  assert(deleted.deletedAt);
  await library.setGameDeleted(fixture.root,deleted,false);
  const [restored] = await scan(fixture.root,{games:{}});
  assert.equal(restored.id,original.id);
  assert.equal(restored.deletedAt,null);
  assert.equal(fixture.files.get('Game.html'),'<h1>Original</h1>');
});

test('library backup checks capacity, retains incomplete markers and copies all management data',async () => {
  const {backupLibrary} = await import('../offline-html/library-backup.js');
  const source = memoryFolder();
  await ensureLibraryId(source.root);
  await library.writeFile(source.root,'Game.html','<h1>Original</h1>');
  await library.writeFile(source.root,'.gameportal/attachments/important.pdf','private');
  const target = memoryFolder();
  await assert.rejects(backupLibrary(source.root,target.root,library,{availableBytes:() => 1}),/空き容量/);
  assert.equal(target.folders.size,0);
  const result = await backupLibrary(source.root,target.root,library);
  const completed = target.folders.get(result.name).folders.get('library');
  assert.equal(await (await library.getFile(completed.root,'Game.html')).text(),'<h1>Original</h1>');
  assert.equal(await (await library.getFile(completed.root,'.gameportal/attachments/important.pdf')).text(),'private');
  assert(!completed.files.has('.gameportal-uploading'));
  const corrupt = memoryFolder({read:async (name,files) => {if (name==='Game.html') files.set(name,'<h1>Modified</h1>');}});
  await assert.rejects(backupLibrary(source.root,corrupt.root,library),/一致しません/);
  const incomplete = [...corrupt.folders.values()][0];
  assert(incomplete.folders.get('library').files.has('.gameportal-uploading'));
  assert(!incomplete.files.has('complete.json'));
  assert.equal(await (await library.getFile(source.root,'Game.html')).text(),'<h1>Original</h1>');
});

test('backup refuses a same-size edit made after that file has already been verified',async()=>{
  const {backupLibrary} = await import('../offline-html/library-backup.js');
  let modified = 1000;
  const source = memoryFolder({modified: name => name === 'Game.html' ? modified : 0});
  await ensureLibraryId(source.root);
  source.files.set('Game.html','original');
  const target = memoryFolder();
  await assert.rejects(backupLibrary(source.root,target.root,library,{
    onProgress({phase,completed,total}) {
      if (phase === 'verify' && completed === total) {
        modified++;
        source.files.set('Game.html','modified');
      }
    },
  }),/内容が変わりました/);
  const incomplete = [...target.folders.values()][0];
  assert(incomplete.folders.get('library').files.has('.gameportal-uploading'));
  assert(!incomplete.files.has('complete.json'));
});

test('a backup cancelled during a stalled read does not finish writing after the read returns',{timeout:3000},async()=>{
  const {backupLibrary} = await import('../offline-html/library-backup.js');
  const source = memoryFolder();
  await ensureLibraryId(source.root);
  source.files.set('Game.html','original');
  const target = memoryFolder();
  const controller = new AbortController();
  let finishRead, notifyRead;
  const started = new Promise(resolve=>{notifyRead=resolve;});
  const operation = backupLibrary(source.root,target.root,{
    ...library, async getFile(folder,path) {
      if (folder === source.root && path === 'Game.html') {
        await new Promise(resolve=>{finishRead=resolve;notifyRead();});
      }
      return library.getFile(folder,path);
    },
  },{signal:controller.signal});
  await started;
  controller.abort();
  await assert.rejects(operation,{name:'AbortError'});
  finishRead();
  await new Promise(resolve=>setImmediate(resolve));
  const incomplete = [...target.folders.values()][0];
  assert(incomplete.folders.get('library').files.has('.gameportal-uploading'));
  assert(!incomplete.folders.get('library').files.has('Game.html'));
  assert(!incomplete.files.has('complete.json'));
});
test('distribution keeps materials and identity but omits shared saves, history and reactions', async () => {
  const {backupLibrary} = await import('../offline-html/library-backup.js');
  const source = memoryFolder(), target = memoryFolder();
  const id = await ensureLibraryId(source.root);
  await library.writeFile(source.root,'リアクション記録/reactions-example.json','private');
  for (const dir of ['shared-saves','history','reactions','attachment-trash','attachments']) {
    await library.writeFile(source.root,'.gameportal/' + dir + '/file.pdf','test');
  }
  const result = await backupLibrary(source.root,target.root,library,{distribution:true});
  const copy = target.folders.get(result.name).folders.get('library');
  assert.equal(await library.loadLibraryId(copy.root),id);
  assert.equal(copy.folders.has('リアクション記録'),false);
  assert.deepEqual([...copy.folders.get('.gameportal').folders.keys()],['attachments']);
  assert.equal(await (await library.getFile(copy.root,'.gameportal/attachments/file.pdf')).text(),'test');
  await library.writeFile(source.root,'Game.html.gameportal.json',JSON.stringify({schema:1,id:'a'.repeat(32),title:'Game',tags:[],thumbnail:null,developmentEnvironment:'',deletedAt:'2026-12-16'}));
  await assert.rejects(backupLibrary(source.root,target.root,library,{distribution:true}),/削除済み/);
});
test('class copy excludes attached projects only, still backs them up and honours late cancellation',async()=>{
  const {backupLibrary} = await import('../offline-html/library-backup.js');
  const source = memoryFolder(), target = memoryFolder();
  await ensureLibraryId(source.root);
  const dir = '.gameportal/attachments/' + 'a'.repeat(32) + '/' + 'b'.repeat(32) + '-';
  const files = [dir+'source.ZIP',dir+'game.sb3','.gameportal/attachment-trash/old/removed.pdf',dir+'photo.jpg','game/assets.zip'];
  for (const path of files) await library.writeFile(source.root,path,'test');
  for (const distribution of [true,false]) {
    const result = await backupLibrary(source.root,target.root,library,{distribution});
    const copy = target.folders.get(result.name).folders.get('library').root;
    for (const path of files) {
      if (distribution && files.indexOf(path)<3) await assert.rejects(library.getFile(copy,path));
      else assert.equal(await (await library.getFile(copy,path)).text(),'test');
    }
  }
  const controller = new AbortController();
  const interrupted = memoryFolder();
  await assert.rejects(backupLibrary(source.root,interrupted.root,{
    ...library, async writeFile(...args) {
      await library.writeFile(...args);
      if (args[1]==='complete.json') controller.abort();
    },
  },{distribution:true,signal:controller.signal}),{name:'AbortError'});
  assert([...interrupted.folders.values()][0].folders.get('library').files.has('.gameportal-uploading'));
});
test('copy container and interrupted library cannot become new roots; valid copies reopen', async()=>{
  const source=memoryFolder(), target=memoryFolder();
  await ensureLibraryId(source.root);
  source.files.set('Game.html','play');
  await library.writeFile(source.root,'nested/.gameportal/shared-saves/data.json','private');
  const result=await libraryBackupForTest();
  async function libraryBackupForTest(){
    const {backupLibrary}=await import('../offline-html/library-backup.js');
    return backupLibrary(source.root,target.root,library,{distribution:true});
  }
  const container=target.folders.get(result.name), copy=container.folders.get('library');
  await assert.rejects(ensureLibraryId(container.root),/親フォルダー/);
  assert(!container.folders.has('.gameportal'));
  await assert.rejects(scan(container.root,{games:{}}),/library/);
  await assert.rejects(library.getFile(copy.root,'nested/.gameportal/shared-saves/data.json'));
  container.root.name = 'Classroom';
  await assert.rejects(scan(container.root,{games:{}}),/親フォルダー/);
  await assert.rejects(ensureLibraryId(container.root),/親フォルダー/);
  assert(!container.folders.has('.gameportal'));
  target.files.set('Only.html','ordinary');
  assert.deepEqual((await scan(target.root,{games:{}})).map(game=>game.path),['Only.html']);
  const ordinary=memoryFolder();
  ordinary.files.set('complete.json','{"level":1}');
  await ordinary.root.getDirectoryHandle('library',{create:true});
  await ensureLibraryId(ordinary.root);
  copy.files.set('.gameportal-uploading','pending');
  await assert.rejects(scan(copy.root,{games:{}}),/作成途中/);
  await assert.rejects(ensureLibraryId(copy.root),/作成途中/);
  copy.files.delete('.gameportal-uploading');
  assert.equal((await scan(copy.root,{games:{}}))[0].path,'Game.html');
  source.files.set('Game.html.gameportal.json','{}');
  await assert.rejects(libraryBackupForTest(),/Game.html.gameportal.json/);
  assert.equal(target.folders.size,1);
});

test('ZIP playback reuses small assets and stops progress immediately on cancel',async()=>{
 const files=[new File(['game'],'index.html'),new File(['script'],'game.js'),new File(['image'],'image.png'),new File([(await import('node:crypto')).randomBytes(2*1024*1024)],'level.pck')];
 const zip=await packageWebFiles(files);
 assert(zip.size>=1024*1024);
 const input=new Blob([zip]);
 const original=input.slice.bind(input);
 let slices=0;
 input.slice=(...args)=>{slices++;return original(...args);};
 const options={fileBacked:true,playback:true};
 const result=await unpackPrivateZip(input,undefined,options);
 assert.equal(await result.get('game.js').text(),'script');
 assert.equal(await result.get('image.png').text(),'image');
 assert(slices<=4,'unexpected slice count '+slices);
 const controller=new AbortController();
 let late=0;
 await assert.rejects(unpackPrivateZip(input,n=>{if(n===1)controller.abort();},
  {...options,signal:controller.signal,onBytes(){if(controller.signal.aborted)late++;}}),{name:'AbortError'});
 assert.equal(late,0);
});

test('Godot file-backed playback only takes direct snapshots for large WASM/PCK files and detects changed sizes',async()=>{
 const calls=[];
 const items=['game.wasm','game.pck','icon.png','extra.js'].map(name=>({
  name,kind:'file',nativeDesktop:true,getFileInfo:async()=>({size:2**20}),
  getPlaybackFile:async()=>{calls.push(name);return new File([new Uint8Array(2**20)],name);},
  getFile:async()=>new File(['data'],name)
 }));
 const folder={async *values(){yield* items;}};
 const tree=await readTree(folder,new Map(),{fileBacked:true});
 assert.deepEqual(calls.sort(),['game.pck','game.wasm']);
 assert.equal(tree.get('game.wasm').size,2**20);
 items[0].getPlaybackFile=async()=>new File(['changed'],'game.wasm');
 await assert.rejects(readTree(folder,new Map(),{fileBacked:true}),/変更/);
});
