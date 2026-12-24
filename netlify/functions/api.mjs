
import { getStore } from "@netlify/blobs";
const SV = { wedding: ['نوف عرس', 3000], engagement: ['نوف خطبة', 2000], birthday: ['أعياد ميلاد', 600], henna: ['حنة عروس', 2000], katb: ['كتب كتاب (عقد قران)', 2000], custom: ['جلسة حسب الطلب', null], business: ['تصوير مصالح تجارية', null], products: ['تصوير PRODUCTS', null] };
const COLS = ['bookings', 'blocks', 'services', 'media'];
const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const isAdmin = r => { const c = Netlify.env.get('ADMIN_CODE'); return !!c && r.headers.get('x-admin') === c; };
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const slotsFor = s => { const [y, m, d] = s.split('-').map(Number); const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return (w === 0 || w === 3) ? [10, 12, 14, 16, 18] : [10]; };
async function all(s, c) {
  const { blobs } = await s.list({ prefix: c + '/' }); const o = {};
  await Promise.all(blobs.map(async b => { const v = await s.get(b.key, { type: 'json', consistency: 'strong' }); if (v != null) o[b.key.slice(c.length + 1)] = v; }));
  return o;
}
export default async (req) => {
  const u = new URL(req.url), p = u.pathname.replace(/^\/api\/?/, '');
  const s = getStore({ name: 'yl', consistency: 'strong' });
  try {
    if (p === 'auth') return J({ ok: isAdmin(req) });
    if (p === 'get') {
      const c = u.searchParams.get('c') || ''; if (!COLS.includes(c)) return J(null);
      const o = await all(s, c);
      if (c === 'bookings' && !isAdmin(req)) for (const k in o) { const b = o[k]; o[k] = { date: b.date, time: b.time, status: b.status, nd: b.nd, nt: b.nt }; }
      return J(Object.keys(o).length ? o : null);
    }
    if (p.startsWith('m/')) {
      const id = p.slice(2); if (!/^[a-z0-9]+$/.test(id)) return new Response('', { status: 404 });
      const e = await s.getWithMetadata('file/' + id, { type: 'arrayBuffer' }); if (!e) return new Response('', { status: 404 });
      const ct = String(e.metadata.ct || 'application/octet-stream');
      const total = e.data.byteLength;
      const base = { 'content-type': ct, 'cache-control': 'public,max-age=31536000,immutable', 'accept-ranges': 'bytes' };
      const range = req.headers.get('range');
      const m2 = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m2 && (m2[1] || m2[2])) {
        let start, end;
        if (!m2[1]) { const suffix = Number(m2[2]); start = Math.max(0, total - suffix); end = total - 1; }
        else { start = Number(m2[1]); end = m2[2] ? Math.min(Number(m2[2]), total - 1) : total - 1; }
        if (start > end || start >= total) return new Response('', { status: 416, headers: { 'content-range': 'bytes */' + total } });
        const chunk = e.data.slice(start, end + 1);
        return new Response(req.method === 'HEAD' ? null : chunk, { status: 206, headers: { ...base, 'content-range': 'bytes ' + start + '-' + end + '/' + total, 'content-length': String(chunk.byteLength) } });
      }
      return new Response(req.method === 'HEAD' ? null : e.data, { headers: { ...base, 'content-length': String(total) } });
    }
    if (req.method !== 'POST') return J({ error: 'method' }, 405);
    const body = await req.json();
    if (p === 'book') {
      const sv = SV[body.sid]; const date = String(body.date || ''), time = Number(body.time);
      const name = String(body.name || '').trim().slice(0, 80), phone = String(body.phone || '').replace(/[\s\-]/g, ''), desc = String(body.desc || '').trim().slice(0, 1000);
      if (!sv || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !slotsFor(date).includes(time)) return J({ error: 'invalid' }, 400);
      if (name.length < 2 || !/^(\+?972|0)5\d{8}$/.test(phone)) return J({ error: 'invalid' }, 400);
      const cfg = await s.get('services/' + body.sid, { type: 'json' }); const price = sv[1] || (cfg && cfg.price) || null;
      if (!price && desc.length < 5) return J({ error: 'desc' }, 400);
      const [bk, bl] = await Promise.all([all(s, 'bookings'), all(s, 'blocks')]);
      const busy = Object.values(bk).some(b => ['pending', 'confirmed', 'postponed'].includes(b.status) && (b.status === 'postponed' && b.nd ? b.nd === date && Number(b.nt) === time : b.date === date && Number(b.time) === time)) || Object.values(bl).some(x => x.date === date && (x.t === 'all' || Number(x.t) === time));
      if (busy) return J({ error: 'taken' }, 409);
      const id = rid();
      await s.setJSON('bookings/' + id, { id, sid: body.sid, service: sv[0], price, date, time, name, phone, desc, status: 'pending', created: Date.now() });
      return J({ id });
    }
    if (!isAdmin(req)) return J({ error: 'auth' }, 401);
    if (p === 'set' || p === 'del') {
      const path = String(body.path || ''); if (!/^(bookings|blocks|services|media)\/[\w-]+$/.test(path)) return J({ error: 'path' }, 400);
      if (p === 'del' || body.value == null) await s.delete(path); else await s.setJSON(path, body.value);
      return J({ ok: true });
    }
    if (p === 'upload') {
      const m = /^data:([\w\/+.-]+)(?:;[^;,]+)*;base64,(.+)$/.exec(String(body.dataUrl || '')); if (!m) return J({ error: 'bad' }, 400);
      const b = Buffer.from(m[2], 'base64'), id = rid() + rid();
      await s.set('file/' + id, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), { metadata: { ct: m[1] } });
      return J({ id });
    }
    return J({ error: 'nf' }, 404);
  } catch (e) { return J({ error: 'server' }, 500); }
};
export const config = { path: '/api/*' };
