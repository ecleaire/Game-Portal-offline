import {desktopPage} from '../../desktop/page.mjs';

export async function macDesktopPage(html,bootstrap,licenses){
  const replace=(from,to)=>{if(!bootstrap.includes(from))throw Error('Mac bridge marker changed: '+from.slice(0,60));bootstrap=bootstrap.replace(from,to);};
  replace("location.origin!=='https://gameportal.desktop.invalid'||!window.chrome?.webview","typeof window.__portalSend!=='function'");
  replace("chrome.webview.addEventListener('message',event=>{const message=event.data,", "window.gamePortalReply=message=>{");
  replace("job.reject(error(message.error||{}));});", "job.reject(error(message.error||{}));};");
  replace("if(objects)chrome.webview.postMessageWithAdditionalObjects({id,op,...args},objects);else chrome.webview.postMessage({id,op,...args});", "window.__portalSend(JSON.stringify({id,op,...args}));");
  replace('let serial=0;const requests=new Map(),handles=new Map(),reads=new Set();',`let serial=0;const requests=new Map(),handles=new Map(),reads=new Set();
  let freeReadSlots=document.documentElement.dataset.performance==='low'?2:4;const readWaiters=[];
  function releaseReadSlot(){let waiter;while((waiter=readWaiters.shift())){if(waiter.job.cancelled){waiter.reject(new DOMException('読み込みを中止しました。','NativeReadCancelled'));continue;}delete waiter.job.cancelWait;waiter.resolve(releaseReadSlot);return;}freeReadSlots++;}
  function acquireReadSlot(job){if(freeReadSlots){freeReadSlots--;return Promise.resolve(releaseReadSlot);}return new Promise((resolve,reject)=>{const waiter={job,resolve,reject};job.cancelWait=()=>{const index=readWaiters.indexOf(waiter);if(index>=0)readWaiters.splice(index,1);reject(new DOMException('読み込みを中止しました。','NativeReadCancelled'));};readWaiters.push(waiter);});}`);
  const start=bootstrap.indexOf('      getFile:async('),end=bootstrap.indexOf('\n    });',start);
  if(start<0||end<0)throw Error('Mac file adapter marker changed');
  bootstrap=bootstrap.slice(0,start)+`      getFile:async()=>{
        const parts=[];let offset=0,reader=null,release=null;const job={id:0,reject:()=>{},cancelled:false};reads.add(job);notify();
        try{release=await acquireReadSlot(job);if(job.cancelled)throw new DOMException('読み込みを中止しました。','NativeReadCancelled');reader=await rpc('beginRead',{root:root.token,path});do{if(job.cancelled)throw new DOMException('読み込みを中止しました。','NativeReadCancelled');const part=await rpc('readChunk',{root:root.token,reader:reader.reader,offset});const size=reader.size;if(part.size!==size)throw Error('読み込み中にファイルが変わりました。');if(!Number.isSafeInteger(size)||size<0||size>2147483647)throw Error('1ファイル2GB未満であることを確認してください。');const bytes=player.decodeBase64(part.data);if(!bytes.length&&offset<size)throw Error('読み込みが途中で止まりました。');parts.push(bytes);offset+=bytes.length;}while(offset<reader.size);await rpc('endRead',{root:root.token,reader:reader.reader});reader=null;return new File(parts,name);}finally{if(reader)void rpc('abortRead',{root:root.token,reader:reader.reader}).catch(()=>{});if(release)release();reads.delete(job);notify();}
      },
      createWritable:async()=>{
        const lease=await rpc('beginWrite',{root:root.token,path});let finished=false;
        return {write:async value=>{if(finished)throw Error('保存処理は終了しています。');if(!(value instanceof Blob)&&typeof value!=='string'&&!(value instanceof ArrayBuffer)&&!ArrayBuffer.isView(value))throw new TypeError('保存する内容を確認してください。');const blob=value instanceof Blob?value:new Blob([value]);try{for(let offset=0;offset<blob.size;offset+=262144){const bytes=new Uint8Array(await blob.slice(offset,offset+262144).arrayBuffer());let text='';for(let at=0;at<bytes.length;at+=8192)text+=String.fromCharCode(...bytes.subarray(at,at+8192));await rpc('writeChunk',{root:root.token,path,writer:lease.token,data:btoa(text)});}}catch(e){finished=true;await rpc('abortWrite',{root:root.token,writer:lease.token});throw e;}},
          close:async()=>{if(finished)throw Error('保存処理は終了しています。');finished=true;await rpc('commitWrite',{root:root.token,path,writer:lease.token});},
          abort:async()=>{finished=true;await rpc('abortWrite',{root:root.token,writer:lease.token});}};
      }`+bootstrap.slice(end);
  replace("['restore','stat','list','selectPath','dropFolder','sharedConnection','backupDestination','availableBytes']", "['restore','stat','list','selectPath','dropFolder','sharedConnection','backupDestination','availableBytes','beginRead','readChunk','endRead','abortRead','cancelReads']");
  replace("if(job.controller)job.controller.abort(reason);else{", "job.cancelled=true;job.cancelWait?.();if(job.controller)job.controller.abort(reason);else{");
  replace("reads.delete(job);}notify();};","reads.delete(job);}void rpc('cancelReads').catch(()=>{});notify();};");
  let page=desktopPage(html,bootstrap,licenses);
  page=page.replace('例：&#92;&#92;NAS&#92;共有&#92;ゲーム','例：/Volumes/共有/ゲーム').replaceAll('エクスプローラーのアドレス欄からコピーして貼り付けられます。','Finderでコピーした保存先のパスを貼り付けられます。')
    .replace('Windowsアプリ（ベータ版）','Macアプリ（ベータ版）').replace('保存先の選択と読み書きはWindowsアプリが行います。','保存先の選択と読み書きはMacアプリが行います。').replace('次回はEXEを開くと','次回はアプリを開くと');
  return page;
}
