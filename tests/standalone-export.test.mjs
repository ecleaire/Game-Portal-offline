import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standaloneExport } from '../offline-html/library.js';

test('identify packaged games without mistaking external Godot builds for standalone games', () => {
  const encode = text => new TextEncoder().encode(text);
  const godot = 'const GODOT_CONFIG = {}; engine.startGame({});';
  assert.equal(standaloneExport(encode(godot)), false);
  assert.equal(standaloneExport(encode("const data={'index.wasm':'H4sI" + 'A'.repeat(600000) + "'};" + godot)), true);
  assert.equal(standaloneExport(encode('const data = await getProjectData(); await scaffolding.loadProject(data);')), true);
  assert.equal(standaloneExport(encode('<iframe src="next.html"></iframe>')), false);
});
test('only skip directory reads for recognized embedded WASM/PCK or TurboWarp project data', () => {
  const bundled = text => standaloneExport(new TextEncoder().encode(text), true);
  const game = "const GODOT_CONFIG = {};engine.startGame({});";
  const data = "const data={'index.wasm':'H4sIAAA','index.pck':'H4sIBBB'};";
  const loader = "const orig=window.fetch.bind(window); new DecompressionStream('gzip');";
  assert.equal(bundled(data+loader+game),true);
  for(const ref of ['<script src="sound.js"></script>', '<img src="images/cover.png">', '<link href="theme.css">', "fetch('level.json')", 'background:url(art.png)']){
    assert.equal(bundled(data+loader+game+ref),false,ref);
  }
  assert.equal(bundled(data+loader+game+'<img src="data:image/png;base64,AAA">'),true);
  assert.equal(bundled(data+game),false);
  assert.equal(bundled(data.replace('index.pck','external.pck')+loader+game),false);
  const scratch = 'const projectData=await getProjectData(); await scaffolding.loadProject(projectData);';
  assert.equal(bundled(scratch),false);
  assert.equal(bundled("const buffer = projectDecodeBuffer; Scaffolding.JSZip.loadAsync(data); findFileInZip('project.json');"+scratch),true);
  assert.equal(bundled('<script src="index.js"></script>'+game),false);
});

test('multipart Godot HTML skips directory reads only for embedded exports',()=>{
  const html='<script type="application/octet-stream" data-embedded="index.wasm">'+
    'A'.repeat(600000)+'</script><script>const embeddedFiles = Object.create(null);'+
    'const GODOT_CONFIG={"fileSizes":{"index.pck":10}};engine.startGame({});</script>';
  const bundled=source=>standaloneExport(new TextEncoder().encode(source),true);
  assert.equal(bundled(html),true);
  assert.equal(bundled('<script src="other.js"></script>'+html),false);
  assert.equal(bundled(html.replace('index.wasm','other.wasm')),false);
});
