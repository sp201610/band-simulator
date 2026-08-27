"use strict";
/* ================= Export MP3 (offline render + lamejs) ================= */
async function renderSongBuffer(loops, whole){
  ensureAudio();
  const OC=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  const sr=44100, sd=60/bpm/4;
  // whole=true：按 arrangement 连奏整曲（恒速）；否则渲染当前段落（含速度渐变）
  let segs=null, wholeLen=0;
  if(whole){ captureSection(curSection); segs=[]; let acc=0;
    arrangement.forEach(pat=>{ const s=sections[pat]; if(!s||!s.snap) return; const len=(s.snap.bars||1)*STEPS_PER_BAR; segs.push({pat,start:acc,len}); acc+=len; });
    wholeLen=acc; if(!wholeLen){ whole=false; }
  }
  let oneLoop=0;
  if(whole){ oneLoop=wholeLen*sd; } else { for(let s=0;s<STEPS;s++) oneLoop+=stepDurAt(s); }   // 一遍时长
  const total=oneLoop*loops + 1.6;               // + release tail
  const off=new OC(1, Math.max(1,Math.ceil(total*sr)), sr);
  // swap the engine onto the offline context（含每轨效果链路由，与实时一致）
  const realAC=AC, realMaster=master, realComp=comp, realRec=recDest, realRouting=_routing;
  const savedNoise={}; for(const k in noiseCache){ savedNoise[k]=noiseCache[k]; delete noiseCache[k]; }
  AC=off;
  master=off.createGain(); master.gain.value=(volEl?volEl.value/100:.8);
  comp=off.createDynamicsCompressor(); comp.threshold.value=-14; comp.ratio.value=4; comp.attack.value=.003; comp.release.value=.25;
  const offLim=off.createDynamicsCompressor(); offLim.threshold.value=-1.5; offLim.knee.value=0; offLim.ratio.value=20; offLim.attack.value=.002; offLim.release.value=.12;
  master.connect(comp); comp.connect(offLim); offLim.connect(off.destination);   // 导出也过主限制器，避免削波
  _routing=setupRouting(off,master);          // 离线上下文的每轨效果链 + 混响/延迟总线（惰性建链，参数复用 trackFx）
  if(whole){
    // 整曲：恒速，按 arrangement 顺序把各段接续渲染
    let tAccum=0;
    for(let L=0;L<loops;L++){
      segs.forEach(sg=>{ const snap=sections[sg.pat].snap;
        for(let local=0;local<sg.len;local++){
          const abs=sg.start+local, sw=(abs%2===1)? sd*(swing/100):0, t=tAccum+sw;
          drumDefs.forEach(d=>{ const dv=(snap.drums[d.id]||[])[local]; if(dv && isAudible(d.id)) d.trig(t,dv*volOf(d.id)); });
          Object.keys(snap.mel).forEach(k=>{ if(!isAudible(k)||!melDefs[k]) return; const voice=melDefs[k].voice;
            snap.mel[k].forEach(n=>{ if(n.start===local) playTone(freq(n.pitch),t,Math.max(.08,n.len*sd*.96),voice,noteVel(n)*volOf(k),k); }); });
          tAccum+=sd;
        }
      });
    }
  } else {
    let tAccum=0;   // 按步长累加的绝对时间（支持速度渐变；恒速时等同 step*sd）
    for(let L=0;L<loops;L++){
      for(let step=0;step<STEPS;step++){
        const sdAt=stepDurAt(step), sw=(step%2===1)? sdAt*(swing/100):0, t=tAccum+sw, dg=dynAt(step);
        drumDefs.forEach(d=>{ const dv=drumGrid[d.id][step]; if(dv && isAudible(d.id)) d.trig(t,dv*volOf(d.id)*dg); });
        Object.keys(melNotes).forEach(k=>{ if(!isAudible(k)) return; const voice=melDefs[k].voice;
          melNotes[k].forEach(n=>{ if(n.start===step) playTone(freq(n.pitch),t,Math.max(.08,n.len*sdAt*.96),voice,noteVel(n)*volOf(k)*dg,k); }); });
        tAccum+=sdAt;
      }
    }
  }
  let rendered;
  try{ rendered=await off.startRendering(); }
  finally{ AC=realAC; master=realMaster; comp=realComp; recDest=realRec; _routing=realRouting;
    for(const k in noiseCache) delete noiseCache[k]; for(const k in savedNoise) noiseCache[k]=savedNoise[k]; }
  return rendered;
}
function audioBufferToMp3(buf,kbps){
  const sr=buf.sampleRate, ch=buf.getChannelData(0);
  const enc=new lamejs.Mp3Encoder(1, sr, kbps||128);
  const block=1152, data=[], int16=new Int16Array(block);
  for(let i=0;i<ch.length;i+=block){
    const n=Math.min(block,ch.length-i);
    for(let j=0;j<n;j++){ const s=Math.max(-1,Math.min(1,ch[i+j])); int16[j]=s<0? s*0x8000 : s*0x7FFF; }
    const sub=n===block?int16:int16.subarray(0,n);
    const mp3=enc.encodeBuffer(sub); if(mp3.length) data.push(new Uint8Array(mp3));
  }
  const end=enc.flush(); if(end.length) data.push(new Uint8Array(end));
  return new Blob(data,{type:"audio/mpeg"});
}
function audioBufferToWav(buf){
  const ch=buf.getChannelData(0), sr=buf.sampleRate, n=ch.length;
  const ab=new ArrayBuffer(44+n*2), v=new DataView(ab);
  const W=(o,s)=>{ for(let i=0;i<s.length;i++) v.setUint8(o+i,s.charCodeAt(i)); };
  W(0,"RIFF"); v.setUint32(4,36+n*2,true); W(8,"WAVE"); W(12,"fmt "); v.setUint32(16,16,true);
  v.setUint16(20,1,true); v.setUint16(22,1,true); v.setUint32(24,sr,true); v.setUint32(28,sr*2,true);
  v.setUint16(32,2,true); v.setUint16(34,16,true); W(36,"data"); v.setUint32(40,n*2,true);
  let o=44; for(let i=0;i<n;i++){ const s=Math.max(-1,Math.min(1,ch[i])); v.setInt16(o,s<0?s*0x8000:s*0x7FFF,true); o+=2; }
  return new Blob([ab],{type:"audio/wav"});
}
/* ---- 编码放到 Web Worker：把 PCM→WAV/MP3 的重编码循环搬离主线程，长曲子导出时 UI 不再卡死 ---- */
const ENC_WORKER_SRC = `
self.onmessage = function(e){
  var d=e.data;
  try{
    var bytes = d.format==='mp3' ? encMp3(d.channel,d.sampleRate,d.kbps||128) : encWav(d.channel,d.sampleRate);
    self.postMessage({ok:true, buffer:bytes.buffer}, [bytes.buffer]);
  }catch(err){ self.postMessage({ok:false, error:String(err&&err.message||err)}); }
};
function encWav(ch, sr){
  var n=ch.length, ab=new ArrayBuffer(44+n*2), v=new DataView(ab);
  function W(o,s){ for(var i=0;i<s.length;i++) v.setUint8(o+i,s.charCodeAt(i)); }
  W(0,"RIFF"); v.setUint32(4,36+n*2,true); W(8,"WAVE"); W(12,"fmt "); v.setUint32(16,16,true);
  v.setUint16(20,1,true); v.setUint16(22,1,true); v.setUint32(24,sr,true); v.setUint32(28,sr*2,true);
  v.setUint16(32,2,true); v.setUint16(34,16,true); W(36,"data"); v.setUint32(40,n*2,true);
  var o=44; for(var i=0;i<n;i++){ var s=Math.max(-1,Math.min(1,ch[i])); v.setInt16(o,s<0?s*0x8000:s*0x7FFF,true); o+=2; }
  return new Uint8Array(ab);
}
function encMp3(ch, sr, kbps){
  importScripts(self._lameUrl);
  var enc=new lamejs.Mp3Encoder(1, sr, kbps), block=1152, chunks=[], int16=new Int16Array(block), len=0;
  for(var i=0;i<ch.length;i+=block){
    var n=Math.min(block,ch.length-i);
    for(var j=0;j<n;j++){ var s=Math.max(-1,Math.min(1,ch[i+j])); int16[j]=s<0? s*0x8000 : s*0x7FFF; }
    var sub=n===block?int16:int16.subarray(0,n);
    var mp3=enc.encodeBuffer(sub); if(mp3.length){ chunks.push(new Uint8Array(mp3)); len+=mp3.length; }
  }
  var end=enc.flush(); if(end.length){ chunks.push(new Uint8Array(end)); len+=end.length; }
  var out=new Uint8Array(len), off=0; for(var k=0;k<chunks.length;k++){ out.set(chunks[k],off); off+=chunks[k].length; }
  return out;
}
`;
let _encWorkerUrl=null;
function encWorkerUrl(lameUrl){
  // 把 lame.min.js 的绝对地址注入 worker 源码，避免子路径预览下 importScripts 找不到
  const src = "self._lameUrl="+JSON.stringify(lameUrl)+";\n"+ENC_WORKER_SRC;
  if(_encWorkerUrl) URL.revokeObjectURL(_encWorkerUrl);
  _encWorkerUrl = URL.createObjectURL(new Blob([src],{type:"application/javascript"}));
  return _encWorkerUrl;
}
function encodeAudioInWorker(buf, format, kbps){
  return new Promise((resolve,reject)=>{
    if(typeof Worker==="undefined") return reject(new Error("no worker"));
    const lameUrl=new URL("lame.min.js",document.baseURI).href;
    let w; try{ w=new Worker(encWorkerUrl(lameUrl)); }catch(err){ return reject(err); }
    w.onmessage=ev=>{ w.terminate();
      if(ev.data&&ev.data.ok) resolve(new Blob([ev.data.buffer],{type:format==="mp3"?"audio/mpeg":"audio/wav"}));
      else reject(new Error(ev.data&&ev.data.error||"encode failed")); };
    w.onerror=e=>{ w.terminate(); reject(new Error(e.message||"worker error")); };
    const ch=buf.getChannelData(0), copy=new Float32Array(ch);   // 拷贝一份用于 transfer，不影响原 AudioBuffer
    w.postMessage({format,channel:copy,sampleRate:buf.sampleRate,kbps},[copy.buffer]);
  });
}

