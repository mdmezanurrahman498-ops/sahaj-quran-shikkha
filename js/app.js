"use strict";
/* সহজ কুরআন শিক্ষা — reader + admin.
   Arabic recordings live in Supabase (bucket quran-audio, table quran_audio).
   Bangla narration mp3s are local files under audio/. */
const SUPABASE_URL = "https://kmdklukqnzshjgdqkdrb.supabase.co";
const SUPABASE_KEY = "sb_publishable_9HYfpud0LoKdY7MmfdT9Gg__fsMGLMB";
const BN = "০১২৩৪৫৬৭৮৯";
const bnNum = n => String(n).split("").map(d => BN[+d] ?? d).join("");
const $ = (s, r=document) => r.querySelector(s);
const app = $("#app");

/* ---------- audio key resolution ---------- */
const WAQF = /[ۖ-ۜ۝]/g, DIACR = /[ً-ٰٟۖ-ۜ۟-۪ۤۧۨ-ۭ]/g;
const norm = s => s.replace(/ـ/g,"").replace(/ٱ/g,"ا").replace(WAQF,"")
                   .replace(/\s+/g," ").trim().replace(/^[।.,;:!?()[\]{}«»"']+|[।.,;:!?()[\]{}«»"']+$/g,"");
const loose = s => norm(s.replace(DIACR,""));
const normIdx = {}, looseIdx = {};
for (const [k,v] of Object.entries(window.AUDIO_MAP)) {
  if (!(norm(k) in normIdx)) normIdx[norm(k)] = v;
  if (!(loose(k) in looseIdx)) looseIdx[loose(k)] = v;
}
function resolveKey(text){
  const t = (text||"").trim();
  return window.AUDIO_MAP[t] || normIdx[norm(t)] || looseIdx[loose(t)] || null;
}

/* ---------- recorded-audio mapping (reader) ----------
   recorded[key] = {p: file_path, v: version}. The list is remembered on
   the device, so recordings already heard keep playing offline (the
   service worker caches the audio file itself on first play). The
   version comes from updated_at, so a re-recording is a fresh URL. */
let recorded = {};
let recordedLoaded = false;
try{ recorded = JSON.parse(localStorage.getItem("sqk-recorded") || "{}") || {}; }catch(e){ recorded = {}; }
function saveRecordedCache(){
  try{ localStorage.setItem("sqk-recorded", JSON.stringify(recorded)); }catch(e){}
}
async function loadRecorded(){
  try{
    const r = await fetch(`${SUPABASE_URL}/rest/v1/quran_audio?select=audio_key,file_path,updated_at`,
      {headers:{apikey:SUPABASE_KEY, Authorization:`Bearer ${SUPABASE_KEY}`}});
    if (r.ok){
      recorded = {};
      for (const row of await r.json())
        recorded[row.audio_key] = {p: row.file_path,
          v: row.updated_at ? Date.parse(row.updated_at) || row.updated_at : "1"};
      saveRecordedCache();
    }
  }catch(e){ /* offline: keep the remembered list from last time */ }
  recordedLoaded = true;
}
const publicUrl = path => `${SUPABASE_URL}/storage/v1/object/public/quran-audio/${path}`;
/* পুরোনো .webm রেকর্ডিং আইফোনের Safari-তে বাজে না — সেগুলোর mp3 কপি সাইটে রাখা */
const WEBM_MP3 = {"ar-1107":1,"ar-1109":1,"ar-1110":1};
const recordedUrl = key => (recorded[key].p.endsWith(".webm") && WEBM_MP3[key])
  ? `audio/recorded/${key}.mp3?v=` + recorded[key].v
  : publicUrl(recorded[key].p) + "?v=" + recorded[key].v;

/* ---------- single audio player ---------- */
const player = new Audio();
let playingBtn = null;
let playGen = 0;   /* পরপর বাজানো থামাতে প্রজন্ম গণনা */
function stopAudio(){
  playGen++;
  player.pause(); player.removeAttribute("src");
  player.onended = null; player.onerror = null;
  if (playingBtn){ playingBtn.classList.remove("playing"); playingBtn.textContent = playingBtn.dataset.label; playingBtn = null; }
}
function startBtn(btn){
  playingBtn = btn; btn.classList.add("playing");
  btn.innerHTML = '<span class="eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span> থামান';
}
function playUrl(url, btn){
  if (playingBtn === btn){ stopAudio(); return; }
  stopAudio();
  const gen = playGen;
  player.src = url;
  startBtn(btn);
  const fail = () => { if (gen === playGen && playingBtn === btn){ stopAudio();
    toast("অডিওটি চালানো যাচ্ছে না, একটু পরে আবার চেষ্টা করুন।"); } };
  player.onerror = fail;
  const p = player.play();
  if (p && p.catch) p.catch(e => { if (e && e.name !== "AbortError") fail(); });
  player.onended = () => { if (gen === playGen) stopAudio(); };
}
/* হরফের দল (যেমন ভারী হরফ খ ص ض…) আলাদা করে রেকর্ড করতে হয় না —
   একটা একটা হরফের রেকর্ডিং পরপর বাজে। */
function playSequence(urls, btn){
  if (playingBtn === btn){ stopAudio(); return; }
  stopAudio();
  const gen = playGen;
  startBtn(btn);
  let i = 0;
  const next = () => {
    if (gen !== playGen || playingBtn !== btn) return;
    if (i >= urls.length){ stopAudio(); return; }
    player.src = urls[i++];
    player.onended = () => setTimeout(next, 180);
    player.onerror = () => setTimeout(next, 180);
    const p = player.play();
    if (p && p.catch) p.catch(e => {
      if (gen === playGen && e && e.name !== "AbortError") setTimeout(next, 180);
    });
  };
  next();
}

/* Pronounceable Arabic gets a visible gold listen button.
   Recorded -> plays her voice. Not yet recorded -> subtle button, tap says শীঘ্রই আসছে.
   শুধু চোখে দেখার জিনিসে (হরফের রূপ بـ ـبـ, হরকত/ওয়াকফের চিহ্ন,
   যুক্ত না-হওয়া বোঝানোর সাজানো হরফ) কোনো বাটন নয় — সেগুলো উচ্চারণের নয়। */
const VISUAL_ONLY = new Set(["أ","إ","ة","ى","بْ","مْ","نْ","قف","لا","َحْمٰنُ"]);
const AR_LETTER = /[\u0621-\u063A\u0641-\u064A\u066E-\u06D3]/;
const baseLetters = t => [...t].filter(c => AR_LETTER.test(c));
function isVisualOnly(text, chapterNo){
  const t = (text || "").trim();
  if (!t || VISUAL_ONLY.has(t)) return true;
  if (/^[\u064B-\u065F\u0670]/.test(t)) return true;      /* হরকত দিয়ে শুরু — শব্দের টুকরো */
  if (!baseLetters(t).length) return true;                  /* শুধু চিহ্ন (َ ِ ُ ً ْ ّ ۖ ۞ ـ …) */
  if (t.includes("ـ")){                                     /* হরফের রূপ: بـ ـبـ ـب */
    const toks = t.split(/\s+/);
    if (toks.every(tok => baseLetters(tok.replace(/ـ/g, "")).length <= 1)) return true;
  }
  if (chapterNo === 10 && baseLetters(t).length === 1 && t.length === 1)
    return true;                                            /* ওয়াকফের চিহ্ন হিসেবে একক হরফ (م ط ج ز ص ق) */
  return false;
}
/* দল হিসেবে সাজানো একক হরফ/ধ্বনি (خ ص ض… / بَ بِ بُ / ي ن م و) —
   প্রতিটির আলাদা রেকর্ডিং থাকলে পরপর বাজবে, দল আলাদা রেকর্ড নয়। */
function sequenceKeys(text){
  const toks = (text || "").trim().split(/\s+/);
  if (toks.length < 2) return null;
  if (!toks.every(tok => baseLetters(tok).length === 1 && !tok.includes("ـ"))) return null;
  const keys = toks.map(tok => resolveKey(tok));
  return keys.every(Boolean) ? keys : null;
}
function toast(text){
  let t = $("#toast");
  if (!t){ t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
  t.textContent = text; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2600);
}
function decorateArabic(root, chapterNo){
  /* অনুশীলন/যাচাই/কুইজের আরবিতে শোনার বাটন নয় — পাঠক নিজে চর্চা করবেন (সুমাইয়ার নিয়ম) */
  const heads=[...root.querySelectorAll("h2,h3")];
  const ansMarks=[...root.querySelectorAll("p")].filter(p=>p.textContent.includes("উত্তর মিলিয়ে দেখুন"));
  const isAnswer = span => ansMarks.some(m=>{
    if(!(m.compareDocumentPosition(span)&Node.DOCUMENT_POSITION_FOLLOWING)) return false;
    const nextHead=heads.find(h=>m.compareDocumentPosition(h)&Node.DOCUMENT_POSITION_FOLLOWING);
    return !nextHead || (span.compareDocumentPosition(nextHead)&Node.DOCUMENT_POSITION_FOLLOWING);
  });
  const isPractice = span => {
    if (isAnswer(span)) return false; /* উত্তর যাচাইয়ের জায়গায় শুনতে পারবেন */
    if (chapterNo === 14) return true;
    let last="";
    for (const h of heads){ if (h.compareDocumentPosition(span) & Node.DOCUMENT_POSITION_FOLLOWING) last=h.textContent; else break; }
    return /অনুশীলন|যাচাই|মূল্যায়ন|নিজে চেষ্টা/.test(last);
  };
  /* ব্যাখ্যার ভেতরে উল্লেখ করা আরবিতে শোনার বাটন নয় (সুমাইয়ার নিয়ম
     ২০২৬-১২-১৫): যেখানে নিয়ম বোঝানো হচ্ছে, হরফ/শব্দ চেনানো হচ্ছে না,
     সেখানে বাক্যের মাঝে গোল্ড বাটন লেখা এলোমেলো করে। বাটন থাকবে
     শেখানোর জায়গায় — হরফ/শব্দের কার্ড, উদাহরণের সারি, তালিকার
     উদাহরণ, সূরা/দোয়া/নামাজ, উত্তর যাচাই। */
  /* অধ্যায় ১০-এর তালিকার এই পাঁচটি উদাহরণ (সাকতাহর তিনটি জায়গাসহ)
     শেখারই জিনিস — তালিকার লেবেল লম্বা বা দ্বিতীয় উল্লেখ হলেও
     এগুলোতে শুনুন বাটন থাকবে, এডমিনেও রেকর্ডের ঘর আছে। */
  const LIST_EXAMPLE_KEYS = new Set(["ar-1025","ar-1026","ar-1027","ar-1028","ar-1081"]);
  const isExplanatory = span => {
    if (isAnswer(span)) return false;
    if (LIST_EXAMPLE_KEYS.has(resolveKey(span.dataset.ar))) return false;
    if (span.closest("h2,h3")) return true;          /* শিরোনামে উল্লেখ */
    const p = span.closest("p");
    if (p && p.classList.contains("meaning")) return true; /* ব্যাখ্যার অনুচ্ছেদ */
    const listCard = span.closest(".list-card");
    if (listCard){
      /* তালিকার উদাহরণে প্রথম আরবিটাই শেখার জিনিস; পরে ব্যাখ্যার
         ভেতরে আবার উল্লেখ হলে বাটন নয়। সারসংক্ষেপের লাইনে
         (বাংলা বাক্যের মাঝে হরফ) কোনোটাতেই নয়। */
      const body = listCard.querySelector(".mini-body") || listCard;
      const first = body.querySelector(".ar");
      if (span !== first) return true;
      const txt = body.textContent;
      const prefix = txt.slice(0, txt.indexOf(first.textContent))
                        .replace(/\*/g, "").trim();
      return prefix.length > 14;
    }
    if (span.closest(".surah,.ar-line,.item-card"))
      return false;                                   /* শেখানোর কার্ড */
    if (!p || chapterNo >= 11) return false;          /* সূরা/দোয়া/নামাজের কার্ডসহ */
    /* অধ্যায় ২–১০-এ dua-card শুধু কার্ড-আকারের অনুচ্ছেদ, দোয়া নয় —
       সেখানে নিচের অনুচ্ছেদের নিয়মই চলবে। */
    /* বিষয়-কার্ডের সাধারণ অনুচ্ছেদ: পূর্ণ বাংলা বাক্য (।) থাকলে
       সেটা ব্যাখ্যা; বাক্যহীন সারি (بَ বা — بِ বি — بُ বু) উদাহরণ। */
    if (p.textContent.includes("।")) return true;
    const first = p.querySelector(".ar");
    const txt = p.textContent;
    const prefix = txt.slice(0, txt.indexOf(first.textContent))
                      .replace(/\*/g, "").trim();
    return prefix.length > 2;                         /* "…পরে হা (ح):" জাতীয় লেবেল */
  };
  root.querySelectorAll(".ar").forEach(span => {
    if (isPractice(span)) return;
    if (isVisualOnly(span.dataset.ar, chapterNo)) return;
    if (isExplanatory(span)) return;
    const key = resolveKey(span.dataset.ar);
    const seq = sequenceKeys(span.dataset.ar);
    const inLine = span.closest(".ar-line");
    const inSurah = span.closest(".surah-arabic");
    const b = document.createElement("button");
    b.className = "listen-btn" + (inLine ? "" : " small") + (inSurah ? " ayah-listen" : "");
    /* সূরার মুসহাফ-ধাঁচের আরবি পাঠে বাটন ছোট্ট ▶ চিহ্ন হিসেবে আয়াতের
       শেষে বসে, যাতে আরবি লেখার ধারাবাহিকতা না ভাঙে; আয়াতে চাপ
       দিলেও একই রেকর্ডিং বাজে। */
    b.dataset.label = inSurah ? "▶" : "▶ শুনুন"; b.textContent = b.dataset.label;
    if (inSurah){ b.title = "এই আয়াত শুনুন"; b.setAttribute("aria-label", "এই আয়াত শুনুন");
      span.style.cursor = "pointer"; span.title = "এই আয়াত শুনুন";
      span.onclick = () => b.click(); }
    if (key && recorded[key]){
      /* দলের নিজের রেকর্ডিং থাকলে (আগে করা) সেটাই বাজবে */
      b.onclick = () => playUrl(recordedUrl(key), b);
      span.style.cursor = "pointer";
      span.onclick = () => b.click();
    } else if (seq && seq.every(k => recorded[k])){
      b.onclick = () => playSequence(seq.map(k => recordedUrl(k)), b);
      span.style.cursor = "pointer";
      span.onclick = () => b.click();
    } else {
      b.classList.add("pending");
      b.title = "শীঘ্রই আসছে";
      b.onclick = () => toast("শীঘ্রই আসছে — এই উচ্চারণটি এখনো রেকর্ড করা হয়নি।");
    }
    span.after(b);
  });
}

/* পুরো সূরা একসঙ্গে শোনার বাটন — প্রতিটি সূরার প্যানেলে (অধ্যায় ১১) */
const WHOLE_SURAH_KEYS = {
  "সূরা ফাতিহা":"ar-1163", "সূরা ফীল":"ar-1001", "সূরা কুরাইশ":"ar-1179",
  "সূরা মাউন":"ar-1187", "সূরা কাউসার":"ar-1062", "সূরা কাফিরুন":"ar-1193",
  "সূরা নাসর":"ar-1194", "সূরা লাহাব":"ar-1200", "সূরা ইখলাস":"ar-1009",
  "সূরা ফালাক":"ar-1164", "সূরা নাস":"ar-1165"
};
function decorateWholeSurahs(root){
  root.querySelectorAll(".surah").forEach(panel => {
    const band = panel.querySelector(".surah-band");
    const key = band && WHOLE_SURAH_KEYS[band.textContent.trim()];
    if (!key || panel.querySelector(".whole-surah-btn")) return;
    const wrap = document.createElement("div");
    wrap.className = "whole-surah-row";
    const b = document.createElement("button");
    b.className = "listen-btn whole-surah-btn";
    b.dataset.key = key;
    b.dataset.label = "▶ পুরো সূরা শুনুন"; b.textContent = b.dataset.label;
    if (recorded[key]){
      b.onclick = () => playUrl(recordedUrl(key), b);
    } else {
      b.classList.add("pending");
      b.title = "শীঘ্রই আসছে";
      b.onclick = () => toast("শীঘ্রই আসছে — এই উচ্চারণটি এখনো রেকর্ড করা হয়নি।");
    }
    wrap.appendChild(b);
    band.after(wrap);
  });
}

/* ---------- cover ---------- */
const cover = $("#cover");
/* floating golden light particles on the cover */
(function(){
  const box = $("#particles"); if (!box) return;
  for (let i = 0; i < 12; i++){
    const p = document.createElement("i");
    const s = 3 + Math.random() * 7;
    p.style.width = p.style.height = s + "px";
    p.style.left = (Math.random() * 100) + "%";
    p.style.animationDuration = (7 + Math.random() * 9) + "s";
    p.style.animationDelay = (-Math.random() * 12) + "s";
    box.appendChild(p);
  }
})();
/* gentle button ripple */
document.addEventListener("pointerdown", e => {
  const b = e.target.closest(".gold-btn,.listen-btn,.next-lesson,.primary-btn");
  if (!b) return;
  const r = b.getBoundingClientRect(), rip = document.createElement("span");
  rip.className = "ripple";
  rip.style.width = rip.style.height = Math.max(r.width, r.height) + "px";
  rip.style.left = (e.clientX - r.left) + "px";
  rip.style.top = (e.clientY - r.top) + "px";
  b.appendChild(rip); setTimeout(() => rip.remove(), 600);
});
function openSite(){
  $("#topbar").hidden = false; app.hidden = false; $("#site-footer").hidden = false;
  route();
}
$("#open-book").onclick = () => {
  if (cover.classList.contains("opening")) return;
  cover.classList.add("opening");
  setTimeout(() => { cover.classList.add("gone"); openSite(); window.scrollTo(0,0);
    setTimeout(()=>cover.remove(), 700); }, 1020);
};

/* ---------- font size ---------- */
let fs = +(localStorage.getItem("sqk-fs") || 18);
const applyFs = () => { document.documentElement.style.setProperty("--fs", fs + "px"); localStorage.setItem("sqk-fs", fs); };
applyFs();
$("#font-inc").onclick = () => { fs = Math.min(24, fs + 1); applyFs(); };
$("#font-dec").onclick = () => { fs = Math.max(15, fs - 1); applyFs(); };

/* ---------- read marks ---------- */
const readSet = () => new Set(JSON.parse(localStorage.getItem("sqk-read") || "[]"));
function toggleRead(n){
  const s = readSet(); s.has(n) ? s.delete(n) : s.add(n);
  localStorage.setItem("sqk-read", JSON.stringify([...s])); return s.has(n);
}

/* ---------- views ---------- */
/* harmonious jewel-tone pairs — every chapter its own colour */
const COLORS = [["#0b5a43","#073d2c","#e8f4ee"],   /* ১ সবুজ */
                ["#0e6b6b","#084a4a","#e4f3f2"],   /* ২ টিল */
                ["#1d3a6e","#12264a","#e9eef9"],   /* ৩ নেভি */
                ["#353b8f","#23265f","#ebecfa"],   /* ৪ ইনডিগো */
                ["#5b2a86","#3d1c5c","#f2eaf9"],   /* ৫ বেগুনি */
                ["#7a1f2b","#54121d","#f9eaec"],   /* ৬ মেরুন */
                ["#a62b5e","#721c40","#fceaf2"],   /* ৭ গোলাপি */
                ["#96690a","#664705","#fbf2dc"],   /* ৮ সোনালি-অ্যাম্বার */
                ["#5c6b1e","#3f4a12","#f1f4e0"],   /* ৯ জলপাই */
                ["#0a7d8c","#075662","#e3f4f6"],   /* ১০ ফিরোজা */
                ["#6d1f5c","#4a143d","#f7e8f3"],   /* ১১ প্লাম */
                ["#a34a1c","#6f3010","#faeee5"],   /* ১২ মরচে-কমলা */
                ["#3d5a80","#293d57","#eaf0f7"],   /* ১৩ স্লেট-নীল */
                ["#12805c","#0b573e","#e6f5ec"]];  /* ১৪ পান্না */

function homeView(){
  app.style.removeProperty("--accent"); app.style.removeProperty("--accent2");
  const read = readSet();
  app.innerHTML = `
    <section class="intro"><img src="images/logo.svg" alt="" class="hero-logo" aria-hidden="true"><span class="hero-orb orb2" aria-hidden="true">✦</span><span class="hero-ring" aria-hidden="true"></span>
      <h1 class="sr-only">সহজ কুরআন শিক্ষা — দোয়া ও নামাজসহ</h1>
      <h2>এই বইয়ে যা যা শিখতে পারবেন</h2>
      <p>একদম হরফ চেনা থেকে শুরু করে যবর-যের-পেশ, তানউইন, জযম, তাশদীদ, মাদ আর তাজবিদের নিয়ম ধরে ধাপে ধাপে আরবি রিডিং পড়তে শেখা — তারপর ১১টি ছোট সূরা (ফাতিহা ও ফীল থেকে নাস), প্রতিদিনের মাসনুন দোয়া ও দরুদ, আর অজুসহ পুরো নামাজ শিক্ষা।</p>
      <p>আরবি লেখার পাশে শোনার বাটন থাকলে চাপ দিলেই শুদ্ধ উচ্চারণ শুনতে পাবেন। প্রতিটি অধ্যায়ের শেষে ছোট্ট খেলা আর কুইজ আছে — খেলতে খেলতে শেখা যাবে, নিজেকে যাচাইও করা যাবে।</p>
      <div class="listen-row"><button class="listen-btn" id="intro-listen">▶ পরিচিতি শুনুন</button></div>
    </section>
    <div id="install-slot"></div>
    <input class="search-box" id="search" type="search" placeholder="বইতে খুঁজুন — যেমন: তাশদীদ, অজু, ঘুমাতে যাওয়ার দোয়া">
    <div class="search-results" id="search-results"></div>
    <div class="cards">
      ${window.CHAPTERS.map((c,idx) => `
        <a class="card" href="#/chapter/${c.num}" style="--c:${COLORS[(c.num-1)%COLORS.length][0]};--c2:${COLORS[(c.num-1)%COLORS.length][1]};--tint:${COLORS[(c.num-1)%COLORS.length][2]};animation-delay:${(idx*0.04).toFixed(2)}s">
          <span class="num-ring"><span class="ring ring-out" aria-hidden="true"></span><span class="ring ring-in" aria-hidden="true"></span><span class="num-inner">${c.numBn}</span></span>
          <span class="card-title">${c.title}</span>
          ${read.has(c.num) ? '<span class="done" title="পড়া হয়েছে">✓</span>' : ""}
        </a>`).join("")}
    </div>`;
  /* very slight 3D tilt on chapter cards — fine-pointer hover only,
     never on touch, never while pressed (reading must stay easy) */
  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches){
    app.querySelectorAll(".card").forEach(card => {
      const tilt = e => {
        if (e.pointerType === "touch" || e.buttons) return;
        const r = card.getBoundingClientRect();
        const x = ((e.clientX - r.left) / r.width) * 100;
        const y = ((e.clientY - r.top) / r.height) * 100;
        card.style.transform =
          `perspective(1000px) rotateX(${((50-y)/50*3).toFixed(2)}deg) rotateY(${((x-50)/50*3).toFixed(2)}deg) translateY(-3px)`;
        card.classList.add("tilting");
      };
      const untilt = () => { card.style.transform = ""; card.classList.remove("tilting"); };
      card.addEventListener("pointermove", tilt);
      card.addEventListener("pointerdown", untilt);
      card.addEventListener("pointerleave", untilt);
      card.addEventListener("pointerup", untilt);
      card.addEventListener("pointercancel", untilt);
    });
  }
  const ib = $("#intro-listen"); ib.dataset.label = "▶ পরিচিতি শুনুন";
  ib.onclick = () => playUrl("audio/intro.mp3", ib);
  renderInstallCard();
  const input = $("#search"), out = $("#search-results");
  input.oninput = () => {
    const q = input.value.trim();
    if (q.length < 2){ out.innerHTML = ""; return; }
    const hits = [];
    for (const c of window.CHAPTERS){
      const idx = c.text.indexOf(q);
      if (idx >= 0) hits.push({c, snip: c.text.slice(Math.max(0,idx-40), idx+80).replace(/\n/g," ")});
    }
    out.innerHTML = hits.length
      ? hits.map(h => `<a href="#/chapter/${h.c.num}"><span class="sr-ch">অধ্যায় ${h.c.numBn}: ${h.c.title}</span><br>…${h.snip}…</a>`).join("")
      : `<a>কিছু পাওয়া যায়নি। অন্য শব্দ দিয়ে চেষ্টা করুন।</a>`;
  };
}

/* ---------- topic / item cards inside chapters ----------
   Every topic (h2/h3 section) becomes a soft topic card; items inside
   (table rows, list items, duas, steps, waqts, practice lines) become
   small 3D mini-cards. Content nodes are moved, never rewritten, so
   Arabic spans (and their listen buttons) stay exactly as they were. */
function mkEl(tag, cls){
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}
let cardSeq = 0;
function stagger(e){
  e.style.animationDelay = ((cardSeq++ % 8) * 0.03).toFixed(3) + "s";
  return e;
}

/* table -> mini-card grid (one card per row) */
function tableToCards(wrap){
  const table = wrap.querySelector("table");
  if (!table) return wrap;
  const heads = [...table.querySelectorAll("thead th")].map(th => th.textContent.trim());
  const rows = [...table.querySelectorAll("tbody tr")];
  const paired = heads.length === 4 && heads[0] === heads[2] && heads[1] === heads[3];
  const grid = mkEl("div", "mini-grid" + (heads.length >= 4 && !paired ? " wide" : ""));
  rows.forEach(tr => {
    const cells = [...tr.children];
    const card = stagger(mkEl("div", "mini-card item-card"));
    const addCell = (td, head, into) => {
      const hasAr = td.querySelector(".ar");
      const line = mkEl("div", hasAr ? "mini-ar" : "mini-line");
      if (!hasAr && head && heads.length > 2){
        const lab = mkEl("span", "mini-label"); lab.textContent = head;
        line.appendChild(lab);
      }
      while (td.firstChild) line.appendChild(td.firstChild);
      into.appendChild(line);
    };
    if (paired){
      for (let i = 0; i < cells.length; i += 2){
        const pair = mkEl("div", "mini-pair");
        addCell(cells[i], heads[i], pair);
        if (cells[i+1]) addCell(cells[i+1], heads[i+1], pair);
        card.appendChild(pair);
      }
    } else {
      cells.forEach((td, i) => addCell(td, heads[i], card));
    }
    grid.appendChild(card);
  });
  return grid;
}

/* ul/ol -> mini-card grid (one card per item) */
function listToCards(list){
  const ordered = list.tagName === "OL";
  const grid = mkEl("div", "mini-grid list-grid");
  [...list.children].forEach((li, i) => {
    const card = stagger(mkEl("div", "mini-card item-card list-card"));
    if (ordered){
      const badge = mkEl("span", "step-badge"); badge.textContent = bnNum(i + 1);
      card.appendChild(badge);
    }
    const body = mkEl("div", "mini-body");
    while (li.firstChild) body.appendChild(li.firstChild);
    card.appendChild(body);
    grid.appendChild(card);
  });
  return grid;
}

/* "শিরোনাম — আরবি অর্থ: …" paragraph -> dua/item card with heading */
function duaCard(p, extraCls){
  const card = stagger(mkEl("div", "mini-card dua-card" + (extraCls ? " " + extraCls : "")));
  const first = p.firstChild;
  if (first && first.nodeType === 3){
    const m = first.textContent.match(/^([^—।]{2,62})—\s*/);
    if (m && m[1].trim().length > 4 && p.querySelector(".ar")){
      const h = mkEl("h4", "mini-title"); h.textContent = m[1].trim();
      card.appendChild(h);
      first.textContent = first.textContent.slice(m[0].length);
      if (!first.textContent.trim()) first.remove();
    }
  }
  card.appendChild(p);
  return card;
}
const isDuaLike = p => {
  if (!p.querySelector || !p.querySelector(".ar")) return false;
  const first = p.firstChild;
  return !!(first && first.nodeType === 3 && /^[^—।]{2,62}—/.test(first.textContent));
};

/* split a paragraph holding several duas into one card per dua (ch. 12) */
function splitDuaCards(p){
  const segments = [];
  let seg = mkEl("p");
  const flush = () => { if (seg.textContent.trim() || seg.querySelector(".ar")) segments.push(seg); seg = mkEl("p"); };
  [...p.childNodes].forEach((node, idx, all) => {
    if (node.nodeType === 3 && seg.querySelector(".ar")){
      const next = all[idx + 1];
      const m = node.textContent.match(/^(.*।\s*)([^।—]{2,62}—\s*)$/);
      if (m && next && next.classList && next.classList.contains("ar")){
        seg.appendChild(document.createTextNode(m[1]));
        flush();
        seg.appendChild(document.createTextNode(m[2]));
        return;
      }
    }
    seg.appendChild(node);
  });
  flush();
  return segments.map(s => duaCard(s));
}

/* long step paragraph -> numbered step mini-cards (wudu, ch. 13) */
function sentenceStepCards(p){
  const text = p.textContent.trim();
  const parts = text.split(/(?<=।)\s+/).map(s => s.trim()).filter(Boolean);
  const grid = mkEl("div", "mini-grid list-grid");
  parts.forEach((s, i) => {
    const card = stagger(mkEl("div", "mini-card item-card list-card step-card"));
    const badge = mkEl("span", "step-badge"); badge.textContent = bnNum(i + 1);
    const body = mkEl("div", "mini-body"); body.textContent = s;
    card.append(badge, body);
    grid.appendChild(card);
  });
  return grid;
}

/* "ফজরে …। যোহরে …।" paragraph -> one card per waqt with rakat chips */
const WAQTS = [["ফজরে","ফজর"],["যোহরে","যোহর"],["আসরে","আসর"],["মাগরিবে","মাগরিব"],["এশায়","এশা"]];
function waqtCards(p){
  const grid = mkEl("div", "mini-grid waqt-grid");
  p.textContent.split(/(?<=।)\s+/).map(s => s.trim()).filter(Boolean).forEach(sent => {
    const w = WAQTS.find(([k]) => sent.startsWith(k));
    if (!w) return;
    const card = stagger(mkEl("div", "mini-card waqt-card"));
    const h = mkEl("h4", "waqt-name"); h.textContent = w[1];
    card.appendChild(h);
    const chips = mkEl("div", "rakat-chips");
    sent.slice(w[0].length).replace(/।$/, "").split(",")
      .map(s => s.trim()).filter(Boolean).forEach(part => {
        part.split(/\s+ও\s+/).map(s => s.trim()).filter(Boolean).forEach(r => {
          const chip = mkEl("span", "rakat-chip"); chip.textContent = r;
          chips.appendChild(chip);
        });
      });
    card.appendChild(chips);
    grid.appendChild(card);
  });
  return grid;
}

/* transform the node list inside one topic/subtopic card */
function fillCardBody(body, nodes, ctx){
  let i = 0;
  while (i < nodes.length){
    const node = nodes[i];
    if (node.nodeType !== 1){ i++; continue; }
    if (node.tagName === "H3"){
      const sub = stagger(mkEl("section", "sub-card"));
      node.classList.add("sub-title");
      sub.appendChild(node);
      const inner = [];
      i++;
      while (i < nodes.length && !(nodes[i].nodeType === 1 && nodes[i].tagName === "H3"))
        inner.push(nodes[i++]);
      fillCardBody(sub, inner, ctx);
      body.appendChild(sub);
      continue;
    }
    if (node.classList.contains("tbl-wrap")){ body.appendChild(tableToCards(node)); i++; continue; }
    if (node.tagName === "UL" || node.tagName === "OL"){ body.appendChild(listToCards(node)); i++; continue; }
    if (node.classList.contains("surah")){ body.appendChild(node); i++; continue; }
    if (node.tagName === "P" && node.classList.contains("ar-line")){
      const card = stagger(mkEl("div", "mini-card practice-card"));
      card.appendChild(node); i++;
      if (i < nodes.length && nodes[i].nodeType === 1 && nodes[i].classList.contains("meaning")){
        card.appendChild(nodes[i]); i++;
      }
      body.appendChild(card);
      continue;
    }
    if (node.tagName === "P" && ctx.chapter === 13 && ctx.title === "কোন ওয়াক্তে কয় রাকাত"
        && WAQTS.some(([k]) => node.textContent.trim().startsWith(k))){
      body.appendChild(waqtCards(node)); i++; continue;
    }
    if (node.tagName === "P" && ctx.chapter === 13 && ctx.title === "অজু"
        && !node.querySelector(".ar") && node.textContent.length > 160){
      body.appendChild(sentenceStepCards(node)); i++; continue;
    }
    if (node.tagName === "P" && ctx.chapter === 13 && ctx.title === "নামাজের ধাপ"){
      const card = stagger(mkEl("div", "mini-card step-card"));
      const badge = mkEl("span", "step-badge");
      badge.textContent = bnNum(++ctx.stepNo);
      card.append(badge, node);
      body.appendChild(card); i++; continue;
    }
    if (node.tagName === "P" && isDuaLike(node)){
      body.appendChild(duaCard(node)); i++; continue;
    }
    body.appendChild(node); i++;
  }
}

function cardifyChapter(reading, n){
  if (!reading) return;
  cardSeq = 0;
  const nodes = [...reading.childNodes];
  const frag = document.createDocumentFragment();

  /* chapters without h2 sections: every paragraph its own card */
  if (n === 1 || n === 12 || n === 14){
    let duaNo = 0, hadithNo = 0, lastCard = null;
    nodes.forEach((node, idx) => {
      if (node.nodeType === 1 && node.classList.contains("meaning") && lastCard){
        lastCard.appendChild(node); return;
      }
      if (node.nodeType !== 1) return;
      if (n === 12 && node.tagName === "P" && node.querySelector(".ar")){
        splitDuaCards(node).forEach(card => { card.classList.add("dua-item"); duaNo++; frag.appendChild(card); });
        return;
      }
      const card = stagger(mkEl("div", "mini-card text-card"));
      if (n === 12 && /হাদিস/.test(node.textContent) && idx > 0 && duaNo > 0){
        card.classList.add("hadith-card");
        const h = mkEl("h4", "mini-title");
        h.textContent = "ছোট হাদিস " + bnNum(++hadithNo);
        card.appendChild(h);
      }
      if (n === 14) card.classList.add("exercise-card");
      if (node.classList.contains("ar-line")) card.classList.add("practice-card");
      card.appendChild(node);
      lastCard = card;
      frag.appendChild(card);
    });
    reading.replaceChildren(frag);
    reading.classList.add("cardified");
    return;
  }

  /* split into intro + h2 topic sections */
  const sections = [{title:null, nodes:[]}];
  nodes.forEach(node => {
    if (node.nodeType === 1 && node.tagName === "H2")
      sections.push({title:node, nodes:[]});
    else sections[sections.length - 1].nodes.push(node);
  });

  let topicNo = 0;
  sections.forEach(sec => {
    const meaningful = sec.nodes.some(x => x.nodeType === 1);
    if (!sec.title && !meaningful) return;
    if (n === 11 && !sec.title){
      /* intro card, then surah panels stay as they are */
      sec.nodes.forEach(node => {
        if (node.nodeType !== 1) return;
        if (node.classList.contains("surah")){ frag.appendChild(node); return; }
        const card = stagger(mkEl("div", "mini-card text-card intro-card"));
        card.appendChild(node);
        frag.appendChild(card);
      });
      return;
    }
    const card = stagger(mkEl("section", "topic-card" + (sec.title ? "" : " intro-topic")));
    const ctx = {chapter:n, title:sec.title ? sec.title.textContent.trim() : "", stepNo:0};
    if (sec.title){
      topicNo++;
      const head = mkEl("div", "topic-head");
      const badge = mkEl("span", "topic-no"); badge.textContent = bnNum(topicNo);
      sec.title.classList.add("topic-title");
      head.append(badge, sec.title);
      card.appendChild(head);
    }
    fillCardBody(card, sec.nodes, ctx);
    frag.appendChild(card);
  });
  reading.replaceChildren(frag);
  reading.classList.add("cardified");
}

/* very slight 3D tilt on SMALL mini-cards only (delegated).
   Large/topic/sub/dua/waqt/text/practice/step/surah cards never tilt —
   they stay still so the text is always easy to read. Fine-pointer
   hover only: no tilt on touch, none while pressed. Max 2 degrees. */
function bindCardTilt(reading){
  if (!reading ||
      !window.matchMedia("(hover: hover) and (pointer: fine)").matches ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let current = null;
  const reset = () => { if (current){ current.style.transform = ""; current.classList.remove("tilting"); current = null; } };
  reading.addEventListener("pointermove", e => {
    if (e.pointerType === "touch" || e.buttons){ reset(); return; }
    const card = e.target.closest(".mini-card.item-card");
    if (!card || card.closest(".dua-card,.waqt-card,.text-card,.practice-card,.exercise-card,.step-card,.surah") ||
        card.classList.contains("dua-card") || card.classList.contains("waqt-card") ||
        card.classList.contains("text-card") || card.classList.contains("practice-card") ||
        card.classList.contains("exercise-card") || card.classList.contains("step-card")){
      reset(); return;
    }
    if (current && current !== card) reset();
    current = card;
    const r = card.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 100;
    const y = ((e.clientY - r.top) / r.height) * 100;
    card.style.transform =
      `perspective(1000px) rotateX(${((50-y)/50*2).toFixed(2)}deg) rotateY(${((x-50)/50*2).toFixed(2)}deg) translateY(-2px)`;
    card.classList.add("tilting");
  });
  reading.addEventListener("pointerdown", reset);
  reading.addEventListener("pointerleave", reset);
  reading.addEventListener("pointerup", reset);
  reading.addEventListener("pointercancel", reset);
}

function chapterView(n){
  const c = window.CHAPTERS.find(x => x.num === n);
  if (!c){ location.hash = "#/"; return; }
  const read = readSet().has(n);
  const [acc, acc2, tint] = COLORS[(n-1) % COLORS.length];
  const sub = n === 11 ? "সূরা শেখা" : n === 12 ? "দোয়া শেখা" : n === 13 ? "নামাজ শেখা" : "পড়া শেখা";
  app.style.setProperty("--accent", acc);
  app.style.setProperty("--accent2", acc2);
  app.style.setProperty("--tint", tint);
  app.innerHTML = `
    <div class="chapter-head">
      <div class="ch-medallion" aria-hidden="true"><span class="ring ring-out"></span><span class="ring ring-in"></span><span class="medal-num">${c.numBn}</span></div>
      <div class="ch-no">অধ্যায় ${c.numBn} · ${sub}</div>
      <h1>${c.title}</h1>
      <div class="orn-divider" aria-hidden="true"><span></span><i>۞</i><span></span></div>
    </div>
    <div class="narration-card">
      <div class="narration-label">অধ্যায় ${c.numBn} · ${c.title}</div>
      <button class="listen-btn narration-btn" id="ch-listen">▶ এই পাঠের পরিচিতি শুনুন</button>
    </div>
    <article class="reading">${c.html}</article>
    <div id="quiz"></div>
    <div class="ch-nav">
      ${n > 1 ? `<a href="#/chapter/${n-1}">← আগের পাঠ</a>` : "<span></span>"}
      <button class="mark-btn ${read ? "done" : ""}" id="mark">${read ? "✓ পড়া হয়েছে" : "পড়া হয়েছে বলে চিহ্ন দিন"}</button>
      ${n < 14 ? `<a href="#/chapter/${n+1}">পরের পাঠ →</a>` : "<span></span>"}
    </div>`;
  const lb = $("#ch-listen");
  if (lb){ lb.dataset.label = "▶ এই পাঠের পরিচিতি শুনুন";
           lb.onclick = () => playUrl(`audio/chapter-${String(n).padStart(2,"0")}.mp3`, lb); }
  $("#mark").onclick = e => {
    const now = toggleRead(n);
    e.target.classList.toggle("done", now);
    e.target.textContent = now ? "✓ পড়া হয়েছে" : "পড়া হয়েছে বলে চিহ্ন দিন";
  };
  cardifyChapter(app.querySelector(".reading"), n);
  bindCardTilt(app.querySelector(".reading"));
  decorateArabic(app, n);
  if (n === 11) decorateWholeSurahs(app);
  /* surah panels stay perfectly still — only a soft shadow on hover (CSS) */
  renderQuiz(n);
  window.scrollTo(0,0);
}

function renderQuiz(n){
  const qs = window.QUIZZES[n]; if (!qs) return;
  const box = $("#quiz");
  let i = 0, score = 0;
  function show(){
    if (i >= qs.length){
      const msg = score === qs.length ? "মাশাআল্লাহ! সবগুলোই ঠিক হয়েছে।"
                : score >= 3 ? "ভালো হয়েছে! আরেকটু অনুশীলন করলেই পুরোপুরি পাকা হয়ে যাবে।"
                : "কোনো সমস্যা নেই — পাঠটা আরেকবার পড়ে আবার খেলুন।";
      const head = score === qs.length ? "মাশাআল্লাহ" : score >= 3 ? "ভালো হয়েছে" : "আবার চেষ্টা করুন";
      box.innerHTML = `<section class="quiz"><div class="result">
        <div class="result-top">খেলা শেষ</div>
        <div class="score-circle" aria-hidden="true"><span class="ring ring-out"></span><span class="ring ring-in"></span><span class="score">${bnNum(score)}/${bnNum(qs.length)}</span></div>
        <h2>${head}</h2>
        <p>${msg}</p>
        <button class="gold-pill" id="again">আবার খেলুন</button>
        <a class="outline-pill" href="#/">সব পাঠে ফিরে যান</a>
        ${n < 14 ? `<a class="next-lesson" href="#/chapter/${n+1}">পরের পাঠে যান →</a>` : ""}
      </div></section>`;
      $("#again").onclick = () => { i = 0; score = 0; show(); };
      return;
    }
    const q = qs[i];
    box.innerHTML = `<section class="quiz">
      <h2>এই অধ্যায়ের খেলা</h2>
      <div class="progress">প্রশ্ন ${bnNum(i+1)} / ${bnNum(qs.length)}</div>
      <p class="q">${q.q}</p>
      <div class="opts">${q.o.map((o,j)=>`<button class="opt" data-j="${j}" style="animation-delay:${(j*0.07).toFixed(2)}s">${o}</button>`).join("")}</div>
    </section>`;
    box.querySelectorAll(".opt").forEach(b => b.onclick = () => {
      const j = +b.dataset.j;
      box.querySelectorAll(".opt").forEach(x => x.disabled = true);
      b.classList.add(j === q.a ? "right" : "wrong");
      if (j !== q.a) box.querySelector(`[data-j="${q.a}"]`).classList.add("right");
      if (j === q.a) score++;
      setTimeout(() => { i++; show(); }, 1100);
    });
  }
  show();
}

/* ---------- admin ---------- */
const token = () => sessionStorage.getItem("sqk-token");
/* admin-items.js (190KB) loads only for admin, not public readers */
let adminItemsPromise = null;
function loadAdminItems(){
  if (window.ADMIN_ITEMS) return Promise.resolve(window.ADMIN_ITEMS);
  if (!adminItemsPromise) adminItemsPromise = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "js/admin-items.js";
    s.onload = () => window.ADMIN_ITEMS ? resolve(window.ADMIN_ITEMS)
                                         : reject(new Error("admin items missing"));
    s.onerror = () => { adminItemsPromise = null; reject(new Error("admin items load failed")); };
    document.head.appendChild(s);
  });
  return adminItemsPromise;
}
function adminView(){
  if (!token()) return loginView();
  panelView();
}
function loginView(){
  app.innerHTML = `<div class="admin-wrap"><div class="admin-card">
    <h1>অ্যাডমিন প্যানেল</h1>
    <p style="text-align:center">আরবি, সূরা ও দোয়ার জন্য নিজের কণ্ঠ রেকর্ড করে বসানোর জায়গা। শুধু আপনার জন্য।</p>
    <div class="msg" id="login-msg"></div>
    <input class="field" id="email" type="email" placeholder="ইমেইল" autocomplete="username">
    <input class="field" id="pass" type="password" placeholder="পাসওয়ার্ড" autocomplete="current-password">
    <button class="primary-btn" id="login-btn">ঢুকুন</button>
  </div></div>`;
  ["#email","#pass"].forEach(sel => $(sel).addEventListener("keydown", e => {
    if (e.key === "Enter"){ e.preventDefault(); $("#login-btn").click(); }
  }));
  $("#login-btn").onclick = async () => {
    const msg = $("#login-msg"); msg.className = "msg";
    try{
      const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method:"POST",
        headers:{apikey:SUPABASE_KEY, "Content-Type":"application/json"},
        body: JSON.stringify({email: $("#email").value.trim(), password: $("#pass").value})});
      const d = await r.json();
      if (!r.ok || !d.access_token) throw new Error(d.error_description || d.msg || "লগইন হয়নি");
      sessionStorage.setItem("sqk-token", d.access_token);
      panelView();
    }catch(e){
      msg.className = "msg err";
      msg.textContent = "ঢোকা যায়নি — ইমেইল আর পাসওয়ার্ডটা ঠিক আছে কিনা দেখুন।";
    }
  };
  window.scrollTo(0,0);
}

