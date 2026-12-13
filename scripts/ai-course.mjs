// 요트핏 AI 문장 시험 (GitHub Actions에서 자동으로 돌아가요)
// 1) AI가 손님이 쓸 법한 코스 문장을 만들어요
// 2) 사이트의 규칙 방식 코스 짜기에 그대로 넣어 봐요
// 3) AI가 "제대로 알아들었는지" 채점해요 → ai-data/ 에 쌓여요 (규칙 고칠 때 써요)
// 키: 저장소 Settings → Secrets and variables → Actions → MR_KEY (키는 로그에 절대 안 찍혀요)
import fs from "node:fs";
import vm from "node:vm";
import { execSync } from "node:child_process";

const KEY = (process.env.MR_KEY || "").trim().replace(/^["']|["']$/g, "").trim();
const BASE = (process.env.MR_BASE_URL || "https://monogpt.kr/api/monorouter/v1").replace(/\/$/, "");
const MODELS = (process.env.MR_MODEL || "claude-sonnet-4-6,claude-haiku-4.5").split(",").map(s => s.trim()).filter(Boolean);
const RUN_MIN = Number(process.env.RUN_MINUTES || 330);   // 한 번 실행에 최대 5시간 30분
const PARALLEL = Number(process.env.PARALLEL || 3);
const DIR = "ai-data", STOP = DIR + "/STOP.txt";

if (!KEY) { console.log("MR_KEY가 아직 없어요. 저장소 Secrets에 넣으면 다음 예약 때 자동으로 시작해요."); process.exit(0); }
if (fs.existsSync(STOP)) { console.log("멈춤 표시가 있어요: " + fs.readFileSync(STOP, "utf8").trim()); process.exit(0); }
fs.mkdirSync(DIR, { recursive: true });
console.log(`키 확인: 길이 ${KEY.length}자, 앞 ${KEY.slice(0, 3)}…, 빈칸 ${/\s/.test(KEY) ? "있음" : "없음"}, 주소 ${BASE}`);

// ---------- 사이트 코스 엔진을 브라우저 없이 올리기 ----------
function loadSite() {
  const html = fs.readFileSync("index.html", "utf8");
  const el = () => new Proxy(function () {}, { get: (t, k) => k === "style" || k === "dataset" || k === "classList" ? el() : k === "querySelectorAll" ? () => [] : k === Symbol.toPrimitive ? () => "" : el(), set: () => true, apply: () => el() });
  const doc = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: () => el(), body: el(), documentElement: el(), title: "" };
  const ctx = { document: doc, location: { hash: "#/", href: "", search: "" }, history: { replaceState() {} }, navigator: {}, console: { log() {}, warn() {}, error() {} },
    setInterval() {}, setTimeout, clearTimeout, fetch: () => new Promise(() => {}), matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {}, innerWidth: 400, localStorage: { getItem: () => null, setItem() {} }, URLSearchParams, Intl, Date, Math, JSON };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["course-dict.js", "course-engine.js", "course-cases.js", "course-recs.js"]) if (fs.existsSync(f)) vm.runInContext(fs.readFileSync(f, "utf8"), ctx, { filename: f });
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  blocks.forEach((b, i) => {
    const code = b.replace(/\nrenderHeader\(\);[\s\S]*$/, "\n").replace(/\nrenderFooter\(\);\nrouter\(\);[\s\S]*$/, "\n");
    vm.runInContext(code + (i < blocks.length - 1 ? "" : "\n;globalThis.__api = { makePlan, planFromParams: typeof planFromParams !== 'undefined' ? planFromParams : null, recItemsForShare: typeof recItemsForShare !== 'undefined' ? recItemsForShare : null };"), ctx, { filename: "inline" + i });
  });
  return ctx;
}
const site = loadSite(), A = site.__api, D = site.SITE_DATA;
const NAMES = {
  카페: D.places.cafe.map(x => x.name), 식당: D.places.food.map(x => x.name),
  관광지: [...D.places.sights, ...D.places.walk].map(x => x.name), 요트업체: D.companies.map(x => x.name)
};
const fm = m => m == null ? "" : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
function runEngine(q, seed) {
  try {
    const o = A.planFromParams(new URLSearchParams("q=" + encodeURIComponent(q) + "&s=" + seed));
    // 추천만 원하는 문장(카페만·식당만·요트만·관광지만)은 사이트처럼 추천 목록으로 보여 줘요
    if (o.mode && A.recItemsForShare) {
      const keep = {}; for (const k of ["mode", "day", "slot", "party", "people", "kid", "senior", "pet", "sick", "food", "want", "budget", "exclude", "noMenu"]) if (o[k] != null && o[k] !== false && !(Array.isArray(o[k]) && !o[k].length)) keep[k] = o[k];
      return { found: o.found || [], fields: keep, recommend: A.recItemsForShare(o).slice(0, 6) };
    }
    const p = A.makePlan(o);
    const keep = {}; for (const k of ["mode", "day", "date", "slot", "time", "arrive", "party", "people", "kid", "senior", "pet", "sick", "food", "want", "cafeOnly", "budget", "half", "long", "two", "endBy", "exclude", "noMenu", "spot"]) if (o[k] != null && o[k] !== false && !(Array.isArray(o[k]) && !o[k].length)) keep[k] = o[k];
    return { found: o.found || [], fields: keep, course: (p.steps || []).filter(s => s.kind !== "move").map(s => `${fm(s.time)} ${s.title || s.name || s.kind}`.trim()), notes: (p.notices || []).slice(0, 4).map(n => String(n.text || n).slice(0, 80)) };
  } catch (e) { return { error: String(e.message || e).slice(0, 200) }; }
}

