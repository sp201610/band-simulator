"use strict";
/* ================= Data model =================
   时间基础：内部仍以 1/16 步为原子单位（step），但每小节步数随【拍号】变化：
   STEPS_PER_BAR = tsNum * 16/tsDen（4/4=16, 3/4=12, 2/4=8, 5/4=20, 6/8=12, 7/8=14, 9/8=18…）。
   1 步 = 一个十六分音符 = 四分音符/4，与拍号无关，所以 stepDur / MIDI(每步120tick) 都不变；
   变的只是"一小节里有多少步"与"一拍=多少步"。三连音/更细网格是后续阶段（需换更细的内部分辨率）。 */
const MAX_BARS=256, BASE_STEP_W=30;
let STEP_W=BASE_STEP_W;                 // 每步像素宽（横向缩放时变化，与 CSS --stepw 同步）
const DEFAULT_VEL=0.9;                  // 默认力度（保持与原固定音量一致）
function noteVel(n){ return (n && n.vel!=null) ? n.vel : DEFAULT_VEL; }   // 兼容旧数据：缺省即默认力度
let tsNum=4, tsDen=4;                   // 拍号（分子 / 分母）
let STEPS_PER_BAR=16;                   // = tsNum*16/tsDen
function stepsPerBeat(){ return 16/tsDen; }   // 一拍（分母单位）= 多少个 1/16 步
const TS_PRESETS=[[4,4],[3,4],[2,4],[5,4],[6,8],[7,8],[9,8],[12,8],[6,4],[3,8]];
function computeSPB(n,d){ return Math.max(1,Math.round(n*16/d)); }
let BARS=1, STEPS=BARS*STEPS_PER_BAR;
const drumDefs=[
  {id:"kick",     name:"低音大鼓",color:"#6ee7ff",trig:(t,v)=>kick(t,v)},
  {id:"snare",    name:"小军鼓",  color:"#ff6ec7",trig:(t,v)=>snare(t,v)},
  {id:"sidestick",name:"边击",    color:"#fda4af",trig:(t,v)=>rim(t,v)},
  {id:"clap",     name:"拍手",    color:"#f0abfc",trig:(t,v)=>clap(t,v)},
  {id:"sticks",   name:"鼓棒对敲",color:"#fcd34d",trig:(t,v)=>sticks(t,v)},
  {id:"tom",      name:"嗵鼓",    color:"#ffd166",trig:(t,v)=>tom(t,v)},
  {id:"hihat",    name:"闭镲",    color:"#a78bfa",trig:(t,v)=>hihat(t,v,false)},
  {id:"openhat",  name:"开镲",    color:"#c4b5fd",trig:(t,v)=>hihat(t,v,true)},
  {id:"ride",     name:"叮叮镲",  color:"#5eead4",trig:(t,v)=>ride(t,v)},
  {id:"crash",    name:"吊镲",    color:"#93c5fd",trig:(t,v)=>crash(t,v)},
];
const drumGrid={}; drumDefs.forEach(d=>drumGrid[d.id]=new Array(STEPS).fill(0));   // 0=不响；>0=力度

// 由 INSTRUMENTS（audio-engine.js 的单一数据源）生成各轨定义 / 音符容器 / 默认时值
const melDefs={}, melNotes={}, defaultLen={};
INSTRUMENTS.forEach(it=>{ const id=it.id;
  melDefs[id]={name:it.name, voice:it.voice||id, color:it.color, lo:it.lo, hi:it.hi, chord:!!it.chord};
  melNotes[id]=[]; defaultLen[id]=it.len; });
const rollRows={};                                          // trackId -> [notes high..low]
Object.keys(melDefs).forEach(k=>rollRows[k]=rangeNotes(melDefs[k].lo,melDefs[k].hi));
// 动态生成【乐器种类】一级 Tab（插在「鼓组」与「混音台」之间）+ 全部乐器卷帘 section（隐藏，按需显示）
(function buildInstrumentTabs(){
  const tabsWrap=document.getElementById("tabsL1");
  const mixTab=tabsWrap&&tabsWrap.querySelector('[data-l1="mix"]');
  const mixSec=document.getElementById("tab-mix");
  if(!tabsWrap||!mixTab||!mixSec) return;
  GROUPS.forEach(g=>{
    const b=document.createElement("button"); b.className="tab"; b.dataset.l1=g.key; b.textContent=g.emoji+" "+g.name; b.setAttribute("role","tab");
    tabsWrap.insertBefore(b, mixTab);
  });
  INSTRUMENTS.forEach(it=>{
    const s=document.createElement("section"); s.id="tab-"+it.id; s.className="panel hidden";
    mixSec.parentNode.insertBefore(s, mixSec);
  });
})();

/* ================= Drum presets ================= */
// 每字符=一步的力度档 0..9（0=不响，9=重音，5≈弱音ghost）；未列的鼓件自动清空。
// 各预设尽量用上更多鼓件（开/闭镲、叮叮镲、边击、鼓棒/clave、拍手、嗵鼓、吊镲）且保持地道：
//   边击(sidestick)=民谣/雷鬼/拉丁的交叉击；鼓棒(sticks)=拉丁 clave / 军鼓杆击；吊镲(crash)只在乐段开头点一下。
const drumPresets={
  // 摇滚：底鼓+军鼓 backbeat，闭镲 8 分带强弱，段尾开镲推一下，段首一记吊镲
  rock:  {kick:"8000800080008080",snare:"0000800000008000",hihat:"7050705070507000",openhat:"0000000000000070",crash:"9000000000000000"},
  // 放克：切分底鼓 + 军鼓 ghost 音，16 分闭镲带重音，段尾开镲
  funk:  {kick:"8006008006008000",snare:"0004800400508040",hihat:"8565856585658565",openhat:"0000000000000080"},
  // 流行：拍手叠军鼓做 backbeat，闭镲 8 分，段尾开镲收尾
  pop:   {kick:"8000006080000000",snare:"0000800000008000",clap:"0000800000008000",hihat:"7060706070607060",openhat:"0000000000000007"},
  // 嘻哈：稀疏底鼓，拍手叠军鼓，摇摆 16 分闭镲，中段一记开镲
  hiphop:{kick:"8000006080000000",snare:"0000800000008000",clap:"0000800000008000",hihat:"8064806480648064",openhat:"0000000000800000"},
  // 拉丁：鼓棒敲 3-2 son clave，边击 backbeat，8 分闭镲，段尾轻嗵鼓
  latin: {kick:"8000006080000060",sticks:"8008008000808000",sidestick:"0000800000008000",hihat:"8080808080808080",tom:"0000000000000060"},
  // 迪斯科：四踩底鼓，每个反拍开镲，拍手叠军鼓，段首吊镲
  disco: {kick:"8000800080008000",snare:"0000800000008000",clap:"0000800000008000",hihat:"8000800080008000",openhat:"0080008000800080",crash:"9000000000000000"},
  // 爵士：叮叮镲 swing 骨架，脚踩闭镲在 2/4，轻底鼓垫音，边击做 comp 点缀
  jazz:  {ride:"9060806090608060",hihat:"0000800000008000",kick:"3000000030000000",sidestick:"0000005000500000"},
  // 雷鬼 one-drop：底鼓+军鼓落在第 3 拍，反拍闭镲 skank，段尾开镲
  reggae:{kick:"0000000080000000",snare:"0000000080000000",hihat:"0070007000700070",openhat:"0000000000000070"},
  // 进行曲：四分底鼓，军鼓行进滚奏，鼓棒杆击在 2/4，段首吊镲
  march: {kick:"8000800080008000",snare:"8080808080808088",sticks:"0000900000009000",crash:"9000000000000000"},
  // 民谣：柔和底鼓，边击交叉击做 backbeat，叮叮镲四分，弱闭镲反拍
  ballad:{kick:"8000000080000000",sidestick:"0000800000008000",ride:"7000700070007000",hihat:"0040004000400040"},
};
function loadDrumPreset(name){
  const p=drumPresets[name]; if(!p) return;
  drumDefs.forEach(d=>{ const s=p[d.id]||"";
    for(let i=0;i<STEPS;i++){
      // 吊镲只在第一小节点一下（乐段起始），不每小节都炸，避免违和
      const c = (d.id==="crash") ? (i<STEPS_PER_BAR ? (s[i]||"0") : "0") : (s.length? s[i%s.length] : "0");
      const n=+c||0; drumGrid[d.id][i]= n>0 ? n/9 : 0;
    } });
  renderDrums();
}

/* ================= Build Drums UI (rebuildable for variable length) ================= */
// 拖动时的浮动提示（小节.步 / 音名 / 时长）
let dragTipEl=null;
function showDragTip(x,y,text){
  if(!dragTipEl){ dragTipEl=document.createElement("div"); dragTipEl.className="dragtip"; document.body.appendChild(dragTipEl); }
  dragTipEl.textContent=text; dragTipEl.style.display="block";
  dragTipEl.style.left=Math.min(window.innerWidth-160,x+14)+"px"; dragTipEl.style.top=(y+16)+"px";
}
function hideDragTip(){ if(dragTipEl) dragTipEl.style.display="none"; }
let keyAudition=false;   // 在钢琴键上按住时=true，拖过琴键连续试听（滑音）
let drumCells={};
// 鼓格拖动刷状态：按下起笔，松开提交一步 Undo
let drumPaint={active:false,id:null,value:0};
function applyDrumPaint(d,i,v){ if(drumGrid[d.id][i]===v) return; drumGrid[d.id][i]=v; paintDrumCell(d,i); if(v) d.trig(now(),v); }
document.addEventListener("pointerup",()=>{ keyAudition=false; if(drumPaint.active){ drumPaint.active=false; commit(); } });
function buildDrums(){
  const area=document.getElementById("drumArea"); area.innerHTML="";
  const scroll=document.createElement("div"); scroll.className="drum-scroll";
  const inner=document.createElement("div"); inner.className="drum-inner";
  // bar-number row (小节编号)
  const barRow=document.createElement("div"); barRow.className="drum-ruler bar-ruler";
  const bname=document.createElement("div"); bname.className="drum-name"; barRow.appendChild(bname);
  const bcells=document.createElement("div"); bcells.className="drum-cells";
  for(let b=0;b<BARS;b++){ const bc=document.createElement("div"); bc.className="bar-cell";
    bc.textContent="第 "+(b+1)+" 小节"; bcells.appendChild(bc); }
  barRow.appendChild(bcells); inner.appendChild(barRow);
  // step-number row (每小节第 1–16 步)
  const ruler=document.createElement("div"); ruler.className="drum-ruler";
  const rname=document.createElement("div"); rname.className="drum-name"; ruler.appendChild(rname);
  const rcells=document.createElement("div"); rcells.className="drum-cells";
  drumRulerCells.length=0;
  for(let i=0;i<STEPS;i++){ const sib=i%STEPS_PER_BAR;
    const s=document.createElement("div"); s.className="ruler-cell"+((sib%stepsPerBeat()===0)?" beat":"")+((sib===0)?" barstart":"");
    s.textContent=sib+1; s.style.cursor="pointer";
    s.title="第 "+(Math.floor(i/STEPS_PER_BAR)+1)+" 小节·第 "+(sib+1)+" 步 — 点此从这里开始播放";
    const idx=i; s.addEventListener("click",()=>{ ensureAudio(); if(AC&&AC.state==="suspended")AC.resume(); setPlayPos(idx,{reschedule:true}); });
    rcells.appendChild(s); drumRulerCells.push(s); }
  ruler.appendChild(rcells); inner.appendChild(ruler);
  // rows
  drumCells={};
  drumDefs.forEach(d=>{
    const row=document.createElement("div"); row.className="drum-row";
    const nm=document.createElement("div"); nm.className="drum-name";
    nm.innerHTML=`<span class="dot" style="background:${d.color}"></span>${d.name}`;
    nm.title="右键：把该鼓件的节奏复制到另一件鼓";
    nm.addEventListener("contextmenu",e=>{ e.preventDefault(); if(typeof showTrackCopyMenu==="function") showTrackCopyMenu(e.clientX,e.clientY,"drum",d.id); });
    const cells=document.createElement("div"); cells.className="drum-cells";
    drumCells[d.id]=[];
    for(let i=0;i<STEPS;i++){
      const c=document.createElement("div"); c.className="cell"+((i%stepsPerBeat()===0)?" beat":"");
      const idx=i;
      // 拖动刷：按下决定画上（默认力度）还是擦除(0)，拖过同一行的格子跟随该状态连续绘制
      c.addEventListener("pointerdown",e=>{ e.preventDefault(); ensureAudio(); if(AC.state==="suspended")AC.resume();
        const v=drumGrid[d.id][idx] ? 0 : DRUM_DEFVEL; drumPaint={active:true,id:d.id,value:v}; applyDrumPaint(d,idx,v); });
      c.addEventListener("pointerenter",()=>{ if(drumPaint.active && drumPaint.id===d.id) applyDrumPaint(d,idx,drumPaint.value); });
      // 滚轮调该鼓格力度（向下滚到 0 即熄灭）
      c.addEventListener("wheel",e=>{ e.preventDefault(); e.stopPropagation(); ensureAudio();
        let vel=Math.max(0,Math.min(1,(drumGrid[d.id][idx]||0)+(e.deltaY<0?0.1:-0.1)));
        drumGrid[d.id][idx]=vel; paintDrumCell(d,idx); if(vel && e.deltaY<0) d.trig(now(),vel); scheduleVelCommit(); },{passive:false});
      cells.appendChild(c); drumCells[d.id].push(c);
    }
    row.appendChild(nm); row.appendChild(cells); inner.appendChild(row);
  });
  scroll.appendChild(inner); area.appendChild(scroll);
  renderDrums();
  if(typeof updateLoopUI==="function") updateLoopUI();   // 重建标尺后恢复循环区间高亮
}
function paintDrumCell(d,i){
  const c=drumCells[d.id][i]; if(!c) return; const vel=drumGrid[d.id][i]||0, on=vel>0;
  c.classList.toggle("on",on);
  c.style.background=on?d.color:""; c.style.borderColor=on?d.color:"";
  c.style.opacity = on ? (0.4+0.6*vel).toFixed(2) : "";   // 力度越大越亮
  c.title = on ? "力度 "+Math.round(vel*100)+"%（滚轮调）" : "";
}
function renderDrums(){ drumDefs.forEach(d=>{ for(let i=0;i<STEPS;i++) paintDrumCell(d,i); }); }

