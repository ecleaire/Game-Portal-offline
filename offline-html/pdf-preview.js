function pdfFrame(nonce) {
  let pdf;
  let pageNumber = 1, pageFraction = 0;
  const pageLabel = document.querySelector('#page');
  const previous = document.querySelector('#back');
  const next = document.querySelector('#forward');
  const pages = document.querySelector('main');
  const nearby = new Set();
  const orientations=new WeakMap();
  let lastOrientation;
  function reportOrientation(sheet){
    const wide=orientations.get(sheet);
    if(wide===undefined || wide===lastOrientation)return;
    lastOrientation=wide;
    parent.postMessage({type:'pdf-orientation',nonce,wide},'*');
  }
  let busy = false;

  async function render(sheet) {
    let page;
    try {
      page = await pdf.getPage(Number(sheet.dataset.number));
      const bounds = page.getViewport({scale:1});
      const scale = Math.min(2, 1750 / Math.max(bounds.width, bounds.height));
      const viewport = page.getViewport({scale});
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      await page.render({canvas, viewport, annotationMode:0, intent:'print'}).promise;
      // When a placeholder above the viewport changes from portrait to
      // landscape (or vice versa), keep the same point on the current page.
      if(viewWidth!==undefined)update();
      const anchor=pages.children[pageNumber-1];
      const above=anchor && Number(sheet.dataset.number)<pageNumber;
      const offset=above ? pageFraction : 0;
      const ratio=viewport.width/viewport.height;
      if(Math.abs(Math.max(ratio,1/ratio)-Math.SQRT2)<0.02){
        sheet.style.maxWidth='min(1750px, calc(99.8cqh * '+ratio+'))';
      }else sheet.style.maxWidth='';
      orientations.set(sheet,ratio>1);
      if(sheet===anchor && viewWidth!==undefined)reportOrientation(sheet);
      sheet.style.aspectRatio = canvas.width + ' / ' + canvas.height;
      if (nearby.has(sheet)) sheet.replaceChildren(canvas);
      if(above){
        pages.scrollTop=anchor.offsetTop+offset*anchor.offsetHeight;
        lastScrollTop=pages.scrollTop;
      }
    } finally {
      page?.cleanup();
    }
  }

  function showPageRetry(sheet) {
    if(!nearby.has(sheet))return;
    const retry=document.createElement('button');
    retry.type='button';
    retry.textContent=sheet.dataset.number+'ページ目を再読み込み';
    retry.onclick=()=>{
      if(document.activeElement===retry)pages.focus({preventScroll:true});
      sheet.replaceChildren();
      void fill();
    };
    sheet.replaceChildren('このページを表示できません。',retry);
  }

  async function fill() {
    if (busy) return;
    busy = true;
    try {
      while (true) {
        const sheet = [...nearby].filter(el=>!el.firstChild)
          .sort((a,b)=>Math.abs(a.dataset.number-pageNumber)-Math.abs(b.dataset.number-pageNumber))[0];
        if (!sheet) break;
        try { await render(sheet); }
        catch { showPageRetry(sheet); }
      }
    } finally { busy = false; }
  }

  let viewWidth, viewHeight, lastScrollTop;
  function update() {
    // Scroll and intersection notifications can precede the iframe resize event.
    // Reanchor before inferring a page from offsets in the new layout.
    const width=pages.clientWidth, height=pages.clientHeight;
    if (!width || !height) return;
    if (width!==viewWidth || height!==viewHeight) {
      // Keep a newer scroll made before resize delivery, except for end clamping.
      const clamped=pages.scrollTop < lastScrollTop && pages.scrollTop+height>=pages.scrollHeight-1;
      if (viewWidth!==undefined && (Math.abs(pages.scrollTop-lastScrollTop)<2 || clamped || pages.scrollTop===0)) {
        const anchor=pages.children[pageNumber-1];
        pages.scrollTop=anchor.offsetTop+pageFraction*anchor.offsetHeight;
      }
      viewWidth=width;
      viewHeight=height;
    }
    lastScrollTop=pages.scrollTop;
    const point = pages.scrollTop + 2;
    let lo = 0, hi = pages.children.length;
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (pages.children[mid].offsetTop <= point) lo = mid;
      else hi = mid;
    }
    const current = pages.children[lo];
    reportOrientation(current);
    const fraction = Math.min(1,Math.max(0,pages.scrollTop-current.offsetTop)/Math.max(1,current.offsetHeight));
    if(pageNumber!==lo+1 || pageFraction!==fraction){
      pageNumber=lo+1;
      pageFraction=fraction;
      parent.postMessage({type:'pdf-page',nonce,page:pageNumber,fraction},'*');
    }
    pageLabel.textContent = pageNumber + ' / ' + pdf.numPages;
    // Keep keyboard scrolling in the document when a boundary disables the focused button.
    if ((pageNumber === 1 && document.activeElement === previous) ||
        (pageNumber === pdf.numPages && document.activeElement === next)) {
      pages.focus({preventScroll:true});
    }
    previous.disabled = pageNumber === 1;
    next.disabled = pageNumber === pdf.numPages;
  }

  async function startPages(initialPage, initialFraction) {
    const first = document.createElement('section');
    first.dataset.number = '1';
    pages.append(first);
    nearby.add(first);
    // Keep later pages navigable even if page one cannot be painted.
    first.style.aspectRatio='1 / 1.414';
    try{await render(first);}catch{showPageRetry(first);}
    const observer = new IntersectionObserver(entries=>{
      for (const {target,isIntersecting} of entries) {
        if (isIntersecting) nearby.add(target);
        else {
          nearby.delete(target);
          if (target.contains(document.activeElement)) pages.focus({preventScroll:true});
          target.replaceChildren();
        }
      }
      update();
      void fill();
    }, {root:pages, rootMargin:'400px 0px'});

    const fragment = document.createDocumentFragment();
    for (let i=2; i<=pdf.numPages; i++) {
      const sheet = first.cloneNode(false);
      sheet.dataset.number = String(i);
      fragment.append(sheet);

    }
    pages.append(fragment);
    if(Number.isInteger(initialPage) && initialPage>=1 && initialPage<=pdf.numPages){
      const target=pages.children[initialPage-1];
      if(target!==first){
        nearby.add(target);
        try{await render(target);}catch{showPageRetry(target);}
      }
      pages.scrollTop=target.offsetTop+(initialFraction||0)*target.offsetHeight;
    }
    for(const sheet of pages.children)observer.observe(sheet);
    pages.onscroll = update;
    function turnPage(delta) {
      // Finish any pending resize before moving. A late reanchor must not undo the click.
      update();
      const target=pages.children[pageNumber-1+delta];
      if(!target)return;
      const nextNumber=Number(target.dataset.number);
      pages.scrollTop=target.offsetTop;
      update();
      if(pageNumber!==nextNumber){
        // A frame may be between sizes while its guide opens.
        requestAnimationFrame(()=>{pages.scrollTop=target.offsetTop;update();});
      }
    }
    previous.onclick=()=>turnPage(-1);
    next.onclick=()=>turnPage(1);
    window.onresize = update;
    if(typeof ResizeObserver==='function')new ResizeObserver(update).observe(pages);
    update();
  }

  addEventListener('message', async function loadPDF(event) {
    if (event.source !== parent || event.data?.type !== 'show-pdf') return;
    removeEventListener('message', loadPDF);
    // Keyboard events in the sandboxed PDF never bubble to the launcher.
    if(event.data.playControls)addEventListener('keydown',key=>{
      if(!key.isTrusted||key.isComposing)return;
      const fullscreen=key.altKey&&!key.ctrlKey&&!key.metaKey&&!key.shiftKey&&key.key==='Enter';
      const list=key.code === 'KeyL' && !key.isComposing &&
      (key.altKey ? !key.ctrlKey && !key.metaKey && !key.shiftKey : key.shiftKey && (key.ctrlKey || key.metaKey));
      if(!fullscreen&&!list)return;
      key.preventDefault();
      if(!key.repeat)parent.postMessage({type:'pdf-control',nonce,action:fullscreen?'fullscreen':'list'},'*');
    });
    const main = URL.createObjectURL(new Blob([event.data.main],{type:'text/javascript'}));
    const worker = URL.createObjectURL(new Blob([event.data.worker],{type:'text/javascript'}));
    try {
      pageLabel.textContent = 'PDF描画を準備しています…';
      const api = await import(main);
      pageLabel.textContent = 'PDFの解析を準備しています…';
      const {WorkerMessageHandler} = await import(worker);
      const channel = new MessageChannel();
      channel.port1.start();
      channel.port2.start();
      WorkerMessageHandler.initializeFromPort(channel.port2);
      const parser = api.PDFWorker.create({port:channel.port1});
      pageLabel.textContent = 'PDFを解析しています…';
      pdf = await api.getDocument({
        data:new Uint8Array(event.data.bytes), worker:parser,
        isEvalSupported:false, useWasm:false, enableXfa:false,
        useSystemFonts:true, maxImageSize:16000000,
      }).promise;
      pageLabel.textContent = 'PDFを描画しています…';
      await startPages(event.data.page,event.data.fraction);
      parent.postMessage({type:'pdf-frame-rendered',nonce}, '*');
    } catch {
      pageLabel.textContent = 'この環境またはPDFでは表示できません。ダウンロードして開いてください。';
      parent.postMessage({type:'pdf-frame-failed',nonce}, '*');
    }
  });
  parent.postMessage({type:'pdf-frame-ready',nonce}, '*');
}

