'use strict';
const express = require('express');
const compression = require('compression');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
app.use(compression());               // gzip 响应：index.html(~135KB) 与 base64 采样脚本均显著压缩
app.use(express.json({ limit: '2mb' }));

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

/* ---------- storage layer (Postgres if DATABASE_URL, else JSON file) ---------- */
function shortId() {
  return crypto.randomBytes(5).toString('hex'); // 10 hex chars
}

function fileStore() {
  const dir = path.join(__dirname, 'data');
  const file = path.join(dir, 'songs.json');
  const tmp = file + '.tmp';
  let cache = null;                                  // 内存中的作品数组，加载一次后作为唯一真相，避免每次保存都重读
  function load() {
    if (cache) return cache;
    try { const a = JSON.parse(fs.readFileSync(file, 'utf8')); cache = Array.isArray(a) ? a : []; }
    catch (e) { cache = []; }
    return cache;
  }
  // 串行化写入队列 + 原子落盘（写临时文件再 rename）：避免并发写互相覆盖，进程中途崩溃也不会留下半截损坏文件
  let writeChain = Promise.resolve();
  function persist() {
    const snapshot = JSON.stringify(cache);          // 入队前同步快照当前状态，保证顺序与一致性
    writeChain = writeChain.then(() => new Promise(resolve => {
      fs.mkdir(dir, { recursive: true }, () => {
        fs.writeFile(tmp, snapshot, err => {
          if (err) { console.error('file write failed:', err.message); return resolve(); }
          fs.rename(tmp, file, err2 => { if (err2) console.error('file rename failed:', err2.message); resolve(); });
        });
      });
    }));
    return writeChain;
  }
  function dupErr() { const e = new Error('duplicate title'); e.dup = true; return e; }
  return {
    kind: 'file',
    async save(title, data) {
      const t = title || '未命名作品';
      const arr = load();
      if (arr.some(r => r.title === t)) throw dupErr();   // 不允许同名
      const rec = { id: shortId(), title: t, data, created: Date.now() };
      arr.push(rec);
      await persist();
      return rec.id;
    },
    async get(id) {
      return load().find(r => r.id === id) || null;
    },
    async list(limit, offset) {
      const off = Math.max(0, offset | 0);
      return load().slice().sort((a, b) => b.created - a.created).slice(off, off + limit)
        .map(r => ({ id: r.id, title: r.title, created: r.created }));
    },
    async remove(id) {
      const arr = load(); const i = arr.findIndex(r => r.id === id);
      if (i < 0) return false;
      arr.splice(i, 1); await persist(); return true;
    },
    async rename(id, title) {
      const t = title || '未命名作品';
      const arr = load();
      if (arr.some(r => r.title === t && r.id !== id)) throw dupErr();
      const rec = arr.find(r => r.id === id); if (!rec) return false;
      rec.title = t; await persist(); return true;
    },
    async updateData(id, data) {
      const rec = load().find(r => r.id === id); if (!rec) return false;
      rec.data = data; await persist(); return true;
    }
  };
}

async function pgStore(url) {
  const { Pool } = require('pg');
  const needSSL = !/localhost|127\.0\.0\.1|@postgres|@db\b/.test(url);
  const pool = new Pool({ connectionString: url, ssl: needSSL ? { rejectUnauthorized: false } : false });
  await pool.query(`CREATE TABLE IF NOT EXISTS songs (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    data JSONB NOT NULL,
    created BIGINT NOT NULL
  )`);
  try { await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS songs_title_uidx ON songs(title)'); }
  catch (e) { console.warn('[pg] unique title index skipped:', e.message); }   // 已有重名历史数据时不阻断启动
  const dupErr = () => { const e = new Error('duplicate title'); e.dup = true; return e; };
  const isUnique = e => e && (e.code === '23505');
  return {
    kind: 'postgres',
    async save(title, data) {
      const t = title || '未命名作品';
      const dup = await pool.query('SELECT 1 FROM songs WHERE title=$1 LIMIT 1', [t]);
      if (dup.rowCount) throw dupErr();
      const id = shortId();
      try { await pool.query('INSERT INTO songs(id,title,data,created) VALUES($1,$2,$3,$4)', [id, t, data, Date.now()]); }
      catch (e) { if (isUnique(e)) throw dupErr(); throw e; }
      return id;
    },
    async get(id) {
      const r = await pool.query('SELECT id,title,data,created FROM songs WHERE id=$1', [id]);
      return r.rows[0] || null;
    },
    async list(limit, offset) {
      const r = await pool.query('SELECT id,title,created FROM songs ORDER BY created DESC LIMIT $1 OFFSET $2',
        [limit, Math.max(0, offset | 0)]);
      return r.rows;
    },
    async remove(id) {
      const r = await pool.query('DELETE FROM songs WHERE id=$1', [id]);
      return r.rowCount > 0;
    },
    async rename(id, title) {
      const t = title || '未命名作品';
      const dup = await pool.query('SELECT 1 FROM songs WHERE title=$1 AND id<>$2 LIMIT 1', [t, id]);
      if (dup.rowCount) throw dupErr();
      try { const r = await pool.query('UPDATE songs SET title=$1 WHERE id=$2', [t, id]); return r.rowCount > 0; }
      catch (e) { if (isUnique(e)) throw dupErr(); throw e; }
    },
    async updateData(id, data) {
      const r = await pool.query('UPDATE songs SET data=$1 WHERE id=$2', [data, id]);
      return r.rowCount > 0;
    }
  };
}

let store = null;
async function initStore() {
  const url = process.env.DATABASE_URL;
  if (url) {
    try {
      store = await pgStore(url);
      console.log('[storage] postgres ready');
      return;
    } catch (e) {
      console.error('[storage] postgres init failed, fallback to file:', e.message);
    }
  }
  store = fileStore();
  console.log('[storage] file store ready');
}

/* ---------- 种子作品：启动时把 seeds/*.band 导入当前存储（pg 或文件），幂等，按标题去重 ---------- */
async function seedStore() {
  const seedDir = path.join(__dirname, 'seeds');
  let files;
  try { files = fs.readdirSync(seedDir).filter(f => f.endsWith('.band')); }
  catch (e) { return; }                       // 没有 seeds 目录就跳过
  if (!files.length) return;
  let have = new Set();
  try { have = new Set((await store.list(500, 0)).map(r => r.title)); }
  catch (e) { console.error('[seed] list failed:', e.message); }
  for (const f of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(seedDir, f), 'utf8'));
      const song = (parsed && parsed.song) ? parsed.song : parsed;
      const title = String((parsed && parsed.title) || f.replace(/\.band$/, '')).slice(0, 80);
      if (have.has(title)) continue;          // 已存在则不重复导入
      if (!song || (!song.drums && !song.mel)) continue;
      await store.save(title, song);
      have.add(title);
      console.log('[seed] imported:', title);
    } catch (e) { console.error('[seed] failed', f, e.message); }
  }
}

