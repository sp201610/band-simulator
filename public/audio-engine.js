"use strict";
/* ================= Audio Engine ================= */
let AC=null, master=null, comp=null, recDest=null, _fx=null, _routing=null, limiter=null, meterAnalyser=null, _meterRAF=0;
let reverbAmt=0.22, delayAmt=0.12;   // 混响 / 延迟 湿声量（0~0.6）——作为「未单独设定」轨的默认发送量
// 程序生成一段衰减噪声作为卷积混响的脉冲响应
function makeImpulse(ac,dur,decay){
  const rate=ac.sampleRate, len=Math.max(1,Math.floor(rate*dur)), buf=ac.createBuffer(2,len,rate);
  for(let ch=0;ch<2;ch++){ const d=buf.getChannelData(ch);
    for(let i=0;i<len;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/len,decay); }
  return buf;
}

/* ---------------- 每轨效果链（声像 / 低切高切滤波 / 混响·延迟发送） ----------------
   路由：每条轨(含每个鼓件) in → 高通 → 低通 → 声像 → 干声(→master) + 混响send(→revBus) + 延迟send(→dlyBus)。
   revBus/dlyBus 为全局共享的混响卷积、反馈延迟总线，湿声回到 master（受总音量影响，与干声一致）。
   trackFx[id] 记录每轨参数；reverb/delay 为 null 表示「跟随顶部全局滑块」，非 null 表示该轨单独设定。 */
const trackFx={};   // id -> {pan:-1..1, hp:20..20000, lp:20..20000, reverb:null|0..0.6, delay:null|0..0.6}
function fxOf(id){ let f=trackFx[id]; if(!f){ f=trackFx[id]={pan:0,hp:20,lp:20000,reverb:null,delay:null}; } return f; }
function fxIsDefault(f){ return (!f) || (f.pan===0 && f.hp<=20 && f.lp>=20000 && f.reverb==null && f.delay==null); }
// 搭建一套完整路由（用于实时上下文，导出时也复用同一套逻辑另建一套）
function setupRouting(ac, masterNode){
  const revBus=ac.createGain(); revBus.gain.value=1;
  const conv=ac.createConvolver(); conv.buffer=makeImpulse(ac,2.4,2.4);
  revBus.connect(conv); conv.connect(masterNode);
  const dlyBus=ac.createGain(); dlyBus.gain.value=1;
  const dl=ac.createDelay(1.0); dl.delayTime.value=0.28;
  const fb=ac.createGain(); fb.gain.value=0.34; dl.connect(fb); fb.connect(dl);
  dlyBus.connect(dl); dl.connect(masterNode);
  return { ac, master:masterNode, revBus, dlyBus, chains:{} };
}
// 惰性为某轨建链，返回其输入节点
function chainInput(routing,id){
  let c=routing.chains[id]; if(c) return c.in;
  const ac=routing.ac;
  const inp=ac.createGain();
  const hp=ac.createBiquadFilter(); hp.type="highpass"; hp.frequency.value=20;
  const lp=ac.createBiquadFilter(); lp.type="lowpass";  lp.frequency.value=20000;
  const pan= ac.createStereoPanner ? ac.createStereoPanner() : ac.createGain();  // 老浏览器兜底：无声像则直通
  const dry=ac.createGain(); dry.gain.value=1;
  const rs=ac.createGain();  rs.gain.value=0;
  const ds=ac.createGain();  ds.gain.value=0;
  inp.connect(hp); hp.connect(lp); lp.connect(pan);
  pan.connect(dry); dry.connect(routing.master);
  pan.connect(rs); rs.connect(routing.revBus);
  pan.connect(ds); ds.connect(routing.dlyBus);
  c=routing.chains[id]={in:inp,hp,lp,pan,rs,ds};
  applyFxToChain(id,routing);
  return inp;
}
// 把 trackFx[id] 的参数写到已建好的链节点上
function applyFxToChain(id,routing){
  routing=routing||_routing; if(!routing) return; const c=routing.chains[id]; if(!c) return;
  const f=fxOf(id);
  if(c.pan.pan) c.pan.pan.value=Math.max(-1,Math.min(1,f.pan||0));
  c.hp.frequency.value=Math.max(20,Math.min(20000,f.hp||20));
  c.lp.frequency.value=Math.max(20,Math.min(20000,f.lp||20000));
  c.rs.gain.value=(f.reverb!=null? f.reverb : reverbAmt);
  c.ds.gain.value=(f.delay!=null? f.delay : delayAmt);
}
function refreshAllFx(){ if(!_routing) return; Object.keys(_routing.chains).forEach(id=>applyFxToChain(id,_routing)); }
// 某轨（乐器/鼓件）的发声目标节点：走它自己的效果链；音频未初始化时回退到 master
function busFor(id){ return _routing ? chainInput(_routing,id) : (master||null); }

