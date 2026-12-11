function pdfFrame(nonce) {
  let pdf;
  let pageNumber = 1;
  const pageLabel = document.querySelector('#page');
  const previous = document.querySelector('#back');
  const next = document.querySelector('#forward');
  const canvas = document.querySelector('canvas');
  let busy = false;

  async function showPage() {
    if (!pdf || busy) return;
    busy = true;
    previous.disabled = next.disabled = true;
    try {
      const page = await pdf.getPage(pageNumber);
      const bounds = page.getViewport({scale:1});
      const scale = Math.min(2, 1750 / Math.max(bounds.width, bounds.height));
      const viewport = page.getViewport({scale});
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      // Embedded previews can be below a scrolled dialog's viewport. Rendering
      // without animation frames lets those previews finish before scrolling.
      await page.render({canvas, viewport, annotationMode:0, intent:'print'}).promise;
      pageLabel.textContent = pageNumber + ' / ' + pdf.numPages;
      page.cleanup();
      return true;
    } catch {
      pageLabel.textContent = 'ページを表示できません。ダウンロードして開いてください。';
      return false;
    } finally {
      busy = false;
      previous.disabled = pageNumber <= 1;
      next.disabled = pageNumber >= pdf.numPages;
    }
  }

  previous.onclick = () => { if (!busy && pageNumber > 1) { pageNumber--; void showPage(); } };
  next.onclick = () => { if (!busy && pageNumber < pdf.numPages) { pageNumber++; void showPage(); } };
  addEventListener('message', async function loadPDF(event) {
    if (event.source !== parent || event.data?.type !== 'show-pdf') return;
    removeEventListener('message', loadPDF);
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
      if (!await showPage()) throw new Error('PDF rendering failed');
      parent.postMessage({type:'pdf-frame-rendered',nonce}, '*');
    } catch {
      pageLabel.textContent = 'この環境またはPDFでは表示できません。ダウンロードして開いてください。';
      parent.postMessage({type:'pdf-frame-failed',nonce}, '*');
    }
  });
  parent.postMessage({type:'pdf-frame-ready',nonce}, '*');
}

export async function showPDFInFrame(frame, blob, signal) {
  const bytes = await blob.arrayBuffer();
  signal?.throwIfAborted();
  const runtime = JSON.parse(document.getElementById('pdfRuntime').textContent);
  const decoder = new TextDecoder();
  const main = decoder.decode(player.decodeBase64(runtime.main));
  const worker = decoder.decode(player.decodeBase64(runtime.worker));
  const nonce = crypto.randomUUID();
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
          frame.contentWindow.postMessage({type:'show-pdf',bytes,main,worker}, '*', [bytes]);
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
    '<style>body{margin:0;background:#e7eef1;color:#172029;font:14px system-ui}nav{position:sticky;top:0;display:flex;gap:.6em;align-items:center;padding:.65em;background:#fff}button{min-height:36px}canvas{display:block;max-width:100%;height:auto;margin:auto}</style>' +
    '<nav aria-label="ページ"><button id="back" disabled>前</button><button id="forward" disabled>次</button><span id="page" role="status">読み込み中…</span></nav><canvas></canvas>' +
    '<script>(' + pdfFrame.toString() + ')(' + JSON.stringify(nonce) + ');</' + 'script></html>';
  return rendered;
}
