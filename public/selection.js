"use strict";
/* ================= Serialize / Apply ================= */
// 把某段快照的鼓/旋律转成紧凑存储形态（与旧单段格式一致，便于向后兼容）
function _drumsToStore(drums){ const o={}; drumDefs.forEach(d=>o[d.id]=(drums[d.id]||[]).map(x=> x>0 ? Math.max(1,Math.min(9,Math.round(x*9))) : 0).join("")); return o; }
function _melToStore(mel){ const o={}; Object.keys(melNotes).forEach(k=>{ const arr=mel[k]||[];
  o[k]=arr.map(n=>(n.vel!=null&&n.vel!==DEFAULT_VEL)?[n.pitch,n.start,n.len,+(+n.vel).toFixed(3)]:[n.pitch,n.start,n.len]); }); return o; }
function serialize(){
  captureSection(curSection);   // 同步活动段 live → 快照
  const vol={}; allTracks.forEach(t=>{ if(trackVol[t.id]!==1) vol[t.id]=+trackVol[t.id].toFixed(3); });
  // 每轨效果链（仅存非默认项）
  const tfx={}; allTracks.forEach(t=>{ const f=trackFx[t.id]; if(f && !fxIsDefault(f)){ const o={};
    if(f.pan) o.pan=+f.pan.toFixed(3); if(f.hp>20) o.hp=Math.round(f.hp); if(f.lp<20000) o.lp=Math.round(f.lp);
    if(f.reverb!=null) o.reverb=+f.reverb.toFixed(3); if(f.delay!=null) o.delay=+f.delay.toFixed(3); tfx[t.id]=o; } });
  // 自动化（速度渐变 / 力度包络），仅在开启时存
  const auto={};
  if(tempoRamp.on) auto.tempo={end:Math.round(tempoRamp.endBpm)};
  if(dyn.on) auto.dyn={start:+dyn.start.toFixed(2), end:+dyn.end.toFixed(2)};
  // 段落数组
  const secOut=sections.map(s=>{ const snap=s.snap||emptySnap();
    const o={name:s.name, bars:snap.bars, drums:_drumsToStore(snap.drums), mel:_melToStore(snap.mel)};
    if(snap.chords && snap.chords.some(c=>c)) o.chords=snap.chords.slice(0,snap.bars);
    return o; });
  const act=secOut[curSection]||secOut[0]||{bars:BARS,drums:{},mel:{}};
  return { v:2, bars:act.bars, bpm, swing, drums:act.drums, mel:act.mel, vol, root: rootId||undefined,
    ts: (tsNum!==4||tsDen!==4) ? {num:tsNum,den:tsDen} : undefined,
    fx:{reverb:+reverbAmt.toFixed(3), delay:+delayAmt.toFixed(3)},
    trackFx: Object.keys(tfx).length?tfx:undefined,
    auto: Object.keys(auto).length?auto:undefined,
    sections: secOut, arrangement: arrangement.slice(), curSection };
}
function inferBars(song){
  let maxStep=STEPS_PER_BAR;
  if(song && song.drums) Object.keys(song.drums).forEach(k=>{ const s=song.drums[k]; if(typeof s==="string") maxStep=Math.max(maxStep,s.length); });
  if(song && song.mel) Object.keys(song.mel).forEach(k=>{ (song.mel[k]||[]).forEach(x=>{ if(x&&x.length>=3) maxStep=Math.max(maxStep,(+x[1])+(+x[2])); }); });
  return Math.max(1,Math.min(MAX_BARS,Math.ceil(maxStep/STEPS_PER_BAR)));
}
// 把一段存储形态还原成 live 快照 {bars, mel:{k:[noteObj]}, drums:{id:[vel]}}
function _storeToSnap(sec){
  const bars = (sec && sec.bars) ? Math.max(1,Math.min(MAX_BARS,+sec.bars)) : inferBars(sec||{});
  const steps=bars*STEPS_PER_BAR;
  const drums={}; drumDefs.forEach(d=>{ const s=(sec&&sec.drums&&sec.drums[d.id])||""; const legacy=/^[01]*$/.test(s);
    const a=[]; for(let i=0;i<steps;i++){ const c=s[i]; a.push(!c?0:(legacy?(c==="1"?DRUM_DEFVEL:0):((+c||0)/9))); } drums[d.id]=a; });
  const mel={}; Object.keys(melNotes).forEach(k=>{ const arr=(sec&&sec.mel&&sec.mel[k])||[];
    mel[k]=arr.filter(x=>x&&x.length>=3).map(x=>({pitch:x[0],start:+x[1],len:Math.max(1,+x[2]),vel:(x.length>=4?Math.max(0.1,Math.min(1,+x[3])):DEFAULT_VEL)})).filter(n=>n.start<steps); });
  const chd=[]; for(let i=0;i<bars;i++) chd.push((sec&&sec.chords&&sec.chords[i])||"");
  return {bars, mel, drums, chords:chd};
}
function apply(song){
  if(!song) return false;
  if(song.bpm){ bpm=+song.bpm; bpmEl.value=bpm; bpmVal.textContent=bpm; if(typeof syncBpmUI==="function") syncBpmUI(); }
  // 拍号（在建段落/算 STEPS 之前设好，让 STEPS_PER_BAR 生效）
  if(song.ts && song.ts.num && song.ts.den){ tsNum=Math.max(1,Math.min(19,+song.ts.num)); tsDen=[2,4,8,16].includes(+song.ts.den)?+song.ts.den:4; }
  else { tsNum=4; tsDen=4; }
  STEPS_PER_BAR=computeSPB(tsNum,tsDen);
  { const tsel=document.getElementById("tsSel"); if(tsel) tsel.value=tsNum+"/"+tsDen; }
  if(song.swing!=null){ swing=+song.swing; swEl.value=swing; swVal.textContent=swing+"%"; }
  // 段落集合（旧文件无 sections：把顶层 mel/drums/bars 当作单个段落）
  const secs = (Array.isArray(song.sections)&&song.sections.length) ? song.sections
             : [{name:"段落 1", bars:song.bars, drums:song.drums, mel:song.mel}];
  sections = secs.map((s,i)=>({ name:(s&&s.name)||("段落 "+(i+1)), snap:_storeToSnap(s) }));
  arrangement = (Array.isArray(song.arrangement)&&song.arrangement.length)
    ? song.arrangement.map(Number).filter(i=>Number.isInteger(i)&&i>=0&&i<sections.length)
    : sections.map((_,i)=>i);
  if(!arrangement.length) arrangement=sections.map((_,i)=>i);
  curSection = (Number.isInteger(song.curSection)&&song.curSection>=0&&song.curSection<sections.length)?song.curSection:0;
  songMode=false;
  loadSectionSnap(sections[curSection].snap);   // 设定 BARS/STEPS + 重建鼓格/卷帘（含活动段的 mel/drums）
  allTracks.forEach(t=>{ const v=song.vol&&song.vol[t.id]; trackVol[t.id]=(v==null)?1:Math.max(0,Math.min(1.5,+v)); });
  rootId = (song.root && melDefs[song.root]) ? song.root : null;   // 载入主音设置（允许任何旋律轨含吉他）
  const rsel=document.getElementById("rootSel"); if(rsel) rsel.value=rootId||"";
  // 载入效果量（全局默认发送）
  if(song.fx){ reverbAmt=Math.max(0,Math.min(0.6,+song.fx.reverb||0)); delayAmt=Math.max(0,Math.min(0.6,+song.fx.delay||0));
    const rv=document.getElementById("reverb"), dv=document.getElementById("delay");
    if(rv){ rv.value=Math.round(reverbAmt*100); document.getElementById("reverbVal").textContent=rv.value; }
    if(dv){ dv.value=Math.round(delayAmt*100); document.getElementById("delayVal").textContent=dv.value; } }
  // 载入每轨效果链（先全部重置为默认，再套用文件里的非默认项）
  allTracks.forEach(t=>{ trackFx[t.id]={pan:0,hp:20,lp:20000,reverb:null,delay:null}; });
  if(song.trackFx){ Object.keys(song.trackFx).forEach(id=>{ if(!(trackFx[id])) return; const o=song.trackFx[id]||{}, f=trackFx[id];
    f.pan=Math.max(-1,Math.min(1,+o.pan||0)); f.hp=o.hp?Math.max(20,Math.min(20000,+o.hp)):20; f.lp=o.lp?Math.max(20,Math.min(20000,+o.lp)):20000;
    f.reverb=(o.reverb!=null)?Math.max(0,Math.min(0.6,+o.reverb)):null; f.delay=(o.delay!=null)?Math.max(0,Math.min(0.6,+o.delay)):null; }); }
  refreshAllFx();
  // 载入自动化（速度渐变 / 力度包络）
  tempoRamp.on=false; dyn.on=false;
  if(song.auto){ if(song.auto.tempo){ tempoRamp.on=true; tempoRamp.endBpm=Math.max(20,Math.min(400,+(song.auto.tempo.end)||bpm)); }
    if(song.auto.dyn){ dyn.on=true; dyn.start=Math.max(0,Math.min(1.5,+song.auto.dyn.start)); dyn.end=Math.max(0,Math.min(1.5,+song.auto.dyn.end)); } }
  if(typeof syncAutomationUI==="function") syncAutomationUI();
  buildMixer();   // 刷新混音台滑块到载入的音量 / 效果（卷帘/鼓格已由 loadSectionSnap 重建）
  playPos=0; setPlayPos(0,{reschedule:playing}); updateBarLabel();
  sel.track=null; sel.notes=new Set(); hideSelMenu();   // 载入/撤销后旧的音符引用已失效，清除选中
  if(typeof renderSectionsUI==="function"){ renderSectionsUI(); renderArrangeUI(); }
  return true;
}