// ---------- AI 부르기 ----------
// 실행 처음에 "주소 × 키 보내는 방식 × 모델"을 짧게 시험해서 되는 조합을 골라요 (아주 적은 크레딧만 써요)
let calls = 0, fails = 0, route = null, model = "";
class Stop extends Error {}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HDR = [["x-api-key", { "x-api-key": KEY }], ["bearer", { "authorization": "Bearer " + KEY }]];
const ROUTES = [];
// 사용안내서 v4.1 (17쪽·10쪽): Anthropic 규격 = /v1/anthropic/v1/messages + x-api-key, Universal = /v1/chat/completions + Bearer
const bases = [BASE];
for (const b of bases) ROUTES.push({ kind: "anthropic", url: b + "/anthropic/v1/messages" }, { kind: "openai", url: b + "/chat/completions" });
async function call(rt, hdr, mdl, system, user, maxTokens, timeout = 180000) {
  const isA = rt.kind === "anthropic";
  const body = isA ? { model: mdl, max_tokens: maxTokens, system, messages: [{ role: "user", content: user }] }
                   : { model: mdl, max_tokens: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content: user }] };
  const r = await fetch(rt.url, { method: "POST", headers: { "content-type": "application/json", ...(isA ? { "anthropic-version": "2023-06-01" } : {}), ...hdr }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  const text = await r.text(); calls++;
  let out = "";
  if (r.ok) { try { const d = JSON.parse(text); out = isA ? (d.content || []).filter(c => c.type === "text").map(c => c.text).join("") : (d.choices?.[0]?.message?.content || ""); } catch { out = ""; } }
  return { status: r.status, ok: r.ok && !!out, out, msg: text.slice(0, 300).replace(/\s+/g, " ") };
}
async function modelList() {
  const ids = new Set();
  for (const b of bases) for (const [, h] of HDR) for (const u of [b + "/anthropic/v1/models", b + "/models"]) {
    try { const r = await fetch(u, { headers: h, signal: AbortSignal.timeout(20000) }); const t = await r.text();
      console.log(`모델 목록 ${r.status} ${u}`);
      if (r.ok) { try { const d = JSON.parse(t); for (const m of d.data || d.models || []) ids.add(typeof m === "string" ? m : m.id || m.name); } catch {} }
    } catch {}
  }
  const all = [...ids].filter(Boolean);
  if (all.length) console.log("받은 모델(일부):", all.filter(x => /claude/i.test(x)).slice(0, 30).join(", ") || all.slice(0, 30).join(", "));
  const rank = x => /opus/i.test(x) ? 0 : /sonnet/i.test(x) ? 1 : /haiku/i.test(x) ? 2 : 3;   // 내일까지 크레딧을 다 쓰고 채점도 정확하게 → 가장 좋은 모델부터
  return all.filter(x => /claude/i.test(x)).sort((a, b) => rank(a) - rank(b) || b.localeCompare(a));
}
async function probe() {
  const fromList = await modelList();
  const mods = [...new Set([...(process.env.MR_MODEL ? MODELS : []), ...fromList, "claude-sonnet-4-6", "claude-sonnet-4.6", "claude-haiku-4.5", "claude-sonnet-4.5", "claude-opus-4-6", ...fromList.slice(0, 4), ...MODELS])];
  let authOk = null;
  for (const rt of ROUTES) for (const [hn, h] of HDR) {
    let res; try { res = await call(rt, h, mods[0], "짧게 답해.", "안녕이라고만 답해.", 20, 30000); } catch (e) { console.log(`시험 ${rt.url} [${hn}] 연결 안 됨`); break; }
    console.log(`시험 ${res.status} ${rt.url} [${hn}] ${res.ok ? "성공" : res.msg}`);
    if (res.ok) { route = { ...rt, h }; model = mods[0]; return; }
    if ((res.status === 404 && !/model/i.test(res.msg)) || res.status === 405) break;          // 이 주소는 없음 → 다음 주소
    if ((res.status === 401 || res.status === 403) && !/allowed_models|model/i.test(res.msg)) continue;   // 이 방식은 안 됨 → 다른 방식
    if (/credit|balance|quota|insufficient|크레딧|잔액/i.test(res.msg) && res.status !== 429) throw new Stop(`크레딧을 다 쓴 것 같아요 (${res.status}).`);
    if (!/model|모델/i.test(res.msg)) continue;
    // 키는 통과했는데 모델 이름이 다른 경우 → 모델만 바꿔 봐요
    authOk = authOk || { rt, h };
    const tried = new Set([mods[0]]), queue = [...mods.slice(1)];
    const learn = msg => { for (const m of (msg.match(/claude[\w.\-]*/gi) || [])) if (!tried.has(m) && !queue.includes(m) && !/\[/.test(m)) queue.unshift(m); };
    learn(res.msg);
    while (queue.length && tried.size < 25) {
      const m = queue.shift(); if (tried.has(m)) continue; tried.add(m);
      const r2 = await call(rt, h, m, "짧게 답해.", "안녕이라고만 답해.", 20, 30000);
      console.log(`  모델 ${m}: ${r2.status} ${r2.ok ? "성공" : r2.msg}`);
      if (r2.ok) { route = { ...rt, h }; model = m; return; }
      learn(r2.msg);
    }
  }
  throw new Stop(authOk ? "키는 맞는데 맞는 모델 이름을 못 찾았어요." : "키가 거부됐어요. 키나 주소를 확인해 주세요.");
}
async function ask(system, user, maxTokens = 3000) {
  for (let attempt = 0; attempt < 8; attempt++) {
    let res;
    try { res = await call(route, route.h, model, system, user, maxTokens); }
    catch (e) { console.log("연결 오류, 다시 시도:", String(e.message || e).slice(0, 120)); await sleep(15000 * (attempt + 1)); continue; }
    if (res.ok) return res.out;
    console.log(`응답 ${res.status}: ${res.msg}`);
    if (res.status === 401 || res.status === 403) throw new Stop(`키가 거부됐어요 (${res.status}). 키나 주소를 확인해 주세요.`);
    if (res.status === 402 || /credit|balance|quota|insufficient|limit exceeded|크레딧|잔액/i.test(res.msg) && res.status !== 429) throw new Stop(`크레딧을 다 쓴 것 같아요 (${res.status}).`);
    if (res.status === 429 || res.status >= 500) { await sleep(20000 * (attempt + 1)); continue; }
    fails++; return "";
  }
  fails++; return "";
}
const parseJSON = t => { const a = t.indexOf("["), b = t.lastIndexOf("]"); if (a < 0 || b < a) return null; try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; } };

// ---------- 문장 만들기 ----------
const THEMES = ["아이 데리고 온 가족", "연인·기념일", "친구 여럿", "혼자 여행", "회사 단체", "부모님·어르신 모시고", "강아지 동반", "뱃멀미·임신·휠체어·유모차 같은 몸 사정",
  "예산이 빠듯함", "기차·버스 시간에 쫓김", "비·바람·추운 날씨 걱정", "음식 취향이 까다로움(못 먹는 것, 먹고 싶은 메뉴)", "오타가 아주 많음", "영어·외래어 섞기", "초성·줄임말·인터넷 말투",
  "아주 길고 조건이 많은 문장", "짧고 애매한 문장", "카페만 추천해 달라", "식당만 추천해 달라", "요트만 추천해 달라", "관광지만 추천해 달라", "이미 가 본 곳 빼 달라",
  "날짜·요일·공휴일 말하기", "도착 시각 말하기", "하루 종일 또는 반나절", "외국인이 쓴 서툰 한국어", "어르신 말투·사투리", "노을·야경·사진 찍기"];
const pick = a => a[Math.floor(Math.random() * a.length)];
const SYS_GEN = `너는 강릉 '강릉항 요트마리나·안목해변' 여행 안내 사이트의 '코스 짜기' 입력창에 손님이 실제로 쓸 법한 문장을 만드는 사람이야.
사이트에 있는 실제 이름: ${JSON.stringify(NAMES)}
가끔 이 이름들을 문장에 넣되, 없는 가게를 지어내지는 마. 문장은 손님 말투 그대로(존댓말·반말·오타 섞기).
반드시 JSON 문자열 배열만 출력해. 설명 금지.`;
async function makeSentences() {
  const t1 = pick(THEMES), t2 = pick(THEMES);
  const out = await ask(SYS_GEN, `주제: "${t1}" + "${t2}". 서로 다른 문장 25개. 겹치는 표현 피하고, 조건 개수도 1~6개로 다양하게.`);
  const arr = parseJSON(out);
  return Array.isArray(arr) ? arr.filter(s => typeof s === "string" && s.trim()).map(s => s.trim().slice(0, 300)) : [];
}

// ---------- 채점 ----------
const SYS_JUDGE = `너는 여행 코스 추천 엔진의 품질 검사관이야. 손님 문장과, 규칙 엔진이 알아들은 것(found, fields)과 만든 결과를 보고 채점해.
결과는 두 종류야: course(하루 코스) 또는 recommend(카페만·식당만·요트만·관광지만 추천할 때의 추천 목록). recommend면 코스가 없는 게 정상이야.
사이트는 이 지역(강릉항 요트마리나·안목해변) 자료만 다뤄. 사이트에 없는 가게나 다른 지역을 못 넣은 건 감점하지 마.
- ok: 손님 요청이 코스에 제대로 반영됐으면 true
- missed: 문장에 있는데 엔진이 놓친 조건 (짧은 한국어 구절들)
- wrong: 엔진이 잘못 알아들은 것
- words: 엔진이 새로 알아들어야 할 단어/표현 → 뜻 (예: "애기" → "아이 동반")
- fix: 규칙을 어떻게 고치면 좋을지 한 줄
반드시 JSON 배열 [{"i":번호,"ok":true/false,"missed":[],"wrong":[],"words":[],"fix":""}] 만 출력해.`;
async function judge(items) {
  const out = await ask(SYS_JUDGE, JSON.stringify(items.map((x, i) => ({ i, 문장: x.q, 엔진: x.engine }))), 4000);
  const arr = parseJSON(out);
  return Array.isArray(arr) ? arr : [];
}

// ---------- 저장 ----------
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const FILE = `${DIR}/문장시험_${today}.jsonl`;
let lastSave = Date.now(), made = 0, judged = 0, okCount = 0;
function commit(final) {
  updateSummary();
  try {
    execSync(`git add ${DIR} && (git diff --cached --quiet || (git commit -q -m "AI 문장 시험 ${made}개" && git pull -q --rebase && git push -q))`, { stdio: "inherit", shell: "/bin/bash" });
  } catch (e) { console.log("저장 중 오류(다음에 다시 시도):", String(e.message).slice(0, 120)); }
  lastSave = Date.now();
  if (final) console.log(`끝: 문장 ${made}개, 채점 ${judged}개, 맞음 ${okCount}개, AI 호출 ${calls}번`);
}
function updateSummary() {
  const files = fs.readdirSync(DIR).filter(f => f.endsWith(".jsonl"));
  let total = 0, ok = 0; const missed = {}, words = {};
  for (const f of files) for (const line of fs.readFileSync(`${DIR}/${f}`, "utf8").split("\n")) {
    if (!line) continue; let r; try { r = JSON.parse(line); } catch { continue; }
    if (!r.judge) continue;
    if (r.engine && r.engine.fields && r.engine.fields.mode && !r.engine.recommend) continue;   // 처음 15분: 추천 모드를 코스로 잘못 보여 준 기록은 빼요
    total++; if (r.judge.ok) ok++;
    for (const m of r.judge.missed || []) missed[m] = (missed[m] || 0) + 1;
    for (const w of r.judge.words || []) { const k = typeof w === "string" ? w : JSON.stringify(w); words[k] = (words[k] || 0) + 1; }
  }
  const top = o => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => `- ${k} (${v})`).join("\n");
  fs.writeFileSync(`${DIR}/요약.md`, `# AI 문장 시험 요약\n\n채점한 문장 ${total}개 중 잘 맞음 ${ok}개 (${total ? (ok / total * 100).toFixed(1) : 0}%)\n마지막 갱신: ${new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ")} (한국 시간)\n\n## 자주 놓친 조건\n${top(missed)}\n\n## 새로 알아들어야 할 표현\n${top(words)}\n`);
}