/* ---------- API ---------- */
app.get('/health', (req, res) => res.type('text').send('ok'));

app.get('/api/status', (req, res) => res.json({ ok: true, storage: store ? store.kind : 'init' }));

app.post('/api/songs', async (req, res) => {
  try {
    const { title, data } = req.body || {};
    if (!data || typeof data !== 'object') return res.status(400).json({ error: 'missing data' });
    const id = await store.save(String(title || '').slice(0, 80), data);
    res.json({ id });
  } catch (e) {
    if (e.dup) return res.status(409).json({ error: 'duplicate title' });   // 同名 → 保存失败
    console.error('save error:', e.message);
    res.status(500).json({ error: 'save failed' });
  }
});

// 重命名（title）和/或 覆盖数据（data）；仅重命名时同名 → 409
app.patch('/api/songs/:id', async (req, res) => {
  try {
    const body = req.body || {};
    const hasTitle = typeof body.title === 'string';
    const hasData = body.data && typeof body.data === 'object';
    if (!hasTitle && !hasData) return res.status(400).json({ error: 'nothing to update' });
    if (hasTitle) {
      const title = String(body.title).slice(0, 80).trim();
      if (!title) return res.status(400).json({ error: 'missing title' });
      const ok = await store.rename(req.params.id, title);
      if (!ok) return res.status(404).json({ error: 'not found' });
    }
    if (hasData) {
      const ok = await store.updateData(req.params.id, body.data);
      if (!ok) return res.status(404).json({ error: 'not found' });
    }
    res.json({ ok: true });
  } catch (e) {
    if (e.dup) return res.status(409).json({ error: 'duplicate title' });
    console.error('patch error:', e.message);
    res.status(500).json({ error: 'update failed' });
  }
});

// 删除作品
app.delete('/api/songs/:id', async (req, res) => {
  try {
    const ok = await store.remove(req.params.id);
    if (!ok) return res.status(404).json({ error: 'not found' });
    res.json({ ok: true });
  } catch (e) {
    console.error('delete error:', e.message);
    res.status(500).json({ error: 'delete failed' });
  }
});

app.get('/api/songs', async (req, res) => {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 24));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    res.json(await store.list(limit, offset));
  } catch (e) {
    res.status(500).json({ error: 'list failed' });
  }
});

app.get('/api/songs/:id', async (req, res) => {
  try {
    const rec = await store.get(req.params.id);
    if (!rec) return res.status(404).json({ error: 'not found' });
    res.json(rec);
  } catch (e) {
    res.status(500).json({ error: 'get failed' });
  }
});

/* ---------- static + SPA fallback ---------- */
app.use(express.static(PUBLIC_DIR, {
  etag: true,
  setHeaders(res, filePath) {
    // 采样包 / 第三方库：内容稳定，长缓存 + immutable，避免重复下载 ~16MB
    if (/[\\/]soundfonts[\\/]|lame\.min\.js$|soundfont-player\.min\.js$/.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (/\.(html|js|css)$/.test(filePath)) {
      // 入口 HTML 与应用自身的 JS/CSS：会随每次改动更新，始终校验，避免拿到旧代码
      res.setHeader('Cache-Control', 'no-cache');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
  }
}));
// SPA 兜底：只回退无扩展名的路由，缺失的静态资源(.js/.css 等)正常 404，避免把 HTML 当成脚本返回
app.get('*', (req, res, next) => {
  if (path.extname(req.path)) return next();
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

initStore().then(seedStore).then(() => {
  app.listen(PORT, HOST, () => console.log(`乐队编曲器 running at http://${HOST}:${PORT}`));
});