/* ================= 选中音符（单选 / 框选多选）· Undo/Redo · 草稿（复用 serialize / apply） ================= */
const sel={ track:null, notes:new Set() };   // 当前选中集合，限定在单个轨内
function selectNote(track,note){
  const old=sel.track; sel.track=track; sel.notes=new Set([note]);
  if(old&&old!==track&&rollNotesLayer[old]) renderRoll(old);
  renderRoll(track);
}
function setSelection(track,arr){
  const old=sel.track; sel.track=track; sel.notes=new Set(arr);
  if(old&&old!==track&&rollNotesLayer[old]) renderRoll(old);
  renderRoll(track);
}
// Shift+点击：把音符加入/移出当前选择（换轨则重置）
function toggleNoteInSelection(track,note){
  if(sel.track!==track){ sel.track=track; sel.notes=new Set(); }
  if(sel.notes.has(note)) sel.notes.delete(note); else sel.notes.add(note);
  hideSelMenu(); renderRoll(track);
}
function clearSelection(){
  if(!sel.notes.size){ sel.track=null; return; }
  const t=sel.track; sel.track=null; sel.notes=new Set();
  hideSelMenu();
  if(rollNotesLayer[t]) renderRoll(t);
}
function deleteSelected(){
  if(!sel.notes.size) return false;
  const t=sel.track, gone=sel.notes;
  melNotes[t]=melNotes[t].filter(n=>!gone.has(n));
  sel.track=null; sel.notes=new Set(); hideSelMenu();
  renderRoll(t); commit(); toast("已删除 "+gone.size+" 个音符"); return true;
}

