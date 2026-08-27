'use strict';
/* 端到端测试运行器：npm test → 跑 API(真HTTP) + DOM(jsdom加载整个前端) 两套。 */
function makeTester() {
  let pass = 0, fail = 0; const fails = [];
  const T = {
    section(s) { console.log('\n== ' + s + ' =='); },
    ok(c, msg) { if (c) { pass++; console.log('  ✓ ' + msg); } else { fail++; fails.push(msg); console.log('  ✗ ' + msg); } },
    eq(a, b, msg) { const ok = JSON.stringify(a) === JSON.stringify(b); T.ok(ok, msg + (ok ? '' : '  got=' + JSON.stringify(a) + ' exp=' + JSON.stringify(b))); },
    close(a, b, eps, msg) { T.ok(Math.abs(a - b) <= (eps == null ? 1e-6 : eps), msg + (Math.abs(a - b) <= (eps == null ? 1e-6 : eps) ? '' : '  got=' + a)); },
    result() { return { pass, fail, fails }; }
  };
  return T;
}
(async () => {
  const t = makeTester();
  for (const mod of ['./api.test', './dom.test']) {
    try { await require(mod)(t); }
    catch (e) { t.ok(false, mod + ' 崩溃: ' + (e && e.stack || e)); }
  }
  const r = t.result();
  console.log('\n' + '─'.repeat(40));
  console.log(r.fail === 0 ? `✅ 全部通过：${r.pass} 项` : `❌ ${r.fail} 项失败 / 共 ${r.pass + r.fail} 项`);
  if (r.fail) { console.log('失败项:'); r.fails.forEach(f => console.log('  - ' + f)); }
  process.exit(r.fail ? 1 : 0);
})();
