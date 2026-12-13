/* =====================================================================
   요트핏 코스 짜기 엔진 (course-engine.js)
   - 문장 읽기(parse), 카페·식당 점수(score), 내린 뒤 일정(planAfter),
     타기 전 식사(planBefore), 미리 계산 표 찾기(lookup)
   - 사이트와 표 만드는 프로그램이 같은 엔진을 써서 결과가 항상 같아요.
   ===================================================================== */
(function (root) {
  const DICT = () => root.COURSE_DICT || {};
  const STAY = { food: 90, cafe: 90, walk: 30 };
  const DAY_END = 22 * 60;
  const hm = s => { const m = String(s || "").match(/(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };
  const r10 = m => Math.ceil(m / 10) * 10;
  const fmt = min => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}`;
  const isMeal = m => (m >= 11 * 60 && m < 14 * 60) || (m >= 17 * 60 && m < 20 * 60);
  const mealLabel = m => m >= 17 * 60 ? "저녁 식사" : m >= 15 * 60 ? "식사" : "점심 식사";

  // 그 시각에 열려 있는지 (들어가는 시각 + 60분이 라스트오더·닫는 시각 안)
  function openAt(p, wd, min, stay = 40) {
    // 자료마다 닫는 시각이 다른 곳은 더 이른 시각 기준으로 (course-dict.js 의 safeClose)
    const pr = ((root.COURSE_DICT || {}).places || {})[p.name];
    if (pr && pr.safeClose && min + Math.min(stay, 60) > hm(pr.safeClose)) return false;
    if (!p.hours) return true;
    if ((p.off || []).includes(wd)) return false;
    return p.hours.some(h => {
      if (!String(h.d).includes(String(wd))) return false;
      const o = hm(h.o), c = hm(h.lo || h.c);
      return min >= o && min + Math.min(stay, 60) <= c;
    });
  }

  /* ---------- 문장 읽기 ---------- */
  const squash = t => String(t || "").replace(/\s+/g, "");
  // 띄어쓰기를 지운 글자와, 각 글자가 원래 문장 몇 번째였는지
  function packed(raw) {
    const str = String(raw || ""); let s = ""; const pos = [];
    for (let i = 0; i < str.length; i++) if (!/\s/.test(str[i])) { s += str[i]; pos.push(i); }
    return { s, pos, raw: str };
  }
  // 띄어쓰기를 건너 이어 붙은 표현은 앞부분이 두 글자 이상일 때만 인정 ("여자 친구" O, "체력이약 혼자" → '약혼자' X)
  // strict: 지우는 말(except)용. 아니면 한 글자라도 앞이 띄어쓰기·문장 처음이면 한 낱말로 봐요 ("비 오면", "밥 안 먹고")
  function crossOK(pk, i, len, strict) {
    if (!pk.pos) return true;
    for (let k = 1; k < len; k++) if (pk.pos[i + k] - pk.pos[i + k - 1] > 1) {
      if (k >= 2) return true;
      if (strict) return false;
      const before = pk.raw ? pk.raw[pk.pos[i] - 1] : undefined;
      return before === undefined || /[\s,.!?~"'()]/.test(before);
    }
    return true;
  }
  function lexList(cat) {
    const L = (DICT().lex || {})[cat] || {};
    const out = [];
    for (const v in L) if (v !== "except") for (const w of String(L[v]).split("|")) if (w) out.push([squash(w), v]);
    return out.sort((a, b) => b[0].length - a[0].length);
  }
  const _cache = {};
  const lex = cat => _cache[cat] || (_cache[cat] = lexList(cat));
  const BLANK = "\u3000";
  function maskAll(t, w, pk) {
    let from = 0, i;
    while ((i = t.indexOf(w, from)) >= 0) {
      if (crossOK(pk, i, w.length, true)) t = t.slice(0, i) + BLANK.repeat(w.length) + t.slice(i + w.length);
      from = i + 1;
    }
    return t;
  }
  function clean(cat, t, pk) {
    const ex = (((DICT().lex || {})[cat] || {}).except || []).map(squash).sort((a, b) => b.length - a.length);
    for (const e of ex) t = maskAll(t, e, pk);
    return t;
  }
  // 카테고리 안에서 찾은 값들 (긴 표현 먼저, 찾은 자리는 지워서 겹치지 않게)
  function findAll(cat, s) {
    const pk = typeof s === "object" ? s : { s, pos: null };
    let t = clean(cat, pk.s, pk);
    const hits = [];
    for (const [w, v] of lex(cat)) {
      let from = 0, i;
      while ((i = t.indexOf(w, from)) >= 0) {
        if (crossOK(pk, i, w.length)) { hits.push({ v, w, len: w.length, at: i }); t = t.slice(0, i) + BLANK.repeat(w.length) + t.slice(i + w.length); break; }
        from = i + 1;
      }
    }
    return hits;
  }
  const best = hits => hits.length ? hits.slice().sort((a, b) => b.len - a.len || a.at - b.at)[0] : null;
  const has = (cat, v, s) => findAll(cat, s).some(h => h.v === v);

  const PARTY_LABEL = { couple: "연인·부부", family: "가족·아이", senior: "어르신과", friends: "친구", group: "단체", solo: "혼자", pet: "반려동물" };
  const WANT_LABEL = { wine: "와인", swim: "요트 수영", private: "프라이빗", cheap: "저렴하게", photo: "사진", anniv: "기념일", propose: "프러포즈",
    quiet: "조용히", view: "바다 전망", rooftop: "테라스", dessert: "디저트", bakery: "빵", coffee: "커피 맛", beer: "맥주", night: "야경",
    walkLove: "산책", longRide: "오래 타기", shortRide: "짧게 타기", indoor: "실내 위주", work: "콘센트", quick: "빠르게", early: "이른 아침" };
  const BODY_LABEL = { sick: "멀미 걱정", pregnant: "임산부", wheel: "휠체어", stroller: "유모차·아기", walkHard: "많이 못 걸어요", water: "물이 무서워요", coldy: "추위를 타요" };

  /* ---------- 오타 고쳐 읽기 ---------- */
  const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ", JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ", JONG = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";
  const isSyl = c => c >= "가" && c <= "힣";
  function jamo(ch) { const n = ch.charCodeAt(0) - 0xAC00; return [Math.floor(n / 588), Math.floor((n % 588) / 28), n % 28]; }
  const syl = (c, j, k) => String.fromCharCode(0xAC00 + c * 588 + j * 28 + k);
  // 한/영을 안 바꾸고 친 글 → 한글 ("zkvp" → "카페")
  const QW = { q: "ㅂ", w: "ㅈ", e: "ㄷ", r: "ㄱ", t: "ㅅ", y: "ㅛ", u: "ㅕ", i: "ㅑ", o: "ㅐ", p: "ㅔ", a: "ㅁ", s: "ㄴ", d: "ㅇ", f: "ㄹ", g: "ㅎ", h: "ㅗ", j: "ㅓ", k: "ㅏ", l: "ㅣ", z: "ㅋ", x: "ㅌ", c: "ㅊ", v: "ㅍ", b: "ㅠ", n: "ㅜ", m: "ㅡ", Q: "ㅃ", W: "ㅉ", E: "ㄸ", R: "ㄲ", T: "ㅆ", O: "ㅒ", P: "ㅖ" };
  const V2 = { "ㅗㅏ": "ㅘ", "ㅗㅐ": "ㅙ", "ㅗㅣ": "ㅚ", "ㅜㅓ": "ㅝ", "ㅜㅔ": "ㅞ", "ㅜㅣ": "ㅟ", "ㅡㅣ": "ㅢ" };
  const C2 = { "ㄱㅅ": "ㄳ", "ㄴㅈ": "ㄵ", "ㄴㅎ": "ㄶ", "ㄹㄱ": "ㄺ", "ㄹㅁ": "ㄻ", "ㄹㅂ": "ㄼ", "ㄹㅅ": "ㄽ", "ㄹㅌ": "ㄾ", "ㄹㅍ": "ㄿ", "ㄹㅎ": "ㅀ", "ㅂㅅ": "ㅄ" };
  const C2R = Object.fromEntries(Object.entries(C2).map(([k, v]) => [v, k]));
  function qwertyToHangul(word) {
    const js = [...word].map(ch => QW[ch] || QW[ch.toLowerCase()]);
    if (js.some(x => !x)) return null;
    let out = "", c = null, v = null, f = null, loose = 0;
    const flush = () => {
      if (c && v) out += syl(CHO.indexOf(c), JUNG.indexOf(v), f ? JONG.indexOf(f) : 0);
      else { if (c) { out += c; loose++; } if (v) { out += v; loose++; } }
      c = v = f = null;
    };
    for (const j of js) {
      if (JUNG.includes(j)) {
        if (f) { const two = C2R[f]; let next; if (two) { f = two[0]; next = two[1]; } else { next = f; f = null; } flush(); c = next; v = j; }
        else if (v) { if (V2[v + j]) v = V2[v + j]; else { flush(); v = j; } }
        else v = j;
      } else {
        if (!c && !v) c = j;
        else if (c && !v) { flush(); c = j; }
        else if (v && !f) { if (c && JONG.includes(j) && j !== " ") f = j; else { flush(); c = j; } }
        else if (f) { if (C2[f + j]) f = C2[f + j]; else { flush(); c = j; } }
      }
    }
    flush();
    return loose ? null : out;
  }
  // 낱말 모음 (세 글자 이상): 한 글자쯤 틀린 낱말을 이 중 하나로 맞춰요
  // 고쳐 읽는 낱말은 이름·메뉴·사람·몸 상태처럼 '무엇'을 가리키는 말만 (말끝·시간 표현은 빼요)
  const FUZZY_CATS = ["spot", "target", "place", "food", "party", "pet", "body", "want", "ask", "company", "from", "transit", "weather"];
  let _vocab = null;
  function vocab() {
    if (_vocab) return _vocab;
    const L = DICT().lex || {}, byLen = {}, exact = new Set(), latin = new Set(), keyOf = new Map();
    for (const cat in L) for (const v in L[cat]) {
      const words = v === "except" ? L[cat][v] : String(L[cat][v]).split("|");
      for (let w of words) {
        w = squash(w); if (!w) continue;
        if (/[A-Za-z]/.test(w)) { for (const t of w.match(/[A-Za-z]+/g)) latin.add(t.toLowerCase()); continue; }
        if (![...w].every(isSyl)) continue;
        exact.add(w);
        if (v !== "except") { if (!keyOf.has(w)) keyOf.set(w, new Set()); keyOf.get(w).add(cat + ":" + v); }
        if (v === "except" || w.length < 3 || !FUZZY_CATS.includes(cat) || /(요|고|서|면|다|까|죠|해요)$/.test(w)) continue;
        (byLen[w.length] = byLen[w.length] || []).push({ w, key: cat + ":" + v });
      }
    }
    return (_vocab = { byLen, exact, latin, keyOf });
  }
  // 두 낱말이 자음·모음 하나만 다른지 (같은 글자 수)
  function nearOne(a, b) {
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      if (++diff > 1) return false;
      const x = jamo(a[i]), y = jamo(b[i]);
      if ((x[0] !== y[0]) + (x[1] !== y[1]) + (x[2] !== y[2]) > 1) return false;
    }
    return diff === 1;
  }
  function fuzzyWord(word) {
    const V = vocab();
    // 낱말 안에 이미 아는 말(두 글자 이상)이 있으면: 그 글자는 안 바꾸고, 새로 알게 되는 뜻이 있을 때만 고쳐요
    // ("사내랑"→"아내랑" X, "아이이랑"→"아이와랑" X, "버거윅스"→"버거웍스" O)
    const inExact = new Map(), known = new Set(); let longest = 0;
    for (let i = 0; i < word.length - 1; i++) for (let n = 2; i + n <= word.length && n <= 10; n++) {
      const sub = word.slice(i, i + n);
      if (V.exact.has(sub)) { longest = Math.max(longest, n); for (let k = i; k < i + n; k++) inExact.set(k, Math.max(inExact.get(k) || 0, n)); for (const key of V.keyOf.get(sub) || []) known.add(key); }
    }
    // 아는 말 + 조사·말끝이면 그대로 ("유아하고", "아이랑")
    for (let n = 2; n < word.length; n++) if (V.exact.has(word.slice(0, n)) && /^(하고|이랑|랑|와|과|도|는|은|이|가|를|을|에|에서|에게|로|으로|만|이요|요|이에요|예요|이나|나|까지|부터|처럼|같이|하구|도요|만요|랑요|하고요|한테)$/.test(word.slice(n))) return null;
    // 이미 아는 짧은 말(두 글자) 안의 글자는 네 글자 이상 긴 낱말로 고칠 때만, 아는 뜻은 두 글자 이상 더 긴 낱말일 때만 바꿔요
    const okCand = (x, win) => (!known.has(x.key) || x.w.length >= longest + 2) && ![...x.w].some((c, k) => c !== win[k] && inExact.has(k) && !(inExact.get(k) <= 2 && x.w.length >= 4));
    for (let n = Math.min(10, word.length); n >= 3; n--) {
      const win = word.slice(0, n), cands = (V.byLen[n] || []).filter(x => nearOne(win, x.w) && okCand(x, win));
      if (!cands.length) continue;
      const keys = new Set(cands.map(x => x.key));
      if (keys.size === 1 || new Set(cands.map(x => x.w)).size === 1) return { from: win, to: cands[0].w };
      return null;                                   // 뜻이 둘로 갈리면 안 고쳐요
    }
    return null;
  }
  function normalize(text) {
    const D = DICT(), fixes = [];
    let t = String(text || "").normalize("NFC");
    t = t.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, " ")
      .replace(/(?:ㅋ|ㅎ){2,}|ㅠ+|ㅜ{2,}|ㅡㅡ|\^\^|;;+|~+/g, " ").replace(/!{2,}/g, "!").replace(/\?{2,}/g, "?");
    for (const [k, v] of Object.entries(D.chosung || {})) t = t.split(k).join(v);
    // 영어 시각·인원 ("3pm", "4 people")
    t = t.replace(/(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/gi, (_, h, mm, ap) => `${/^p/i.test(ap) ? "오후" : "오전"} ${h}시${mm && mm !== "00" ? ` ${mm}분` : ""}`)
      .replace(/(\d{1,2})\s*(people|persons|pax|ppl|adults|guests)\b/gi, "$1명");
    // 영어 낱말·한영 전환 안 한 글
    const EN = D.english || {}, STOP = new Set(String(D.englishStop || "").split("|"));
    if (EN["how much"]) t = t.replace(/how\s+much/gi, EN["how much"]);
    let en = 0;
    // 한영 전환을 안 한 문장인지: 세 글자 이상 영어 덩어리가 대부분 한글로 바뀌면 짧은 덩어리("Wk"=짜)도 바꿔요
    const toks = t.match(/[A-Za-z]{3,}/g) || [];
    const qwMode = toks.length > 0 && toks.filter(w => !EN[w.toLowerCase()] && !STOP.has(w.toLowerCase()) && qwertyToHangul(w)).length * 2 >= toks.length;
    t = t.replace(/[A-Za-z][A-Za-z'é]*/g, w => {
      const lw = w.toLowerCase();
      if (qwMode && !EN[lw] && !/^(ktx|srt|suv)$/i.test(w)) { const h = qwertyToHangul(w); if (h) { fixes.push({ from: w, to: h }); return h; } }
      if (EN[lw]) { en++; return " " + EN[lw] + " "; }
      if (STOP.has(lw)) { en++; return " "; }
      if (/^(ktx|srt|am|pm|ok|vip|sns|wifi|atm|cctv|kb|gs|cu|suv|rv)$/i.test(w) || vocab().latin.has(lw) || (w.length <= 5 && w === w.toUpperCase())) return w;
      if (w.length >= 3) { const h = qwertyToHangul(w); if (h) { fixes.push({ from: w, to: h }); return h; } }
      return w;
    });
    if (en >= 2) fixes.push({ from: "영어", to: "한국어" });
    // 늘여 쓴 말 ("카페에에에" → "카페에")
    t = t.replace(/([에오요우아어이유여])\1{2,}/g, "$1");
    // 자주 틀리는 말
    const TY = Object.entries(D.typo || {}).sort((a, b) => b[0].length - a[0].length);
    for (const [bad, good] of TY) {
      if (vocab().exact.has(bad)) continue;                 // 사전에 있는 말(댕댕이·냥이 등)은 그대로
      const re = new RegExp((bad.length <= 1 ? "(?<![가-힣])" : "") + bad.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
      if (re.test(t)) { t = t.replace(re, good); if (!(D.typoQuiet || []).includes(bad)) fixes.push({ from: bad, to: good }); }
    }
    t = t.replace(/(?<![가-힣])낼(?=\s|$|오전|오후|아침|점심|저녁|밤|요트|은|도|쯤|날|이나|모레|[,.!?])/g, () => { fixes.push({ from: "낼", to: "내일" }); return "내일"; });
    t = t.replace(/(?<![가-힣])모래(?=\s*(오전|오후|아침|점심|저녁|에|요트|가요|갈|탈|날|쯤|$))/g, () => { fixes.push({ from: "모래", to: "모레" }); return "모레"; });
    // 한 글자쯤 틀린 낱말 (낱말 첫머리부터 세 글자 이상)
    t = t.replace(/[가-힣]{3,}/g, word => {
      const f = fuzzyWord(word);
      if (!f) return word;
      fixes.push(f);
      return f.to + word.slice(f.from.length);
    });
    return { text: t.replace(/\s{2,}/g, " ").trim(), fixes, english: en >= 2 || (en >= 1 && !/[가-힣]/.test(String(text || ""))) };
  }

  function parse(text, now = new Date()) {
    const norm = normalize(text);
    const raw = norm.text;
    const s = packed(raw);            // 사전 찾기용 (띄어쓰기 정보 포함)
    const sq = s.s;                   // 띄어쓰기 없는 글자 (정규식용)
    const o = { q: raw, found: [], wants: {}, body: {} };
    const hit = (k, v, label) => { o[k] = v; if (label && !o.found.includes(label)) o.found.push(label); };
    const wdNow = now.getDay();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffTo = d => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - midnight) / 864e5);
    const WD = ["일", "월", "화", "수", "목", "금", "토"];

    // 날짜: 날짜 숫자 > 요일 > 오늘·내일
    let m;
    if ((m = raw.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/))) {
      let d = new Date(now.getFullYear(), Number(m[1]) - 1, Number(m[2]));
      if (diffTo(d) < 0) d = new Date(now.getFullYear() + 1, Number(m[1]) - 1, Number(m[2]));
      hit("day", diffTo(d), `${m[1]}월 ${m[2]}일`);
    } else if (/크리스마스이브|성탄이브|크리스마스전날/.test(sq)) {
      let d = new Date(now.getFullYear(), 11, 24); if (diffTo(d) < 0) d = new Date(now.getFullYear() + 1, 11, 24);
      hit("day", diffTo(d), "크리스마스 이브");
    } else if (/새해첫날|새해첫|신정|1월1일|해돋이날|새해에|새해날/.test(sq)) {
      let d = new Date(now.getFullYear() + (now.getMonth() === 0 && now.getDate() === 1 ? 0 : 1), 0, 1);
      hit("day", diffTo(d), "1월 1일 (신정)");
    } else if (/연말|섣달그믐|12월31일|마지막날|올해마지막/.test(sq) && !/연말정산/.test(sq)) {
      let d = new Date(now.getFullYear(), 11, 31); if (diffTo(d) < 0) d = new Date(now.getFullYear() + 1, 11, 31);
      hit("day", diffTo(d), "12월 31일");
    } else if (/설날|설연휴|구정|설명절|설에|설당일/.test(sq) || /추석|한가위|추석연휴/.test(sq)) {
      // 날짜를 확인한 해만 넣어요 (우주항공청 2027년 월력요항: 설날 2월 7일, 추석 9월 15일)
      const H = { 설: [[2027, 1, 7]], 추석: [[2027, 8, 15]] };
      const key = /추석|한가위/.test(sq) ? "추석" : "설";
      const d = (H[key] || []).map(([y, mo, da]) => new Date(y, mo, da)).find(x => diffTo(x) >= 0);
      if (d) { hit("day", diffTo(d), `${key === "설" ? "설날" : "추석"} (${d.getMonth() + 1}월 ${d.getDate()}일)`); o.holiday = key; }
    } else if (/크리스마스|성탄절|성탄/.test(sq)) {
      let d = new Date(now.getFullYear(), 11, 25); if (diffTo(d) < 0) d = new Date(now.getFullYear() + 1, 11, 25);
      hit("day", diffTo(d), "크리스마스");
    } else {
      const re = /(\d{1,2})\s*일(?!\s*(뒤|후|이나|정도|간|동안|째|치|에\s*한)|요|욜|정|반|행|단|부|찍|회|등)/g; let dm;
      while ((dm = re.exec(raw))) {
        const before = raw.slice(Math.max(0, dm.index - 3), dm.index);
        if (/박\s*$|월\s*$|\d$/.test(before)) continue;
        const n = Number(dm[1]); if (n < 1 || n > 31) continue;
        let d = new Date(now.getFullYear(), now.getMonth(), n);
        if (diffTo(d) < 0) d = new Date(now.getFullYear(), now.getMonth() + 1, n);
        hit("day", diffTo(d), `${d.getMonth() + 1}월 ${d.getDate()}일`); break;
      }
    }
    if (o.day == null) {
      const wh = best(findAll("weekday", s));
      if (wh) {
        const want = Number(wh.v), wk = best(findAll("week", s));
        const mon = x => (x + 6) % 7;                        // 월요일 = 0
        let add = (want - wdNow + 7) % 7;                     // 가장 가까운 그 요일 (오늘 포함)
        if (wk && wk.v === "next") add = (7 - mon(wdNow)) + mon(want);
        // 일요일에 "주말" = 오늘. 다만 일요일 오후 4시가 지나면(마지막 노을 출항 무렵) 다음 토요일로
        if (/주말/.test(wh.w) && wdNow === 0 && !(wk && wk.v === "next")) add = (now.getHours() * 60 + now.getMinutes() >= 16 * 60 && !/오늘|이따|지금/.test(sq)) ? 6 : 0;
        hit("day", add, `${wk && wk.v === "next" ? "다음 주 " : ""}${/주말/.test(wh.w) && wdNow === 0 ? (add === 0 ? "일" : "다음 토") : WD[want]}요일`);
      } else if (findAll("weekdayOnly", s).length) {
        const add = wdNow === 6 ? 2 : wdNow === 0 ? 1 : 0;
        hit("day", add, "평일");
      } else {
        const dh = best(findAll("day", s));
        if (dh) hit("day", Number(dh.v), ["오늘", "내일", "모레", "글피"][Number(dh.v)] || `${dh.v}일 뒤`);
      }
    }

    // 시각: 출항 시각과 '~까지(끝나는 시각)' 나누기
    const timeRe = /(오전|오후|아침|저녁|밤|새벽|낮)?\s*(\d{1,2})\s*(?:시(?!간)|:(?=\d{2}))\s*(반|(\d{1,2})\s*분?)?\s*(쯤|경|정도)?\s*(까지|전에|전까지|안에|기차|ktx|KTX|버스|비행기|출발|떠나|가야|체크인|체크아웃|에\s*(가야|떠나|출발|나가|돌아가))?/g;
    let tm;
    while ((tm = timeRe.exec(raw))) {
      let h = Number(tm[2]); const mi = tm[3] ? (/반/.test(tm[3]) ? 30 : Number(tm[4] || 0)) : 0;
      if (h > 24 || mi > 59) continue;
      const ap = tm[1];
      if (tm[6] && !ap) o.endNoAp = true;
      if ((ap === "오후" || ap === "저녁" || ap === "밤" || (ap === "낮" && h < 6) || (!ap && h < 9)) && h < 12) h += 12;
      const v = h * 60 + mi;
      if (tm[6]) { hit("endBy", v, `${fmt(v)}까지`); if (/기차|ktx|KTX|버스|비행기/.test(tm[6])) o.endTravel = true; }
      else if (o.time == null && v >= 6 * 60 && v <= 21 * 60) hit("time", v, `${fmt(v)} 출항`);
    }
    if (o.time == null && /정오/.test(sq)) hit("time", 12 * 60, "12:00 출항");
    // "1시 반에 타고 9시 KTX" → 오전·오후를 안 붙인 떠나는 시각이 출항보다 이르면 저녁으로 읽어요
    if (o.endBy != null && o.endNoAp && o.endBy < 12 * 60 && (o.time != null ? o.endBy <= o.time + 60 : o.endBy < 11 * 60)) {
      const old = `${fmt(o.endBy)}까지`; o.endBy += 12 * 60;
      o.found = o.found.map(f => f === old ? `${fmt(o.endBy)}까지` : f);
    }
    delete o.endNoAp;

    const sl = best(findAll("slot", s));
    if (sl && sl.v === "night") { hit("slot", "sunset", "노을·밤"); o.nightWalk = true; }
    else if (sl) hit("slot", sl.v, { sunset: "노을", am: "오전", pm: "오후" }[sl.v]);

    // 함께 가는 사람
    const ph = findAll("party", s);
    const kinds = new Set(ph.map(h => h.v));
    // '가족·식구'처럼 아이를 뜻하지 않는 말만 있으면, 다른 동행(연인·친구 등)이 있을 때 그쪽을 따라요
    const WEAK_FAMILY = /^(가족|가족여행|가족끼리|식구|온가족|우리가족|가족나들이|패밀리|가족모두|가족들|가족단위|가족나들이로|가족여행으로|온가족이|가족끼리여행)$/;
    const strongKid = ph.some(h => h.v === "family" && !WEAK_FAMILY.test(h.w));
    if (kinds.has("family") && !strongKid && [...kinds].some(k => k !== "family")) { for (let i = ph.length - 1; i >= 0; i--) if (ph[i].v === "family") ph.splice(i, 1); kinds.delete("family"); }
    if (kinds.has("senior")) o.senior = true;
    if (kinds.has("family")) o.kid = true;
    if (findAll("pet", s).length) { o.pet = true; o.found.push("반려동물"); }
    let party = null;
    if (o.kid) party = "family";
    else if (o.senior) party = "senior";
    else if (ph.length) {
      const order = ["couple", "group", "friends", "solo"];
      party = ph.slice().sort((a, b) => b.len - a.len || order.indexOf(a.v) - order.indexOf(b.v))[0].v;
    }
    if (party) hit("party", party, PARTY_LABEL[party]);
    if (o.kid && o.senior) o.found.push("어르신도 함께");

    // 인원
    let ppl = null;
    if ((m = raw.match(/(\d{1,2})\s*(명|인)(?!당)/))) ppl = Number(m[1]);
    else { const pp = best(findAll("people", s)); if (pp) ppl = Number(pp.v); }
    const kc = raw.match(/(아이|애|아들|딸|조카|아기|애기)\s*(하나|한\s*명|둘|두\s*명|셋|세\s*명|넷|네\s*명)/);
    if (kc) { const n = /하나|한/.test(kc[2]) ? 1 : /둘|두/.test(kc[2]) ? 2 : /셋|세/.test(kc[2]) ? 3 : 4; o.kids = n; o.found.push(`아이 ${n}명`);
      if (ppl && !/\d\s*(명|인)/.test(raw)) ppl = null; }
    if (ppl) { hit("people", ppl, `${ppl}명`); if (ppl >= 9 && (!o.party || o.party === "friends")) { o.party = "group"; } }
    if (o.party === "solo" && ppl && ppl > 1) o.party = ppl >= 9 ? "group" : "friends";

    // 이동
    const carYes = findAll("car", s).length, transit = findAll("transit", s).length;
    if (carYes) hit("car", true, "차로 와요");
    else if (transit) hit("car", false, "대중교통");
    const fr = best(findAll("from", s));
    if (fr) { o.from = fr.v; o.found.push({ station: "강릉역에서", terminal: "터미널에서", wolhwa: "시내에서" }[fr.v]); }

    // 몸 상태
    for (const h of findAll("body", s)) {
      const k = h.v === "kidsSmall" ? "stroller" : h.v;
      if (!o.body[k]) { o.body[k] = true; if (BODY_LABEL[k]) o.found.push(BODY_LABEL[k]); }
    }
    if (o.body.sick) o.sick = true;

    // 원하는 것
    for (const h of findAll("want", s)) {
      if (!o.wants[h.v]) { o.wants[h.v] = true; if (WANT_LABEL[h.v]) o.found.push(WANT_LABEL[h.v]); }
    }
    if (o.wants.private) o.private = true;
    if (o.wants.cheap) o.cheap = true;
    if (o.wants.wine) o.wine = true;
    // "수영 못해요"는 요트 수영을 원하는 게 아니에요
    if (o.wants.swim && /수영\s*(을|도)?\s*(못|몰라|할\s*줄\s*몰)/.test(raw)) { delete o.wants.swim; o.found = o.found.filter(f => f !== WANT_LABEL.swim); if (!o.body.water) { o.body.water = true; o.found.push(BODY_LABEL.water); } }
    if (o.wants.swim) o.swim = true;
    if (o.wants.bakery) o.bakery = true;
    if ((o.wants.anniv || o.wants.propose) && !o.party) hit("party", "couple", PARTY_LABEL.couple);
    if ((o.wants.anniv || o.wants.propose || o.wants.photo) && !o.slot && o.time == null) hit("slot", "sunset", "노을");
    if (o.wants.early && !o.slot) hit("slot", "am", "오전");
    if (o.wants.night && !o.slot) o.nightWalk = true;

    // 먹을 것
    let fh = best(findAll("food", s));
    // 한 글자 '회'는 띄어 쓴 경우가 많아 따로 봐요 ("끝나고 회 먹고", "회 한 접시")
    if (!fh && /(^|[^가-힣])회(?=$|[\s,.!?~]|를|도|랑|나|는|가|에|먹|한|좀|덮밥|센터|무침|같은|로)/.test(raw)) fh = { v: "회" };
    if (fh) hit("food", fh.v, fh.v);
    else if (findAll("meal", s).length) hit("meal", true, "식사");
    if (o.food === "피자" && o.wants.beer === undefined && /피맥/.test(sq)) o.wants.beer = true;

    // 순서
    const od = findAll("order", s).map(h => h.v);
    // "밥 안 먹고", "식사는 됐어요", "점심은 먹고 왔어요" 처럼 띄어 쓴 말도 읽기
    if (/(밥|식사|점심|저녁|끼니)\s*(은|는|도)?\s*(안\s*먹|안\s*할|말고|빼고|생략|패스|됐|괜찮|먹었|먹고\s*(와|올|왔|갈게|가요)|하고\s*(와|올|왔))/.test(raw)
        || /(카페|커피)(로|만|부터)?\s*바로/.test(raw)) od.push("cafeOnly");
    if (/카페\s*(두|2|여러|몇)\s*(군데|곳|개|집)/.test(raw)) od.push("cafeHop");
    if (/(밥|식사)\s*(부터|먼저)/.test(raw)) od.push("foodFirst");
    if (/(카페|커피)\s*(부터|먼저)/.test(raw)) od.push("cafeFirst");
    if (od.includes("cafeHop")) { hit("cafeHop", true, "카페 2곳"); }
    if (od.includes("foodFirst") && !od.includes("cafeOnly")) hit("foodFirst", true, "밥 먼저");
    if (od.includes("cafeFirst") && !od.includes("cafeOnly")) hit("cafeFirst", true, "카페 먼저");
    if (od.includes("lateNight")) { o.nightWalk = true; hit("lateNight", true, "늦게까지"); }
    if (od.includes("noAfter")) hit("noAfter", true, "탄 뒤 바로 출발");
    if (od.includes("cafeOnly") && !o.cafeHop) { hit("cafeOnly", true, "식사 없이 카페로"); o.meal = false; o.food = null; o.found = o.found.filter(f => f !== "식사" && f !== fh?.v); }
    if (o.cafeHop && od.includes("cafeOnly")) { o.meal = false; o.food = null; o.found = o.found.filter(f => f !== "식사"); }
    // "타기 전에 점심" 처럼 분명히 말하면 다른 말이 섞여도 타기 전 식사로 읽어요
    const preSaid = /(타기|탑승하기|승선하기|출항)\s*전에?[^.]{0,12}(점심|아침|저녁|밥|식사|브런치|먹)/.test(raw);
    if (!o.cafeOnly && !o.cafeHop && (preSaid || (!(o.foodFirst && /카페|커피/.test(raw)) && /(점심|아침|밥|식사|브런치|대게|회|버거|돈까스|돈가스|닭강정|미역국|피자|꼬치)[^.]{0,8}(먹고|먹은\s*(뒤|후|다음)|하고|한\s*(뒤|후|다음))/.test(raw)
        && !/(타고|탄\s*(뒤|후|다음)|내려서|내리고|끝나고)[^.]{0,10}(점심|저녁|밥|식사|먹)/.test(raw)))) hit("preMeal", true, "타기 전 식사");

    // 내린 뒤 쓸 수 있는 시간 ("2시간만 있어요", "세 시간 정도 여유")
    const bm = raw.match(/(\d{1,2}|한|두|세|네|다섯)\s*시간\s*(반)?\s*(만|정도|쯤|밖에|가량)?\s*(있|머물|놀|여유|시간|남|돌아|뿐|가능|비어|빈다|비는)/);
    if (bm && !o.endBy) {
      const n = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5 }[bm[1]] || Number(bm[1]);
      if (n >= 1 && n <= 10) { o.afterBudget = n * 60 + (bm[2] ? 30 : 0); o.found.push(`내린 뒤 ${n}${bm[2] ? "시간 반" : "시간"}`); delete o.wants.longRide; o.found = o.found.filter(f => f !== "오래 타기"); }
    }
    // 시간대를 말하지 않고 "저녁은 ○○"처럼 저녁 식사를 말하면 노을 코스 뒤 저녁으로
    if (!o.slot && o.time == null && /저녁/.test(raw) && (o.food || o.meal) && !o.cafeOnly) { hit("slot", "sunset", "노을"); o._eveSlot = true; }
    // 손님이 말한 가게
    o.must = [...new Set(findAll("place", s).map(h => h.v))];
    if (o.must.length) o.found.push(...o.must.map(n => n.replace(/ (강릉|안목).*$/, "")));
    // 궁금한 것 (질문)
    o.ask = [...new Set(findAll("ask", s).map(h => h.v))];

    // 주변 관광지: "짚라인도 타고 싶어요", "아이랑 박물관 들렀다가", "구경거리도 넣어 줘"
    {
      const sh = findAll("spot", s);
      const named = [...new Set(sh.filter(h => h.v !== "any").map(h => h.v))];
      if (named.length) { o.spots = named; o.found.push(...named.map(n => n.replace(/^강릉 /, ""))); }
      else if (sh.length) { o.spotAny = true; o.found.push("관광지도 넣기"); }
    }
    // 머무는 시간: 반나절 · 하루 종일 · 점심과 저녁 둘 다
    if (/하루종일|온종일|하루꽉|종일|하루를통째|하루다|꽉채워|풀코스|하루내내|아침부터저녁/.test(sq)) { o.longDay = true; o.found.push("하루 종일"); }
    else if (/반나절|반일|한나절/.test(sq)) { o.halfDay = true; if (!o.afterBudget && o.endBy == null) o.afterBudget = 180; o.found.push("반나절"); }
    if (/(점심|낮).{0,6}(저녁|밤).{0,6}(둘다|다|모두|두번|같이|까지|도)|두끼|밥두번|식사두번|두번먹|점심저녁/.test(sq)) {
      o.twoMeals = true; o.meal = true; o.found.push("점심·저녁 둘 다");
      // 점심부터 먹으려면 오전에 타요 (시각·노을을 따로 말하지 않았을 때)
      if (/오후|노을|일몰|해\s*질|저녁에\s*타|밤에\s*타/.test(raw.replace(/점심.{0,8}저녁/, "")) || (o.time != null && o.time >= 13 * 60)) { if (!o.preMeal) { o.preMeal = true; o.found.push("타기 전 점심"); } }
      else if (o.time == null && o.slot !== "sunset" && !/오후에?\s*타|노을|일몰/.test(raw)) { const old = o.slot; o.slot = "am"; if (old && old !== "am") o.found = o.found.filter(f => f !== { pm: "오후" }[old]); if (!o.found.includes("오전")) o.found.push("오전"); }
    }
    // 도착 시각부터: "11시에 강릉역 도착", "KTX 10시 반 도착", "터미널에 2시쯤 내려요"
    {
      const ar = raw.match(/(오전|오후|아침|낮)?\s*(\d{1,2})\s*시\s*(반|(\d{1,2})\s*분)?\s*(쯤|경|정도|넘어서|넘어|이후|늦게|쯤\s*늦게)?\s*(에)?\s*(강릉역|역에|역|터미널|고속버스터미널|시외버스터미널|버스터미널|양양공항|공항|ktx|KTX|기차|버스|강릉항|강릉|안목해변|안목|마리나|남항진\S*)?\s*(에|으로|로|쪽으로)?\s*(도착|내려|떨어져|와요|가요|들어가|들어와|올게|와서|내린)/)
        || raw.match(/(강릉역|터미널|공항|ktx|KTX|기차|버스)\S*\s*(오전|오후|아침|낮)?\s*(\d{1,2})\s*시\s*(반|(\d{1,2})\s*분)?\s*(쯤|경)?\s*(에)?\s*(도착|내려|와요|떨어)/)
        || raw.match(/도착\s*(은|이|시간은|시간이|시간|시각은|시각|하는\s*건|예정은|예정)?\s*[:：]?\s*(오전|오후|아침|낮)?\s*(\d{1,2})\s*시\s*(반|(\d{1,2})\s*분)?/);
      if (ar) {
        const g = ar[0];
        const hm2 = g.match(/(오전|오후|아침|낮)?\s*(\d{1,2})\s*시\s*(반|(\d{1,2})\s*분)?/);
        let h = Number(hm2[2]); const mi = hm2[3] ? (/반/.test(hm2[3]) ? 30 : Number(hm2[4] || 0)) : 0;
        if ((hm2[1] === "오후" || (hm2[1] === "낮" && h < 7) || (!hm2[1] && h < 8)) && h < 12) h += 12;
        const v = h * 60 + mi;
        if (v >= 6 * 60 && v <= 20 * 60 && /도착|내려|떨어|와요|와서|내린|올게|들어/.test(g)) {
          const from = /공항/.test(raw) ? "airport" : /터미널|고속버스|시외버스/.test(raw) ? "terminal" : /강릉역|ktx|KTX|기차|역에|역\s*도착/.test(raw) ? "station" : /버스/.test(g) ? "terminal" : "here";
          o.arriveAt = v; o.arriveFrom = from;
          if (from !== "here" && !o.from) o.from = from === "airport" ? null : from;
          if (o.time === v) { delete o.time; o.found = o.found.filter(f => f !== `${fmt(v)} 출항`); }
          o.found.push(`${fmt(v)} ${{ airport: "공항", terminal: "터미널", station: "강릉역", here: "안목" }[from]} 도착`);
        }
      } else if (/(ktx|KTX|기차|버스)\S*\s*(내려서|내리자마자|내리면|타고와서)\s*(바로|곧장)?/.test(raw)) {
        o.fromStationNow = true;
      }
    }
    // 같이 가는 사람이 섞인 경우: 아이와 어르신, 반려동물과 아이 · 일부만 멀미
    {
      const kidW = /아이|애들|아기|딸|아들|조카|유아|초등|꼬마|어린이|키즈|손주|손자|손녀/.test(sq), oldW = /부모님|어르신|할머니|할아버지|엄마아빠|어머니|아버지|노부모|장인|장모|시부모|칠순|팔순|환갑/.test(sq);
      if (kidW && oldW) { o.kid = true; o.senior = true; o.mixed = true; if (!o.found.includes("아이·어르신 함께")) o.found.push("아이·어르신 함께"); }
      if (o.body.sick && /(남편|아내|와이프|엄마|아빠|친구|한명|한 명|동생|형|누나|언니|오빠|애|아이|딸|아들|일행)\s*(만|이|가|은|는)?\s*(좀|조금|살짝)?\s*멀미/.test(raw) && /만|중에|한명|한 명/.test(raw)) { o.sickSome = true; o.found = o.found.map(f => f === BODY_LABEL.sick ? "일행 중 멀미 걱정" : f); }
    }
    // 이미 가 본 곳·먹어 본 메뉴 빼기: "하슬라가배는 가봤어요", "대게는 어제 먹었어요", "버거 말고"
    {
      // v31: "가봐서·작년에 탔으니까·패스·x·ㄴㄴ·필요 없고"도 빼는 말로 읽어요
      const NO = "(?:\\s*쪽)?(?:은|는|도|이|가|을|를)?\\s*(?:이미|벌써|어제|작년에?|지난\\s*(?:번|달|주|해)에?|저번에?|예전에|전에|다)?\\s*(?:이미\\s*(?:감|봤|가)|가\\s*보셨|다녀오셨|가서\\s*빼|무서워|안\\s*(?:돼|되고|되요|됨)|말구|가\\s*봤|가봤|가\\s*봐서|가봐서|다녀왔|다녀와서|갔었|가 본|가본|타\\s*봤|타봤|탔으니|탔었|탔어|먹어\\s*봤|먹어봤|먹었|먹고 왔|질려|질렸|말고(?!는)|빼고|빼구|해\\s*봤|했(?:는데|어|고|으니|으므로|음)|빼 주|빼주|빼줘|빼 줘|제외|싫|안 땡|안땡|별로|패스|필요\\s*없|필요\\s*업|ㄴㄴ|노노|[xX](?![a-zA-Z])|안\\s*가도|안\\s*갈래|생략)";
      const startOf = h => s.pos ? s.pos[h.at] : 0;
      // 이름 뒤 나머지("스타벅스 강릉안목해변점"의 '강릉안목해변점')까지 건너뛰고 봐요
      const tailEnd = h => {
        const e = h.at + h.len, c = String(h.v).replace(/\s/g, ""), k = h.w ? c.indexOf(h.w) : -1, rest = k >= 0 ? c.slice(k + h.w.length) : "";
        if (rest && sq.startsWith(rest, e)) return e + rest.length;
        const last = String(h.v).split(" ").pop();
        if (last !== h.v && sq.startsWith(last, e)) return e + last.length;
        const m = sq.slice(e).match(/^(\d호점|본점|직영점|안목점|강릉점)/); return m ? e + m[0].length : e;
      };
      const endOf = h => (s.pos ? s.pos[tailEnd(h) - 1] : raw.length - 1) + 1;
      const noAfter = h => new RegExp("^\\s*" + NO).test(raw.slice(endOf(h), endOf(h) + 20));
      const ex = [], nomenu = [], exSpot = [], exCo = [];
      // 이름들을 문장 순서대로: "A랑 B는 가봐서" → A도 빼고, "가본 곳은 A랑 B" → 둘 다 빼요
      const named = [
        ...findAll("place", s).map(h => ({ h, cat: "place" })),
        ...findAll("spot", s).filter(h => h.v !== "any").map(h => ({ h, cat: "spot" })),
        ...findAll("company", s).map(h => ({ h, cat: "company" })),
        ...(/솔바람\s*다리/.test(raw) ? [{ h: { v: "솔바람다리", w: "솔바람다리", at: sq.indexOf("솔바람다리"), len: 5 }, cat: "walk" }] : []),
        ...(/안목\s*해변\s*산책/.test(raw) ? [{ h: { v: "안목해변 산책", w: "안목해변산책", at: sq.indexOf("안목해변산책"), len: 6 }, cat: "walk" }] : [])
      ].filter(x => x.h.at >= 0);
      // 같은 이름을 두 번 말했으면 뒤에 말한 곳도 봐요 ("아라나비 타고 싶은데 … 아라나비는 가봤어요"처럼 빼는 말이 이겨요)
      for (const x of named.slice()) if (x.h.w) { let i = sq.indexOf(x.h.w, x.h.at + x.h.len); while (i >= 0) { named.push({ h: Object.assign({}, x.h, { at: i }), cat: x.cat }); i = sq.indexOf(x.h.w, i + x.h.w.length); } }
      named.sort((a, b) => a.h.at - b.h.at);
      named.forEach(x => { x.no = noAfter(x.h); });
      const JOIN = /^\s*(이?랑|하고|와|과|,|및|이?나|\/|·|&|도|그리고|또|or)\s*$/;
      for (let i = named.length - 1; i > 0; i--) if (named[i].no && JOIN.test(raw.slice(endOf(named[i - 1].h), startOf(named[i].h)))) named[i - 1].no = true;
      const pre = named.length ? raw.slice(Math.max(0, startOf(named[0].h) - 16), startOf(named[0].h)) : "";
      if (named.length && (/(가\s*본|가봤던|가\s*봤던|다녀온|이미\s*간|타\s*본|빼\s*줄|뺄|제외할|안\s*갈)\s*(곳|데|건|거|집)\s*(은|는|이|:)?\s*[:：]?\s*$|(빼\s*주세요|빼\s*줘|제외|말고)\s*[:：]\s*$/.test(pre) || /(가\s*본|이미\s*간|다녀온)\s*(곳|데|건|거|집)[^.?!]{0,8}(빼|제외)\S*\s*[:：]?\s*$/.test(pre))) {
        named[0].no = true;
        for (let i = 1; i < named.length; i++) if (JOIN.test(raw.slice(endOf(named[i - 1].h), startOf(named[i].h))) || /^\s+$/.test(raw.slice(endOf(named[i - 1].h), startOf(named[i].h)))) named[i].no = true; else break;
      }
      for (const x of named) if (x.no) (x.cat === "place" ? ex : x.cat === "company" ? exCo : exSpot).push(x.h.v);
      for (const h of findAll("food", s)) if (noAfter(h)) nomenu.push(h.v);
      if (exSpot.length) {
        o.exclude = [...new Set([...(o.exclude || []), ...exSpot])];
        if (exSpot.includes("솔바람다리")) o.noBridge = true;
        o.spots = (o.spots || []).filter(n => !exSpot.includes(n));
        if (!o.spots.length) delete o.spots;
        o.spotTalk = true;
        // "A 말고 다른 관광지도" → 다른 관광지는 원해요
        if (!o.spots && findAll("spot", s).some(h => h.v === "any") && !o.spotAny) { o.spotAny = true; o.found.push("관광지도 넣기"); }
        o.found = o.found.filter(f => !exSpot.some(n => n.replace(/^강릉 /, "") === f));
        o.found.push(...exSpot.map(n => `${n.replace(/^강릉 /, "")} 빼기`));
      }
      if (exCo.length) { o.noCompany = [...new Set(exCo)]; o.found.push(...o.noCompany.map(c => `${{ clubyacht: "클럽요트마스터", lunarossa: "루나로사", yachtgallery: "요트갤러리", marinaho: "강릉마리나호" }[c]} 빼기`)); }
      if (ex.length) { o.exclude = [...new Set([...(o.exclude || []), ...ex])]; o.must = (o.must || []).filter(n => !o.exclude.includes(n)); o.found = o.found.filter(f => !o.exclude.some(n => n.replace(/ (강릉|안목).*$/, "") === f)); o.found.push(...ex.map(n => `${n.replace(/ (강릉|안목).*$/, "")} 빼기`)); }
      // 요트·카페·식당 자체를 빼기: "요트 빼고", "식당 카페 요트 다 필요없고", "카페는 말고"
      {
        const CATW = "(요트|세일링|요트투어|카페|커피숍|식당|밥집|맛집|음식점|레스토랑)";
        const catNo = new RegExp(CATW + "((\\s*(이?랑|하고|와|과|,|이?나|·|\\/)?\\s*" + CATW + ")*)\\s*(추천|은|는|도|이|가|을|를)?\\s*(다|모두|전부|둘\\s*다)?\\s*(빼고|빼구|빼\\s*주|빼줘|말고(?!는)|제외|필요\\s*없|필요\\s*업|패스|ㄴㄴ|노노|[xX](?![a-zA-Z])|없이|생략|안\\s*타(?!\\s*(봤|봐|본|보))|안\\s*탈|안\\s*갈|안\\s*가도)", "g");
        let cm;
        while ((cm = catNo.exec(raw))) {
          const words = cm[0].match(/요트투어|요트|세일링|카페|커피숍|식당|밥집|맛집|음식점|레스토랑/g) || [];
          // "식당 말고 카페만"처럼 뒤에 '만'이 붙은 쪽은 빼는 게 아니에요
          for (const wd of words) {
            if (/요트|세일링/.test(wd)) o.noYacht = true;
            else if (/카페|커피숍/.test(wd)) o.noCafe = true;
            else o.noFood = true;
          }
        }
        // "요트는 안 타요/안 탈 거예요", "요트 없이"
        if (/(요트|세일링)\s*(는|은|를|을|이|가)?\s*(안\s*타(?!\s*(봤|봐|본|보))|안\s*탈|타지\s*않|없이|대신|포기|취소\s*(됐|되었|돼서|된|해서|했)|못\s*타)/.test(raw)) o.noYacht = true;
        if (o.noYacht) { o.found.push("요트 빼기"); o.company = null; }
        if (o.noFood && !o.noCafe) { if (!o.cafeOnly) { o.cafeOnly = true; o.found.push("식사 없이 카페로"); } o.meal = false; o.food = null; o.found = o.found.filter(f => f !== "식사"); }
        if (o.noCafe) o.found.push("카페 빼기");
        if (o.noFood && o.noCafe) { o.meal = false; o.food = null; o.found = o.found.filter(f => f !== "식사" && f !== "식사 없이 카페로"); o.cafeOnly = false; o.found.push("식당 빼기"); }
      }
      if (nomenu.length) {
        o.noMenu = [...new Set(nomenu)];
        if (o.noMenu.includes(o.food)) {
          o.found = o.found.filter(f => f !== o.food); o.food = null;
          const other = findAll("food", s).map(h => h.v).find(v => !o.noMenu.includes(v));       // "버거 말고 회" → 회
          const hoe = /(^|[\s,])회(?=\s*(먹|좋|로|가|도|요|$|,))/.test(raw) && !o.noMenu.includes("회") ? "회" : null;
          const nf = other || hoe; if (nf) { o.food = nf; o.meal = true; o.found.push(nf); }
        }
        o.found.push(...o.noMenu.map(n => `${n} 빼기`));
      }
    }
    // 하루 종일·반나절은 요트를 오래 타라는 말이 아니에요 / "둘 다"의 '둘'은 사람 수가 아니에요
    {
      if ((o.longDay || o.halfDay) && o.wants.longRide && !/오래\s*타|길게\s*타|긴\s*코스|오래\s*있는\s*요트/.test(raw)) { delete o.wants.longRide; o.found = o.found.filter(f => f !== "오래 타기"); }
      if (o.twoMeals && o.people === 2 && !/둘이|두\s*명|2\s*명|두\s*사람|커플|연인|부부/.test(raw)) { delete o.people; o.found = o.found.filter(f => f !== "2명"); }
    }

    // 예산: "1인 3만원 이하", "둘이 10만원 안으로", "총 30만원까지"
    {
      const bm = raw.match(/(\d+(?:\.\d+)?)\s*만\s*(?:(\d)\s*천\s*)?원?(?![원\s]*대)|(\d{1,3}(?:,\d{3})+|\d{5,})\s*원(?!\s*대)/);
      if (bm && (/원|예산|이하|이내|안으로|안쪽|까지|미만|넘지|내로|정도|으로|로/.test(raw.slice(bm.index, bm.index + bm[0].length + 6)) || /예산/.test(raw))) {
        const amt = bm[3] ? Number(bm[3].replace(/,/g, "")) : Math.round(Number(bm[1]) * 10000 + (bm[2] ? Number(bm[2]) * 1000 : 0));
        if (amt >= 5000 && amt <= 5000000) {
          const per = /(1\s*인|인당|한\s*명당|1\s*명당|명당|사람당|각자|한\s*사람)/.test(raw.slice(Math.max(0, bm.index - 8), bm.index + bm[0].length + 4));
          o.budget = { amount: amt, per };
          // "1인 3만원"의 '1인'은 사람 수가 아니에요
          if (per && o.people === 1 && !/(혼자|1\s*명(?!\s*당)|나\s*혼자|솔로)/.test(raw)) { delete o.people; o.found = o.found.filter(f => f !== "1명"); if (o.party === "solo") { delete o.party; o.found = o.found.filter(f => f !== PARTY_LABEL.solo); } }
          const man = amt % 10000 === 0 ? `${amt / 10000}만원` : `${amt.toLocaleString("ko-KR")}원`;
          o.found.push(`예산 ${per ? "1인 " : "총 "}${man}`);
        }
      }
    }

    // 추천만 원하는지: "카페 추천해줘", "맛집 알려줘", "요트만 추천", "카페랑 식당 추천"
    const tg = new Set(findAll("target", s).map(h => h.v));
    // 메뉴·빵만 말했을 땐 "어디서 팔아요?"처럼 가게를 묻는 말이 있어야 추천만 보여 줘요 ("대게 먹고 싶어요 추천해줘"는 하루 코스)
    const askShop = /어디|어딨|파는\s*(곳|데|집)|맛있는\s*(곳|데|집)|잘하는\s*(곳|데|집)|유명한\s*(곳|데|집)|맛집/.test(raw);
    if (!tg.size && askShop) { if (o.food) tg.add("food"); else if (o.bakery || o.wants.dessert) tg.add("cafe"); }
    const endNoun = /(카페|커피숍|빵집|베이커리|디저트|식당|맛집|밥집|음식점|횟집|술집|레스토랑|요트투어|곳|데|집)\s*(는요|은요|요|좀|들)?\s*[?？.!~]*\s*$/.test(raw.trim()) || /요트\s*(추천|종류|비교|뭐|어떤)/.test(raw);
    const verb = askShop || (norm.english && !findAll("courseSig", s).length) || findAll("recVerb", s).length > 0 || /[?？]\s*$/.test(raw.trim()) || endNoun || (s.length <= 8 && !tg.has("yacht"));
    // "카페만 알려줘"처럼 '만' 바로 뒤에 추천 말이 올 때만 (그냥 "카페만"은 코스에서 식사를 빼는 뜻)
    const om = raw.match(/(카페|커피숍|빵집|디저트|식당|맛집|밥집|요트)\s*(만|위주로만|만요)\s*(좀\s*)?(추천|알려|보여|골라|찾아|소개|리스트|목록)/);
    const only = !!om;
    const onlyT = om ? (/카페|커피|빵집|디저트/.test(om[1]) ? "cafe" : /요트|배/.test(om[1]) ? "yacht" : "food") : null;
    const sigs = findAll("courseSig", s).map(h => h.w);
    const plain = !o.food && !o.meal && !o.cafeOnly && !o.cafeHop;
    // 도착 시각·반나절·하루 종일·점심과 저녁·관광지를 함께 말했으면 하루 코스예요
    const courseish = (o.arriveAt != null && (!tg.size || /요트|세일링|코스|일정|짜\s*(줘|주)/.test(raw))) || o.halfDay || o.longDay || o.twoMeals || ((o.spots || []).length || o.spotAny || o.spotTalk) && /요트|세일링|카페|식당|맛집/.test(raw);
    const strongSig = courseish || sigs.filter(w => !(tg.size === 1 && tg.has("yacht") && plain && /^타고/.test(w))).length > 0;
    const orderSaid = (o.cafeOnly || o.cafeHop || o.foodFirst || o.cafeFirst || o.noAfter) && /요트|배\s*(타|에서)|타고|타면|탄\s*(뒤|후|다음)|내려|코스|일정/.test(raw);
    if ((verb || only) && tg.size && (only || !orderSaid)) {
      if (onlyT && tg.has(onlyT)) o.mode = onlyT;                 // "카페만 알려줘"는 다른 말이 있어도 카페만
      else if (tg.size === 1 && (only || !strongSig)) o.mode = [...tg][0];
      else if (tg.size === 2 && tg.has("cafe") && tg.has("food") && !strongSig) o.mode = "places";
    }
    // "아이랑 갈 만한 관광지 추천", "볼거리 뭐 있어요?" → 관광지만
    if (!o.mode && (o.spotAny || (o.spots || []).length) && (verb || only) && !strongSig && !tg.size && !/요트|세일링/.test(raw)) o.mode = "spot";
    if (o.mode === "yacht" && o.noYacht) o.mode = null;
    if (o.mode === "places" && (o.noCafe || o.noFood)) o.mode = o.noCafe ? "food" : "cafe";          // "요트 말고 뭐 있어요?"는 요트 추천이 아니에요
    // v31: "관광지만", "볼거리 위주로만", "구경할 데만" → 관광지만 추천 (요트를 같이 원하지 않을 때)
    const yachtWanted = /요트|세일링|크루즈/.test(raw) && !o.noYacht;
    const spotOnly = /(관광지|관광\s*명소|관광\s*스팟|명소|관광|볼\s*거리|구경\s*거리|구경할\s*(곳|데|거|만한\s*곳)|놀\s*거리|가\s*볼\s*만한\s*(곳|데))\s*(코스|위주|추천|리스트)?\s*(들|를|을|로)?\s*(만|위주로\s*만|만요)|(관광지|볼\s*거리|구경\s*거리|관광\s*스팟)\s*위주로?\s*(짜|코스|추천|알려|부탁|돌)/.test(raw) && !/(카페|식당|밥집|맛집)(?!\s*(은|는|도)?\s*(빼|말고|제외|필요|ㄴㄴ))/.test(raw);
    if (!o.mode && !yachtWanted && (spotOnly || (o.noCafe && o.noFood) || (o.spotTalk && (verb || only) && !tg.size && !strongSig))) o.mode = "spot";
    // "카페만!!", "식당으로만 부탁해요", "요트업체만" (요트·코스 말 없이 '만'만 붙여도 그것만 추천)
    if (!o.mode || o.mode === "places") {
      const om2 = raw.match(/(카페|커피숍|빵집|디저트\s*집|커피\s*마실\s*(?:데|곳)|식당|맛집|밥집|음식점|술집|횟집|요트\s*업체|요트\s*회사|요트)\s*(?:코스|업체|하나|한\s*개|한\s*척|추천|리스트|목록)?\s*(으로|로)?\s*(만|위주로\s*만|만요)(?!\s*(타고|타면|탈|타요|들르|들렀|가고))/);
      if (om2) {
        const k = /요트/.test(om2[1]) ? "yacht" : /카페|커피|빵|디저트/.test(om2[1]) ? "cafe" : "food";
        if (k === "yacht" ? !o.noYacht : !yachtWanted) o.mode = k;
      }
    }
    if (o.mode) {
      o.found.push({ cafe: "카페만 추천", food: "식당만 추천", yacht: "요트만 추천", places: "카페·식당 추천", spot: "관광지만 추천" }[o.mode]);
      if (o.mode === "spot") o.found = o.found.filter(f => f !== "관광지도 넣기");
      o.ask = (o.ask || []).filter(a => !["cafes", "foods", "courses"].includes(a));
      if (o.mode !== "yacht") o.found = o.found.map(f => f.replace(/ 출항$/, " 기준"));
      if (o.body.walkHard && /가까운|근처|코앞|바로\s*(앞|옆)|분\s*거리|걸어서\s*(금방|바로)/.test(raw) && !/못\s*걷|걷기\s*힘|무릎|다리|허리|관절/.test(raw)) o.found = o.found.map(f => f === BODY_LABEL.walkHard ? "가까운 곳" : f);
      if (o.noAfter) { o.noAfter = false; o.found = o.found.filter(f => f !== "탄 뒤 바로 출발"); }
      if (o._eveSlot && o.mode !== "yacht") { o.slot = null; o.found = o.found.filter(f => f !== "노을"); o.found.push("저녁"); }
    }

    // v31: 비 소식을 말하면 그날 예보와 상관없이 비 오는 날처럼 (실내 먼저)
    if (/비\s*(가|는|도)?\s*(소식|예보|온대|온다|오면|오는|올\s*(수|것|거|까|듯|지)|와도|와서|내리|많이\s*오|쏟)|우천|장마|빗길|비\s*오는\s*날|비날/.test(raw) && !/비\s*(가|는)?\s*(안\s*오|그치|그친|오지\s*않)/.test(raw)) { o.rainSaid = true; o.found.push("비 오는 날"); }
    // "둘 다 넣어 줘"의 '둘'은 사람 수가 아니에요
    if (o.people === 2 && /둘\s*다/.test(raw) && !/둘이|두\s*명|2\s*명|두\s*사람|커플|연인|부부/.test(raw)) { delete o.people; o.found = o.found.filter(f => f !== "2명"); }
    // 말한 카페가 두 곳 이상이면 카페 두 곳으로 이어요
    if (!o.mode && !o.cafeHop && (o.must || []).filter(n => /커피|카페|하슬라가배|키크러스|스타벅스|할리스|에이엠브레드|산토리니|보사노바/.test(n)).length >= 2) { o.cafeHop = true; o.found.push("카페 2곳"); }
    // 예약·업체
    const co = best(findAll("company", s).filter(h => !(o.noCompany || []).includes(h.v)));
    if (co && !o.noYacht) { o.company = co.v; o.found.push({ clubyacht: "클럽요트마스터", lunarossa: "루나로사", yachtgallery: "요트갤러리", marinaho: "강릉마리나호" }[co.v]); }
    if (findAll("booked", s).length) { o.bookedText = true; o.found.push("이미 예약"); o.ask = o.ask.filter(a => a !== "book"); }
    // 고쳐 읽은 말 표시 (최대 3개)
    o.typed = String(text || ""); o.fixes = norm.fixes;
    const fx = norm.fixes.filter(f => f.from !== "영어").slice(0, 3).map(f => `'${f.from}' → ${f.to}`);
    if (norm.fixes.some(f => f.from === "영어")) fx.unshift("영어로 쓴 말을 읽었어요");
    o.found.push(...fx);
    return o;
  }

  /* ---------- 카페·식당 점수 ---------- */
  const TAG_TEXT = { view: "바다가 잘 보여요", rooftop: "테라스에서 바다를 봐요", bakery: "빵 맛 평이 좋아요", dessert: "디저트가 인기예요",
    coffee: "커피 맛 평이 좋아요", pet: "반려견과 있을 수 있는 공간이 있어요", elevator: "엘리베이터가 있어 편해요", photo: "사진 찍기 좋아요",
    quiet: "비교적 아늑해요", work: "자리마다 콘센트가 있어요", group: "여럿이 앉기 좋아요", beer: "맥주를 곁들이기 좋아요", share: "나눠 먹기 좋아요",
    kids: "아이와 먹기 쉬워요", early: "아침 일찍 열어요", late: "늦게까지 열어요", chain: "익숙한 메뉴예요", takeout: "포장도 돼요",
    warm: "따뜻한 실내에서 쉬어요", near: "가까워요" };
  function profile(p) {
    const pr = (DICT().places || {})[p.name] || { tags: [] };
    const tags = new Set(pr.tags || []);
    if ((p.walk || 0) <= 3) tags.add("near");
    if (p.menu) (pr.menu2 = pr.menu2 || []).includes(p.menu) || pr.menu2.push(p.menu);
    if (/브레드|빵|베이커리/.test(p.name)) tags.add("bakery");
    return { pr, tags, menus: pr.menu2 || (p.menu ? [p.menu] : []) };
  }
  function weatherClass(w) { return !w ? "normal" : w.rain ? "rain" : w.cold ? "cold" : "normal"; }
  function score(p, kind, o, w) {
    const F = DICT().fit || {}, { tags, menus } = profile(p);
    let sc = 0, why = [];
    const add = (table, mult = 1) => { for (const t in table || {}) if (tags.has(t)) { sc += table[t] * mult; if (table[t] > 0) why.push([t, table[t] * mult]); } };
    const party = o.pet ? null : o.party;
    if (party) add((F.party || {})[party]);
    if (o.pet) add((F.party || {}).pet);
    if (o.senior && party !== "senior") add((F.party || {}).senior, 0.6);
    if (o.kid && party !== "family") add((F.party || {}).family, 0.6);
    for (const k in o.wants || {}) if (o.wants[k]) add((F.want || {})[k]);
    for (const k in o.body || {}) if (o.body[k]) add((F.want || {})[k]);
    if (o.bakery) add((F.want || {}).bakery);
    add(((F.weather || {})[weatherClass(w)]));
    if (o.car && tags.has("beer") && o.wants && o.wants.beer) sc += F.carNoBeer || -4;
    if (kind === "food") {
      if (o.food && menus.includes(o.food)) { sc += F.foodMatch || 100; why.unshift(["menu", 99]); }
      if ((o.kid || o.party === "family") && menus.some(x => /돈까스|버거|미역국|닭강정|피자/.test(x))) sc += 3;
    }
    why.sort((a, b) => b[1] - a[1]);
    return { s: sc, why: why.map(x => x[0]) };
  }
  const reasonOf = (p, kind, o, w, base) => {
    const r = score(p, kind, o, w).why.filter(t => t !== "menu" && TAG_TEXT[t]);
    return [base, r[0] ? TAG_TEXT[r[0]] : ""].filter(Boolean).join(" · ");
  };

  /* ---------- 고르는 순서 (조금의 무작위) ----------
     카페: 상황에 맞는 곳들 중에서 무작위 (잘 맞을수록, 최근에 안 본 곳일수록 잘 뽑혀요). 거리는 조금만 봐요.
     식당: 후기에 맞는 곳 우선, 점수가 비슷한 곳끼리만 무작위.
     seed 가 같으면 결과도 같아요 (공유 링크의 &s=). seed 가 없으면 점수 순서 그대로. */
  const PICK = { cafe: { walk: 0.15, window: 7, temp: 3, recent: 0.35 }, food: { walk: 0.6, window: 2.5, temp: 1.5, recent: 0.7 } };
  const REVIEW_BONUS = { food: { "많음": 2, "조금": 1 }, cafe: { "많음": 1, "조금": 0.5 } };
  function rng(seed, salt) {
    let h = (Number(seed) >>> 0) ^ 2166136261;
    for (const ch of String(salt)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
    return () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function fitScore(p, kind, o, w, at) {
    const pr = ((DICT().places || {})[p.name]) || {};
    return score(p, kind, o, w).s + ((REVIEW_BONUS[kind] || {})[pr.review] || 0) - (PICK[kind] || PICK.food).walk * Math.abs((p.walk || 0) - (at || 0));
  }
  // xs: [{p, sc, ...}] → 고르는 순서
  function order(xs, kind, o, salt) {
    const sorted = xs.slice().sort((a, b) => b.sc - a.sc || (a.mv || 0) - (b.mv || 0));
    if (o.seed == null || sorted.length < 2) return sorted;
    // 휠체어·유모차·적게 걷기면 카페도 잘 맞는 곳 위주로 (무작위 폭을 식당만큼 좁혀요)
    const need = o.body && (o.body.wheel || o.body.stroller || o.body.walkHard);
    const k = (need ? PICK.food : PICK[kind]) || PICK.food, top = sorted[0].sc, recent = new Set(o.recent || []);
    const inWin = sorted.filter(x => x.sc >= top - k.window), rest = sorted.filter(x => x.sc < top - k.window);
    const r = rng(o.seed, salt);
    const keyed = inWin.map(x => {
      const wgt = Math.exp((x.sc - top) / k.temp) * (recent.has(x.p.name) ? k.recent : 1);
      return { x, key: Math.pow(r(), 1 / wgt) };
    }).sort((a, b) => b.key - a.key).map(y => y.x);
    return keyed.concat(rest);
  }

  // 끝나는 시각 전에 둘 여유: 기차·버스 시각이면 이동 시간까지 (대중교통 50분, 차 30분), 아니면 20분
  const endBuffer = o => o.endTravel ? (o.car ? 30 : 50) : 20;

  /* ---------- 내린 뒤 일정 ---------- */
  // ctx: { o, wd, t(내려서 정리한 뒤 시각), w:{cold,rain,storm}, P:{cafe,food}, used:Set, at, swaps, endBy }
  function planAfter(ctx) {
    const { wd, P, w = {} } = ctx;
    const o = ctx.o.preMeal ? Object.assign({}, ctx.o, { food: null }) : ctx.o;   // 타기 전에 이미 먹었으면 메뉴 조건은 빼요
    const used = ctx.used || new Set(), swaps = ctx.swaps || {};
    let t = ctx.t, at = ctx.at || 0;
    const steps = [], notes = [], cands = [];
    const limit = Math.min(DAY_END, o.endBy != null ? o.endBy - endBuffer(o) : DAY_END);
    const choose = (kind, list, base, idx) => {
      const pool = stay => (list || []).filter(p => !used.has(p.name) && !blocked(p, kind, o)).map(p => {
        const mv = Math.max(2, Math.abs((p.walk || 0) - at)), st = r10(t + mv);
        return { p, mv, st, sc: fitScore(p, kind, o, w, at) };
      }).filter(x => openAt(x.p, wd, x.st, stay) && x.st + stay <= limit);
      let stay = STAY[kind], ok = pool(stay);
      // 끝나는 시각(기차 등) 때문에 식사가 안 들어가면 식사만 1시간으로 줄여서 넣어요
      if (!ok.length && kind === "food" && o.endBy != null) { stay = 60; ok = pool(stay); if (ok.length) notes.push("떠나는 시각에 맞춰 식사는 1시간으로 잡았어요."); }
      if (!ok.length) return false;
      const must = (o.must || []).filter(n => ok.some(x => x.p.name === n));
      cands.push({ kind, names: ok.slice().sort((a, b) => b.sc - a.sc || a.mv - b.mv).slice(0, kind === "cafe" ? 15 : 8).map(x => x.p.name) });
      ok = order(ok, kind, o, `${kind}${idx}${t}`);
      if (must.length) ok = [...ok.filter(x => x.p.name === must[0]), ...ok.filter(x => x.p.name !== must[0])];   // 손님이 말한 가게 먼저
      const x = ok[(swaps[idx] || 0) % ok.length];
      used.add(x.p.name);
      steps.push({ kind: "move", text: `걸어서 약 ${x.mv}분` });
      t = x.st;
      let b2 = base;
      if (kind === "food" && o.food && !profile(x.p).menus.includes(o.food)) {
        b2 = base.replace(` · ${o.food}`, "") + ` · ${o.food} 가게가 이 시각엔 쉬어서 대신`;
        notes.push(`${o.food} 가게가 그 시각에 문을 닫아 다른 식당을 넣었어요.`);
      }
      steps.push({ kind, time: t, end: t + stay, place: x.p, title: x.p.name, sub: reasonOf(x.p, kind, o, w, b2), alt: ok.length, idx });
      t += stay; at = x.p.walk || 0;
      return true;
    };
    const cold = w.cold || w.rain || w.storm;
    const wantMeal = !o.cafeOnly && !o.noAfter && (o.meal || o.food);
    let ateMeal = false, waited = false;
    if (o.noAfter) return { steps, t, at, ateMeal, notes, cands, waited };
    const foodBase = () => `${mealLabel(r10(t))}${o.food ? ` · ${o.food}` : ""}`;
    const cafeBase = () => cold ? "바닷바람에 식은 몸, 따뜻한 음료로" : "바다 보며 커피 한 잔";
    if (o.cafeHop) {                      // 카페 두 곳 (밥은 말했을 때만 사이에)
      choose("cafe", P.cafe, cafeBase(), 0);
      if (wantMeal) {                      // 카페 → (저녁 시간까지 기다렸다가) 식사 → 카페
        if (!isMeal(r10(t)) && t < 17 * 60) { t = 17 * 60; waited = true; cands.push({ kind: "wait", names: [] }); }
        if (t < 20 * 60) ateMeal = choose("food", P.food, foodBase(), 1);
        choose("cafe", P.cafe, "두 번째 카페 · 분위기를 바꿔 한 곳 더", 2);
      } else choose("cafe", P.cafe, "두 번째 카페 · 분위기를 바꿔 한 곳 더", 1);
    } else if (o.cafeOnly) {
      choose("cafe", P.cafe, "식사 없이 바로 카페로 · " + (cold ? "따뜻한 음료로" : "바다 보며 커피 한 잔"), 0);
    } else if (o.foodFirst && (wantMeal || isMeal(r10(t)))) {
      ateMeal = choose("food", P.food, foodBase().replace(/^(점심|저녁) 식사|^식사/, "식사 먼저"), 0);
      choose("cafe", P.cafe, "식사 뒤 바다 보며 커피 한 잔", 1);
    } else if (o.cafeFirst) {
      choose("cafe", P.cafe, "카페 먼저 · " + cafeBase(), 0);
      if (wantMeal || isMeal(r10(t))) {
        if (!isMeal(r10(t)) && t < 17 * 60 && wantMeal) { t = 17 * 60; waited = true; cands.push({ kind: "wait", names: [] }); }
        if (t < 20 * 60) ateMeal = choose("food", P.food, foodBase(), 1);
      }
    } else if (isMeal(r10(t)) && !(o.preMeal && r10(t) < 15 * 60)) {
      ateMeal = choose("food", P.food, foodBase(), 0);
      choose("cafe", P.cafe, "식사 뒤 바다 보며 커피 한 잔", 1);
    } else {
      choose("cafe", P.cafe, cafeBase(), 0);
      if (!o.cafeOnly && (isMeal(r10(t)) || (!o.preMeal && wantMeal && t < 20 * 60))) {
        if (!isMeal(r10(t)) && t < 17 * 60) { t = 17 * 60; waited = true; cands.push({ kind: "wait", names: [] }); }
        ateMeal = choose("food", P.food, foodBase(), 1);
      }
    }
    if (o.cafeOnly) notes.push("말씀대로 식사는 빼고 카페로 바로 이어 드렸어요.");
    if (o.cafeHop) notes.push("카페 두 곳을 이어서 넣었어요. 서로 다른 분위기의 곳으로 골랐어요.");
    if (o.afterBudget) notes.push(`내린 뒤 ${Math.round(o.afterBudget / 60 * 10) / 10}시간 안에 끝나게 짰어요.`);
    if (wantMeal && !ateMeal && !o.preMeal) notes.push(o.endBy != null ? "끝나는 시각 안에 식사를 넣을 시간이 모자라요." : "말씀하신 식사는 이 시간대에 문 연 가게가 없어 넣지 못했어요. 시간대를 바꿔 보세요.");
    if (o.endBy != null) notes.push(o.endTravel ? `${fmt(o.endBy)} ${o.car ? "출발" : "기차·버스"}에 맞춰 ${o.car ? "" : "강릉역·터미널까지 버스 시간(약 35분)과 "}여유를 두고 ${fmt(o.endBy - endBuffer(o))}까지 끝냈어요.` : `${fmt(o.endBy)}까지 떠날 수 있게 20분 여유를 두고 끝냈어요.`);
    return { steps, t, at, ateMeal, notes, cands, waited };
  }

  // 손님이 빼 달라고 한 가게·메뉴 ("하슬라가배는 가봤어요", "대게는 어제 먹었어요")
  function blocked(p, kind, o) {
    if ((o.exclude || []).includes(p.name)) return true;
    if ((kind === "cafe" && o.noCafe) || (kind === "food" && o.noFood)) return true;   // "카페는 말고", "식당 빼고"
    if (kind === "food" && (o.noMenu || []).length) { const ms = profile(p).menus; if (ms.length && ms.every(m => o.noMenu.includes(m))) return true; }
    return false;
  }

  // 받침 따라 조사 ("미술관은", "아라나비는", "아라나비를")
  function josa(w, a, b) { const t = String(w || "").replace(/[\s)\]]+$/, ""), c = t.charCodeAt(t.length - 1); const jong = c >= 0xAC00 && c <= 0xD7A3 ? (c - 0xAC00) % 28 > 0 : /[013678]$/.test(t); return w + (jong ? a : b); }

  /* ---------- 주변 관광지 넣기 ---------- */
  const md = d => d ? `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : "";
  const ymd = d => d ? `${d.getFullYear()}-${md(d)}` : "";
  function spotOpen(p, wd, t, date) {
    if (p.always) {                                                       // 해변처럼 언제나 갈 수 있는 곳
      const m = date ? date.getMonth() + 1 : 6, dark = p.dayOnly ? (m >= 4 && m <= 9 ? 19 * 60 + 30 : 17 * 60 + 30) : 21 * 60;   // 해변은 해 지기 전까지 (어림)
      return t >= 8 * 60 && t + (p.stay || 40) <= dark;
    }
    if (!p.hours) return false;
    if (date && (p.closed || []).some(x => x === md(date) || x === ymd(date))) return false;
    const m = date ? date.getMonth() + 1 : 0;
    const hrs = (p.winter && p.winter.months.includes(m)) ? p.winter.hours : p.hours;
    return openAt(Object.assign({}, p, { hours: hrs }), wd, t, p.stay || 60);
  }
  function spotScore(p, o, w) {
    const tg = new Set(p.tags || []); let sc = 0;
    if ((o.spots || []).includes(p.name)) sc += 100;
    if (w.cold || w.rain || w.storm) sc += tg.has("indoor") ? 6 : tg.has("walk") ? -8 : -4;
    if (tg.has("walk") && !(o.spots || []).includes(p.name)) sc -= 3;      // 해변 산책은 말했을 때 위주로
    if (o.kid || o.party === "family") sc += tg.has("kids") ? 4 : 0;
    if (o.senior || o.party === "senior") sc += tg.has("indoor") ? 3 : tg.has("active") ? -3 : 0;
    if (o.party === "couple" || o.party === "friends") sc += tg.has("active") ? 2 : 1;
    const b = o.body || {};
    if (b.walkHard || b.wheel || b.stroller) sc += tg.has("active") ? -4 : tg.has("indoor") ? 2 : 0;
    if (b.pregnant) sc += tg.has("active") ? -20 : 0;
    if (o.wants && o.wants.photo) sc += tg.has("photo") ? 2 : 0;
    return sc;
  }
  function chooseSpot(ctx, t, at, used, limit, onlyNamed) {
    const { o, wd, P, w = {}, date } = ctx;
    const xs = (P.sights || []).filter(p => (p.hours || p.always) && !used.has(p.name) && !(o.exclude || []).includes(p.name) && (!onlyNamed || (o.spots || []).includes(p.name))).map(p => {
      const buf = p.moveBuffer || 15, st = r10(t + buf);
      return { p, buf, st, sc: spotScore(p, o, w) };
    }).filter(x => spotOpen(x.p, wd, x.st, date) && x.st + (x.p.stay || 60) <= limit && x.sc > -10);
    if (!xs.length) return null;
    xs.sort((a, b) => b.sc - a.sc || a.buf - b.buf);
    const x = xs[0];
    return { x, steps: [
      { kind: "move", text: `이동 여유 ${x.buf}분 (걷는 시간은 지도에서 확인해 주세요)` },
      { kind: "spot", time: x.st, end: x.st + (x.p.stay || 60), place: x.p, title: x.p.name,
        sub: [(o.spots || []).includes(x.p.name) ? "말씀하신 곳" : (w.cold || w.rain || w.storm) && (x.p.tags || []).includes("indoor") ? "날씨와 상관없이 실내에서" : (x.p.tags || []).includes("kids") && (o.kid || o.party === "family") ? "아이와 함께 체험" : "주변 관광지", x.p.fee].filter(Boolean).join(" · ") }
    ] };
  }
  // 관광지·하루 종일·점심과 저녁 둘 다가 들어간 내린 뒤 일정 (아니면 null → 보통 일정)
  function planAfterPlus(ctx) {
    const o = ctx.o, w = ctx.w || {};
    const named = (o.spots || []).length > 0, wantSpot = named || o.spotAny || o.longDay || w.storm || w.noBoat;
    if (!wantSpot && !o.twoMeals) return null;
    const used = ctx.used || new Set(), steps = [], notes = [], cands = [];
    let t = ctx.t, at = ctx.at || 0, ateMeal = false, waited = false, spotDone = false;
    const limit = Math.min(DAY_END, o.endBy != null ? o.endBy - endBuffer(o) : DAY_END);
    let gotNamed = false, altName = "";
    const trySpot = () => {
      let r = named ? chooseSpot(ctx, t, at, used, limit, true) : null;
      if (r) gotNamed = true; else r = chooseSpot(ctx, t, at, used, limit, false);
      if (!r) return false;
      if (named && !gotNamed) altName = r.x.p.name;
      steps.push(...r.steps); used.add(r.x.p.name); t = r.x.st + (r.x.p.stay || 60); return true;
    };
    // 말한 관광지를 못 넣은 이유: 그날 쉬는지, 마감이 가까운지
    const whyNot = () => o.spots.map(nm => {
      const p = (ctx.P.sights || []).find(x => x.name === nm); if (!p) return `${josa(nm, "은", "는")} 자료가 없어요`;
      const open = [8, 10, 12, 14, 16].some(h => spotOpen(p, ctx.wd, h * 60, ctx.date));
      if (p.always) return `${josa(nm, "은", "는")} 해가 진 뒤라 걷기 어려워`;
      return open ? `${josa(nm, "은", "는")} 마감(${p.hoursText ? p.hoursText.split(/[,(]/)[0] : "운영 시간"})이 가까워` : `${josa(nm, "은", "는")} 그날 쉬는 날이라`;
    }).join(", ");
    const lunchNow = isMeal(r10(t)) && t < 14 * 60 && !o.cafeOnly && (o.meal || o.food || o.twoMeals || o.longDay);
    // 말한 관광지를 더 넣기 ("미술관이랑 컵박물관 묶어 주세요" → 둘 다)
    const moreNamed = () => { let n = 0; while (named && o.spots.some(nm => !used.has(nm)) && n < 3) { const r = chooseSpot(ctx, t, at, used, limit, true); if (!r) break; steps.push(...r.steps); used.add(r.x.p.name); t = r.x.st + (r.x.p.stay || 60); at = 0; n++; } };
    if ((named && !lunchNow) || w.storm || w.noBoat) { spotDone = trySpot(); if (spotDone) moreNamed(); }   // 말한 곳·특보 날·요트 뺀 날은 먼저 (점심때면 밥 먼저)
    const run = (oo) => { const r = planAfter(Object.assign({}, ctx, { o: oo, t, at, used })); steps.push(...r.steps); notes.push(...r.notes); cands.push(...(r.cands || [])); t = r.t; at = r.at; ateMeal = ateMeal || r.ateMeal; waited = waited || r.waited; return r; };
    // 관광지를 원하면서 내린 뒤 카페·식당까지 마치면 문을 닫을 것 같을 때 → 관광지 먼저
    if (!spotDone && (o.spotAny || o.longDay || named) && !lunchNow) {
      const now1 = chooseSpot(ctx, t, at, used, limit, named), later = chooseSpot(ctx, t + 100, at, used, limit, named);
      if (now1 && !later) spotDone = trySpot();
    }
    const r1 = run(o);
    if (!spotDone && wantSpot) spotDone = trySpot();
    if (spotDone) moreNamed();
    // 하루 종일·점심과 저녁 둘 다: 저녁 식사 전이면 한 바퀴 더 (카페 → 저녁)
    const ateDinner = steps.some(x => x.kind === "food" && x.time >= 16 * 60 + 30);
    if ((o.longDay || o.twoMeals) && t < 19 * 60 && !o.noAfter && !ateDinner) {
      const before = steps.length;
      if (t >= 16 * 60 && t < 17 * 60) { t = 17 * 60; waited = true; }          // 조금만 기다렸다 바로 저녁
      run(Object.assign({}, o, { meal: !o.cafeOnly, cafeOnly: !!o.cafeOnly, cafeHop: false, foodFirst: t >= 17 * 60 && !o.cafeOnly, cafeFirst: false, preMeal: false, food: (o.twoMeals && r1.ateMeal) ? null : o.food }));
      if (steps.length > before) notes.push(o.twoMeals ? "점심과 저녁을 모두 넣었어요." : "하루 종일 머무는 일정이라 저녁까지 이어서 짰어요.");
    }
    if (named && !spotDone) notes.push(`${whyNot()} 넣지 못했어요.`);
    else if (!spotDone && o.spotAny && !o.preSpot) notes.push("관광지는 문 여는 시간과 맞지 않아 넣지 못했어요. 대부분 17~18시에 닫아요.");
    else if (named && !gotNamed && altName) notes.push(`${whyNot()} 대신 ${josa(altName, "을", "를")} 넣었어요.`);
    else if (spotDone && !named) notes.push(w.storm ? "요트가 어려운 날이라 실내 관광지로 비는 시간을 채웠어요." : w.noBoat ? "요트 대신 주변 관광지를 넣었어요." : "주변 관광지를 함께 넣었어요.");
    if (named && o.spots.some(nm => !used.has(nm)) && spotDone) notes.push(`${josa(o.spots.filter(nm => !used.has(nm)).join(", "), "은", "는")} 문 여는 시간과 맞지 않아 넣지 못했어요.`);
    return { steps, t, at, ateMeal, waited, cands, notes: [...new Set(notes)].filter(n => !(ateMeal && /식사.*넣지 못했어요/.test(n))) };
  }

  /* ---------- 타기 전 식사 ---------- */
  function planBefore(ctx) {
    const { o, wd, P, dep, w = {} } = ctx, swaps = ctx.swaps || {};
    const ok = (P.food || []).filter(p => !blocked(p, "food", o)).map(p => {
      const mv = Math.max(2, p.walk || 0), st = Math.floor((dep - 60 - STAY.food - mv) / 10) * 10;
      return { p, mv, st, sc: fitScore(p, "food", o, w, 0) };
    }).filter(x => x.st >= 7 * 60 && openAt(x.p, wd, x.st, STAY.food));
    if (!ok.length) return null;
    const cands = ok.slice().sort((a, b) => b.sc - a.sc || a.mv - b.mv).slice(0, 8).map(y => y.p.name);
    const ord = order(ok, "food", o, `pre${dep}`);
    const x = ord[(swaps.pre || 0) % ord.length];
    return { x, cands, alt: ok.length,
      step: { kind: "food", time: x.st, end: x.st + STAY.food, place: x.p, title: x.p.name,
        sub: reasonOf(x.p, "food", o, w, `${x.st < 15 * 60 ? "점심" : "식사"} 먼저${o.food ? ` · ${o.food}` : ""}`), alt: ok.length, idx: "pre" },
      move: { kind: "move", text: `마리나까지 걸어서 약 ${x.mv}분` } };
  }

  /* ---------- 요트 순위 (사이트 index.html 의 rankYachts 가 이걸 불러요) ---------- */
  const durMin = s => { const t = String(s || ""); const h = t.match(/(\d+)\s*시간/), m = t.match(/(\d+)\s*분/); return (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0) || 60; };
  // 요트 값: 1인 요금이면 사람 수만큼, 전세는 그대로
  function yachtCost(e, o) {
    const m = String(e.price || "").match(/([\d,]+)\s*원/); if (!m) return null;
    const p = Number(m[1].replace(/,/g, "")), ppl = Math.max(1, o.people || 2), perPrice = /^1인/.test(e.price || "");
    let total = perPrice ? p * ppl : p;
    if (!perPrice && e.extra && ppl > e.extra.base) total += (ppl - e.extra.base) * e.extra.per;   // 루나로사 전세: 9명부터 1인당 추가
    const per = Math.round(total / ppl);
    let fits = null, over = 0;
    if (o.budget) { const lim = o.budget.per ? o.budget.amount : o.budget.amount; const val = o.budget.per ? per : total; fits = val <= lim; over = Math.max(0, val - lim); }
    return { total, per, ppl, fits, over };
  }
  function rankYachts(o, D, hooks) {
    const tag = (e, t) => (e.tags || []).includes(t);
    const price = e => { const m = String(e.price || "").match(/([\d,]+)\s*원/); return m ? Number(m[1].replace(/,/g, "")) : 1e9; };
    const ord = id => (D.companies || []).findIndex(c => c.id === id);
    const list = (D.experiences || []).filter(e => e.type !== "special").map(e => {
      let s = 0;
      const pet = o.pet || o.party === "pet";
      const wantPrivate = o.private || pet || (o.people || 0) >= 9;
      if (pet) s += tag(e, "반려동물 동반") ? 100 : -100;
      if (o.company) s += e.company === o.company ? 60 : 0;
      if ((o.noCompany || []).includes(e.company)) s -= 200;                  // "○○는 작년에 탔으니 다른 데로"
      const w = o.wants || {}, b = o.body || {};
      if (o.senior || o.kid || b.pregnant || b.water || b.walkHard || w.shortRide) s += durMin(e.duration) <= 60 ? 12 : -6;
      if (w.longRide) s += durMin(e.duration) >= 120 ? 15 : 0;
      s += (e.type === "private") === !!wantPrivate ? 20 : -20;
      if (o.slot === "am") s += tag(e, "오전") ? 30 : tag(e, "노을 시간대") ? -30 : 0;
      if (o.slot === "sunset") s += tag(e, "노을 시간대") ? 30 : -30;
      if (o.slot === "pm") s += (!tag(e, "오전") && !tag(e, "노을 시간대")) ? 30 : -10;
      if (o.wine) s += /와인/.test(e.name) ? 40 : 0;
      if (o.swim) s += /수영/.test(e.name) ? 40 : -5;
      if (o.sick) s += durMin(e.duration) <= 60 ? 10 : -10;
      if (o.cheap) s -= price(e) / 20000;
      if (o.budget) { const c = yachtCost(e, o); if (c) s += c.fits ? 25 : -70 - c.over / 10000; }
      if (e.months && o.month && !e.months.includes(o.month)) s -= 300;          // 운영하지 않는 달 (예: 수영 코스는 7~8월만)
      if (hooks && hooks.extra) s += hooks.extra(e, o) || 0;
      return { e, s, p: price(e), c: ord(e.company) };
    });
    return list.sort((a, b) => b.s - a.s || a.p - b.p || a.c - b.c).map(x => x.e);
  }

  /* ---------- 추천만 보여 주기 ---------- */
  // 언제 기준으로 볼지: 말한 시각 > 시간대 > 문장 속 '점심·저녁' > 지금
  function recTime(o, now) {
    if (o.time != null) return o.time;
    if (o.mode !== "yacht" && /아침|모닝|새벽/.test(String(o.q || ""))) return 9 * 60 + 30;
    if (o.slot === "am") return o.mode === "yacht" ? 600 : 11 * 60 + 20;
    if (o.slot === "pm") return o.mode === "yacht" ? 840 : 15 * 60 + 20;
    if (o.slot === "sunset") return o.mode === "yacht" ? 990 : 18 * 60 + 20;
    const q = String(o.q || "");
    if (/저녁|디너|밤/.test(q)) return 18 * 60 + 30;
    if (/점심|브런치|낮/.test(q)) return 12 * 60;
    if ((o.day || 0) === 0 && now) return r10(now.getHours() * 60 + now.getMinutes());
    return 14 * 60;
  }
  const CAFE_PREFS = ["none", "view", "bakery", "dessert", "quiet", "photo", "coffee", "work", "rooftop", "early", "indoor", "cheap"];
  const FOOD_MENUS = ["대게", "회", "버거", "돈까스", "닭강정", "미역국", "피자", "꼬치"];
  const FOOD_WANTS = ["beer", "view", "quiet", "cheap", "indoor", "early"];
  const FOOD_PREFS = ["none", ...FOOD_MENUS, ...FOOD_WANTS];
  // 몸·이동 조건 (카페·식당 추천): 적게 걷기 · 휠체어 · 유모차 · 임산부
  const NEEDS = ["walkHard", "wheel", "stroller", "pregnant"];
  function needOf(o) {
    const on = Object.keys(o.body || {}).filter(k => o.body[k] && k !== "sick");
    return on.length === 0 ? "none" : on.length === 1 && NEEDS.includes(on[0]) ? on[0] : null;
  }
  const YACHT_PREFS = ["none", "cheap", "private", "wine", "swim", "short", "long"];
  function recPref(kind, o) {
    const w = o.wants || {};
    if (kind === "cafe") {
      const on = CAFE_PREFS.slice(1).filter(k => k === "bakery" ? (o.bakery || w.bakery) : w[k]);
      return on.length === 0 ? "none" : on.length === 1 ? on[0] : null;
    }
    if (kind === "food") {
      const on = [o.food, ...FOOD_WANTS.filter(k => w[k])].filter(Boolean);
      return on.length === 0 ? "none" : on.length === 1 ? on[0] : null;
    }
    if (o.sick) return null;
    const on = [o.cheap && "cheap", o.private && "private", o.wine && "wine", o.swim && "swim", w.shortRide && "short", w.longRide && "long"].filter(Boolean);
    return on.length === 0 ? "none" : on.length === 1 ? on[0] : null;
  }
  // 표로 바로 낼 수 있는지 (취향 하나 + 특별한 몸 상태·가게 이름 없음)
  function simpleRec(kind, o) {
    const allowed = kind === "cafe" ? CAFE_PREFS : kind === "food" ? FOOD_WANTS : ["wine", "swim", "private", "cheap", "longRide", "shortRide"];
    const extra = Object.keys(o.wants || {}).filter(k => o.wants[k] && !allowed.includes(k) && !(kind === "cafe" && k === "bakery"));
    if (o.company || (o.noCompany || []).length || (o.car && (o.wants || {}).beer) || (kind !== "cafe" && o.bakery)) return false;
    if (kind === "yacht" && (o.budget || (o.people || 0) > 8 || o.time != null)) return false;
    if ((o.exclude && o.exclude.length) || (o.noMenu && o.noMenu.length) || o.mixed) return false;
    const need = kind === "yacht" ? (Object.keys(o.body || {}).some(k => o.body[k]) ? null : "none") : needOf(o);
    if (need == null || (need !== "none" && recPref(kind, o) !== "none")) return false;   // 몸 조건 표는 취향 없음일 때만
    return recPref(kind, o) != null && !extra.length
      && !(o.must && o.must.length) && !(o.kid && o.party !== "family") && !(o.senior && o.party !== "senior");
  }
  const HOURS = { from: 9, n: 13 };     // 9시 ~ 21시, 한 시간 단위
  function keyRec(kind, o, wd, min, w) {
    const pi = DIM.party.indexOf(partyDim(o)), wi = DIM.weather.indexOf(weatherClass(w));
    const pref = recPref(kind, o);
    if (kind === "yacht") {
      const si = ["none", "am", "pm", "sunset"].indexOf(o.slot || "none"), fi = YACHT_PREFS.indexOf(pref);
      const ppl = !o.people ? 0 : o.people <= 2 ? 0 : o.people <= 8 ? 1 : 2;
      if (si < 0 || fi < 0 || pi < 0) return -1;
      return (((si * DIM.party.length + pi) * YACHT_PREFS.length + fi) * 3 + ppl);
    }
    const need = needOf(o);
    const prefs = need && need !== "none" ? NEEDS : kind === "cafe" ? CAFE_PREFS : FOOD_PREFS, fi = prefs.indexOf(need && need !== "none" ? need : pref);
    const h = Math.floor(min / 60) - HOURS.from;
    if (h < 0 || h >= HOURS.n || fi < 0 || pi < 0 || wi < 0) return -1;
    return ((((wd * HOURS.n + h) * DIM.party.length + pi) * prefs.length + fi) * DIM.weather.length + wi);
  }
  function lookupRec(kind, key) {
    const C = root.COURSE_RECS; if (!C || key < 0) return null;
    const code = (C[kind] || "").substr(key * C.w, C.w);
    if (!code || code.length < C.w) return null;
    const v = C.values[parseInt(code, 36)];
    return v == null ? null : v === "" ? [] : v.split(",").map(n => parseInt(n, 36));
  }
  // 카페·식당 추천: [{p, open, sc, why:[...]}] (그 시각에 연 곳 먼저, 비슷하면 무작위)
  function recommend(ctx) {
    const { kind, o, wd, min, w = {}, P, n = 5 } = ctx;
    const list = (kind === "cafe" ? P.cafe : P.food) || [];
    let pool = null, fromTable = false;
    if (simpleRec(kind, o)) {
      const need = needOf(o), tab = need && need !== "none" ? kind + "Need" : kind;
      const ids = lookupRec(tab, keyRec(kind, o, wd, Math.max(min, HOURS.from * 60), w));
      if (ids) { pool = ids.map(i => list[i]).filter(Boolean); fromTable = true; }
    }
    const stay = STAY[kind];
    const all = list.filter(p => !blocked(p, kind, o)).map(p => ({ p, open: openAt(p, wd, min, stay), sc: fitScore(p, kind, o, w, 0) }));
    let open = all.filter(x => x.open);
    const same = pool && pool.length === open.length && pool.every(p => open.some(x => x.p === p));
    if (same) open = pool.map(p => open.find(x => x.p === p));
    else fromTable = false;
    // 손님이 말한 가게는 맨 앞
    const must = new Set(o.must || []);
    const ordered = order(open, kind, o, `rec${kind}${wd}${min}`);
    const ranked = [...ordered.filter(x => must.has(x.p.name)), ...ordered.filter(x => !must.has(x.p.name))];
    const closed = all.filter(x => !x.open).sort((a, b) => b.sc - a.sc);
    // 말한 가게는 그 시각에 닫혀 있어도 맨 앞에 보여 줘요 (닫힘 표시와 함께)
    const pick = [...ranked.filter(x => must.has(x.p.name)), ...closed.filter(x => must.has(x.p.name)), ...ranked.filter(x => !must.has(x.p.name))].slice(0, Math.max(n, must.size));
    if (pick.length < n) pick.push(...closed.filter(x => !must.has(x.p.name)).slice(0, n - pick.length));
    return { items: pick.map(x => ({ p: x.p, open: x.open, sc: x.sc, why: score(x.p, kind, o, w).why.filter(t => TAG_TEXT[t] || t === "menu").slice(0, 3) })), openCount: open.length, fromTable };
  }
  function recommendYachts(ctx) {
    const { o, D, n = 5 } = ctx;
    let ranked = null, fromTable = false;
    if (simpleRec("yacht", o)) {
      const ids = lookupRec("yacht", keyRec("yacht", o, 0, 0, {}));
      if (ids && ids.length) { ranked = ids.map(i => D.experiences[i]).filter(Boolean); fromTable = true; }
    }
    if (!ranked) ranked = rankYachts(o, D, ctx.hooks);
    if (o.month) ranked = ranked.filter(e => !e.months || e.months.includes(o.month));   // 운영하지 않는 달은 빼요
    // 반려동물이면 동반 가능한 코스만
    if (o.pet || o.party === "pet") { const ok = ranked.filter(e => (e.tags || []).includes("반려동물 동반")); if (ok.length) ranked = ok; }
    // 업체를 골고루: 업체마다 가장 잘 맞는 코스 하나씩 먼저, 그다음 나머지 (업체를 말했으면 그대로)
    if (!o.company) {
      const seen = new Set(), first = [], rest = [];
      for (const e of ranked) (seen.has(e.company) ? rest : (seen.add(e.company), first)).push(e);
      ranked = first.concat(rest);
    }
    return { items: ranked.slice(0, n), fromTable };
  }

  /* ---------- 미리 계산 표 ---------- */
  const DIM = {
    party: ["couple", "family", "senior", "friends", "group", "solo", "pet"],
    food: ["", "meal", "대게", "회", "버거", "돈까스", "닭강정", "미역국", "피자", "꼬치", "빵", "cafeOnly", "cafeHop"],
    weather: ["normal", "cold", "rain"],
    after: { from: 600, step: 30, n: 24 },     // 10:00 ~ 21:30
    before: { from: 600, step: 30, n: 19 }     // 10:00 ~ 19:00 출항
  };
  // 표로 바로 낼 수 있는 단순한 조건인지 (특별 요청이 있으면 그 자리에서 계산)
  function simple(o) {
    const extra = Object.keys(o.wants || {}).filter(k => o.wants[k] && !["wine", "swim", "private", "cheap", "longRide", "shortRide", "bakery"].includes(k));
    return !extra.length && !Object.keys(o.body || {}).some(k => o.body[k] && k !== "sick") && o.endBy == null && !o.noAfter
      && !(o.must && o.must.length) && !o.foodFirst && !o.cafeFirst && !o.afterBudget && !(o.cafeOnly && (o.food || o.meal)) && !(o.cafeHop && (o.food || o.meal))
      && !(o.kid && o.party !== "family") && !(o.senior && o.party !== "senior")
      && !(o.spots && o.spots.length) && !o.spotAny && !o.longDay && !o.twoMeals && !(o.exclude && o.exclude.length) && !(o.noMenu && o.noMenu.length) && !o.mixed && o.arriveAt == null && !o.noCafe && !o.noFood && !o.noYacht;
  }
  const foodDim = o => o.cafeHop && !o.food && !o.meal ? "cafeHop" : o.cafeOnly ? "cafeOnly" : o.food ? o.food : o.bakery ? "빵" : o.meal ? "meal" : "";
  const partyDim = o => o.pet ? "pet" : (o.party || "couple");
  function keyAfter(o, wd, t, w) {
    const b = Math.floor((t - DIM.after.from) / DIM.after.step);
    if (b < 0 || b >= DIM.after.n) return -1;
    const pi = DIM.party.indexOf(partyDim(o)), fi = DIM.food.indexOf(foodDim(o)), wi = DIM.weather.indexOf(weatherClass(w));
    if (pi < 0 || fi < 0 || wi < 0) return -1;
    return ((((wd * DIM.after.n + b) * DIM.party.length + pi) * DIM.food.length + fi) * DIM.weather.length + wi);
  }
  function keyBefore(o, wd, dep) {
    const b = Math.floor((dep - DIM.before.from) / DIM.before.step);
    if (b < 0 || b >= DIM.before.n) return -1;
    const FB = DIM.food.slice(1, 11), pi = DIM.party.indexOf(partyDim(o)), fi = FB.indexOf(foodDim(o) || "meal");
    if (pi < 0 || fi < 0) return -1;
    return (((wd * DIM.before.n + b) * DIM.party.length + pi) * FB.length + fi);
  }
  // 표에서 꺼내기: [{kind, names:[...]}] 또는 null
  function lookup(which, key) {
    const C = root.COURSE_CASES;
    if (!C || key < 0) return null;
    const wdt = C.w || 2, idx = C[which], code = idx && idx.substr(key * wdt, wdt);
    if (!code || code.length < wdt) return null;
    const v = C.values[parseInt(code, 36)];
    if (v == null) return null;
    if (v === "") return [];
    return v.split(";").map(part => {
      const [k, ...ns] = part.split(",");
      return { kind: k === "f" ? "food" : k === "c" ? "cafe" : "wait", names: ns.map(n => C.places[parseInt(n, 36)]) };
    });
  }
  // 표의 추천 순서를 그대로 쓰되, 실제 시각에 열려 있는지 다시 확인
  function planAfterFast(ctx) {
    const { wd, w = {} } = ctx;
    const o = ctx.o.preMeal ? Object.assign({}, ctx.o, { food: null }) : ctx.o;
    if (!simple(o)) return null;
    const key = keyAfter(o, wd, ctx.t, w);
    const t0 = DIM.after.from + Math.floor((ctx.t - DIM.after.from) / DIM.after.step) * DIM.after.step;
    if (isMeal(r10(t0)) !== isMeal(r10(ctx.t))) return null;   // 식사 시간 경계면 그 자리에서 계산
    const rows = lookup("after", key);
    if (!rows) return null;
    const used = new Set(ctx.used || []), swaps = ctx.swaps || {};   // 실패하면 원래 목록을 건드리지 않게 복사
    let t = ctx.t, at = ctx.at || 0, ateMeal = false, waited = false, i = 0;
    const steps = [], all = [...(ctx.P.cafe || []), ...(ctx.P.food || [])];
    const cold = w.cold || w.rain || w.storm;
    for (const r of rows) {
      if (r.kind === "wait") { if (t < 17 * 60) { t = 17 * 60; waited = true; } continue; }
      // 카페는 15곳뿐이라 표의 후보 대신 전체에서 다시 골라요 (첫 카페가 무작위로 바뀌면 두 번째 후보도 달라지니까)
      const list = (r.kind === "cafe" ? (ctx.P.cafe || []) : r.names.map(n => all.find(p => p.name === n)).filter(Boolean)).filter(p => !used.has(p.name));
      let ok = list.map(p => ({ p, mv: Math.max(2, Math.abs((p.walk || 0) - at)) })).map(x => Object.assign(x, { st: r10(t + x.mv), sc: fitScore(x.p, r.kind, o, w, at) }))
        .filter(x => openAt(x.p, wd, x.st, STAY[r.kind]) && x.st + STAY[r.kind] <= DAY_END);
      if (!ok.length) return null;            // 표와 실제 시각이 어긋나면 그 자리에서 계산
      ok = order(ok, r.kind, o, `${r.kind}${i}${t}`);
      const x = ok[(swaps[i] || 0) % ok.length];
      used.add(x.p.name);
      steps.push({ kind: "move", text: `걸어서 약 ${x.mv}분` });
      t = x.st;
      const miss = r.kind === "food" && o.food && !profile(x.p).menus.includes(o.food);
      const base = r.kind === "food" ? `${mealLabel(t)}${o.food ? (miss ? ` · ${o.food} 가게가 이 시각엔 쉬어서 대신` : ` · ${o.food}`) : ""}`
        : o.cafeHop && i > 0 ? "두 번째 카페 · 분위기를 바꿔 한 곳 더"
        : o.cafeOnly ? "식사 없이 바로 카페로 · " + (cold ? "따뜻한 음료로" : "바다 보며 커피 한 잔")
        : i === 0 ? (cold ? "바닷바람에 식은 몸, 따뜻한 음료로" : "바다 보며 커피 한 잔") : "식사 뒤 바다 보며 커피 한 잔";
      steps.push({ kind: r.kind, time: t, end: t + STAY[r.kind], place: x.p, title: x.p.name, sub: reasonOf(x.p, r.kind, o, w, base), alt: ok.length, idx: i });
      t += STAY[r.kind]; at = x.p.walk || 0;
      if (r.kind === "food") ateMeal = true;
      i++;
    }
    // 표를 만든 시각과 실제 시각 차이로, 카페 뒤 식사 시간에 걸치게 되면 그 자리에서 계산
    if (!o.cafeOnly && !o.cafeHop && !ateMeal && isMeal(r10(t)) && t < 20 * 60) return null;
    if (ctx.used) for (const n of used) ctx.used.add(n);
    const notes = [];
    if (o.cafeOnly) notes.push("말씀대로 식사는 빼고 카페로 바로 이어 드렸어요.");
    if (o.cafeHop) notes.push("카페 두 곳을 이어서 넣었어요. 서로 다른 분위기의 곳으로 골랐어요.");
    return { steps, t, at, ateMeal, notes, cands: rows, waited, fromTable: true };
  }

  function planBeforeFast(ctx) {
    const { o, wd, dep, w = {} } = ctx, swaps = ctx.swaps || {};
    if (!simple(o)) return null;
    const rows = lookup("before", keyBefore(o, wd, dep));
    if (!rows || !rows.length) return null;
    let ok = rows[0].names.map(n => (ctx.P.food || []).find(p => p.name === n)).filter(Boolean).map(p => {
      const mv = Math.max(2, p.walk || 0), st = Math.floor((dep - 60 - STAY.food - mv) / 10) * 10;
      return { p, mv, st, sc: fitScore(p, "food", o, w, 0) };
    }).filter(x => x.st >= 7 * 60 && openAt(x.p, wd, x.st, STAY.food));
    if (!ok.length) return null;
    ok = order(ok, "food", o, `pre${dep}`);
    const x = ok[(swaps.pre || 0) % ok.length];
    return { x, cands: rows[0].names, alt: ok.length, fromTable: true,
      step: { kind: "food", time: x.st, end: x.st + STAY.food, place: x.p, title: x.p.name,
        sub: reasonOf(x.p, "food", o, w, `${x.st < 15 * 60 ? "점심" : "식사"} 먼저${o.food ? ` · ${o.food}` : ""}`), alt: ok.length, idx: "pre" },
      move: { kind: "move", text: `마리나까지 걸어서 약 ${x.mv}분` } };
  }

  root.YF = { planAfterPlus, chooseSpot, spotOpen, blocked, normalize, qwertyToHangul, fuzzyWord, yachtCost, NEEDS, needOf, rankYachts, recommend, recommendYachts, recTime, recPref, simpleRec, keyRec, CAFE_PREFS, FOOD_PREFS, YACHT_PREFS, REC_HOURS: HOURS, durMin, endBuffer, planBeforeFast, order, fitScore, rng, PICK, parse, score, profile, planAfter, planAfterFast, planBefore, openAt, simple, keyAfter, keyBefore, lookup, weatherClass,
    DIM, STAY, hm, fmt, r10, isMeal, TAG_TEXT, PARTY_LABEL };
})(typeof window !== "undefined" ? window : globalThis);