/* ---------------- 框选（右键拖动）· 选框 · 浮动菜单（复制/粘贴/上下左右移动） ---------------- */
let clipboard=null;                   // 复制的音符（相对位移）
let selMenuEl=null;                   // 浮动菜单元素
let _suppressCtx=false;               // 右键拖框结束后，抑制紧随的一次 contextmenu（防止落在音符上误删）
// 右键拖框结束后落在音符上会触发该音符的删除 contextmenu —— 用捕获阶段拦下并吞掉一次
document.addEventListener("contextmenu",e=>{ if(_suppressCtx){ _suppressCtx=false; e.preventDefault(); e.stopPropagation(); } },true);
// 框选开始：在 grid 空白处右键按下（由 buildRoll 的 pointerdown 调用）
function startMarquee(trackId,grid,e){
  const box=document.createElement("div"); box.className="marquee"; grid.appendChild(box);
  const r=grid.getBoundingClientRect();
  const sx=e.clientX-r.left, sy=e.clientY-r.top;
  box.style.left=sx+"px"; box.style.top=sy+"px"; box.style.width="0px"; box.style.height="0px";
  drag={type:"marquee",track:trackId,grid,box,sx,sy,cur:null};
  hideSelMenu();
  try{ grid.setPointerCapture(e.pointerId); }catch(_){}
}
// 框选结束：算出覆盖的 step / row 范围，选中范围内音符并弹菜单
function finishMarquee(d,clientX,clientY){
  const cur=d.cur; if(d.box) d.box.remove();
  if(!cur || cur.w<4 || cur.h<4){
    // 右键单击空白（未拖动）：有剪贴板则弹出“粘贴到这里”菜单（避免误触），否则取消选择
    if(clipboard) showPasteMenu(clientX,clientY, Math.max(0,Math.floor(d.sx/STEP_W)), d.track);
    else clearSelection();
    return;
  }
  const rows=rollRows[d.track];
  const step0=Math.floor(cur.x/STEP_W), step1=Math.floor((cur.x+cur.w)/STEP_W);
  const row0=Math.floor(cur.y/ROWH),    row1=Math.floor((cur.y+cur.h)/ROWH);
  const picked=melNotes[d.track].filter(n=>{
    const ri=rows.indexOf(n.pitch);
    return ri>=row0 && ri<=row1 && n.start<=step1 && (n.start+n.len-1)>=step0;
  });
  if(picked.length){ setSelection(d.track,picked); showSelMenu(clientX,clientY); }
  else clearSelection();
}
function ensureSelMenu(){
  if(selMenuEl) return selMenuEl;
  const m=document.createElement("div"); m.className="selmenu"; m.style.display="none";
  m.innerHTML=
    '<button data-a="copy">📋 复制</button>'+
    '<button data-a="paste" title="把已复制的乐谱粘到选区紧后方">📥 粘贴</button>'+
    '<span class="selmenu-nudge"><button data-a="up" title="上移半音">↑</button>'+
    '<button data-a="down" title="下移半音">↓</button>'+
    '<button data-a="left" title="左移一步">←</button>'+
    '<button data-a="right" title="右移一步">→</button></span>'+
    '<span class="selmenu-nudge"><button data-a="veldn" title="减弱力度">▁弱</button>'+
    '<button data-a="velup" title="加强力度">▇强</button></span>'+
    '<span class="selmenu-nudge"><button data-a="chord3" title="按当前调式给每个音叠三和弦">和弦</button>'+
    '<button data-a="chord7" title="按当前调式给每个音叠七和弦">七</button>'+
    '<button data-a="arpup" title="把每个音展开为上行琶音">琶↑</button>'+
    '<button data-a="arpdn" title="把每个音展开为下行琶音">琶↓</button></span>'+
    '<span class="selmenu-nudge"><button data-a="stacc" title="断奏：缩短选中音时值">断</button>'+
    '<button data-a="legato" title="连奏：拉长到下一个音">连</button></span>'+
    '<button data-a="del" title="删除">🗑</button>'+
    '<button data-a="close" title="关闭">✕</button>';
  m.addEventListener("pointerdown",e=>e.stopPropagation());   // 点菜单本身不触发外部关闭
  m.addEventListener("click",e=>{
    const b=e.target.closest("button"); if(!b) return; const a=b.dataset.a;
    if(a==="copy") copySelection();
    else if(a==="paste"){ const after=sel.notes.size?Math.max(...[...sel.notes].map(n=>n.start+n.len)):null; pasteClipboard(after,sel.track); }  // 粘到选区紧后方
    else if(a==="up") moveSelection(0,-1);
    else if(a==="down") moveSelection(0,1);
    else if(a==="left") moveSelection(-1,0);
    else if(a==="right") moveSelection(1,0);
    else if(a==="veldn") setVelSelection(-0.12);
    else if(a==="velup") setVelSelection(0.12);
    else if(a==="chord3") chordifySelection(false);
    else if(a==="chord7") chordifySelection(true);
    else if(a==="arpup") arpSelection("up");
    else if(a==="arpdn") arpSelection("down");
    else if(a==="stacc") staccatoSelection();
    else if(a==="legato") legatoSelection();
    else if(a==="del") deleteSelected();
    else if(a==="close") clearSelection();
  });
  document.body.appendChild(m); selMenuEl=m; return m;
}
let _velCommitTimer=null;
function scheduleVelCommit(){ clearTimeout(_velCommitTimer); _velCommitTimer=setTimeout(commit,400); }   // 滚轮连续调力度防抖记一步
function setVelSelection(delta){
  if(!sel.notes.size) return;
  sel.notes.forEach(n=>{ n.vel=Math.max(0.1,Math.min(1, noteVel(n)+delta)); });
  renderRoll(sel.track); commit();
  toast((delta>0?"加强":"减弱")+"选中音符力度（"+sel.notes.size+" 个）");
}
/* ---------------- 和弦辅助 / 琶音器（作用于当前选中的音符，按顶部音阶设定的调式） ----------------
   chordTonesAbove：以某音为根，按当前调式叠三度得到 三/七和弦 的各音（不在调内则退回大三/属七）。 */
