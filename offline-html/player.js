export function decodeBase64(value) {
  if(typeof Uint8Array.fromBase64==='function')return Uint8Array.fromBase64(value);
  // Keep quartet boundaries after removing only whitespace accepted by atob.
  const input=String(value).replace(/[\t\n\f\r ]+/g,'');
  const padding=input.indexOf('=');
  if(padding!==-1 && padding<input.length-2)throw new DOMException('Invalid Base64 padding','InvalidCharacterError');
  const digits=padding===-1?input.length:padding;
  const bytes=new Uint8Array(Math.floor(digits*3/4));
  const chunkSize=32*1024;
  let offset=0;
  for(let start=0;start<input.length;start+=chunkSize){
    const binary=atob(input.slice(start,start+chunkSize));
    for(let index=0;index<binary.length;index++)bytes[offset++]=binary.charCodeAt(index);
  }
  return bytes;
}
export function encodeBase64(bytes) {
  if(typeof bytes.toBase64==='function')return bytes.toBase64();
  // Align chunks to three bytes so only the final one can have Base64 padding.
  const chunkSize=24*1024,parts=[];
  for(let index=0;index<bytes.length;index+=chunkSize){
    const binary=String.fromCharCode(...bytes.subarray(index,index+chunkSize));
    parts.push(btoa(binary));
  }
  return parts.join('');
}
// Executed inside an opaque sandbox. Only game bytes, runtime bytes and its own
// localStorage snapshot cross the message port; directory handles never do.
async function captureGameCanvas(auto=false) {
  const canvases = [...document.querySelectorAll('canvas')].filter(c => c.width && c.height && c.getBoundingClientRect().width && c.getBoundingClientRect().height);
  // A Scratch export may also have larger overlay or pen canvases.
  const renderer = typeof vm !== 'undefined' ? (vm?.runtime?.renderer ?? vm?.renderer) : null;
  const stage = renderer?.canvas || renderer?._gl?.canvas;
  const canvas = canvases.includes(stage) ? stage : canvases.sort((a,b)=>b.width*b.height-a.width*a.height)[0];
  if (!canvas) throw new Error('撮影できるゲーム画面がありません。「編集」から画像を選択してください。');
  return new Promise((resolve,reject)=>requestAnimationFrame(()=>{
    try {
      // Scratch/TurboWarp can render on a timer instead of this animation frame.
      // Redraw its own canvas immediately before copying a WebGL framebuffer.
      if (stage === canvas && typeof renderer.draw === 'function') {
        // TurboWarp skips draw() on a clean frame. Its WebGL back buffer
        // may already have been cleared after the last presentation.
        if (renderer.dirty === false) renderer.dirty = true;
        renderer.draw();
      }
      const image = document.createElement('canvas'); const w=image.width=auto?384:960, h=image.height=auto?216:540;
      const ctx=image.getContext('2d'), scale=Math.max(w/canvas.width,h/canvas.height);
      ctx.drawImage(canvas,(w-canvas.width*scale)/2,(h-canvas.height*scale)/2,canvas.width*scale,canvas.height*scale);
      if (stage === canvas) {
        const pixels = ctx.getImageData(0,0,w,h).data;
        let visible = false;
        for (let i=3; i<pixels.length; i+=4) {
          if (pixels[i]) { visible=true; break; }
        }
        if (!visible) {
          reject(new Error('画面がまだ映っていません。ゲームを開始してから、もう一度撮影してください。'));
          return;
        }
      }
      resolve(image.toDataURL('image/webp',auto ? .78 : .85));
    } catch(error) { reject(new Error('画面を撮影できません。外部画像を使用する作品は「編集」から画像を選択してください。')); }
  }));
}
function createVolumeControl(initial) {
  let volume = 1;
  const gains = new WeakMap();
  const activeGains = new Set();
  const media = new WeakMap();
  const playingMedia = new Set();
  const collected = typeof FinalizationRegistry==='function' && typeof WeakRef==='function'
    ? new FinalizationRegistry(ref=>playingMedia.delete(ref)) : null;
  const proto = window.AudioNode?.prototype;
  if (proto) {
    const connect = proto.connect;
    const disconnect = proto.disconnect;
    proto.connect = function(destination, ...args) {
      const context = this.context;
      const isPlayback = window.AudioContext && context instanceof AudioContext;
      if (!isPlayback || destination !== context.destination) return connect.call(this, destination, ...args);
      let gain = gains.get(context);
      if (!gain) {
        gain = context.createGain();
        gain.gain.value = volume;
        gains.set(context, gain);
        activeGains.add(gain);
        connect.call(gain, destination);
      }
      const input = args[1] ?? 0;
      if (input !== 0) return connect.call(this, destination, ...args);
      connect.call(this, gain, ...args);
      return destination;
    };
    proto.disconnect = function(destination, ...args) {
      const gain = gains.get(this.context);
      const output = gain && destination === this.context.destination ? gain : destination;
      return arguments.length ? disconnect.call(this, output, ...args) : disconnect.call(this);
    };
  }

  const mediaVolume = window.HTMLMediaElement &&
    Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume');
  function applyMedia(element, requested) {
    mediaVolume.set.call(element, requested * volume);
    if (!media.has(element)) {
      // One-shot sound effects should not be retained for the entire game.
      const ref=collected ? new WeakRef(element) : {deref:()=>element};
      playingMedia.add(ref);
      collected?.register(element,ref);
    }
    media.set(element, requested);
  }
  if (mediaVolume?.configurable && mediaVolume.get && mediaVolume.set) {
    const proto=HTMLMediaElement.prototype, play=proto.play;
    // Games read their own gain for fades. Scale only the native output,
    // including sounds created off-document with new Audio().
    Object.defineProperty(proto,'volume',{
      ...mediaVolume,
      get(){return media.get(this) ?? mediaVolume.get.call(this);},
      set(value){
        const requested=+value;
        if(!(requested>=0 && requested<=1))return mediaVolume.set.call(this,requested);
        applyMedia(this,requested);
      }
    });
    proto.play=function(...args){
      applyMedia(this,media.get(this) ?? mediaVolume.get.call(this));
      return play.apply(this,args);
    };
  }
  function watchMedia() {
    if (!mediaVolume) return;
    document.addEventListener('play', event => {
      const element = event.target;
      if (element instanceof HTMLMediaElement) applyMedia(element, media.get(element) ?? mediaVolume.get.call(element));
    }, true);
  }

  function setVolume(value) {
    if (!Number.isFinite(value)) return;
    volume = Math.max(0, Math.min(1, value));
    for (const gain of activeGains) {
      if (gain.context.state === 'closed') activeGains.delete(gain);
      else gain.gain.value = volume;
    }
    for (const ref of playingMedia) {
      const element=ref.deref();
      if(element)applyMedia(element,media.get(element));
      else playingMedia.delete(ref);
    }
    if (mediaVolume) {
      for (const element of document.querySelectorAll('audio,video')) {
        if (!media.has(element)) applyMedia(element, mediaVolume.get.call(element));
      }
    }
  }

  setVolume(initial);
  return {setVolume, watchMedia};
}
// Do not run game code until the launcher has confirmed the transfer.
// A delayed delivery after a cancelled launch must never start a game.
function confirmDelivery(port) {
  return new Promise(resolve => {
    port.onmessage = event => {
      if (event.data?.type === 'start') resolve(event.data.volume);
    };
    port.postMessage({type:'received'});
  });
}
function installGameControls(port) {
    let lastPortalActivity=0;
    for(const kind of ['pointerdown','pointermove','keydown','wheel','touchstart'])window.addEventListener(kind,()=>{
      if(Date.now()-lastPortalActivity>=1000){lastPortalActivity=Date.now();port.postMessage({type:'activity'});}
    },{capture:true,passive:true});
  const held = new Map();
  // Some runtimes catch the context exception and display their own error page.
  // Check only short error text. Never request another GPU context for a probe.
  let reported=false;
  function checkGraphicsError(message) {
    if (!reported && /could not get webgl context|failed to create (?:a )?webgl2? context|webgl 2\.0 is not supported/i.test(String(message).slice(0,2048))) {
      reported=true;
      port.postMessage({type:'webgl-failed'});
    }
  }
  window.addEventListener('error', event=>checkGraphicsError(event.message));
  window.addEventListener('unhandledrejection', event=>checkGraphicsError(event.reason?.message));
  function checkErrorPage() {
    if (reported || !document.body) return;
    const nodes=document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for(let i=0;i<80;i++){
      const node=nodes.nextNode();
      if(!node)break;
      if(!node.parentElement?.closest('script,style,template,noscript,[hidden]') && node.length<4096 && /webgl/i.test(node.data) && node.parentElement?.getClientRects().length) checkGraphicsError(node.data);
    }
  }
  window.addEventListener('load',()=>{ for(const ms of [250,1500,5000])setTimeout(checkErrorPage,ms); },{once:true});
  window.addEventListener('webglcontextcreationerror',()=>setTimeout(checkErrorPage,500),{capture:true,once:true});
  function releaseInput() {
    for (const {target, key, code, keyCode} of held.values()) {
      const up = new KeyboardEvent('keyup',{key, code, bubbles:true});
      Object.defineProperties(up,{keyCode:{value:keyCode},which:{value:keyCode}});
      (target?.isConnected ? target : document).dispatchEvent(up);
    }
    held.clear();
    if (document.pointerLockElement) document.exitPointerLock?.();
  }
  window.addEventListener('keydown',event=>{
    if (!event.isTrusted) return;
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing && event.key === 'Enter') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) {
        releaseInput();
        port.postMessage({type:'toggle-fullscreen'});
      }
      return;
    }
    if (event.code === 'KeyL' && !event.isComposing &&
      (event.altKey ? !event.ctrlKey && !event.metaKey && !event.shiftKey : event.shiftKey && (event.ctrlKey || event.metaKey))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) {
        releaseInput();
        port.postMessage({type:'return-list'});
      }
      return;
    }
    if (event.code && held.size < 64) held.set(event.code,event);
  },true);
  window.addEventListener('keyup',event=>held.delete(event.code),true);
  window.addEventListener('blur',releaseInput);
  document.addEventListener('visibilitychange',()=>{if (document.hidden) releaseInput();});
}
function webBootstrap(nonce) {
  // Opaque game frames cannot use service workers. Hide the unsupported
  // capability without invoking its throwing getter (Godot probes it at boot).
  try {
    for(let owner=navigator;owner;owner=Object.getPrototypeOf(owner)){
      if(Object.hasOwn(owner,'serviceWorker')){delete owner.serviceWorker;break;}
    }
  } catch { /* Some engines expose a non-configurable navigator property. */ }
  addEventListener('message', async function receiveGame(event) {
    if (event.source !== parent || event.data?.type !== 'offline-game' || !event.ports[0]) return;
    removeEventListener('message',receiveGame);
    const port = event.ports[0];

    const volume = createVolumeControl(await confirmDelivery(port));
    window.offlineWatchMedia = volume.watchMedia;
    window.installGameControls = () => installGameControls(port);
    port.onmessage = async event => {
      if (event.data?.type === 'ping') return port.postMessage({type:'pong'});
      if (event.data?.type === 'volume') return volume.setVolume(event.data.value);
      if (event.data?.type === 'save-checkpoint') {
        port.postMessage({type:'save-checkpoint-ack',requestId:event.data.requestId});
        return;
      }
      if (event.data?.type !== 'capture') return;
      try { port.postMessage({type:'thumbnail',requestId:event.data.requestId,data:await window.captureGameCanvas(event.data.auto)}); }
      catch(error) { port.postMessage({type:'thumbnail',requestId:event.data.requestId,error:error.message}); }
    };
    const snapshot = event.data.saved;
    window.offlineStorage = () => {
      const data = Object.assign(Object.create(null), snapshot);
      const send = () => port.postMessage({ type: 'save', data });
      // Count the UTF-8 bytes of the same JSON that the launcher validates.
      // Only the changed entry needs encoding again, even in a large save.
      const encoder = new TextEncoder();
      const jsonBytes = value => encoder.encode(JSON.stringify(value)).length;
      const entrySizes = new Map();
      let totalBytes = 2; // {}
      for (const [key,value] of Object.entries(data)) {
        const bytes = jsonBytes(key) + 1 + jsonBytes(value);
        totalBytes += bytes + (entrySizes.size ? 1 : 0);
        entrySizes.set(key,bytes);
      }
      const api = { getItem: key => Object.hasOwn(data, key) ? data[key] : null,
        setItem(key,value) {
          key=String(key); value=String(value);
          if(data[key]===value)return;
          const previous=entrySizes.get(key);
          if(key.length+value.length>500000||(previous===undefined&&entrySizes.size>=1000))throw new DOMException('保存容量を超えました。','QuotaExceededError');
          const bytes=jsonBytes(key)+1+jsonBytes(value);
          const next=totalBytes+bytes-(previous??0)+(previous===undefined&&entrySizes.size?1:0);
          if(next>500000)throw new DOMException('保存容量を超えました。','QuotaExceededError');
          data[key]=value; entrySizes.set(key,bytes); totalBytes=next; send();
        },
        removeItem(key) {
          key=String(key);
          if(!entrySizes.has(key))return;
          totalBytes-=entrySizes.get(key)+(entrySizes.size>1?1:0);
          entrySizes.delete(key); delete data[key]; send();
        },
        clear() {
          if(!entrySizes.size)return;
          for(const key of entrySizes.keys())delete data[key];
          entrySizes.clear(); totalBytes=2; send();
        },
        key: index => Object.keys(data)[index] ?? null, get length() { return entrySizes.size; } };
      // Storage also supports storage.score = value and delete storage.score.
      // Keep methods separate from saved keys, including __proto__ and getItem.
      const storage=new Proxy(Object.create(api),{
        get:(target,key,receiver)=>Reflect.has(target,key)?Reflect.get(target,key,receiver):typeof key==='string'?data[key]:undefined,
        set:(target,key,value)=>{if(typeof key!=='string')return Reflect.set(target,key,value);if(key!=='length')api.setItem(key,value);return true;},
        deleteProperty:(target,key)=>{if(typeof key!=='string')return Reflect.deleteProperty(target,key);api.removeItem(key);return true;},
        has:(target,key)=>Reflect.has(target,key)||Object.hasOwn(data,key),
        ownKeys:target=>[...new Set([...Object.keys(data).filter(key=>key!=='length'),...Reflect.ownKeys(target)])],
        getOwnPropertyDescriptor:(target,key)=>Reflect.getOwnPropertyDescriptor(target,key)||(typeof key==='string'&&key!=='length'&&Object.hasOwn(data,key)?{value:data[key],writable:true,enumerable:true,configurable:true}:undefined)
      });
      Object.defineProperty(window, 'localStorage', { value: storage });
      window.offlineReady = () => {

        // Godot's document load precedes the asynchronous WebAssembly startup.
        const progress = document.querySelector('#status > progress#status-progress');
        const overlay = progress?.parentElement;
        const notice = overlay?.querySelector('#status-notice');
        if(!notice){port.postMessage({type:'ready'});return;}
        // Templates can use classes or hidden instead of inline display.
        // A visible failure notice takes precedence over a stale progress bar.
        const visible = node => node?.isConnected && !node.hidden &&
          node.getClientRects().length && getComputedStyle(node).visibility==='visible';
        const failed = () => {
          const current=overlay.querySelector('#status-notice');
          return current?.textContent.trim() && visible(current);
        };
        const loading = () => !failed() && visible(overlay.querySelector('progress#status-progress'));
        const ready = () => {
          if(failed()){
            port.postMessage({type:'error',message:'Godotの起動に失敗しました。ゲーム画面のエラーを確認してから再試行してください。'});
            return;
          }
          port.postMessage({type:'ready'});
        };
        if(!loading())return ready();
        const observer = new MutationObserver(() => {
          if (!loading()) finish();
        });
        function finish() {
          observer.disconnect();
          clearTimeout(timer);
          ready();
        }
        // A slow download is not a successful launch. Keep observing it
        // until it finishes, fails, or the iframe is discarded.
        const timer = setTimeout(()=>{
          if (!loading()) finish();
          else port.postMessage({type:'status',message:'Godotを読み込んでいます。進まない場合は「ゲームを再起動」を押してください。'});
        }, 90000);
        for(let parent=overlay.parentNode;parent;parent=parent.parentNode){
          observer.observe(parent,{childList:true,attributes:true,attributeFilter:['style','class','hidden']});
        }
        const attributes = {attributes:true, attributeFilter:['style','class','hidden']};
        observer.observe(overlay, {...attributes,childList:true,subtree:true,characterData:true});
      };
    };
    try {
      const decoder = new TextDecoder();
      const mime = name => ({html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',json:'application/json',wasm:'application/wasm',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',svg:'image/svg+xml',webp:'image/webp',ogg:'audio/ogg',mp3:'audio/mpeg',wav:'audio/wav',woff:'font/woff',woff2:'font/woff2'})[name.split('.').pop().toLowerCase()] || 'application/octet-stream';
      function unpackGodot(files) {
        // Keep the export's gzip streams but keep large base64 literals out of
        // DOMParser, outerHTML, document.write and the JavaScript compiler.
        const bytes = files.get('index.html');
        if (!Uint8Array.fromBase64 || !(bytes instanceof Uint8Array) || bytes.length < 1024 * 1024) return;
        const decoder = new TextDecoder();
        // Multipart Godot exports store WASM and PCK in hundreds of inert
        // script tags. Decode each chunk before HTML parsing and keep the
        // original loader for the worklets and game initialization.
        const firstTag='<script type="application/octet-stream" data-embedded="index.wasm">';
        const headText=decoder.decode(bytes.subarray(0,524288));
        if(headText.includes(firstTag)){
          const packTag=firstTag.replace('index.wasm','index.pck');
          const markerBytes=new TextEncoder().encode(firstTag);
          let first=bytes.indexOf(60);
          while(first!==-1&&first<524288&&!markerBytes.every((b,i)=>bytes[first+i]===b))first=bytes.indexOf(60,first+1);
          if(first<0||first>=524288)return;
          try{
            const parts={'index.wasm':[],'index.pck':[]};
            let at=first;
            while(at<bytes.length){
              const close=bytes.indexOf(62,at);
              if(close<0||close-at>100)return;
              const opening=decoder.decode(bytes.subarray(at,close+1));
              const name=opening===firstTag?'index.wasm':opening===packTag?'index.pck':null;
              if(!name)break;
              const end=bytes.indexOf(60,close+1);
              if(end<0||end-close>8388608||decoder.decode(bytes.subarray(end,end+9))!=='</script>')return;
              parts[name].push(Uint8Array.fromBase64(decoder.decode(bytes.subarray(close+1,end))));
              at=end+9;
              while([9,10,13,32].includes(bytes[at]))at++;
            }
            if(!parts['index.wasm'].length||!parts['index.pck'].length||bytes.length-at>2097152)return;
            const tail=decoder.decode(bytes.subarray(at));
            const init='const parts = [];';
            const loader=tail.indexOf('const embeddedFiles = Object.create(null);');
            const loopAt=tail.indexOf(init);
            if(loader<0||loopAt<loader||loopAt-loader>1024||
               !tail.includes('Object.entries({"index.wasm":"application/wasm","index.pck":"application/octet-stream"')||
               !tail.includes('const base64 = item.textContent;')||
               !tail.includes('embeddedFiles[name] = URL.createObjectURL(new Blob(parts, {type}));')||
               !tail.includes('engine.startGame('))return;
            const replacement='const parts = window.portalGodotParts[name] || []; delete window.portalGodotParts[name];';
            const encoded=new TextEncoder().encode(tail.replace(init,replacement));
            const compact=new Uint8Array(first+encoded.length);
            compact.set(bytes.subarray(0,first));
            compact.set(encoded,first);
            window.portalGodotParts=parts;
            for(const [path,data] of files)if(data===bytes)files.set(path,compact);
          }catch{ /* Unknown template: preserve the source unmodified. */ }
          return;
        }
        const prefix = "const data={'index.wasm':'";
        const middle = "','index.pck':'";
        const end = "'};\n const orig=window.fetch.bind(window);";
        const loop = 'const b=atob(data[key]),a=new Uint8Array(b.length);\n for(let i=0;i<b.length;i++)a[i]=b.charCodeAt(i);';
        // Locate ASCII delimiters in bytes. Decoding the entire file first
        // would promote large base64 strings to UTF-16 for Japanese titles.
        const encoder = new TextEncoder();
        const head = bytes.subarray(0,524288);
        const marker = encoder.encode(prefix);
        let start = head.indexOf(marker[0]);
        while(start!==-1 && !marker.every((value,i)=>head[start+i]===value))
          start=head.indexOf(marker[0],start+1);
        if(start===-1)return;
        const wasmStart=start+prefix.length;
        const split=bytes.indexOf(39,wasmStart);
        if(split<0 || decoder.decode(bytes.subarray(split,split+middle.length))!==middle)return;
        const packStart=split+middle.length;
        const finish=bytes.indexOf(39,packStart);
        if(finish<0)return;
        const suffix=decoder.decode(bytes.subarray(finish));
        const decode=suffix.indexOf(loop);
        if(!suffix.startsWith(end)||decode<0||decode>512)return;
        try {
          const tail=suffix.slice(decode+loop.length);
          const blobCall='new Blob([a]).stream()';
          const useBlob=tail.trimStart().startsWith('return Promise.resolve(new Response('+blobCall+'.pipeThrough(');
          const inflateInput=(from,to)=>{
            const text=decoder.decode(bytes.subarray(from,to));
            if(!text.startsWith('H4sI'))throw Error('Nonstandard export');
            // Native decoding already validates the alphabet. Keep only the
            // reusable Blob for standard loaders, including repeated fetches.
            const compressed=Uint8Array.fromBase64(text);
            return useBlob ? new Blob([compressed]) : compressed;
          };
          const compressed={'index.wasm':inflateInput(wasmStart,split),'index.pck':inflateInput(packStart,finish)};
          const compact=encoder.encode('const data=window.portalGzip;delete window.portalGzip'+
            suffix.slice(2,decode)+'const a=data[key];'+(useBlob?tail.replace(blobCall,'a.stream()'):tail));
          const entry=new Uint8Array(start+compact.length);
          entry.set(bytes.subarray(0,start));
          entry.set(compact,start);
          window.portalGzip = compressed;
          files.set('index.html', entry);
        } catch { /* Nonstandard exports use the original loader. */ }
      }
      unpackGodot(event.data.files);
      const fn = window.offlinePreview;
      const html = fn(event.data.files, (bytes, type) => URL.createObjectURL(bytes instanceof Blob && bytes.type === type ? bytes : new Blob([bytes], { type })), ';window.offlineStorage();window.offlineWatchMedia();window.installGameControls();addEventListener("load",()=>window.offlineReady(),{once:true});', true);
      document.open(); document.write(html); document.close();
    } catch (e) { port.postMessage({ type: 'error', message: e.message }); }
  });
  // Replacing the document before its initial srcdoc navigation finishes can
  // leave Chromium displaying a blank frame with a detached zero-sized layout.
  const announce = () => parent.postMessage({ type: 'offline-bootstrap-ready', nonce }, '*');
  if (document.readyState === 'complete') announce();
  else addEventListener('load', announce, { once: true });
}
function pyxelBootstrap(nonce) {
  addEventListener('message', async function receiveGame(event) {
    if (event.source !== parent || event.data?.type !== 'offline-game' || !event.ports[0]) return;
    removeEventListener('message',receiveGame);
    const port = event.ports[0], assets = event.data.runtime, urls = new Map(), bytes = new Map();

    const volume = createVolumeControl(await confirmDelivery(port));
    volume.watchMedia();
    installGameControls(port);
    port.onmessage = async event => {
      if (event.data?.type === 'ping') return port.postMessage({type:'pong'});
      if (event.data?.type === 'volume') return volume.setVolume(event.data.value);
      if (event.data?.type !== 'capture') return;
      try { port.postMessage({type:'thumbnail',requestId:event.data.requestId,data:await window.captureGameCanvas(event.data.auto)}); }
      catch(error) { port.postMessage({type:'thumbnail',requestId:event.data.requestId,error:error.message}); }
    };
    const nativeFetch = fetch.bind(window);
    const type = name => name.endsWith('.wasm') ? 'application/wasm' : /\.m?js$/.test(name) ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : name.endsWith('.json') ? 'application/json' : name.endsWith('.png') ? 'image/png' : 'application/octet-stream';
    const key = raw => {
      const url = new URL(typeof raw === 'string' ? raw : raw instanceof URL ? raw.href : raw.url, 'https://offline.invalid/runtime/pyxel/');
      return url.pathname.includes('/pyodide/v') ? 'pyodide/' + url.pathname.split('/').at(-1) : url.pathname.replace(/^\/runtime\//, '');
    };
    const read = name => {
      if (!Object.hasOwn(assets, name)) throw new Error('同梱ランタイムがありません：' + name);
      if (!bytes.has(name)) bytes.set(name, decodeBase64(assets[name]));
      return bytes.get(name);
    };
    window.offlineURL = raw => {
      const name = key(raw);
      if (!urls.has(name)) urls.set(name, URL.createObjectURL(new Blob([read(name)], { type: type(name) })));
      return urls.get(name);
    };
    window.fetch = async (raw, options) => {
      const url = typeof raw === 'string' ? raw : raw instanceof URL ? raw.href : raw.url;
      if (/^(blob:|data:)/.test(url)) return nativeFetch(raw, options);
      try { const name = key(raw); return new Response(read(name), { headers: { 'Content-Type': type(name) } }); }
      catch { console.error('Offline runtime resource unavailable:', url); throw new TypeError('オフラインファイルがありません：' + url); }
    };
    let interval, startPrompt;
    try {
      let source = new TextDecoder().decode(read('pyxel/pyxel.js'));
      source = source.replace('console.log(params);', '');
      source = source.replace(/const _scriptDir = \(\(\) => \{[\s\S]*?\}\)\(\);/, 'const _scriptDir = "https://offline.invalid/runtime/pyxel/";');
      source = source.replace('script.src = scriptSrc;', 'script.src = window.offlineURL(scriptSrc);');
      for (const name of ['logoImage', 'promptImage', 'img']) source = source.replace(new RegExp(name + '\\.src = (`[^;]+`);', 'g'), name + '.src = window.offlineURL($1);');
      for (const name of ['iconLink', 'styleSheetLink']) source = source.replace(new RegExp(name + '\\.href = (`[^;]+`);', 'g'), name + '.href = window.offlineURL($1);');
      source = source.replace('await loadPyodide();', 'await loadPyodide({indexURL:"https://offline.invalid/runtime/pyodide/",createPyodideModule:(await import(window.offlineURL("https://offline.invalid/runtime/pyodide/pyodide.asm.mjs"))).default});');
      const script = document.createElement('script'); script.textContent = source; document.head.append(script);
      interval = setInterval(() => {
        if (window.pyxelContext?.initialized) { port.postMessage({ type: 'ready' }); clearInterval(interval); }
        else if (document.getElementById('pyxel-prompt')) {
          const prompt=document.getElementById('pyxel-prompt');
          // A frame restored from a hidden update dialog can initially measure 0.
          if(!prompt.getBoundingClientRect().width&&document.documentElement.clientWidth)window.dispatchEvent(new Event('resize'));
          if(prompt!==startPrompt){
            startPrompt=prompt;
            prompt.tabIndex=0;
            prompt.setAttribute('role','button');
            prompt.setAttribute('aria-label','ゲームを開始');
            prompt.addEventListener('keydown',event=>{
              if(event.repeat || (event.key!=='Enter' && event.key!==' '))return;
              event.preventDefault();
              prompt.click();
            });
            port.postMessage({type:'status',message:'ゲーム画面をクリックするか、開始ボタンにTabで移動してEnterまたはスペースを押してください。'});
          }
        }
      }, 300);
      await window.launchPyxel({ command: 'play', name: 'game.pyxapp', base64: event.data.app, gamepad: 'enabled' });
    } catch (e) { clearInterval(interval);port.postMessage({ type: 'error', message: 'Pyxelを起動できません：' + e.message }); }
  });
  const announce = () => parent.postMessage({ type: 'offline-bootstrap-ready', nonce }, '*');
  if (document.readyState === 'complete') announce();
  else addEventListener('load', announce, { once: true });
}
export function startPlayer(frame, options, preview, onMessage) {
  const channel = new MessageChannel();
  const canSave = options.kind !== 'pyxapp';
  let stopped = false;
  let bootstrapTimer;
  let started = false;
  let heartbeat;
  let waiting = false;
  let warned = false;
  function checkResponse() {
    if (document.hidden || !frame.isConnected) {
      waiting = false;
      return;
    }
    // Keep probing so a missed reply cannot leave a permanent warning.
    if (waiting && !warned) {
      onMessage({type:'unresponsive'});
      warned = true;
    }
    waiting = true;
    channel.port1.postMessage({type:'ping'});
  }
  let volume = options.volume;
  let capture = null;
  let checkpoint = null;
  function finishCheckpoint(confirmed) {
    if (!checkpoint) return;
    const pending = checkpoint;
    checkpoint = null;
    clearTimeout(pending.timer);
    pending.resolve(confirmed);
  }
  channel.port1.onmessage = event => {
    if (stopped) return;
    const message=event.data;
    if (!started) {
      if (message?.type !== 'received') return;
      clearTimeout(bootstrapTimer);
      channel.port1.postMessage({type:'start',volume});
      started = true;
      return;
    }
    if (message?.type === 'ready' && !heartbeat) heartbeat = setInterval(checkResponse, 10000);
    if (message?.type === 'pong') {
      waiting = false;
      if (warned) onMessage({type:'responsive'});
      warned = false;
      return;
    }
    if (message?.type === 'save-checkpoint-ack') {
      if (checkpoint?.id === message.requestId) finishCheckpoint(true);
      return;
    }
    if(message?.type === 'thumbnail') {
      if(!capture || message.requestId !== capture.id)return;
      const pending=capture;capture=null;clearTimeout(pending.timer);
      if(message.error)pending.reject(new Error(String(message.error).slice(0,500)));
      else if(typeof message.data !== 'string' || message.data.length > 2*1024*1024 || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(message.data))pending.reject(new Error('撮影した画像を確認できません。'));
      else pending.resolve(message.data);
      return;
    }
    onMessage(message);
  };
  const mimeTypes = { html:'text/html',htm:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',wasm:'application/wasm',json:'application/json',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',svg:'image/svg+xml',gif:'image/gif',ogg:'audio/ogg',mp3:'audio/mpeg',wav:'audio/wav',woff:'font/woff',woff2:'font/woff2' };
  // privatePreviewDocument is pure apart from these two browser helpers.
  const helpers = `const installGameControls=${installGameControls.toString()};const confirmDelivery=${confirmDelivery.toString()};const decoder=new TextDecoder();const decodeBase64=${decodeBase64.toString()};const mimeTypes=${JSON.stringify(mimeTypes)};const mime=n=>mimeTypes[n.split('.').pop().toLowerCase()]||'application/octet-stream';const createVolumeControl=${createVolumeControl.toString()};window.captureGameCanvas=${captureGameCanvas.toString()};window.offlinePreview=${preview.privatePreviewDocument.toString()};`;
  const boot = options.kind === 'pyxapp' ? pyxelBootstrap : webBootstrap;
  const csp = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: data:; style-src 'unsafe-inline' blob:; img-src blob: data:; connect-src blob: data:; worker-src blob:; font-src blob: data:; media-src blob: data:; base-uri 'none'";
  const nonce = crypto.randomUUID();
  const ready = event => {
    if (!options || event.source !== frame.contentWindow || event.data?.type !== 'offline-bootstrap-ready' || event.data.nonce !== nonce) return;
    window.removeEventListener('message', ready);
    clearTimeout(bootstrapTimer);
    bootstrapTimer = setTimeout(() => failStartup('ゲームデータの受信を確認できません。「再試行」を押すか、ゲーム一覧に戻ってください。'), 30000);
    // Transfer each buffer once, including aliased entry HTML and ZIP views.
    // Large WASM/PCK files must not be cloned into a second parent-side copy.
    try {
      const buffers = options.files ? [...new Set([...options.files.values()].map(bytes => bytes.buffer).filter(buffer => buffer instanceof ArrayBuffer))] : [];
      frame.contentWindow.postMessage({ type: 'offline-game', ...options }, '*', [channel.port2, ...buffers]);
    } catch {
      failStartup('ゲームのデータを起動画面に渡せませんでした。「再試行」を押すか、ゲーム一覧に戻ってください。');
    }
    finally { options = null; }
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeat);
    channel.port1.onmessage = null;
    clearTimeout(bootstrapTimer);
    options = null;
    finishCheckpoint(false);
    if(capture){clearTimeout(capture.timer);capture.reject(new Error('ゲームを終了したため撮影を中止しました。'));capture=null;}
    window.removeEventListener('message', ready); channel.port1.close(); channel.port2.close(); frame.srcdoc = '';
  };
  function failStartup(message) {
    stop();
    onMessage({type:'error',message});
  }
  stop.setVolume = value => {
    if (stopped) return;
    if (!started) volume = value;
    else channel.port1.postMessage({type:'volume',value});
  };
  stop.waitForSaveMessages = () => {
    // No game code runs before the start message.
    if (!canSave || stopped || !started) return Promise.resolve(true);
    if (checkpoint) return checkpoint.promise;
    const id = crypto.randomUUID();
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    checkpoint = {id, resolve, promise, timer:setTimeout(() => finishCheckpoint(false), 1800)};
    try {
      channel.port1.postMessage({type:'save-checkpoint',requestId:id});
    } catch {
      finishCheckpoint(false);
    }
    return promise;
  };
  stop.capture = (auto=false) => new Promise((resolve,reject)=>{
    if(stopped || !started){reject(new Error('ゲームが起動していません。'));return;}
    if(capture?.auto && !auto){
      clearTimeout(capture.timer);
      capture.reject(new Error('手動撮影を優先しました。'));
      capture=null;
    }
    if(capture){reject(new Error('撮影中です。'));return;}
    const id=crypto.randomUUID(),timer=setTimeout(()=>{capture=null;reject(new Error('撮影できませんでした。ゲームを開始してから再試行してください。'));},8000);
    capture={id,timer,resolve,reject,auto};
    try{channel.port1.postMessage({type:'capture',requestId:id,auto});}
    catch(error){clearTimeout(timer);capture=null;reject(error);}
  });
  window.addEventListener('message', ready);
  // Only watch the empty sandbox handshake. Game loading and gameplay can take longer.
  bootstrapTimer = setTimeout(() => failStartup('ゲーム画面が応答しません。「再試行」を押すか、ゲーム一覧に戻ってください。'), 12000);
  try {
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><style>body{margin:0;background:#080c0e;color:white}canvas{image-rendering:pixelated}</style><script>${(helpers + '(' + boot.toString() + ')(' + JSON.stringify(nonce) + ');').replaceAll('</script', '<\\/script')}<\/script>`;
  } catch(error) {
    stop();
    throw error;
  }
  return stop;
}
