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
