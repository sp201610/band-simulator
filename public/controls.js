"use strict";
/* ================= Controls ================= */
const bpmEl=document.getElementById("bpm"), bpmVal=document.getElementById("bpmVal"), bpmValSticky=document.getElementById("bpmValSticky");
function syncBpmUI(){ bpmVal.textContent=bpm; if(bpmValSticky) bpmValSticky.textContent=bpm; if(bpmEl.value!=bpm) bpmEl.value=bpm; }
bpmEl.addEventListener("input",()=>{ bpm=+bpmEl.value; syncBpmUI(); });
function nudgeBpm(d){ bpm=Math.max(50,Math.min(200,bpm+d)); syncBpmUI(); }
const _bpmDown=document.getElementById("bpmDown"), _bpmUp=document.getElementById("bpmUp");
if(_bpmDown) _bpmDown.addEventListener("click",()=>nudgeBpm(-1));
if(_bpmUp) _bpmUp.addEventListener("click",()=>nudgeBpm(1));
const swEl=document.getElementById("swing"), swVal=document.getElementById("swingVal");
swEl.addEventListener("input",()=>{ swing=+swEl.value; swVal.textContent=swing+"%"; });
const volEl=document.getElementById("vol"), volVal=document.getElementById("volVal");
volEl.addEventListener("input",()=>{ volVal.textContent=volEl.value; if(master) master.gain.value=volEl.value/100; });
const reverbEl=document.getElementById("reverb"), reverbValEl=document.getElementById("reverbVal");
reverbEl.addEventListener("input",()=>{ reverbValEl.textContent=reverbEl.value; ensureAudio(); setReverb((+reverbEl.value)/100); });
const delayEl=document.getElementById("delay"), delayValEl=document.getElementById("delayVal");
delayEl.addEventListener("input",()=>{ delayValEl.textContent=delayEl.value; ensureAudio(); setDelay((+delayEl.value)/100); });
/* 音阶高亮控件 */
(function(){
  const rsel=document.getElementById("scaleRoot"), tsel=document.getElementById("scaleType"), tog=document.getElementById("scaleToggle");
  if(!rsel) return;
  CHROM.forEach((n,i)=>{ const o=document.createElement("option"); o.value=i; o.textContent=n; rsel.appendChild(o); });
  rsel.value=scaleRoot; tsel.value=scaleType;
  rsel.addEventListener("change",()=>{ scaleRoot=+rsel.value; applyScaleHighlight(); });
  tsel.addEventListener("change",()=>{ scaleType=tsel.value; applyScaleHighlight(); });
  tog.addEventListener("click",()=>{ scaleOn=!scaleOn; tog.textContent="🎼 高亮 "+(scaleOn?"开":"关"); tog.classList.toggle("on",scaleOn); applyScaleHighlight(); });
})();
/* 自动化：速度渐变 / 力度包络（载入作品后由 syncAutomationUI 回填 UI） */
function syncAutomationUI(){
  const to=document.getElementById("tempoRampOn"); if(!to) return;
  to.checked=tempoRamp.on;
  document.getElementById("tempoEndBpm").value=Math.round(tempoRamp.endBpm);
  document.getElementById("dynOn").checked=dyn.on;
  document.getElementById("dynStart").value=Math.round(dyn.start*100);
  document.getElementById("dynEnd").value=Math.round(dyn.end*100);
}
(function(){
  const to=document.getElementById("tempoRampOn"); if(!to) return;
  const te=document.getElementById("tempoEndBpm"), dO=document.getElementById("dynOn"),
        ds=document.getElementById("dynStart"), de=document.getElementById("dynEnd");
  function pull(){ tempoRamp.on=to.checked; tempoRamp.endBpm=Math.max(20,Math.min(300,+te.value||104));
    dyn.on=dO.checked; dyn.start=Math.max(0,Math.min(1.5,(+ds.value||0)/100)); dyn.end=Math.max(0,Math.min(1.5,(+de.value||0)/100)); }
  [to,dO,te,ds,de].forEach(el=>el.addEventListener("change",()=>{ pull(); if(typeof commit==="function") commit(); }));
  [te,ds,de].forEach(el=>el.addEventListener("input",pull));
  syncAutomationUI();
})();
document.getElementById("metroBtn").addEventListener("click",e=>{ metro=!metro;
  e.target.textContent="🥁 节拍器 "+(metro?"开":"关"); e.target.style.borderColor=metro?"var(--accent)":"var(--line)"; });