function ensureAudio(){
  if(AC) return;
  AC=new (window.AudioContext||window.webkitAudioContext)();
  master=AC.createGain(); master.gain.value=0.8;
  comp=AC.createDynamicsCompressor();
  comp.threshold.value=-14; comp.ratio.value=4; comp.attack.value=.003; comp.release.value=.25;
  master.connect(comp);
  _routing=setupRouting(AC,master);           // 每轨效果链 + 共享混响/延迟总线
  // 主限制器：快压缩、高比率，把峰值压在 -1.5dB 以下，防止爆音/削波
  limiter=AC.createDynamicsCompressor();
  limiter.threshold.value=-1.5; limiter.knee.value=0; limiter.ratio.value=20; limiter.attack.value=.002; limiter.release.value=.12;
  comp.connect(limiter);
  limiter.connect(AC.destination);
  recDest=AC.createMediaStreamDestination(); limiter.connect(recDest);
  // 电平表：分析主输出峰值
  try{ meterAnalyser=AC.createAnalyser(); meterAnalyser.fftSize=1024; limiter.connect(meterAnalyser); startMeter(); }catch(e){}
  initSamplers();
}
// 简易电平表：读主输出峰值，更新 #meterBar（真实浏览器才跑；jsdom 跳过避免测试挂起）
function startMeter(){
  if(_meterRAF || !meterAnalyser || !meterAnalyser.getByteTimeDomainData) return;
  try{ if(/jsdom/i.test((navigator&&navigator.userAgent)||"")) return; }catch(e){}
  const buf=new Uint8Array(meterAnalyser.fftSize);
  const tick=()=>{ if(meterAnalyser){ meterAnalyser.getByteTimeDomainData(buf); let peak=0;
      for(let i=0;i<buf.length;i++){ const v=Math.abs(buf[i]-128)/128; if(v>peak) peak=v; }
      const bar=document.getElementById("meterBar");
      if(bar){ bar.style.width=Math.min(100,peak*100).toFixed(1)+"%";
        bar.style.background = peak>0.94?"var(--danger)":(peak>0.78?"var(--gold)":"var(--accent)"); } }
    _meterRAF=requestAnimationFrame(tick); };
  tick();
}
// 供 UI 调节（并记住，离线导出复用）：全局混响/延迟量 = 未单独设定轨的默认发送
function setReverb(v){ reverbAmt=Math.max(0,Math.min(0.6,v)); refreshAllFx(); }
function setDelay(v){ delayAmt=Math.max(0,Math.min(0.6,v)); refreshAllFx(); }
function now(){ return AC.currentTime; }

/* ================= Sampled instruments (real recordings) ================= */
/* 全部乐器的单一数据源：Tab 顺序（按乐器种类分组）、音域、颜色、采样库等都由此生成。
   lib = MIDI.Soundfont 库名（GM 采样名）。本地已打包的从 /soundfonts 加载；其余从 jsDelivr CDN 按需加载
   （<script src> 跨域无 CORS 限制），不必打包进部署、也不占体积。 */
