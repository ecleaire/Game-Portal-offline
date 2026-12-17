// A private ZIP is unpacked in the owner's browser. Supabase Edge Functions
// deliberately serve HTML as text/plain, so they cannot host the preview.
const MAX_ZIP = 50 * 1024 * 1024;
const MAX_UNPACKED = 200 * 1024 * 1024;
const MAX_ENTRIES = 500;
const decoder = new TextDecoder();
const mimeTypes = { html: 'text/html', htm: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css',
  wasm: 'application/wasm', pck: 'application/octet-stream', json: 'application/json', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', gif: 'image/gif', mp3: 'audio/mpeg', ogg: 'audio/ogg',
  wav: 'audio/wav', mp4: 'video/mp4', woff: 'font/woff', woff2: 'font/woff2' };
const mime = name => mimeTypes[name.split('.').pop().toLowerCase()] ?? 'application/octet-stream';

function archiveMetadata(name) {
  return name.split('/').some(part => part === '__MACOSX' || part === '.DS_Store' || part.startsWith('._'));
}
// A Web export may use any HTML basename and common wrapper folders.
// Keep that basename intact: Godot expects the matching .js/.wasm/.pck names.
export function webArchiveLayout(names) {
  let paths = names.filter(name => !name.endsWith('/') && !archiveMetadata(name)), root = '', depth = 0;
  while(paths.length && paths.every(name => name.includes('/') && name.startsWith(paths[0].split('/')[0] + '/'))){
    // Posted folders live one level below the library's eight-level scan limit.
    if(++depth>7)return null;
    const prefix=paths[0].split('/')[0]+'/';root+=prefix;paths=paths.map(name=>name.slice(prefix.length));
  }
  const html = paths.filter(name => !name.includes('/') && /\.html?$/i.test(name));
  const entry = html.find(name => /^index\.html?$/i.test(name)) ?? (html.length === 1 ? html[0] : null);
  return entry ? { root, entry } : null;
}

// Match the declared comment extent before accepting a signature. Some ZIP
// writers append padding, so retain a bounded fallback for those archives.
function zipEnd(view, base=0, allowPadding=true) {
  let padded=-1;
  for(let at=view.byteLength-22; at>=Math.max(0,view.byteLength-65557); at--){
    if(view.getUint32(at,true)!==0x06054b50)continue;
    const limit=at+22+view.getUint16(at+20,true);
    const directoryEnd=view.getUint32(at+16,true)+view.getUint32(at+12,true);
    if(limit>view.byteLength || directoryEnd>base+at)continue;
    if(limit===view.byteLength && directoryEnd===base+at)return at;
    if(padded<0)padded=at;
  }
  return allowPadding ? padded : -1;
}

// Validate the Web export before creating a database submission.
export async function checkWebGameZip(file) {
  if (!file || !/\.zip$/i.test(file.name) || file.size < 22 || file.size > MAX_ZIP) throw new Error('invalid_upload');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const u16 = at => view.getUint16(at, true);
  const u32 = at => view.getUint32(at, true);
  const end=zipEnd(view);
  if (end < 0 || u16(end + 4) || u16(end + 6)) throw new Error('invalid_upload');
  const count = u16(end + 10), size = u32(end + 12), start = u32(end + 16);
  if (!count || count > MAX_ENTRIES || start + size > end) throw new Error('invalid_upload');
  let at = start; const names = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) throw new Error('invalid_upload');
    const nameLength = u16(at + 28), extraLength = u16(at + 30), commentLength = u16(at + 32);
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > end) throw new Error('invalid_upload');
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').includes('..') || name.includes(':')) throw new Error('invalid_upload');
    names.push(name);
    at = next;
  }
  if (at !== start + size) throw new Error('invalid_upload');
  if (!webArchiveLayout(names)) throw new Error('web_export_required');
}

