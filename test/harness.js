'use strict';
/* 在 jsdom 里真实加载整个前端（内联 7 个脚本 + 注入 AudioContext mock + 暴露内部 __api），
   供 DOM 交互测试驱动真实的 serialize/apply/encodeMidi/放音符/鼓格等逻辑。 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const PUB = path.join(__dirname, '..', 'public');
const SCRIPTS = ['audio-engine', 'sequencer', 'transport', 'controls', 'export', 'selection', 'app'];

// ---- AudioContext mock（注入到 window，供 ensureAudio/合成/混响使用）----
const MOCK = `
(function(){
  function P(v){ this.value=(v===undefined?0:v); }
  ['setValueAtTime','linearRampToValueAtTime','exponentialRampToValueAtTime','setTargetAtTime','cancelScheduledValues','cancelAndHoldAtTime'].forEach(function(m){ P.prototype[m]=function(){ return this; }; });
  function mkNode(){ return { connect:function(x){ return x||mkNode(); }, disconnect:function(){},
    gain:new P(1), frequency:new P(440), detune:new P(0), Q:new P(1), delayTime:new P(0), pan:new P(0),
    threshold:new P(0), ratio:new P(0), attack:new P(0), release:new P(0), playbackRate:new P(1),
    type:'', curve:null, oversample:'', buffer:null, start:function(){}, stop:function(){} }; }
  function Ctx(){ this.currentTime=0; this.state='suspended'; this.sampleRate=44100; this.destination=mkNode(); }
  Ctx.prototype.createGain=mkNode; Ctx.prototype.createOscillator=mkNode; Ctx.prototype.createBufferSource=mkNode;
  Ctx.prototype.createBiquadFilter=mkNode; Ctx.prototype.createDynamicsCompressor=mkNode; Ctx.prototype.createConvolver=mkNode;
  Ctx.prototype.createDelay=mkNode; Ctx.prototype.createWaveShaper=mkNode; Ctx.prototype.createStereoPanner=mkNode; Ctx.prototype.createMediaStreamDestination=function(){ return { stream:{} }; };
  Ctx.prototype.createAnalyser=function(){ return { fftSize:1024, frequencyBinCount:512, getByteTimeDomainData:function(){}, getFloatTimeDomainData:function(){}, connect:function(x){ return x||mkNode(); }, disconnect:function(){} }; };
  Ctx.prototype.createBuffer=function(ch,len,rate){ return { sampleRate:rate||44100, length:len||1, getChannelData:function(){ return new Float32Array(len||1); } }; };
  Ctx.prototype.decodeAudioData=function(ab,ok){ if(ok) ok({ duration:0.1 }); return Promise.resolve({ duration:0.1 }); };
  Ctx.prototype.resume=function(){ this.state='running'; return Promise.resolve(); };
  window.AudioContext=Ctx; window.webkitAudioContext=Ctx; window.OfflineAudioContext=Ctx;
  window.requestIdleCallback=window.requestIdleCallback||function(cb){ return setTimeout(function(){ cb({timeRemaining:function(){return 0;}}); },0); };
  if(!window.TextEncoder) window.TextEncoder=global.TextEncoder;
})();
`;

// 暴露内部符号给测试（在同一经典脚本全局里执行，能访问 const/let）
const HOOK = `
window.__api={
  serialize:serialize, apply:apply, encodeMidi:encodeMidi, decodeMidi:decodeMidi, encodeMusicXML:encodeMusicXML,
  melNotes:melNotes, drumGrid:drumGrid, melDefs:melDefs, drumDefs:drumDefs,
  INSTRUMENTS:INSTRUMENTS, GROUPS:GROUPS, TAB_IDS:TAB_IDS, SAMPLE_MAP:SAMPLE_MAP, SAMPLE_FILE:SAMPLE_FILE, LOCAL_LIBS:LOCAL_LIBS,
  inScalePc:inScalePc, SCALES:SCALES, setScale:function(on,root,type){ scaleOn=on; scaleRoot=root; scaleType=type; },
  selectNote:selectNote, clearSelection:clearSelection, sel:sel, deleteSelected:deleteSelected,
  copySelection:copySelection, pasteClipboard:pasteClipboard, getClipboard:function(){ return clipboard; },
  loadDrumPreset:loadDrumPreset, genDrumFill:genDrumFill, setBars:setBars,
  getBARS:function(){ return BARS; }, getSTEPS:function(){ return STEPS; },
  setTimeSig:setTimeSig, getTS:function(){ return {num:tsNum,den:tsDen,spb:STEPS_PER_BAR}; },
  parseChord:parseChord, chordOk:chordOk, diatonicChordNames:diatonicChordNames, genAccompaniment:genAccompaniment,
  getChords:function(){ return chords; }, setChords:function(a){ chords=a.slice(); ensureChordsLen(); },
  undo:undo, redo:redo, commit:commit, historyReset:historyReset,
  DRUM_DEFVEL:DRUM_DEFVEL,
  trackFx:trackFx, fxOf:fxOf, rollRows:rollRows,
  chordifySelection:chordifySelection, arpSelection:arpSelection, setSelection:setSelection,
  staccatoSelection:staccatoSelection, legatoSelection:legatoSelection,
  doTrackCopy:doTrackCopy, renderHistoryPanel:renderHistoryPanel, jumpHistory:jumpHistory,
  setRollTool:function(t){ rollTool=t; }, getRollTool:function(){ return rollTool; }, startPaint:startPaint,
  tempoRamp:tempoRamp, dyn:dyn,
  getSections:function(){ return sections; }, getArrangement:function(){ return arrangement; }, getCurSection:function(){ return curSection; },
  switchSection:switchSection, addSection:addSection, deleteSection:deleteSection, renameSection:renameSection,
  buildSongSegs:function(){ buildSongSegs(); return {segs:songSegs, len:songLen}; },
  rollCaret:rollCaret, toggleNoteAtCaret:toggleNoteAtCaret, deleteNoteAtCaret:deleteNoteAtCaret, renderRoll:renderRoll,
  toast:toast
};
`;

function buildHtml() {
  let html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
  // 注入 mock 到 <head> 最前
  html = html.replace('<head>', '<head><script>' + MOCK + '</script>');
  // 把 7 个外部脚本替换为内联，并在末尾追加 HOOK
  SCRIPTS.forEach(name => {
    const code = fs.readFileSync(path.join(PUB, name + '.js'), 'utf8');
    html = html.replace('<script src="' + name + '.js"></script>', '<script>' + code + '</script>');
  });
  // lame.min.js 外部脚本 jsdom 不加载，去掉标签避免告警
  html = html.replace('<script src="lame.min.js"></script>', '');
  // HOOK 放最后（app.js 之后）
  html = html.replace('</body>', '<script>' + HOOK + '</script></body>');
  return html;
}

// 返回 { window, api }；抛错则测试失败
function loadApp() {
  const dom = new JSDOM(buildHtml(), { runScripts: 'dangerously', pretendToBeVisual: true, url: 'http://localhost/' });
  const w = dom.window;
  if (!w.__api) throw new Error('应用未初始化（__api 未暴露）——启动阶段可能抛错');
  return { window: w, api: w.__api, dom };
}

module.exports = { loadApp };

// 直接运行时做一次冒烟
if (require.main === module) {
  try {
    const { api, window } = loadApp();
    console.log('boot OK | melDefs=', Object.keys(api.melDefs).length,
      '| drumDefs=', api.drumDefs.length,
      '| tabs=', window.document.querySelectorAll('.tab').length,
      '| sections=', window.document.querySelectorAll('section[id^="tab-"]').length);
  } catch (e) { console.error('boot FAIL:', e.message); process.exit(1); }
}