// 同步页面上所有“跟踪光标”按钮（顶部 + 各卷帘工具栏）
function setFollowBtns(){ document.querySelectorAll(".js-follow").forEach(b=>{
  b.textContent="🎯 跟踪光标 "+(followCursor?"开":"关");
  b.style.borderColor=followCursor?"var(--accent)":"var(--line)";
  b.classList.toggle("on",followCursor); }); }
setFollowBtns(); // 默认开
document.addEventListener("click",e=>{ if(!e.target.closest(".js-follow")) return;
  followCursor=!followCursor; setFollowBtns();
  if(followCursor && playing) followScroll(playPos); });

document.querySelectorAll("[data-dpreset]").forEach(b=>b.addEventListener("click",()=>{ ensureAudio(); loadDrumPreset(b.dataset.dpreset); commit(); }));
document.getElementById("clearDrums").addEventListener("click",()=>{ drumDefs.forEach(d=>drumGrid[d.id].fill(0)); renderDrums(); commit(); });
/* 拍号 */
(function(){ const sel=document.getElementById("tsSel"); if(!sel) return;
  sel.value=tsNum+"/"+tsDen;
  sel.addEventListener("change",()=>{ const m=sel.value.split("/"); setTimeSig(+m[0],+m[1]); commit(); toast("拍号 = "+tsNum+"/"+tsDen+"（每小节 "+STEPS_PER_BAR+" 步）"); });
})();
document.getElementById("barPlus").addEventListener("click",()=>{ setBars(BARS+1); toast(BARS>=MAX_BARS?"已到最大长度":"已加到 "+BARS+" 小节"); commit(); });
document.getElementById("barMinus").addEventListener("click",()=>{ if(BARS<=1){ toast("至少保留 1 小节"); return; } setBars(BARS-1); toast("已缩短到 "+BARS+" 小节"); commit(); });
/* ---- 卷帘横向缩放（仅改显示宽度，不改数据；视图设置不入序列化） ---- */
let zoom=1;
function applyZoom(){
  STEP_W=Math.round(BASE_STEP_W*zoom);
  document.documentElement.style.setProperty("--stepw", STEP_W+"px");   // 同步 CSS 里用 --stepw 的宽度
  const zl=document.getElementById("zoomLabel"); if(zl) zl.textContent=Math.round(zoom*100)+"%";
  Object.keys(melDefs).forEach(k=>{ resizeRoll(k); renderRoll(k); });   // 重排音符 + 重建标尺/宽度
  drawCursor(playPos);                                                  // 重新定位光标/播放线
}
function setZoom(z){ const nz=Math.max(0.5,Math.min(2, Math.round(z*100)/100)); if(nz===zoom) return; zoom=nz; applyZoom(); }
document.getElementById("zoomOut").addEventListener("click",()=>setZoom(zoom-0.25));
document.getElementById("zoomIn").addEventListener("click",()=>setZoom(zoom+0.25));