function chordTonesAbove(rootMidi, seventh){
  const scaleSet=SCALES[scaleType]||SCALES.major;
  const pc=((rootMidi-scaleRoot)%12+12)%12;
  const degIdx=scaleSet.indexOf(pc);
  const tones=[rootMidi];
  if(degIdx>=0){
    const upBy=(count)=>{ let m=rootMidi, idx=degIdx; for(let c=0;c<count;c++){ const cur=scaleSet[idx%scaleSet.length], nxt=scaleSet[(idx+1)%scaleSet.length]; let d=nxt-cur; if(d<=0) d+=12; m+=d; idx++; } return m; };
    tones.push(upBy(2), upBy(4));             // 三音、五音
    if(seventh) tones.push(upBy(6));          // 七音
  } else {
    tones.push(rootMidi+4, rootMidi+7);       // 调外兜底：大三和弦
    if(seventh) tones.push(rootMidi+10);      // 属七
  }
  return tones;
}
function _clampToTrack(track, midi){ const loM=noteToMidi(melDefs[track].lo), hiM=noteToMidi(melDefs[track].hi);
  let m=midi; while(m>hiM) m-=12; while(m<loM) m+=12; return m; }
// 给每个选中音符叠加和弦音（同起点、同时值、同力度）
function chordifySelection(seventh){
  if(!sel.notes.size){ toast("先选中一些音符（空白处右键拖动可框选）"); return; }
  const track=sel.track, rowSet=new Set(rollRows[track]);
  const added=[];
  [...sel.notes].forEach(n=>{
    chordTonesAbove(noteToMidi(n.pitch), seventh).slice(1).forEach(tm=>{
      const p=midiToNote(_clampToTrack(track,tm)); if(!rowSet.has(p)) return;
      if(melNotes[track].some(x=>x.start===n.start && x.pitch===p)) return;   // 去重
      const nn={pitch:p,start:n.start,len:n.len,vel:noteVel(n)}; melNotes[track].push(nn); added.push(nn);
    });
  });
  if(added.length){ setSelection(track,[...sel.notes,...added]); commit(); toast("已按当前调式叠加 "+added.length+" 个和弦音（"+(seventh?"七和弦":"三和弦")+"）"); }
  else toast("没有可添加的和弦音（可能已存在或超出音域）");
}
// 把每个选中音符展开成琶音（在其时值内依次弹出该和弦的各音）
function arpSelection(dir){
  if(!sel.notes.size){ toast("先选中一些音符（空白处右键拖动可框选）"); return; }
  const track=sel.track, rowSet=new Set(rollRows[track]);
  const src=[...sel.notes], removeSet=new Set(src), newNotes=[];
  src.forEach(n=>{
    let seq=chordTonesAbove(noteToMidi(n.pitch), true);
    if(dir==="down") seq=seq.slice().reverse();
    else if(dir==="updown") seq=seq.concat(seq.slice(1,-1).reverse());
    const len=Math.max(1,n.len), count=seq.length, each=Math.max(1,Math.floor(len/count));
    for(let i=0;i<count;i++){
      const start=n.start+i*each; if(start>=n.start+len || start>=STEPS) break;
      const p=midiToNote(_clampToTrack(track,seq[i])); if(!rowSet.has(p)) continue;
      const l=Math.max(1,Math.min(each, n.start+len-start));
      newNotes.push({pitch:p,start,len:l,vel:noteVel(n)});
    }
  });
  if(!newNotes.length){ toast("无法生成琶音（时值过短或超出音域）"); return; }
  melNotes[track]=melNotes[track].filter(x=>!removeSet.has(x)).concat(newNotes);
  setSelection(track,newNotes); commit();
  toast("已展开为琶音（"+newNotes.length+" 音，"+(dir==="down"?"下行":dir==="updown"?"上下行":"上行")+"）");
}
// 断奏：选中音时值减半（更顿）
function staccatoSelection(){
  if(!sel.notes.size) return;
  sel.notes.forEach(n=>{ n.len=Math.max(1, Math.round(n.len/2)); });
  renderRoll(sel.track); commit(); toast("已改为断奏（"+sel.notes.size+" 个音变短）");
}
// 连奏：把每个选中音拉长到其后紧邻音的起点（更连贯）
function legatoSelection(){
  if(!sel.notes.size) return;
  const all=melNotes[sel.track].slice().sort((a,b)=>a.start-b.start);
  let cnt=0; sel.notes.forEach(n=>{ const nx=all.find(x=>x.start>n.start); if(nx){ const l=Math.max(1,nx.start-n.start); if(l!==n.len){ n.len=l; cnt++; } } });
  renderRoll(sel.track); commit(); toast(cnt?("已改为连奏（拉长 "+cnt+" 个音到下一音）"):"这些音后面没有音可连");
}
function showSelMenu(clientX,clientY){
  hidePasteMenu();
  const m=ensureSelMenu(); m.style.display="flex";
  const pb=m.getBoundingClientRect();
  let x=clientX+8, y=clientY+8;
  x=Math.max(6,Math.min(window.innerWidth-pb.width-6, x));
  y=Math.max(6,Math.min(window.innerHeight-pb.height-6, y));
  m.style.left=x+"px"; m.style.top=y+"px";
}
function hideSelMenu(){ if(selMenuEl) selMenuEl.style.display="none"; }