// ---------- 돌리기 ----------
const end = Date.now() + RUN_MIN * 60000;
let stopReason = "";
async function worker(id) {
  while (Date.now() < end && !stopReason) {
    try {
      const qs = await makeSentences();
      if (!qs.length) continue;
      const rows = qs.map((q, k) => ({ q, engine: runEngine(q, (calls * 31 + k) % 997) }));
      for (let i = 0; i < rows.length; i += 10) {
        const part = rows.slice(i, i + 10), js = await judge(part);
        for (const j of js) if (part[j.i]) { part[j.i].judge = { ok: !!j.ok, missed: j.missed || [], wrong: j.wrong || [], words: j.words || [], fix: j.fix || "" }; judged++; if (j.ok) okCount++; }
      }
      fs.appendFileSync(FILE, rows.map(r => JSON.stringify({ t: new Date().toISOString(), model, ...r })).join("\n") + "\n");
      made += rows.length;
      console.log(`[${id}] 문장 ${made}개 · 채점 ${judged}개 · 호출 ${calls}번`);
      if (Date.now() - lastSave > 15 * 60000) commit(false);
    } catch (e) {
      if (e instanceof Stop) { stopReason = e.message; break; }
      console.log("오류(계속 진행):", String(e.message || e).slice(0, 160));
    }
  }
}
try { await probe(); console.log(`연결 성공: ${route.url} · 모델 ${model}`); }
catch (e) { if (!(e instanceof Stop)) throw e; stopReason = e.message; }
if (!stopReason) await Promise.all(Array.from({ length: PARALLEL }, (_, i) => worker(i + 1)));
const keyBad = /키가 거부|모델 이름/.test(stopReason);
if (stopReason) console.log("멈춰요:", stopReason);
if (stopReason && !keyBad) { fs.writeFileSync(STOP, `${new Date().toISOString()} ${stopReason}\n다시 돌리려면 이 파일을 지우세요.\n`); }
commit(true);
if (keyBad || (stopReason && made === 0)) process.exit(1);   // 키 문제면 빨간불로 알려요 (키를 고치면 다음 예약 때 다시 시작)