async function inflate(raw, expected,signal) {
  signal?.throwIfAborted();
  if (typeof DecompressionStream !== 'function') throw new Error('preview_unsupported');
  const reader = (raw instanceof Blob ? raw : new Blob([raw])).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const abort=()=>{void reader.cancel(signal.reason).catch(()=>{});};
  if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  const result = new Uint8Array(expected); let size = 0;
  try {
    while (true) {
      signal?.throwIfAborted();const { value, done } = await reader.read();signal?.throwIfAborted();if (done) break;
      if (size + value.length > expected || size + value.length > MAX_UNPACKED) throw new Error('invalid_preview');
      result.set(value,size);size += value.length;
    }
  } catch(error){void reader.cancel(error).catch(()=>{});throw error;} finally { signal?.removeEventListener('abort',abort);reader.releaseLock(); }
  if (size !== expected) throw new Error('invalid_preview');
  return result;
}

async function inflateAsset(raw, expected, type, signal, onChunk) {
  signal?.throwIfAborted();
  if (typeof DecompressionStream !== 'function') throw new Error('preview_unsupported');
  let size = 0;
  const checked = new TransformStream({
    transform(chunk, controller) {
      size += chunk.length;
      if (size > expected) throw new Error('invalid_preview');
      onChunk?.(chunk.length);
      controller.enqueue(chunk);
    },
    flush() { if (size !== expected) throw new Error('invalid_preview'); }
  });
  const stream = raw.stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(checked, { signal });
  const blob = await new Response(stream, { headers: { 'Content-Type': type } }).blob();
  signal?.throwIfAborted();
  return blob;
}

// One immutable engine and one small compressed game pack per launcher. Hash the actual compressed bytes,
// never the filename, modification time or the ZIP's untrusted CRC. Submission
// checks always inflate from scratch. Save data is never part of the cache.
const playbackCache=new Map();
async function playbackAsset(raw, expected, signal, onChunk, type) {
  const lastEngine=playbackCache.get(type);
  if(typeof DecompressionStream!=='function')throw new Error('preview_unsupported');
  if (expected>48*1024*1024 || raw.size>12*1024*1024 || !globalThis.crypto?.subtle)
    return inflateAsset(raw,expected,type,signal,onChunk);
  signal.throwIfAborted();
  const packed=await raw.arrayBuffer();
  signal.throwIfAborted();
  let digest;
  try { digest=await crypto.subtle.digest('SHA-256',packed); }
  catch { return inflateAsset(raw,expected,type,signal,onChunk); }
  signal.throwIfAborted();
  const key=Array.from(new Uint8Array(digest)).join('.');
  if (lastEngine?.key===key) {
    if(lastEngine.blob.size!==expected)throw new Error('invalid_preview');
    const blob=lastEngine.blob;
    onChunk?.(expected);
    return blob;
  }
  playbackCache.delete(type);
  // The engine is already in memory. Feed bounded slices to the decoder
  // without a second packed Blob or a Response round trip for every chunk.
  let offset=0;
  const input=new ReadableStream({
    pull(controller){
      if(offset===packed.byteLength){controller.close();return;}
      const length=Math.min(64*1024,packed.byteLength-offset);
      controller.enqueue(new Uint8Array(packed,offset,length));
      offset+=length;
    }
  });
  const reader=input.pipeThrough(new DecompressionStream('deflate-raw'),{signal}).getReader();
  const parts=[],chunks=[];
  let size=0,batch=0;
  try {
    while(true){
      const {value,done}=await reader.read();
      signal.throwIfAborted();
      if(done)break;
      size+=value.byteLength;
      if(size>expected)throw new Error('invalid_preview');
      chunks.push(value);
      batch+=value.byteLength;
      if(batch>=2*1024*1024){
        parts.push(new Blob(chunks));
        chunks.length=0;
        onChunk?.(batch);
        signal.throwIfAborted();
        batch=0;
      }
    }
    if(size!==expected)throw new Error('invalid_preview');
    if(batch)onChunk?.(batch);
    signal.throwIfAborted();
  } catch(error){
    void reader.cancel(error).catch(()=>{});
    throw error;
  } finally {reader.releaseLock();}
  const blob=new Blob([...parts,...chunks],{type});
  signal.throwIfAborted();
  playbackCache.set(type,{key,blob});
  return blob;
}

