'use strict';
/* DOM 交互测试：在 jsdom 里真实加载整个前端，驱动真实的 serialize/apply/encodeMidi/放音符/鼓格/框选等。 */
const { loadApp } = require('./harness');

module.exports = async (t) => {
  t.section('前端启动 & 结构（jsdom 加载整个应用）');
  const { api, window } = loadApp();
  const doc = window.document;
  const NI = api.INSTRUMENTS.length;
  t.eq(Object.keys(api.melDefs).length, NI, '每个 INSTRUMENTS 生成一条乐器轨（' + NI + '）');
  t.ok(api.drumDefs.length >= 10, '鼓件 ≥10（含开/闭镲/ride/拍手/边击/鼓棒）');
  t.eq(doc.querySelectorAll('.tab').length, api.GROUPS.length + 5, '一级 Tab = 总览+鼓组+种类+混音台+和弦+段落');
  t.eq(doc.querySelectorAll('section[id^="tab-"]').length, NI + 5, '卷帘 section = 乐器数 + 鼓组 + 混音台 + 段落 + 总览 + 和弦');
  t.ok(['openhat', 'ride', 'sidestick', 'sticks'].every(id => api.drumDefs.some(d => d.id === id)), '含开镲/叮叮镲/边击/鼓棒');
  t.ok(api.melDefs.viola && api.melDefs.timpani && api.melDefs.harpsichord, '含管弦乐器(中提琴/定音鼓/大键琴)');
  t.ok(api.melDefs.pipa && api.melDefs.pipa.name === '琵琶', '含琵琶');
  const folkIds = api.INSTRUMENTS.filter(it => it.group === 'folk').map(it => it.id);
  t.eq(folkIds[folkIds.indexOf('guzheng') + 1], 'pipa', '琵琶排在古筝之后');
  t.eq(api.SAMPLE_MAP.pipa, 'guzheng', '琵琶复用本地古筝采样');

  const reset = () => api.apply({ bars: 1, mel: {}, drums: {} });

  t.section('放音符 → 序列化 → 载入 往返');
  reset();
  api.melNotes.flute.push({ pitch: 'C4', start: 0, len: 2, vel: 0.9 });
  api.melNotes.flute.push({ pitch: 'E4', start: 2, len: 4, vel: 0.5 });
  api.drumGrid.kick[0] = 0.9; api.drumGrid.snare[4] = 0.5;
  const s = api.serialize();
  t.eq(s.mel.flute.length, 2, 'serialize 含 2 个旋律音符');
  t.eq(s.drums.kick[0], '8', '鼓力度 0.9 → 序列化档位 8');
  t.ok(s.fx && typeof s.fx.reverb === 'number', 'serialize 含混响/延迟设置');
  // 清空再载入
  api.apply({ bars: 1, mel: {}, drums: {} });
  t.eq(api.melNotes.flute.length, 0, 'apply 空作品后旋律清空');
  api.apply(s);
  t.eq(api.melNotes.flute.length, 2, 'apply 往返后旋律恢复');
  t.close(api.drumGrid.kick[0], 0.89, 0.03, 'apply 往返后鼓力度恢复(≈0.9)');

  t.section('鼓力度旧格式(0/1)兼容');
  api.apply({ bars: 1, mel: {}, drums: { kick: '1010' } });
  t.close(api.drumGrid.kick[0], api.DRUM_DEFVEL, 1e-6, "旧 '1' → 默认力度");
  t.eq(api.drumGrid.kick[1], 0, "旧 '0' → 关闭");

  t.section('MIDI 导出/导入 往返（真实函数）');
  reset();
  api.melNotes.flute.push({ pitch: 'C4', start: 0, len: 2, vel: 0.9 });
  api.melNotes.bass.push({ pitch: 'C2', start: 0, len: 4, vel: 0.8 });
  api.drumGrid.kick[0] = 0.9;
  const bytes = api.encodeMidi();
  t.eq(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), 'MThd', 'MIDI 头为 MThd');
  t.eq(bytes[9], 1, 'MIDI format = 1');
  const dec = api.decodeMidi(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const mel = dec.notes.filter(n => n.ch !== 9);
  t.ok(mel.length >= 2, '解码回旋律音符');
  t.ok(dec.notes.some(n => n.ch === 9), '解码回鼓（通道9）');

  t.section('MusicXML 导出（可导入 MuseScore 生成五线谱）');
  reset(); api.setBars(2);
  api.melNotes.flute.push({ pitch: 'C4', start: 0, len: 4, vel: 0.9 });
  api.melNotes.flute.push({ pitch: 'E4', start: 0, len: 4, vel: 0.9 });   // 与 C4 同起点 → 和弦
  api.melNotes.flute.push({ pitch: 'G4', start: 8, len: 3, vel: 0.7 });   // 附点八分
  api.melNotes.bass.push({ pitch: 'C2', start: 0, len: 8, vel: 0.8 });
  api.drumGrid.kick[0] = 0.9; api.drumGrid.snare[4] = 0.8;
  const xml = api.encodeMusicXML();
  t.ok(typeof xml === 'string' && xml.indexOf('<score-partwise') >= 0, '生成 score-partwise 文档');
  const mdoc = new window.DOMParser().parseFromString(xml, 'application/xml');
  t.ok(!mdoc.querySelector('parsererror'), 'MusicXML 为合法 XML（可被解析）');
  t.eq(mdoc.querySelectorAll('part-list > score-part').length, 3, '声部数 = 2 乐器轨 + 1 鼓组');
  t.ok(mdoc.querySelector('part[id="Pdrums"] clef sign').textContent === 'percussion', '鼓组用打击乐谱号');
  t.eq(mdoc.querySelectorAll('part[id="P1"] measure').length, 2, '每声部 2 小节');
  t.ok(mdoc.querySelector('note chord') != null, '同起点音符输出为和弦(<chord/>)');
  t.ok(mdoc.querySelector('part[id="Pdrums"] note unpitched') != null, '鼓声部用 unpitched 音符');
  // 力度非默认 & 无内容时不导出
  reset();
  t.eq(api.encodeMusicXML(), null, '空作品不生成 MusicXML');

  t.section('拍号（可变小节长度）');
  reset(); api.setTimeSig(3, 4);
  t.eq(api.getTS().spb, 12, '3/4 → 每小节 12 步');
  api.setTimeSig(7, 8);
  t.eq(api.getTS().spb, 14, '7/8 → 每小节 14 步');
  api.setTimeSig(6, 8);
  t.eq(api.getTS().spb, 12, '6/8 → 每小节 12 步');
  api.melNotes.flute.push({ pitch: 'C4', start: 0, len: 2, vel: 0.9 });
  const sts = api.serialize();
  t.ok(sts.ts && sts.ts.num === 6 && sts.ts.den === 8, 'serialize 含拍号 6/8');
  api.apply({ bars: 1, mel: {}, drums: {} });   // 回 4/4
  t.eq(api.getTS().den, 4, 'apply 空作品回到 4/4');
  api.apply(sts);
  t.eq(api.getTS().spb, 12, 'apply 恢复 6/8（12 步/小节）');
  // MusicXML 带拍号
  reset(); api.setTimeSig(3, 4); api.melNotes.flute.push({ pitch: 'C4', start: 0, len: 2, vel: 0.9 });
  const xdoc = new window.DOMParser().parseFromString(api.encodeMusicXML(), 'application/xml');
  t.eq(xdoc.querySelector('time beats').textContent, '3', 'MusicXML 拍号分子=3');
  t.eq(xdoc.querySelector('time beat-type').textContent, '4', 'MusicXML 拍号分母=4');
  // MIDI 含拍号 meta (FF 58 04 06 03 …)
  reset(); api.setTimeSig(6, 8); api.melNotes.flute.push({ pitch: 'C4', start: 0, len: 2, vel: 0.9 });
  const mb = api.encodeMidi(); let hasTS = false;
  for (let i = 0; i < mb.length - 5; i++) { if (mb[i] === 0xFF && mb[i + 1] === 0x58 && mb[i + 2] === 0x04 && mb[i + 3] === 6 && mb[i + 4] === 3) { hasTS = true; break; } }
  t.ok(hasTS, 'MIDI 含拍号 meta 6/8');
  reset();

  t.section('音阶调内音判断');
  api.setScale(true, 0, 'major');   // C 大调
  t.ok(api.inScalePc(0) && api.inScalePc(4) && api.inScalePc(7), 'C大调含 C/E/G');
  t.ok(!api.inScalePc(1) && !api.inScalePc(6), 'C大调不含 C#/F#');
  api.setScale(true, 9, 'minpenta'); // A 小调五声
  t.ok(api.inScalePc(9) && api.inScalePc(0) && api.inScalePc(4), 'A小调五声含 A/C/E');

  t.section('框选复制 / 粘贴');
  reset();
  const n = { pitch: 'C4', start: 0, len: 2, vel: 0.9 };
  api.melNotes.flute.push(n);
  api.selectNote('flute', n);
  api.copySelection();
  t.ok(api.getClipboard(), '复制后剪贴板非空');
  const before = api.melNotes.flute.length;
  api.pasteClipboard(4, 'flute');   // 粘到第4步
  t.ok(api.melNotes.flute.length > before, '粘贴后音符增加');

  t.section('撤销 / 重做');
  reset(); api.historyReset();
  const l0 = api.melNotes.flute.length;
  api.melNotes.flute.push({ pitch: 'G4', start: 0, len: 1, vel: 0.9 }); api.commit();
  t.eq(api.melNotes.flute.length, l0 + 1, '编辑+commit 后音符+1');
  api.undo();
  t.eq(api.melNotes.flute.length, l0, '撤销后音符恢复');
  api.redo();
  t.eq(api.melNotes.flute.length, l0 + 1, '重做后音符再现');

  t.section('鼓预设 & 加花');
  reset();
  api.loadDrumPreset('jazz');
  t.ok(api.drumGrid.ride.some(v => v > 0), '爵士预设用到叮叮镲(ride)');
  reset(); api.setBars(4);
  api.drumGrid.kick[0] = 0.9;   // 有点东西
  api.genDrumFill(4);
  t.ok(api.drumGrid.tom.slice(48).some(v => v > 0), '每4小节加花：末小节有嗵鼓滚奏');

  t.section('和弦进行 & 一键伴奏');
  reset();
  t.ok(api.chordOk('Cmaj7') && api.chordOk('Am') && api.chordOk('G7') && !api.chordOk('Xyz'), '和弦名校验');
  t.eq(api.parseChord('Am').root, 9, 'Am 根音 = A(9)');
  t.eq(api.parseChord('Am').iv.join(','), '0,3,7', 'Am = 小三和弦 [0,3,7]');
  t.eq(api.parseChord('G7').iv.join(','), '0,4,7,10', 'G7 = 属七 [0,4,7,10]');
  t.eq(api.diatonicChordNames(0, false).join(' '), 'C Dm Em F G Am Bdim', 'C大调调内和弦');
  api.setBars(4); api.setChords(['C', 'G', 'Am', 'F']);
  api.genAccompaniment({ bass: true, piano: true, guitar: false, arp: false });
  t.ok(api.melNotes.bass.length > 0, '按和弦生成了贝斯');
  t.ok(api.melNotes.piano.length > 0, '按和弦生成了钢琴');
  const bass0 = api.melNotes.bass.filter(n => n.start < api.getTS().spb).sort((a, b) => a.start - b.start)[0];
  t.ok(bass0 && bass0.pitch[0] === 'C', '第1小节(C和弦)贝斯根音 = C');
  const bass1 = api.melNotes.bass.filter(n => n.start >= api.getTS().spb && n.start < api.getTS().spb * 2).sort((a, b) => a.start - b.start)[0];
  t.ok(bass1 && bass1.pitch[0] === 'G', '第2小节(G和弦)贝斯根音 = G');
  const pianoPCs = api.melNotes.piano.filter(n => n.start < api.getTS().spb).map(n => n.pitch[0]);
  t.ok(pianoPCs.includes('E') && pianoPCs.includes('G'), '第1小节钢琴含 C和弦的 E、G 音');
  // 和弦随段落序列化往返
  const scd = api.serialize();
  t.ok(scd.sections[0].chords && scd.sections[0].chords[0] === 'C', 'serialize 段落含和弦进行');
  api.apply({ bars: 1, mel: {}, drums: {} });
  t.eq(api.getChords().filter(Boolean).length, 0, '清空后无和弦');
  api.apply(scd);
  t.eq(api.getChords().slice(0, 4).join(','), 'C,G,Am,F', 'apply 恢复和弦进行');
  reset();

  t.section('电平表 / 右键复制 / 操作历史面板');
  t.ok(doc.getElementById('meterBar'), '输出电平表元素存在');
  reset();
  api.drumGrid.kick[0] = 0.9; api.drumGrid.kick[4] = 0.8;
  api.doTrackCopy('drum', 'kick', 'snare');
  t.close(api.drumGrid.snare[0], 0.9, 1e-6, '鼓件节奏复制：snare 得到 kick 的模式');
  t.close(api.drumGrid.snare[4], 0.8, 1e-6, '鼓件节奏复制：第4步一致');
  reset();
  api.melNotes.flute.push({ pitch: 'C5', start: 0, len: 2, vel: 0.9 }, { pitch: 'E5', start: 4, len: 2, vel: 0.9 });
  api.doTrackCopy('mel', 'flute', 'bass');
  t.eq(api.melNotes.bass.length, 2, '整轨复制：贝斯得到 2 音');
  t.ok(api.melNotes.bass.every(n => parseInt(n.pitch.slice(-1), 10) <= 4), '复制的音已移入贝斯音域(八度≤4)');
  reset(); api.historyReset();
  api.melNotes.flute.push({ pitch: 'G4', start: 0, len: 1, vel: 0.9 }); api.commit();
  api.renderHistoryPanel();
  t.ok(doc.querySelectorAll('#historyList .hist-row').length >= 2, '历史面板列出多步');
  api.jumpHistory(0);
  t.eq(api.melNotes.flute.length, 0, '点历史第1步(初始)→ 音符清空');
  reset();

  t.section('Toast 反馈分级（自动按文案推断类型）');
  const toastEl = doc.getElementById('toast');
  api.toast('云端保存失败，请稍后再试');
  t.eq(toastEl.dataset.type, 'error', '含「失败」→ error');
  t.ok(toastEl.querySelector('.toast-ic'), 'toast 渲染出语义图标');
  api.toast('源范围超出当前长度（共 4 小节）');
  t.eq(toastEl.dataset.type, 'warn', '含「超出」→ warn');
  api.toast('已复制第 1–2 小节');
  t.eq(toastEl.dataset.type, 'ok', '含「已复制」→ ok');
  api.toast('这是一条普通提示');
  t.eq(toastEl.dataset.type, 'info', '普通文案 → info');
  t.ok(toastEl.textContent.indexOf('普通提示') >= 0, 'toast 正文保留原文案');

  t.section('断奏 / 连奏（表情）');
  reset();
  const na = { pitch: 'C4', start: 0, len: 8, vel: 0.9 };
  const nb = { pitch: 'E4', start: 6, len: 4, vel: 0.9 };
  api.melNotes.flute.push(na, nb);
  api.setSelection('flute', [na]);
  api.legatoSelection();
  t.eq(na.len, 6, '连奏：C4 拉长到下一个音(E4)起点=6');
  api.setSelection('flute', [na]);
  api.staccatoSelection();
  t.eq(na.len, 3, '断奏：时值减半 6→3');

  t.section('画笔工具 / 迷你总览');
  t.eq(api.getRollTool(), 'point', '默认单点工具');
  t.ok(!!doc.querySelector('.js-rolltool'), '工具栏含单点/画笔切换按钮');
  t.ok(!!doc.querySelector('#tab-flute .roll-mm'), '卷帘含迷你总览图');
  api.setRollTool('paint'); t.eq(api.getRollTool(), 'paint', '可切到画笔');
  api.setRollTool('point');

  t.section('多轨时间线总览');
  const ovTab = doc.querySelector('#tabsL1 [data-l1="overview"]');
  const clickOv = () => ovTab.dispatchEvent(new window.Event('click', { bubbles: true }));
  api.apply({ bars: 1, mel: { flute: [['C4', 0, 4]] }, drums: { kick: '8' } });
  clickOv();
  t.ok(!doc.getElementById('tab-overview').classList.contains('hidden'), '总览 Tab 可显示');
  t.eq(doc.querySelectorAll('#overviewWrap .ov-open').length, 2, '总览显示有内容的 2 条轨（鼓 + 笛子）');
  t.eq(doc.querySelectorAll('#overviewWrap .ov-ruler .ov-bar').length, 1, '总览标尺 1 小节');
  api.apply({ bars: 1, mel: {}, drums: {} });
  clickOv();
  t.eq(doc.querySelectorAll('#overviewWrap .ov-open').length, 0, '空作品总览无轨道');
  t.ok(doc.getElementById('overviewEmpty').style.display !== 'none', '空作品显示空提示');
  reset();

  t.section('鼓格点击事件（真实 DOM 事件驱动）');
  reset();
  const cell = doc.querySelector('.drum-row .drum-cells .cell');
  t.ok(!!cell, '找到鼓格 DOM');
  if (cell) {
    const ev = new window.Event('pointerdown', { bubbles: true }); ev.button = 0;
    cell.dispatchEvent(ev);
    t.ok(api.drumGrid.kick[0] > 0, '点击首个鼓格 → drumGrid.kick[0] 点亮');
  }

  t.section('每轨效果链（声像/滤波/混响发送）序列化往返');
  reset();
  const ff = api.fxOf('flute'); ff.pan = -0.5; ff.hp = 200; ff.reverb = 0.4;
  const sfx = api.serialize();
  t.ok(sfx.trackFx && sfx.trackFx.flute, 'serialize 含 flute 的每轨效果');
  // 打乱再载回
  const g = api.fxOf('flute'); g.pan = 0; g.hp = 20; g.reverb = null;
  api.apply(sfx);
  t.close(api.fxOf('flute').pan, -0.5, 1e-6, 'apply 恢复声像');
  t.eq(api.fxOf('flute').hp, 200, 'apply 恢复低切频率');
  t.close(api.fxOf('flute').reverb, 0.4, 1e-6, 'apply 恢复混响发送量');
  t.ok(api.fxOf('bass').reverb == null, '未设定轨的混响=跟随全局(null)');
  const mixHtml = doc.getElementById('mixer').innerHTML;
  t.ok(mixHtml.indexOf('mix-fx') >= 0, '混音台渲染出每轨效果面板');

  t.section('和弦辅助 / 琶音器');
  reset();
  api.setScale(true, 0, 'major');   // C 大调
  const cn = { pitch: 'C4', start: 0, len: 4, vel: 0.9 };
  api.melNotes.flute.push(cn); api.setSelection('flute', [cn]);
  api.chordifySelection(false);     // 叠三和弦 → C·E·G
  const chordPitches = api.melNotes.flute.filter(n => n.start === 0).map(n => n.pitch);
  t.ok(chordPitches.includes('E4') && chordPitches.includes('G4'), 'C大调三和弦叠出 E4/G4');
  reset();
  const an = { pitch: 'C4', start: 0, len: 8, vel: 0.9 };
  api.melNotes.flute.push(an); api.setSelection('flute', [an]);
  api.arpSelection('up');
  t.ok(api.melNotes.flute.length >= 3, '琶音把单音展开为多个音');
  t.ok(new Set(api.melNotes.flute.map(n => n.start)).size >= 2, '琶音各音在时间上错开');

  t.section('键盘无障碍：卷帘光标放 / 删音符 + 虚拟化窗口');
  reset();
  const frows = api.rollRows.flute; const rowC5 = frows.indexOf('C5');
  t.ok(rowC5 >= 0, 'flute 卷帘含 C5 行');
  api.rollCaret.flute = { step: 2, row: rowC5 };
  api.toggleNoteAtCaret('flute');    // 回车放音符
  t.ok(api.melNotes.flute.some(n => n.pitch === 'C5' && n.start === 2), '光标处回车放置音符');
  api.toggleNoteAtCaret('flute');    // 再回车删除
  t.ok(!api.melNotes.flute.some(n => n.pitch === 'C5' && n.start === 2), '再次回车删除该音符');
  // 虚拟化：jsdom 无布局(clientWidth=0) → 隐藏轨不渲染音符 DOM，但数据仍在
  api.melNotes.flute.push({ pitch: 'C5', start: 0, len: 2, vel: 0.9 });
  api.renderRoll('flute');
  const layer = doc.querySelector('#tab-flute .notes');
  t.ok(layer && layer.children.length === 0, '未布局/隐藏轨不生成音符 DOM（虚拟化）');
  t.eq(api.melNotes.flute.length, 1, '虚拟化不影响音符数据');

  t.section('Song 多段编曲（段落切换 / 编排 / 序列化往返）');
  reset();
  api.melNotes.flute.push({ pitch: 'C4', start: 0, len: 2, vel: 0.9 });
  api.addSection(false);            // 新建空段并切过去
  t.eq(api.getSections().length, 2, '新建后共 2 段');
  t.eq(api.getCurSection(), 1, '已切到新段');
  t.eq(api.melNotes.flute.length, 0, '新段旋律为空');
  api.melNotes.flute.push({ pitch: 'E4', start: 0, len: 2, vel: 0.9 });
  api.switchSection(0);
  t.eq(api.melNotes.flute[0] && api.melNotes.flute[0].pitch, 'C4', '切回段1恢复其内容');
  api.getArrangement().length = 0; api.getArrangement().push(0, 1, 0);   // 编排 段1→段2→段1
  const seg = api.buildSongSegs();
  t.eq(seg.segs.length, 3, '编排 3 段 → 3 个片段');
  const song2 = api.serialize();
  t.eq(song2.sections.length, 2, 'serialize 含 2 段');
  t.eq(song2.arrangement.length, 3, 'serialize 含编排(长度3)');
  reset();
  t.eq(api.getSections().length, 1, '清空作品回到单段');
  api.apply(song2);
  t.eq(api.getSections().length, 2, 'apply 恢复 2 段');
  t.eq(api.getArrangement().join(','), '0,1,0', 'apply 恢复编排顺序');
  t.eq(api.melNotes.flute[0] && api.melNotes.flute[0].pitch, 'C4', 'apply 后活动段(段1)内容正确');

  t.section('旧格式(无 sections)向后兼容');
  api.apply({ bars: 1, mel: { flute: [['G4', 0, 2]] }, drums: {} });
  t.eq(api.getSections().length, 1, '旧文件包成单段');
  t.eq(api.melNotes.flute[0].pitch, 'G4', '旧文件旋律正确载入');

  t.section('自动化（速度渐变 / 力度包络）序列化往返');
  reset();
  api.tempoRamp.on = true; api.tempoRamp.endBpm = 160;
  api.dyn.on = true; api.dyn.start = 0.5; api.dyn.end = 1.0;
  const sa = api.serialize();
  t.ok(sa.auto && sa.auto.tempo && sa.auto.tempo.end === 160, 'serialize 含速度渐变(末=160)');
  t.ok(sa.auto.dyn && Math.abs(sa.auto.dyn.start - 0.5) < 1e-6, 'serialize 含力度包络(起=0.5)');
  api.tempoRamp.on = false; api.dyn.on = false;
  api.apply(sa);
  t.ok(api.tempoRamp.on && api.tempoRamp.endBpm === 160, 'apply 恢复速度渐变');
  t.ok(api.dyn.on && Math.abs(api.dyn.end - 1.0) < 1e-6, 'apply 恢复力度包络');
};
