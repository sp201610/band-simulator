"use strict";
/* ================= Play cursor (moving playhead + seekable scrubber) =================
   playPos = current playback position in steps (float). It advances with time while
   playing, and can be dragged via the scrubber to seek. drumRulerCells highlight the
   integer step. */
let playPos=0;
const drumRulerCells=[];
let playAnchorTime=0, playAnchorPos=0;   // playPos = playAnchorPos + (now-playAnchorTime)/stepDur, mod STEPS
function stepDur(){ return 60/bpm/4; }
// draw scrubber handles + roll playlines + drum highlight at a given float step
function drawCursor(posFloat){
  const px=posFloat*STEP_W;
  Object.keys(rollScrub).forEach(k=>{ const h=rollScrub[k]; if(h) h.style.left=px+"px"; });
  Object.keys(rollPlayline).forEach(k=>{ const pl=rollPlayline[k]; if(pl){ pl.style.display=playing?"block":"none"; pl.style.left=px+"px"; } });
  const istep=Math.floor(posFloat)%STEPS;
  if(_lastStickyStep!==istep){ _lastStickyStep=istep; const sp=document.getElementById("stickyPos"); if(sp) sp.textContent=bstep(((istep%STEPS)+STEPS)%STEPS); }
  if(typeof updateOverviewPlayhead==="function") updateOverviewPlayhead(posFloat);   // 总览播放头
  drumRulerCells.forEach((c,i)=>c.classList.toggle("cursor",i===istep));
  if(playing){ drumDefs.forEach(d=>drumCells[d.id]&&drumCells[d.id].forEach((c,i)=>c.classList.toggle("playhead",i===istep))); }
  // 高亮当前正在发声的旋律音符：音符都对齐整数步，只需在步号变化时刷新（避免每帧遍历）
  if(playing){ if(istep!==_lastHiStep){ _lastHiStep=istep; updateNotePlaying(posFloat); } }
  else if(_lastHiStep!==-1){ _lastHiStep=-1; updateNotePlaying(posFloat); }
  // 节拍指示点：每拍（4步）闪一次，小节头(downbeat)更亮
  if(playing){ const beat=Math.floor(istep/stepsPerBeat()); if(beat!==_lastBeat){ _lastBeat=beat; pulseBeat(istep%STEPS_PER_BAR===0); } }
  else _lastBeat=-1;
}
let _lastHiStep=-1, _lastBeat=-1, _lastStickyStep=-2;
function pulseBeat(strong){
  const d=document.getElementById("beatDot"); if(!d) return;
  d.classList.remove("on","strong"); void d.offsetWidth;   // 重触发动画
  d.classList.add("on"); if(strong) d.classList.add("strong");
}
function updateNotePlaying(posFloat){
  Object.keys(rollNotesLayer).forEach(k=>{
    const layer=rollNotesLayer[k]; if(!layer) return;
    const kids=layer.children;
    for(let i=0;i<kids.length;i++){ const nd=kids[i];
      nd.classList.toggle("playing", playing && posFloat>=+nd.dataset.s && posFloat<+nd.dataset.e);
    }
  });
}
// set position (from seek / init). While playing, re-anchor the timeline.
function setPlayPos(posFloat,{reschedule=false}={}){
  playPos=((posFloat%STEPS)+STEPS)%STEPS;
  drawCursor(playPos);
  if(playing && reschedule){
    playAnchorTime=now(); playAnchorPos=playPos; _visT=now();
    nextStep=Math.ceil(playPos-1e-6); nextTime=now()+ (nextStep-playPos)*stepDurAt(wrapStep(nextStep)) + .02;
    clearScheduledVisual();
  }
}
// auto-scroll scrubber+grid so the handle stays visible (只在“跟踪光标”开启时生效)
let followCursor=true;
function followScroll(posFloat){
  if(!followCursor) return;
  const px=posFloat*STEP_W;
  Object.keys(rollScrubScroll).forEach(k=>{
    const sc=rollScrubScroll[k], gsc=rollKeysScroll[k]; if(!sc) return;
    const vw=sc.clientWidth;
    if(px < sc.scrollLeft+20 || px > sc.scrollLeft+vw-20){
      const target=Math.max(0,px-vw/2); sc.scrollLeft=target; if(gsc) gsc.scrollLeft=target;
    }
  });
}
function scrubTo(scrubEl,clientX){
  const r=scrubEl.getBoundingClientRect();
  const pos=Math.max(0,Math.min(STEPS-0.001,(clientX-r.left)/STEP_W));
  setPlayPos(pos,{reschedule:true});
}