const CDN_BASE="https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@master/MusyngKite/";
// 只保留最常用/非 GM(CDN 没有) 的采样在本地打包；其余从 CDN 按需加载，减小部署体积
const LOCAL_LIBS=new Set(["acoustic_grand_piano","acoustic_bass","acoustic_guitar_steel","flute","violin","guzheng","electric_piano_1","rock_organ"]);
const LOCAL_FILE={};   // 本地文件名与 lib 不同的特例（目前无）
const INSTRUMENTS=[
  // 键盘
  {id:"piano",  name:"钢琴",    emoji:"🎹", lib:"acoustic_grand_piano",  lo:"C2",hi:"C7", len:2, color:"#e5e7eb"},
  {id:"epiano", name:"电钢琴",   emoji:"🎹", lib:"electric_piano_1",      lo:"C2",hi:"C6", len:2, color:"#fcd34d"},
  {id:"organ",  name:"管风琴",   emoji:"🎹", lib:"rock_organ",            lo:"C2",hi:"C6", len:4, color:"#f59e0b"},
  {id:"harpsichord",name:"大键琴",  emoji:"🎹", lib:"harpsichord",       lo:"C2",hi:"C6", len:2, color:"#e5e7eb"},
  // 吉他 / 贝斯
  {id:"bass",   name:"贝斯",    emoji:"🎸", lib:"acoustic_bass",         lo:"E1",hi:"E4", len:2, chord:true, color:"#a78bfa"},
  {id:"guitar", name:"伴奏吉他", emoji:"🎸", lib:"acoustic_guitar_steel", lo:"E2",hi:"E6", len:2, chord:true, color:"#f472b6"},
  {id:"lguitar",name:"主音吉他", emoji:"🎸", voice:"guitar", lib:"acoustic_guitar_steel", lo:"E2",hi:"E6", len:2, chord:true, color:"#fbbf24"},
  {id:"banjo",  name:"班卓",    emoji:"🪕", lib:"banjo",                 lo:"C3",hi:"C6", len:2, color:"#fda4af"},
  // 弦乐（弓弦 + 竖琴）
  {id:"violin", name:"小提琴",   emoji:"🎻", lib:"violin",                lo:"G3",hi:"C7", len:3, color:"#a5b4fc"},
  {id:"viola",  name:"中提琴",   emoji:"🎻", lib:"viola",                 lo:"C3",hi:"E6", len:3, color:"#93c5fd"},
  {id:"cello",  name:"大提琴",   emoji:"🎻", lib:"cello",                 lo:"C2",hi:"C5", len:3, color:"#60a5fa"},
  {id:"contrabass",name:"低音提琴",emoji:"🎻", lib:"contrabass",         lo:"C1",hi:"C4", len:3, color:"#3b82f6"},
  {id:"strings",name:"弦乐合奏", emoji:"🎻", lib:"string_ensemble_1",     lo:"C3",hi:"C6", len:4, color:"#7dd3fc"},
  {id:"tremolo",name:"颤弓弦乐", emoji:"🎻", lib:"tremolo_strings",       lo:"C3",hi:"C6", len:4, color:"#67e8f9"},
  {id:"pizzicato",name:"拨弦弦乐",emoji:"🎻", lib:"pizzicato_strings",    lo:"C2",hi:"C6", len:1, color:"#a5b4fc"},
  {id:"harp",   name:"竖琴",    emoji:"🪕", lib:"orchestral_harp",       lo:"C2",hi:"C7", len:2, color:"#fcd34d"},
  // 铜管
  {id:"trumpet",name:"小号",    emoji:"🎺", lib:"trumpet",               lo:"F3",hi:"F6", len:2, color:"#ffd166"},
  {id:"mutetrumpet",name:"弱音小号",emoji:"🎺", lib:"muted_trumpet",     lo:"F3",hi:"F6", len:2, color:"#fcd34d"},
  {id:"trombone",name:"长号",    emoji:"🎺", lib:"trombone",              lo:"E2",hi:"C5", len:3, color:"#fbbf24"},
  {id:"horn",   name:"圆号",    emoji:"📯", lib:"french_horn",           lo:"C2",hi:"F5", len:3, color:"#fcd34d"},
  {id:"tuba",   name:"大号",    emoji:"🎺", lib:"tuba",                  lo:"C1",hi:"C4", len:3, color:"#d97706"},
  {id:"brass",  name:"铜管齐奏", emoji:"🎺", lib:"brass_section",         lo:"C2",hi:"C6", len:2, color:"#f59e0b"},
  // 木管（西洋）
  {id:"piccolo",name:"短笛",    emoji:"🎶", lib:"piccolo",               lo:"D5",hi:"C8", len:3, color:"#86efac"},
  {id:"recorder",name:"竖笛",   emoji:"🎶", lib:"recorder",              lo:"C4",hi:"C7", len:3, color:"#6ee7ff"},
  {id:"clarinet",name:"单簧管",  emoji:"🎶", lib:"clarinet",              lo:"D3",hi:"C6", len:3, color:"#93c5fd"},
  {id:"oboe",   name:"双簧管",   emoji:"🎶", lib:"oboe",                  lo:"C4",hi:"C6", len:3, color:"#c4b5fd"},
  {id:"englishhorn",name:"英国管",emoji:"🎶", lib:"english_horn",        lo:"E3",hi:"A5", len:3, color:"#a78bfa"},
  {id:"bassoon",name:"巴松",    emoji:"🎶", lib:"bassoon",               lo:"C2",hi:"C4", len:3, color:"#818cf8"},
  {id:"sax",    name:"萨克斯",   emoji:"🎷", lib:"alto_sax",              lo:"C3",hi:"C6", len:2, color:"#5eead4"},
  {id:"harmonica",name:"口琴",   emoji:"🎶", lib:"harmonica",             lo:"C4",hi:"C7", len:2, color:"#fca5a5"},
  // 民族 / 世界（中国 + 亚洲 + 世界民族乐器）
  {id:"guzheng",name:"古筝",    emoji:"🪕", lib:"guzheng",               lo:"D2",hi:"D6", len:2, color:"#34d399"},
  {id:"pipa",   name:"琵琶",    emoji:"🪕", lib:"guzheng",               lo:"A2",hi:"A5", len:1, color:"#fca5a5"},
  {id:"erhu",   name:"二胡",    emoji:"🎻", lib:"violin",                lo:"D3",hi:"D6", len:3, color:"#fb7185"},
  {id:"flute",  name:"笛子",    emoji:"🎶", lib:"flute",                 lo:"C4",hi:"C7", len:3, color:"#7dd3fc"},
  {id:"suona",  name:"唢呐",    emoji:"📯", lib:"shanai",                lo:"A3",hi:"A6", len:2, color:"#ff9d5c"},
  {id:"shakuhachi",name:"尺八",  emoji:"🎋", lib:"shakuhachi",            lo:"D4",hi:"D6", len:3, color:"#86efac"},
  {id:"panflute",name:"排箫",    emoji:"🎋", lib:"pan_flute",             lo:"C4",hi:"C7", len:3, color:"#6ee7ff"},
  {id:"koto",   name:"筝(koto)", emoji:"🪕", lib:"koto",                  lo:"C3",hi:"C6", len:2, color:"#6ee7b7"},
  {id:"shamisen",name:"三味线",  emoji:"🪕", lib:"shamisen",              lo:"C3",hi:"C6", len:2, color:"#f0abfc"},
  {id:"sitar",  name:"西塔琴",   emoji:"🪕", lib:"sitar",                 lo:"C3",hi:"C6", len:2, color:"#c4b5fd"},
  {id:"kalimba",name:"卡林巴",   emoji:"🪕", lib:"kalimba",               lo:"C4",hi:"C7", len:2, color:"#a7f3d0"},
  // 打击（旋律打击）
  {id:"marimba",name:"马林巴",   emoji:"🎼", lib:"marimba",               lo:"C3",hi:"C7", len:1, color:"#fcd34d"},
  {id:"vibraphone",name:"颤音琴",emoji:"🔔", lib:"vibraphone",            lo:"F3",hi:"F6", len:2, color:"#67e8f9"},
  {id:"glockenspiel",name:"钟琴",emoji:"🔔", lib:"glockenspiel",          lo:"C5",hi:"C7", len:1, color:"#e9d5ff"},
  {id:"tubularbells",name:"管钟",emoji:"🔔", lib:"tubular_bells",         lo:"C4",hi:"C7", len:3, color:"#ddd6fe"},
  {id:"celesta",name:"钢片琴",   emoji:"🔔", lib:"celesta",               lo:"C4",hi:"C7", len:1, color:"#f0abfc"},
  {id:"timpani",name:"定音鼓",   emoji:"🥁", lib:"timpani",               lo:"C2",hi:"C4", len:2, color:"#fdba74"},
  {id:"steeldrums",name:"钢鼓",  emoji:"🥁", lib:"steel_drums",           lo:"C4",hi:"C7", len:2, color:"#fb923c"},
  // 合成 / 人声
  {id:"choir",  name:"合唱",    emoji:"🎤", lib:"choir_aahs",            lo:"C3",hi:"C6", len:4, color:"#f9a8d4"},
  {id:"synthlead",name:"合成主音",emoji:"🎛️", lib:"lead_1_square",        lo:"C3",hi:"C6", len:2, color:"#a5b4fc"},
  {id:"synthpad",name:"合成铺底",emoji:"🎛️", lib:"pad_2_warm",           lo:"C2",hi:"C6", len:4, color:"#c4b5fd"},
];
// 乐器种类（用于两级 Tab / 混音台折叠）
const GROUPS=[
  {key:"key",  name:"键盘",  emoji:"🎹"},
  {key:"gtr",  name:"吉他贝斯",emoji:"🎸"},
  {key:"str",  name:"弦乐",  emoji:"🎻"},
  {key:"brass",name:"铜管",  emoji:"🎺"},
  {key:"wind", name:"木管",  emoji:"🎷"},
  {key:"folk", name:"民族",  emoji:"🪕"},
  {key:"perc", name:"打击",  emoji:"🔔"},
  {key:"synth",name:"合成人声",emoji:"🎛️"},
];
const _GROUP_MEMBERS={
  key:  ["piano","epiano","organ","harpsichord"],
  gtr:  ["bass","guitar","lguitar","banjo"],
  str:  ["violin","viola","cello","contrabass","strings","tremolo","pizzicato","harp"],
  brass:["trumpet","mutetrumpet","trombone","horn","tuba","brass"],
  wind: ["piccolo","recorder","clarinet","oboe","englishhorn","bassoon","sax","harmonica"],
  folk: ["guzheng","pipa","erhu","flute","suona","shakuhachi","panflute","koto","shamisen","sitar","kalimba"],
  perc: ["marimba","vibraphone","glockenspiel","tubularbells","celesta","timpani","steeldrums"],
  synth:["choir","synthlead","synthpad"],
};
INSTRUMENTS.forEach(it=>{ for(const k in _GROUP_MEMBERS){ if(_GROUP_MEMBERS[k].includes(it.id)){ it.group=k; break; } } });
// voice -> lib；lib -> 采样脚本地址（本地文件 或 CDN 绝对 URL）
const SAMPLE_MAP={}, SAMPLE_FILE={};
INSTRUMENTS.forEach(it=>{ const voice=it.voice||it.id; SAMPLE_MAP[voice]=it.lib;
  if(!(it.lib in SAMPLE_FILE)) SAMPLE_FILE[it.lib]= LOCAL_LIBS.has(it.lib) ? (LOCAL_FILE[it.lib]||it.lib+"-mp3.js") : (CDN_BASE+it.lib+"-mp3.js"); });