/* ---- 区域复制：把选定小节范围的鼓点与音符整体复制到目标位置 ---- */
function copyRegion(){
  const gi=id=>parseInt(document.getElementById(id).value,10);
  let from=gi("cpFrom"), to=gi("cpTo"), dest=gi("cpDest");
  if(!(from>=1)||!(to>=1)||!(dest>=1)){ toast("请填写有效的小节号（≥1）"); return; }
  if(from>to){ const t=from; from=to; to=t; }               // 允许反填，自动交换
  if(to>BARS){ toast("源范围超出当前长度（共 "+BARS+" 小节）"); return; }
  const sel=[...document.getElementById("cpTracks").selectedOptions].map(o=>o.value);
  if(!sel.length){ toast("请在「轨道」里至少选择一条要复制的轨"); return; }
  const drumIds=sel.filter(id=>drumGrid[id]!==undefined);   // 选定轨中的鼓件
  const melIds =sel.filter(id=>melNotes[id]!==undefined);    // 选定轨中的乐器轨
  const spanBars=to-from+1, spanSteps=spanBars*STEPS_PER_BAR;
  const srcStart=(from-1)*STEPS_PER_BAR, destStart=(dest-1)*STEPS_PER_BAR, destEnd=destStart+spanSteps;
  if(destEnd>MAX_BARS*STEPS_PER_BAR){ toast("目标位置超出最大长度（最多 "+MAX_BARS+" 小节）"); return; }

  // 1) 先快照源区域（避免源/目标重叠时被自身覆盖）
  const snapDrum={}; drumIds.forEach(id=>{ snapDrum[id]=drumGrid[id].slice(srcStart,srcStart+spanSteps); });
  const snapMel={};
  melIds.forEach(k=>{
    snapMel[k]=melNotes[k].filter(n=>n.start>=srcStart && n.start<srcStart+spanSteps)
      .map(n=>({pitch:n.pitch, off:n.start-srcStart, len:Math.max(1,Math.min(n.len,spanSteps-(n.start-srcStart)))}));
  });

  // 2) 目标超出现有长度则先加长
  const neededBars=Math.ceil(destEnd/STEPS_PER_BAR);
  if(neededBars>BARS) setBars(neededBars);

  // 3) 写入目标区域（覆盖原有内容）
  drumIds.forEach(id=>{ const src=snapDrum[id];
    for(let i=0;i<spanSteps;i++) drumGrid[id][destStart+i]=src[i]||0; });
  melIds.forEach(k=>{
    melNotes[k]=melNotes[k].filter(n=>!(n.start>=destStart && n.start<destEnd));   // 清掉目标区内原有音符
    snapMel[k].forEach(s=>{ let len=Math.min(s.len,STEPS-(destStart+s.off));
      if(len>=1) melNotes[k].push({pitch:s.pitch, start:destStart+s.off, len}); });
  });

  // 4) 重绘
  if(drumIds.length) renderDrums();
  if(melIds.length) melIds.forEach(k=>renderRoll(k));
  const nameOf=id=>{ const d=drumDefs.find(x=>x.id===id); return d?d.name:(melDefs[id]?melDefs[id].name:id); };
  const names=sel.map(nameOf).join("、");
  toast("已复制第 "+from+"–"+to+" 小节（"+names+"）到第 "+dest+"–"+(dest+spanBars-1)+" 小节");
  commit();
}
document.getElementById("cpDo").addEventListener("click",copyRegion);