/* ================= 循环区间 A/B ================= */
let loopOn=false, loopA=0, loopB=0;                 // A/B 为步号；loopOn 且 A≠B 才生效，否则整曲循环
function loopActive(){ return loopOn && loopA!==loopB; }
function loopLo(){ return loopActive()? Math.max(0,Math.min(STEPS-1,Math.min(loopA,loopB))) : 0; }
function loopHi(){ return loopActive()? Math.max(1,Math.min(STEPS,Math.max(loopA,loopB))) : STEPS; }
function wrapPos(x){ const lo=loopLo(), len=loopHi()-lo; return lo + (((x-lo)%len)+len)%len; }   // 把位置折回 [lo,hi)
function bstep(s){ return (Math.floor(s/STEPS_PER_BAR)+1)+"."+(s%STEPS_PER_BAR+1); }              // 步号→“小节.步”
function updateLoopUI(){
  const on=loopActive(), lo=loopLo(), hi=loopHi();
  drumRulerCells.forEach((c,i)=>c.classList.toggle("loop", on && i>=lo && i<hi));
  const btn=document.getElementById("loopToggle"); if(btn) btn.classList.toggle("on",loopOn);
  const lbl=document.getElementById("loopLabel");
  if(lbl) lbl.textContent = (loopA!==loopB) ? ("A "+bstep(Math.min(loopA,loopB))+" – B "+bstep(Math.max(loopA,loopB))+(loopOn?"":"（已关）")) : "未设定";
  if(typeof refreshRollLoopBands==="function") refreshRollLoopBands();   // 卷帘标尺上的 A–B 色带
}

/* ================= Scheduler ================= */
let playing=false, nextStep=0, nextTime=0, timer=null, rafId=0, metro=false, bpm=104, swing=8;
const LOOKAHEAD=.025, SCHEDULE_AHEAD=.1;
/* ---- 自动化：速度渐变（渐快/渐慢） & 力度包络（渐强/渐弱 · 段落强弱） ----
   两者都按【网格位置】线性过渡（随循环重复，与真实时间无关，更贴合音乐结构）。默认关闭时行为与恒速一致。 */
const tempoRamp={on:false, endBpm:104};                 // on 时全曲从 bpm 线性过渡到 endBpm
const dyn={on:false, start:0.6, end:1.0};               // on 时力度系数从 start 过渡到 end（作用于音符与鼓）
function bpmAt(step){ if(!tempoRamp.on||STEPS<=1) return bpm; const x=Math.max(0,Math.min(1,step/(STEPS-1))); return bpm+(tempoRamp.endBpm-bpm)*x; }
function stepDurAt(step){ return 60/bpmAt(step)/4; }
function dynAt(step){ if(!dyn.on||STEPS<=1) return 1; const x=Math.max(0,Math.min(1,step/(STEPS-1))); return Math.max(0.05, dyn.start+(dyn.end-dyn.start)*x); }
let _visT=0;   // 上一帧音频时钟（变速时用增量积分推进光标）
// 从当前 playPos 出发按 dt 秒推进浮动位置（支持变速 stepDurAt 与 A/B 循环折回）
function advancePosWrapped(pos, dt){
  const lo=loopLo(), hi=loopHi(); let p=pos, guard=0;
  while(dt>1e-9 && guard++<200000){
    const si=((Math.floor(p)%STEPS)+STEPS)%STEPS, sd=stepDurAt(si);
    const remain=(Math.floor(p)+1-p)*sd;
    if(dt<remain){ p+=dt/sd; dt=0; }
    else { dt-=remain; p=Math.floor(p)+1; if(p>=hi) p=lo; }
  }
  return p;
}
function wrapStep(s){ const lo=loopLo(), len=loopHi()-lo; return lo + (((s-lo)%len)+len)%len; }