/* 右键单击空白弹出的“粘贴”小菜单（避免右键即粘的误触） */
let pasteMenuEl=null, pasteTarget=null;
function ensurePasteMenu(){
  if(pasteMenuEl) return pasteMenuEl;
  const m=document.createElement("div"); m.className="selmenu"; m.style.display="none";
  m.innerHTML='<button data-a="pasteHere">📥 粘贴到这里</button><button data-a="close" title="取消">✕</button>';
  m.addEventListener("pointerdown",e=>e.stopPropagation());
  m.addEventListener("click",e=>{ const b=e.target.closest("button"); if(!b) return;
    if(b.dataset.a==="pasteHere" && pasteTarget) pasteClipboard(pasteTarget.step,pasteTarget.track);
    hidePasteMenu(); });
  document.body.appendChild(m); pasteMenuEl=m; return m;
}
function showPasteMenu(clientX,clientY,step,track){
  hideSelMenu(); pasteTarget={step,track};
  const m=ensurePasteMenu(); m.style.display="flex";
  const pb=m.getBoundingClientRect();
  let x=Math.max(6,Math.min(window.innerWidth-pb.width-6, clientX+8));
  let y=Math.max(6,Math.min(window.innerHeight-pb.height-6, clientY+8));
  m.style.left=x+"px"; m.style.top=y+"px";
}
function hidePasteMenu(){ if(pasteMenuEl) pasteMenuEl.style.display="none"; }
function copySelection(){
  if(!sel.notes.size){ toast("先框选一些音符"); return; }
  const notes=[...sel.notes], minStart=Math.min(...notes.map(n=>n.start));
  clipboard={ track:sel.track, span:Math.max(...notes.map(n=>n.start+n.len))-minStart,
    items:notes.map(n=>({pitch:n.pitch, off:n.start-minStart, len:n.len})) };
  toast("已复制 "+notes.length+" 个音符（粘贴到播放头位置）");
}
function pasteClipboard(destStep,track){
  if(!clipboard){ toast("剪贴板是空的"); return; }
  track = track || sel.track || clipboard.track; const rows=rollRows[track];
  const dest = (destStep!=null) ? Math.max(0,destStep) : Math.max(0,Math.round(playPos));   // 指定列，否则播放头
  const added=[];
  clipboard.items.forEach(it=>{
    if(rows.indexOf(it.pitch)<0) return;         // 目标轨音域不含该音高则跳过
    const start=dest+it.off; if(start>=STEPS) return;
    const len=Math.min(it.len, STEPS-start); if(len<1) return;
    const n={pitch:it.pitch,start,len}; melNotes[track].push(n); added.push(n);
  });
  if(added.length){ setSelection(track,added); commit();
    toast("已粘贴 "+added.length+" 个音符到第 "+(Math.floor(dest/STEPS_PER_BAR)+1)+" 小节"); }
  else toast("粘贴位置超出范围或音高不在该轨");
}
function moveSelection(dStep,dRow){
  if(!sel.notes.size) return;
  const rows=rollRows[sel.track], notes=[...sel.notes];
  if(dStep){
    if(notes.every(n=>n.start+dStep>=0 && n.start+dStep+n.len<=STEPS)) notes.forEach(n=>n.start+=dStep);
    else { toast("已到边界"); return; }
  }
  if(dRow){
    if(notes.every(n=>{ const ri=rows.indexOf(n.pitch)+dRow; return ri>=0 && ri<rows.length; }))
      notes.forEach(n=>{ n.pitch=rows[rows.indexOf(n.pitch)+dRow]; });
    else { toast("已到音域边界"); return; }
  }
  renderRoll(sel.track); commit();
}
// 点击卷帘/菜单以外区域：收起菜单（但保留选中高亮）
document.addEventListener("pointerdown",e=>{
  if(!e.target.closest(".selmenu") && !e.target.closest(".note")){ hideSelMenu(); hidePasteMenu(); }
},true);