let adminState = {filter:"all", query:"", limit:80, chapter:0};
/* হুবহু একই আরবি (শুধু টান/ফাঁক/ٱ-এর তফাত) একাধিক key-তে থাকলে একটাই
   রেকর্ডিং সবগুলোতে চলবে — হরকতের তফাত থাকলে আলাদা (بَ/بِ/بু আলাদা)।
   occOf: বইয়ে একই জিনিস মোট কত জায়গায় আছে (একই key বারবার এলে এক
   রেকর্ডিংই সব জায়গায় বাজে)। */
let dupOf = {}, occOf = {};
const dupNorm = t => (t || "").replace(/ـ/g, "").replace(/ٱ/g, "ا")
  .replace(/\s+/g, " ").trim()
  .replace(/^[।.,;:!?()[\]{}«»"']+|[।.,;:!?()[\]{}«»"']+$/g, "");
const dupKeys = key => dupOf[key] || [key];
async function panelView(){
  app.innerHTML = `<div class="admin-wrap">
    <div class="admin-card"><h2>ভয়েস রেকর্ডিং প্যানেল</h2>
      <div class="progress-line" id="progress">লোড হচ্ছে…</div>
      <div class="msg" id="panel-msg"></div>
    </div>
    <div class="admin-tools">
      <input class="field" id="admin-search" type="search" placeholder="আরবি বা বাংলা লিখে খুঁজুন">
      <div class="filter-row">
        <button class="chip on" data-f="all">সব</button>
        <button class="chip" data-f="missing">রেকর্ড বাকি</button>
        <button class="chip" data-f="done">রেকর্ড হয়েছে</button>
      </div>
      <div class="chapter-jump" id="chapter-jump" aria-label="অধ্যায় বেছে নিন"></div>
    </div>
    <div id="items"></div>
    <div style="text-align:center"><button class="ghost-btn" id="more" hidden>আরো দেখুন</button></div>
    <div class="logout-row"><button class="ghost-btn" id="logout">বের হয়ে যান (লগআউট)</button></div>
  </div>`;
  await loadRecorded();
  let items;
  try{ items = await loadAdminItems(); }
  catch(e){ $("#progress").textContent = "তালিকা লোড হয়নি — ইন্টারনেট দেখে পৃষ্ঠাটা আবার খুলুন।"; return; }
  /* হুবহু একই আরবির দল — তালিকায় একবারই দেখাবে, রেকর্ড একবারই */
  dupOf = {}; occOf = {};
  const dupGroups = {};
  for (const i of items) (dupGroups[dupNorm(i.ar)] = dupGroups[dupNorm(i.ar)] || []).push(i.key);
  for (const keys of Object.values(dupGroups))
    if (keys.length > 1) for (const k of keys) dupOf[k] = keys;
  const canonical = new Set(Object.values(dupGroups).map(keys => keys[0]));
  /* আগের রেকর্ডিং হুবহু-একই বাকিগুলোতেও চালু করে দেওয়া */
  const syncRows = [];
  for (const keys of Object.values(dupGroups)){
    if (keys.length < 2) continue;
    const have = keys.find(k => recorded[k]);
    if (!have) continue;
    for (const k of keys) if (!recorded[k]){
      recorded[k] = recorded[have];
      syncRows.push({audio_key:k, file_path:recorded[have].p});
    }
  }
  if (syncRows.length){
    saveRecordedCache();
    fetch(`${SUPABASE_URL}/rest/v1/quran_audio`, {method:"POST",
      headers:{apikey:SUPABASE_KEY, Authorization:`Bearer ${token()}`,
               "Content-Type":"application/json", Prefer:"resolution=merge-duplicates"},
      body: JSON.stringify(syncRows)}).catch(() => {});
  }
  /* বইয়ে একই জিনিস কত জায়গায় আছে */
  for (const c of window.CHAPTERS)
    for (const m of c.html.matchAll(/data-ar="([^"]*)"/g)){
      const k = resolveKey(m[1]); if (k) occOf[k] = (occOf[k] || 0) + 1;
    }
  for (const k of Object.values(WHOLE_SURAH_KEYS)) occOf[k] = Math.max(occOf[k] || 0, 1);
  const tasks = items.filter(i => canonical.has(i.key));
  const doneCount = () => tasks.filter(i => recorded[i.key]).length;
  const updProgress = () => $("#progress").textContent =
    `মোট ${bnNum(tasks.length)}টির মধ্যে ${bnNum(doneCount())}টি রেকর্ড হয়েছে, বাকি ${bnNum(tasks.length - doneCount())}টি`;
  updProgress();

  const chapterTitle = n =>
    `অধ্যায় ${bnNum(n)}: ${(window.CHAPTERS.find(c=>c.num===n)||{}).title || ""}`;

  /* অধ্যায়ভিত্তিক সাজানো — বইয়ের ক্রমে (অধ্যায় ১ থেকে ১৪)।
     কোন আইটেম কোন অধ্যায়ে যাবে তা বইয়ের পৃষ্ঠা (data.js) থেকে নেওয়া হয়:
     আগে অধ্যায় ১১ (সূরা), ১২ (দোয়া), ১৩ (নামাজ)-এর আইটেম সেই অধ্যায়েই
     রাখা হয়, তারপর বাকি অধ্যায়গুলো বইয়ের ক্রমে। আইটেমের key বা আরবি
     লেখা বদলানো হয় না — শুধু সাজানো আর লেবেল। */
  const byKey = {};
  items.forEach(i => byKey[i.key] = i);
  const claimed = new Set();
  const entriesOf = {};   // chapter num -> [{item, label, whole, sub}]
  const claim = (n, item, label, sub) => {
    if (!item || claimed.has(item.key)) return false;
    if (!canonical.has(item.key)) return false; /* হুবহু একই — একবারই তালিকায় */
    claimed.add(item.key);
    (entriesOf[n] = entriesOf[n] || []).push({item, label, sub});
    return true;
  };
  const chapterHtml = n => (window.CHAPTERS.find(c => c.num === n) || {}).html || "";
  const arKeysIn = html => [...html.matchAll(/data-ar="([^"]*)"/g)]
    .map(m => resolveKey(m[1])).filter(Boolean);

  /* অধ্যায় ১১: সূরা অনুযায়ী — প্রথমে পুরো সূরা, তারপর আয়াত ১, ২, ৩… */
  for (const m of chapterHtml(11).matchAll(
      /<section class="surah"><div class="surah-band">([^<]+)<\/div>([\s\S]*?)<\/section>/g)){
    const name = m[1].trim();
    const whole = byKey[WHOLE_SURAH_KEYS[name]];
    if (whole) claim(11, whole, `পুরো সূরা একসঙ্গে — ${name}`, name);
    arKeysIn(m[2]).forEach((key, idx) => {
      const item = byKey[key];
      if (!item) return;
      const label = `${name} · আয়াত ${bnNum(idx + 1)}`;
      /* কাফিরুনের ৫ নম্বর আয়াত ২ নম্বরেরই পুনরাবৃত্তি — একই রেকর্ডিং,
         তবু আয়াতের জায়গায় দেখানো হয় যাতে ক্রমটা পরিষ্কার থাকে */
      if (!claim(11, item, label, name))
        (entriesOf[11] = entriesOf[11] || []).push({item, label, sub:name, dup:true});
    });
  }
  /* অধ্যায় ১২ ও ১৩: বইয়ের ক্রমে, পাশের বাংলা নাম লেবেল হিসেবে */
  const labelBefore = (html, pos) => {
    const spanStart = html.lastIndexOf("<span", pos);
    const seg = html.slice(Math.max(0, html.lastIndexOf("<p>", pos)),
                           spanStart > 0 ? spanStart : pos)
      .replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').trim()
      .replace(/[—–-]\s*$/, "").trim();
    const tail = seg.split(/[।\n]/).pop().trim();
    return tail.length >= 3 && tail.length <= 60 && /[ঀ-৿]/.test(tail) ? tail : "";
  };
  const niceLabel = {"ar-1130":"খাওয়া শুরুতে ভুলে গেলে মাঝখানে",
    "ar-1140":"অজু শেষের দোয়া", "ar-1141":"তাকবির (আল্লাহু আকবার)",
    "ar-1142":"সানা", "ar-1143":"রুকুর তাসবিহ",
    "ar-1144":"রুকু থেকে সোজা হয়ে দাঁড়িয়ে", "ar-1145":"রাব্বানা লাকাল হামদ",
    "ar-1146":"সিজদার তাসবিহ", "ar-1147":"তাশাহহুদ", "ar-1148":"দরুদ শরীফ",
    "ar-1149":"দোয়ায়ে মাসুরা", "ar-1150":"সালাম"};
  for (const n of [12, 13]){
    const html = chapterHtml(n);
    for (const m of html.matchAll(/data-ar="([^"]*)"/g)){
      const item = byKey[resolveKey(m[1])];
      if (item) claim(n, item,
        niceLabel[item.key] || labelBefore(html, m.index) || item.context);
    }
  }
  /* বাকি অধ্যায় বইয়ের ক্রমে */
  for (let n = 1; n <= 14; n++)
    for (const key of arKeysIn(chapterHtml(n)))
      if (byKey[key]) claim(n, byKey[key], byKey[key].context);
  /* বইয়ের পৃষ্ঠায় পাওয়া যায়নি এমন আইটেম নিজের অধ্যায়েই শেষে */
  for (const item of items) claim(item.chapter || 0, item, item.context);

  const groups = [];
  for (let n = 1; n <= 14; n++)
    groups.push({num:n, title:chapterTitle(n), entries:entriesOf[n] || []});
  if ((entriesOf[0] || []).length)
    groups.push({num:0, title:"আরও অনুশীলন", entries:entriesOf[0]});

  /* অধ্যায়ে লাফ দেওয়ার চিপ */
  const jump = $("#chapter-jump");
  jump.innerHTML = `<button class="jchip on" data-ch="0">সব অধ্যায়</button>` +
    groups.filter(g => g.entries.length).map(g =>
      `<button class="jchip" data-ch="${g.num}">অধ্যায় ${bnNum(g.num)}</button>`).join("");
  jump.querySelectorAll(".jchip").forEach(ch => ch.onclick = () => {
    jump.querySelectorAll(".jchip").forEach(x => x.classList.remove("on"));
    ch.classList.add("on");
    adminState.chapter = +ch.dataset.ch;
    adminState.limit = adminState.chapter ? 10000 : 80;
    render();
    $("#items").scrollIntoView({behavior:"smooth", block:"start"});
  });

  function visible(entry){
    const item = entry.item;
    if (adminState.filter === "missing" && recorded[item.key]) return false;
    if (adminState.filter === "done" && !recorded[item.key]) return false;
    const q = adminState.query.trim();
    if (q && !item.ar.includes(q) && !item.context.includes(q) &&
        !(entry.label || "").includes(q)) return false;
    return true;
  }
  function render(opts){
    opts = opts || {};
    const keepY = window.scrollY;
    let shown = 0, total = 0, html = "";
    const searching = adminState.query.trim() || adminState.filter !== "all";
    for (const g of groups){
      if (adminState.chapter && g.num !== adminState.chapter) continue;
      const vis = g.entries.filter(visible);
      total += vis.length;
      if (shown >= adminState.limit) continue;
      if (!vis.length){
        if (!searching && !adminState.chapter)
          html += `<div class="group-title">${g.title}</div>` +
            `<p class="group-empty">এই অধ্যায়ে রেকর্ড করার মতো আরবি নেই।</p>`;
        continue;
      }
      const uniq = new Set(g.entries.map(e => e.item.key));
      const done = [...uniq].filter(k => recorded[k]).length;
      html += `<div class="group-title">${g.title} ` +
        `<span class="group-count">(${bnNum(done)}/${bnNum(uniq.size)} রেকর্ড হয়েছে)</span></div>`;
      let lastSub = null;
      for (const entry of vis){
        if (shown >= adminState.limit) break;
        if (entry.sub && entry.sub !== lastSub){
          html += `<div class="subgroup-title">${entry.sub}</div>`;
          lastSub = entry.sub;
        }
        html += itemHtml(entry.item, entry.label); shown++;
      }
    }
    $("#items").innerHTML = html || `<p style="text-align:center">কিছু পাওয়া যায়নি।</p>`;
    $("#more").hidden = shown >= total;
    bindItems(updProgress, render);
    /* সংরক্ষণের পর উপরে লাফ নয় — যেখানে ছিলেন সেখানেই, তারপর
       পরের রেকর্ড-বাকি আইটেমে আলতো করে নিয়ে যাওয়া হয় */
    if (opts.keepScroll) window.scrollTo(0, keepY);
    if (opts.focusKey){
      const el = document.querySelector(`.item[data-key="${opts.focusKey}"]`);
      if (el){
        el.classList.add("just-next");
        setTimeout(() => el.classList.remove("just-next"), 2600);
        el.scrollIntoView({behavior:"smooth", block:"center"});
      } else if (shown < total && !opts.expanded){
        adminState.limit += 80;
        render(Object.assign({}, opts, {expanded:true}));
      }
    }
  }
  $("#more").onclick = () => { adminState.limit += 80; render({keepScroll:true}); };
  $("#admin-search").oninput = e => { adminState.query = e.target.value; adminState.limit = 80; render(); };
  document.querySelectorAll(".filter-row .chip").forEach(ch => ch.onclick = () => {
    document.querySelectorAll(".filter-row .chip").forEach(x => x.classList.remove("on"));
    ch.classList.add("on"); adminState.filter = ch.dataset.f; adminState.limit = 80; render();
  });
  $("#logout").onclick = () => { sessionStorage.removeItem("sqk-token"); stopAudio(); loginView(); };
  render();
  window.scrollTo(0,0);
}