/* ---- Song 模式：按 arrangement 顺序把各段落连奏成整曲（恒速，不走 A/B 循环 / 速度渐变） ---- */
let songSegs=[], songLen=0, songPos=0, _lastSongSeg=-1;
function buildSongSegs(){ songSegs=[]; let acc=0;
  arrangement.forEach(pat=>{ const s=sections[pat]; if(!s) return; const snap=s.snap; const bars=(snap&&snap.bars)||1; const len=bars*STEPS_PER_BAR;
    songSegs.push({pat,start:acc,len}); acc+=len; });
  songLen=acc;
}
function songSegIndexAt(step){ for(let i=0;i<songSegs.length;i++){ const sg=songSegs[i]; if(step>=sg.start && step<sg.start+sg.len) return i; } return -1; }
function scheduleSongStep(absStep,t){
  const si=songSegIndexAt(absStep); if(si<0) return; const sg=songSegs[si], snap=sections[sg.pat].snap; if(!snap) return;
  const local=absStep-sg.start, sd=stepDur(), sw=(absStep%2===1)? sd*(swing/100):0, tt=t+sw;
  drumDefs.forEach(d=>{ const dv=(snap.drums[d.id]||[])[local]; if(dv && isAudible(d.id)) d.trig(tt,dv*volOf(d.id)); });
  Object.keys(snap.mel).forEach(k=>{ if(!isAudible(k)||!melDefs[k]) return; const voice=melDefs[k].voice;
    snap.mel[k].forEach(n=>{ if(n.start===local) playTone(freq(n.pitch),tt,Math.max(.08,n.len*sd*0.96),voice,noteVel(n)*volOf(k),k); }); });
  if(metro && absStep%stepsPerBeat()===0) rim(t, absStep===0?1:.5);
}
function scheduler(){
  while(nextTime < now()+SCHEDULE_AHEAD){
    if(songMode){
      if(nextStep>=songLen){ if(!songLoop){ break; } nextStep=0; }
      scheduleSongStep(nextStep, nextTime);
      nextTime+=stepDur(); nextStep++;
    } else {
      const ws=wrapStep(nextStep);
      scheduleStep(ws, nextTime);
      nextTime+=stepDurAt(ws); nextStep++;
    }
  }
  if(songMode && !songLoop && nextStep>=songLen && nextTime<now()+SCHEDULE_AHEAD){ /* 到曲尾：等尾音后停 */ }
  timer=setTimeout(scheduler,LOOKAHEAD*1000);
}
// 播放全曲：从头按 arrangement 连奏
function playFullSong(){
  ensureAudio(); if(AC.state==="suspended") AC.resume();
  captureSection(curSection); buildSongSegs();
  if(!songLen){ toast("请先在「歌曲编排」里加入段落"); return; }
  // 预加载整曲用到的采样
  sections.forEach(s=>{ if(!s.snap) return; Object.keys(s.snap.mel).forEach(k=>{ if(melDefs[k] && s.snap.mel[k].length) ensureSoundfont(melDefs[k].voice); }); });
  if(playing) pause();
  songMode=true; playing=true; songPos=0; _lastSongSeg=-1;
  playAnchorTime=now()+.05; _visT=playAnchorTime;
  nextStep=0; nextTime=playAnchorTime;
  Object.keys(rollPlayline).forEach(k=>rollPlayline[k]&&(rollPlayline[k].style.display="none"));
  drumDefs.forEach(d=>drumCells[d.id]&&drumCells[d.id].forEach(c=>c.classList.remove("playhead")));
  scheduler(); rafId=requestAnimationFrame(visualLoop);
  setPlayBtns(true);
  toast("▶ 播放全曲（"+arrangement.length+" 段 · "+(songLen/STEPS_PER_BAR)+" 小节）");
}
function scheduleStep(step,t){
  const sd=stepDurAt(step);
  const sw=(step%2===1)? sd*(swing/100) : 0;
  const tt=t+sw;
  const dg=dynAt(step);
  drumDefs.forEach(d=>{ const dv=drumGrid[d.id][step]; if(dv && isAudible(d.id)) d.trig(tt,dv*volOf(d.id)*dg); });
  Object.keys(melNotes).forEach(k=>{
    if(!isAudible(k)) return;
    const voice=melDefs[k].voice;
    melNotes[k].forEach(n=>{ if(n.start===step) playTone(freq(n.pitch),tt,Math.max(.08,n.len*sd*0.96),voice,noteVel(n)*volOf(k)*dg,k); });
  });
  if(metro && step%stepsPerBeat()===0) rim(t, step===0?1:.5);
}
// smooth visual loop: derive playPos from audio clock
function visualLoop(){
  if(!playing) return;
  if(songMode){
    const elapsed=(now()-playAnchorTime)/stepDur();
    if(!songLoop && elapsed>=songLen){ stopSong(); return; }
    songPos=((elapsed%songLen)+songLen)%songLen;
    const si=songSegIndexAt(Math.floor(songPos));
    if(si!==_lastSongSeg){ _lastSongSeg=si; if(typeof highlightArrange==="function") highlightArrange(si);
      const sp=document.getElementById("stickyPos"); const sg=songSegs[si];
      if(sp&&sg) sp.textContent="▶ "+((sections[sg.pat]&&sections[sg.pat].name)||("段"+(si+1))); }
    rafId=requestAnimationFrame(visualLoop); return;
  }
  if(tempoRamp.on){ const t=now(); const dt=Math.max(0,t-_visT); _visT=t; playPos=advancePosWrapped(playPos,dt); }
  else { const elapsed=(now()-playAnchorTime)/stepDur(); playPos=wrapPos(playAnchorPos+elapsed); }
  drawCursor(playPos); followScroll(playPos);
  rafId=requestAnimationFrame(visualLoop);
}
function stopSong(){ songMode=false; pause(); if(typeof highlightArrange==="function") highlightArrange(-1); _lastSongSeg=-1; }
function clearScheduledVisual(){ /* placeholder for symmetry */ }
function play(){ ensureAudio(); if(AC.state==="suspended") AC.resume();
  // 预加载所有含音符的乐器采样，避免开头几个音回退成合成
  Object.keys(melNotes).forEach(k=>{ if(melNotes[k].length && melDefs[k]) ensureSoundfont(melDefs[k].voice); });
  playing=true;
  if(loopActive() && (playPos<loopLo() || playPos>=loopHi())) playPos=loopLo();   // 循环开启时从区间内起播
  playAnchorTime=now()+.05; playAnchorPos=playPos; _visT=playAnchorTime;
  nextStep=Math.ceil(playPos-1e-6); nextTime=playAnchorTime+(nextStep-playPos)*stepDurAt(wrapStep(nextStep));
  scheduler(); rafId=requestAnimationFrame(visualLoop);
  setPlayBtns(true); }
