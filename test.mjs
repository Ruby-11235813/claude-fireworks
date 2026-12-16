// 用法：node test.mjs <port>。會清空那個 port 的資料，請另開一份：
// npx wrangler dev --port 8799 --persist-to /tmp/fw（先用同樣的 --persist-to 跑 schema.sql）
import assert from 'node:assert/strict';
assert(process.argv[2], '要給 port');
const B = `http://localhost:${process.argv[2]}/api/`, K = { 'x-admin': 'local-test-key' }, id = () => ({ 'x-me': crypto.randomUUID() });
const call = async (p, h, body, method = body ? 'POST' : 'GET') => { const r = await fetch(B + p, { method, headers: h, body: body && JSON.stringify(body) }); return [r.status, await r.json()] };
const ok = async (...a) => { const [s, d] = await call(...a); assert.equal(s, 200, JSON.stringify(d)); return d }, no = async (want, ...a) => assert.equal((await call(...a))[0], want);
await no(403, 'admin', id(), { phase: 'vote' }); await no(403, 'state', { 'x-admin': 'wrong' }); await no(400, 'state', {});
await ok('admin', K, { reset: true });
const p = [id(), id(), id(), id(), id()];
await no(400, 'entry', p[0], { title: 'a', name: 'b' }); await no(400, 'entry', p[0], { title: 'a', name: 'b', link: 'javascript:alert(1)' });
await no(400, 'entry', p[0], { title: 'a', name: 'b', img: 'PHN2Zz4=' });
await no(400, 'entry', p[0], { title: 'a', name: 'b', html: '只是文字' }); await no(400, 'entry', p[0], { title: 'a', name: 'b', html: '<p>' + 'x'.repeat(1_000_001) });
await ok('entry', p[0], { title: 'h', name: 'b', html: '<!DOCTYPE html><h1>嗨</h1>' });
{ const w = (await ok('state', p[0])).entries[0], get = () => fetch(B.replace('/api/', '/work/') + w.id), r = await get(), t = await r.text(); assert(w.html);
  assert.match(r.headers.get('content-security-policy'), /^sandbox /); assert(!r.headers.get('content-security-policy').includes('same-origin'), '不可放行 same-origin');
  assert(t.startsWith('<!DOCTYPE html><script>') && t.endsWith('<h1>嗨</h1>')); await ok('admin', K, { hide: w.id }); assert.equal((await get()).status, 404); await ok('admin', K, { reset: true }) }
for (const [i, h] of p.entries()) await ok('entry', h, { title: '作品' + i, name: '來賓' + i, link: 'https://example.com/' + i });
await ok('entry', p[0], { title: '改名', name: '來賓0', link: 'https://example.com/0' });
let s = await ok('state', p[0]); assert.equal(s.entries.length, 5); assert.equal(s.entries[0].title, '改名'); assert(!('owner' in s.entries[0]));
const e = s.entries.map(x => x.id);
await no(409, 'vote', p[0], { id: e[1], on: true });
await ok('admin', K, { phase: 'vote' }); await no(409, 'entry', p[0], { title: 'x', name: 'y', link: 'https://a.b' });
await no(409, 'vote', p[0], { id: e[0], on: true });
const burst = await Promise.all([1, 2, 3, 4].map(i => call('vote', p[0], { id: e[i], on: true }))); assert.equal(burst.filter(r => r[0] === 200).length, 3);
await ok('vote', p[2], { id: e[1], on: true }); await ok('vote', p[2], { id: e[1], on: false }); await ok('vote', p[2], { id: e[1], on: true });
s = await ok('state', p[2]); assert(s.entries.every(x => !('votes' in x)), '開獎前不能外洩票數'); assert.equal(s.left, 2);
await ok('admin', K, { phase: 'closed' }); assert(!('votes' in (await ok('state', p[2])).entries[0])); assert('votes' in (await ok('state', K)).entries[0]);
await ok('admin', K, { hide: e[4] }); assert.equal((await ok('state', p[1])).entries.length, 4);
await ok('admin', K, { phase: 'done' }); assert('votes' in (await ok('state', p[2])).entries[0]);
await ok('admin', K, { reset: true }); console.log('全部通過');