function itemHtml(item, label){
  const has = !!recorded[item.key];
  const whole = (label || "").startsWith("পুরো সূরা একসঙ্গে");
  return `<div class="item${whole ? " whole" : ""}" data-key="${item.key}">
    <div class="item-ar" dir="rtl">${item.ar}</div>
    <div class="item-ctx">${label || item.context}</div>
    ${dupOf[item.key] ? `<div class="item-dup">একই জিনিস আরও ${bnNum(dupOf[item.key].length - 1)} জায়গায় আছে — একবার রেকর্ড করলেই সব জায়গায় চলবে।</div>`
      : (occOf[item.key] > 1 ? `<div class="item-dup">একই জিনিস বইয়ে মোট ${bnNum(occOf[item.key])} জায়গায় আছে — একবার রেকর্ড করলেই সব জায়গায় চলবে।</div>` : "")}
    <div class="item-status ${has ? "has" : "none"}">${has ? "✓ রেকর্ড করা আছে" : "রেকর্ড বাকি"}</div>
    <div class="timer"></div>
    <div class="item-btns">
      <button class="rec">${has ? "🎙 আবার রেকর্ড করুন" : "🎙 রেকর্ড করুন"}</button>
      ${has ? `<button class="play">▶ শুনুন</button>` : ""}
      <label>অডিও আপলোড<input type="file" accept="audio/*" hidden></label>
      ${has ? `<button class="del">মুছে ফেলুন</button>` : ""}
    </div>
  </div>`;
}