// 同步页面上所有“播放/暂停”按钮的文字与状态（顶部 + 各卷帘工具栏）
function setPlayBtns(on){ document.querySelectorAll(".js-playbtn").forEach(b=>{
  b.textContent=on?"⏸ 暂停":"▶ 播放"; b.classList.toggle("on",on); }); }
// 暂停：停在当前位置，光标不动
function pause(){ playing=false; clearTimeout(timer); cancelAnimationFrame(rafId);
  if(songMode){ songMode=false; if(typeof highlightArrange==="function") highlightArrange(-1); _lastSongSeg=-1; }
  drumDefs.forEach(d=>drumCells[d.id]&&drumCells[d.id].forEach(c=>c.classList.remove("playhead")));
  Object.keys(rollPlayline).forEach(k=>rollPlayline[k]&&(rollPlayline[k].style.display="none"));
  drawCursor(playPos);
  setPlayBtns(false); }
// 停止：停下并把光标归位到开头
function stop(){ pause(); playPos=0; drawCursor(0); }
// 从头开始：光标归零并立即播放
function restart(){ if(playing) pause(); playPos=0; drawCursor(0); play(); }
// 事件委托：任意“从头/播放/停止”按钮（含卷帘工具栏里的副本）都生效
document.addEventListener("click",e=>{
  if(e.target.closest(".js-playbtn")){ playing?pause():play(); }
  else if(e.target.closest(".js-stop")){ stop(); }
  else if(e.target.closest(".js-restart")){ restart(); }
});
/* 循环区间 A/B 控件 */
function reanchorLoop(){ if(playing) setPlayPos(playPos,{reschedule:true}); }   // 播放中改动循环，重挂时间线
document.getElementById("loopSetA").addEventListener("click",()=>{ loopA=Math.max(0,Math.min(STEPS-1,Math.round(playPos))); if(loopB<=loopA) loopB=Math.min(STEPS,loopA+STEPS_PER_BAR); loopOn=true; updateLoopUI(); reanchorLoop(); toast("循环起点 A = 第 "+bstep(loopA)); });
document.getElementById("loopSetB").addEventListener("click",()=>{ loopB=Math.max(1,Math.min(STEPS,Math.round(playPos))); if(loopB<=loopA) loopA=Math.max(0,loopB-STEPS_PER_BAR); loopOn=true; updateLoopUI(); reanchorLoop(); toast("循环终点 B = 第 "+bstep(loopB)); });
document.getElementById("loopToggle").addEventListener("click",()=>{ loopOn=!loopOn; updateLoopUI(); reanchorLoop(); toast(loopActive()?"循环已开启":"循环已关闭"); });
document.getElementById("loopClear").addEventListener("click",()=>{ loopOn=false; loopA=loopB=0; updateLoopUI(); reanchorLoop(); toast("已清除循环区间"); });
