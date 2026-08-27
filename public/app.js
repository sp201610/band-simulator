"use strict";
/* ================= Cloud (backend) ================= */
const API="api/"; // relative — resolves under preview subpath
let currentSongId=null;
function apiErr(r){ const e=new Error("HTTP "+r.status); e.status=r.status; return e; }
async function apiPost(path,body){ const r=await fetch(API+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}); if(!r.ok) throw apiErr(r); return r.json(); }
async function apiGet(path){ const r=await fetch(API+path); if(!r.ok) throw apiErr(r); return r.json(); }
async function apiPatch(path,body){ const r=await fetch(API+path,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}); if(!r.ok) throw apiErr(r); return r.json(); }
async function apiDel(path){ const r=await fetch(API+path,{method:"DELETE"}); if(!r.ok) throw apiErr(r); return r.json(); }
function escapeHtml(s){ return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }

document.getElementById("cloudSave").addEventListener("click",async()=>{   // 另存为：新建一首
  const title=prompt("另存为新作品，起个名字：",currentTitle);
  if(title===null) return;
  const t=(title||"").trim(); if(!t){ toast("名字不能为空"); return; }
  try{ const {id}=await apiPost("songs",{title:t,data:serialize()}); currentSongId=id; currentTitle=t;
    history.replaceState(null,"","?song="+id);
    toast("已另存为「"+t+"」☁️（链接已更新）");
  }catch(e){ toast(e.status===409?"保存失败：已有同名作品「"+t+"」，请换个名字":"云端保存失败，请稍后再试"); }
});
document.getElementById("cloudUpdate").addEventListener("click",async()=>{   // 覆盖保存：更新当前作品
  if(!currentSongId){ toast("当前还没有对应的云端作品，请先「另存为」"); return; }
  try{ await apiPatch("songs/"+currentSongId,{data:serialize()});
    toast("已覆盖保存到「"+currentTitle+"」💾"); }
  catch(e){ toast(e.status===404?"云端找不到这首作品（可能已被删除），请改用「另存为」":"覆盖保存失败，请稍后再试"); }
});
document.getElementById("copyLink").addEventListener("click",async()=>{
  let id=currentSongId;
  if(!id){ // save first, then copy
    try{ const r=await apiPost("songs",{title:"分享作品",data:serialize()}); id=r.id; currentSongId=id; history.replaceState(null,"","?song="+id); }
    catch(e){ toast("需要先成功保存才能分享"); return; }
  }
  const url=location.origin+location.pathname+"?song="+id;
  const done=()=>toast("作品链接已复制 🔗");
  if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done,()=>prompt("复制此链接：",url));
  else prompt("复制此链接：",url);
});
/* ================= 作品库管理（载入 / 重命名 / 删除） ================= */
const galleryModal=document.getElementById("galleryModal");
function closeGallery(){ galleryModal.classList.add("hidden"); }
async function openGallery(){
  try{
    const list=await apiGet("songs?limit=50");
    const el=document.getElementById("galleryList");
    if(!list.length){ el.innerHTML='<div class="hint" style="margin:0">作品库还是空的，先「保存到云端」一个吧。</div>'; }
    else el.innerHTML=list.map(s=>
      '<div class="gal-row" data-id="'+s.id+'"><span class="gal-name">'+escapeHtml(s.title)+'</span>'+
      '<span class="gal-ops">'+
      '<button class="btn sm" data-a="load">载入</button>'+
      '<button class="btn sm" data-a="rename">✏️ 重命名</button>'+
      '<button class="btn sm" data-a="del" style="border-color:var(--danger);color:var(--danger)">🗑 删除</button>'+
      '</span></div>').join("");
    galleryModal.classList.remove("hidden");
  }catch(e){ toast("作品库读取失败"); }
}
document.getElementById("loadGallery").addEventListener("click",openGallery);
document.getElementById("galleryClose").addEventListener("click",closeGallery);
galleryModal.addEventListener("click",e=>{ if(e.target===galleryModal) closeGallery(); });
document.getElementById("galleryList").addEventListener("click",async e=>{
  const btn=e.target.closest("button[data-a]"); if(!btn) return;
  const row=btn.closest(".gal-row"); if(!row) return;
  const id=row.dataset.id, name=row.querySelector(".gal-name").textContent, a=btn.dataset.a;
  if(a==="load"){
    try{ const rec=await apiGet("songs/"+id);
      if(apply(rec.data)){ currentSongId=id; currentTitle=rec.title||currentTitle; historyReset(); history.replaceState(null,"","?song="+id); closeGallery(); toast("已载入："+rec.title); } }
    catch(err){ toast("载入失败"); }
  } else if(a==="rename"){
    const nn=prompt("重命名作品：",name); if(nn===null) return;
    const t=nn.trim(); if(!t){ toast("名字不能为空"); return; }
    if(t===name) return;
    try{ await apiPatch("songs/"+id,{title:t}); if(currentSongId===id) currentTitle=t; toast("已重命名为「"+t+"」"); openGallery(); }
    catch(err){ toast(err.status===409?"重命名失败：已有同名作品「"+t+"」":"重命名失败"); }
  } else if(a==="del"){
    if(!confirm("确定删除「"+name+"」？此操作不可撤销。")) return;
    try{ await apiDel("songs/"+id); if(currentSongId===id) currentSongId=null; toast("已删除「"+name+"」"); openGallery(); }
    catch(err){ toast("删除失败"); }
  }
});

/* ================= Clear ================= */
document.getElementById("clearAll").addEventListener("click",()=>{
  sel.track=null; sel.notes=new Set(); hideSelMenu();
  drumDefs.forEach(d=>drumGrid[d.id].fill(0));
  Object.keys(melNotes).forEach(k=>{ melNotes[k]=[]; renderRoll(k); });
  renderDrums(); currentSongId=null; toast("已清空全部"); commit();
});

/* ================= MIDI 导入 / 导出（标准 .mid） ================= */
// lib(GM采样名) -> GM 音色号（导出后在其它软件里音色也大致对得上）
const GM_PROGRAM={acoustic_bass:32,acoustic_guitar_steel:25,orchestral_harp:46,guzheng:107,koto:107,shamisen:106,sitar:104,banjo:105,kalimba:108,fiddle:110,violin:40,cello:42,string_ensemble_1:48,acoustic_grand_piano:0,electric_piano_1:4,rock_organ:18,trumpet:56,trombone:57,french_horn:60,tuba:58,flute:73,shakuhachi:77,pan_flute:75,clarinet:71,oboe:68,bassoon:70,alto_sax:65,shanai:111,harmonica:22,marimba:12,vibraphone:11,glockenspiel:9,steel_drums:114,choir_aahs:52,lead_1_square:80,pad_2_warm:89,
  viola:41,contrabass:43,pizzicato_strings:45,tremolo_strings:44,string_ensemble_2:49,brass_section:61,muted_trumpet:59,piccolo:72,english_horn:69,recorder:74,timpani:47,tubular_bells:14,celesta:8,orchestra_hit:55,harpsichord:6,voice_oohs:53};