function panelMsg(text, ok){
  const m = $("#panel-msg"); if (!m) return;
  m.className = "msg " + (ok ? "ok" : "err"); m.textContent = text;
  toast(text); /* উপরে টেনে নেওয়া নয় — যেখানে আছেন সেখানেই বার্তা */
}

/* Safari .webm বাজায় না, তাই রেকর্ডিং সংরক্ষণের আগে WAV-তে বদলে নেওয়া হয় (সব ফোনে বাজে) */
async function toWav(blob){
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  const rate = 22050, len = Math.ceil(buf.duration * rate);
  const off = new OfflineAudioContext(1, len, rate);
  const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
  const mono = (await off.startRendering()).getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + mono.length * 2));
  const wstr = (o,t)=>{ for(let i=0;i<t.length;i++) out.setUint8(o+i,t.charCodeAt(i)); };
  wstr(0,"RIFF"); out.setUint32(4,36+mono.length*2,true); wstr(8,"WAVEfmt ");
  out.setUint32(16,16,true); out.setUint16(20,1,true); out.setUint16(22,1,true);
  out.setUint32(24,rate,true); out.setUint32(28,rate*2,true); out.setUint16(32,2,true);
  out.setUint16(34,16,true); wstr(36,"data"); out.setUint32(40,mono.length*2,true);
  for(let i=0;i<mono.length;i++){ const v=Math.max(-1,Math.min(1,mono[i]));
    out.setInt16(44+i*2, v<0 ? v*0x8000 : v*0x7FFF, true); }
  ctx.close();
  return new Blob([out.buffer], {type:"audio/wav"});
}
async function saveAudio(key, blob, ext){
  if (ext === "webm" || ext === "ogg"){
    try{ blob = await toWav(blob); ext = "wav"; }catch(e){ /* বদলানো না গেলে মূলটাই */ }
  }
  const path = `${key}.${ext}`;
  const up = await fetch(`${SUPABASE_URL}/storage/v1/object/quran-audio/${path}`, {
    method:"POST",
    headers:{apikey:SUPABASE_KEY, Authorization:`Bearer ${token()}`,
             "Content-Type": blob.type || "audio/webm", "x-upsert":"true"},
    body: blob});
  if (!up.ok) throw new Error("upload " + up.status);
  const keys = dupKeys(key);
  const row = await fetch(`${SUPABASE_URL}/rest/v1/quran_audio`, {
    method:"POST",
    headers:{apikey:SUPABASE_KEY, Authorization:`Bearer ${token()}`,
             "Content-Type":"application/json", Prefer:"resolution=merge-duplicates"},
    body: JSON.stringify(keys.map(k => ({audio_key:k, file_path:path})))});
  if (!row.ok) throw new Error("row " + row.status);
  const v = Date.now();
  for (const k of keys) recorded[k] = {p: path, v};
  saveRecordedCache();
}
async function deleteAudio(key){
  const keys = dupKeys(key);
  const paths = [...new Set(keys.map(k => recorded[k] && recorded[k].p).filter(Boolean))];
  for (const path of paths)
    await fetch(`${SUPABASE_URL}/storage/v1/object/quran-audio/${path}`,
      {method:"DELETE", headers:{apikey:SUPABASE_KEY, Authorization:`Bearer ${token()}`}});
  const r = await fetch(`${SUPABASE_URL}/rest/v1/quran_audio?audio_key=in.(${keys.map(encodeURIComponent).join(",")})`,
    {method:"DELETE", headers:{apikey:SUPABASE_KEY, Authorization:`Bearer ${token()}`}});
  if (!r.ok) throw new Error("delete " + r.status);
  for (const k of keys) delete recorded[k];
  saveRecordedCache();
}