/* 区域复制：轨道多选（鼓件 + 各乐器轨，含主音吉他），默认全选 */
function buildCpTracks(){
  const sel=document.getElementById("cpTracks"); if(!sel) return;
  sel.innerHTML="";
  const g1=document.createElement("optgroup"); g1.label="鼓组";
  drumDefs.forEach(d=>{ const o=document.createElement("option"); o.value=d.id; o.textContent=d.name; g1.appendChild(o); });
  sel.appendChild(g1);
  const g2=document.createElement("optgroup"); g2.label="乐器";
  Object.keys(melDefs).forEach(k=>{ const o=document.createElement("option"); o.value=k; o.textContent=melDefs[k].name; g2.appendChild(o); });
  sel.appendChild(g2);
  [...sel.options].forEach(o=>o.selected=true);   // 默认全选，等同原来“鼓+乐器都勾选”
  syncCpUI();
}
function setCpSel(pred){
  const sel=document.getElementById("cpTracks");
  [...sel.options].forEach(o=>o.selected=pred(o.value));
  syncCpUI();
}
document.getElementById("cpSelAll").addEventListener("click",()=>setCpSel(()=>true));
document.getElementById("cpSelNone").addEventListener("click",()=>setCpSel(()=>false));
document.getElementById("cpSelDrums").addEventListener("click",()=>setCpSel(id=>drumGrid[id]!==undefined));
document.getElementById("cpSelMel").addEventListener("click",()=>setCpSel(id=>melNotes[id]!==undefined));
// 自定义轨道多选 UI（与整体风格一致）；原生 select 仅作逻辑载体（已隐藏）
function colorOfTrack(id){ const d=drumDefs.find(x=>x.id===id); if(d) return d.color; return melDefs[id]?melDefs[id].color:null; }
function updateCpTrigger(opt){
  const t=document.getElementById("cpTriggerText"); if(!t) return;
  const sel=opt.filter(o=>o.selected).length, tot=opt.length;
  t.textContent = sel===tot ? "全部轨道（"+tot+"）" : (sel===0 ? "未选择轨道" : "已选 "+sel+" / "+tot+" 轨");
}
function syncCpUI(){
  const sel=document.getElementById("cpTracks"), list=document.getElementById("cpList");
  if(!sel||!list) return;
  const opt=[...sel.options]; list.innerHTML="";
  let curGrp=null;
  opt.forEach(o=>{
    const grp=o.parentNode.tagName==="OPTGROUP"?o.parentNode.label:"";
    if(grp!==curGrp){ curGrp=grp; const g=document.createElement("div"); g.className="cp-grp"; g.textContent=grp; list.appendChild(g); }
    const row=document.createElement("div"); row.className="cp-row"+(o.selected?" on":"");
    const chk=document.createElement("div"); chk.className="cp-check";
    const dot=document.createElement("div"); dot.className="cp-dot"; const c=colorOfTrack(o.value); if(c) dot.style.background=c;
    const nm=document.createElement("div"); nm.className="cp-name"; nm.textContent=o.textContent;
    row.append(chk,dot,nm);
    row.addEventListener("click",()=>{ o.selected=!o.selected; syncCpUI(); });
    list.appendChild(row);
  });
  updateCpTrigger(opt);
}
const cpTrigger=document.getElementById("cpTrigger");
if(cpTrigger) cpTrigger.addEventListener("click",e=>{ e.stopPropagation();
  document.getElementById("cpPop").hidden=!document.getElementById("cpPop").hidden; });
document.addEventListener("click",e=>{ const pop=document.getElementById("cpPop");
  if(pop && !pop.hidden && !pop.contains(e.target) && e.target!==cpTrigger && !cpTrigger.contains(e.target)) pop.hidden=true; });
buildCpTracks();