const mp3Btn=document.getElementById("mp3Btn");
const exportModal=document.getElementById("exportModal");
const exportName=document.getElementById("exportName");
const exportExtName=document.getElementById("exportExtName");
const exportConfirm=document.getElementById("exportConfirm");
const exportCancel=document.getElementById("exportCancel");
const exportFmtSeg=document.getElementById("exportFmtSeg");
const exportKbpsSeg=document.getElementById("exportKbpsSeg");
const exportKbpsWrap=document.getElementById("exportKbpsWrap");
const exportFmtNote=document.getElementById("exportFmtNote");
let exportFmt="wav", exportKbps=192;
function syncKbpsVisible(){ exportKbpsWrap.classList.toggle("hidden",exportFmt!=="mp3"); exportKbpsWrap.style.display=exportFmt==="mp3"?"inline-flex":"none"; }
exportFmtSeg.addEventListener("click",e=>{ const b=e.target.closest("button[data-fmt]"); if(!b) return;
  exportFmt=b.dataset.fmt;
  exportFmtSeg.querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b));
  syncKbpsVisible(); updateExportPreview();
});
exportKbpsSeg.addEventListener("click",e=>{ const b=e.target.closest("button[data-kbps]"); if(!b) return;
  exportKbps=+b.dataset.kbps;
  exportKbpsSeg.querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b));
  updateExportPreview();
});
// 打开确认弹窗：预填当前作品名，供导出前重命名
function openExportModal(){
  if(playing) pause();
  exportName.value=currentTitle||"我的乐队作品";
  // 只有多段 / 有编排时才显示「导出整曲」选项，并默认勾选
  const ww=document.getElementById("exportWholeWrap"), wc=document.getElementById("exportWhole");
  const multi=(typeof sections!=="undefined" && sections.length>1) || (typeof arrangement!=="undefined" && arrangement.length>1);
  if(ww){ ww.style.display=multi?"inline-flex":"none"; if(wc) wc.checked=multi; }
  syncKbpsVisible(); updateExportPreview();
  exportModal.classList.remove("hidden");
  exportName.focus(); exportName.select();
}
function closeExportModal(){ exportModal.classList.add("hidden"); }
function updateExportPreview(){
  const ext=exportFmt==="mp3"?".mp3":".wav";
  exportExtName.textContent=safeName(exportName.value)+ext;
  exportFmtNote.textContent=exportFmt==="mp3"?`（MP3 ${exportKbps}k，体积小、适合分享）`:"（无损 WAV，体积较大）";
}
// 真正的渲染 + 下载
async function doExport(){
  const name=safeName(exportName.value); currentTitle=exportName.value.trim()||currentTitle;
  const fmt=exportFmt, kbps=exportKbps, ext=fmt==="mp3"?".mp3":".wav";
  closeExportModal();
  mp3Btn.disabled=true; const orig=mp3Btn.textContent; mp3Btn.textContent="⏳ 渲染中…"; toast("正在离线渲染音频…");
  const whole=(()=>{ const c=document.getElementById("exportWhole"); return !!(c&&c.checked); })();
  try{
    const buf=await renderSongBuffer(1, whole);   // 渲染一遍（whole=整曲按编排连奏）
    mp3Btn.textContent="⏳ 编码中…";
    let blob;
    try{ blob=await encodeAudioInWorker(buf,fmt,kbps); }   // 在 Worker 里编码，不卡 UI
    catch(werr){ console.warn("worker 编码失败，回退主线程：",werr); blob=fmt==="mp3"?audioBufferToMp3(buf,kbps):audioBufferToWav(buf); }
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a"); a.href=url; a.download=name+ext;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
    toast("已导出 "+name+ext+" ✅（完整一遍）");
  }catch(e){ console.error(e); toast("导出失败："+(e.message||e)); }
  finally{ mp3Btn.disabled=false; mp3Btn.textContent=orig; }
}
mp3Btn.addEventListener("click",openExportModal);
exportConfirm.addEventListener("click",doExport);
exportCancel.addEventListener("click",closeExportModal);
exportName.addEventListener("input",updateExportPreview);
exportName.addEventListener("keydown",e=>{ if(e.key==="Enter") doExport(); else if(e.key==="Escape") closeExportModal(); });
exportModal.addEventListener("click",e=>{ if(e.target===exportModal) closeExportModal(); });  // 点遮罩关闭