// Selection snapshots are immutable. Remember only that validation completed,
// never the expanded files, and never identify an archive by name or date.
const verifiedArchives = new WeakSet();
export function isVerifiedArchive(file) { return verifiedArchives.has(file); }

export async function unpackPrivateZip(buffer, onProgress = () => {}, {signal,concurrency=4,fileBacked=false,onBytes,playback=false} = {}) {
  signal?.throwIfAborted();
  const invalid = (code,userMessage) => Object.assign(new Error('invalid_preview'),{code,userMessage});
  const archive = buffer instanceof Blob ? buffer : null;
  // Offline file-backed playback reads archive ranges; in-memory previews keep their smaller cap.
  const archiveLimit = fileBacked && archive ? 0x7fffffff : MAX_ZIP;
  if (archive && (archive.size > archiveLimit || archive.size < 22)) throw new Error('invalid_preview');
  const ranged = fileBacked && archive && archive.size >= 1024 * 1024;
  const data = ranged ? null : new Uint8Array(archive ? await archive.arrayBuffer() : buffer);
  signal?.throwIfAborted();
  const length = archive ? archive.size : data.length;
  if (length > archiveLimit || length < 22) throw new Error('invalid_preview');
  const fullTailStart=ranged ? Math.max(0,length-65557) : 0;
  let tailStart=ranged && playback ? Math.max(0,length-4096) : fullTailStart;
  let tail=data || new Uint8Array(await archive.slice(tailStart).arrayBuffer());
  signal?.throwIfAborted();
  let view=new DataView(tail.buffer,tail.byteOffset,tail.byteLength);
  // A comment can contain a signature inside the short playback tail.
  // Only accept a padded candidate after searching the entire comment range.
  let end=zipEnd(view,tailStart,tailStart===fullTailStart);
  if(end<0 && tailStart>fullTailStart){
    const prefix=new Uint8Array(await archive.slice(fullTailStart,tailStart).arrayBuffer());
    signal?.throwIfAborted();
    const complete=new Uint8Array(prefix.length+tail.length);
    complete.set(prefix);complete.set(tail,prefix.length);
    tailStart=fullTailStart;tail=complete;view=new DataView(tail.buffer);
    end=zipEnd(view,tailStart);
  }
  const u16 = at => view.getUint16(at, true);
  const u32 = at => view.getUint32(at, true);
  if (end < 0) throw invalid('ZIP_INCOMPLETE','ZIPの末尾が見つかりません。コピー完了を確認し、元ファイルからZIPを作り直してください。');
  const count = u16(end + 10), centralSize = u32(end + 12), centralOffset = u32(end + 16);
  if (count > MAX_ENTRIES) throw invalid('ZIP_ENTRY_LIMIT','ZIPの項目数が500件を超えています。不要な素材やフォルダーを整理してください。');
  if (centralSize > count * (46 + 3 * 65535) || centralOffset + centralSize > end+tailStart) throw new Error('invalid_preview');
  const directory = centralOffset>=tailStart ? tail.subarray(centralOffset-tailStart,centralOffset-tailStart+centralSize)
    : new Uint8Array(await archive.slice(centralOffset,centralOffset+centralSize).arrayBuffer());
  signal?.throwIfAborted();
  view = new DataView(directory.buffer,directory.byteOffset,directory.byteLength);
  const entries = []; const names = new Set(); let at = 0, total = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > directory.length || u32(at) !== 0x02014b50) throw new Error('invalid_preview');
    const flags = u16(at + 8), method = u16(at + 10), packed = u32(at + 20), size = u32(at + 24);
    const nameLength = u16(at + 28), extraLength = u16(at + 30), commentLength = u16(at + 32), local = u32(at + 42);
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (flags & 1) throw invalid('ZIP_ENCRYPTED','パスワード付きZIPです。暗号化を解除して圧縮してください。');
    if (![0,8].includes(method)) throw invalid('ZIP_METHOD','ZIPの圧縮方式に対応していません。圧縮なし、またはDeflateで作り直してください。');
    if (next > directory.length) throw new Error('invalid_preview');
    const name = decoder.decode(directory.subarray(at + 46, at + 46 + nameLength));
    at = next;
    if (name.endsWith('/')) continue;
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').includes('..') || name.includes(':') || names.has(name)) throw new Error('invalid_preview');
    names.add(name);
    total += size;
    // File-backed assets stream to Blobs. Bound extreme expansion and text allocations.
    const budget = fileBacked && archive ? Math.max(MAX_UNPACKED, Math.min(0xffffffff, length * 100)) : MAX_UNPACKED;
    if (total > budget || (size > MAX_UNPACKED && /\.(html?|css)$/i.test(name))) throw invalid('ZIP_EXPANDED_LIMIT','ZIPの展開量が安全に処理できる範囲を超えました。展開したフォルダーから開いてください。');
    if (local + 30 > centralOffset) throw new Error('invalid_preview');
    if (method === 0 && packed !== size) throw new Error('invalid_preview');
    entries.push({ name, method, size, local, packed });
  }
  // Read nearby local headers together, preserving directory order for playback.
  const physical = ranged ? [...entries].sort((a,b)=>a.local-b.local) : entries;
  // Reuse small payloads only within this playback, with a fixed copy budget.
  let reuseBudget = playback && ranged ? 512 * 1024 : 0;
  for(let i=0;i<physical.length;){
    const first=physical[i].local;
    let start=first, endIndex=i+1, bytes;
    if(first>=tailStart){
      start=tailStart;bytes=tail;endIndex=physical.length;
    }else{
      if(reuseBudget || physical.length>=8){
        while(endIndex<physical.length && physical[endIndex].local<tailStart &&
          physical[endIndex].local+30-first<=16384)endIndex++;
      }
      bytes=new Uint8Array(await archive.slice(first,physical[endIndex-1].local+30).arrayBuffer());
      signal?.throwIfAborted();
    }
    const headers=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(;i<endIndex;i++){
      const entry=physical[i], offset=entry.local-start;
      if(headers.getUint32(offset,true)!==0x04034b50)throw new Error('invalid_preview');
      entry.start=entry.local+30+headers.getUint16(offset+26,true)+headers.getUint16(offset+28,true);
      if(entry.start+entry.packed>centralOffset)throw new Error('invalid_preview');
      // Header batches and the ZIP tail can contain complete HTML/CSS files.
      // Keep only their payloads so transferring text never retains a whole batch.
      if(ranged && entry.method===0 && /\.(?:html?|css)$/i.test(entry.name) &&
        entry.start>=start && entry.start+entry.packed<=start+bytes.length){
        entry.textBytes=bytes.slice(entry.start-start,entry.start-start+entry.packed);
      } else if (reuseBudget && entry.packed <= reuseBudget && entry.size < 1024*1024 &&
                 entry.start >= start && entry.start+entry.packed <= start+bytes.length) {
        entry.payload=new Blob([bytes.subarray(entry.start-start,entry.start-start+entry.packed)],{type:mime(entry.name)});
        reuseBudget-=entry.packed;
      }
    }
  }
  const layout = webArchiveLayout(entries.map(entry => entry.name));
  if (!layout) throw new Error('web_export_required');
  // macOS companion files are never served. During play, keep directory and
  // size checks but avoid inflating payloads that would be discarded.
  if (playback && fileBacked && archive) {
    const playable=entries.filter(entry=>!archiveMetadata(entry.name));
    entries.length=0;
    entries.push(...playable);
    total=entries.reduce((sum,entry)=>sum+entry.size,0);
  }
  // Validate the entire directory and size budget before starting any work.
  // Bound concurrent inflation so large exports do not open hundreds of streams.
  const contents = new Array(entries.length); let cursor = 0, completed = 0,failure;
  onProgress(0,entries.length);
  let processedBytes = 0;
  function advance(amount) {
    if (signal?.aborted || failure) return;
    processedBytes += amount;
    onBytes?.(processedBytes,total,completed,entries.length);
  }
  advance(0);
  const desired=Number.isInteger(concurrency)?Math.max(1,Math.min(4,concurrency)):4;
  // Avoid simultaneous large inflation streams on memory-constrained PCs.
  const heavy = fileBacked && entries.filter(e=>e.method===8 && e.size>=16*1024*1024).length>1;
  const memoryBound = fileBacked && desired <= 2 && entries.some(entry => entry.method === 8 && entry.size >= 32 * 1024 * 1024);
  const workers = memoryBound ? 1 : heavy ? Math.min(desired, desired<=2 ? 1 : 2) : desired;
  // Start expensive inflations first without changing the resulting file order.
  const queue=entries.map((_,i)=>i);
  if(playback && fileBacked && workers>1)
    queue.sort((a,b)=>(entries[b].method===8?entries[b].size:0)-(entries[a].method===8?entries[a].size:0));
  const expansion = new AbortController();
  const abortExpansion = () => expansion.abort(signal.reason);
  if (signal?.aborted) abortExpansion();
  else signal?.addEventListener('abort', abortExpansion, {once:true});
  try { await Promise.all(Array.from({ length: Math.min(workers, entries.length) }, async () => {
    while (!expansion.signal.aborted && cursor < entries.length) {
      const index = queue[cursor++], entry = entries[index];
      const backed = fileBacked && archive;
      const asset = backed && !/\.(?:html?|css)$/i.test(entry.name);
      const raw = entry.payload ?? (backed ? archive.slice(entry.start, entry.start + entry.packed, mime(entry.name)) : data.subarray(entry.start, entry.start + entry.packed));
      try {
        if (entry.textBytes) contents[index] = entry.textBytes;
        else if (entry.method === 0) contents[index] = asset ? raw : ranged ? new Uint8Array(await raw.arrayBuffer()) : backed ? data.slice(entry.start, entry.start + entry.packed) : raw;
        else if (asset && playback && entry.size >= 1024 * 1024 && (mime(entry.name)==='application/wasm'||
          (desired>2 && /\.pck$/i.test(entry.name) && entry.size<=16*1024*1024 && raw.size<=4*1024*1024)))
          contents[index] = await playbackAsset(raw, entry.size, expansion.signal, onBytes && advance, mime(entry.name));
        else if (asset && entry.size >= 1024 * 1024) contents[index] = await inflateAsset(raw, entry.size, mime(entry.name), expansion.signal, onBytes && advance);
        else contents[index] = await inflate(raw, entry.size, expansion.signal);
        expansion.signal.throwIfAborted();onProgress(++completed,entries.length);
        expansion.signal.throwIfAborted();
        if (onBytes) advance(asset && entry.method===8 && entry.size>=1024*1024 ? 0 : entry.size);
      } catch(error){failure??=error;expansion.abort(error);}
    }
  })); } finally { signal?.removeEventListener('abort',abortExpansion); }
  signal?.throwIfAborted();if(failure)throw failure;
  const normalized = new Map(entries.flatMap((entry, index) => archiveMetadata(entry.name) ? [] : [[entry.name.slice(layout.root.length), contents[index]]]));
  normalized.set('index.html', normalized.get(layout.entry));
  if (fileBacked && archive && !playback) verifiedArchives.add(archive);
  return normalized;
}