/* ---- 轨→轨复制：把源轨的选定小节复制到目标轨（同类型） ---- */
const T2T_GROUPS=[
  {label:"鼓组", ids:drumDefs.map(d=>d.id)},
  {label:"乐器", ids:Object.keys(melDefs)}
];
function buildT2tOptions(selId){
  const sel=document.getElementById(selId); if(!sel) return; sel.innerHTML="";
  T2T_GROUPS.forEach(g=>{
    const og=document.createElement("optgroup"); og.label=g.label;
    g.ids.forEach(id=>{ const o=document.createElement("option"); o.value=id;
      o.textContent=(drumDefs.find(x=>x.id===id)?.name)||melDefs[id].name; og.appendChild(o); });
    sel.appendChild(og);
  });
  sel.selectedIndex=-1;   // 无默认选中，强制用户选择
}
// 自定义“单选”下拉（复用 cp-trigger / cp-pop / cp-list 风格）
function buildSingleSelect(selId, triggerId, popId, listId, textId, placeholder){
  const sel=document.getElementById(selId), trigger=document.getElementById(triggerId),
        pop=document.getElementById(popId), list=document.getElementById(listId),
        text=document.getElementById(textId);
  if(!sel||!trigger||!pop||!list||!text) return;
  function render(){
    list.innerHTML=""; let curGrp=null;
    [...sel.options].forEach(o=>{
      if(o.hidden) return;                                  // 跳过占位项
      const grp=o.parentNode.tagName==="OPTGROUP"?o.parentNode.label:"";
      if(grp!==curGrp){ curGrp=grp; const g=document.createElement("div"); g.className="cp-grp"; g.textContent=grp; list.appendChild(g); }
      const row=document.createElement("div"); row.className="cp-row"+(o.selected?" on":"");
      const chk=document.createElement("div"); chk.className="cp-check";
      const dot=document.createElement("div"); dot.className="cp-dot"; const c=colorOfTrack(o.value); if(c) dot.style.background=c;
      const nm=document.createElement("div"); nm.className="cp-name"; nm.textContent=o.textContent;
      row.append(chk,dot,nm);
      row.addEventListener("click",()=>{ [...sel.options].forEach(x=>x.selected=false); o.selected=true; render(); pop.hidden=true; });
      list.appendChild(row);
    });
    const selOpt=[...sel.options].find(o=>o.selected && !o.hidden);
    text.textContent=selOpt?selOpt.textContent:(placeholder||(selId==="t2tSrc"?"选择源轨":"选择目标轨"));
  }
  trigger.addEventListener("click",e=>{ e.stopPropagation(); pop.hidden=!pop.hidden; });
  document.addEventListener("click",e=>{ if(!pop.hidden && !pop.contains(e.target) && e.target!==trigger && !trigger.contains(e.target)) pop.hidden=true; });
  sel._render=render; render();
}
buildT2tOptions("t2tSrc"); buildT2tOptions("t2tDst");
buildSingleSelect("t2tSrc","t2tSrcTrigger","t2tSrcPop","t2tSrcList","t2tSrcText");
buildSingleSelect("t2tDst","t2tDstTrigger","t2tDstPop","t2tDstList","t2tDstText");
function copyTrackToTrack(){
  const gi=id=>parseInt(document.getElementById(id).value,10);
  let from=gi("t2tFrom"), to=gi("t2tTo"), dest=gi("t2tDest");
  if(!(from>=1)||!(to>=1)||!(dest>=1)){ toast("请填写有效的小节号（≥1）"); return; }
  if(from>to){ const t=from; from=to; to=t; }                       // 允许反填，自动交换
  if(to>BARS){ toast("源范围超出当前长度（共 "+BARS+" 小节）"); return; }
  const src=document.getElementById("t2tSrc").value, dst=document.getElementById("t2tDst").value;
  if(!src||!dst){ toast("请选择源轨与目标轨"); return; }
  if(src===dst){ toast("源轨与目标轨不能相同"); return; }
  const srcDrum=drumGrid[src]!==undefined, dstDrum=drumGrid[dst]!==undefined;
  if(srcDrum!==dstDrum){ toast("源轨与目标轨类型不同（鼓组/乐器），无法复制"); return; }
  const spanBars=to-from+1, spanSteps=spanBars*STEPS_PER_BAR;
  const srcStart=(from-1)*STEPS_PER_BAR, destStart=(dest-1)*STEPS_PER_BAR, destEnd=destStart+spanSteps;
  if(destEnd>MAX_BARS*STEPS_PER_BAR){ toast("目标位置超出最大长度（最多 "+MAX_BARS+" 小节）"); return; }

  if(srcDrum){
    const snap=drumGrid[src].slice(srcStart,srcStart+spanSteps);     // 先快照（鼓点为布尔数组）
    const need=Math.ceil(destEnd/STEPS_PER_BAR); if(need>BARS) setBars(need);
    for(let i=0;i<spanSteps;i++) drumGrid[dst][destStart+i]=snap[i]||0;
  } else {
    const snapRaw=melNotes[src]                                       // 先快照（音符对象）
      .filter(n=>n.start>=srcStart && n.start<srcStart+spanSteps)
      .map(n=>({midi:noteToMidi(n.pitch), off:n.start-srcStart, len:Math.max(1,Math.min(n.len,spanSteps-(n.start-srcStart)))}));
    // 目标乐器轨音域可能不同：整段统一升/降八度塞进新轨
    const loM=noteToMidi(melDefs[dst].lo), hiM=noteToMidi(melDefs[dst].hi);
    const shifted=fitPassageToRange(snapRaw.map(s=>s.midi), loM, hiM);
    const snap=snapRaw.map((s,i)=>({pitch:midiToNote(shifted[i]), off:s.off, len:s.len}));
    const need=Math.ceil(destEnd/STEPS_PER_BAR); if(need>BARS) setBars(need);
    melNotes[dst]=melNotes[dst].filter(n=>!(n.start>=destStart && n.start<destEnd));  // 清目标区间
    snap.forEach(s=>{ let len=Math.min(s.len,STEPS-(destStart+s.off)); if(len>=1) melNotes[dst].push({pitch:s.pitch,start:destStart+s.off,len}); });
  }

  if(srcDrum) renderDrums(); else renderRoll(dst);
  const nameOf=id=>{ const d=drumDefs.find(x=>x.id===id); return d?d.name:(melDefs[id]?melDefs[id].name:id); };
  toast("已把 "+nameOf(src)+" 第 "+from+"–"+to+" 小节复制到 "+nameOf(dst)+" 第 "+dest+"–"+(dest+spanBars-1)+" 小节");
  commit();
}
document.getElementById("t2tDo").addEventListener("click",copyTrackToTrack);

