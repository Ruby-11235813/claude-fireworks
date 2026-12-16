const PHASES = ['submit', 'vote', 'closed', 'done'], MAX_VOTES = 3, MAX_IMG = 900_000, MAX_HTML = 1_000_000; // D1 一列上限 2MB
const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const fail = (msg, status = 400) => json({ error: msg }, status);
const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';

// 來賓的 HTML 是陌生程式：用 CSP sandbox 丟進獨立 origin，讀不到本站的資料。
// 隔離後 localStorage 會直接丟錯，所以補一個只存在記憶體的替身，免得作品壞掉。
const SHIM = `<script>try{localStorage}catch{for(const n of['localStorage','sessionStorage']){const m=new Map;Object.defineProperty(window,n,{value:{getItem:k=>m.has(k+'')?m.get(k+''):null,setItem:(k,v)=>{m.set(k+'',v+'')},removeItem:k=>{m.delete(k+'')},clear:()=>m.clear(),key:i=>[...m.keys()][i]??null,get length(){return m.size}}})}}</script>`;

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname, db = env.DB;
    try {
      if (path.startsWith('/api/img/')) return await image(db, Number(path.slice(9)));
      if (path.startsWith('/work/')) return await work(db, Number(path.slice(6)));
      if (!path.startsWith('/api/')) return fail('not found', 404);
      const key = req.headers.get('x-admin');
      const admin = !!env.ADMIN_KEY && key === env.ADMIN_KEY;
      if (key && !admin) return fail('主持人密碼不對', 403);
      // 裝置代碼：只用來認「這件是誰投的、這票是誰投的」，不會回傳給別人
      // ponytail: 清瀏覽器資料就能重投，現場活動夠用；要嚴格就改成報到序號
      const me = req.headers.get('x-me') || '';
      if (!admin && !/^[0-9a-f-]{36}$/.test(me)) return fail('缺少裝置代碼');
      const phase = (await db.prepare("SELECT v FROM setting WHERE k='phase'").first()).v;
      const route = req.method + ' ' + path;

      if (route === 'GET /api/state') return json(await state(db, me, phase, admin));
      if (Number(req.headers.get('content-length')) > 3_000_000) return fail('檔案太大了', 413);
      const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

      if (route === 'POST /api/entry') {
        if (phase !== 'submit') return fail('投稿已經截止', 409);
        const title = text(body.title, 30), name = text(body.name, 20), link = text(body.link, 500);
        if (!title || !name) return fail('作品名稱和你的名字都要填');
        if (link) { let u; try { u = new URL(link) } catch {} if (u?.protocol !== 'https:') return fail('連結要用 https:// 開頭') }
        let img = null;
        if (body.img) {
          img = String(body.img);
          if (img.length > MAX_IMG || !/^\/9j\/[A-Za-z0-9+/]+=*$/.test(img)) return fail('圖片格式不對或太大');
        }
        let html = null;
        if (body.html) {
          html = String(body.html);
          if (!/<[a-z!]/i.test(html)) return fail('這不是 HTML，請確認檔案內容');
          if (new TextEncoder().encode(html).length > MAX_HTML) return fail('HTML 太大了，上限 1 MB');
        }
        const old = await db.prepare('SELECT (img IS NOT NULL OR html IS NOT NULL) AS has FROM entry WHERE owner=?').bind(me).first();
        if (!link && !img && !html && !old?.has) return fail('還沒放作品，請選一個檔案');
        await db.prepare(`INSERT INTO entry (owner,title,name,link,img,html) VALUES (?,?,?,?,?,?)
          ON CONFLICT(owner) DO UPDATE SET title=excluded.title, name=excluded.name, link=excluded.link,
          img=COALESCE(excluded.img, img), html=COALESCE(excluded.html, html), rev=rev+1`).bind(me, title, name, link, img, html).run();
        return json({ ok: true });
      }
      if (route === 'DELETE /api/entry') {
        if (phase !== 'submit') return fail('投稿已經截止', 409);
        await db.prepare('DELETE FROM entry WHERE owner=?').bind(me).run();
        return json({ ok: true });
      }
      if (route === 'POST /api/vote') {
        if (phase !== 'vote') return fail('現在不是投票時間', 409);
        const id = Number(body.id) || 0;
        if (!body.on) { await db.prepare('DELETE FROM vote WHERE voter=? AND entry=?').bind(me, id).run(); return json({ ok: true }) }
        // 張數上限寫在同一句 SQL，連點兩下也不會超投
        const r = await db.prepare(`INSERT OR IGNORE INTO vote SELECT ?1, id FROM entry
          WHERE id=?2 AND hidden=0 AND owner<>?1 AND (SELECT COUNT(*) FROM vote WHERE voter=?1) < ${MAX_VOTES}`).bind(me, id).run();
        return r.meta.changes ? json({ ok: true }) : fail('票已用完，或這件不能投', 409);
      }
      if (route === 'POST /api/admin') {
        if (!admin) return fail('需要主持人密碼', 403);
        if (PHASES.includes(body.phase)) await db.prepare("UPDATE setting SET v=? WHERE k='phase'").bind(body.phase).run();
        else if (body.hide) await db.batch([
          db.prepare('UPDATE entry SET hidden=1 WHERE id=?').bind(Number(body.hide)),
          db.prepare('DELETE FROM vote WHERE entry=?').bind(Number(body.hide))]);
        else if (body.reset === true) await db.batch([db.prepare('DELETE FROM vote'), db.prepare('DELETE FROM entry'),
          db.prepare("UPDATE setting SET v='submit' WHERE k='phase'")]);
        else return fail('不認得的動作');
        return json({ ok: true });
      }
      return fail('not found', 404);
    } catch (e) { console.error(e); return fail('系統忙線中，請再試一次', 500) }
  }
};

