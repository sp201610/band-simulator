'use strict';
/* 后端 API 真 HTTP 端到端：启动 server（文件存储），测 CRUD / 同名409 / 覆盖 / 删除 / 分页 / 种子。 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const PORT = 4587, B = 'http://127.0.0.1:' + PORT;

function j(method, p, body) {
  return fetch(B + p, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    .then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));
}
async function waitHealth(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const r = await fetch(B + '/health'); if (r.ok) return true; } catch (e) {} await new Promise(r => setTimeout(r, 200)); }
  return false;
}

module.exports = async (t) => {
  t.section('后端 API（真 HTTP 端到端）');
  // 干净的文件存储
  try { fs.unlinkSync(path.join(ROOT, 'data', 'songs.json')); } catch (e) {}
  try { fs.unlinkSync(path.join(ROOT, 'data', 'songs.json.tmp')); } catch (e) {}
  const srv = spawn('node', ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATABASE_URL: '' } });
  let out = ''; srv.stderr.on('data', d => out += d);
  try {
    const up = await waitHealth(8000);
    t.ok(up, 'server 启动并 /health 200');
    if (!up) { console.log(out); return; }

    await new Promise(r => setTimeout(r, 300)); // 等种子导入
    let list = (await j('GET', '/api/songs?limit=50')).d;
    t.ok(Array.isArray(list) && list.length >= 2 && list.some(x => x.title === '沧海一声笑'), '启动自动导入种子作品');

    const save = await j('POST', '/api/songs', { title: '_测试A', data: { bars: 2, mel: {}, drums: {} } });
    t.eq(save.s, 200, '保存新作品 200');
    const id = save.d.id;

    t.eq((await j('POST', '/api/songs', { title: '_测试A', data: { bars: 1, mel: {} } })).s, 409, '同名保存 → 409');
    t.eq((await j('POST', '/api/songs', { title: '沧海一声笑', data: { bars: 1, mel: {} } })).s, 409, '与种子同名 → 409');

    const got = await j('GET', '/api/songs/' + id);
    t.eq(got.d.data.bars, 2, '按 id 读取内容正确');

    t.eq((await j('PATCH', '/api/songs/' + id, { data: { bars: 9, mel: {} } })).s, 200, '覆盖保存(PATCH data) 200');
    t.eq((await j('GET', '/api/songs/' + id)).d.data.bars, 9, '覆盖后内容已更新');

    t.eq((await j('PATCH', '/api/songs/' + id, { title: '沧海一声笑' })).s, 409, '重命名成已存在名 → 409');
    t.eq((await j('PATCH', '/api/songs/' + id, { title: '_测试A改名' })).s, 200, '重命名成新名 200');

    // 分页
    for (let i = 0; i < 5; i++) await j('POST', '/api/songs', { title: '_p' + i, data: { mel: {} } });
    const p1 = (await j('GET', '/api/songs?limit=3&offset=0')).d;
    const p2 = (await j('GET', '/api/songs?limit=3&offset=3')).d;
    t.eq(p1.length, 3, '分页 limit=3 返回3条');
    t.ok(new Set([...p1, ...p2].map(x => x.id)).size === 6, '分页两页不重叠');

    t.eq((await j('DELETE', '/api/songs/' + id)).s, 200, '删除作品 200');
    t.eq((await j('DELETE', '/api/songs/nope')).s, 404, '删除不存在 → 404');
    t.ok(!(await j('GET', '/api/songs?limit=50')).d.some(x => x.id === id), '删除后列表不再含该作品');
  } finally {
    srv.kill('SIGTERM');
    try { fs.unlinkSync(path.join(ROOT, 'data', 'songs.json')); } catch (e) {}
  }
};