const FLAT_TO_SHARP={Bb:"A#",Db:"C#",Eb:"D#",Gb:"F#",Ab:"G#"};
const samplers={};   // voice -> { ready, buffers:{midi:AudioBuffer}, raw:{midi:base64}, gain }
function b64ToArrayBuffer(dataUri){
  const b64=dataUri.slice(dataUri.indexOf(",")+1);
  const bin=atob(b64), len=bin.length, bytes=new Uint8Array(len);
  for(let i=0;i<len;i++) bytes[i]=bin.charCodeAt(i);
  return bytes.buffer;
}
function sampleNoteToMidi(name){ // "Bb0","C4" -> midi
  const m=name.match(/^([A-G][b#]?)(-?\d)$/); if(!m) return null;
  let pc=m[1]; if(FLAT_TO_SHARP[pc]) pc=FLAT_TO_SHARP[pc];
  return CHROM.indexOf(pc)+(parseInt(m[2])+1)*12;
}
const packLoading={};   // voice -> Promise（正在加载/已加载）
// 采样加载状态（供指示板显示）：idle/loading/downloaded/decoding/ready/error
const sfStatus={};
let onSfStatus=null;    // 状态变化时的刷新回调（指示板绑定）
function setSf(voice,st){ if(sfStatus[voice]===st) return; sfStatus[voice]=st; if(onSfStatus){ try{ onSfStatus(); }catch(e){} } }
// 按需加载某乐器的采样脚本；加载完成后（若音频已初始化）立即构建采样器
function ensureSoundfont(voice){
  const libName=SAMPLE_MAP[voice];
  if(!libName) return Promise.resolve(false);           // 鼓组/混音等无采样
  if(packLoading[voice]) return packLoading[voice];
  setSf(voice,"loading");
  const p=new Promise(resolve=>{
    if(window.MIDI&&window.MIDI.Soundfont&&window.MIDI.Soundfont[libName]){ resolve(true); return; }
    const sc=document.createElement("script");
    const f=SAMPLE_FILE[libName];
    sc.src = /^https?:/.test(f) ? f : "soundfonts/"+f+"?v=full1";   // 本地包带版本号破缓存；CDN 包用绝对 URL
    sc.onload=()=>resolve(true);
    sc.onerror=()=>{ console.warn("soundfont load failed:",libName); setSf(voice,"error"); resolve(false); };
    document.head.appendChild(sc);
  }).then(ok=>{ if(ok){ if(AC) buildSampler(voice); else setSf(voice,"downloaded"); } return ok; });
  packLoading[voice]=p;
  return p;
}
// 用已加载的采样数据（或标记缺失以回退合成）构建单个乐器的采样器
function buildSampler(voice){
  const SF=(window.MIDI&&window.MIDI.Soundfont)||null;
  const libName=SAMPLE_MAP[voice], data=SF&&SF[libName];
  const s=samplers[voice]||(samplers[voice]={ready:false,buffers:{},raw:{},decoding:{}});
  if(!data){ s.missing=true; s.ready=false; return false; }   // 采样未加载 -> 回退合成
  s.missing=false; s.raw={};
  Object.keys(data).forEach(nn=>{ const mi=sampleNoteToMidi(nn); if(mi!=null) s.raw[mi]=data[nn]; });
  s.midis=Object.keys(s.raw).map(Number).sort((a,b)=>a-b);
  s.ready=s.midis.length>0;
  if(s.ready) setSf(voice,"decoding");
  // 预解码（异步，不阻塞）：把每个采样 mp3 解成 AudioBuffer
  s.midis.forEach(mi=>decodeSample(voice,mi));
  return s.ready;
}
function initSamplers(){
  // 音频初始化时，为每个乐器建好采样器占位（未加载的先标记缺失=回退合成）；
  // 已经（因切 Tab 等）加载过采样脚本的乐器会在此直接构建并预解码。
  Object.keys(SAMPLE_MAP).forEach(voice=>buildSampler(voice));
}
function decodeSample(voice,midi){
  const s=samplers[voice]; if(!s||s.buffers[midi]||s.decoding[midi]||!s.raw[midi]) return;
  s.decoding[midi]=true;
  try{
    const ab=b64ToArrayBuffer(s.raw[midi]);
    AC.decodeAudioData(ab, buf=>{ s.buffers[midi]=buf; setSf(voice,"ready"); }, ()=>{ s.decoding[midi]=false; });
  }catch(e){ s.decoding[midi]=false; }
}
// 找最接近的已解码采样并按半音变调播放；返回 true 表示用采样发声成功
function playSample(voice,midi,t,dur,vel,dest){
  const s=samplers[voice]; if(!s||!s.ready||s.missing) return false;
  // 选最近的采样音（优先已解码的）
  let best=null,bestBuf=null,bd=1e9;
  for(const mi of s.midis){ const d=Math.abs(mi-midi); if(s.buffers[mi] && d<bd){ bd=d; best=mi; bestBuf=s.buffers[mi]; } }
  if(bestBuf==null){ // 还没解码到，触发解码，本次回退合成
    let nearest=s.midis[0],nd=1e9; for(const mi of s.midis){ const d=Math.abs(mi-midi); if(d<nd){nd=d;nearest=mi;} }
    decodeSample(voice,nearest); return false;
  }
  const src=AC.createBufferSource(); src.buffer=bestBuf;
  src.playbackRate.value=Math.pow(2,(midi-best)/12);
  const g=AC.createGain(); const peak=0.9*vel;
  g.gain.setValueAtTime(peak,t);
  // 在音符时值末尾做短促淡出，避免长采样拖尾/咔哒
  const rel=0.08, end=t+Math.max(0.05,dur);
  g.gain.setValueAtTime(peak,Math.max(t,end-rel));
  g.gain.linearRampToValueAtTime(0.0001,end);
  // 揉弦(vibrato)：给采样源的 detune 挂一条 LFO，起振稍作渐入，更像二胡的“揉弦哭腔”
  const vb=VIBRATO[voice];
  if(vb){
    const lfo=AC.createOscillator(); lfo.type="sine"; lfo.frequency.value=vb.rate;
    const lg=AC.createGain();
    lg.gain.setValueAtTime(0,t); lg.gain.linearRampToValueAtTime(vb.depth, t+Math.min(0.28, Math.max(0.05,dur)*0.6));
    lfo.connect(lg); lg.connect(src.detune);
    lfo.start(t); lfo.stop(end+0.02);
  }
  const shaped=shapeVoice(voice,g,dest||master);   // 唢呐 / 二胡等做音色塑形
  src.connect(g);
  src.start(t); src.stop(end+0.02);
  return true;
}
// 采样揉弦配置（rate=Hz, depth=音分）：二胡揉弦较深较慢，表现力强
const VIBRATO={ erhu:{rate:5.2, depth:22} };
// 针对某些采样做“正宗化”音色塑形；返回接好的链，默认直连
function shapeVoice(voice,inNode,dest){
  if(voice==="pipa"){
    // 琵琶 = 用古筝采样，去低频泥浊 + 中高频拨奏共鸣(2.8k) + 高频提亮，做出琵琶清脆颗粒感
    const hp=AC.createBiquadFilter(); hp.type="highpass"; hp.frequency.value=190;
    const bite=AC.createBiquadFilter(); bite.type="peaking"; bite.frequency.value=2800; bite.Q.value=1.6; bite.gain.value=6;
    const bright=AC.createBiquadFilter(); bright.type="highshelf"; bright.frequency.value=5000; bright.gain.value=4;
    const post=AC.createGain(); post.gain.value=0.98;
    inNode.connect(hp); hp.connect(bite); bite.connect(bright); bright.connect(post); post.connect(dest);
    return post;
  }
  if(voice==="erhu"){
    // 二胡 = 用本地小提琴采样 + playSample 里加的揉弦，再叠二胡的鼻音/膜振双共振峰(1.2k+2.6k)、
    //        去低频变薄、收掉小提琴的高频空气感，向二胡集中而“哭腔”的音色靠拢
    const hp=AC.createBiquadFilter(); hp.type="highpass"; hp.frequency.value=290;
    const nasal=AC.createBiquadFilter(); nasal.type="peaking"; nasal.frequency.value=1200; nasal.Q.value=1.8; nasal.gain.value=7;
    const nasal2=AC.createBiquadFilter(); nasal2.type="peaking"; nasal2.frequency.value=2600; nasal2.Q.value=2.2; nasal2.gain.value=5;
    const air=AC.createBiquadFilter(); air.type="highshelf"; air.frequency.value=6500; air.gain.value=-4;
    const post=AC.createGain(); post.gain.value=1.0;
    inNode.connect(hp); hp.connect(nasal); nasal.connect(nasal2); nasal2.connect(air); air.connect(post); post.connect(dest);
    return post;
  }
  if(voice==="flute"){
    // 笛子 = 长笛采样本身清亮，仅做轻微高频提亮增强通透感
    const bright=AC.createBiquadFilter(); bright.type="highshelf"; bright.frequency.value=6000; bright.gain.value=2;
    const post=AC.createGain(); post.gain.value=0.95;
    inNode.connect(bright); bright.connect(post); post.connect(dest);
    return post;
  }
  if(voice==="suona"){
    // 唢呐 = 更亮、更冲、鼻音穿透：共鸣峰(2.6k) + 高频 shelf 提亮 + 高通去闷 + 轻微激励
    const hp=AC.createBiquadFilter(); hp.type="highpass"; hp.frequency.value=380;
    const peak=AC.createBiquadFilter(); peak.type="peaking"; peak.frequency.value=2650; peak.Q.value=2.4; peak.gain.value=9;
    const nasal=AC.createBiquadFilter(); nasal.type="peaking"; nasal.frequency.value=1250; nasal.Q.value=2.0; nasal.gain.value=5;
    const bright=AC.createBiquadFilter(); bright.type="highshelf"; bright.frequency.value=4000; bright.gain.value=6;
    const drive=AC.createWaveShaper(); drive.curve=distCurve; drive.oversample="2x";
    const pre=AC.createGain(); pre.gain.value=1.15;   // 轻微推入激励
    const post=AC.createGain(); post.gain.value=0.85; // 补偿塑形后的响度
    inNode.connect(hp); hp.connect(nasal); nasal.connect(peak); peak.connect(bright);
    bright.connect(pre); pre.connect(drive); drive.connect(post); post.connect(dest);
    return post;
  }
  inNode.connect(dest); return inNode;
}
const noiseCache={};
function noiseBuffer(dur){
  const k=Math.round(dur*1000); if(noiseCache[k]) return noiseCache[k];
  const len=Math.floor(AC.sampleRate*dur), buf=AC.createBuffer(1,len,AC.sampleRate), d=buf.getChannelData(0);
  for(let i=0;i<len;i++) d[i]=Math.random()*2-1;
  noiseCache[k]=buf; return buf;
}
function env(g,t,a,d,peak,sus){
  g.setValueAtTime(0,t); g.linearRampToValueAtTime(peak,t+a);
  if(sus!=null) g.linearRampToValueAtTime(sus,t+a+d);
  else g.exponentialRampToValueAtTime(0.0001,t+a+d);
}
function makeDistCurve(amount){
  const n=1024, c=new Float32Array(n);
  for(let i=0;i<n;i++){ const x=i*2/n-1; c[i]=(1+amount)*x/(1+amount*Math.abs(x)); }
  return c;
}
const distCurve=makeDistCurve(9);

/* --- drum voices ---（每件鼓走各自的效果链 busFor(<id>)，可在混音台单独调声像/滤波/混响） */
function kick(t,v=1,dst){ dst=dst||busFor("kick"); const o=AC.createOscillator(),g=AC.createGain();
  o.type="sine"; o.frequency.setValueAtTime(150,t); o.frequency.exponentialRampToValueAtTime(45,t+.12);
  env(g.gain,t,.001,.32,.95*v); o.connect(g); g.connect(dst); o.start(t); o.stop(t+.35); }
function snare(t,v=1,dst){ dst=dst||busFor("snare"); const n=AC.createBufferSource(); n.buffer=noiseBuffer(.2);
  const nf=AC.createBiquadFilter(); nf.type="highpass"; nf.frequency.value=1400;
  const ng=AC.createGain(); env(ng.gain,t,.001,.18,.7*v); n.connect(nf); nf.connect(ng); ng.connect(dst); n.start(t); n.stop(t+.2);
  const o=AC.createOscillator(),g=AC.createGain(); o.type="triangle"; o.frequency.setValueAtTime(190,t);
  o.frequency.exponentialRampToValueAtTime(120,t+.1); env(g.gain,t,.001,.11,.4*v); o.connect(g); g.connect(dst); o.start(t); o.stop(t+.12); }
const DRUM_DEFVEL=0.9;   // 鼓格默认力度
let _ohGain=null;        // 当前正在响的开镲增益，供闭镲/新开镲掐断
function chokeOpenHat(t){ if(_ohGain){ try{ _ohGain.gain.cancelScheduledValues(t); _ohGain.gain.linearRampToValueAtTime(0.0001,t+0.03); }catch(e){} _ohGain=null; } }
function hihat(t,v=1,open=false,dst){ dst=dst||busFor(open?"openhat":"hihat"); chokeOpenHat(t);   // 任何踩镲触发都掐断上一记开镲（模拟开合）
  const n=AC.createBufferSource(); n.buffer=noiseBuffer(open?.3:.06);
  const f=AC.createBiquadFilter(); f.type="highpass"; f.frequency.value=7000;
  const g=AC.createGain(); env(g.gain,t,.001,open?.25:.05,.35*v); n.connect(f); f.connect(g); g.connect(dst); n.start(t); n.stop(t+(open?.3:.06));
  if(open) _ohGain=g; }
function clap(t,v=1,dst){ dst=dst||busFor("clap"); const bp=AC.createBiquadFilter(); bp.type="bandpass"; bp.frequency.value=1100; bp.Q.value=1.2; bp.connect(dst);
  [0,.009,.018,.03].forEach((o,i,arr)=>{ const n=AC.createBufferSource(); n.buffer=noiseBuffer(.06); const ng=AC.createGain();
    env(ng.gain,t+o,.001,(i===arr.length-1?.14:.025),.45*v); n.connect(ng); ng.connect(bp); n.start(t+o); n.stop(t+o+.16); }); }
function ride(t,v=1,dst){ dst=dst||busFor("ride"); const n=AC.createBufferSource(); n.buffer=noiseBuffer(.5);
  const f=AC.createBiquadFilter(); f.type="highpass"; f.frequency.value=6000;
  const g=AC.createGain(); env(g.gain,t,.001,.45,.18*v); n.connect(f); f.connect(g); g.connect(dst); n.start(t); n.stop(t+.5);
  [5200,7300].forEach(fr=>{ const o=AC.createOscillator(); o.type="square"; o.frequency.value=fr; const og=AC.createGain();
    env(og.gain,t,.001,.15,.05*v); o.connect(og); og.connect(dst); o.start(t); o.stop(t+.16); }); }
function tom(t,v=1,dst){ dst=dst||busFor("tom"); const o=AC.createOscillator(),g=AC.createGain(); o.type="sine"; o.frequency.setValueAtTime(220,t);
  o.frequency.exponentialRampToValueAtTime(90,t+.2); env(g.gain,t,.001,.3,.7*v); o.connect(g); g.connect(dst); o.start(t); o.stop(t+.32); }
function crash(t,v=1,dst){ dst=dst||busFor("crash"); const n=AC.createBufferSource(); n.buffer=noiseBuffer(.8);
  const f=AC.createBiquadFilter(); f.type="highpass"; f.frequency.value=5000;
  const g=AC.createGain(); env(g.gain,t,.001,.8,.35*v); n.connect(f); f.connect(g); g.connect(dst); n.start(t); n.stop(t+.8); }
function rim(t,v=1,dst){ dst=dst||busFor("sidestick"); const o=AC.createOscillator(),g=AC.createGain(); o.type="square"; o.frequency.value=400;
  env(g.gain,t,.001,.05,.4*v); o.connect(g); g.connect(dst); o.start(t); o.stop(t+.06); }
// 鼓棒互敲：极短促、干、木质的高频 click
function sticks(t,v=1,dst){ dst=dst||busFor("sticks"); const n=AC.createBufferSource(); n.buffer=noiseBuffer(.03);
  const f=AC.createBiquadFilter(); f.type="bandpass"; f.frequency.value=2400; f.Q.value=1.4;
  const g=AC.createGain(); env(g.gain,t,.001,.03,.5*v); n.connect(f); f.connect(g); g.connect(dst); n.start(t); n.stop(t+.04);
  const o=AC.createOscillator(),og=AC.createGain(); o.type="triangle"; o.frequency.value=1800; env(og.gain,t,.001,.02,.15*v); o.connect(og); og.connect(dst); o.start(t); o.stop(t+.03); }

/* --- pitch helpers --- */
const CHROM=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
function noteToMidi(n){ const m=n.match(/^([A-G]#?)(-?\d)$/); return CHROM.indexOf(m[1])+(parseInt(m[2])+1)*12; }
function midiToNote(m){ return CHROM[((m%12)+12)%12]+(Math.floor(m/12)-1); }
function freq(note){ return 440*Math.pow(2,(noteToMidi(note)-69)/12); }
function rangeNotes(lo,hi){ const a=noteToMidi(lo),b=noteToMidi(hi),arr=[]; for(let m=b;m>=a;m--) arr.push(midiToNote(m)); return arr; }
/* 把整段音高(midi 数组)整体升/降八度，使其落入 [loM,hiM] 目标音域；
   优先找统一偏移 k 让整段完美落入，选 |k| 最小者；若段落本身比目标音域还宽，
   则选使“超出量”最小的偏移，仍越界的音再逐音夹回区间内。 */
function fitPassageToRange(midis, loM, hiM){
  if(!midis.length) return midis.slice();
  const min=Math.min(...midis), max=Math.max(...midis);
  if(min>=loM && max<=hiM) return midis.slice();   // 已在音域内，无需移动
  let bestK=0, bestCost=Infinity;
  for(let k=-6;k<=6;k++){
    let cost; const lo2=min+12*k, hi2=max+12*k;
    if(lo2>=loM && hi2<=hiM) cost=Math.abs(k);                    // 完美落入：优先最小偏移
    else { let out=0; for(const m of midis){ const v=m+12*k; if(v<loM) out+=loM-v; if(v>hiM) out+=v-hiM; } cost=1e6+out+Math.abs(k)*0.01; }
    if(cost<bestCost){ bestCost=cost; bestK=k; }
  }
  return midis.map(m=>{ let v=m+12*bestK; while(v<loM) v+=12; while(v>hiM) v-=12; return v; });
}

/* --- melodic voices --- */
function playTone(f,t,dur,voice,vel=1,trackId){
  // 目标节点：优先该轨自己的效果链（声像/滤波/混响），退回 master
  const dest=busFor(trackId||voice)||master;
  // 优先用真实乐器采样；采样未就绪时回退到下面的合成音色
  if(SAMPLE_MAP[voice]){
    ensureSoundfont(voice);   // 按需懒加载：首次用到该乐器时开始下载采样，未就绪先回退合成
    const midi=Math.round(69+12*Math.log2(f/440));
    if(playSample(voice,midi,t,dur,vel,dest)) return;
  }
  const g=AC.createGain(); g.connect(dest);
  if(voice==="bass"){
    const o=AC.createOscillator(); o.type="sawtooth"; o.frequency.value=f;
    const lp=AC.createBiquadFilter(); lp.type="lowpass"; lp.frequency.value=600; lp.Q.value=6;
    o.connect(lp); lp.connect(g); env(g.gain,t,.005,dur,.5*vel); o.start(t); o.stop(t+dur+.05);
  } else if(voice==="guitar"){
    const o=AC.createOscillator(); o.type="sawtooth"; o.frequency.value=f;
    const o2=AC.createOscillator(); o2.type="sawtooth"; o2.frequency.value=f; o2.detune.value=6;
    const pre=AC.createGain(); pre.gain.value=1.5;
    const ws=AC.createWaveShaper(); ws.curve=distCurve; ws.oversample="2x";
    const lp=AC.createBiquadFilter(); lp.type="lowpass"; lp.frequency.value=3200; lp.Q.value=2;
    o.connect(pre); o2.connect(pre); pre.connect(ws); ws.connect(lp); lp.connect(g);
    env(g.gain,t,.005,dur,.3*vel); o.start(t); o.stop(t+dur+.05); o2.start(t); o2.stop(t+dur+.05);
  } else if(voice==="trumpet"){
    const o=AC.createOscillator(); o.type="sawtooth"; o.frequency.value=f;
    const lfo=AC.createOscillator(); lfo.type="sine"; lfo.frequency.value=5.5;
    const lg=AC.createGain(); lg.gain.value=6; lfo.connect(lg); lg.connect(o.detune);
    const pre=AC.createGain(); pre.gain.value=1.4;
    const ws=AC.createWaveShaper(); ws.curve=distCurve; ws.oversample="2x";
    const lp=AC.createBiquadFilter(); lp.type="lowpass"; lp.Q.value=1.2;
    lp.frequency.setValueAtTime(700,t); lp.frequency.linearRampToValueAtTime(3200,t+.06);
    o.connect(pre); pre.connect(ws); ws.connect(lp); lp.connect(g);
    env(g.gain,t,.04,dur,.34*vel); o.start(t); lfo.start(t); o.stop(t+dur+.05); lfo.stop(t+dur+.05);
  } else if(voice==="sax"){
    const o=AC.createOscillator(); o.type="sawtooth"; o.frequency.value=f;
    const o2=AC.createOscillator(); o2.type="square"; o2.frequency.value=f;
    const og=AC.createGain(); og.gain.value=.5; o2.connect(og);
    const lfo=AC.createOscillator(); lfo.type="sine"; lfo.frequency.value=5;
    const lg=AC.createGain(); lg.gain.value=7; lfo.connect(lg); lg.connect(o.detune); lg.connect(o2.detune);
    const bp=AC.createBiquadFilter(); bp.type="bandpass"; bp.frequency.value=1400; bp.Q.value=1.4;
    const lp=AC.createBiquadFilter(); lp.type="lowpass"; lp.frequency.value=3000;
    o.connect(bp); og.connect(bp); bp.connect(lp); lp.connect(g);
    env(g.gain,t,.05,dur,.32*vel); o.start(t); o2.start(t); lfo.start(t);
    o.stop(t+dur+.05); o2.stop(t+dur+.05); lfo.stop(t+dur+.05);
  } else if(voice==="flute"){
    // 笛子回退合成：清亮正弦波 + 轻颤音 + 高频提亮
    const o=AC.createOscillator(); o.type="sine"; o.frequency.value=f;
    const lfo=AC.createOscillator(); lfo.type="sine"; lfo.frequency.value=4.2;
    const lg=AC.createGain(); lg.gain.value=3; lfo.connect(lg); lg.connect(o.detune);
    const hp=AC.createBiquadFilter(); hp.type="highpass"; hp.frequency.value=300;
    const bright=AC.createBiquadFilter(); bright.type="highshelf"; bright.frequency.value=6000; bright.gain.value=2;
    o.connect(hp); hp.connect(bright); bright.connect(g);
    env(g.gain,t,.03,dur,.4*vel); o.start(t); lfo.start(t); o.stop(t+dur+.05); lfo.stop(t+dur+.05);
  } else if(voice==="suona"){
    // 唢呐：明亮、尖锐、带冲劲的双簧片音色 —— 富谐波锯齿 + 过载 + 高频共鸣 + 强颤音
    const o=AC.createOscillator(); o.type="sawtooth"; o.frequency.value=f;
    const o2=AC.createOscillator(); o2.type="sawtooth"; o2.frequency.value=f; o2.detune.value=10;
    const lfo=AC.createOscillator(); lfo.type="sine"; lfo.frequency.value=6.5;
    const lg=AC.createGain(); lg.gain.value=10; lfo.connect(lg); lg.connect(o.detune); lg.connect(o2.detune);
    const pre=AC.createGain(); pre.gain.value=2.2;
    const ws=AC.createWaveShaper(); ws.curve=distCurve; ws.oversample="2x";
    const bp=AC.createBiquadFilter(); bp.type="bandpass"; bp.frequency.value=2600; bp.Q.value=2.2; // 高频共鸣峰，很“亮”
    const hp=AC.createBiquadFilter(); hp.type="highpass"; hp.frequency.value=500;
    o.connect(pre); o2.connect(pre); pre.connect(ws); ws.connect(bp); bp.connect(hp); hp.connect(g);
    env(g.gain,t,.02,dur,.34*vel); o.start(t); o2.start(t); lfo.start(t);
    o.stop(t+dur+.05); o2.stop(t+dur+.05); lfo.stop(t+dur+.05);
  } else if(voice==="violin"){
    // 小提琴回退合成：弓弦锯齿 + 微失谐 + 柔颤音 + 缓起弓，低通取暖
    const o=AC.createOscillator(); o.type="sawtooth"; o.frequency.value=f;
    const o2=AC.createOscillator(); o2.type="sawtooth"; o2.frequency.value=f; o2.detune.value=5;
    const lfo=AC.createOscillator(); lfo.type="sine"; lfo.frequency.value=5.5;
    const lg=AC.createGain(); lg.gain.value=4; lfo.connect(lg); lg.connect(o.detune); lg.connect(o2.detune);
    const lp=AC.createBiquadFilter(); lp.type="lowpass"; lp.frequency.value=3600; lp.Q.value=.8;
    o.connect(lp); o2.connect(lp); lp.connect(g);
    env(g.gain,t,.06,dur,.3*vel); o.start(t); o2.start(t); lfo.start(t);
    o.stop(t+dur+.05); o2.stop(t+dur+.05); lfo.stop(t+dur+.05);
  } else if(voice==="erhu"){
    // 二胡回退合成：弓弦锯齿 + 较深揉弦颤音 + 鼻音双共振峰 + 去闷高通，表现力更强
    const o=AC.createOscillator(); o.type="sawtooth"; o.frequency.value=f;
    const lfo=AC.createOscillator(); lfo.type="sine"; lfo.frequency.value=5.2;
    const lg=AC.createGain(); lg.gain.setValueAtTime(0,t); lg.gain.linearRampToValueAtTime(14,t+Math.min(0.28,dur*0.6)); lfo.connect(lg); lg.connect(o.detune);
    const nasal=AC.createBiquadFilter(); nasal.type="peaking"; nasal.frequency.value=1200; nasal.Q.value=2.2; nasal.gain.value=7;
    const hp=AC.createBiquadFilter(); hp.type="highpass"; hp.frequency.value=290;
    const lp=AC.createBiquadFilter(); lp.type="lowpass"; lp.frequency.value=3400;
    o.connect(nasal); nasal.connect(hp); hp.connect(lp); lp.connect(g);
    env(g.gain,t,.05,dur,.32*vel); o.start(t); lfo.start(t); o.stop(t+dur+.05); lfo.stop(t+dur+.05);
  } else if(voice==="pipa"){
    // 琵琶回退合成：明亮拨弦锯齿，低通从亮到暗快速衰减，模拟弹拨颗粒感（采样未载时用）
    const o=AC.createOscillator(); o.type="sawtooth"; o.frequency.value=f;
    const lp=AC.createBiquadFilter(); lp.type="lowpass"; lp.Q.value=1;
    lp.frequency.setValueAtTime(5200,t); lp.frequency.exponentialRampToValueAtTime(1600,t+Math.min(Math.max(dur,.06),.5));
    o.connect(lp); lp.connect(g);
    env(g.gain,t,.002,dur,.4*vel); o.start(t); o.stop(t+dur+.05);
  } else { // fallback: simple synth
    const o=AC.createOscillator(); o.type="triangle"; o.frequency.value=f;
    o.connect(g); env(g.gain,t,.005,dur,.4*vel); o.start(t); o.stop(t+dur+.05);
  }
}