/* ================= Length control (arbitrary bars) ================= */
function updateBarLabel(){ const el=document.getElementById("barLabel"); if(el) el.textContent=BARS+" 小节 · "+tsNum+"/"+tsDen+" · "+STEPS+" 步";
  const ts=document.getElementById("tsLabel"); if(ts) ts.textContent=tsNum+"/"+tsDen; }
// 改拍号：重算每小节步数，重排各容器长度、裁剪越界内容、重建 UI
function setTimeSig(n,d){
  if(![2,4,8,16].includes(d)) d=4; n=Math.max(1,Math.min(19,n|0));
  tsNum=n; tsDen=d; STEPS_PER_BAR=computeSPB(n,d); STEPS=BARS*STEPS_PER_BAR;
  drumDefs.forEach(dd=>{ const a=drumGrid[dd.id]; while(a.length<STEPS) a.push(0); a.length=STEPS; });
  Object.keys(melNotes).forEach(k=>{ melNotes[k]=melNotes[k].filter(nn=>nn.start<STEPS);
    melNotes[k].forEach(nn=>{ if(nn.start+nn.len>STEPS) nn.len=Math.max(1,STEPS-nn.start); }); });
  buildDrums(); Object.keys(melDefs).forEach(k=>{ resizeRoll(k); renderRoll(k); });
  if(playPos>=STEPS) playPos=0; setPlayPos(playPos,{reschedule:playing});
  ensureChordsLen(); if(typeof renderChordLane==="function") renderChordLane();
  updateBarLabel();
  const sel=document.getElementById("tsSel"); if(sel) sel.value=tsNum+"/"+tsDen;
}
function setBars(n){
  n=Math.max(1,Math.min(MAX_BARS,n)); BARS=n; STEPS=BARS*STEPS_PER_BAR;
  drumDefs.forEach(d=>{ const a=drumGrid[d.id]; while(a.length<STEPS) a.push(0); a.length=STEPS; });
  Object.keys(melNotes).forEach(k=>{ melNotes[k]=melNotes[k].filter(nn=>nn.start<STEPS);
    melNotes[k].forEach(nn=>{ if(nn.start+nn.len>STEPS) nn.len=Math.max(1,STEPS-nn.start); }); });
  buildDrums();
  Object.keys(melDefs).forEach(k=>{ resizeRoll(k); renderRoll(k); });
  if(playPos>=STEPS) playPos=0;
  setPlayPos(playPos,{reschedule:playing});
  ensureChordsLen(); if(typeof renderChordLane==="function") renderChordLane();
  updateBarLabel();
}

/* ================= 段落 / 歌曲结构（Song 模式） =================
   每段 = 一份独立的 {名称, 小节数, 旋律, 鼓} 快照；「活动段」内容就绑定在 melNotes/drumGrid/BARS 上，
   切换段落 = 把活动段存回其快照、载入目标段快照并重建卷帘。混音 / 效果 / 速度 / 自动化为全曲共享，不随段落变。 */
let sections=[{name:"段落 1", snap:null}];
let curSection=0;
let arrangement=[0];               // 歌曲编排：段落索引的有序序列（可重复）
let songMode=false, songLoop=false; // songMode：正在按 arrangement 连奏整曲
function emptySnap(){ const mel={}; Object.keys(melDefs).forEach(k=>mel[k]=[]); const drums={}; drumDefs.forEach(d=>drums[d.id]=new Array(STEPS_PER_BAR).fill(0)); return {bars:1,mel,drums,chords:[]}; }
function snapshotLive(){
  const mel={}; Object.keys(melNotes).forEach(k=>mel[k]=melNotes[k].map(n=>({pitch:n.pitch,start:n.start,len:n.len,vel:noteVel(n)})));
  const drums={}; drumDefs.forEach(d=>drums[d.id]=drumGrid[d.id].slice());
  ensureChordsLen();
  return {bars:BARS, mel, drums, chords:chords.slice()};
}
function captureSection(idx){ if(sections[idx]) sections[idx].snap=snapshotLive(); }
// 把某段快照载入活动编辑区（沿用重建卷帘/鼓格的方式，只动 mel/drums/bars）
function loadSectionSnap(snap){
  snap=snap||emptySnap();
  BARS=Math.max(1,Math.min(MAX_BARS,snap.bars||1)); STEPS=BARS*STEPS_PER_BAR;
  drumDefs.forEach(d=>{ const a=(snap.drums&&snap.drums[d.id])||[]; const g=new Array(STEPS).fill(0);
    for(let i=0;i<STEPS;i++) g[i]=a[i]||0; drumGrid[d.id]=g; });
  Object.keys(melNotes).forEach(k=>{ const arr=(snap.mel&&snap.mel[k])||[];
    melNotes[k]=arr.map(n=>({pitch:n.pitch,start:n.start,len:Math.max(1,n.len),vel:(n.vel==null?DEFAULT_VEL:n.vel)})).filter(n=>n.start<STEPS); });
  chords=((snap.chords)||[]).slice(); ensureChordsLen();
  buildDrums(); Object.keys(melDefs).forEach(k=>{ resizeRoll(k); renderRoll(k); });
  if(typeof renderChordLane==="function") renderChordLane();
  updateBarLabel();
}
function switchSection(idx){
  if(idx<0||idx>=sections.length) return;
  captureSection(curSection); curSection=idx;
  if(!sections[idx].snap) sections[idx].snap=emptySnap();
  loadSectionSnap(sections[idx].snap);
  if(typeof sel!=="undefined"){ sel.track=null; sel.notes=new Set(); } if(typeof hideSelMenu==="function") hideSelMenu();
  playPos=0; setPlayPos(0,{reschedule:playing});
  if(typeof renderSectionsUI==="function"){ renderSectionsUI(); renderArrangeUI(); }
}
function addSection(dupCurrent){
  captureSection(curSection);
  sections.push({name:"段落 "+(sections.length+1), snap: dupCurrent?snapshotLive():emptySnap()});
  switchSection(sections.length-1); commit();
  toast(dupCurrent?"已复制为新段落":"已新建空段落");
}
function deleteSection(idx){
  if(sections.length<=1){ toast("至少保留一个段落"); return; }
  const nm=sections[idx].name;
  sections.splice(idx,1);
  arrangement=arrangement.filter(i=>i!==idx).map(i=>i>idx?i-1:i); if(!arrangement.length) arrangement=[0];
  if(curSection>idx) curSection--; else if(curSection>=sections.length) curSection=sections.length-1;
  loadSectionSnap(sections[curSection].snap);
  if(typeof renderSectionsUI==="function"){ renderSectionsUI(); renderArrangeUI(); }
  commit(); toast("已删除「"+nm+"」");
}
function renameSection(idx,name){ if(sections[idx] && name){ sections[idx].name=name;
  if(typeof renderSectionsUI==="function"){ renderSectionsUI(); renderArrangeUI(); } commit(); } }

/* ================= Mixer: per-track mute / solo ================= */
const _grpName={}; GROUPS.forEach(g=>_grpName[g.key]=g.emoji+" "+g.name);
const allTracks=[
  ...drumDefs.map(d=>({id:d.id,name:d.name,color:d.color,group:"🥁 鼓组"})),
  ...INSTRUMENTS.map(it=>({id:it.id,name:it.name,color:it.color,group:_grpName[it.group]||"乐器"}))
];
const muted=new Set(), soloed=new Set();
const trackVol={}; allTracks.forEach(t=>trackVol[t.id]=1);   // 每轨音量系数（1=100%）
function volOf(id){ const v=trackVol[id]; return (v==null)?1:v; }
// 主音轨 id（null=无）。主音记录每小节第1步与第9步的音，作为和弦生成根据
let rootId=null;
function isAudible(id){ if(soloed.size) return soloed.has(id); return !muted.has(id); }
function buildMixer(){
  const el=document.getElementById("mixer"); el.innerHTML=""; let lastGroup="", body=null;
  allTracks.forEach(t=>{
    if(t.group!==lastGroup){ lastGroup=t.group;
      const det=document.createElement("details"); det.className="mix-group-det"; det.open=(t.group==="🥁 鼓组");   // 默认只展开鼓组，其余折叠
      const sm=document.createElement("summary"); sm.textContent=t.group; det.appendChild(sm);
      body=document.createElement("div"); body.className="mix-group-body"; det.appendChild(body); el.appendChild(det);
    }
    const wrap2=document.createElement("div"); wrap2.className="mix-rowwrap";
    const row=document.createElement("div"); row.className="mix-row";
    const nm=document.createElement("div"); nm.className="mname";
    nm.innerHTML=`<span class="mdot" style="background:${t.color}"></span>${t.name}`;
    const mute=document.createElement("button"); mute.className="mbtn mute"+(muted.has(t.id)?" on":""); mute.textContent="🔇 静音";
    mute.addEventListener("click",()=>{ muted.has(t.id)?muted.delete(t.id):muted.add(t.id); mute.classList.toggle("on"); });
    const solo=document.createElement("button"); solo.className="mbtn solo"+(soloed.has(t.id)?" on":""); solo.textContent="🎧 独奏";
    solo.addEventListener("click",()=>{ soloed.has(t.id)?soloed.delete(t.id):soloed.add(t.id); solo.classList.toggle("on"); });
    // 音量调节：0–150%，1=100%
    const vwrap=document.createElement("div"); vwrap.className="mvol";
    const vval=document.createElement("b"); vval.className="mvol-val"; vval.textContent=Math.round(volOf(t.id)*100)+"%";
    const vsl=document.createElement("input"); vsl.type="range"; vsl.min="0"; vsl.max="150"; vsl.step="5";
    vsl.value=Math.round(volOf(t.id)*100); vsl.title="音量";
    vsl.addEventListener("input",()=>{ trackVol[t.id]=(+vsl.value)/100; vval.textContent=vsl.value+"%"; });
    vwrap.appendChild(vsl); vwrap.appendChild(vval);
    // 效果链展开按钮（声像/低切/高切/混响/延迟）
    const fxPanel=buildFxPanel(t.id);
    const fxBtn=document.createElement("button"); fxBtn.className="mbtn fx"+(fxIsDefault(trackFx[t.id])?"":" on"); fxBtn.textContent="🎛️ 效果";
    fxBtn.title="声像 / 低切高切滤波 / 混响·延迟发送";
    fxBtn.addEventListener("click",()=>{ fxPanel.classList.toggle("open"); });
    row.appendChild(nm); row.appendChild(vwrap); row.appendChild(mute); row.appendChild(solo); row.appendChild(fxBtn);
    wrap2.appendChild(row); wrap2.appendChild(fxPanel); body.appendChild(wrap2);
  });
}
/* 单条轨的效果面板：声像 / 低切(highpass) / 高切(lowpass) / 混响发送 / 延迟发送。
   混响·延迟带「独立」开关：关=跟随顶部全局滑块(null)，开=用本轨滑块值。改动即时生效并防抖记一步 Undo。 */
function buildFxPanel(id){
  const f=fxOf(id);
  const panel=document.createElement("div"); panel.className="mix-fx";
  const mark=()=>{ const b=panel.parentElement&&panel.parentElement.querySelector(".mbtn.fx"); if(b) b.classList.toggle("on",!fxIsDefault(trackFx[id])); };
  function addSlider(lab,min,max,step,val,fmt,set){
    const w=document.createElement("label"); w.className="mfx-ctrl";
    const s=document.createElement("span"); s.className="mfx-lab"; s.textContent=lab;
    const inp=document.createElement("input"); inp.type="range"; inp.min=min; inp.max=max; inp.step=step; inp.value=val;
    const b=document.createElement("b"); b.className="mfx-val"; b.textContent=fmt(+val);
    inp.addEventListener("input",()=>{ set(+inp.value); b.textContent=fmt(+inp.value); applyFxToChain(id); mark(); if(typeof scheduleVelCommit==="function") scheduleVelCommit(); });
    w.append(s,inp,b); panel.appendChild(w); return inp;
  }
  addSlider("声像",-100,100,5,Math.round((f.pan||0)*100),v=>v===0?"居中":(v<0?"左"+(-v):"右"+v),v=>{ f.pan=v/100; });
  addSlider("低切",20,2000,10,Math.round(f.hp||20),v=>v<=20?"关":v+"Hz",v=>{ f.hp=v; });
  addSlider("高切",800,20000,100,Math.round(f.lp||20000),v=>v>=20000?"关":(v>=1000?(v/1000).toFixed(1)+"k":v+"Hz"),v=>{ f.lp=v; });
  // 混响 / 延迟发送：带「独立」开关
  ["reverb","delay"].forEach(kind=>{
    const w=document.createElement("label"); w.className="mfx-ctrl";
    const chk=document.createElement("input"); chk.type="checkbox"; chk.className="mfx-chk"; chk.checked=(f[kind]!=null);
    const s=document.createElement("span"); s.className="mfx-lab"; s.textContent=(kind==="reverb"?"混响":"延迟");
    const inp=document.createElement("input"); inp.type="range"; inp.min=0; inp.max=60; inp.step=1;
    inp.value=Math.round(((f[kind]!=null?f[kind]:(kind==="reverb"?reverbAmt:delayAmt)))*100);
    const b=document.createElement("b"); b.className="mfx-val";
    const fmt=()=> f[kind]==null ? "跟随" : (Math.round(f[kind]*100)+"%");
    b.textContent=fmt(); inp.disabled=(f[kind]==null);
    chk.addEventListener("change",()=>{ f[kind]=chk.checked?(+inp.value/100):null; inp.disabled=!chk.checked; b.textContent=fmt(); applyFxToChain(id); mark(); if(typeof scheduleVelCommit==="function") scheduleVelCommit(); });
    inp.addEventListener("input",()=>{ if(!chk.checked){ chk.checked=true; inp.disabled=false; } f[kind]=+inp.value/100; b.textContent=fmt(); applyFxToChain(id); mark(); if(typeof scheduleVelCommit==="function") scheduleVelCommit(); });
    w.append(chk,s,inp,b); panel.appendChild(w);
  });
  return panel;
}