const HISTORY={ stack:[], idx:-1, MAX:120, busy:false };
function syncHistoryButtons(){
  const u=document.getElementById("undoBtn"), r=document.getElementById("redoBtn");
  if(u) u.disabled=HISTORY.idx<=0;
  if(r) r.disabled=HISTORY.idx>=HISTORY.stack.length-1;
}
function historyReset(){ HISTORY.stack=[serialize()]; HISTORY.idx=0; syncHistoryButtons(); }
function commit(){                       // 一次编辑完成后调用：压入新快照，并触发草稿保存
  if(HISTORY.busy) return;
  HISTORY.stack=HISTORY.stack.slice(0,HISTORY.idx+1);
  HISTORY.stack.push(serialize());
  if(HISTORY.stack.length>HISTORY.MAX) HISTORY.stack.shift();
  HISTORY.idx=HISTORY.stack.length-1;
  syncHistoryButtons(); scheduleDraftSave();
  if(typeof refreshEmptyCard==="function") refreshEmptyCard();   // 一有内容就收起空作品引导卡
  if(typeof refreshOverview==="function") refreshOverview();     // 若正看总览则刷新缩略
  refreshHistoryPanel();
}
/* ---- 操作历史面板：列出历史栈，点任意步跳转 ---- */
function renderHistoryPanel(){
  const list=document.getElementById("historyList"); if(!list) return; list.innerHTML="";
  HISTORY.stack.forEach((snap,i)=>{
    const label = i===0 ? "初始状态" : describeEdit(HISTORY.stack[i-1], snap);
    const row=document.createElement("div"); row.className="hist-row"+(i===HISTORY.idx?" cur":"");
    row.innerHTML='<span class="hist-i">'+(i+1)+'</span><span class="hist-l">'+label+'</span>';
    row.title=(i===HISTORY.idx?"当前状态":"点击回到此步");
    row.addEventListener("click",()=>jumpHistory(i));
    list.appendChild(row);
  });
  const cur=list.querySelector(".hist-row.cur"); if(cur && cur.scrollIntoView){ try{ cur.scrollIntoView({block:"nearest"}); }catch(e){} }
}
function refreshHistoryPanel(){ const p=document.getElementById("historyPanel"); if(p && !p.classList.contains("hidden")) renderHistoryPanel(); }
function jumpHistory(i){
  if(i<0||i>=HISTORY.stack.length || i===HISTORY.idx) return;
  HISTORY.idx=i; HISTORY.busy=true; try{ apply(HISTORY.stack[i]); } finally{ HISTORY.busy=false; }
  syncHistoryButtons(); scheduleDraftSave(); renderHistoryPanel();
  if(typeof refreshEmptyCard==="function") refreshEmptyCard();
  toast("已回到第 "+(i+1)+" 步："+(i===0?"初始状态":describeEdit(HISTORY.stack[i-1],HISTORY.stack[i])));
}
// 比较前后两个快照，给出一句人话描述（用于撤销/重做 toast）
function _snapNotes(s){ let n=0; const secs=(s&&s.sections&&s.sections.length)?s.sections:[s]; secs.forEach(sec=>{ if(sec&&sec.mel) Object.keys(sec.mel).forEach(k=>n+=(sec.mel[k]||[]).length); }); return n; }
function _snapDrumSig(s){ const secs=(s&&s.sections&&s.sections.length)?s.sections:[s]; let sig=""; secs.forEach(sec=>{ if(sec&&sec.drums) Object.keys(sec.drums).sort().forEach(id=>sig+=id+":"+sec.drums[id]+";"); }); return sig; }
function _snapBars(s){ const secs=(s&&s.sections&&s.sections.length)?s.sections:[s]; return secs.map(x=>(x&&x.bars)||0).join(","); }
function _snapSecCount(s){ return (s&&s.sections&&s.sections.length)?s.sections.length:1; }
function describeEdit(fromS,toS){   // 描述“从 fromS 变到 toS”这次编辑
  const dn=_snapNotes(toS)-_snapNotes(fromS);
  if(dn>0) return "添加 "+dn+" 个音符";
  if(dn<0) return "删除 "+(-dn)+" 个音符";
  if(_snapDrumSig(fromS)!==_snapDrumSig(toS)) return "改动鼓点";
  if(_snapSecCount(fromS)!==_snapSecCount(toS)) return "改动段落";
  if(_snapBars(fromS)!==_snapBars(toS)) return "改动小节长度";
  return "编辑";
}
function undo(){
  if(HISTORY.idx<=0){ toast("没有可撤销的操作"); return; }
  const cur=HISTORY.stack[HISTORY.idx], prev=HISTORY.stack[HISTORY.idx-1];
  HISTORY.idx--; HISTORY.busy=true; try{ apply(prev); } finally{ HISTORY.busy=false; }
  syncHistoryButtons(); toast("↩ 已撤销："+describeEdit(prev,cur)); scheduleDraftSave(); refreshHistoryPanel();
}
function redo(){
  if(HISTORY.idx>=HISTORY.stack.length-1){ toast("没有可重做的操作"); return; }
  const cur=HISTORY.stack[HISTORY.idx], next=HISTORY.stack[HISTORY.idx+1];
  HISTORY.idx++; HISTORY.busy=true; try{ apply(next); } finally{ HISTORY.busy=false; }
  syncHistoryButtons(); toast("↪ 已重做："+describeEdit(cur,next)); scheduleDraftSave(); refreshHistoryPanel();
}
document.getElementById("undoBtn").addEventListener("click",undo);
document.getElementById("redoBtn").addEventListener("click",redo);
// “本地文件”下拉：点选按钮后 / 点外部 自动收起
document.querySelectorAll("details.file-menu .file-pop .btn").forEach(b=>b.addEventListener("click",()=>{ const d=b.closest("details"); if(d) d.open=false; }));
document.addEventListener("click",e=>{ document.querySelectorAll("details.file-menu[open]").forEach(d=>{ if(!d.contains(e.target)) d.open=false; }); });
/* ---- 草稿自动保存到 localStorage（编辑后防抖写入，防刷新/误关丢失整首作品） ---- */
const DRAFT_KEY="band_draft_v1";
let _draftTimer=null;
function saveDraftNow(){
  try{ localStorage.setItem(DRAFT_KEY, JSON.stringify({ title:currentTitle, savedAt:Date.now(), song:serialize() })); }catch(e){}
}
let scheduleDraftSave=function(){ clearTimeout(_draftTimer); _draftTimer=setTimeout(saveDraftNow,800); };
function draftHasContent(song){
  if(!song) return false;
  const secs = (Array.isArray(song.sections)&&song.sections.length) ? song.sections : [song];
  return secs.some(s=>{
    if(s && s.mel && Object.keys(s.mel).some(k=>(s.mel[k]||[]).length)) return true;
    if(s && s.drums && Object.keys(s.drums).some(k=>/[1-9]/.test(s.drums[k]||""))) return true;
    return false;
  });
}
