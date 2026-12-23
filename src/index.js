class HttpError extends Error { constructor(m, s = 400) { super(m); this.status = s; } }
const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });
const getKategori = async env => (await env.DB.prepare('SELECT nama FROM kategori ORDER BY id').all()).results.map(k => k.nama);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
const fmtD = t => { const p = String(t).split('-'); return p.length === 3 ? (+p[2]) + '-' + (+p[1]) + '-' + p[0] : t; };
const fr = n => { n = +n || 0; const w = Math.floor(n), h = n - w; if (Math.abs(h - .5) < 1e-9) return w ? w + ' 1/2' : '1/2'; return String(Math.round(n * 100) / 100).replace('.', ','); };

function bacaNilai(varian, nilai) {
  if (nilai == null) return null;
  if (varian) { try { return JSON.parse(nilai); } catch (e) { return null; } }
  return Number(nilai);
}

function cekBarang(b, kategori) {
  const nama = String(b.nama || '').trim(), satuan = String(b.satuan || '').trim();
  if (!nama || !satuan) throw new HttpError('Nama dan satuan wajib diisi.');
  if (!kategori.includes(b.kategori)) throw new HttpError('Kelompok tidak valid.');
  return { nama, satuan, kategori: b.kategori, ket: String(b.keterangan || '').trim(), pecahan: b.pecahan ? 1 : 0 };
}

async function getOpname(env, id) {
  const op = await env.DB.prepare('SELECT id, tanggal, status FROM opname WHERE id = ?').bind(id).first();
  if (!op) throw new HttpError('Opname tidak ditemukan.', 404);
  const { results } = await env.DB.prepare('SELECT b.id, b.nama, b.kategori, b.satuan, b.ket, b.varian, b.pecahan, d.status, d.nilai FROM opname_detail d JOIN barang b ON b.id = d.barang_id WHERE d.opname_id = ? ORDER BY b.urutan').bind(id).all();
  // urutkan per kelompok, supaya barang baru masuk ke kelompoknya (urutan di dalam kelompok tetap)
  const kategori = await getKategori(env);
  results.sort((x, y) => kategori.indexOf(x.kategori) - kategori.indexOf(y.kategori));
  const rows = results.map(r => ({
    itemId: r.id, nama: r.nama, kategori: r.kategori, satuan: r.satuan, pecahan: r.pecahan === 1, ket: r.ket,
    varian: r.varian ? r.varian.split(',') : [], status: r.status, nilai: bacaNilai(r.varian, r.nilai)
  }));
  return { op, rows, kategori };
}

async function dashboard(env) {
  const { results } = await env.DB.prepare(`SELECT o.id, o.tanggal, o.status, (SELECT COUNT(*) FROM opname_detail d WHERE d.opname_id = o.id) AS total, (SELECT COUNT(*) FROM opname_detail d WHERE d.opname_id = o.id AND d.status = 'ada') AS terisi FROM opname o ORDER BY o.id DESC LIMIT 30`).all();
  const last = results.find(h => h.status === 'final') || null, draft = results.find(h => h.status === 'draft') || null, alerts = [];
  if (last) (await getOpname(env, last.id)).rows.forEach(r => {
    const nm = r.nama + (r.ket ? ' (' + r.ket + ')' : '');
    if (r.status !== 'ada' || (!r.varian.length && !r.nilai)) alerts.push({ nama: nm, label: '0 ' + r.satuan });
  });
  return { last, draft, alerts: alerts.slice(0, 8), history: results };
}

async function report(env, id) {
  const { op, rows } = await getOpname(env, id);
  const lines = ['*STOK PERLENGKAPAN WHFG STATIONERY*', 'TANGGAL ' + fmtD(op.tanggal)];
  let kat = '', no = 0;
  rows.forEach(r => {
    if (r.kategori !== kat) { kat = r.kategori; no = 0; lines.push('', '*' + kat.toUpperCase() + '*'); }
    let t = (++no) + '. ' + r.nama;
    // yang tidak diisi dihitung 0
    const n = r.status === 'ada' ? r.nilai : null;
    t += r.varian.length
      ? ' (' + r.varian.map(v => v + ' = ' + fr((n || {})[v])).join(', ') + ')' : ' (' + fr(n) + ' ' + r.satuan + ')';
    if (r.ket) t += '/' + r.ket;
    lines.push(t);
  });
  return { id: op.id, status: op.status, tanggal: op.tanggal, text: lines.join('\n') };
}