/* ================= 主音（root tone）：和弦生成根据 ================= */
// 混音台里选定一个“主音”轨道（可以是任何旋律轨，含【主音吉他】；但【伴奏吉他】除外，因为它本身就是分解和弦的落点）。
// 主音每小节第1步与第9步的音作为和弦根音，据此在【伴奏吉他】轨生成分解和弦（琶音）：第1步→5323 弦，第9步→1323 弦。
function buildRootCtl(){
  const sel=document.getElementById("rootSel"); if(!sel) return;
  sel.innerHTML="";
  const none=document.createElement("option"); none.value=""; none.textContent="无（不选主音）"; sel.appendChild(none);
  // 主音可选任何旋律轨，但【伴奏吉他】除外（它本身就是分解和弦的落点）；【主音吉他】可选。
  Object.keys(melDefs).forEach(k=>{ if(k==="guitar") return;
    const o=document.createElement("option"); o.value=k; o.textContent=melDefs[k].name+"（"+k+"）"; sel.appendChild(o); });
  sel.value=rootId||"";
  sel.onchange=()=>{ rootId=sel.value||null; };
  const gbtn=document.getElementById("genRootChords"); if(gbtn) gbtn.onclick=genRootChords;
}
// 自动编排 UI 绑定（加花 / Solo）
function buildAutoTools(){
  // Solo 目标轨：所有旋律轨
  const ssel=document.getElementById("soloTrack");
  if(ssel && !ssel.options.length){ Object.keys(melDefs).forEach(k=>{ const o=document.createElement("option"); o.value=k; o.textContent=melDefs[k].name; ssel.appendChild(o); }); ssel.value="sax"; }
  // 段控：加花间隔 / 调式
  let fillEvery=4, soloMode="gong";
  const fseg=document.getElementById("fillEverySeg");
  if(fseg) fseg.addEventListener("click",e=>{ const b=e.target.closest("button[data-every]"); if(!b) return; fillEvery=+b.dataset.every; fseg.querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b)); });
  const mseg=document.getElementById("soloModeSeg");
  if(mseg) mseg.addEventListener("click",e=>{ const b=e.target.closest("button[data-mode]"); if(!b) return; soloMode=b.dataset.mode; mseg.querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b)); });
  const fillBtn=document.getElementById("genFill"); if(fillBtn) fillBtn.onclick=()=>{ ensureAudio(); genDrumFill(fillEvery); };
  const doSolo=()=>{ ensureAudio(); genSolo(ssel?ssel.value:"sax", soloMode); };
  const soloBtn=document.getElementById("genSolo"); if(soloBtn) soloBtn.onclick=doSolo;
  const soloAgain=document.getElementById("genSoloAgain"); if(soloAgain) soloAgain.onclick=doSolo;
}
// 在指定弦上找指定和弦音（半音距根音 iv）在把位 0-15 内、最接近空弦音（优先低把位）的那个八度
function nearestToneOnString(openMidi, rootMidi, iv){
  let best=null, bestFret=99;
  for(let oct=-1; oct<=2; oct++){ const T=rootMidi+iv+12*oct, f=T-openMidi;
    if(f>=0 && f<=15 && f<bestFret){ bestFret=f; best=T; } }
  return best;
}
// 根据主音音符的字母，在和弦指法编辑器的和弦库里找对应和弦把位（如 C→C和弦把位）。
// 普通字母优先大调同名和弦，其次同名小调，再异名同音；库里没有则返回 null（改用兜底算法）。
// 偏好小三和弦的根音：A / D / E 一律按小三和弦处理（A→Am, D→Dm, E→Em）。
const MINOR_PREF={"A":1,"D":1,"E":1};
function chordShapeForNote(pitch){
  const lib=FRET_CFG.guitar.lib;
  const m=String(pitch||"").match(/^([A-G][#b]?)/); if(!m) return null;
  const pc=m[1];
  const ENH={"C#":"Db","D#":"Eb","F#":"Gb","G#":"Ab","A#":"Bb","Db":"C#","Eb":"D#","Gb":"F#","Ab":"G#","Bb":"A#"};
  let cands = MINOR_PREF[pc] ? [pc+"m", pc] : [pc, pc+"m"];
  if(ENH[pc]) cands=cands.concat([ENH[pc], ENH[pc]+"m"]);
  for(const c of cands){ if(lib[c]) return lib[c]; }
  return null;
}
// 指法模式中每个位置对应的和弦音角色（距根音半音数，仅作“库里无该字母和弦”时的兜底）
// 5323 = 弦5(根) 弦3(五) 弦2(根高八度) 弦3(五)；1323 = 弦1(三) 弦3(五) 弦2(根) 弦3(五)
const ARP_INTERVALS={ "5323":[0,7,0,7], "1323":[4,7,0,7] };
// 根据主音生成吉他分解和弦（琶音）：第1步→5323 弦，第9步→1323 弦，每音长2步、间隔2步
function genRootChords(){
  if(!rootId){ toast("请先在混音台选择「主音」"); return; }
  if(rootId==="guitar"){ toast("「伴奏吉他」不能作为主音（请选择「主音吉他」或其他旋律轨）"); return; }
  const rt=rootId, tid="guitar";   // 分解和弦始终生成到【伴奏吉他】轨；主音来源可以是「主音吉他」或其他旋律轨
  const open=FRET_CFG.guitar.open;   // [40,45,50,55,59,64] E2 A2 D3 G3 B3 E4（弦索引0-5）
  // 收集主音每小节前半(第1步)与后半(第9步)的“发声音”→ 和弦根音（目标绝对步 -> midi）。
  // 某步“正在发声”：起始<=该步 且 起始+时值>该步（含跨小节延续 / 长音）；多个重叠取最近一次起音。
  // 若该步没有音，则向后顺延到同半小节内的后续奇步：第1步缺失→第3→第5→第7步；
  // 后半同理：第9步缺失→第11→第13→第15步。都找不到则这一半不生成。分解和弦始终从半小节起点(第1/9步)排布。
  function soundingAt(targetAbs){
    let pick=null;
    melNotes[rt].forEach(n=>{
      if(n.start<=targetAbs && n.start+n.len>targetAbs){
        if(!pick || n.start>pick.start) pick=n;   // 同一步上的新音优先于上小节延续过来的长音
      }
    });
    return pick;
  }
  const rootAt={};
  for(let b=0;b<BARS;b++){
    const barStart=b*STEPS_PER_BAR;
    [{anchor:0, rels:[0,2,4,6]}, {anchor:8, rels:[8,10,12,14]}].forEach(h=>{
      let found=null;
      for(const rel of h.rels){ const n=soundingAt(barStart+rel); if(n){ found=n; break; } }
      if(found) rootAt[barStart+h.anchor]=noteToMidi(found.pitch);
    });
  }
  const keys=Object.keys(rootAt);
  if(!keys.length){ toast("主音在第1步 / 第9步没有音符，无法生成和弦"); return; }
  const added=[];
  keys.forEach(k=>{
    const absStep=+k, rel=((absStep%STEPS_PER_BAR)+STEPS_PER_BAR)%STEPS_PER_BAR;
    const rootMidi=rootAt[k];
    const pitchName=midiToNote(rootMidi);                          // 如 "C4"：取字母查和弦库
    const shape=chordShapeForNote(pitchName);                      // 如 lib["C"]（和弦指法编辑器里的 C 和弦把位）
    let pattern = rel===0 ? [5,3,2,3] : [1,3,2,3];                 // 第1步5323，第9步1323（弦号1-6）
    // 通用规则（读取和弦把位本身）：5323 用到第 5 弦，若所选和弦在该把位里第 5 弦是 -1（闷音，如 D/Dm/D7），
    // 就自动跳过第 5 弦、改用第 4 弦 -> 4323。不再写死某个根音。
    if(rel===0 && shape){
      const s5=strNumToIdx(5);
      if(s5>=0 && s5<shape.length && shape[s5]<0) pattern=[4,3,2,3];
    }
    const patKey = pattern.join("");
    const intervals = ARP_INTERVALS[patKey] || ARP_INTERVALS["5323"];  // 仅兜底用
    pattern.forEach((sNum,i)=>{
      const si=strNumToIdx(sNum); if(si<0||si>=open.length) return;
      let midi=null;
      if(shape && si<shape.length && shape[si]>=0){
        midi = open[si] + shape[si];                               // 用和弦指法编辑器里该字母的把位
      } else {
        midi = nearestToneOnString(open[si], rootMidi, intervals[i]); // 库里无此和弦时兜底
      }
      if(midi==null) return;
      // 每音长 2 步、间隔 2 步（第 i 个音落在 absStep + i*2）
      added.push({ pitch: midiToNote(midi), start: absStep + i*2, len: 2 });
    });
  });
  // 去重（同 start+pitch）后并入吉他轨，避免重复生成
  const seen=new Set(melNotes[tid].map(n=>n.start+"|"+n.pitch));
  let cnt=0;
  added.forEach(n=>{ const key=n.start+"|"+n.pitch; if(!seen.has(key)){ seen.add(key); melNotes[tid].push(n); cnt++; } });
  renderRoll(tid);
  toast(`已根据主音「${melDefs[rt].name}」生成 ${cnt} 个分解和弦音到伴奏吉他轨（第1步=5323，第9步=1323，每音2步）`);
  if(cnt) commit();
}

/* ================= 自动编排：鼓点加花 Fill / 五声 Solo ================= */
// 每 every 小节，在其最后一小节的后半(第9–16步)写一段过门；末尾引入下一小节的 crash+kick
function genDrumFill(every){
  every=Math.max(2,every|0||4);
  const kick=drumGrid.kick, snare=drumGrid.snare, tom=drumGrid.tom, crash=drumGrid.crash, hihat=drumGrid.hihat;
  let fills=0;
  for(let b=every-1;b<BARS;b+=every){
    const base=b*STEPS_PER_BAR;
    // 清掉该小节后半原有的军鼓/嗵鼓/踩镲，铺 16 分下行滚奏：军鼓×2 → 嗵鼓×往下走（渐强）
    for(let s=8;s<16;s++){ snare[base+s]=0; tom[base+s]=0; hihat[base+s]=0; }
    [8,9].forEach(s=>snare[base+s]=0.8);
    [10,11,12,13,14,15].forEach((s,i)=>tom[base+s]=Math.min(1,0.7+i*0.05));
    // 过门尾：本小节最后一步给个 crash 引子；下一小节第 1 步 crash+kick 落地
    crash[base+15]=0.8;
    const nb=(b+1)*STEPS_PER_BAR;
    if(nb<STEPS){ crash[nb]=1; kick[nb]=1; }
    fills++;
  }
  if(!fills){ toast("小节数不足，无法加花（至少 "+every+" 小节）"); return; }
  renderDrums(); commit();
  toast("已在每 "+every+" 小节的段尾生成 "+fills+" 处鼓点过门（可 Ctrl+Z 撤销、再点换设置）");
}

// 五声音阶：宫(major)=[0,2,4,7,9]，羽(minor)=[0,3,5,7,10]（相对主音的半音）
const PENTA={gong:[0,2,4,7,9], yu:[0,3,5,7,10]};
// 推断主音音级(pitch class)：优先用「主音」轨第1步的音，否则用贝斯首音，再否则 C
function deriveTonicPc(){
  const src = (rootId && melNotes[rootId] && melNotes[rootId].length) ? rootId
            : (melNotes.bass && melNotes.bass.length ? "bass" : null);
  if(src){ const first=melNotes[src].slice().sort((a,b)=>a.start-b.start)[0]; if(first) return ((noteToMidi(first.pitch)%12)+12)%12; }
  return 0; // C
}
function genSolo(trackId, mode){
  if(!melDefs[trackId]){ toast("请选择一个乐器轨"); return; }
  const tonic=deriveTonicPc(), rel=PENTA[mode]||PENTA.gong;
  const def=melDefs[trackId], loM=noteToMidi(def.lo), hiM=noteToMidi(def.hi);
  // 构建该轨音域内的五声音阶音（从低到高）
  const scale=[];
  for(let m=loM;m<=hiM;m++){ if(rel.includes((((m-tonic)%12)+12)%12)) scale.push(m); }
  if(scale.length<3){ toast("该轨音域太窄，放不下音阶"); return; }
  const center=Math.floor(scale.length/2);
  const isStrongIdx=deg=>{ const pc=(((scale[deg]-tonic)%12)+12)%12; return pc===0||pc===rel[Math.floor(rel.length/2)]; }; // 主音/五度骨干
  const notes=[];
  let deg=center;
  for(let b=0;b<BARS;b++){
    const base=b*STEPS_PER_BAR;
    for(let s=0;s<STEPS_PER_BAR;s+=2){                    // 8 分音符网格
      const strong=(s%8===0);                            // 每拍拍头
      if(!strong && Math.random()<0.42) continue;        // 弱拍留白，做出呼吸
      // 走音：强拍靠拢骨干音，弱拍以级进为主、偶尔跳进
      if(strong){
        // 找最近的骨干音级
        let best=deg,bd=99; for(let d=Math.max(0,deg-3);d<=Math.min(scale.length-1,deg+3);d++){ if(isStrongIdx(d)&&Math.abs(d-deg)<bd){bd=Math.abs(d-deg);best=d;} }
        deg=best;
      } else {
        const r=Math.random(); const step=r<0.6?(Math.random()<0.5?-1:1):(r<0.85?(Math.random()<0.5?-2:2):0);
        deg=Math.max(0,Math.min(scale.length-1,deg+step));
      }
      const len = strong ? (Math.random()<0.3?4:2) : 2;   // 强拍偶尔长一点
      const vel = strong ? 0.95 : (0.55+Math.random()*0.2);
      notes.push({pitch:midiToNote(scale[deg]), start:base+s, len, vel:+vel.toFixed(2)});
    }
  }
  // 修剪重叠(同起点只留一个)并整体夹入音域(已在音域内，稳妥兜底)
  const fitted=fitPassageToRange(notes.map(n=>noteToMidi(n.pitch)), loM, hiM);
  notes.forEach((n,i)=>{ n.pitch=midiToNote(fitted[i]); if(n.start+n.len>STEPS) n.len=Math.max(1,STEPS-n.start); });
  melNotes[trackId]=notes;                                // 该轨作为 solo 轨，整轨替换（再点=换一条）
  if(sel.track===trackId){ sel.track=null; sel.notes=new Set(); }
  renderRoll(trackId); commit();
  const modeName=mode==="yu"?"羽调式(小调五声)":"宫调式(大调五声)";
  toast("已在「"+def.name+"」生成一段五声 Solo（"+modeName+"，主音 "+CHROM[tonic]+"，"+notes.length+" 音）— 不满意可再点「换一条」");
}

/* ================= 和弦进行轨 & 一键伴奏 =================
   chords：活动段每小节一个和弦名（"" = 无）。填好后由 genAccompaniment 生成贝斯/钢琴/吉他/琶音。 */
let chords=[];
function ensureChordsLen(){ while(chords.length<BARS) chords.push(""); chords.length=BARS; }
const _NOTE_PC={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
const _PC_NAME=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
// 解析和弦名 → {root:音级0-11, iv:[相对根音半音]}；支持 大/小/dim/aug/sus2/sus4/7/maj7/m7/6/9/m7b5
function parseChord(name){
  if(!name) return null;
  const m=String(name).trim().match(/^([A-Ga-g])([#b♯♭]?)(.*)$/); if(!m) return null;
  let pc=_NOTE_PC[m[1].toUpperCase()]; if(pc==null) return null;
  const acc=m[2]; if(acc==="#"||acc==="♯") pc=(pc+1)%12; else if(acc==="b"||acc==="♭") pc=(pc+11)%12;
  const q=m[3].replace(/\s/g,""), has=s=>q.indexOf(s)>=0;
  let iv;
  if(has("m7b5")||has("ø")) iv=[0,3,6,10];
  else if(has("dim")||has("°")){ iv= has("7")?[0,3,6,9]:[0,3,6]; }
  else if(has("aug")||q==="+"||has("+5")) iv=[0,4,8];
  else if(has("sus2")) iv=[0,2,7];
  else if(has("sus4")||q==="sus") iv=[0,5,7];
  else if(/^(m|min|-)/.test(q)){ iv= has("maj7")?[0,3,7,11] : has("7")?[0,3,7,10] : has("9")?[0,3,7,10,14] : has("6")?[0,3,7,9] : [0,3,7]; }
  else { iv= (has("maj7")||has("M7")||has("Δ"))?[0,4,7,11] : has("7")?[0,4,7,10] : has("6")?[0,4,7,9] : has("add9")?[0,4,7,14] : has("9")?[0,4,7,10,14] : [0,4,7]; }
  return {root:pc, iv};
}
function chordOk(name){ return !name || !!parseChord(name); }
// 把和弦音摆进 [loMidi,hiMidi]：root 放到最低可用八度，堆叠音程
function chordAbsPitches(ch, loMidi, hiMidi){
  const off=((ch.root - (loMidi%12+12)%12)+12)%12; const base=loMidi+off;
  const out=ch.iv.map(i=>base+i).filter(mm=>mm<=hiMidi);
  return out.length?out:[Math.min(hiMidi,base)];
}
function chordRootMidi(ch, loMidi, hiMidi){ const off=((ch.root-(loMidi%12+12)%12)+12)%12; let m=loMidi+off; if(m>hiMidi) m-=12; return Math.max(loMidi,m); }
// 调内三和弦（给"调内和弦"快捷片用）：major/minor 各 7 级
function diatonicChordNames(rootPc, minorKey){
  const deg = minorKey ? [0,2,3,5,7,8,10] : [0,2,4,5,7,9,11];
  const qual= minorKey ? ["m","dim","","m","m","","" ] : ["","m","m","","","m","dim"];
  return deg.map((d,i)=> _PC_NAME[(rootPc+d)%12] + qual[i]);
}
// 一键伴奏：opts={bass,piano,guitar,arp,arpTrack,arpDir}
function genAccompaniment(opts){
  ensureChordsLen();
  const parsed=chords.map(c=>parseChord(c));
  if(!parsed.some(Boolean)){ toast("请先在上面填至少一个和弦（如 C、Am、G7）"); return 0; }
  const spb=STEPS_PER_BAR, beatSteps=stepsPerBeat(), beatsPerBar=Math.max(1,Math.round(spb/beatSteps));
  const put=(id,note)=>{ if(melDefs[id]) melNotes[id].push(note); };
  const targets=[]; if(opts.bass)targets.push("bass"); if(opts.piano)targets.push("piano"); if(opts.guitar)targets.push("guitar"); if(opts.arp&&opts.arpTrack)targets.push(opts.arpTrack);
  targets.forEach(id=>{ if(melDefs[id]) melNotes[id]=[]; });   // 覆盖所选轨
  for(let b=0;b<BARS;b++){ const ch=parsed[b]; if(!ch) continue; const base=b*spb;
    if(opts.bass && melDefs.bass){ const lo=noteToMidi(melDefs.bass.lo), hi=noteToMidi(melDefs.bass.hi);
      const r=chordRootMidi(ch,lo,Math.min(hi,lo+18));
      for(let k=0;k<beatsPerBar;k++){ const mi=(k%2===0)?r:(r+7<=hi?r+7:r);   // 根-五交替
        put("bass",{pitch:midiToNote(mi),start:base+k*beatSteps,len:beatSteps,vel:k===0?0.85:0.72}); } }
    if(opts.piano && melDefs.piano){ const lo=noteToMidi("C4"), hi=noteToMidi("C6");
      chordAbsPitches(ch,lo,hi).forEach(mi=> put("piano",{pitch:midiToNote(mi),start:base,len:spb,vel:0.7})); }   // 整小节铺底
    if(opts.guitar && melDefs.guitar){ const lo=noteToMidi("G3"), hi=noteToMidi("E5");
      const tones=chordAbsPitches(ch,lo,hi);
      for(let k=0;k<beatsPerBar;k++){ tones.forEach(mi=> put("guitar",{pitch:midiToNote(mi),start:base+k*beatSteps,len:beatSteps,vel:0.62})); } }  // 每拍扫一次和弦
    if(opts.arp && opts.arpTrack && melDefs[opts.arpTrack]){ const def=melDefs[opts.arpTrack], lo=noteToMidi(def.lo), hi=noteToMidi(def.hi);
      let seq=chordAbsPitches(ch,Math.max(lo,noteToMidi("C4")),Math.min(hi,noteToMidi("C6")));
      if(opts.arpDir==="down") seq=seq.slice().reverse(); else if(opts.arpDir==="updown") seq=seq.concat(seq.slice(1,-1).reverse());
      const sub=Math.max(1,Math.round(beatSteps/2));   // 8 分琶音
      let i=0; for(let s=0;s<spb;s+=sub){ const mi=seq[i%seq.length]; i++; put(opts.arpTrack,{pitch:midiToNote(mi),start:base+s,len:sub,vel:0.66}); } }
  }
  targets.forEach(id=>{ melNotes[id]=melNotes[id].filter(n=>n.start<STEPS); renderRoll(id); });
  commit();
  const names={bass:"贝斯",piano:"钢琴",guitar:"吉他"}; const tt=targets.map(id=>names[id]||(melDefs[id]?melDefs[id].name:id));
  toast("已按和弦生成伴奏 → "+tt.join(" / "));
  return targets.length;
}

/* ================= Build Piano Rolls ================= */
const ROWH=22;
const rollGridEl={}, rollNotesLayer={}, rollPlayline={}, rollKeysScroll={}, rollScrub={}, rollScrubScroll={}, rollHintEl={};
const rollMM={};                 // trackId -> {mm, canvas, view}  迷你总览图
let rollTool="point";            // 卷帘工具：point 单点 / paint 画笔
function syncRollToolBtns(){ document.querySelectorAll(".js-rolltool").forEach(b=>{ const p=rollTool==="paint";
  b.textContent=p?"✏️ 画笔":"🖱 单点"; b.classList.toggle("on",p);
  b.title=p?"画笔模式：左键在网格上拖动，连画一串音（音阶高亮开启时自动吸到调内音）。再点切回单点。":"单点模式：点空白放一个音。点此切到画笔（拖动连画）。"; }); }
// 画笔：把 x 吸附到"新音符时长"的整数格；scaleOn 时把行吸到最近的调内音
function _snapStepFor(trackId,raw){ const L=Math.max(1,defaultLen[trackId]||1); return Math.max(0,Math.min(STEPS-1, Math.round(raw/L)*L)); }
function _nearestScaleRow(trackId,ri){
  if(!scaleOn) return ri; const rows=rollRows[trackId], n=rows.length;
  for(let d=0;d<=7;d++){ for(const s of (d===0?[0]:[-d,d])){ const j=ri+s; if(j>=0&&j<n){ const pc=((noteToMidi(rows[j])%12)+12)%12; if(inScalePc(pc)) return j; } } }
  return ri;
}
function startPaint(trackId,grid,e){
  ensureAudio(); if(AC&&AC.state==="suspended") AC.resume();
  if(sel.notes.size) clearSelection();
  const rows=rollRows[trackId], L=Math.max(1,defaultLen[trackId]||1), painted=new Set();
  const placeAt=(cx,cy)=>{
    const step=_snapStepFor(trackId,stepFromX(grid,cx)), ri=_nearestScaleRow(trackId,rowFromY(grid,cy));
    const key=step+":"+ri; if(painted.has(key)) return; painted.add(key);
    const pitch=rows[ri]; if(!pitch) return;
    if(melNotes[trackId].some(n=>n.start===step && n.pitch===pitch)) return;
    const len=Math.min(L, STEPS-step); if(len<1) return;
    melNotes[trackId].push({pitch,start:step,len,vel:DEFAULT_VEL}); rollCaret[trackId]={step,row:ri};
    renderRoll(trackId); previewNote(trackId,pitch);
  };
  placeAt(e.clientX,e.clientY);
  const mv=ev=>placeAt(ev.clientX,ev.clientY);
  const up=()=>{ grid.removeEventListener("pointermove",mv); grid.removeEventListener("pointerup",up); grid.removeEventListener("pointercancel",up); commit(); };
  grid.addEventListener("pointermove",mv); grid.addEventListener("pointerup",up); grid.addEventListener("pointercancel",up);
  try{ grid.setPointerCapture(e.pointerId); }catch(_){}
}
// 迷你总览图：把整轨音符压缩画到一条 + 视口方框（点/拖跳转滚动）
function drawMinimap(trackId){
  const o=rollMM[trackId]; if(!o) return; const cv=o.canvas, W=cv.clientWidth, H=cv.clientHeight; if(!W||!H) return;
  const dpr=window.devicePixelRatio||1; cv.width=Math.round(W*dpr); cv.height=Math.round(H*dpr);
  const ctx=cv.getContext&&cv.getContext("2d"); if(!ctx) return; ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,W,H);
  ctx.strokeStyle="rgba(255,255,255,.08)"; ctx.lineWidth=1;
  for(let b=1;b<BARS;b++){ const x=Math.round(b*STEPS_PER_BAR/STEPS*W)+.5; ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,H); ctx.stroke(); }
  const notes=melNotes[trackId]||[]; if(!notes.length) return;
  let mn=Infinity,mx=-Infinity; notes.forEach(n=>{ const m=noteToMidi(n.pitch); if(m<mn)mn=m; if(m>mx)mx=m; });
  const span=Math.max(1,mx-mn); ctx.fillStyle=(melDefs[trackId]&&melDefs[trackId].color)||"#8ab";
  notes.forEach(n=>{ const m=noteToMidi(n.pitch), x=n.start/STEPS*W, w=Math.max(1,n.len/STEPS*W), y=1+(1-(m-mn)/span)*(H-3);
    ctx.globalAlpha=0.5+0.5*noteVel(n); ctx.fillRect(x,y,w,2); }); ctx.globalAlpha=1;
}
function updateMinimapView(trackId){
  const o=rollMM[trackId], sc=rollKeysScroll[trackId]; if(!o||!sc) return; const W=o.mm.clientWidth; if(!W) return;
  const sw=sc.scrollWidth||1; o.view.style.left=(sc.scrollLeft/sw*W)+"px"; o.view.style.width=Math.max(10, sc.clientWidth/sw*W)+"px";
}
const rollRulerScroll={}, rollRulerInner={};
// (re)build the bar/step position ruler above a track's grid
function buildRollRuler(trackId){
  const inner=rollRulerInner[trackId]; if(!inner) return;
  inner.style.width=(STEPS*STEP_W)+"px"; inner.innerHTML="";
  for(let b=0;b<BARS;b++){
    const bc=document.createElement("div"); bc.className="roll-bar-cell"; bc.style.width=(STEPS_PER_BAR*STEP_W)+"px";
    const bl=document.createElement("div"); bl.className="roll-bar-label"; bl.textContent="第 "+(b+1)+" 小节"; bc.appendChild(bl);
    const sr=document.createElement("div"); sr.className="roll-step-row";
    for(let s=0;s<STEPS_PER_BAR;s++){ const sc=document.createElement("div");
      sc.className="roll-step-cell"+((s%stepsPerBeat()===0)?" beat":""); sc.textContent=s+1; sr.appendChild(sc); }
    bc.appendChild(sr); inner.appendChild(bc);
  }
  // A–B 循环区间色带（叠在标尺上，让“循环在放哪”一目了然）
  const band=document.createElement("div"); band.className="roll-loopband"; inner.appendChild(band);
  posRollLoopBand(trackId);
}
// 定位某轨标尺上的 A–B 循环色带
function posRollLoopBand(trackId){
  const inner=rollRulerInner[trackId]; if(!inner) return;
  const band=inner.querySelector(".roll-loopband"); if(!band) return;
  if(typeof loopActive==="function" && loopActive()){
    band.style.display="block"; band.style.left=(loopLo()*STEP_W)+"px"; band.style.width=((loopHi()-loopLo())*STEP_W)+"px";
    band.dataset.a="A "+bstep(loopLo()); band.dataset.b="B "+bstep(loopHi());
  } else band.style.display="none";
}
function refreshRollLoopBands(){ Object.keys(rollRulerInner).forEach(posRollLoopBand); }
/* 简谱：C大调, C=1 D=2 E=3 F=4 G=5 A=6 B=7；高八度加 ˙，低八度加 . */
const JP_MAP={0:"1",1:"#1",2:"2",3:"#2",4:"3",5:"4",6:"#4",7:"5",8:"#5",9:"6",10:"#6",11:"7"};
function jianpu(pitch){
  const m=noteToMidi(pitch), pc=((m%12)+12)%12, oct=Math.floor(m/12)-1; // C4 -> oct 4
  let s=JP_MAP[pc]; const d=oct-4;
  if(d>0) s+="˙".repeat(Math.min(2,d)); else if(d<0) s+="."+(d<=-2?".":""); // 简易高低八度点
  return s;
}
/* ===== 调内音高亮：卷帘钢琴键/网格行按音阶变亮变暗，帮助不跑调 ===== */
const SCALES={ major:[0,2,4,5,7,9,11], minor:[0,2,3,5,7,8,10], majpenta:[0,2,4,7,9], minpenta:[0,3,5,7,10] };
let scaleOn=false, scaleRoot=0, scaleType="major";
function inScalePc(pc){ return SCALES[scaleType].includes(((pc-scaleRoot)%12+12)%12); }
function applyScaleHighlight(){
  document.querySelectorAll(".rstrip").forEach(el=>{ el.classList.toggle("offscale", scaleOn && !inScalePc(+el.dataset.pc)); });
  document.querySelectorAll(".klabel").forEach(el=>{ const ok=inScalePc(+el.dataset.pc);
    el.classList.toggle("inscale", scaleOn && ok); el.classList.toggle("offscale", scaleOn && !ok); });
}
function buildRoll(trackId){
  const def=melDefs[trackId], rows=rollRows[trackId];
  const sec=document.getElementById("tab-"+trackId);
  sec.innerHTML="";
  const h=document.createElement("h3");
  h.innerHTML=`${def.name} · 钢琴卷帘 <span class="help wide" data-tip="放/删：点空白格放音符；右键或长按音符删除。选择：左键单击选中并弹菜单；Ctrl/⌘/Shift+左键 多选；双击选同音高整行；空白处右键拖动=框选。编辑：拖动音符移位/改音高；拖右缘调时长；音符上滚轮调力度。键盘：Tab 聚焦后 方向键移光标、回车放/删、Delete 删除、Home/End 到首尾、PageUp/Down 跳小节、[ ] 改新音符时值；Ctrl/⌘+Z 撤销。">⌨️ 手势 / 快捷键</span>`;
  sec.appendChild(h);

  // toolbar
  const tb=document.createElement("div"); tb.className="roll-toolbar";
  tb.innerHTML=`<span class="tag">新音符时长</span>`;
  const seg=document.createElement("div"); seg.className="seg";
  [["1","1/16"],["2","1/8"],["4","1/4"],["8","1/2"]].forEach(([v,lab])=>{
    const b=document.createElement("button"); b.textContent=lab; b.dataset.len=v;
    if(+v===defaultLen[trackId]) b.classList.add("on");
    b.addEventListener("click",()=>{ defaultLen[trackId]=+v; seg.querySelectorAll("button").forEach(x=>x.classList.remove("on")); b.classList.add("on"); });
    seg.appendChild(b);
  });
  tb.appendChild(seg);
  // 工具：单点 / 画笔
  const toolBtn=document.createElement("button"); toolBtn.className="btn sm js-rolltool"; tb.appendChild(toolBtn);
  toolBtn.addEventListener("click",()=>{ rollTool=(rollTool==="paint")?"point":"paint"; syncRollToolBtns(); });
  syncRollToolBtns();
  const clr=document.createElement("button"); clr.className="btn sm"; clr.style.cssText="border-color:var(--danger);color:var(--danger)";
  clr.textContent="清空该轨"; clr.addEventListener("click",()=>{ if(sel.track===trackId) clearSelection(); melNotes[trackId]=[]; renderRoll(trackId);
    // 重置所有位置控件为第1小节第1步
    const ed=chordEd[trackId]; if(ed){
      ed.els.bar.value=1; ed.els.step.value=1;
      if(ed.els.fpBar) ed.els.fpBar.value=1;
      if(ed.els.fpStep) ed.els.fpStep.value=1;
    }
    commit();
  });
  tb.appendChild(clr);
  // 走带控制（从头 / 播放 / 停止）——就放在卷帘工具栏右侧，随播放状态与顶部按钮同步
  const trans=document.createElement("div"); trans.className="roll-transport";
  trans.innerHTML=`<button class="btn sm js-restart" title="从头开始播放（光标归零）">⏮ 从头</button>`
    +`<button class="btn sm play js-playbtn">${playing?"⏸ 暂停":"▶ 播放"}</button>`
    +`<button class="btn sm stop js-stop" title="停止并回到开头">⏹ 停止</button>`
    +`<button class="btn sm js-follow" title="播放时卷帘自动横向滚动跟随光标">🎯 跟踪光标 ${followCursor?"开":"关"}</button>`;
  if(playing) trans.querySelector(".js-playbtn").classList.add("on");
  const fb=trans.querySelector(".js-follow"); fb.style.borderColor=followCursor?"var(--accent)":"var(--line)"; fb.classList.toggle("on",followCursor);
  tb.appendChild(trans);
  sec.appendChild(tb);

  // scrubber (draggable playback-time bar, tracks the moving playhead)
  const scrubWrap=document.createElement("div"); scrubWrap.className="roll-scrubwrap";
  const scrubSpacer=document.createElement("div"); scrubSpacer.className="roll-scrub-spacer";
  const scrubScroll=document.createElement("div"); scrubScroll.className="roll-scrub-scroll";
  const scrub=document.createElement("div"); scrub.className="roll-scrub"; scrub.dataset.track=trackId;
  scrub.style.width=(STEPS*STEP_W)+"px";
  const tickbar=document.createElement("div"); tickbar.className="tickbar"; scrub.appendChild(tickbar);
  const handle=document.createElement("div"); handle.className="scrub-handle"; handle.style.left="0px"; scrub.appendChild(handle);
  scrubScroll.appendChild(scrub); scrubWrap.appendChild(scrubSpacer); scrubWrap.appendChild(scrubScroll);
  sec.appendChild(scrubWrap);
  rollScrub[trackId]=handle; rollScrubScroll[trackId]=scrubScroll;

  // position ruler (小节编号 + 第 1–16 步步号), horizontally synced with the grid
  const rulerWrap=document.createElement("div"); rulerWrap.className="roll-rulerwrap";
  const rulerSpacer=document.createElement("div"); rulerSpacer.className="roll-ruler-spacer";
  const rulerScroll=document.createElement("div"); rulerScroll.className="roll-ruler-scroll";
  const rulerInner=document.createElement("div"); rulerInner.className="roll-ruler-inner";
  rulerScroll.appendChild(rulerInner); rulerWrap.appendChild(rulerSpacer); rulerWrap.appendChild(rulerScroll);
  sec.appendChild(rulerWrap);
  rollRulerScroll[trackId]=rulerScroll; rollRulerInner[trackId]=rulerInner; buildRollRuler(trackId);

  // 迷你总览图（整轨缩略 + 视口方框，点/拖跳转滚动）
  const mmWrap=document.createElement("div"); mmWrap.className="roll-mmwrap";
  const mmSpacer=document.createElement("div"); mmSpacer.className="roll-mm-spacer"; mmSpacer.textContent="总览";
  const mm=document.createElement("div"); mm.className="roll-mm";
  const mmCanvas=document.createElement("canvas"); mmCanvas.className="roll-mm-canvas";
  const mmView=document.createElement("div"); mmView.className="roll-mm-view";
  mm.append(mmCanvas,mmView); mmWrap.append(mmSpacer,mm); sec.appendChild(mmWrap);
  rollMM[trackId]={mm,canvas:mmCanvas,view:mmView};
  const mmSeek=cx=>{ const sc=rollKeysScroll[trackId]; if(!sc) return; const r=mm.getBoundingClientRect(); if(!r.width) return;
    const frac=Math.max(0,Math.min(1,(cx-r.left)/r.width)); sc.scrollLeft=Math.max(0, frac*sc.scrollWidth - sc.clientWidth/2); };
  mm.addEventListener("pointerdown",e=>{ e.preventDefault(); mmSeek(e.clientX);
    const mv=ev=>mmSeek(ev.clientX), up=()=>{ mm.removeEventListener("pointermove",mv); mm.removeEventListener("pointerup",up); };
    mm.addEventListener("pointermove",mv); mm.addEventListener("pointerup",up); try{ mm.setPointerCapture(e.pointerId); }catch(_){}} );

  // click/drag anywhere on the scrub bar to seek
  scrub.addEventListener("pointerdown",e=>{ ensureAudio(); if(AC.state==="suspended")AC.resume();
    drag={type:"scrub",track:trackId}; scrubTo(scrub,e.clientX); try{scrub.setPointerCapture(e.pointerId);}catch(_){}} );

  // roll body
  const wrap=document.createElement("div"); wrap.className="roll-wrap";
  const keys=document.createElement("div"); keys.className="roll-keys";
  const keysInner=document.createElement("div"); keysInner.className="roll-keys-inner";
  keysInner.style.height=(rows.length*ROWH)+"px";
  const scroll=document.createElement("div"); scroll.className="roll-scroll";
  const grid=document.createElement("div"); grid.className="roll-grid"; grid.dataset.track=trackId;
  grid.style.height=(rows.length*ROWH)+"px";
  grid.style.width=(STEPS*STEP_W)+"px";
  // 键盘无障碍：grid 可聚焦 + ARIA + 方向键编辑
  grid.tabIndex=0; grid.setAttribute("role","application");
  grid.setAttribute("aria-label", def.name+" 钢琴卷帘。方向键移动光标，回车放或删音符，Delete 删除，Home/End 到首尾步，PageUp/PageDown 跳小节，方括号键改新音符时值。");
  grid.addEventListener("keydown",e=>{ if(e.ctrlKey||e.metaKey||e.altKey) return; if(rollKeydown(trackId,e)){ e.preventDefault(); e.stopPropagation(); } });
  grid.addEventListener("focus",()=>{ grid.classList.add("kbfocus"); _caret(trackId); renderRollCaret(trackId); announceCaret(trackId); });
  grid.addEventListener("blur",()=>{ grid.classList.remove("kbfocus"); });

  rows.forEach((pitch,ri)=>{
    const black=pitch.indexOf("#")>=0, isC=(pitch[0]==="C"&&!black);
    const pc=((noteToMidi(pitch)%12)+12)%12;
    const kl=document.createElement("div"); kl.className="klabel"+(black?" black":"")+(isC?" c":"");
    kl.style.top=(ri*ROWH)+"px"; kl.style.height=ROWH+"px"; kl.style.cursor="pointer"; kl.dataset.pc=pc;
    kl.title="试听 "+pitch;
    kl.innerHTML=`<span>${pitch}</span><span class="jp">${jianpu(pitch)}</span>`;
    kl.addEventListener("pointerenter",()=>{ if(keyAudition) previewNote(trackId,pitch); });   // 悬停试听（按住某键时连续）
    kl.addEventListener("pointerdown",e=>{ e.preventDefault(); keyAudition=true; previewNote(trackId,pitch); });
    keysInner.appendChild(kl);
    const strip=document.createElement("div"); strip.className="rstrip "+(black?"black":(isC?"c":"white"));
    strip.style.top=(ri*ROWH)+"px"; strip.style.height=ROWH+"px"; strip.dataset.pc=pc; grid.appendChild(strip);
  });
  const notesLayer=document.createElement("div"); notesLayer.className="notes"; grid.appendChild(notesLayer);
  const pl=document.createElement("div"); pl.className="playline"; grid.appendChild(pl);

  keys.appendChild(keysInner); scroll.appendChild(grid);
  wrap.appendChild(keys); wrap.appendChild(scroll); sec.appendChild(wrap);
  // 空轨道引导：仅当该轨没有音符时显示（有内容后自动隐藏）
  const hint=document.createElement("div"); hint.className="roll-hint";
  hint.innerHTML = "🎵 空轨道 —— <b style='color:var(--txt)'>点空白格</b>放下第一个音符；拖动移位/改音高、拖右缘调时长、音符上滚轮调力度；<b style='color:var(--txt)'>右键拖动</b>框选、<b style='color:var(--txt)'>Ctrl/⌘/Shift+左键</b>多选。也可 <b style='color:var(--txt)'>Tab 聚焦后用方向键 + 回车</b> 纯键盘编辑。"
    + ((trackId==="guitar"||trackId==="bass") ? " 下方<b style='color:var(--txt)'>指板编辑器</b>可选品位一次落块状和弦。" : "");
  sec.appendChild(hint); rollHintEl[trackId]=hint;

  // scroll sync: keys follow vertical, scrubber follows horizontal（并触发音符窗口按需补渲染）
  scroll.addEventListener("scroll",()=>{ keysInner.style.transform="translateY("+(-scroll.scrollTop)+"px)";
    scrubScroll.scrollLeft=scroll.scrollLeft; rulerScroll.scrollLeft=scroll.scrollLeft; scheduleRollWindow(trackId); updateMinimapView(trackId); });

  rollGridEl[trackId]=grid; rollNotesLayer[trackId]=notesLayer; rollPlayline[trackId]=pl; rollKeysScroll[trackId]=scroll;
  if(trackId==="guitar"||trackId==="lguitar"||trackId==="bass") buildChordEditor(sec,trackId);

  // interaction: create on empty
  grid.addEventListener("pointerdown",e=>{
    if(e.target.closest(".note")) return;   // note handles its own
    if(e.button===2){ startMarquee(trackId,grid,e); return; }   // 右键拖动=框选
    if(e.button!==0) return;                 // 只有左键放音符
    if(rollTool==="paint"){ startPaint(trackId,grid,e); return; }   // 画笔：拖动连画
    ensureAudio(); if(AC.state==="suspended") AC.resume();
    const step=stepFromX(grid,e.clientX), ri=rowFromY(grid,e.clientY);
    const pitch=rows[ri];
    rollCaret[trackId]={step,row:ri};   // 鼠标放音时同步键盘光标位置
    const note={pitch,start:step,len:defaultLen[trackId],vel:DEFAULT_VEL};
    if(sel.notes.size) clearSelection();
    melNotes[trackId].push(note); renderRoll(trackId); previewNote(trackId,pitch);
    drag={type:"create",track:trackId,note};
    try{ grid.setPointerCapture(e.pointerId); }catch(_){}
  });
  grid.addEventListener("contextmenu",e=>e.preventDefault());   // 卷帘内禁用浏览器右键菜单（右键专用于删音符）
}
function resizeRoll(trackId){
  const grid=rollGridEl[trackId]; if(grid) grid.style.width=(STEPS*STEP_W)+"px";
  const h=rollScrub[trackId]; if(h && h.parentElement) h.parentElement.style.width=(STEPS*STEP_W)+"px";
  buildRollRuler(trackId);
}
/* ---- 音符虚拟化（窗口化）：卷帘只为「当前可见横向范围」创建音符 DOM，
   大量音符 / 长曲子(最多256小节)时把节点数从上千降到几十，滚动时按需补渲染。 ---- */
const rollWin={};                      // trackId -> 已渲染窗口 {lo,hi}（步）
const ROLL_MARGIN=2*STEPS_PER_BAR;     // 视口外多渲染 2 小节，滚动更顺、少重排
const _rollWinRaf={};
function rawVisibleRange(trackId){
  const sc=rollKeysScroll[trackId];
  if(!sc || sc.offsetParent===null) return null;                 // 隐藏轨(display:none)：不渲染音符
  const cw=sc.clientWidth||900;                                  // 可见但宽度未知时给个兜底视宽
  const lo=Math.max(0, Math.floor(sc.scrollLeft/STEP_W));
  const hi=Math.min(STEPS, Math.ceil((sc.scrollLeft+cw)/STEP_W));
  return {lo,hi};
}
// 滚动时：可见范围越出已渲染窗口才补渲染（rAF 节流；拖动中不打断）
function scheduleRollWindow(trackId){
  if(_rollWinRaf[trackId]) return;
  _rollWinRaf[trackId]=requestAnimationFrame(()=>{ _rollWinRaf[trackId]=0;
    if(typeof drag!=="undefined" && drag) return;
    const vis=rawVisibleRange(trackId), cur=rollWin[trackId]; if(!vis) return;
    if(!cur || vis.lo<cur.lo || vis.hi>cur.hi) renderRoll(trackId);
  });
}
function renderRoll(trackId){
  const layer=rollNotesLayer[trackId], rows=rollRows[trackId], def=melDefs[trackId];
  const idx={}; rows.forEach((p,i)=>idx[p]=i);
  layer.innerHTML="";
  // 计算渲染窗口：可见范围向两侧各扩 ROLL_MARGIN；隐藏轨(vis=null)只渲染光标层、不建音符
  const vis=rawVisibleRange(trackId);
  const win = vis ? {lo:Math.max(0,vis.lo-ROLL_MARGIN), hi:Math.min(STEPS,vis.hi+ROLL_MARGIN)} : null;
  rollWin[trackId]=win;
  if(win) melNotes[trackId].forEach(note=>{
    if(note.start>=win.hi || note.start+note.len<=win.lo) return;   // 窗口外：跳过
    const ri=idx[note.pitch]; if(ri==null) return;
    const nd=document.createElement("div"); nd.className="note";
    nd.style.background=def.color;
    nd.style.top=(ri*ROWH+1)+"px"; nd.style.height=(ROWH-2)+"px";
    nd.style.left=(note.start*STEP_W)+"px"; nd.style.width=(note.len*STEP_W)+"px";
    nd.dataset.s=note.start; nd.dataset.e=note.start+note.len;   // 供播放时高亮判断
    nd.style.opacity=(0.4+0.6*noteVel(note)).toFixed(3);         // 力度可视化：越轻越淡
    nd.title="力度 "+Math.round(noteVel(note)*100)+"%（在音符上滚轮可调）";
    nd.textContent=jianpu(note.pitch);
    // 滚轮微调该音符力度（不触发页面滚动）
    nd.addEventListener("wheel",e=>{ e.preventDefault(); e.stopPropagation();
      note.vel=Math.max(0.1,Math.min(1, noteVel(note)+(e.deltaY<0?0.05:-0.05)));
      nd.style.opacity=(0.4+0.6*note.vel).toFixed(3);
      nd.title="力度 "+Math.round(note.vel*100)+"%";
      scheduleVelCommit();
    },{passive:false});
    if(sel.track===trackId && sel.notes.has(note)) nd.classList.add("sel");
    const rh=document.createElement("div"); rh.className="rhandle"; nd.appendChild(rh);
    // 音符交互：拖右缘=调时长；右键 / 长按=删除（左键单击不再误删）
    const delThis=()=>{ const a=melNotes[trackId].indexOf(note); if(a>=0){ if(sel.notes.has(note)){ sel.notes.delete(note); hideSelMenu(); } melNotes[trackId].splice(a,1); renderRoll(trackId); commit(); } };
    let lpTimer=null, lpPt=null, lpMoved=false, lpFired=false, moveCtx=null;
    const cancelLP=()=>{ if(lpTimer){ clearTimeout(lpTimer); lpTimer=null; } };
    nd.addEventListener("pointerdown",e=>{
      e.stopPropagation(); ensureAudio(); if(AC.state==="suspended") AC.resume();
      if(e.target.classList.contains("rhandle")){ drag={type:"resize",track:trackId,note}; try{rollGridEl[trackId].setPointerCapture(e.pointerId);}catch(_){}; return; }
      if(e.button===2) return;                                   // 右键交给 contextmenu 处理
      const grid=rollGridEl[trackId];
      lpPt={x:e.clientX,y:e.clientY}; lpMoved=false; lpFired=false;
      // 记录拖动移动的起点（用于按格移位/改音高）
      moveCtx={grabStep:stepFromX(grid,e.clientX), grabRow:rowFromY(grid,e.clientY), origStart:note.start, origRow:rollRows[trackId].indexOf(note.pitch)};
      lpTimer=setTimeout(()=>{ lpTimer=null; lpFired=true; delThis(); },500);  // 长按删除（触屏 / 无右键设备兜底）
    });
    nd.addEventListener("pointermove",e=>{
      if(lpPt&&!lpMoved&&(Math.abs(e.clientX-lpPt.x)>6||Math.abs(e.clientY-lpPt.y)>6)){
        lpMoved=true; cancelLP();
        sel.track=trackId; sel.notes=new Set([note]);           // 拖动时高亮该音符
        hideSelMenu();
        drag={type:"move",track:trackId,note,grab:moveCtx};     // 进入移动拖拽，交给全局 pointermove 更新
        try{ rollGridEl[trackId].setPointerCapture(e.pointerId); }catch(_){}
      }
    });
    nd.addEventListener("pointerup",e=>{ cancelLP();
      // 单击=选中并弹出菜单（与右键框选同一个菜单）；Ctrl/⌘/Shift+单击=加/减选（多选，与框选同一套逻辑）
      if(!lpFired && !lpMoved && e.button!==2){
        (e.shiftKey||e.ctrlKey||e.metaKey) ? toggleNoteInSelection(trackId,note) : selectNote(trackId,note);
        if(sel.notes.size) showSelMenu(e.clientX,e.clientY); else hideSelMenu();
      }
      lpPt=null; });
    nd.addEventListener("pointercancel",()=>{ cancelLP(); lpPt=null; });
    nd.addEventListener("dblclick",e=>{ e.preventDefault(); e.stopPropagation();   // 双击=选中同音高整行
      const same=melNotes[trackId].filter(n=>n.pitch===note.pitch); setSelection(trackId,same);
      if(sel.notes.size) showSelMenu(e.clientX,e.clientY);
      toast("已选中该音高整行（"+same.length+" 个）"); });
    nd.addEventListener("contextmenu",e=>{ e.preventDefault(); e.stopPropagation(); delThis(); });   // 右键删除
    layer.appendChild(nd);
  });
  const _hintEl=rollHintEl[trackId]; if(_hintEl) _hintEl.style.display = melNotes[trackId].length ? "none" : "";   // 空轨道才显示引导
  drawMinimap(trackId); updateMinimapView(trackId);   // 迷你总览
  if(typeof renderRollCaret==="function") renderRollCaret(trackId);   // 键盘编辑光标（无障碍）
}
function stepFromX(grid,clientX){ const r=grid.getBoundingClientRect(); return Math.max(0,Math.min(STEPS-1,Math.floor((clientX-r.left)/STEP_W))); }
function rowFromY(grid,clientY){ const r=grid.getBoundingClientRect(); const n=rollRows[grid.dataset.track].length; return Math.max(0,Math.min(n-1,Math.floor((clientY-r.top)/ROWH))); }
function previewNote(trackId,pitch){ playTone(freq(pitch),now(),.3,melDefs[trackId].voice,1,trackId); }

/* ================= 键盘无障碍：卷帘编辑光标（纯键盘放/删音符 + 屏幕阅读器播报） =================
   卷帘 grid 可聚焦(role=application)；聚焦后：方向键移动光标、回车放/删音符、Delete 删除、
   Home/End 到首/尾步、PageUp/Down 跳小节、[ ] 改新音符时长。所有动作经 #srLive 语音播报。 */
const rollCaret={}, rollCaretEl={};
function srAnnounce(msg){ const el=document.getElementById("srLive"); if(el) el.textContent=msg; }
function _caret(trackId){ let c=rollCaret[trackId]; if(!c){ c=rollCaret[trackId]={step:0,row:Math.floor(rollRows[trackId].length/2)}; } return c; }
function renderRollCaret(trackId){
  const grid=rollGridEl[trackId]; if(!grid) return;
  let el=rollCaretEl[trackId];
  if(!el || el.parentNode!==grid){ el=document.createElement("div"); el.className="roll-caret"; grid.appendChild(el); rollCaretEl[trackId]=el; }
  const c=rollCaret[trackId]; if(!c) return;   // 可见性由 CSS :focus-visible 控制，这里只负责定位
  el.style.left=(c.step*STEP_W)+"px"; el.style.width=Math.max(STEP_W,(defaultLen[trackId]||2)*STEP_W)+"px";
  el.style.top=(c.row*ROWH)+"px"; el.style.height=ROWH+"px";
}
function caretIntoView(trackId){
  const sc=rollKeysScroll[trackId], c=rollCaret[trackId]; if(!sc||!c) return;
  const x=c.step*STEP_W, y=c.row*ROWH;
  if(x<sc.scrollLeft) sc.scrollLeft=x; else if(x+STEP_W>sc.scrollLeft+sc.clientWidth) sc.scrollLeft=x+STEP_W-sc.clientWidth;
  if(y<sc.scrollTop) sc.scrollTop=y; else if(y+ROWH>sc.scrollTop+sc.clientHeight) sc.scrollTop=y+ROWH-sc.clientHeight;
}
function announceCaret(trackId){
  const c=rollCaret[trackId], rows=rollRows[trackId]; if(!c) return;
  const bar=Math.floor(c.step/STEPS_PER_BAR)+1, st=c.step%STEPS_PER_BAR+1, pitch=rows[c.row];
  const here=melNotes[trackId].some(n=>n.pitch===pitch && n.start<=c.step && n.start+n.len>c.step);
  srAnnounce(pitch+" 第"+bar+"小节第"+st+"步"+(here?"（此处有音符，回车可删除）":""));
}
function toggleNoteAtCaret(trackId){
  const c=_caret(trackId), rows=rollRows[trackId], pitch=rows[c.row];
  ensureAudio(); if(AC&&AC.state==="suspended") AC.resume();
  const hitIdx=melNotes[trackId].findIndex(n=>n.pitch===pitch && n.start<=c.step && n.start+n.len>c.step);
  if(hitIdx>=0){ const n=melNotes[trackId][hitIdx]; if(sel.notes.has(n)){ sel.notes.delete(n); hideSelMenu(); } melNotes[trackId].splice(hitIdx,1); renderRoll(trackId); commit(); srAnnounce("已删除 "+pitch); }
  else { const len=Math.min(defaultLen[trackId]||2, STEPS-c.step); const note={pitch,start:c.step,len:Math.max(1,len),vel:DEFAULT_VEL};
    melNotes[trackId].push(note); renderRoll(trackId); previewNote(trackId,pitch); commit(); srAnnounce("已放置 "+pitch+"，时值 "+(len)+"/16"); }
}
function deleteNoteAtCaret(trackId){
  const c=_caret(trackId), rows=rollRows[trackId], pitch=rows[c.row];
  const hitIdx=melNotes[trackId].findIndex(n=>n.pitch===pitch && n.start<=c.step && n.start+n.len>c.step);
  if(hitIdx>=0){ const n=melNotes[trackId][hitIdx]; if(sel.notes.has(n)){ sel.notes.delete(n); hideSelMenu(); } melNotes[trackId].splice(hitIdx,1); renderRoll(trackId); commit(); srAnnounce("已删除 "+pitch); }
  else srAnnounce("此处没有音符");
}
const _LEN_NAMES={1:"1/16",2:"1/8",4:"1/4",8:"1/2"};
// grid keydown：返回 true 表示已处理（阻止默认与冒泡）
function rollKeydown(trackId,e){
  const rows=rollRows[trackId], c=_caret(trackId), k=e.key;
  const move=()=>{ caretIntoView(trackId); renderRollCaret(trackId); announceCaret(trackId); };
  if(k==="ArrowLeft"){ c.step=Math.max(0,c.step-1); move(); return true; }
  if(k==="ArrowRight"){ c.step=Math.min(STEPS-1,c.step+1); move(); return true; }
  if(k==="ArrowUp"){ c.row=Math.max(0,c.row-1); move(); previewNote(trackId,rows[c.row]); return true; }
  if(k==="ArrowDown"){ c.row=Math.min(rows.length-1,c.row+1); move(); previewNote(trackId,rows[c.row]); return true; }
  if(k==="Home"){ c.step=0; move(); return true; }
  if(k==="End"){ c.step=STEPS-1; move(); return true; }
  if(k==="PageUp"){ c.step=Math.max(0,c.step-STEPS_PER_BAR); move(); return true; }
  if(k==="PageDown"){ c.step=Math.min(STEPS-1,c.step+STEPS_PER_BAR); move(); return true; }
  if(k==="Enter"||k===" "){ toggleNoteAtCaret(trackId); renderRollCaret(trackId); return true; }
  if(k==="Delete"||k==="Backspace"){ deleteNoteAtCaret(trackId); renderRollCaret(trackId); return true; }
  if(k==="["||k==="]"){ const opts=[1,2,4,8]; let i=opts.indexOf(defaultLen[trackId]); if(i<0)i=1;
    i=Math.max(0,Math.min(opts.length-1,i+(k==="]"?1:-1))); defaultLen[trackId]=opts[i]; renderRollCaret(trackId);
    srAnnounce("新音符时值 "+_LEN_NAMES[opts[i]]); return true; }
  return false;
}

/* ================= Fretboard chord editors (guitar & bass) ================= */
// 每种乐器一份配置：弦的空弦 MIDI（从最低音弦到最高音弦）、显示品数、常用和弦指法库、默认指法
const CHORD_FRETS=6;
const FRET_CFG={
  guitar:{
    open:[40,45,50,55,59,64],           // E2 A2 D3 G3 B3 E4（6 弦）
    lib:{ "C":[-1,3,2,0,1,0],"A":[-1,0,2,2,2,0],"G":[3,2,0,0,0,3],"E":[0,2,2,1,0,0],
      "D":[-1,-1,0,2,3,2],"Am":[-1,0,2,2,1,0],"Em":[0,2,2,0,0,0],"Dm":[-1,-1,0,2,3,1],
      "F":[1,3,3,2,1,1],"Bm":[-1,2,4,4,3,2],"A7":[-1,0,2,0,2,0],"E7":[0,2,0,1,0,0],
      "G7":[3,2,0,0,0,1],"C7":[-1,3,2,3,1,0],"D7":[-1,-1,0,2,1,2],"Cadd9":[-1,3,2,0,3,0] },
    def:"Em"
  },
  bass:{
    open:[28,33,38,43],                 // E1 A1 D2 G2（4 弦标准调弦）
    // 贝斯常用“根音+五度/八度”走位（块状），[s4..s1] -1=不弹 0=空弦
    lib:{ "E":[0,2,2,-1],"A":[-1,0,2,2],"D":[-1,-1,0,2],"G":[-1,-1,-1,0],
      "C":[-1,3,2,0],"F":[1,3,3,-1],"B":[-1,2,4,4],"Bb":[-1,1,3,3],
      "E八度":[0,-1,-1,2],"A八度":[-1,0,-1,2],"根音C":[-1,3,-1,-1],"根音G":[3,-1,-1,-1] },
    def:"E"
  }
};
FRET_CFG.lguitar=FRET_CFG.guitar;   // 主音吉他与伴奏吉他共用同一套和弦库与调弦
// 每个编辑器实例的状态
const chordEd={};   // trackId -> { cfg, fretState[], fretBase, els:{...} }
function edChordMidis(ed){ const a=[]; ed.fretState.forEach((f,s)=>{ if(f>=0) a.push(ed.cfg.open[s]+f); }); return a.sort((x,y)=>x-y); }
function edGuessName(ed){
  const ms=edChordMidis(ed); if(!ms.length) return "—";
  const pcs=[...new Set(ms.map(m=>((m%12)+12)%12))], root=((ms[0]%12)+12)%12;
  const has=iv=>pcs.includes((root+iv)%12); let q="";
  if(has(4)&&has(7)) q=has(10)?"7":""; else if(has(3)&&has(7)) q=has(10)?"m7":"m"; else if(has(4)) q="";
  return CHROM[root]+q;
}
function edUpdateSide(ed){
  ed.els.name.textContent=edGuessName(ed);
  ed.els.notes.textContent="音符： "+(edChordMidis(ed).map(midiToNote).join("  ")||"（全部闷音/空）");
  edDrawStrings(ed);   // 同步刷新逐弦面板
}
function edDrawFretboard(ed){
  const fb=ed.els.fb, nstr=ed.cfg.open.length; fb.innerHTML=""; fb.style.setProperty("--nstr",nstr);
  const open=document.createElement("div"); open.className="fb-strings"; open.style.setProperty("--nstr",nstr);
  for(let s=0;s<nstr;s++){ const o=document.createElement("div"); const st=ed.fretState[s];
    o.className="fb-open"+(st===0?" o":"")+(st<0?" x":""); o.textContent=st<0?"✕":(st===0?"○":"");
    o.title="点击切换 空弦○ / 闷音✕";
    o.addEventListener("click",()=>{ ed.fretState[s]=(st<0)?0:(st===0?-1:0); edDrawFretboard(ed); edUpdateSide(ed); });
    open.appendChild(o); }
  fb.appendChild(open);
  const grid=document.createElement("div"); grid.className="fb-grid";
  for(let f=0;f<CHORD_FRETS;f++){ const fret=ed.fretBase+f;
    const row=document.createElement("div"); row.className="fb-frow"; row.style.setProperty("--nstr",nstr);
    for(let s=0;s<nstr;s++){ const cell=document.createElement("div"); cell.className="fb-cell";
      if(s===0){ const fn=document.createElement("div"); fn.className="fb-fretnum"; fn.textContent=fret; cell.appendChild(fn); }
      if(ed.fretState[s]===fret){ const dot=document.createElement("div"); dot.className="fb-dot"; dot.textContent=fret; cell.appendChild(dot); }
      cell.addEventListener("click",()=>{ ed.fretState[s]=(ed.fretState[s]===fret)?0:fret; edDrawFretboard(ed); edUpdateSide(ed); edPreview(ed); });
      row.appendChild(cell); }
    grid.appendChild(row); }
  fb.appendChild(grid);
}
function edLoadShape(ed,shape){
  ed.fretState=shape.slice();
  const frets=ed.fretState.filter(f=>f>0);
  ed.fretBase=frets.length?Math.max(1,Math.min(...frets)):1;
  if(ed.fretBase>1 && Math.max(...frets)-ed.fretBase>=CHORD_FRETS) ed.fretBase=Math.max(...frets)-CHORD_FRETS+1;
  edDrawFretboard(ed); edUpdateSide(ed);
}
function edPreview(ed){ const ms=edChordMidis(ed); ensureAudio(); if(AC.state==="suspended")AC.resume();
  const voice=melDefs[ed.track].voice;
  ms.forEach((m,i)=>playTone(freq(midiToNote(m)),now()+i*0.012,.5,voice,.9)); }
function edInsertStep(ed){
  let bar=Math.max(1,Math.min(BARS,parseInt(ed.els.bar.value,10)||1));
  let sib=Math.max(1,Math.min(STEPS_PER_BAR,parseInt(ed.els.step.value,10)||1));
  ed.els.bar.value=bar; ed.els.step.value=sib;
  return (bar-1)*STEPS_PER_BAR+(sib-1);
}
function edAdvance(ed,len){ let step=edInsertStep(ed)+len; if(step>STEPS-1) step=STEPS-1;
  ed.els.bar.value=Math.floor(step/STEPS_PER_BAR)+1; ed.els.step.value=step%STEPS_PER_BAR+1; }
function edInsert(ed){
  const ms=edChordMidis(ed); if(!ms.length){ toast("没有可放的音（全部闷音/不弹）"); return; }
  const tid=ed.track, voice=melDefs[tid].voice;
  const rows=rollRows[tid], top=noteToMidi(rows[0]), bot=noteToMidi(rows[rows.length-1]);
  const start=edInsertStep(ed), len=defaultLen[tid]; let added=0;
  ms.forEach(m=>{ if(m>=bot&&m<=top){ melNotes[tid].push({pitch:midiToNote(m),start,len}); added++; } });
  renderRoll(tid);
  if(added) commit();
  ms.forEach(m=>playTone(freq(midiToNote(m)),now(),.6,voice,.9));
  edAdvance(ed,len);
  const bar=Math.floor(start/STEPS_PER_BAR)+1, sib=start%STEPS_PER_BAR+1;
  toast(added?`已在第 ${bar} 小节·第 ${sib} 步放入 ${edGuessName(ed)}（${added} 音）`:"和弦音超出该轨音域");
}
// 某根弦当前的音（null=闷音/不弹）；s 为弦索引（0=最低音弦）
function edStringMidi(ed,s){ const f=ed.fretState[s]; return (f<0)?null:ed.cfg.open[s]+f; }
// 逐弦弹奏：把“单根弦”的音符放入谱子的当前位置，并前移位置指针（用于一根根弹琶音）
function edPluckString(ed,s){
  const mi=edStringMidi(ed,s); if(mi==null){ toast("这根弦是闷音/不弹"); return; }
  const tid=ed.track, voice=melDefs[tid].voice;
  const rows=rollRows[tid], top=noteToMidi(rows[0]), bot=noteToMidi(rows[rows.length-1]);
  if(mi<bot||mi>top){ toast("该音超出音域"); return; }
  const start=edInsertStep(ed), len=defaultLen[tid];
  melNotes[tid].push({pitch:midiToNote(mi),start,len});
  renderRoll(tid); commit();
  ensureAudio(); if(AC.state==="suspended")AC.resume();
  playTone(freq(midiToNote(mi)),now(),.5,voice,.9);
  edAdvance(ed,len);   // 弹一根就前移，方便连续拨弦
}
// 扫弦：按弦顺序把各弦的音依次放入（每弦错开半步的时值感），dir=1 从低到高，dir=-1 从高到低
function edStrum(ed,dir){
  const tid=ed.track, voice=melDefs[tid].voice;
  const rows=rollRows[tid], top=noteToMidi(rows[0]), bot=noteToMidi(rows[rows.length-1]);
  const n=ed.cfg.open.length;
  const order=[]; for(let s=0;s<n;s++) order.push(s); if(dir<0) order.reverse();
  const start=edInsertStep(ed), len=defaultLen[tid]; let added=0, k=0;
  order.forEach(s=>{ const mi=edStringMidi(ed,s); if(mi==null||mi<bot||mi>top) return;
    melNotes[tid].push({pitch:midiToNote(mi),start,len}); added++;
    playTone(freq(midiToNote(mi)),now()+k*0.04,.5,voice,.9); k++; });
  renderRoll(tid); if(added) commit(); edAdvance(ed,len);
  toast(added?`已扫弦放入 ${edGuessName(ed)}（${added} 音，同位置一叠）`:"没有可弹的弦");
}
// 渲染那一排可视化的弦
function edDrawStrings(ed){
  const wrap=ed.els.strings; if(!wrap) return; wrap.innerHTML="";
  const n=ed.cfg.open.length;
  // 从高音弦到低音弦显示（更接近实际看指板的视觉：最上面是最细的高音弦）
  for(let s=n-1;s>=0;s--){
    const mi=edStringMidi(ed,s), muted=(mi==null);
    const row=document.createElement("div"); row.className="strrow"+(muted?" muted":"");
    const label=STR_NAMES[ed.track]?STR_NAMES[ed.track][s]:("弦"+(s+1));
    const noteTxt=muted?"✕ 不弹":(midiToNote(mi));
    const jp=muted?"":`<span class="sjp">${jianpu(midiToNote(mi))}</span>`;
    row.innerHTML=`<span class="sidx">${label}</span><span class="sline${s<2?' thick':''}"></span><span class="snote">${noteTxt}${jp}</span>`;
    if(!muted) row.addEventListener("click",()=>edPluckString(ed,s));
    wrap.appendChild(row);
  }
}
const STR_NAMES={ guitar:["6弦E","5弦A","4弦D","3弦G","2弦B","1弦e"], lguitar:["6弦E","5弦A","4弦D","3弦G","2弦B","1弦e"], bass:["4弦E","3弦A","2弦D","1弦G"] };
/* ================= Fingerpick patterns (分解指法) ================= */
// 吉他弦编号约定：1=最高音弦(E4), 6=最低音弦(E2)，与吉他教学一致
// pattern 是一个拨弦序列，每个元素是弦号(1-6)，0=休止
const FINGERPICK_PRESETS=[
  {id:"5323",     name:"5-3-2-3",       label:"5323",     seq:[5,3,2,3],     default:true},
  {id:"1323",     name:"1-3-2-3",       label:"1323",     seq:[1,3,2,3]},
  {id:"532123",   name:"5-3-2-1-2-3",   label:"532123",   seq:[5,3,2,1,2,3]},
  {id:"4323",     name:"4-3-2-3",       label:"4323",     seq:[4,3,2,3]},
];
// 当前选中的指法模式状态
let fpState={presetId:"5323", pattern:[5,3,2,3]};
// 弦号(1-6) → 弦索引(0-5)：弦1=索引5(最高), 弦6=索引0(最低)
function strNumToIdx(n){ return (n>=1&&n<=6)? 6-n : -1; }
// 根据当前指板和弦 + 指法模式，把音符按拨弦顺序填入钢琴卷帘
function edFillFingerpick(ed,pattern){
  const tid=ed.track, voice=melDefs[tid].voice;
  const rows=rollRows[tid], top=noteToMidi(rows[0]), bot=noteToMidi(rows[rows.length-1]);
  let start=edInsertStep(ed), added=0, stepOffset=0;
  pattern.forEach(sNum=>{
    if(sNum===0){ stepOffset+=2; return; } // 休止也占2步
    const si=strNumToIdx(sNum);
    if(si<0||si>=ed.cfg.open.length) return;
    const mi=edStringMidi(ed,si);
    if(mi==null) return; // 闷音弦跳过
    if(mi<bot||mi>top) return;
    const s=start+stepOffset, len=defaultLen[tid];
    melNotes[tid].push({pitch:midiToNote(mi),start:s,len});
    added++; stepOffset+=2;
  });
  renderRoll(tid);
  if(added) commit();
  // 试听效果
  ensureAudio(); if(AC.state==="suspended") AC.resume();
  pattern.forEach((sNum,i)=>{
    if(sNum===0) return;
    const si=strNumToIdx(sNum);
    if(si<0||si>=ed.cfg.open.length) return;
    const mi=edStringMidi(ed,si);
    if(mi==null||mi<bot||mi>top) return;
    playTone(freq(midiToNote(mi)),now()+i*stepDur()*2,.5,voice,.85);
  });
  // 前移位置到填完之后
  edAdvance(ed,stepOffset>0?stepOffset:1);
  if(added) toast(`已按「${FINGERPICK_PRESETS.find(p=>p.id===fpState.presetId)?.label||"自定义"}」指法填入 ${added} 个音符`);
  else toast("指法中所有弦都是闷音/不弹，无法填入");
}
function buildChordEditor(sec,trackId){
  const cfg=FRET_CFG[trackId]; if(!cfg) return;
  const isBass=trackId==="bass";
  // 渲染指法序列的可视化面板：显示拨弦顺序+对应弦名+音符
  function renderFpPattern(ed){
    const wrap=ed.els.fpPattern; if(!wrap) return; wrap.innerHTML="";
    fpState.pattern.forEach((sNum,i)=>{
      const si=strNumToIdx(sNum);
      const mi=(sNum===0||si<0)?null:edStringMidi(ed,si);
      const muted=(mi==null);
      const div=document.createElement("div"); div.className="fpstep"+(muted?" empty":"");
      div.textContent=muted?"—":sNum;
      if(!muted) div.title=`第${i+1}拨 → ${sNum}弦(${STR_NAMES.guitar[si]}) = ${midiToNote(mi)} ${jianpu(midiToNote(mi))}`;
      // 点击试听单弦
      if(!muted) div.addEventListener("click",()=>{
        ensureAudio(); if(AC.state==="suspended") AC.resume();
        playTone(freq(midiToNote(mi)),now(),.4,melDefs[ed.track].voice,.8);
      });
      wrap.appendChild(div);
    });
  }
  // 试听整条指法序列（按拨弦顺序逐弦发声）
  function edPreviewFingerpick(ed,pattern){
    ensureAudio(); if(AC.state==="suspended") AC.resume();
    const voice=melDefs[ed.track].voice;
    pattern.forEach((sNum,i)=>{
      if(sNum===0) return;
      const si=strNumToIdx(sNum);
      if(si<0||si>=ed.cfg.open.length) return;
      const mi=edStringMidi(ed,si);
      if(mi==null) return;
      playTone(freq(midiToNote(mi)),now()+i*stepDur(),.5,voice,.85);
    });
  }
  const icon=isBass?"🎸":"🎸", title=isBass?"贝斯指板":"和弦指法编辑器";
  const box=document.createElement("div"); box.className="chordbox";
  box.innerHTML=`
    <h3 style="margin-top:0">${icon} ${title}</h3>
    <div class="chord-row">
    <div class="chord-left">
      <div class="fretboard fb-el"></div>
      <div class="chord-info">
        <div><span class="chord-name nm-el">—</span></div>
        <div class="chord-notes no-el"></div>
        <div>
          <div class="chord-notes" style="margin-bottom:4px">${isBass?"常用（点击载入走位）：":"常用和弦（点击载入指法）："}</div>
          <div class="chord-chips chips-el"></div>
        </div>
        <div class="chord-acts">
          <span class="tag">品位视图</span>
          <button class="btn sm up-el">▲ 高把位</button>
          <button class="btn sm dn-el">▼ 低把位</button>
          <button class="btn sm pv-el">🔊 试听</button>
        </div>
        <div class="chord-acts">
          <span class="tag">放入位置</span>
          <label class="poslab">第 <input type="number" min="1" value="1" class="posnum bar-el"> 小节</label>
          <label class="poslab">第 <input type="number" min="1" max="16" value="1" class="posnum step-el"> 步</label>
          <button class="btn ins-el" style="background:linear-gradient(90deg,var(--accent2),#c93f96);border:none;color:#1a0410">➕ 整块放入</button>
        </div>
        <div class="hint" style="margin:0">点指板圆点=按该品；顶部 ○/✕ 切换空弦/闷音（不弹）。位置 = 「第几小节·第几步」（每小节 16 步，1 步=1/16）；时长 = 上方“新音符时长”。</div>
      </div>
    </div>
    <div class="chord-right">
        <div class="strplay">
          <div class="strplay-title">🎸 逐弦弹奏（先在上面选好和弦字母 / 指法，再点下面的弦，逐根放入形成琶音）</div>
          <div class="strplay-strings str-el"></div>
          <div class="strplay-hint">点一根弦 = 把那根弦的音放到当前「第几小节·第几步」，并自动前移一格；这样一根根点就弹出分解和弦/琶音。闷音弦（✕）不可点。</div>
        </div>
        <div class="fingerpick fp-hide-el${isBass?' hidden':''}">
          <div class="fingerpick-title">🎶 分解指法（选好和弦 → 选指法模式 → 一键填入卷帘）</div>
          <div class="fingerpick-presets fp-presets-el"></div>
          <div class="fingerpick-pattern fp-pattern-el"></div>
          <div class="fpcontrols">
            <span class="tag">当前位置填入</span>
            <label class="poslab">第 <input type="number" min="1" value="1" class="posnum fp-bar-el"> 小节</label>
            <label class="poslab">第 <input type="number" min="1" max="16" value="1" class="posnum fp-step-el"> 步</label>
            <button class="btn fp-fill-el" style="background:linear-gradient(90deg,var(--accent2),#c93f96);border:none;color:#1a0410">✨ 一键填入</button>
          </div>
          <div class="fpnote-label">弦号 1=最高音弦(e) 6=最低音弦(E)；数字 = 拨弦顺序，按当前和弦指法自动匹配每根弦的音。<b style="color:var(--gold)">5323</b> 是最经典的分解和弦模式。</div>
        </div>
    </div>
    </div>`;
  sec.appendChild(box);
  const ed={ track:trackId, cfg, fretState:cfg.open.map(()=>0), fretBase:1, els:{
    fb:box.querySelector(".fb-el"), name:box.querySelector(".nm-el"), notes:box.querySelector(".no-el"),
    bar:box.querySelector(".bar-el"), step:box.querySelector(".step-el"), strings:box.querySelector(".str-el"),
    fpBar:box.querySelector(".fp-bar-el"), fpStep:box.querySelector(".fp-step-el"),
    fpPresets:box.querySelector(".fp-presets-el"), fpPattern:box.querySelector(".fp-pattern-el") } };
  chordEd[trackId]=ed;
  const chips=box.querySelector(".chips-el");
  Object.keys(cfg.lib).forEach(name=>{ const b=document.createElement("button"); b.className="chip"; b.textContent=name;
    b.addEventListener("click",()=>{ edLoadShape(ed,cfg.lib[name]); edPreview(ed); if(!isBass) renderFpPattern(ed); }); chips.appendChild(b); });
  box.querySelector(".up-el").addEventListener("click",()=>{ if(ed.fretBase<12){ ed.fretBase++; edDrawFretboard(ed); if(!isBass) renderFpPattern(ed); } });
  box.querySelector(".dn-el").addEventListener("click",()=>{ if(ed.fretBase>1){ ed.fretBase--; edDrawFretboard(ed); if(!isBass) renderFpPattern(ed); } });
  box.querySelector(".pv-el").addEventListener("click",()=>edPreview(ed));
  box.querySelector(".ins-el").addEventListener("click",()=>edInsert(ed));
  // 指法模式绑定（仅吉他）
  if(!isBass){
    const fpPresets=ed.els.fpPresets, fpPattern=ed.els.fpPattern;
    // 渲染预设按钮
    FINGERPICK_PRESETS.forEach(p=>{
      const b=document.createElement("button"); b.className="fpchip"+(p.default?" default":"")+(p.id===fpState.presetId?" active":"");
      b.textContent=p.label; b.title=p.name;
      b.addEventListener("click",()=>{
        fpState.presetId=p.id; fpState.pattern=p.seq.slice();
        fpPresets.querySelectorAll(".fpchip").forEach(x=>x.classList.remove("active"));
        b.classList.add("active");
        renderFpPattern(ed);
        edPreviewFingerpick(ed,fpState.pattern);
      });
      fpPresets.appendChild(b);
    });
    // 渲染指法序列可视化
    renderFpPattern(ed);
    // 一键填入
    box.querySelector(".fp-fill-el").addEventListener("click",()=>{
      // 同步位置指针到指法区域的输入
      if(ed.els.fpBar) ed.els.bar.value=ed.els.fpBar.value;
      if(ed.els.fpStep) ed.els.step.value=ed.els.fpStep.value;
      edFillFingerpick(ed,fpState.pattern);
      // 填完后同步位置
      if(ed.els.fpBar) ed.els.fpBar.value=ed.els.bar.value;
      if(ed.els.fpStep) ed.els.fpStep.value=ed.els.step.value;
    });
    // 试听指法
    // 试听在切换指法预设时自动触发
  }
  edLoadShape(ed,cfg.lib[cfg.def]);
}

/* drag state (create / resize) */
let drag=null;
document.addEventListener("pointermove",e=>{
  if(!drag) return;
  if(drag.type==="scrub"){
    const scrubEl=rollScrub[drag.track].parentElement; // handle -> scrub
    scrubTo(scrubEl,e.clientX); return;
  }
  if(drag.type==="marquee"){
    const r=drag.grid.getBoundingClientRect();
    let cx=Math.max(0,Math.min(drag.grid.clientWidth,e.clientX-r.left));
    let cy=Math.max(0,Math.min(drag.grid.clientHeight,e.clientY-r.top));
    const x=Math.min(cx,drag.sx), y=Math.min(cy,drag.sy), w=Math.abs(cx-drag.sx), h=Math.abs(cy-drag.sy);
    drag.box.style.left=x+"px"; drag.box.style.top=y+"px"; drag.box.style.width=w+"px"; drag.box.style.height=h+"px";
    drag.cur={x,y,w,h}; return;
  }
  const grid=rollGridEl[drag.track], step=stepFromX(grid,e.clientX);
  if(drag.type==="create"){ drag.note.len=Math.max(1,step-drag.note.start+1); renderRoll(drag.track);
    showDragTip(e.clientX,e.clientY,"第 "+bstep(drag.note.start)+" 起 · 长 "+drag.note.len+" 步"); }
  else if(drag.type==="resize"){ drag.note.len=Math.max(1,Math.min(STEPS-drag.note.start,step-drag.note.start+1)); renderRoll(drag.track);
    showDragTip(e.clientX,e.clientY,"长 "+drag.note.len+" 步（到第 "+bstep(drag.note.start+drag.note.len)+"）"); }
  else if(drag.type==="move"){
    const rows=rollRows[drag.track], ri=rowFromY(grid,e.clientY), g=drag.grab;
    let ns=g.origStart+(step-g.grabStep); ns=Math.max(0,Math.min(STEPS-drag.note.len,ns));   // 横向移位，保证不越界
    let nr=g.origRow+(ri-g.grabRow); nr=Math.max(0,Math.min(rows.length-1,nr));               // 纵向改音高
    const newPitch=rows[nr];
    if(newPitch!==drag.note.pitch) previewNote(drag.track,newPitch);   // 越过新音高就试听
    drag.note.start=ns; drag.note.pitch=newPitch;
    renderRoll(drag.track);
    showDragTip(e.clientX,e.clientY,"第 "+bstep(drag.note.start)+" · "+drag.note.pitch+"（"+jianpu(drag.note.pitch)+"）");
  }
});
document.addEventListener("pointerup",e=>{
  hideDragTip();
  if(drag){
    if(drag.type==="create"||drag.type==="resize"||drag.type==="move") commit();   // 放音符 / 调时长 / 移动 完成，记一步
    else if(drag.type==="marquee"){ if(drag.cur && (drag.cur.w>=4||drag.cur.h>=4)) _suppressCtx=true;   // 拖过就吞掉随后的右键菜单
      finishMarquee(drag, e.clientX, e.clientY); }                                    // 框选完成，选中并弹菜单
  }
  drag=null;
});