/* ---- 音高偏移（移调）：选定乐器轨的若干小节，整体升/降 半音/1音/八度 ---- */
function buildTpOptions(){
  const sel=document.getElementById("tpTrack"); if(!sel) return; sel.innerHTML="";
  const og=document.createElement("optgroup"); og.label="乐器";
  Object.keys(melDefs).forEach(k=>{ const o=document.createElement("option"); o.value=k; o.textContent=melDefs[k].name; og.appendChild(o); });
  sel.appendChild(og); sel.selectedIndex=-1;   // 仅乐器轨（鼓组无音高）
}
buildTpOptions();
buildSingleSelect("tpTrack","tpTrackTrigger","tpTrackPop","tpTrackList","tpTrackText","选择轨");
let tpAmt=1;   // 当前偏移量（半音数）
document.querySelectorAll("#tpAmtSeg button").forEach(b=>b.addEventListener("click",()=>{
  document.querySelectorAll("#tpAmtSeg button").forEach(x=>x.classList.remove("on"));
  b.classList.add("on"); tpAmt=parseInt(b.dataset.amt,10);
}));
function transposeTrack(dir){   // dir: +1 升 / -1 降
  const gi=id=>parseInt(document.getElementById(id).value,10);
  let from=gi("tpFrom"), to=gi("tpTo");
  if(!(from>=1)||!(to>=1)){ toast("请填写有效的小节号（≥1）"); return; }
  if(from>to){ const t=from; from=to; to=t; }
  if(to>BARS){ toast("范围超出当前长度（共 "+BARS+" 小节）"); return; }
  const id=document.getElementById("tpTrack").value;
  if(!id){ toast("请选择要移调的轨（仅乐器轨）"); return; }
  if(melNotes[id]===undefined){ toast("该轨为鼓组，没有可移调的音高"); return; }
  const delta=dir*tpAmt;
  const loM=noteToMidi(melDefs[id].lo), hiM=noteToMidi(melDefs[id].hi);
  const srcStart=(from-1)*STEPS_PER_BAR, srcEnd=to*STEPS_PER_BAR;
  let cnt=0;
  melNotes[id].forEach(n=>{
    if(n.start>=srcStart && n.start<srcEnd){
      let m=noteToMidi(n.pitch)+delta;
      while(m<loM) m+=12; while(m>hiM) m-=12;   // 超出音域按八度夹回
      n.pitch=midiToNote(m); cnt++;
    }
  });
  renderRoll(id);
  const nameOf=melDefs[id]?melDefs[id].name:id;
  const amtTxt=tpAmt===1?"半音":(tpAmt===2?"1音":"八度");
  toast("已把 "+nameOf+" 第 "+from+"–"+to+" 小节整体"+(dir>0?"升":"降")+amtTxt+"（"+cnt+" 个音）");
  if(cnt) commit();
}
document.getElementById("tpUp").addEventListener("click",()=>transposeTrack(1));
document.getElementById("tpDown").addEventListener("click",()=>transposeTrack(-1));