function bindItems(updProgress, render){
  const nextUnrecordedKey = el => {
    const els = [...document.querySelectorAll(".item")];
    const after = els.slice(els.indexOf(el) + 1);
    const nxt = after.find(x => x.dataset.key !== el.dataset.key && !recorded[x.dataset.key]);
    return nxt ? nxt.dataset.key : null;
  };
  document.querySelectorAll(".item").forEach(el => {
    const key = el.dataset.key;
    const recBtn = el.querySelector(".rec"), timer = el.querySelector(".timer");
    let recorder = null, chunks = [], tick = null, secs = 0;

    recBtn.onclick = async () => {
      if (recorder && recorder.state === "recording"){ recorder.stop(); return; }
      try{
        const stream = await navigator.mediaDevices.getUserMedia({audio:true});
        chunks = []; secs = 0;
        recorder = new MediaRecorder(stream);
        recorder.ondataavailable = e => chunks.push(e.data);
        recorder.onstop = async () => {
          clearInterval(tick); stream.getTracks().forEach(t => t.stop());
          recBtn.classList.remove("recording");
          const blob = new Blob(chunks, {type: recorder.mimeType || "audio/webm"});
          const ext = (recorder.mimeType || "").includes("mp4") ? "m4a"
                    : (recorder.mimeType || "").includes("ogg") ? "ogg" : "webm";
          // preview + save choice
          timer.innerHTML = "";
          const url = URL.createObjectURL(blob);
          const row = el.querySelector(".item-btns");
          row.innerHTML = `<button class="play-new">▶ শুনুন</button>
                           <button class="save">সংরক্ষণ করুন</button>
                           <button class="discard">বাদ দিন</button>`;
          row.querySelector(".play-new").onclick = e => { e.target.dataset.label = "▶ শুনুন"; playUrl(url, e.target); };
          row.querySelector(".discard").onclick = () => render({keepScroll:true});
          row.querySelector(".save").onclick = async () => {
            let ok = true;
            try{ await saveAudio(key, blob, ext); panelMsg("আলহামদুলিল্লাহ, রেকর্ডিং সংরক্ষণ হয়েছে। পাঠকরা এখন এটা শুনতে পাবেন।", true); }
            catch(e){ ok = false; panelMsg("সংরক্ষণ হয়নি। ইন্টারনেট ঠিক আছে কিনা দেখে আবার চেষ্টা করুন।", false); }
            updProgress();
            render({keepScroll:true, focusKey: ok ? nextUnrecordedKey(el) : null});
          };
        };
        recorder.start();
        recBtn.classList.add("recording"); recBtn.textContent = "⏹ থামান";
        timer.textContent = "রেকর্ড হচ্ছে… ০:০০";
        tick = setInterval(() => { secs++;
          timer.textContent = `রেকর্ড হচ্ছে… ${bnNum(Math.floor(secs/60))}:${bnNum(String(secs%60).padStart(2,"0"))}`; }, 1000);
      }catch(e){
        panelMsg("মাইক্রোফোন চালু করা যায়নি। ব্রাউজারে মাইক্রোফোনের অনুমতি দিন।", false);
      }
    };

    const playBtn = el.querySelector(".play");
    if (playBtn){ playBtn.dataset.label = "▶ শুনুন";
      playBtn.onclick = () => playUrl(recordedUrl(key), playBtn); }

    const file = el.querySelector('input[type="file"]');
    file.onchange = async () => {
      const f = file.files[0]; if (!f) return;
      const ext = (f.name.split(".").pop() || "mp3").toLowerCase();
      let ok = true;
      try{ await saveAudio(key, f, ext); panelMsg("আলহামদুলিল্লাহ, অডিও আপলোড হয়েছে।", true); }
      catch(e){ ok = false; panelMsg("আপলোড হয়নি। আবার চেষ্টা করুন।", false); }
      updProgress();
      render({keepScroll:true, focusKey: ok ? nextUnrecordedKey(el) : null});
    };

    const delBtn = el.querySelector(".del");
    if (delBtn) delBtn.onclick = async () => {
      if (!confirm("এই রেকর্ডিংটা মুছে ফেলবেন?")) return;
      try{ await deleteAudio(key); panelMsg("রেকর্ডিং মুছে ফেলা হয়েছে।", true); }
      catch(e){ panelMsg("মোছা যায়নি। আবার চেষ্টা করুন।", false); }
      updProgress(); render({keepScroll:true});
    };
  });
}