async function state(db, me, phase, admin) {
  const show = admin || phase === 'done'; // 開獎前票數只給主持人
  const [rows, mine, count] = await db.batch([
    db.prepare('SELECT id,title,name,link,rev,hidden,img IS NOT NULL AS img,html IS NOT NULL AS html,owner=? AS mine FROM entry ORDER BY id').bind(me),
    db.prepare('SELECT entry FROM vote WHERE voter=?').bind(me),
    show ? db.prepare('SELECT entry, COUNT(*) AS n FROM vote GROUP BY entry') : db.prepare('SELECT 0 AS entry, 0 AS n')]);
  const voted = new Set(mine.results.map(r => r.entry)), n = new Map(count.results.map(r => [r.entry, r.n]));
  return { phase, max: MAX_VOTES, left: MAX_VOTES - voted.size,
    entries: rows.results.filter(r => !r.hidden).map(({ hidden, ...r }) => ({ ...r, img: !!r.img, html: !!r.html, mine: !!r.mine,
      voted: voted.has(r.id), ...(show && { votes: n.get(r.id) || 0 }) })) };
}
async function work(db, id) {
  const row = await db.prepare('SELECT html FROM entry WHERE id=? AND hidden=0').bind(id || 0).first();
  if (!row?.html) return fail('not found', 404);
  const at = row.html.match(/^\s*<!doctype[^>]*>/i)?.[0].length || 0; // 插在 doctype 後面，版面才不會跑掉
  return new Response(row.html.slice(0, at) + SHIM + row.html.slice(at), { headers: { 'content-type': 'text/html; charset=utf-8',
    'content-security-policy': 'sandbox allow-scripts allow-forms allow-modals', 'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer', 'cache-control': 'no-store' } });
}
async function image(db, id) {
  const row = await db.prepare('SELECT img FROM entry WHERE id=? AND hidden=0').bind(id || 0).first();
  if (!row?.img) return fail('not found', 404);
  return new Response(Uint8Array.from(atob(row.img), c => c.charCodeAt(0)), { headers: {
    'content-type': 'image/jpeg', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=86400' } });
}