function dataUrl(bytes, type) {
  const parts = [];
  for (let at = 0; at < bytes.length; at += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(at, at + 0x8000)));
  return `data:${type};base64,${btoa(parts.join(''))}`;
}

export function privatePreviewDocument(files, resourceUrl = dataUrl, readyScript = '', deferAssets = false) {
  const resource = new Map();
  const pending = new Map();
  const lookup = name => {
    if (pending.has(name)) {
      const url = resourceUrl(pending.get(name), mime(name));
      resource.set(name, url);
      pending.delete(name);
    }
    return resource.get(name);
  };
  for (const [name, bytes] of files) {
    if (/\.css$/i.test(name) || name === 'index.html') continue;
    if (deferAssets) pending.set(name, bytes);
    else resource.set(name, resourceUrl(bytes, mime(name)));
  }
  const local = (value, base = '') => {
    if (!value || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(value)) return null;
    const path = `${base}${value.split(/[?#]/)[0]}`;
    const parts = [];
    for (const part of path.split('/')) {
      if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part);
    }
    const name=parts.join('/');
    if(files.has(name))return name;
    try{const decoded=decodeURIComponent(name);return files.has(decoded)?decoded:name;}catch{return name;}
  };
  for (const [name, bytes] of files) if (/\.css$/i.test(name)) {
    const base = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '';
    const css = decoder.decode(bytes).replace(/url\(\s*(['"]?)([^)'"\s]+)\1\s*\)/gi,
      (match, _quote, value) => lookup(local(value, base)) ? `url("${lookup(local(value, base))}")` : match);
    resource.set(name, resourceUrl(new TextEncoder().encode(css), 'text/css'));
  }
  const doc = new DOMParser().parseFromString(decoder.decode(files.get('index.html')), 'text/html');
  doc.querySelectorAll('meta[http-equiv="Content-Security-Policy"],base').forEach(node => node.remove());
  for (const node of doc.querySelectorAll('[src],[href],[poster],[data]')) {
    for (const attr of ['src', 'href', 'poster', 'data']) {
      const value = node.getAttribute(attr), replacement = lookup(local(value));
      if (replacement) node.setAttribute(attr, replacement);
    }
  }
  const csp = doc.createElement('meta'); csp.httpEquiv = 'Content-Security-Policy';
  csp.content = "default-src 'none'; script-src 'unsafe-inline' data: blob: 'wasm-unsafe-eval'; connect-src data: blob:; img-src data: blob:; style-src 'unsafe-inline' data: blob:; font-src data: blob:; media-src data: blob:; worker-src blob:";
  const shim = doc.createElement('script');
  // Both fetch and legacy XMLHttpRequest resolve only bundled game resources.
  // Keep native XHR events, response types and abort behavior after URL mapping.
  if (deferAssets) window.offlineAssetUrl = lookup;
  const manifest = deferAssets ? null : JSON.stringify(Object.fromEntries(resource)).replaceAll('<', '\\u003c');
  shim.textContent = `const portalFiles=${manifest}; const portalLookup=${deferAssets ? 'window.offlineAssetUrl' : '(path=>Object.hasOwn(portalFiles,path)?portalFiles[path]:null)'}; const portalFetch=window.fetch.bind(window); const portalResource=input=>{const raw=typeof input==='string'?input:input instanceof URL?input.href:input.url; if(/^(data:|blob:)/.test(raw))return raw; try{const base=new URL(document.baseURI),url=new URL(raw,base); if(url.origin!==base.origin)return null; const directory=base.pathname.endsWith('/')?base.pathname:base.pathname.slice(0,base.pathname.lastIndexOf('/')+1); let path=url.pathname; path=path.startsWith(directory)?path.slice(directory.length):path.replace(/^\\/+/, ''); const rawPath=path;try{path=decodeURIComponent(path);}catch{} return portalLookup(path)||portalLookup(rawPath)||null;}catch{return null;}}; window.fetch=(input,init)=>{const resource=portalResource(input); return resource?portalFetch(resource,init):Promise.reject(new TypeError('ゲームのファイルが見つかりません：'+String(typeof input==='string'?input:input instanceof URL?input.href:input?.url||input).slice(0,300)));}; const portalOpen=XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open=function(method,url,...options){const resource=portalResource(String(url));if(!resource)throw new DOMException('ゲームのファイルが見つかりません：'+String(url).slice(0,300),'NetworkError');return portalOpen.call(this,method,resource,...options);}; if(typeof Worklet!=='undefined'){const addModule=Worklet.prototype.addModule; Worklet.prototype.addModule=function(input,options){const resource=portalResource(input);return resource?addModule.call(this,resource,options):Promise.reject(new TypeError('ゲームのファイルが見つかりません：'+String(typeof input==='string'?input:input instanceof URL?input.href:input?.url||input).slice(0,300)));};}`;
  doc.head.prepend(csp, shim);
  shim.textContent += readyScript;
  return '<!doctype html>\n' + doc.documentElement.outerHTML;
}

// Transfer bytes into the opaque sandbox and create its Blob URLs there.
// Parent-origin Blob URLs cannot safely be fetched from an opaque game frame.
// No credentials, parent DOM access, or external network access are provided.
export function mountPrivatePreview(frame, files, shellUrl) {
  const permissions = new Set((frame.getAttribute('sandbox') ?? '').split(/\s+/).filter(Boolean));
  if (!permissions.has('allow-scripts') || [...permissions].some(value => !['allow-scripts','allow-pointer-lock'].includes(value))) throw new Error('invalid_preview');
  // Mouse capture enables FPS/3D camera controls without granting same-origin,
  // navigation, popups, downloads, or access to the portal's credentials.
  frame.setAttribute('sandbox', 'allow-scripts allow-pointer-lock');
  const channel = new MessageChannel();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('preview_timeout')), 90000);
    function finish(error) {
      clearTimeout(timeout); channel.port1.close(); channel.port2.close();
      error ? reject(error) : resolve();
    }
    channel.port1.onmessage = event => {
      if (event.data === 'ready') finish();
      else if (event.data === 'error') finish(new Error('invalid_preview'));
    };
    const sendResources = () => {
      // All views of a stored ZIP share a buffer. Transfer each buffer once.
      const buffers = [...new Set([...files.values()].map(bytes => bytes.buffer))];
      frame.contentWindow.postMessage({ type: 'portal-resources', files }, '*', [channel.port2, ...buffers]);
    };
    const script = `const decoder=new TextDecoder();const mimeTypes=${JSON.stringify(mimeTypes)};
      const mime=${mime.toString()};const privatePreviewDocument=${privatePreviewDocument.toString()};
      window.addEventListener('message',event=>{
        if(event.source!==parent||event.data?.type!=='portal-resources'||!event.ports[0])return;
        const port=event.ports[0];
        try{
          window.__portalReady=()=>{port.postMessage('ready');port.close();delete window.__portalReady;};
          const html=privatePreviewDocument(event.data.files,(bytes,type)=>URL.createObjectURL(new Blob([bytes],{type})),
            ";window.addEventListener('load',()=>window.__portalReady?.(),{once:true});");
          document.open();document.write(html);document.close();
        }catch{port.postMessage('error');port.close();}
      },{once:true});`;
    const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' data: blob: 'wasm-unsafe-eval'; connect-src data: blob:; img-src data: blob:; style-src 'unsafe-inline' data: blob:; font-src data: blob:; media-src data: blob:; worker-src blob:"><script>${script.replaceAll('</script', '<\\/script')}<\/script>`;
    if (shellUrl) {
      frame.addEventListener('load', () => {
        frame.addEventListener('load', sendResources, { once: true });
        frame.contentWindow.postMessage({ type: 'portal-bootstrap', html }, '*');
      }, { once: true });
      frame.src = shellUrl;
    } else {
      frame.addEventListener('load', sendResources, { once: true });
      frame.srcdoc = html;
    }
  });
}