/* ---------- installable app (PWA) + offline ----------
   The service worker saves the book and Bangla narration on the device;
   her recordings are saved inside the app the first time they are
   played online, so they replay offline too. */
if ("serviceWorker" in navigator &&
    (location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname))){
  /* নতুন সংস্করণ এলে নিজে থেকে একবার রিলোড — পুরোনো ক্যাশের পৃষ্ঠা
     যেন আটকে না থাকে। এডমিনে রেকর্ডের মাঝখানে রিলোড নয়। */
  const hadController = !!navigator.serviceWorker.controller;
  let swReloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || swReloaded) return;
    if (location.hash === "#/mezan-record-498") return;
    swReloaded = true;
    location.reload();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js", {updateViaCache: "none"})
      .then(reg => reg.update())
      .catch(() => {});
  });
}
/* back online: refresh the recording list so new recordings appear */
window.addEventListener("online", async () => {
  recordedLoaded = false;
  await loadRecorded();
  if (!app.hidden && location.hash !== "#/mezan-record-498") route();
});

let deferredInstall = null;
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  deferredInstall = e;
  renderInstallCard();
});
window.addEventListener("appinstalled", () => {
  deferredInstall = null;
  const slot = $("#install-slot"); if (slot) slot.innerHTML = "";
  toast("আলহামদুলিল্লাহ, অ্যাপটি ইনস্টল হয়েছে। এখন অফলাইনেও পড়তে পারবেন।");
});
function renderInstallCard(){
  const slot = $("#install-slot");
  if (!slot || isStandalone() || localStorage.getItem("sqk-install-dismissed")) return;
  if (!deferredInstall && !isIOS()){ slot.innerHTML = ""; return; }
  slot.innerHTML = `<section class="install-card">
    <img src="images/logo.svg" alt="" class="install-logo" aria-hidden="true">
    <div class="install-text">
      <strong>অ্যাপটি ইনস্টল করুন</strong>
      <span>${deferredInstall
        ? "ফোনে অ্যাপ হিসেবে রাখলে ইন্টারনেট ছাড়াও বইটি পড়া আর শোনা যাবে।"
        : "শেয়ার বাটনে চাপ দিয়ে “হোম স্ক্রিনে যোগ করুন” বেছে নিলেই অ্যাপ হিসেবে থাকবে, অফলাইনেও চলবে।"}</span>
    </div>
    ${deferredInstall ? `<button class="gold-pill install-btn" id="install-btn">ইনস্টল করুন</button>` : ""}
    <button class="install-close" id="install-close" aria-label="বন্ধ করুন">✕</button>
  </section>`;
  const btn = $("#install-btn");
  if (btn) btn.onclick = async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    const choice = await deferredInstall.userChoice.catch(() => null);
    deferredInstall = null;
    if (choice && choice.outcome === "accepted") slot.innerHTML = "";
    else renderInstallCard();
  };
  $("#install-close").onclick = () => {
    localStorage.setItem("sqk-install-dismissed", "1");
    slot.innerHTML = "";
  };
}

/* ---------- topbar search ---------- */
$("#top-search").onclick = () => {
  const go = () => { const inp = $("#search");
    if (inp){ inp.scrollIntoView({behavior:"smooth", block:"center"}); setTimeout(() => inp.focus(), 350); } };
  if ((location.hash || "#/") !== "#/"){ location.hash = "#/"; setTimeout(go, 450); }
  else go();
};

/* ---------- router ---------- */
async function route(){
  stopAudio();
  app.classList.remove("page-in"); void app.offsetWidth; app.classList.add("page-in");
  if (!recordedLoaded) await loadRecorded();
  const h = location.hash || "#/";
  const m = h.match(/^#\/chapter\/(\d+)$/);
  if (m) chapterView(+m[1]);
  else if (h === "#/mezan-record-498") adminView();
  else homeView();
}
window.addEventListener("hashchange", () => { if (!app.hidden) route(); });

/* secret admin link: skip cover, go straight to login */
if (location.hash === "#/mezan-record-498"){
  cover.remove(); openSite();
}
