const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e };
async function api(path, { method = 'GET', body, headers } = {}) {
  const r = await fetch('/api/' + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({ error: '連線不穩，請再試一次' }));
  if (!r.ok) throw new Error(d.error); return d;
}
// 沒放截圖的作品，用編號畫一朵自己的煙火
function burst(id) {
  const bg = ['#d97757', '#6a9bcc', '#788c5d'][id % 3], c = ['#faf9f5', '#141413'], n = 12 + id * 5 % 9; let s = '';
  for (let r = 1; r < 4; r++) for (let i = 0; i < n; i++) { const a = (i + r / 2) / n * 6.283, x = Math.cos(a), y = Math.sin(a), q = r * 13;
    s += `<path d="M${80 + x * (q - 7)} ${50 + y * (q - 7)}L${80 + x * q} ${50 + y * q}" stroke="${c[r % 2]}" stroke-width="${3.4 - r * .6}" stroke-linecap="round"/>` }
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><rect width="160" height="100" fill="${bg}"/>${s}</svg>`);
}
function card(e, ...extra) {
  const box = el('div', {}, el('h3', { textContent: e.title }), el('span', { textContent: e.name }));
  const url = e.html ? `/work/${e.id}` : e.link;
  if (e.html || /^https:\/\//.test(url)) box.append(el('a', { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: '打開作品' }));
  box.append(...extra);
  return el('article', { className: 'card' }, el('img', { className: 'pic', alt: '', loading: 'lazy', src: e.img ? `/api/img/${e.id}?v=${e.rev}` : burst(e.id) }), box);
}