const DRUM_MIDI={kick:36,snare:38,sidestick:37,clap:39,sticks:31,tom:45,hihat:42,openhat:46,ride:51,crash:49};   // GM 打击通道(9) 音符
const MIDI_PPQ=480, MIDI_TPS=120;   // 每四分音符 480 tick；每 1/16 步 120 tick
function _vlq(n){ const b=[n&0x7f]; n=Math.floor(n/128); while(n>0){ b.unshift((n&0x7f)|0x80); n=Math.floor(n/128); } return b; }
function _u32(n){ return [(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255]; }
function _u16(n){ return [(n>>8)&255,n&255]; }
function _str(s){ return Array.from(s).map(c=>c.charCodeAt(0)&0xff); }   // 仅用于 ASCII 块标记(MThd/MTrk)
function _meta03(name){ const b=Array.from(new TextEncoder().encode(name)); return [0xFF,0x03,..._vlq(b.length),...b]; }   // 音轨名 meta：正确的 UTF-8 + VLQ 长度
function _trackChunk(evs){ // evs: [{tick,bytes}]，按 tick 稳定排序后转 delta
  evs=evs.map((e,i)=>({...e,i})).sort((a,b)=> a.tick-b.tick || a.i-b.i);
  let last=0, data=[];
  evs.forEach(e=>{ data.push(..._vlq(e.tick-last), ...e.bytes); last=e.tick; });
  data.push(0x00,0xFF,0x2F,0x00);   // end of track
  return [..._str("MTrk"), ..._u32(data.length), ...data];
}
function encodeMidi(){
  const tracks=[];
  const us=Math.round(60000000/bpm);
  const _tsDD=Math.max(0,Math.round(Math.log2(tsDen)));   // 拍号分母以 2 的幂表示
  tracks.push(_trackChunk([{tick:0,bytes:[0xFF,0x51,0x03,(us>>16)&255,(us>>8)&255,us&255]},   // tempo
    {tick:0,bytes:[0xFF,0x58,0x04,tsNum,_tsDD,24,8]}]));                                       // time signature
  let ch=0; const nextCh=()=>{ let c=ch++; if(ch===9) ch++; return c%16; };   // 跳过通道9(鼓)
  Object.keys(melNotes).forEach(k=>{
    if(!melNotes[k].length) return;
    const c=nextCh(), lib=SAMPLE_MAP[melDefs[k].voice], prog=GM_PROGRAM[lib]||0;
    const evs=[{tick:0,bytes:_meta03(melDefs[k].name)},
               {tick:0,bytes:[0xC0|c,prog]}];
    melNotes[k].forEach(n=>{ const m=noteToMidi(n.pitch), v=Math.max(1,Math.min(127,Math.round(noteVel(n)*127)));
      evs.push({tick:n.start*MIDI_TPS,bytes:[0x90|c,m,v]});
      evs.push({tick:(n.start+n.len)*MIDI_TPS,bytes:[0x80|c,m,0]}); });
    tracks.push(_trackChunk(evs));
  });
  const dev=[];
  drumDefs.forEach(d=>{ const nt=DRUM_MIDI[d.id]; if(nt==null) return;
    for(let s=0;s<STEPS;s++){ const dv=drumGrid[d.id][s]; if(dv){ const vv=Math.max(1,Math.min(127,Math.round(dv*127))); dev.push({tick:s*MIDI_TPS,bytes:[0x99,nt,vv]}); dev.push({tick:s*MIDI_TPS+40,bytes:[0x89,nt,0]}); } } });
  if(dev.length){ dev.unshift({tick:0,bytes:_meta03("Drums")}); tracks.push(_trackChunk(dev)); }
  const head=[..._str("MThd"),..._u32(6),..._u16(1),..._u16(tracks.length),..._u16(MIDI_PPQ)];
  return new Uint8Array(head.concat(...tracks));
}

/* ================= MusicXML 导出（可导入 MuseScore / Sibelius / Finale 等生成五线谱） =================
   以「当前段落」的 BARS 小节为准（与 MIDI 导出一致）。每条含音符的乐器轨 → 一个五线谱声部；
   鼓组 → 一个打击乐(percussion)声部。网格 1/16 = 1 division，divisions=4（每四分音符），4/4 拍。 */
function _xesc(s){ return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
function _mxPitch(name){ const m=String(name).match(/^([A-G])(#?)(-?\d+)$/); if(!m) return {step:"C",alter:0,octave:4}; return {step:m[1], alter:m[2]?1:0, octave:+m[3]}; }
// 标准音符单元（时值以 1/16 步计）：便于把任意时值拆成音符 + 附点（旋律用连音线拼、鼓用「首单元+补休止」）
const _MX_UNITS=[{d:16,type:"whole",dots:0},{d:12,type:"half",dots:1},{d:8,type:"half",dots:0},{d:6,type:"quarter",dots:1},{d:4,type:"quarter",dots:0},{d:3,type:"eighth",dots:1},{d:2,type:"eighth",dots:0},{d:1,type:"16th",dots:0}];
function _mxFirstUnit(dur){ return _MX_UNITS.find(x=>x.d<=dur)||_MX_UNITS[_MX_UNITS.length-1]; }
function _mxDecompose(dur){ const out=[]; let r=Math.max(1,Math.round(dur)); while(r>0){ const u=_mxFirstUnit(r); out.push(u); r-=u.d; } return out; }
function _mxDots(n){ let s=""; for(let i=0;i<n;i++) s+="<dot/>"; return s; }
function _mxRest(dur,type,dots){ return "<note><rest/><duration>"+dur+"</duration><voice>1</voice><type>"+type+"</type>"+_mxDots(dots)+"</note>"; }
function _mxRests(dur){ let s=""; _mxDecompose(dur).forEach(u=>s+=_mxRest(u.d,u.type,u.dots)); return s; }
function _mxNote(pitch,dur,chord,tieStart,tieStop,type,dots){
  const p=_mxPitch(pitch); let s="<note>";
  if(chord) s+="<chord/>";
  s+="<pitch><step>"+p.step+"</step>"+(p.alter?"<alter>"+p.alter+"</alter>":"")+"<octave>"+p.octave+"</octave></pitch>";
  s+="<duration>"+dur+"</duration>";
  if(tieStart) s+='<tie type="start"/>'; if(tieStop) s+='<tie type="stop"/>';
  s+="<voice>1</voice><type>"+type+"</type>"+_mxDots(dots);
  if(tieStart||tieStop){ s+="<notations>"; if(tieStop) s+='<tied type="stop"/>'; if(tieStart) s+='<tied type="start"/>'; s+="</notations>"; }
  return s+"</note>";
}
// 单条乐器轨的一个小节（把重叠/长音简化为单声部：同起点=和弦，音符铺满到下一起音，短音补休止）
function _mxMelMeasure(track, barStart){
  const inbar=melNotes[track].filter(n=>n.start>=barStart && n.start<barStart+STEPS_PER_BAR);
  const byStart={}; inbar.forEach(n=>{ const s=n.start-barStart; (byStart[s]=byStart[s]||[]).push(n); });
  const onsets=Object.keys(byStart).map(Number).sort((a,b)=>a-b);
  let xml="", pos=0;
  onsets.forEach((s,idx)=>{
    if(s>pos){ xml+=_mxRests(s-pos); pos=s; }
    const nextS = idx+1<onsets.length ? onsets[idx+1] : STEPS_PER_BAR, gap=nextS-s;
    const pmap={}; byStart[s].forEach(n=>{ const L=Math.min(n.len, STEPS_PER_BAR-s); if(!pmap[n.pitch]||L>pmap[n.pitch]) pmap[n.pitch]=L; });
    const pitches=Object.keys(pmap);
    const soundLen=Math.max(1, Math.min(gap, Math.max.apply(null, pitches.map(p=>pmap[p]))));
    _mxDecompose(soundLen).forEach((u,pi,arr)=>{ const tieStart=pi<arr.length-1, tieStop=pi>0;
      pitches.forEach((p,ci)=>{ xml+=_mxNote(p,u.d,ci>0,tieStart,tieStop,u.type,u.dots); }); });
    pos=s+soundLen; const restAfter=gap-soundLen; if(restAfter>0){ xml+=_mxRests(restAfter); pos+=restAfter; }
  });
  if(pos<STEPS_PER_BAR) xml+=_mxRests(STEPS_PER_BAR-pos);
  return xml;
}
function _mxClef(track){ const def=melDefs[track], mid=(noteToMidi(def.lo)+noteToMidi(def.hi))/2; return mid<57?{sign:"F",line:4}:{sign:"G",line:2}; }
function _mxTempoDir(){ return '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>'+Math.round(bpm)+'</per-minute></metronome></direction-type><sound tempo="'+Math.round(bpm)+'"/></direction>'; }
function _mxMelPart(pid, track, withTempo){
  let x='<part id="'+pid+'">';
  for(let b=0;b<BARS;b++){ x+='<measure number="'+(b+1)+'">';
    if(b===0){ const c=_mxClef(track);
      x+='<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>'+tsNum+'</beats><beat-type>'+tsDen+'</beat-type></time><clef><sign>'+c.sign+'</sign><line>'+c.line+'</line></clef></attributes>';
      if(withTempo) x+=_mxTempoDir(); }
    x+=_mxMelMeasure(track, b*STEPS_PER_BAR); x+='</measure>'; }
  return x+'</part>';
}
// 鼓件在打击乐谱线上的显示位置（display-step/octave）与对应 GM 打击 MIDI 音（用于 MuseScore 放置/回放）
const _MX_DRUM_DISP={ kick:{s:"F",o:4}, snare:{s:"C",o:5}, sidestick:{s:"C",o:5}, clap:{s:"D",o:5}, sticks:{s:"D",o:5}, tom:{s:"E",o:4}, hihat:{s:"G",o:5}, openhat:{s:"G",o:5}, ride:{s:"F",o:5}, crash:{s:"A",o:5} };
function _mxDrumScorePart(pid){
  let x='<score-part id="'+pid+'"><part-name>鼓组</part-name>';
  drumDefs.forEach((d,i)=>{ x+='<score-instrument id="'+pid+'-I'+(i+1)+'"><instrument-name>'+_xesc(d.name)+'</instrument-name></score-instrument>'; });
  drumDefs.forEach((d,i)=>{ const mu=(DRUM_MIDI[d.id]!=null?DRUM_MIDI[d.id]:38)+1;   // MusicXML midi-unpitched 为 1-based
    x+='<midi-instrument id="'+pid+'-I'+(i+1)+'"><midi-channel>10</midi-channel><midi-unpitched>'+mu+'</midi-unpitched></midi-instrument>'; });
  return x+'</score-part>';
}
function _mxDrumNote(di, dur, chord, type, dots, pid){
  const d=drumDefs[di], disp=_MX_DRUM_DISP[d.id]||{s:"C",o:5};
  let s="<note>"; if(chord) s+="<chord/>";
  s+="<unpitched><display-step>"+disp.s+"</display-step><display-octave>"+disp.o+"</display-octave></unpitched>";
  s+="<duration>"+dur+"</duration><instrument id=\""+pid+"-I"+(di+1)+"\"/><voice>1</voice><type>"+type+"</type>"+_mxDots(dots);
  return s+"</note>";
}
function _mxDrumMeasure(barStart, pid){
  const slots={};
  drumDefs.forEach((d,i)=>{ for(let s=0;s<STEPS_PER_BAR;s++){ if(drumGrid[d.id][barStart+s]>0)(slots[s]=slots[s]||[]).push(i); } });
  const onsets=Object.keys(slots).map(Number).sort((a,b)=>a-b);
  let xml="", pos=0;
  onsets.forEach((s,idx)=>{
    if(s>pos){ xml+=_mxRests(s-pos); pos=s; }
    const nextS = idx+1<onsets.length ? onsets[idx+1] : STEPS_PER_BAR, gap=nextS-s;
    const u=_mxFirstUnit(gap);   // 鼓：一记击奏取「不超过间隔的最大标准值」，其后补休止（不用连音线）
    slots[s].forEach((di,ci)=>{ xml+=_mxDrumNote(di, u.d, ci>0, u.type, u.dots, pid); });
    pos=s+u.d; const restAfter=gap-u.d; if(restAfter>0){ xml+=_mxRests(restAfter); pos+=restAfter; }
  });
  if(pos<STEPS_PER_BAR) xml+=_mxRests(STEPS_PER_BAR-pos);
  return xml;
}
function _mxDrumPart(pid, withTempo){
  let x='<part id="'+pid+'">';
  for(let b=0;b<BARS;b++){ x+='<measure number="'+(b+1)+'">';
    if(b===0){ x+='<attributes><divisions>4</divisions><time><beats>'+tsNum+'</beats><beat-type>'+tsDen+'</beat-type></time><clef><sign>percussion</sign><line>2</line></clef></attributes>';
      if(withTempo) x+=_mxTempoDir(); }
    x+=_mxDrumMeasure(b*STEPS_PER_BAR, pid); x+='</measure>'; }
  return x+'</part>';
}
function encodeMusicXML(){
  const melTracks=Object.keys(melNotes).filter(k=>melNotes[k].length);
  const hasDrums=drumDefs.some(d=>drumGrid[d.id].some(v=>v>0));
  if(!melTracks.length && !hasDrums) return null;
  let partList="<part-list>"; const parts=[];
  melTracks.forEach((k,i)=>{ const pid="P"+(i+1);
    partList+='<score-part id="'+pid+'"><part-name>'+_xesc(melDefs[k].name)+'</part-name></score-part>';
    parts.push(_mxMelPart(pid,k,i===0)); });
  if(hasDrums){ partList+=_mxDrumScorePart("Pdrums"); parts.push(_mxDrumPart("Pdrums", melTracks.length===0)); }
  partList+="</part-list>";
  const head='<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n';
  const work='<work><work-title>'+_xesc(currentTitle||"我的乐队作品")+'</work-title></work>';
  const ident='<identification><encoding><software>乐队编曲器 Band Studio</software></encoding></identification>';
  return head+'<score-partwise version="3.1">'+work+ident+partList+parts.join("")+'</score-partwise>';
}

/* ================= Local file import / export ================= */
let currentTitle="我的乐队作品";
function safeName(s){ return (s||"我的乐队作品").replace(/[\/\\:*?"<>|]/g,"_").slice(0,60); }
document.getElementById("exportMidi").addEventListener("click",()=>{
  const bytes=encodeMidi();
  const blob=new Blob([bytes],{type:"audio/midi"});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a"); a.href=url; a.download=safeName(currentTitle)+".mid";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),4000);
  toast("已导出 MIDI："+a.download+" 🎼");
});
const _exMxBtn=document.getElementById("exportMusicXML");
if(_exMxBtn) _exMxBtn.addEventListener("click",()=>{
  const xml=encodeMusicXML();
  if(!xml){ toast("先编点旋律或鼓点，再导出五线谱"); return; }
  const blob=new Blob([xml],{type:"application/vnd.recordare.musicxml+xml"});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a"); a.href=url; a.download=safeName(currentTitle)+".musicxml";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),4000);
  toast("已导出 MusicXML："+a.download+" 🎼（可导入 MuseScore 生成五线谱）");
});
// ---- MIDI 解析 ----
function decodeMidi(buf){
  const dv=new DataView(buf); let p=0;
  const u32=()=>{const v=dv.getUint32(p);p+=4;return v;}, u16=()=>{const v=dv.getUint16(p);p+=2;return v;}, u8=()=>dv.getUint8(p++);
  const str=n=>{let s="";for(let i=0;i<n;i++)s+=String.fromCharCode(dv.getUint8(p++));return s;};
  if(str(4)!=="MThd") throw new Error("不是 MIDI 文件");
  u32(); u16(); const ntrk=u16(), div=u16();
  const ppq=(div&0x8000)?480:div, tps=ppq/4;
  const events=[];
  for(let t=0;t<ntrk;t++){
    if(str(4)!=="MTrk"){ break; }
    const len=u32(), end=p+len; let tick=0, status=0;
    while(p<end){
      let d=0,b; do{ b=u8(); d=(d<<7)|(b&0x7f); }while(b&0x80); tick+=d;
      let ev=dv.getUint8(p);
      if(ev&0x80){ status=ev; p++; }
      const hi=status&0xf0;
      if(status===0xFF){ u8(); let l=0,b2; do{ b2=u8(); l=(l<<7)|(b2&0x7f); }while(b2&0x80); p+=l; }
      else if(status===0xF0||status===0xF7){ let l=0,b2; do{ b2=u8(); l=(l<<7)|(b2&0x7f); }while(b2&0x80); p+=l; }
      else if(hi===0x90||hi===0x80){ const m=u8(),v=u8(); events.push({tick,ch:status&0x0f,on:(hi===0x90&&v>0),midi:m,vel:v}); }
      else if(hi===0xA0||hi===0xB0||hi===0xE0){ p+=2; }
      else if(hi===0xC0||hi===0xD0){ p+=1; }
      else { p++; }
    }
    p=end;
  }
  events.sort((a,b)=>a.tick-b.tick);
  const notes=[], open={};
  events.forEach(e=>{ const key=e.ch+"_"+e.midi;
    if(e.on){ (open[key]=open[key]||[]).push(e); }
    else { const arr=open[key]; if(arr&&arr.length){ const on=arr.shift(); notes.push({ch:e.ch,midi:on.midi,startTick:on.tick,endTick:e.tick,vel:on.vel}); } } });
  return {notes, tps};
}
function _nearestDrum(midi){ let best=null,bd=1e9; for(const id in DRUM_MIDI){ const d=Math.abs(DRUM_MIDI[id]-midi); if(d<bd){bd=d;best=id;} } return best; }
function importMidiNotes(dec){
  const tps=dec.tps||120;
  const target = melDefs[curTab] ? curTab : "piano";
  const loM=noteToMidi(melDefs[target].lo), hiM=noteToMidi(melDefs[target].hi);
  let maxStep=STEPS_PER_BAR; const melAdd=[], drumAdd=[];
  dec.notes.forEach(n=>{
    const start=Math.round(n.startTick/tps), len=Math.max(1,Math.round((n.endTick-n.startTick)/tps));
    if(start<0) return;
    if(n.ch===9){ const id=_nearestDrum(n.midi); if(id){ drumAdd.push({id,step:start,vel:Math.max(0.1,Math.min(1,n.vel/127))}); maxStep=Math.max(maxStep,start+1); } }
    else { let m=n.midi; while(m<loM) m+=12; while(m>hiM) m-=12;
      melAdd.push({pitch:midiToNote(m),start,len,vel:Math.max(0.1,Math.min(1,n.vel/127))}); maxStep=Math.max(maxStep,start+len); }
  });
  if(!melAdd.length && !drumAdd.length){ toast("MIDI 里没有可导入的音符"); return; }
  const need=Math.min(MAX_BARS,Math.ceil(maxStep/STEPS_PER_BAR)); if(need>BARS) setBars(need);
  let am=0,ad=0;
  melAdd.forEach(n=>{ if(n.start<STEPS){ n.len=Math.min(n.len,STEPS-n.start); melNotes[target].push(n); am++; } });
  drumAdd.forEach(d=>{ if(d.step<STEPS){ drumGrid[d.id][d.step]=d.vel||DRUM_DEFVEL; ad++; } });
  renderRoll(target); if(typeof renderDrums==="function") renderDrums(); commit();
  toast("已导入 MIDI：旋律 "+am+" 音 →「"+melDefs[target].name+"」，鼓 "+ad+" 点");
}
const midiInput=document.getElementById("midiInput");
document.getElementById("importMidi").addEventListener("click",()=>{ midiInput.value=""; midiInput.click(); });
midiInput.addEventListener("change",()=>{ const f=midiInput.files&&midiInput.files[0]; if(!f) return;
  ensureAudio();
  const r=new FileReader();
  r.onload=()=>{ try{ importMidiNotes(decodeMidi(r.result)); }catch(e){ console.error(e); toast("MIDI 解析失败："+(e.message||e)); } };
  r.onerror=()=>toast("读取文件出错"); r.readAsArrayBuffer(f);
});
document.getElementById("downloadFile").addEventListener("click",()=>{
  const title=prompt("谱子名称（用于文件名）：",currentTitle);
  if(title===null) return; currentTitle=title||currentTitle;
  const fileObj={ format:"band-studio", fileVersion:1, title:currentTitle,
    savedAt:new Date().toISOString(), song:serialize() };
  const blob=new Blob([JSON.stringify(fileObj,null,2)],{type:"application/json"});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a"); a.href=url; a.download=safeName(currentTitle)+".band";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
  toast("已下载："+a.download+" 📄");
});
const fileInput=document.getElementById("fileInput");
document.getElementById("openFile").addEventListener("click",()=>{ fileInput.value=""; fileInput.click(); });
fileInput.addEventListener("change",()=>{
  const f=fileInput.files&&fileInput.files[0]; if(!f) return;
  const reader=new FileReader();
  reader.onload=()=>{
    let parsed; try{ parsed=JSON.parse(reader.result); }
    catch(e){ toast("文件解析失败：不是有效的谱子文件"); return; }
    // 兼容：本工具导出的 {format, song} 包装，或直接就是 song 对象
    const song = (parsed && parsed.song) ? parsed.song : parsed;
    if(!song || (typeof song!=="object") || (!song.drums && !song.mel)){ toast("这个文件里没有可识别的谱子数据"); return; }
    if(apply(song)){
      currentSongId=null; // 本地导入的不绑定云端 ID
      if(parsed && parsed.title){ currentTitle=parsed.title; }
      historyReset();
      toast("已从本地文件载入："+(parsed&&parsed.title? parsed.title : f.name));
    } else { toast("载入失败"); }
  };
  reader.onerror=()=>toast("读取文件出错");
  reader.readAsText(f);
});

/* ================= Keyboard shortcuts ================= */
/* 快捷键帮助浮层 */
const helpModal=document.getElementById("helpModal");
function toggleHelp(force){ const show = force!=null?force : helpModal.classList.contains("hidden"); helpModal.classList.toggle("hidden",!show); }
document.getElementById("helpBtn").addEventListener("click",()=>toggleHelp(true));
document.getElementById("helpClose").addEventListener("click",()=>toggleHelp(false));
helpModal.addEventListener("click",e=>{ if(e.target===helpModal) toggleHelp(false); });

// 电脑键盘弹奏的键位→半音映射（一个八度，含 C5=12）
const PLAY_KEYS={a:0,w:1,s:2,e:3,d:4,f:5,t:6,g:7,y:8,h:9,u:10,j:11,k:12};
window.addEventListener("keydown",e=>{
  const t=e.target, editable=t&&(t.tagName==="INPUT"||t.tagName==="SELECT"||t.tagName==="TEXTAREA"||t.isContentEditable);
  const mod=e.ctrlKey||e.metaKey;
  // Ctrl/⌘+Z 撤销、Ctrl/⌘+Shift+Z 或 Ctrl+Y 重做（输入框内让浏览器处理文本撤销）
  if(mod && (e.key==="z"||e.key==="Z")){ if(editable) return; e.preventDefault(); e.shiftKey?redo():undo(); return; }
  if(mod && (e.key==="y"||e.key==="Y")){ if(editable) return; e.preventDefault(); redo(); return; }
  // Ctrl/⌘+S 保存到云端
  if(mod && (e.key==="s"||e.key==="S")){ e.preventDefault(); document.getElementById("cloudSave").click(); return; }
  if(editable) return;
  // ? 打开/关闭 快捷键帮助
  if(e.key==="?"){ e.preventDefault(); toggleHelp(); return; }
  // 空格：播放 / 暂停
  if(e.key===" "){ e.preventDefault(); playing?pause():play(); return; }
  // Delete / Backspace：删除选中的音符
  if(e.key==="Delete"||e.key==="Backspace"){ if(sel.notes.size){ e.preventDefault(); deleteSelected(); } return; }
  if(e.key==="Escape"){ if(!helpModal.classList.contains("hidden")) toggleHelp(false); if(!galleryModal.classList.contains("hidden")) closeGallery(); document.getElementById("sfPanel").classList.add("hidden"); hidePasteMenu(); if(sel.notes.size||selMenuEl){ clearSelection(); } return; }
  // 选中音符后：方向键移位/改音高；Shift+上下 调力度
  if(sel.notes.size && (e.key==="ArrowLeft"||e.key==="ArrowRight"||e.key==="ArrowUp"||e.key==="ArrowDown")){
    e.preventDefault();
    if(e.shiftKey && e.key==="ArrowUp") setVelSelection(0.05);
    else if(e.shiftKey && e.key==="ArrowDown") setVelSelection(-0.05);
    else if(e.key==="ArrowLeft") moveSelection(-1,0);
    else if(e.key==="ArrowRight") moveSelection(1,0);
    else if(e.key==="ArrowUp") moveSelection(0,-1);
    else if(e.key==="ArrowDown") moveSelection(0,1);
    return;
  }
  if((e.ctrlKey||e.metaKey) && (e.key==="c"||e.key==="C")){ if(sel.notes.size){ e.preventDefault(); copySelection(); } return; }
  if((e.ctrlKey||e.metaKey) && (e.key==="v"||e.key==="V")){ if(clipboard){ e.preventDefault(); pasteClipboard(); } return; }
  // 电脑键盘弹奏：字母键映射为半音，在当前乐器上实时试听 + 录音（琴键布局 A W S E D F T G Y H U J K）
  if(!mod && !e.repeat && melDefs[curTab] && PLAY_KEYS[e.key.toLowerCase()]!==undefined){
    const semi=PLAY_KEYS[e.key.toLowerCase()];
    const def=melDefs[curTab], loM=noteToMidi(def.lo), hiM=noteToMidi(def.hi);
    const base=Math.max(loM, Math.min(hiM-12, 60));                 // 以 C4 附近为基准，夹入该轨音域
    const midi=Math.max(loM, Math.min(hiM, base+semi));
    noteOnLive("k"+e.key.toLowerCase(), midi, 0.9);
    return;
  }
});
// 松开字母键：结束该音的录制（定长度）
window.addEventListener("keyup",e=>{ const k=(e.key||"").toLowerCase(); if(PLAY_KEYS[k]!==undefined) noteOffLive("k"+k); });

/* ================= 实时录音（MIDI 键盘 / 电脑键盘 → 当前乐器轨） ================= */
let noteRecOn=false;
const _heldRec={};   // 正在按住并录制的音：srcKey -> {note, startStep, track}
function recQuantOn(){ const c=document.getElementById("recQuantize"); return !c||c.checked; }
function curRecTrack(){ return melDefs[curTab] ? curTab : null; }   // 录到「当前乐器 Tab」对应的轨
function midiToTrackPitch(track, midi){ const def=melDefs[track], loM=noteToMidi(def.lo), hiM=noteToMidi(def.hi);
  let m=midi; while(m<loM) m+=12; while(m>hiM) m-=12; return midiToNote(m); }
// 弹奏发声（监听）+（录音开启且正在播放时）在播放头处落音符
function noteOnLive(srcKey, midi, vel){
  const track=curRecTrack(); if(!track) return;
  ensureAudio(); if(AC.state==="suspended") AC.resume();
  const def=melDefs[track]; ensureSoundfont(def.voice);
  const pitch=midiToTrackPitch(track,midi);
  playTone(freq(pitch), now(), .6, def.voice, vel, track);
  if(noteRecOn && playing && rollRows[track] && rollRows[track].indexOf(pitch)>=0){
    let s=recQuantOn()? Math.round(playPos) : Math.floor(playPos);
    s=((s%STEPS)+STEPS)%STEPS;
    const note={pitch,start:s,len:1,vel:Math.max(0.1,Math.min(1,vel))};
    melNotes[track].push(note); renderRoll(track);
    _heldRec[srcKey]={note,startStep:s,track};
  }
}
function noteOffLive(srcKey){
  const h=_heldRec[srcKey]; if(!h) return; delete _heldRec[srcKey];
  const endStep = recQuantOn()? Math.round(playPos) : playPos;
  let len=Math.round(endStep - h.startStep);                  // 按住时长（步）
  if(len<1) len=1; if(h.startStep+len>STEPS) len=STEPS-h.startStep;
  h.note.len=Math.max(1,len);
  if(rollNotesLayer[h.track]) renderRoll(h.track);
  commit();
}
const noteRecBtn=document.getElementById("noteRecBtn");
if(noteRecBtn) noteRecBtn.addEventListener("click",()=>{
  noteRecOn=!noteRecOn; noteRecBtn.textContent="🎹 "+(noteRecOn?"录音 ●":"关"); noteRecBtn.classList.toggle("rec-on",noteRecOn);
  if(noteRecOn){ try{ ensureAudio(); }catch(_){}
    toast(playing?"🔴 键盘录音开启，弹奏即录入当前轨":"🔴 键盘录音已开 — 点 ▶ 播放后弹奏即录入当前轨"); }
  else toast("键盘录音已关闭");
});
// Web MIDI：接入真实 MIDI 键盘，note-on/off → 录音/监听
function onMidiMsg(e){ const d=e.data; if(!d||d.length<2) return; const cmd=d[0]&0xf0, note=d[1], vel=d[2]||0;
  if(cmd===0x90 && vel>0) noteOnLive("m"+note, note, vel/127);
  else if(cmd===0x80 || (cmd===0x90 && vel===0)) noteOffLive("m"+note); }
function initWebMidi(){
  const st=document.getElementById("midiStatus");
  if(!navigator.requestMIDIAccess){ if(st) st.textContent="MIDI：此浏览器不支持 Web MIDI（用电脑键盘也能录）"; return; }
  navigator.requestMIDIAccess().then(acc=>{
    function bind(){ let n=0; acc.inputs.forEach(inp=>{ n++; inp.onmidimessage=onMidiMsg; });
      if(st) st.textContent= n? ("MIDI：已连接 "+n+" 个键盘 🎹") : "MIDI：未检测到设备（用电脑键盘也能录）"; }
    bind(); acc.onstatechange=bind;
  }).catch(()=>{ if(st) st.textContent="MIDI：授权被拒绝（用电脑键盘也能录）"; });
}
try{ initWebMidi(); }catch(_){ }

/* ================= 数字输入框：鼠标悬停 + 滚轮调节 ================= */
document.addEventListener("wheel",e=>{
  const el=e.target;
  if(!(el instanceof HTMLInputElement) || el.type!=="number") return;
  e.preventDefault();               // 阻止页面滚动，改为调节数值
  const step=parseFloat(el.step)||1;
  const dir=e.deltaY<0?1:-1;        // 向上滚=加，向下滚=减
  let v=(parseFloat(el.value)||0)+dir*step;
  if(el.min!=="" && v<parseFloat(el.min)) v=parseFloat(el.min);
  if(el.max!=="" && v>parseFloat(el.max)) v=parseFloat(el.max);
  el.value=v;
  el.dispatchEvent(new Event("input",{bubbles:true}));
  el.dispatchEvent(new Event("change",{bubbles:true}));
},{passive:false});

/* ================= Init ================= */
buildDrums();
Object.keys(melDefs).forEach(buildRoll);
buildMixer();
buildRootCtl();
buildAutoTools();

/* ================= Song：段落切换 / 歌曲编排 UI ================= */
function renderSectionsUI(){
  const wrap=document.getElementById("sectionChips"); if(!wrap) return; wrap.innerHTML="";
  sections.forEach((s,i)=>{
    const chip=document.createElement("div"); chip.className="sec-chip"+(i===curSection?" active":"");
    const nm=document.createElement("button"); nm.className="sec-name"; nm.textContent=s.name; nm.title="切换到该段编辑";
    nm.addEventListener("click",()=>switchSection(i));
    const add=document.createElement("button"); add.className="sec-add"; add.textContent="＋编排"; add.title="把「"+s.name+"」加进第②步的播放顺序（末尾）";
    add.addEventListener("click",()=>{ arrangement.push(i); renderArrangeUI(); commit(); toast("已把「"+s.name+"」加入播放顺序"); });
    chip.append(nm,add); wrap.appendChild(chip);
  });
  const lbl=document.getElementById("curSectionLabel");
  if(lbl) lbl.textContent = (sections.length>1 && sections[curSection]) ? ("　✏️ 正在编辑：「"+sections[curSection].name+"」") : "";
}
function renderArrangeUI(){
  const strip=document.getElementById("arrangeStrip"); if(!strip) return; strip.innerHTML="";
  if(!arrangement.length){ strip.innerHTML='<span class="arrange-empty">还没排 —— 在第①步的段落上点「＋编排」把它加进来</span>'; return; }
  arrangement.forEach((pat,pos)=>{
    const it=document.createElement("div"); it.className="arr-item"; it.dataset.pos=pos;
    const nm=document.createElement("span"); nm.className="arr-name"; nm.textContent=(pos+1)+"."+((sections[pat]&&sections[pat].name)||("段"+pat));
    const lf=document.createElement("button"); lf.className="arr-mini"; lf.textContent="◀"; lf.title="前移";
    lf.addEventListener("click",()=>{ if(pos>0){ const t=arrangement[pos-1]; arrangement[pos-1]=arrangement[pos]; arrangement[pos]=t; renderArrangeUI(); commit(); } });
    const rt=document.createElement("button"); rt.className="arr-mini"; rt.textContent="▶"; rt.title="后移";
    rt.addEventListener("click",()=>{ if(pos<arrangement.length-1){ const t=arrangement[pos+1]; arrangement[pos+1]=arrangement[pos]; arrangement[pos]=t; renderArrangeUI(); commit(); } });
    const rm=document.createElement("button"); rm.className="arr-mini"; rm.textContent="✕"; rm.title="从编排移除";
    rm.addEventListener("click",()=>{ arrangement.splice(pos,1); renderArrangeUI(); commit(); });
    it.append(nm,lf,rt,rm); strip.appendChild(it);
  });
}
function highlightArrange(activePos){
  const strip=document.getElementById("arrangeStrip");
  if(strip) strip.querySelectorAll(".arr-item").forEach(el=>el.classList.toggle("playing", +el.dataset.pos===activePos));
  const b=document.getElementById("playSongBtn"); if(b){ const on=activePos>=0; b.textContent=on?"⏹ 停止全曲":"▶ 播放全曲"; b.classList.toggle("on",on); }
}
document.getElementById("secAdd").addEventListener("click",()=>addSection(false));
document.getElementById("secDup").addEventListener("click",()=>addSection(true));
document.getElementById("secRename").addEventListener("click",()=>{ const cur=sections[curSection]; const name=window.prompt("给当前段落改名（如 前奏 / 主歌 / 副歌 / 间奏 / 尾奏）：",cur.name); if(name!=null && name.trim()) renameSection(curSection,name.trim()); });
document.getElementById("secDel").addEventListener("click",()=>deleteSection(curSection));
document.getElementById("arrClear").addEventListener("click",()=>{ arrangement=[]; renderArrangeUI(); commit(); toast("已清空歌曲编排"); });
document.getElementById("playSongBtn").addEventListener("click",()=>{ if(songMode&&playing) stopSong(); else playFullSong(); });
document.getElementById("songLoopBtn").addEventListener("click",e=>{ songLoop=!songLoop; e.target.textContent="🔁 整曲循环 "+(songLoop?"开":"关"); e.target.classList.toggle("on",songLoop); });
// 🎬 一键示例结构：建 主歌/副歌/间奏 三段、各自内容不同，并排成 主歌→副歌→主歌→副歌→间奏→副歌
function secExample(){
  if(typeof projectHasContent==="function" && projectHasContent() &&
     !window.confirm("将建立「主歌 / 副歌 / 间奏」示例结构，覆盖当前内容（用于演示段落怎么用）。继续？")) return;
  try{ ensureAudio(); }catch(e){}
  // 段落1：主歌（重置为单段 2 小节）
  apply({bars:2, mel:{}, drums:{}}); renameSection(0,"主歌"); loadDrumPreset("pop");
  melNotes.bass=[]; for(let b=0;b<2;b++){ const x=b*16; melNotes.bass.push({pitch:"C2",start:x,len:8,vel:.8},{pitch:"G2",start:x+8,len:8,vel:.75}); }
  melNotes.piano=[]; [["E4",0,4],["G4",4,4],["C5",8,8],["D4",16,4],["F4",20,4],["E4",24,8]].forEach(([p,s,l])=>melNotes.piano.push({pitch:p,start:s,len:l,vel:.78}));
  renderDrums(); renderRoll("bass"); renderRoll("piano");
  // 段落2：副歌（更满一点）
  addSection(false); renameSection(curSection,"副歌"); loadDrumPreset("rock");
  melNotes.bass=[]; for(let b=0;b<2;b++){ const x=b*16; melNotes.bass.push({pitch:"F2",start:x,len:8,vel:.85},{pitch:"C2",start:x+8,len:8,vel:.8}); }
  melNotes.piano=[]; [["C5",0,4],["E5",4,4],["G5",8,8],["A4",16,4],["G4",20,4],["F4",24,8]].forEach(([p,s,l])=>melNotes.piano.push({pitch:p,start:s,len:l,vel:.92}));
  renderDrums(); renderRoll("bass"); renderRoll("piano");
  // 段落3：间奏（换个感觉）
  addSection(false); renameSection(curSection,"间奏"); loadDrumPreset("jazz");
  melNotes.piano=[]; [["A4",0,4],["G4",4,4],["E4",8,4],["D4",12,4],["C4",16,8]].forEach(([p,s,l])=>melNotes.piano.push({pitch:p,start:s,len:l,vel:.7}));
  renderDrums(); renderRoll("piano");
  // 排好播放顺序，并回到「主歌」编辑
  arrangement=[0,1,0,1,2,1];
  switchSection(0);
  renderSectionsUI(); renderArrangeUI(); commit();
  toast("已生成示例：主歌→副歌→主歌→副歌→间奏→副歌，点第③步「▶ 播放全曲」听听～");
}
{ const b=document.getElementById("secExample"); if(b) b.addEventListener("click",secExample); }
renderSectionsUI(); renderArrangeUI();

/* ================= 首屏空作品引导卡 ================= */
function projectHasContent(){
  if(drumDefs.some(d=>drumGrid[d.id].some(v=>v>0))) return true;
  if(Object.keys(melNotes).some(k=>melNotes[k].length)) return true;
  if(typeof sections!=="undefined") return sections.some(s=>s&&s.snap && (
    (s.snap.drums&&Object.keys(s.snap.drums).some(id=>(s.snap.drums[id]||[]).some(v=>v>0))) ||
    (s.snap.mel&&Object.keys(s.snap.mel).some(k=>(s.snap.mel[k]||[]).length))));
  return false;
}
function hideEmptyCard(){ const c=document.getElementById("emptyCard"); if(c) c.classList.add("hidden"); }
function refreshEmptyCard(){ const c=document.getElementById("emptyCard"); if(c && !c.classList.contains("hidden") && projectHasContent()) c.classList.add("hidden"); }
function _resumeAudio(){ ensureAudio(); if(AC&&AC.state==="suspended") AC.resume(); }
const _EC_PRESETS=["rock","funk","pop","hiphop","latin","disco","jazz","reggae","march","ballad"];
function _pick(a){ return a[Math.floor(Math.random()*a.length)]; }
function ecStartDemo(){
  _resumeAudio();
  setBars(2); loadDrumPreset("pop");
  melNotes.bass=[]; [0,8,16,24].forEach((s,i)=>{ melNotes.bass.push({pitch:"C2",start:s,len:4,vel:.82},{pitch:"G2",start:s+4,len:4,vel:.72}); });
  melNotes.piano=[]; [["E4",0,2],["G4",2,2],["C5",4,4],["A4",8,2],["G4",10,2],["E4",12,4],["D4",16,2],["F4",18,2],["E4",20,4],["G4",24,2],["E4",26,2],["C4",28,4]]
    .forEach(([p,s,l])=>melNotes.piano.push({pitch:p,start:s,len:l,vel:.85}));
  renderDrums(); renderRoll("bass"); renderRoll("piano");
  _lastInst.key="piano"; if(typeof selectGroup==="function") selectGroup("key");
  commit(); hideEmptyCard(); play(); toast("▶ 试听示例（流行小样）");
}
function ecRandom(){
  _resumeAudio();
  setBars(4); loadDrumPreset(_pick(_EC_PRESETS));
  melNotes.bass=[]; for(let b=0;b<4;b++){ const base=b*16; melNotes.bass.push({pitch:"C2",start:base,len:8,vel:.8},{pitch:"G2",start:base+8,len:8,vel:.74}); }
  renderDrums(); renderRoll("bass");
  if(typeof genSolo==="function") genSolo("piano", Math.random()<0.5?"gong":"yu");
  if(typeof selectGroup==="function") selectGroup("drums");
  commit(); hideEmptyCard(); play();
}
function ecDrums(){
  _resumeAudio();
  loadDrumPreset(_pick(["rock","funk","pop","hiphop","disco"]));
  if(typeof selectGroup==="function") selectGroup("drums");
  commit(); hideEmptyCard(); play();
}
(function initEmptyCard(){
  const c=document.getElementById("emptyCard"); if(!c) return;
  let dismissed=false; try{ dismissed=localStorage.getItem("band_ec_dismiss")==="1"; }catch(e){}
  if(!dismissed && !projectHasContent()) c.classList.remove("hidden");
  const on=(id,fn)=>{ const el=document.getElementById(id); if(el) el.addEventListener("click",fn); };
  on("ecClose",()=>{ c.classList.add("hidden"); try{ localStorage.setItem("band_ec_dismiss","1"); }catch(e){} });
  on("ecDemo",ecStartDemo); on("ecRandom",ecRandom); on("ecDrums",ecDrums);
})();

/* ================= 首屏三步引导（coach-mark） ================= */
const OB_STEPS=[
  {sel:"#tab-drums [data-dpreset]", title:"① 选个风格", text:"点一个节奏预设（摇滚 / 流行 / 嘻哈…），鼓组立刻成型；也可直接点亮下面的格子自己编。", pre:()=>{ if(typeof selectGroup==="function") selectGroup("drums"); }},
  {sel:"#tabsL1", title:"② 加旋律", text:"在这排选乐器种类，进去用钢琴卷帘点音符写旋律。右上「🎛 轨道」能看哪些轨有内容、快速切换。", pre:null},
  {sel:"#playBtn", title:"③ 播放", text:"点 ▶ 播放（或按空格键）。速度、播放位置都在这条吸顶播放条上随时可控。开始创作吧！", pre:null},
];
let _obIdx=0, _obTarget=null;
function obPosition(){
  if(!_obTarget) return;
  const r=_obTarget.getBoundingClientRect();
  const ring=document.getElementById("obRing"), bubble=document.getElementById("obBubble"); if(!ring||!bubble) return;
  ring.style.left=(r.left-6)+"px"; ring.style.top=(r.top-6)+"px"; ring.style.width=(r.width+12)+"px"; ring.style.height=(r.height+12)+"px";
  const bw=bubble.offsetWidth||280, bh=bubble.offsetHeight||150;
  const top=(window.innerHeight-r.bottom>bh+24)? r.bottom+12 : Math.max(12,r.top-bh-12);
  const left=Math.min(Math.max(12,r.left), Math.max(12,window.innerWidth-bw-12));
  bubble.style.top=top+"px"; bubble.style.left=left+"px";
}
function obShow(){
  const step=OB_STEPS[_obIdx]; if(!step){ obEnd(); return; }
  if(step.pre){ try{ step.pre(); }catch(e){} }
  const target=document.querySelector(step.sel); if(!target){ _obIdx++; return obShow(); }
  _obTarget=target; if(target.scrollIntoView){ try{ target.scrollIntoView({behavior:"smooth",block:"center"}); }catch(e){} }
  const bubble=document.getElementById("obBubble");
  bubble.querySelector(".ob-step").textContent="第 "+(_obIdx+1)+" / "+OB_STEPS.length+" 步";
  bubble.querySelector(".ob-title").textContent=step.title;
  bubble.querySelector(".ob-text").textContent=step.text;
  document.getElementById("obNext").textContent=(_obIdx===OB_STEPS.length-1?"开始创作 🎉":"下一步 →");
  setTimeout(obPosition,60); setTimeout(obPosition,340);
}
function obStart(){ _obIdx=0; const o=document.getElementById("onboard"); if(!o) return; o.classList.remove("hidden"); hideEmptyCard(); obShow(); }
function obEnd(){
  const o=document.getElementById("onboard"); if(o) o.classList.add("hidden"); _obTarget=null;
  try{ localStorage.setItem("band_onboard_done","1"); }catch(e){}
  // 引导结束后，若仍是空作品且未永久关闭，则(重新)显示快速开始卡
  const c=document.getElementById("emptyCard");
  if(c && !projectHasContent()){ let d=false; try{ d=localStorage.getItem("band_ec_dismiss")==="1"; }catch(e){} if(!d) c.classList.remove("hidden"); }
}
(function initOnboard(){
  const next=document.getElementById("obNext"), skip=document.getElementById("obSkip"), replay=document.getElementById("helpReplayOnboard");
  if(next) next.addEventListener("click",()=>{ _obIdx++; obShow(); });
  if(skip) skip.addEventListener("click",obEnd);
  if(replay) replay.addEventListener("click",()=>{ if(typeof toggleHelp==="function") toggleHelp(false); obStart(); });
  const onEl=document.getElementById("onboard");
  window.addEventListener("resize",()=>{ if(onEl && !onEl.classList.contains("hidden")) obPosition(); });
  window.addEventListener("scroll",()=>{ if(onEl && !onEl.classList.contains("hidden")) obPosition(); },{passive:true});
  // 首访自动引导（仅真实布局的浏览器；测试/jsdom 无布局则跳过）
  setTimeout(()=>{
    let done=true; try{ done=localStorage.getItem("band_onboard_done")==="1"; }catch(e){ return; }
    if(done) return;
    const pb=document.getElementById("playBtn");
    if(pb && pb.getBoundingClientRect && pb.getBoundingClientRect().width>0) obStart();
  }, 800);
})();

/* ================= 多轨时间线总览（DAW 风格 Overview） ================= */
let _ovLanes=[];   // [{id, kind, color, canvas}]
let _ovGeo=null;   // 缓存的总览几何量 {left,top,width}——避免播放时每帧 getBoundingClientRect 触发布局抖动
function overviewTracks(){
  const list=[];
  if(drumDefs.some(d=>drumGrid[d.id].some(v=>v>0))) list.push({id:"drums", kind:"drum", name:"🥁 鼓组", color:"#6ee7ff"});
  INSTRUMENTS.forEach(it=>{ if((melNotes[it.id]||[]).length) list.push({id:it.id, kind:"mel", name:it.emoji+" "+it.name, color:it.color}); });
  return list;
}
function renderOverview(){
  const wrap=document.getElementById("overviewWrap"); if(!wrap) return;
  const empty=document.getElementById("overviewEmpty");
  const tracks=overviewTracks();
  wrap.innerHTML=""; _ovLanes=[];
  if(!tracks.length){ if(empty) empty.style.display=""; return; }
  if(empty) empty.style.display="none";
  wrap.style.position="relative";
  // 顶部标尺（小节号，均分到宽度，与下面 canvas 的小节线对齐）
  const head=document.createElement("div"); head.className="ov-row ov-head";
  const hn=document.createElement("div"); hn.className="ov-name ov-headname"; hn.textContent="轨道 ＼ 小节";
  const hr=document.createElement("div"); hr.className="ov-lane ov-ruler";
  for(let b=0;b<BARS;b++){ const c=document.createElement("div"); c.className="ov-bar"; c.textContent=(b+1); hr.appendChild(c); }
  head.append(hn,hr); wrap.appendChild(head);
  tracks.forEach(t=>{
    const row=document.createElement("div"); row.className="ov-row";
    const nm=document.createElement("div"); nm.className="ov-name";
    const open=document.createElement("button"); open.className="ov-open"; open.type="button";
    open.innerHTML='<span class="ov-dot" style="background:'+t.color+'"></span>'+t.name;
    open.title="点进「"+t.name+"」详细编辑（右键：复制整轨到另一条乐器）"; open.addEventListener("click",()=>jumpToTrack(t.id));
    if(t.kind==="mel") open.addEventListener("contextmenu",e=>{ e.preventDefault(); showTrackCopyMenu(e.clientX,e.clientY,"mel",t.id); });
    const mu=document.createElement("button"); mu.className="tp-mini"+(muted.has(t.id)?" on":""); mu.textContent="🔇"; mu.title="静音";
    mu.addEventListener("click",e=>{ e.stopPropagation(); muted.has(t.id)?muted.delete(t.id):muted.add(t.id); mu.classList.toggle("on"); if(typeof buildMixer==="function") buildMixer(); });
    const so=document.createElement("button"); so.className="tp-mini"+(soloed.has(t.id)?" on":""); so.textContent="🎧"; so.title="独奏";
    so.addEventListener("click",e=>{ e.stopPropagation(); soloed.has(t.id)?soloed.delete(t.id):soloed.add(t.id); so.classList.toggle("on"); if(typeof buildMixer==="function") buildMixer(); });
    nm.append(open,mu,so);
    const lane=document.createElement("div"); lane.className="ov-lane";
    const cv=document.createElement("canvas"); cv.className="ov-canvas"; lane.appendChild(cv);
    // 点时间线任意处 → 把播放光标移到那里
    lane.addEventListener("pointerdown",e=>{ const r=cv.getBoundingClientRect(); if(!r.width) return;
      const frac=Math.max(0,Math.min(0.999,(e.clientX-r.left)/r.width));
      try{ ensureAudio(); if(AC&&AC.state==="suspended") AC.resume(); }catch(_){}
      setPlayPos(frac*STEPS,{reschedule:playing}); updateOverviewPlayhead(playPos); });
    row.append(nm,lane); wrap.appendChild(row);
    _ovLanes.push({id:t.id, kind:t.kind, color:t.color, canvas:cv});
  });
  // 播放头竖线（覆盖所有 lane）
  const ph=document.createElement("div"); ph.id="ovPlayhead"; ph.className="ov-playhead"; ph.style.display="none"; ph.style.left="0"; wrap.appendChild(ph);
  drawOverviewThumbs(); measureOverviewGeo(); updateOverviewPlayhead(playPos);
}
/* 只在渲染 / 缩放时测一次几何量并缓存；播放时每帧只读缓存、纯 transform 写入，不再触发同步重排。 */
function measureOverviewGeo(){
  const wrap=document.getElementById("overviewWrap"), cv=_ovLanes[0]&&_ovLanes[0].canvas;
  if(!wrap||!cv){ _ovGeo=null; return; }
  const wr=wrap.getBoundingClientRect(), cr=cv.getBoundingClientRect();
  if(!cr.width){ _ovGeo=null; return; }
  _ovGeo={ left:cr.left-wr.left, top:cr.top-wr.top, width:cr.width };
}
function drawOverviewThumbs(){
  const dpr=window.devicePixelRatio||1;
  _ovLanes.forEach(l=>{
    const cv=l.canvas, W=cv.clientWidth, H=cv.clientHeight; if(!W||!H) return;
    cv.width=Math.round(W*dpr); cv.height=Math.round(H*dpr);
    const ctx=cv.getContext&&cv.getContext("2d"); if(!ctx) return;
    ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,W,H);
    ctx.strokeStyle="rgba(255,255,255,.09)"; ctx.lineWidth=1;
    for(let b=1;b<BARS;b++){ const x=Math.round(b*STEPS_PER_BAR/STEPS*W)+.5; ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,H); ctx.stroke(); }
    if(l.kind==="drum"){
      const rows=drumDefs.length, rh=(H-2)/rows;
      drumDefs.forEach((d,di)=>{ const arr=drumGrid[d.id], y=1+di*rh; ctx.fillStyle=d.color;
        for(let s=0;s<STEPS;s++){ const v=arr[s]; if(v>0){ ctx.globalAlpha=0.35+0.65*v; ctx.fillRect(s/STEPS*W, y, Math.max(2,W/STEPS*0.7), Math.max(1.5,rh-0.8)); } } });
      ctx.globalAlpha=1;
    } else {
      const notes=melNotes[l.id]||[]; if(!notes.length) return;
      let mn=Infinity,mx=-Infinity; notes.forEach(n=>{ const m=noteToMidi(n.pitch); if(m<mn)mn=m; if(m>mx)mx=m; });
      const span=Math.max(1,mx-mn); ctx.fillStyle=l.color;
      notes.forEach(n=>{ const m=noteToMidi(n.pitch), x=n.start/STEPS*W, w=Math.max(2,n.len/STEPS*W);
        const y=2+(1-(m-mn)/span)*(H-6); ctx.globalAlpha=0.45+0.55*noteVel(n); ctx.fillRect(x,y,w,3); });
      ctx.globalAlpha=1;
    }
  });
}
function updateOverviewPlayhead(posFloat){
  const ov=document.getElementById("tab-overview"); if(!ov || ov.classList.contains("hidden")) return;
  const ph=document.getElementById("ovPlayhead");
  if(!ph) return;
  if(!_ovGeo){ measureOverviewGeo(); if(!_ovGeo){ ph.style.display="none"; return; } }
  const frac=(((posFloat%STEPS)+STEPS)%STEPS)/STEPS;
  ph.style.display="block";
  ph.style.top=_ovGeo.top+"px";
  // 纯合成层 transform：只重绘、不重排（避免每帧 getBoundingClientRect 造成的布局抖动）
  ph.style.transform="translateX("+(_ovGeo.left+frac*_ovGeo.width)+"px)";
}
function refreshOverview(){ const ov=document.getElementById("tab-overview"); if(ov && !ov.classList.contains("hidden")) renderOverview(); }
window.addEventListener("resize",()=>{ const ov=document.getElementById("tab-overview"); if(ov && !ov.classList.contains("hidden")){ drawOverviewThumbs(); measureOverviewGeo(); updateOverviewPlayhead(playPos); } });

/* ================= 和弦进行轨 UI ================= */
let _chordFocusBar=0;
function renderChordLane(){
  const lane=document.getElementById("chordLane"); if(!lane) return;
  ensureChordsLen(); lane.innerHTML="";
  for(let b=0;b<BARS;b++){
    const cell=document.createElement("div"); cell.className="chd-cell";
    const num=document.createElement("div"); num.className="chd-num"; num.textContent=(b+1);
    const inp=document.createElement("input"); inp.className="chd-input"; inp.value=chords[b]||""; inp.placeholder="—"; inp.dataset.bar=b;
    inp.title="第 "+(b+1)+" 小节和弦（如 C / Am / G7 / Fmaj7）";
    if(chords[b] && !chordOk(chords[b])) inp.classList.add("bad");
    inp.addEventListener("focus",()=>{ _chordFocusBar=b; });
    inp.addEventListener("input",()=>{ chords[b]=inp.value.trim(); inp.classList.toggle("bad", !!chords[b] && !chordOk(chords[b])); });
    inp.addEventListener("change",()=>commit());
    cell.append(num,inp); lane.appendChild(cell);
  }
}
function chordProgPresets(rootPc, minorKey){
  const N=_PC_NAME, r=i=>N[(rootPc+i)%12];
  const maj={ I:r(0), ii:r(2)+"m", iii:r(4)+"m", IV:r(5), V:r(7), V7:r(7)+"7", vi:r(9)+"m" };
  const min={ i:r(0)+"m", III:r(3), iv:r(5)+"m", v:r(7)+"m", VI:r(8), VII:r(10) };
  if(minorKey) return [
    {name:"小调 i–VI–III–VII", chords:[min.i,min.VI,min.III,min.VII]},
    {name:"i–iv–v–i", chords:[min.i,min.iv,min.v,min.i]},
    {name:"i–VI–VII–i", chords:[min.i,min.VI,min.VII,min.i]},
  ];
  return [
    {name:"流行 I–V–vi–IV", chords:[maj.I,maj.V,maj.vi,maj.IV]},
    {name:"抒情 vi–IV–I–V", chords:[maj.vi,maj.IV,maj.I,maj.V]},
    {name:"50s I–vi–IV–V", chords:[maj.I,maj.vi,maj.IV,maj.V]},
    {name:"卡农 8 小节", chords:[maj.I,maj.V,maj.vi,maj.iii,maj.IV,maj.I,maj.IV,maj.V]},
    {name:"ii–V–I", chords:[maj.ii,maj.V7,maj.I]},
  ];
}
function renderChordPickers(){
  const rootPc=(typeof scaleRoot!=="undefined")?scaleRoot:0;
  const minorKey=(typeof scaleType!=="undefined") && /min/.test(scaleType);
  const pres=document.getElementById("chordPresets");
  if(pres){ pres.innerHTML=""; chordProgPresets(rootPc,minorKey).forEach(pr=>{ const b=document.createElement("button"); b.className="btn sm"; b.textContent=pr.name; b.title="一键铺满："+pr.chords.join(" - ");
    b.addEventListener("click",()=>applyChordProg(pr.chords)); pres.appendChild(b); }); }
  const dia=document.getElementById("chordDiatonic");
  if(dia){ dia.innerHTML=""; diatonicChordNames(rootPc,minorKey).forEach(nm=>{ const b=document.createElement("button"); b.className="btn sm chd-chip"; b.textContent=nm;
    b.title="填进当前聚焦的小节"; b.addEventListener("click",()=>insertChordAtFocus(nm)); dia.appendChild(b); }); }
  const asel=document.getElementById("arpTrackSel");
  if(asel && !asel.options.length){ Object.keys(melDefs).forEach(k=>{ const o=document.createElement("option"); o.value=k; o.textContent=melDefs[k].name; asel.appendChild(o); });
    asel.value=melDefs.harp?"harp":(melDefs.piano?"piano":Object.keys(melDefs)[0]); }
}
function applyChordProg(list){
  if(BARS<list.length) setBars(list.length);
  ensureChordsLen();
  for(let i=0;i<chords.length;i++) chords[i]=list[i%list.length];
  renderChordLane(); commit();
  toast("已填入和弦进行："+list.join(" - ")+"（循环铺满 "+BARS+" 小节）");
}
function insertChordAtFocus(nm){
  ensureChordsLen();
  let b=_chordFocusBar; if(b==null||b<0||b>=BARS){ b=chords.findIndex(c=>!c); if(b<0) b=0; }
  chords[b]=nm; renderChordLane();
  _chordFocusBar=Math.min(BARS-1,b+1);
  const nxt=document.querySelector('#chordLane .chd-input[data-bar="'+_chordFocusBar+'"]'); if(nxt) nxt.focus();
  commit();
}
(function(){
  const gen=document.getElementById("genAccompany");
  if(gen) gen.addEventListener("click",()=>{
    try{ ensureAudio(); }catch(e){}
    const opts={ bass:document.getElementById("genBass").checked, piano:document.getElementById("genPiano").checked,
      guitar:document.getElementById("genGuitar").checked, arp:document.getElementById("genArp").checked,
      arpTrack:document.getElementById("arpTrackSel").value, arpDir:document.getElementById("arpDirSel").value };
    if(!opts.bass&&!opts.piano&&!opts.guitar&&!opts.arp){ toast("请至少勾选一个要生成的轨"); return; }
    genAccompaniment(opts);
  });
  const clr=document.getElementById("chordClear");
  if(clr) clr.addEventListener("click",()=>{ ensureChordsLen(); for(let i=0;i<chords.length;i++) chords[i]=""; renderChordLane(); commit(); toast("已清空和弦"); });
})();

/* ================= 操作历史面板开关 ================= */
(function(){
  const btn=document.getElementById("historyBtn"), panel=document.getElementById("historyPanel"), close=document.getElementById("historyClose");
  if(!btn||!panel) return;
  btn.addEventListener("click",()=>{ const show=panel.classList.contains("hidden");
    if(show){ if(typeof renderHistoryPanel==="function") renderHistoryPanel(); panel.classList.remove("hidden"); btn.classList.add("on"); }
    else { panel.classList.add("hidden"); btn.classList.remove("on"); } });
  if(close) close.addEventListener("click",()=>{ panel.classList.add("hidden"); btn.classList.remove("on"); });
})();

/* ================= 右键：复制整轨 / 复制鼓件节奏到另一条 ================= */
let _tcMenu=null;
function ensureTCMenu(){
  if(_tcMenu) return _tcMenu;
  const m=document.createElement("div"); m.className="ctxmenu"; m.style.display="none";
  m.addEventListener("pointerdown",e=>e.stopPropagation());
  document.body.appendChild(m); _tcMenu=m;
  document.addEventListener("pointerdown",()=>{ if(_tcMenu) _tcMenu.style.display="none"; });
  return m;
}
function _drumName(id){ const d=drumDefs.find(x=>x.id===id); return d?d.name:id; }
function showTrackCopyMenu(x,y,kind,srcId){
  const m=ensureTCMenu(); m.innerHTML="";
  const srcName = kind==="drum" ? _drumName(srcId) : (melDefs[srcId]?melDefs[srcId].name:srcId);
  const title=document.createElement("div"); title.className="ctx-title"; title.textContent=(kind==="drum"?"复制节奏「":"复制整轨「")+srcName+"」到：";
  m.appendChild(title);
  const targets = kind==="drum" ? drumDefs.filter(d=>d.id!==srcId).map(d=>({id:d.id,name:d.name,color:d.color}))
                                : Object.keys(melDefs).filter(k=>k!==srcId).map(k=>({id:k,name:melDefs[k].name,color:melDefs[k].color}));
  targets.forEach(t=>{ const b=document.createElement("button"); b.className="ctx-item";
    b.innerHTML='<span class="ctx-dot" style="background:'+(t.color||"#888")+'"></span>'+t.name;
    b.addEventListener("click",()=>{ doTrackCopy(kind,srcId,t.id); m.style.display="none"; }); m.appendChild(b); });
  m.style.display="block"; const pb=m.getBoundingClientRect();
  m.style.left=Math.max(6,Math.min(window.innerWidth-pb.width-6,x))+"px";
  m.style.top=Math.max(6,Math.min(window.innerHeight-pb.height-6,y))+"px";
}
function doTrackCopy(kind,srcId,dstId){
  if(kind==="drum"){ for(let i=0;i<STEPS;i++) drumGrid[dstId][i]=drumGrid[srcId][i]||0; renderDrums(); commit();
    toast("已把「"+_drumName(srcId)+"」的节奏复制到「"+_drumName(dstId)+"」"); return; }
  const src=melNotes[srcId]||[]; const loM=noteToMidi(melDefs[dstId].lo), hiM=noteToMidi(melDefs[dstId].hi);
  const fitted=fitPassageToRange(src.map(n=>noteToMidi(n.pitch)), loM, hiM);
  melNotes[dstId]=src.map((n,i)=>({pitch:midiToNote(fitted[i]), start:n.start, len:n.len, vel:noteVel(n)}));
  renderRoll(dstId); commit();
  toast("已把「"+melDefs[srcId].name+"」整轨复制到「"+melDefs[dstId].name+"」（自动移入音域）");
}

/* ================= 轨道总览侧栏 ================= */
function renderTrackPanel(){
  const list=document.getElementById("trackPanelList"); if(!list) return;
  const rows=[];
  const drumHits=drumDefs.reduce((a,d)=>a+drumGrid[d.id].filter(v=>v>0).length,0);
  rows.push(`<div class="tp-row${curTab==="drums"?" cur":""}" data-jump="drums">
    <span class="tp-dot" style="background:#6ee7ff"></span>
    <span class="tp-name">🥁 鼓组</span>
    <span class="tp-count${drumHits?" has":""}">${drumHits||""}</span></div>`);
  INSTRUMENTS.forEach(it=>{
    const n=(melNotes[it.id]||[]).length, m=muted.has(it.id), s=soloed.has(it.id);
    rows.push(`<div class="tp-row${curTab===it.id?" cur":""}" data-jump="${it.id}">
      <span class="tp-dot" style="background:${it.color}"></span>
      <span class="tp-name">${it.emoji} ${it.name}</span>
      <span class="tp-count${n?" has":""}">${n||""}</span>
      <button class="tp-mini${m?" on":""}" data-mute="${it.id}" title="静音">🔇</button>
      <button class="tp-mini${s?" on":""}" data-solo="${it.id}" title="独奏">🎧</button></div>`);
  });
  list.innerHTML=rows.join("");
}
function jumpToTrack(id){
  if(id==="drums"){ selectGroup("drums"); }
  else { const it=INSTRUMENTS.find(x=>x.id===id); if(!it) return; _lastInst[it.group]=id; selectGroup(it.group); }
  renderTrackPanel();
  const t=document.getElementById("tabsL1"); if(t && t.scrollIntoView) t.scrollIntoView({behavior:"smooth",block:"start"});
}
(function(){
  const btn=document.getElementById("trackPanelBtn"), panel=document.getElementById("trackPanel"),
        list=document.getElementById("trackPanelList"), close=document.getElementById("trackPanelClose");
  if(!btn||!panel||!list) return;
  btn.addEventListener("click",()=>{ const show=panel.classList.contains("hidden"); if(show){ renderTrackPanel(); panel.classList.remove("hidden"); btn.classList.add("on"); } else { panel.classList.add("hidden"); btn.classList.remove("on"); } });
  if(close) close.addEventListener("click",()=>{ panel.classList.add("hidden"); btn.classList.remove("on"); });
  list.addEventListener("click",e=>{
    const mu=e.target.closest("[data-mute]"); if(mu){ const id=mu.dataset.mute; muted.has(id)?muted.delete(id):muted.add(id); renderTrackPanel(); if(typeof buildMixer==="function") buildMixer(); return; }
    const so=e.target.closest("[data-solo]"); if(so){ const id=so.dataset.solo; soloed.has(id)?soloed.delete(id):soloed.add(id); renderTrackPanel(); if(typeof buildMixer==="function") buildMixer(); return; }
    const jr=e.target.closest("[data-jump]"); if(jr) jumpToTrack(jr.dataset.jump);
  });
  list.addEventListener("contextmenu",e=>{ const row=e.target.closest("[data-jump]"); if(!row) return; const id=row.dataset.jump;
    if(id==="drums" || !melDefs[id]) return; e.preventDefault(); showTrackCopyMenu(e.clientX,e.clientY,"mel",id); });
})();
/* ================= 音色加载指示板 ================= */
const VOICE_LABEL={}; INSTRUMENTS.forEach(it=>{ VOICE_LABEL[it.voice||it.id]=it.emoji+" "+it.name; });
const SF_STATE={ idle:["⚪","未加载"], loading:["🟡","下载中…"], downloaded:["🟠","待激活"], decoding:["🟠","解码中…"], ready:["🟢","已就绪"], error:["🔴","失败"] };
// 每个种类下去重后的 voice 列表（lguitar 与 guitar 共用采样，只列一次）
const SF_GROUPS=GROUPS.map(g=>{ const seen=new Set(),items=[];
  INSTRUMENTS.filter(it=>it.group===g.key).forEach(it=>{ const v=it.voice||it.id; if(!seen.has(v)){ seen.add(v); items.push({v,label:it.emoji+" "+it.name}); } });
  return {g,items}; });
let _sfBuilt=false;
function buildSfPanel(){                    // 结构只建一次（按种类折叠），之后只更新状态文本，避免重建把展开的组折回去
  const list=document.getElementById("sfList"); if(!list) return;
  list.innerHTML=SF_GROUPS.map(({g,items})=>
    `<details class="sf-group"><summary>${g.emoji} ${g.name} <b class="sf-gcount" data-g="${g.key}">0/${items.length}</b></summary>`+
    items.map(x=>`<div class="sf-row" data-v="${x.v}"><span>${x.label}</span><span class="sf-st">⚪ 未加载</span></div>`).join("")+
    `</details>`).join("");
  _sfBuilt=true;
}
function renderSfPanel(){
  const list=document.getElementById("sfList"); if(!list) return;
  if(!_sfBuilt) buildSfPanel();
  const voices=Object.keys(SAMPLE_MAP); let ready=0; voices.forEach(v=>{ if(sfStatus[v]==="ready") ready++; });
  list.querySelectorAll(".sf-row").forEach(row=>{ const s=SF_STATE[sfStatus[row.dataset.v]||"idle"]||SF_STATE.idle;
    const el=row.querySelector(".sf-st"); if(el) el.textContent=s[0]+" "+s[1]; });
  SF_GROUPS.forEach(({g,items})=>{ const gr=items.filter(x=>sfStatus[x.v]==="ready").length;
    const b=list.querySelector('.sf-gcount[data-g="'+g.key+'"]'); if(b) b.textContent=gr+"/"+items.length; });
  const btn=document.getElementById("sfBtn"); if(btn) btn.textContent="🎵 音色 "+ready+"/"+voices.length;
}
onSfStatus=renderSfPanel; renderSfPanel();
document.getElementById("sfBtn").addEventListener("click",()=>{ document.getElementById("sfPanel").classList.toggle("hidden"); renderSfPanel(); });
document.getElementById("sfLoadAll").addEventListener("click",()=>{ ensureAudio(); if(AC&&AC.state==="suspended")AC.resume(); Object.keys(SAMPLE_MAP).forEach(v=>ensureSoundfont(v)); });

/* 进入页面就预加载并预解码【本地打包】的采样（十来个，稳定快速）；CDN 上的乐器采样按需加载
   （切到该乐器 Tab / 播放 / 键盘弹奏时）。先建 AudioContext 以便无手势也能后台预解码。 */
(function preloadLocalSoundfonts(){
  try{ ensureAudio(); }catch(e){}
  const local=Object.keys(SAMPLE_MAP).filter(v=>LOCAL_LIBS.has(SAMPLE_MAP[v]));
  local.forEach(v=>{ try{ ensureSoundfont(v); }catch(e){} });
})();
/* ================= 主题切换（亮 / 暗 / 跟随系统） ================= */
(function(){
  const seg=document.getElementById("themeSeg");
  if(!seg) return;
  const btns=Array.from(seg.querySelectorAll("button[data-theme-val]"));
  function syncThemeUI(){
    const cur=document.documentElement.dataset.theme||"system";
    btns.forEach(b=>b.classList.toggle("on", b.dataset.themeVal===cur));
  }
  btns.forEach(b=>b.addEventListener("click",()=>{
    const v=b.dataset.themeVal;
    document.documentElement.dataset.theme=v;            // light/dark 立即生效；system 跟随系统媒体查询
    try{ localStorage.setItem("band_theme",v); }catch(e){}
    syncThemeUI();
  }));
  syncThemeUI();
})();
setPlayPos(0); updateBarLabel();
historyReset();   // 建立初始（空）作品的历史基点
(async function init(){
  const m=location.search.match(/[?&]song=([A-Za-z0-9]+)/);
  if(m){ try{ const rec=await apiGet("songs/"+m[1]); if(apply(rec.data)){ currentSongId=m[1]; historyReset(); refreshEmptyCard(); toast("已从分享链接载入 🎵"); return; } }catch(e){} }
  // 无分享链接：尝试恢复上次未保存的本地草稿
  try{
    const raw=localStorage.getItem(DRAFT_KEY);
    if(raw){
      const d=JSON.parse(raw);
      if(d && draftHasContent(d.song)){
        const w=d.savedAt?new Date(d.savedAt):null;
        const ago=w?`（${w.getMonth()+1}/${w.getDate()} ${String(w.getHours()).padStart(2,"0")}:${String(w.getMinutes()).padStart(2,"0")}）`:"";
        if(confirm("检测到上次未保存的编辑"+ago+"，是否恢复？\n点“取消”将从空白开始（草稿会保留，直到你下次编辑覆盖它）。")){
          if(apply(d.song)){ if(d.title) currentTitle=d.title; historyReset(); refreshEmptyCard(); toast("已恢复上次编辑 🎵"); }
        }
      }
    }
  }catch(e){}
})();