export async function showPDFInFrame(frame, blob, signal, position) {
  const bytes = await blob.arrayBuffer();
  signal?.throwIfAborted();
  const runtime = JSON.parse(document.getElementById('pdfRuntime').textContent);
  const decoder = new TextDecoder();
  const main = decoder.decode(player.decodeBase64(runtime.main));
  const worker = decoder.decode(player.decodeBase64(runtime.worker));
  const nonce = crypto.randomUUID();
  if(position && !position.lifetime.aborted){
    const remember=event=>{
      const data=event.data;
      if(event.source!==frame.contentWindow||data?.nonce!==nonce)return;
      if(data.type==='pdf-orientation')position.onOrientation?.(data.wide);
      if(data.type==='pdf-control'&&document.activeElement===frame)position.onControl?.(data.action);
      if(data.type==='pdf-page' &&
          Number.isSafeInteger(data.page) && data.page>0 && Number.isFinite(data.fraction) &&
          data.fraction>=0 && data.fraction<=1)position.onPage({page:data.page,fraction:data.fraction});
    };
    window.addEventListener('message',remember);
    position.lifetime.addEventListener('abort',()=>window.removeEventListener('message',remember),{once:true});
  }
  const rendered = new Promise((resolve, reject) => {
    let sent = false;
    function finish(done, value) {
      window.removeEventListener('message', receive);
      signal?.removeEventListener('abort', abort);
      done(value);
    }
    const abort = () => finish(reject, signal.reason);
    function receive(event) {
      if (event.source !== frame.contentWindow || event.data?.nonce !== nonce) return;
      if (event.data.type === 'pdf-frame-ready' && !sent) {
        sent = true;
        try {
          frame.contentWindow.postMessage({type:'show-pdf',bytes,main,worker,playControls:!!position?.onControl,page:position?.page,fraction:position?.fraction}, '*', [bytes]);
        } catch (error) {
          finish(reject, error);
        }
      } else if (sent && event.data.type === 'pdf-frame-rendered') {
        finish(resolve);
      } else if (sent && event.data.type === 'pdf-frame-failed') {
        finish(reject, new Error('PDFを表示できませんでした。添付一覧のダウンロードから開いてください。'));
      }
    }
    if (signal?.aborted) return abort();
    window.addEventListener('message', receive);
    signal?.addEventListener('abort', abort, {once:true});
  });
  frame.srcdoc = '<!doctype html><html lang="ja"><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; script-src &apos;unsafe-inline&apos; blob:; worker-src blob:; style-src &apos;unsafe-inline&apos;; img-src blob: data:; font-src blob: data:">' +
    '<style>body{margin:0;height:100vh;display:flex;flex-direction:column;background:#e7eef1;color:#172029;font:14px system-ui}nav{display:flex;gap:.6em;align-items:center;padding:.65em;background:#fff}button{min-height:36px}main{container-type:size;position:relative;overflow-anchor:none;flex:1;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain}section{width:100%;max-width:1750px;min-width:0;margin:0 auto 10px}section:last-child{min-height:100%;margin-bottom:0}canvas{display:block;width:100%}</style>' +
    '<nav aria-label="ページ"><button id="back" disabled>前</button><button id="forward" disabled>次</button><span id="page" role="status">読み込み中…</span></nav><main tabindex="0" aria-label="PDF資料"></main>' +
    '<script>(' + pdfFrame.toString() + ')(' + JSON.stringify(nonce) + ');</' + 'script></html>';
  return rendered;
}