/* ================= Tabs（两级：一级=乐器种类 / 鼓组 / 混音台，二级=该类乐器） ================= */
const TAB_IDS=["overview", "drums", ...INSTRUMENTS.map(i=>i.id), "mix", "chord", "song"];
const _groupInsts={}; GROUPS.forEach(g=>_groupInsts[g.key]=INSTRUMENTS.filter(it=>it.group===g.key));
let curTab="drums";                        // 当前显示的具体 section（drums / 乐器id / mix）——供键盘弹奏等使用
let curGroup="drums";                       // 当前展开的一级（drums / 种类key / mix）
const _lastInst={}; GROUPS.forEach(g=>_lastInst[g.key]=(_groupInsts[g.key][0]||{}).id);   // 记住每类上次选的乐器
function _showSection(id){ TAB_IDS.forEach(x=>{ const s=document.getElementById("tab-"+x); if(s) s.classList.toggle("hidden",x!==id); }); }
function _syncL1(){ document.querySelectorAll("#tabsL1 .tab").forEach(b=>{ const on=b.dataset.l1===curGroup; b.classList.toggle("active",on); b.setAttribute("aria-selected",on?"true":"false"); }); }
function _renderL2(){
  const wrap=document.getElementById("tabsL2");
  if(curGroup==="drums"||curGroup==="mix"||curGroup==="song"||curGroup==="overview"||curGroup==="chord"){ wrap.innerHTML=""; wrap.classList.add("hidden"); return; }
  wrap.classList.remove("hidden");
  wrap.innerHTML=_groupInsts[curGroup].map(it=>`<button class="subtab${it.id===curTab?" active":""}" data-tab="${it.id}" role="tab" aria-selected="${it.id===curTab}">${it.emoji} ${it.name}</button>`).join("");
}
let _rollTipShown=false;
function maybeRollTip(){
  if(_rollTipShown) return; _rollTipShown=true;
  try{ if(localStorage.getItem("band_roll_tip")==="1") return; localStorage.setItem("band_roll_tip","1"); }catch(e){}
  toast("💡 卷帘小技巧：右键拖动=框选 · Ctrl/⌘+左键=多选 · Tab 聚焦后 方向键+回车 纯键盘编辑 · [ ] 改时值（更多见标题「⌨️ 手势/快捷键」）");
}
function selectInstrument(id){ curTab=id; _showSection(id); if(melDefs[id]){ ensureSoundfont(melDefs[id].voice); renderRoll(id); drawCursor(playPos); maybeRollTip(); } _renderL2(); }
function selectGroup(l1){
  curGroup=l1;
  if(l1==="drums"){ curTab="drums"; _showSection("drums"); }
  else if(l1==="mix"){ curTab="mix"; _showSection("mix"); }
  else if(l1==="song"){ curTab="song"; _showSection("song"); }
  else if(l1==="overview"){ curTab="overview"; _showSection("overview"); if(typeof renderOverview==="function") renderOverview(); }
  else if(l1==="chord"){ curTab="chord"; _showSection("chord"); if(typeof renderChordLane==="function") renderChordLane(); if(typeof renderChordPickers==="function") renderChordPickers(); }
  else { selectInstrument(_lastInst[l1] || _groupInsts[l1][0].id); }
  _syncL1(); _renderL2();
}
document.getElementById("tabsL1").addEventListener("click",e=>{ const b=e.target.closest("[data-l1]"); if(b) selectGroup(b.dataset.l1); });
document.getElementById("tabsL2").addEventListener("click",e=>{ const b=e.target.closest("[data-tab]"); if(b){ _lastInst[curGroup]=b.dataset.tab; selectInstrument(b.dataset.tab); } });
selectGroup("drums");   // 初始显示鼓组