async function route(env, p, b) {
  const [a, id, act] = p, db = env.DB;
  if (a === 'dashboard') return dashboard(env);

  if (a === 'kategori') {
    if (!id && !b) return getKategori(env);
    if (!id) {
      const nama = String(b.nama || '').trim();
      if (!nama || nama.length > 30) throw new HttpError('Isi nama kategori, maksimal 30 huruf.');
      if (['semua', 'belum diisi'].includes(nama.toLowerCase())) throw new HttpError('Nama itu sudah dipakai tombol filter.');
      const r = await db.prepare('INSERT OR IGNORE INTO kategori (nama) VALUES (?)').bind(nama).run();
      if (!r.meta.changes) throw new HttpError('Kategori sudah ada.');
      return { ok: true };
    }
    // hapus kategori, hanya kalau tidak ada barangnya
    if (act === 'delete') {
      const nama = String(b.nama || '');
      if (await db.prepare('SELECT 1 FROM barang WHERE kategori = ?').bind(nama).first()) throw new HttpError('Kategori masih dipakai barang (termasuk yang sudah dihapus).');
      await db.prepare('DELETE FROM kategori WHERE nama = ?').bind(nama).run();
      return { ok: true };
    }
  }

  if (a === 'items') {
    // daftar barang
    if (!id && !b) { const { results } = await db.prepare('SELECT id, nama, kategori, satuan, ket, pecahan FROM barang WHERE aktif = 1 ORDER BY urutan').all(); return results; }
    // tambah barang (langsung ikut masuk ke opname draft yang sedang berjalan)
    if (!id) {
      const x = cekBarang(b, await getKategori(env));
      const r = await db.prepare('INSERT INTO barang (nama, kategori, satuan, ket, varian, pecahan, urutan) VALUES (?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(urutan), 0) + 1 FROM barang))').bind(x.nama, x.kategori, x.satuan, x.ket, '', x.pecahan).run();
      await db.prepare(`INSERT INTO opname_detail (opname_id, barang_id) SELECT id, ? FROM opname WHERE status = 'draft'`).bind(r.meta.last_row_id).run();
      return { ok: true };
    }
    // edit barang
    if (!act && b) {
      const x = cekBarang(b, await getKategori(env));
      const r = await db.prepare('UPDATE barang SET nama = ?, kategori = ?, satuan = ?, ket = ?, pecahan = ? WHERE id = ?').bind(x.nama, x.kategori, x.satuan, x.ket, x.pecahan, +id).run();
      if (!r.meta.changes) throw new HttpError('Barang tidak ditemukan.', 404);
      return { ok: true };
    }
    // hapus barang = dinonaktifkan; data dan riwayat opname final tetap tersimpan
    if (act === 'delete') {
      await db.batch([
        db.prepare(`DELETE FROM opname_detail WHERE barang_id = ? AND opname_id IN (SELECT id FROM opname WHERE status = 'draft')`).bind(+id),
        db.prepare('UPDATE barang SET aktif = 0 WHERE id = ?').bind(+id)
      ]);
      return { ok: true };
    }
  }

  if (a === 'opname') {
    if (id === 'start') {
      const d = await db.prepare(`SELECT id FROM opname WHERE status = 'draft'`).first();
      if (d) return { id: d.id };
      const r = await db.prepare(`INSERT INTO opname (tanggal, status) VALUES (?, 'draft')`).bind(today()).run();
      const nid = r.meta.last_row_id;
      // lanjutkan angka stok dari opname final terakhir
      await db.prepare(`INSERT INTO opname_detail (opname_id, barang_id, status, nilai)
        SELECT ?, b.id, COALESCE(d.status, 'belum'), d.nilai FROM barang b
        LEFT JOIN opname_detail d ON d.barang_id = b.id AND d.opname_id = (SELECT id FROM opname WHERE status = 'final' ORDER BY id DESC LIMIT 1)
        WHERE b.aktif = 1`).bind(nid).run();
      return { id: nid };
    }
    const op = await db.prepare('SELECT id, status FROM opname WHERE id = ?').bind(+id).first();
    if (!op) throw new HttpError('Opname tidak ditemukan.', 404);
    if (!act) return getOpname(env, op.id);
    if (act === 'row') {
      if (op.status === 'final') throw new HttpError('Opname sudah final dan tidak bisa diubah.');
      if (!['belum', 'ada', 'kosong'].includes(b.status)) throw new HttpError('Status tidak valid.');
      const nilai = b.nilai == null ? null : (typeof b.nilai === 'object' ? JSON.stringify(b.nilai) : String(b.nilai));
      await db.prepare('INSERT INTO opname_detail (opname_id, barang_id, status, nilai) VALUES (?, ?, ?, ?) ON CONFLICT(opname_id, barang_id) DO UPDATE SET status = excluded.status, nilai = excluded.nilai').bind(op.id, +b.item_id, b.status, nilai).run();
      return { ok: true };
    }
    if (act === 'final') { await db.prepare(`UPDATE opname SET status = 'final' WHERE id = ?`).bind(op.id).run(); return { ok: true }; }
    // hapus draft (opname final tidak bisa dihapus)
    if (act === 'delete') {
      if (op.status === 'final') throw new HttpError('Opname final tidak bisa dihapus.');
      await db.batch([
        db.prepare('DELETE FROM opname_detail WHERE opname_id = ?').bind(op.id),
        db.prepare('DELETE FROM opname WHERE id = ?').bind(op.id)
      ]);
      return { ok: true };
    }
    if (act === 'report') return report(env, op.id);
  }
  throw new HttpError('Alamat tidak dikenal.', 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      const p = url.pathname.split('/').filter(Boolean).slice(1);
      const b = req.method === 'POST' ? await req.json().catch(() => ({})) : null;
      return J(await route(env, p, b));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      return J({ error: e instanceof HttpError ? e.message : 'Kesalahan server.' }, e.status || 500);
    }
  }
};