/* ================= Toast ================= */
let toastT=null;
/* toast(msg[, type]) —— type 省略时按文案自动分级：error/warn/ok/info。
   左侧语义色条+圆形图标由 CSS 按 data-type 渲染，向后兼容旧的单参调用。 */
function toast(msg,type){
  const el=document.getElementById("toast"); if(!el) return;
  msg=String(msg);
  if(!type){
    if(/失败|无法|不支持|错误|出错/.test(msg)) type="error";
    else if(/请|至少|超出|超过|不能|已到最大|范围超出|类型不同/.test(msg)) type="warn";
    else if(/✅|完成|成功|已(复制|另存|加到|缩短|恢复|保存|更新|应用)|已保存|已复制/.test(msg)) type="ok";
    else type="info";
  }
  el.dataset.type=type;
  el.textContent="";
  const ic=document.createElement("span"); ic.className="toast-ic";
  ic.textContent=({ok:"✓",warn:"!",error:"✕",info:"›"})[type]||"›";
  el.appendChild(ic); el.appendChild(document.createTextNode(msg));
  el.classList.add("show");
  clearTimeout(toastT); toastT=setTimeout(()=>el.classList.remove("show"),2000); }

/* ================= Recording ================= */
let recorder=null, recChunks=[], recTimer=null, recStart=0;
const recBtn=document.getElementById("recBtn"), recTimeEl=document.getElementById("recTime");
const recResult=document.getElementById("recResult"), recAudio=document.getElementById("recAudio"), recDownload=document.getElementById("recDownload");
function pickMime(){ const o=["audio/webm;codecs=opus","audio/webm","audio/ogg;codecs=opus","audio/mp4"];
  for(const m of o){ if(window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m; } return ""; }
function fmt(s){ const m=Math.floor(s/60),ss=Math.floor(s%60); return `● ${String(m).padStart(2,"0")}:${String(ss).padStart(2,"0")}`; }
function startRec(){ ensureAudio(); if(AC.state==="suspended") AC.resume();
  if(!window.MediaRecorder){ toast("当前浏览器不支持录音 😢"); return; }
  const mime=pickMime();
  try{ recorder=new MediaRecorder(recDest.stream, mime?{mimeType:mime}:undefined); }catch(e){ toast("录音初始化失败"); return; }
  recChunks=[]; recorder.ondataavailable=e=>{ if(e.data.size>0) recChunks.push(e.data); };
  recorder.onstop=()=>{ const blob=new Blob(recChunks,{type:recChunks[0]?recChunks[0].type:"audio/webm"});
    const url=URL.createObjectURL(blob); recAudio.src=url; recDownload.href=url;
    const ext=(blob.type.indexOf("mp4")>=0)?"m4a":(blob.type.indexOf("ogg")>=0)?"ogg":"webm";
    recDownload.download="我的作品."+ext; recResult.classList.remove("hidden"); };
  recorder.start(); recStart=performance.now();
  recBtn.textContent="⏹ 停止录制"; recBtn.classList.add("rec-on");
  recTimeEl.classList.remove("hidden"); recResult.classList.add("hidden");
  recTimer=setInterval(()=>{ recTimeEl.textContent=fmt((performance.now()-recStart)/1000); },250);
  toast("开始录制 🔴"); }
function stopRec(){ if(recorder&&recorder.state!=="inactive") recorder.stop(); clearInterval(recTimer);
  recBtn.textContent="🔴 录制"; recBtn.classList.remove("rec-on"); recTimeEl.classList.add("hidden"); toast("录制完成 ✅"); }
recBtn.addEventListener("click",()=>{ (recorder&&recorder.state==="recording")?stopRec():startRec(); });
