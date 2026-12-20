import {
  LIVE_ATTRIBUTES,
  REGISTERED_POSITIONS,
  PLAYING_STYLES,
  POSITION_BITS,
  POS_LEVELS,
  PLAYER_SKILLS,
  COM_STYLES,
  NATIONALITIES,
  NATIONALITIES_I18N,
  DEFAULT_ANIM_PRESETS,
  ABILITY_DESCRIPTIONS,
  SKILL_DESCRIPTIONS,
  PLAYING_STYLE_DESCRIPTIONS,
  GENERAL_OPTION_LABELS,
  GENERAL_FIELD_HINTS,
  MOTION_SCALE_LABELS,
  HEX_AXIS_LABELS,
  ABILITY_NAMES,
  SKILL_NAMES,
  PLAYING_STYLE_NAMES,
  POS_NAMES,
  TRANSLATIONS,
} from "./bal-data.js";
import {
  PS4BALSave,
  estimateOvr,
  computePesHexagon,
  parsePlayersCsv,
  tr,
} from "./bal-core.js";

const REQUIRED_SCE_SYS = [
  "sce_sys/keystone",
  "sce_sys/icon0.png",
  "sce_sys/param.sfo",
  "sce_sys/sce_icon0png1",
];

const LS_PRESETS_KEY = "pes21_ps4_bal_custom_presets_v1";
const LS_LANG_KEY = "pes21_ps4_bal_lang_v2";
const SUPPORTED_LANGS = new Set(["en", "it", "es", "de", "fr"]);
const LANG_IDX = { it: 0, en: 1, es: 2, de: 3, fr: 4 };
const GK_ATTRS = new Set([
  "GK Awareness",
  "GK Catching",
  "GK Clearing",
  "GK Reflexes",
  "GK Reach",
]);

function readInitialLang() {
  const saved = localStorage.getItem(LS_LANG_KEY);
  return SUPPORTED_LANGS.has(saved) ? saved : "en";
}

const state = {
  lang: readInitialLang(),
  activeTab: "general",
  saveObj: null,
  loadedData: null,
  originalRaw: null,
  folderName: "BL00000000",
  sceSysFiles: null, // Map<relPath, Uint8Array> | null
  isDirty: false,
  loading: false,
  undoSnapshot: null,
  displayedOvr: null,
  targetOvr: null,
  ovrRaf: 0,
  statusTimer: 0,
  tooltipTimer: 0,
  tooltipLastHide: 0,
  pulsePos: null,
  playersDb: [],
  playersById: new Map(),
  legendsDb: [],
  legendsById: new Map(),
  presetPlayers: [],
  binMotionsDb: [],
  motionExamples: new Map(),
  bootsDb: [],
  bootsById: new Map(),
  ovrWeights: {},
  customPresets: loadCustomPresets(),
  filteredFaceItems: [],
  filteredPresets: [],
  selectedFaceIdx: -1,
  selectedPresetIdx: 0,
  radarStates: new WeakMap(),
  combFaceItems: [],
  combPhysItems: [],
  combAnimItems: [],
  combCelebItems: [],
};

const els = {};

function $(id) {
  return document.getElementById(id);
}

function t(key, kw = null) {
  return tr(state.lang, key, kw);
}

function loadCustomPresets() {
  try {
    const raw = localStorage.getItem(LS_PRESETS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        animations: parsed.animations || {},
        celebrations: parsed.celebrations || {},
      };
    }
  } catch {
    // ignore corrupted local storage
  }
  return { animations: {}, celebrations: {} };
}

function saveCustomPresets() {
  try {
    localStorage.setItem(LS_PRESETS_KEY, JSON.stringify(state.customPresets));
  } catch {
    // ignore storage quota errors
  }
}

function setStatus(text, flashKind = "") {
  els.statusText.textContent = text;
  els.statusbar.classList.remove("flash-ok", "flash-info", "flash-err");
  if (state.statusTimer) {
    clearTimeout(state.statusTimer);
    state.statusTimer = 0;
  }
  if (flashKind) {
    els.statusbar.classList.add(`flash-${flashKind}`);
    state.statusTimer = setTimeout(() => {
      els.statusbar.classList.remove("flash-ok", "flash-info", "flash-err");
      state.statusTimer = 0;
    }, 1250);
  }
}

function updateWindowTitle() {
  const prefix = state.isDirty ? "* " : "";
  document.title = `${prefix}PES 2021 • PS4 BAL Editor (Web)`;
}

function setDirty(flag) {
  state.isDirty = Boolean(flag);
  els.dirtyBadge.classList.toggle("hidden", !state.isDirty);
  updateWindowTitle();
}

function markDirty() {
  if (!state.loading && state.saveObj && !state.isDirty) {
    setDirty(true);
  }
}

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

function flashFields(elements) {
  if (prefersReducedMotion()) return;
  const list = Array.from(elements).filter(Boolean);
  for (const el of list) el.classList.remove("flash-changed");
  if (list[0]) void list[0].offsetWidth;
  for (const el of list) {
    el.classList.add("flash-changed");
    el.addEventListener("animationend", () => el.classList.remove("flash-changed"), { once: true });
  }
}

function setLoadedUi(loaded) {
  els.btnResetOrig.disabled = !loaded;
  els.btnDownloadBin.disabled = !loaded;
  els.btnExportZip.disabled = !loaded;
  els.dropZone.classList.toggle("compact", loaded);
  els.landingGuide.classList.toggle("hidden", loaded);
  for (const btn of document.querySelectorAll(".tab-btn")) {
    btn.disabled = !loaded;
  }
  if (!loaded) {
    els.fileBadge.classList.add("hidden");
    els.pkgBadge.classList.add("hidden");
    els.heroTech.classList.add("hidden");
    setDirty(false);
  }
}

function switchTab(tabId) {
  hideTooltip();
  state.activeTab = tabId;
  for (const btn of document.querySelectorAll(".tab-btn")) {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  }
  for (const panel of document.querySelectorAll(".tab-panel")) {
    panel.classList.toggle("active", panel.id === `panel-${tabId}`);
  }
}

function scheduleTooltip(targetEl, text) {
  clearTimeout(state.tooltipTimer);
  const elapsed = performance.now() - state.tooltipLastHide;
  if (elapsed < 250) {
    showTooltip(targetEl, text);
  } else {
    state.tooltipTimer = setTimeout(() => showTooltip(targetEl, text), 260);
  }
}

function showTooltip(targetEl, text) {
  const tip = els.hoverTooltip;
  tip.textContent = text;
  tip.classList.add("visible");
  const rect = targetEl.getBoundingClientRect();
  const tw = tip.offsetWidth;
  const th = tip.offsetHeight;
  let x = rect.left + 16;
  let y = rect.bottom + 6;
  if (x + tw + 10 > window.innerWidth) x = Math.max(10, window.innerWidth - tw - 10);
  if (y + th + 10 > window.innerHeight) y = Math.max(10, rect.top - th - 6);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

function hideTooltip() {
  clearTimeout(state.tooltipTimer);
  if (els.hoverTooltip.classList.contains("visible")) {
    els.hoverTooltip.classList.remove("visible");
    state.tooltipLastHide = performance.now();
  }
}

function locPair(pair) {
  if (!pair) return "";
  const idx = LANG_IDX[state.lang] ?? 1;
  return pair[idx] ?? pair[1] ?? pair[0] ?? "";
}

function locTerm(dict, key) {
  const pair = dict?.[key];
  return pair ? locPair(pair) : key;
}

function bindDescriptionHint(el, itemName, descMap, targetP, nameDict = null) {
  const getLabel = () => (nameDict ? locTerm(nameDict, itemName) : itemName);
  const getTxt = () => {
    const pair = descMap[itemName];
    if (!pair) return getLabel();
    return locPair(pair);
  };
  el.addEventListener("mouseenter", () => {
    const lbl = getLabel();
    const desc = getTxt();
    targetP.textContent = `${lbl} — ${desc}`;
    scheduleTooltip(el, `${lbl}\n${desc}`);
  });
  el.addEventListener("mouseleave", hideTooltip);
  el.addEventListener("focusin", () => {
    hideTooltip();
    targetP.textContent = `${getLabel()} — ${getTxt()}`;
  });
}

function validateNumberInput(inputEl, lo, hi, allowEmpty = false) {
  const raw = inputEl.value.trim();
  if (allowEmpty && raw === "") {
    inputEl.removeAttribute("aria-invalid");
    return true;
  }
  const num = Number(raw);
  const ok = Number.isInteger(num) && raw !== "" && num >= lo && num <= hi;
  if (ok) inputEl.removeAttribute("aria-invalid");
  else inputEl.setAttribute("aria-invalid", "true");
  return ok;
}

function tierColor(val) {
  if (val >= 90) return "#34d399";
  if (val >= 80) return "#38bdf8";
  if (val >= 70) return "#fbbf24";
  return "#a8b8cf";
}

function buildStaticUiControls() {
  // Foot options localized on language switch
  syncFootOptions();

  // Nationality options sorted alphabetically
  syncNatOptions();

  // Reg pos & playing style
  syncRegPosOptions();
  syncStyleOptions();

  // 25 Attributes
  const chunks = [
    [0, 10, $("attrGroup0")],
    [10, 20, $("attrGroup1")],
    [20, 25, $("attrGroup2")],
  ];
  els.attrInputs = {};
  els.attrLabels = {};
  els.attrDots = {};
  for (const [start, end, host] of chunks) {
    host.innerHTML = "";
    for (let i = start; i < end; i++) {
      const [name] = LIVE_ATTRIBUTES[i];
      const row = document.createElement("div");
      row.className = "attr-row";
      const id = `attr_${i}`;
      const lbl = document.createElement("label");
      lbl.htmlFor = id;
      lbl.textContent = locTerm(ABILITY_NAMES, name);
      const dot = document.createElement("span");
      dot.className = "tier-dot";
      dot.textContent = "●";
      dot.style.color = "#a8b8cf";
      const inp = document.createElement("input");
      inp.type = "number";
      inp.min = "40";
      inp.max = "99";
      inp.id = id;
      inp.addEventListener("input", () => {
        markDirty();
        if (validateNumberInput(inp, 40, 99)) {
          dot.style.color = tierColor(Number(inp.value));
        }
        refreshLiveOvr(false);
      });
      bindDescriptionHint(row, name, ABILITY_DESCRIPTIONS, els.attrDescText, ABILITY_NAMES);
      bindDescriptionHint(inp, name, ABILITY_DESCRIPTIONS, els.attrDescText, ABILITY_NAMES);
      row.append(lbl, dot, inp);
      host.appendChild(row);
      els.attrInputs[name] = inp;
      els.attrLabels[name] = lbl;
      els.attrDots[name] = dot;
    }
  }

  // 13 Positions
  const pChunks = [
    [0, 4, $("posGroup0")],
    [4, 9, $("posGroup1")],
    [9, 13, $("posGroup2")],
  ];
  els.posSelects = {};
  els.posLabels = {};
  for (const [start, end, host] of pChunks) {
    host.innerHTML = "";
    for (let i = start; i < end; i++) {
      const [name] = POSITION_BITS[i];
      const row = document.createElement("div");
      row.className = "pos-row";
      const lbl = document.createElement("label");
      lbl.htmlFor = `pos_${name}`;
      lbl.textContent = locTerm(POS_NAMES, name);
      const sel = document.createElement("select");
      sel.id = `pos_${name}`;
      sel.innerHTML = POS_LEVELS.map((l) => `<option value="${l}">${l}</option>`).join("");
      sel.addEventListener("change", () => {
        markDirty();
        renderPitchSvg();
      });
      row.append(lbl, sel);
      host.appendChild(row);
      els.posSelects[name] = sel;
      els.posLabels[name] = lbl;
    }
  }

  // 41 Skills & 7 COM Styles
  els.skillChecks = {};
  els.skillLabels = [];
  els.skillsGrid.innerHTML = "";
  for (const [name] of PLAYER_SKILLS) {
    const lbl = document.createElement("label");
    lbl.className = "check-item";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.addEventListener("change", () => {
      markDirty();
      updateSkillCounts();
    });
    const span = document.createElement("span");
    span.textContent = locTerm(SKILL_NAMES, name);
    lbl.append(cb, span);
    bindDescriptionHint(lbl, name, SKILL_DESCRIPTIONS, els.skillDescText, SKILL_NAMES);
    els.skillsGrid.appendChild(lbl);
    els.skillChecks[name] = cb;
    els.skillLabels.push({ name, lbl, span });
  }

  els.comChecks = {};
  els.comLabels = [];
  els.comGrid.innerHTML = "";
  for (const [name] of COM_STYLES) {
    const lbl = document.createElement("label");
    lbl.className = "check-item";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.addEventListener("change", () => {
      markDirty();
      updateSkillCounts();
    });
    const span = document.createElement("span");
    span.textContent = locTerm(SKILL_NAMES, name);
    lbl.append(cb, span);
    bindDescriptionHint(lbl, name, SKILL_DESCRIPTIONS, els.skillDescText, SKILL_NAMES);
    els.comGrid.appendChild(lbl);
    els.comChecks[name] = cb;
    els.comLabels.push({ name, lbl, span });
  }

  // Motions left & right
  const motionSpecs = [
    ["mot_dh", "motDh", 1, 5],
    ["mot_da", "motDa", 1, 10],
    ["mot_rh", "motRh", 1, 5],
    ["mot_ra", "motRa", 1, 10],
    ["mot_ck", "motCk", 1, 10],
    ["mot_fk", "motFk", 1, 20],
    ["mot_pk", "motPk", 1, 7],
    ["mot_c1", "motC1", 0, 162],
  ];
  els.motionSelects = {};
  $("motionsLeft").innerHTML = "";
  $("motionsRight").innerHTML = "";
  motionSpecs.forEach(([key, keyId, lo, hi], idx) => {
    const host = idx < 4 ? $("motionsLeft") : $("motionsRight");
    const lbl = document.createElement("label");
    lbl.htmlFor = keyId;
    lbl.dataset.i18n = key;
    lbl.textContent = t(key);
    const sel = document.createElement("select");
    sel.id = keyId;
    const opts = [];
    for (let v = lo; v <= hi; v++) opts.push(`<option value="${v}">${v}</option>`);
    sel.innerHTML = opts.join("");
    sel.addEventListener("change", () => {
      markDirty();
      refreshMotionsSummary();
    });
    host.append(lbl, sel);
    els.motionSelects[keyId] = sel;
  });

  bindGeneralFieldHints();

  // Physique P1..P14
  els.physSelects = [];
  els.physGrid.innerHTML = "";
  const physOpts = [];
  for (let v = -7; v <= 7; v++) physOpts.push(`<option value="${v}">${v}</option>`);
  for (let i = 0; i < 14; i++) {
    const cell = document.createElement("label");
    cell.className = "phys-cell";
    cell.innerHTML = `<span>P${i + 1}:</span>`;
    const sel = document.createElement("select");
    sel.innerHTML = physOpts.join("");
    sel.value = "0";
    sel.addEventListener("change", markDirty);
    cell.appendChild(sel);
    els.physGrid.appendChild(cell);
    els.physSelects.push(sel);
  }
}

function syncFootOptions() {
  const prev = els.fldFoot.value || "Right";
  els.fldFoot.innerHTML = "";
  const opts = [
    ["Right", t("foot_right")],
    ["Left", t("foot_left")],
  ];
  for (const [val, text] of opts) {
    const o = document.createElement("option");
    o.value = val;
    o.textContent = text;
    els.fldFoot.appendChild(o);
  }
  els.fldFoot.value = prev === "Left" ? "Left" : "Right";
}

function syncNatOptions() {
  const prev = els.fldNat.value || "215";
  const entries = Object.keys(NATIONALITIES)
    .map((id) => [id, locTerm(NATIONALITIES_I18N, id) || NATIONALITIES[id]])
    .sort((a, b) => a[1].localeCompare(b[1], state.lang));
  els.fldNat.innerHTML = entries
    .map(([id, name]) => `<option value="${id}">${escapeHtml(`${id} - ${name}`)}</option>`)
    .join("");
  if (NATIONALITIES[prev]) els.fldNat.value = prev;
}

function syncRegPosOptions() {
  const prev = els.fldRegPos.value || "CF";
  els.fldRegPos.innerHTML = REGISTERED_POSITIONS
    .map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(locTerm(POS_NAMES, p))}</option>`)
    .join("");
  els.fldRegPos.value = prev;
}

function syncStyleOptions() {
  const prev = els.fldStyle.value || "-";
  els.fldStyle.innerHTML = PLAYING_STYLES
    .map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(locTerm(PLAYING_STYLE_NAMES, s))}</option>`)
    .join("");
  els.fldStyle.value = prev;
}

function refreshLocalizedTermLabels() {
  syncNatOptions();
  syncRegPosOptions();
  syncStyleOptions();
  for (const [name, lbl] of Object.entries(els.attrLabels || {})) {
    lbl.textContent = locTerm(ABILITY_NAMES, name);
  }
  for (const [name, lbl] of Object.entries(els.posLabels || {})) {
    lbl.textContent = locTerm(POS_NAMES, name);
  }
  for (const { name, span } of els.skillLabels || []) {
    span.textContent = locTerm(SKILL_NAMES, name);
  }
  for (const { name, span } of els.comLabels || []) {
    span.textContent = locTerm(SKILL_NAMES, name);
  }
}

function syncGeneralSelectOptions() {
  const labels = GENERAL_OPTION_LABELS[state.lang] || GENERAL_OPTION_LABELS.it;
  const mappings = [
    [els.fldWeakUsage, labels.weakUsage, 1],
    [els.fldWeakAcc, labels.weakAcc, 1],
    [els.fldForm, labels.form, 1],
    [els.fldInjury, labels.injury, 1],
  ];
  for (const [sel, opts, startVal] of mappings) {
    const prev = sel.value || String(startVal);
    sel.innerHTML = opts
      .map((txt, idx) => `<option value="${startVal + idx}">${escapeHtml(txt)}</option>`)
      .join("");
    sel.value = prev;
  }
}

function bindGeneralHint(el, getDesc) {
  const update = (withTip = false) => {
    const txt = getDesc();
    if (!txt) return;
    els.generalDescText.textContent = txt;
    if (withTip) scheduleTooltip(el, txt);
  };
  el.addEventListener("mouseenter", () => update(true));
  el.addEventListener("mouseleave", hideTooltip);
  el.addEventListener("focusin", () => {
    hideTooltip();
    update(false);
  });
  el.addEventListener("change", () => update(false));
}

function bindGeneralFieldHints() {
  const pairText = (pair, prefix = "") => {
    if (!pair) return "";
    const txt = locPair(pair);
    return prefix ? `${prefix} — ${txt}` : txt;
  };
  bindGeneralHint(els.fldStyle, () => pairText(PLAYING_STYLE_DESCRIPTIONS[els.fldStyle.value], locTerm(PLAYING_STYLE_NAMES, els.fldStyle.value)));
  bindGeneralHint(els.fldRegPos, () => pairText(GENERAL_FIELD_HINTS.regPos, locTerm(POS_NAMES, els.fldRegPos.value)));
  bindGeneralHint(els.fldWeakUsage, () => pairText(GENERAL_FIELD_HINTS.weakUsage, t("fld_weak_usage")));
  bindGeneralHint(els.fldWeakAcc, () => pairText(GENERAL_FIELD_HINTS.weakAcc, t("fld_weak_acc")));
  bindGeneralHint(els.fldForm, () => pairText(GENERAL_FIELD_HINTS.form, t("fld_form")));
  bindGeneralHint(els.fldInjury, () => pairText(GENERAL_FIELD_HINTS.injury, t("fld_injury")));
}

function buildMotionExamplesMap() {
  const fields = ["dh", "da", "rh", "ra", "ck", "fk", "pk", "c1"];
  const map = new Map(fields.map((f) => [f, new Map()]));
  const sorted = [...state.binMotionsDb].sort((a, b) => (b.leg - a.leg) || (b.ovr - a.ovr));
  for (const f of fields) {
    const bucket = map.get(f);
    const seenByVal = new Map();
    for (const r of sorted) {
      const val = r[f];
      if (!val || (f === "c1" && (val < 1 || val > 162))) continue;
      let arr = bucket.get(val);
      let seen = seenByVal.get(val);
      if (!arr) {
        arr = [];
        seen = new Set();
        bucket.set(val, arr);
        seenByVal.set(val, seen);
      }
      if (arr.length < 2 && !seen.has(r.n)) {
        seen.add(r.n);
        arr.push(r.n);
      }
    }
  }
  state.motionExamples = map;
}

const MOTION_FIELD_KEY = {
  motDh: "dh",
  motDa: "da",
  motRh: "rh",
  motRa: "ra",
  motCk: "ck",
  motFk: "fk",
  motPk: "pk",
  motC1: "c1",
};

function formatMotionLabel(keyId, val, includeExamples = true) {
  const n = Number(val);
  const scales = MOTION_SCALE_LABELS[state.lang] || MOTION_SCALE_LABELS.it;
  let base = String(n);
  if (keyId === "motDh" || keyId === "motRh") {
    const desc = scales.hunch[n - 1];
    if (desc) base = `${n} — ${desc}`;
  } else if (keyId === "motDa" || keyId === "motRa") {
    const desc = scales.arms[n - 1];
    if (desc) base = `${n} — ${desc}`;
  } else if (keyId === "motC1") {
    if (n === 0) return `0 — ${t("celeb_none").replace(/[()]/g, "")}`;
    const note = state.customPresets.celebrations[String(n)]?.label;
    if (note) base = `${n} (${t("mot_custom_tag")} ${note})`;
  }
  if (!includeExamples) return base;
  const ex = state.motionExamples.get(MOTION_FIELD_KEY[keyId])?.get(n);
  if (ex && ex.length) return `${base} (${t("mot_example_prefix")} ${ex.join(", ")})`;
  return base;
}

function refreshMotionOptionLabels() {
  for (const [keyId, sel] of Object.entries(els.motionSelects)) {
    const prev = sel.value;
    for (const opt of sel.options) {
      opt.textContent = formatMotionLabel(keyId, opt.value, true);
    }
    if (prev) sel.value = prev;
  }
  refreshMotionsSummary();
}

function refreshMotionsSummary() {
  if (!els.motionsSummaryText) return;
  els.motionsSummaryText.textContent = t("motions_summary_fmt", {
    dh: formatMotionLabel("motDh", els.motionSelects.motDh.value, false),
    da: formatMotionLabel("motDa", els.motionSelects.motDa.value, false),
    rh: formatMotionLabel("motRh", els.motionSelects.motRh.value, false),
    ra: formatMotionLabel("motRa", els.motionSelects.motRa.value, false),
    ck: formatMotionLabel("motCk", els.motionSelects.motCk.value, true),
    fk: formatMotionLabel("motFk", els.motionSelects.motFk.value, true),
    pk: formatMotionLabel("motPk", els.motionSelects.motPk.value, true),
    c1: formatMotionLabel("motC1", els.motionSelects.motC1.value, true),
  });
}

function updateShirtAsciiHint() {
  const cleaned = els.fldShirtName.value.toUpperCase().replace(/[^A-Za-z0-9 .-]/g, "").slice(0, 15);
  els.shirtAsciiHint.textContent = t("lbl_ascii_count", { n: cleaned.length });
}

function applyLanguage() {
  document.documentElement.lang = state.lang;
  localStorage.setItem(LS_LANG_KEY, state.lang);
  for (const node of document.querySelectorAll("[data-i18n]")) {
    const key = node.dataset.i18n;
    node.textContent = t(key);
  }
  syncFootOptions();
  syncGeneralSelectOptions();
  refreshLocalizedTermLabels();
  refreshBootSelect();
  updateBootLabel();
  updateBaseCopyLabel();
  refreshMotionOptionLabels();
  updateShirtAsciiHint();
  updateSkillCounts();
  refreshLoadedLabels();
  refreshFaceLegendAndList();
  refreshCombinerLegendsAndLists();
  refreshPresetDb();
  refreshLiveOvr(false);
  els.generalDescText.textContent = t("general_desc_hint");
  els.attrDescText.textContent = t("attr_desc_hint");
  els.skillDescText.textContent = t("skill_desc_hint");
  if (!state.saveObj) {
    setStatus(t("status_select_file"));
  }
}

function refreshLoadedLabels() {
  if (!state.loadedData || !state.saveObj) {
    els.heroTitle.textContent = t("hero_title_none");
    els.heroSub.textContent = t("hero_sub_none");
    return;
  }
  const d = state.loadedData;
  els.heroTitle.textContent = t("hero_title_loaded", {
    name: d.name,
    shirt: d.shirt_name || "-",
  });
  els.heroSub.textContent = t("hero_sub_loaded", {
    club: d.club || "-",
    club_shirt: d.club_shirt === null ? "-" : d.club_shirt,
    nat: d.national_team || "-",
    nat_shirt: d.national_shirt === null ? "-" : d.national_shirt,
    age: d.age,
    style: locTerm(PLAYING_STYLE_NAMES, d.playing_style),
  });
  els.heroTech.textContent = t("hero_tech_fmt", { pid: d.player_id.toString(16).padStart(8, "0") });
  els.heroTech.classList.remove("hidden");
  const fullInfo = t("info_loaded", {
    pid: d.player_id.toString(16).padStart(8, "0"),
    pbase: state.saveObj.player_base.toString(16).padStart(8, "0"),
    app: state.saveObj.appearance_off.toString(16).padStart(8, "0"),
    club: d.club || "-",
    nat: d.national_team || "-",
  });
  els.heroTech.dataset.tip = fullInfo;
  els.fileBadge.textContent = state.saveObj.label || "data.bin";
  els.fileBadge.classList.remove("hidden");
  if (state.sceSysFiles && hasCompleteSceSys(state.sceSysFiles)) {
    els.pkgBadge.textContent = t("drop_badge_zip");
    els.pkgBadge.className = "badge badge-ok";
  } else {
    els.pkgBadge.textContent = t("drop_badge_bin");
    els.pkgBadge.className = "badge badge-muted";
  }
  els.pkgBadge.classList.remove("hidden");
}

function hasCompleteSceSys(map) {
  if (!map) return false;
  return REQUIRED_SCE_SYS.every((rel) => map.has(rel));
}

function getCurrentAttrsDict() {
  const attrs = {};
  for (const [name] of LIVE_ATTRIBUTES) {
    const v = Number(els.attrInputs[name].value);
    if (!Number.isInteger(v) || v < 40 || v > 99) return null;
    attrs[name] = v;
  }
  return attrs;
}

function applyOvrBadge(ovr, pos) {
  const txt = t("ovr_val", { ovr, pos: locTerm(POS_NAMES, pos) });
  els.ovrBadge.textContent = txt;
  els.abOvrInline.textContent = txt;
  els.ovrBadge.classList.remove("ovr-empty", "ovr-high", "ovr-mid", "ovr-low");
  if (ovr >= 85) els.ovrBadge.classList.add("ovr-high");
  else if (ovr >= 75) els.ovrBadge.classList.add("ovr-mid");
  else els.ovrBadge.classList.add("ovr-low");
}

function refreshLiveOvr(animate = false) {
  if (!state.saveObj || !Object.keys(state.ovrWeights).length) {
    els.ovrBadge.textContent = t("ovr_empty");
    els.abOvrInline.textContent = t("ovr_empty");
    els.ovrBadge.className = "ovr-badge ovr-empty";
    renderAllRadars();
    return;
  }
  const attrs = getCurrentAttrsDict();
  const h = Number(els.fldHeight.value);
  const w = Number(els.fldWeight.value);
  const rp = els.fldRegPos.value;
  if (!attrs || !Number.isInteger(h) || !Number.isInteger(w)) {
    els.ovrBadge.textContent = t("ovr_empty");
    els.ovrBadge.className = "ovr-badge ovr-empty";
    return;
  }
  const ovr = estimateOvr(
    rp,
    attrs,
    h,
    w,
    Number(els.fldWeakUsage.value),
    Number(els.fldWeakAcc.value),
    Number(els.fldForm.value),
    Number(els.fldInjury.value),
    state.ovrWeights
  );
  if (ovr === null) return;

  cancelAnimationFrame(state.ovrRaf);
  state.targetOvr = ovr;
  const start = state.displayedOvr;
  if (!animate || start === null || Math.abs(ovr - start) < 2) {
    state.displayedOvr = ovr;
    applyOvrBadge(ovr, rp);
  } else {
    const t0 = performance.now();
    const dur = 160;
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - (1 - p) ** 3;
      const cur = Math.round(start + (ovr - start) * eased);
      state.displayedOvr = cur;
      applyOvrBadge(cur, rp);
      if (p < 1) state.ovrRaf = requestAnimationFrame(step);
      else {
        state.displayedOvr = ovr;
        applyOvrBadge(ovr, rp);
      }
    };
    state.ovrRaf = requestAnimationFrame(step);
  }

  renderPitchSvg();
  renderAllRadars();
}

function hexAxisLabels() {
  return HEX_AXIS_LABELS[state.lang] || HEX_AXIS_LABELS.en;
}

function ensureHexRadarNodes(svgEl, cx, cy, radius, angles) {
  let rs = state.radarStates.get(svgEl);
  if (rs) return rs;
  const svgNs = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}) => {
    const node = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  const grid = el("g", { class: "radar-grid" });
  const ptsForRing = (scale) =>
    angles
      .map((a) => `${(cx + Math.cos(a) * radius * scale).toFixed(1)},${(cy + Math.sin(a) * radius * scale).toFixed(1)}`)
      .join(" ");
  for (const ring of [0.33, 0.66, 1.0]) {
    grid.appendChild(el("polygon", { points: ptsForRing(ring), fill: "none", stroke: "#334155", "stroke-width": 1 }));
  }
  const labels = [];
  angles.forEach((a) => {
    const ex = cx + Math.cos(a) * radius;
    const ey = cy + Math.sin(a) * radius;
    const lx = cx + Math.cos(a) * (radius + 20);
    const ly = cy + Math.sin(a) * (radius + 14) + 3;
    grid.appendChild(el("line", { x1: cx, y1: cy, x2: ex.toFixed(1), y2: ey.toFixed(1), stroke: "#334155", "stroke-width": 1 }));
    const txt = el("text", { x: lx.toFixed(1), y: ly.toFixed(1), fill: "#cbd5e1", "font-size": "10.5", "font-weight": 700, "text-anchor": "middle" });
    grid.appendChild(txt);
    labels.push(txt);
  });

  const refPoly = el("polygon", { fill: "rgba(52, 211, 153, 0.22)", stroke: "#34d399", "stroke-width": 2, visibility: "hidden" });
  const curPoly = el("polygon", { fill: "rgba(56, 189, 248, 0.28)", stroke: "#38bdf8", "stroke-width": 2, visibility: "hidden" });
  const dots = angles.map(() => el("circle", { r: "2.8", fill: "#38bdf8", visibility: "hidden" }));
  svgEl.replaceChildren(grid, refPoly, curPoly, ...dots);

  rs = { labels, refPoly, curPoly, dots, curVals: null, refVals: null, raf: 0 };
  state.radarStates.set(svgEl, rs);
  return rs;
}

function drawHexSvg(svgEl, curHex, refHex = null, heightPx = 185) {
  const w = 280;
  const h = heightPx;
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(w, h) * 0.31;
  const angles = Array.from({ length: 6 }, (_, i) => ((-90 + i * 60) * Math.PI) / 180);
  const axes = hexAxisLabels();
  const rs = ensureHexRadarNodes(svgEl, cx, cy, radius, angles);

  axes.forEach((ax, i) => {
    rs.labels[i].textContent = curHex && !refHex ? `${ax} ${curHex[i]}` : ax;
  });

  const coordsForVals = (vals) =>
    vals.map((v, i) => {
      const frac = Math.max(0.18, Math.min(1.0, (v - 30) / 69.0));
      return [cx + Math.cos(angles[i]) * radius * frac, cy + Math.sin(angles[i]) * radius * frac];
    });

  const applyFrame = (cVals, rVals) => {
    if (rVals) {
      rs.refPoly.setAttribute("points", coordsForVals(rVals).map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "));
      rs.refPoly.setAttribute("visibility", "visible");
    } else {
      rs.refPoly.setAttribute("visibility", "hidden");
    }
    if (cVals) {
      const pts = coordsForVals(cVals);
      rs.curPoly.setAttribute("points", pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "));
      rs.curPoly.setAttribute("visibility", "visible");
      pts.forEach(([px, py], i) => {
        rs.dots[i].setAttribute("cx", px.toFixed(1));
        rs.dots[i].setAttribute("cy", py.toFixed(1));
        rs.dots[i].setAttribute("visibility", "visible");
      });
    } else {
      rs.curPoly.setAttribute("visibility", "hidden");
      rs.dots.forEach((d) => d.setAttribute("visibility", "hidden"));
    }
  };

  if (rs.raf) {
    cancelAnimationFrame(rs.raf);
    rs.raf = 0;
  }

  const fromCur = rs.curVals;
  const fromRef = rs.refVals;
  const canAnimate = !prefersReducedMotion() && ((fromCur && curHex) || (fromRef && refHex));
  if (!canAnimate) {
    rs.curVals = curHex ? [...curHex] : null;
    rs.refVals = refHex ? [...refHex] : null;
    applyFrame(rs.curVals, rs.refVals);
    return;
  }

  const startCur = fromCur ? [...fromCur] : curHex ? [...curHex] : null;
  const startRef = fromRef ? [...fromRef] : refHex ? [...refHex] : null;
  const dur = 180;
  const t0 = performance.now();
  const lerpArr = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);

  const step = (now) => {
    const raw = Math.min(1, (now - t0) / dur);
    const k = 1 - (1 - raw) ** 3;
    const cNow = curHex ? lerpArr(startCur, curHex, k) : null;
    const rNow = refHex ? lerpArr(startRef, refHex, k) : null;
    rs.curVals = cNow;
    rs.refVals = rNow;
    applyFrame(cNow, rNow);
    if (raw < 1) {
      rs.raf = requestAnimationFrame(step);
    } else {
      rs.curVals = curHex ? [...curHex] : null;
      rs.refVals = refHex ? [...refHex] : null;
      rs.raf = 0;
    }
  };
  rs.raf = requestAnimationFrame(step);
}

function renderAllRadars() {
  const attrs = getCurrentAttrsDict();
  const curHex = attrs ? computePesHexagon(attrs) : null;
  drawHexSvg(els.liveRadarSvg, curHex, null, 185);

  const rec = getSelectedPreset();
  let refHex = null;
  if (rec) {
    const refAttrs = {};
    LIVE_ATTRIBUTES.forEach(([name], idx) => {
      refAttrs[name] = rec.a[idx];
    });
    refHex = computePesHexagon(refAttrs);
  }
  drawHexSvg(els.dbRadarSvg, curHex, refHex, 210);
  updateDbDelta(curHex, refHex, rec);
}

function updateDbDelta(curHex, refHex, rec) {
  const wrap = els.dbDeltaChips;
  if (!rec || !refHex) {
    wrap.innerHTML = `<p class="delta-empty">${escapeHtml(t("delta_none"))}</p>`;
    return;
  }
  const axes = hexAxisLabels();
  const curOvr = state.targetOvr ?? state.displayedOvr;
  const curH = Number(els.fldHeight.value);
  const curW = Number(els.fldWeight.value);
  const fmtD = (n) => (n > 0 ? `+${n}` : `${n}`);
  const clsD = (n) => (n > 0 ? "pos" : n < 0 ? "neg" : "zero");
  const chip = (txt, cls = "") => `<span class="delta-chip ${cls}">${escapeHtml(txt)}</span>`;

  if (curHex && curOvr !== null && Number.isInteger(curH) && Number.isInteger(curW)) {
    const dOvr = rec.ovr - curOvr;
    const dH = rec.h - curH;
    const dW = rec.w - curW;
    const ovrPrefix = t("ovr_short");
    const row1 = [
      chip(`${ovrPrefix} ${curOvr} → ${rec.ovr} (${fmtD(dOvr)})`, clsD(dOvr)),
      chip(`H ${rec.h} (${fmtD(dH)}cm)`, clsD(dH)),
      chip(`W ${rec.w} (${fmtD(dW)}kg)`, clsD(dW)),
    ].join("");
    const row2 = axes
      .map((ax, i) => {
        const diff = refHex[i] - curHex[i];
        return chip(`${ax} ${refHex[i]} (${fmtD(diff)})`, clsD(diff));
      })
      .join("");
    wrap.innerHTML = `<div class="delta-chip-row">${row1}</div><div class="delta-chip-row">${row2}</div>`;
  } else {
    const row1 = [chip(`OVR ${rec.ovr}`), chip(`${rec.h}cm / ${rec.w}kg`)].join("");
    const row2 = axes.map((ax, i) => chip(`${ax} ${refHex[i]}`)).join("");
    wrap.innerHTML = `<div class="delta-chip-row">${row1}</div><div class="delta-chip-row">${row2}</div>`;
  }
}

const PITCH_COORDS = {
  GK: [0.07, 0.50],
  CB: [0.22, 0.50],
  LB: [0.24, 0.19],
  RB: [0.24, 0.81],
  DMF: [0.40, 0.50],
  CMF: [0.53, 0.50],
  LMF: [0.55, 0.19],
  RMF: [0.55, 0.81],
  AMF: [0.68, 0.50],
  LWF: [0.83, 0.19],
  RWF: [0.83, 0.81],
  SS: [0.79, 0.50],
  CF: [0.92, 0.50],
};

function ensurePitchNodes(svg) {
  if (svg.dataset.inited === "1") return;
  const w = 760;
  const h = 220;
  const px = 28;
  const py = 16;
  const x0 = px;
  const y0 = py;
  const x1 = w - px;
  const y1 = h - py;
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const pw = x1 - x0;
  const ph = y1 - y0;

  let out = `
    <rect x="${x0}" y="${y0}" width="${pw}" height="${ph}" fill="none" stroke="#2e6f4e" stroke-width="2" />
    <line x1="${mx}" y1="${y0}" x2="${mx}" y2="${y1}" stroke="#2e6f4e" stroke-width="2" />
    <circle cx="${mx}" cy="${my}" r="32" fill="none" stroke="#2e6f4e" stroke-width="2" />
    <rect x="${x0}" y="${my - 50}" width="58" height="100" fill="none" stroke="#2e6f4e" stroke-width="2" />
    <rect x="${x1 - 58}" y="${my - 50}" width="58" height="100" fill="none" stroke="#2e6f4e" stroke-width="2" />
  `;

  for (const [pname, [rx, ry]] of Object.entries(PITCH_COORDS)) {
    const cx = (x0 + rx * pw).toFixed(1);
    const cy = (y0 + ry * ph).toFixed(1);
    const cyTop = (Number(cy) - 3).toFixed(1);
    const cyBot = (Number(cy) + 10).toFixed(1);
    out += `
      <g class="pitch-node" data-pos="${pname}" data-cx="${cx}" data-cy="${cy}" tabindex="0" role="button" aria-label="${pname} C">
        <circle class="pitch-halo" cx="${cx}" cy="${cy}" r="21" />
        <circle class="pitch-bg" cx="${cx}" cy="${cy}" r="17" fill="#1e293b" stroke="#a8b8cf" stroke-width="1.3" />
        <text class="pitch-lbl" x="${cx}" y="${cyTop}" fill="#f8fafc" font-size="9.5" font-weight="700" text-anchor="middle">${pname}</text>
        <text class="pitch-lvl" x="${cx}" y="${cyBot}" fill="#a8b8cf" font-size="9.5" font-weight="700" text-anchor="middle">C</text>
      </g>
    `;
  }
  svg.innerHTML = out;
  svg.dataset.inited = "1";
}

function renderPitchSvg() {
  const svg = els.pitchSvg;
  ensurePitchNodes(svg);
  const palette = {
    A: ["#065f46", "#34d399"],
    B: ["#1e3a8a", "#93c5fd"],
    C: ["#1e293b", "#a8b8cf"],
  };
  const regPos = els.fldRegPos.value;

  for (const node of svg.querySelectorAll(".pitch-node")) {
    const pname = node.dataset.pos;
    const lvl = els.posSelects[pname]?.value || "C";
    const [fillC, txtC] = palette[lvl] || palette.C;
    const borderC = pname === regPos ? "#fbbf24" : txtC;
    const bw = pname === regPos ? 2.4 : 1.3;
    const bg = node.querySelector(".pitch-bg");
    const lblTxt = node.querySelector(".pitch-lbl");
    const lvlTxt = node.querySelector(".pitch-lvl");
    const dispPos = locTerm(POS_NAMES, pname);
    bg.setAttribute("fill", fillC);
    bg.setAttribute("stroke", borderC);
    bg.setAttribute("stroke-width", String(bw));
    if (lblTxt) lblTxt.textContent = dispPos;
    lvlTxt.setAttribute("fill", txtC);
    lvlTxt.textContent = lvl;
    node.setAttribute("aria-label", `${dispPos} ${lvl}`);

    if (state.pulsePos === pname && !prefersReducedMotion()) {
      svg.querySelectorAll(".pitch-pulse").forEach((p) => p.remove());
      const pulse = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      pulse.setAttribute("class", "pitch-pulse");
      pulse.setAttribute("cx", node.dataset.cx);
      pulse.setAttribute("cy", node.dataset.cy);
      pulse.setAttribute("r", "17");
      node.insertBefore(pulse, node.firstChild);
      pulse.addEventListener("animationend", () => pulse.remove(), { once: true });
    }
  }
  state.pulsePos = null;
}

function cyclePositionNode(pname) {
  if (!state.saveObj || !els.posSelects[pname]) return;
  captureUndoSnapshot();
  const cur = els.posSelects[pname].value;
  const nxt = cur === "C" ? "B" : cur === "B" ? "A" : "C";
  els.posSelects[pname].value = nxt;
  state.pulsePos = pname;
  markDirty();
  renderPitchSvg();
}

function updateSkillCounts() {
  let sk = 0;
  for (const cb of Object.values(els.skillChecks || {})) if (cb.checked) sk++;
  let cm = 0;
  for (const cb of Object.values(els.comChecks || {})) if (cb.checked) cm++;
  els.skillCountLabel.textContent = t("lbl_skill_count", { sk, cm });
}

function filterSkills() {
  const q = els.skillFilter.value.trim().toLowerCase();
  for (const { name, lbl, span } of els.skillLabels) {
    const desc = (SKILL_DESCRIPTIONS[name] || []).join(" ").toLowerCase();
    const loc = (span?.textContent || "").toLowerCase();
    const match = !q || name.toLowerCase().includes(q) || loc.includes(q) || desc.includes(q);
    lbl.classList.toggle("hidden-item", !match);
  }
  for (const { name, lbl, span } of els.comLabels) {
    const desc = (SKILL_DESCRIPTIONS[name] || []).join(" ").toLowerCase();
    const loc = (span?.textContent || "").toLowerCase();
    const match = !q || name.toLowerCase().includes(q) || loc.includes(q) || desc.includes(q);
    lbl.classList.toggle("hidden-item", !match);
  }
}

function updateBaseCopyLabel() {
  const rawId = els.fldBaseCopy.value.trim();
  const setEditedFlagUi = (isZero) => {
    if (!state.saveObj && !rawId) {
      els.editedFaceVal.textContent = "-";
      els.editedFaceVal.style.color = "";
      return;
    }
    if (isZero === null) {
      els.editedFaceVal.textContent = "-";
      els.editedFaceVal.style.color = "";
      return;
    }
    els.editedFaceVal.textContent = isZero ? t("edited_face_on") : t("edited_face_off");
    els.editedFaceVal.style.color = isZero ? "#34d399" : "#fbbf24";
  };

  if (!rawId || rawId === "0") {
    els.baseCopyLabel.textContent = t("none_0");
    setEditedFlagUi(true);
    return;
  }
  const pid = Number(rawId);
  if (!Number.isInteger(pid) || pid < 0) {
    els.baseCopyLabel.textContent = t("invalid_id");
    setEditedFlagUi(null);
    return;
  }
  setEditedFlagUi(false);
  const leg = state.legendsById.get(pid);
  if (leg) {
    els.baseCopyLabel.textContent = `${leg.name} [${leg.type} PES 2021, OVR ${leg.ovr}]`;
    return;
  }
  const name = state.playersById.get(pid);
  const club = state.saveObj ? state.saveObj.roster_pid_clubs.get(pid) : null;
  if (name && club) els.baseCopyLabel.textContent = `${name} (${club})`;
  else if (name) els.baseCopyLabel.textContent = name;
  else if (club) els.baseCopyLabel.textContent = t("player_in_club", { club, pid });
  else els.baseCopyLabel.textContent = t("custom_id", { pid });
}

function refreshBootSelect() {
  if (!els.bootSelect) return;
  const opts = [`<option value="">-- ${escapeHtml(t("boot_select_custom"))} --</option>`];
  for (const b of state.bootsDb) {
    opts.push(`<option value="${b.id}">${escapeHtml(`${b.id} — ${b.name} (${b.color})`)}</option>`);
  }
  els.bootSelect.innerHTML = opts.join("");
}

function updateBootLabel() {
  if (!els.bootLabel) return;
  const raw = els.fldBootId.value.trim();
  const bid = Number(raw);
  if (!raw || !Number.isInteger(bid) || bid < 0 || bid > 9999) {
    els.bootLabel.textContent = t("invalid_id");
    if (els.bootSelect) els.bootSelect.value = "";
    return;
  }
  if (bid === 0) {
    els.bootLabel.textContent = t("none_0");
    if (els.bootSelect) els.bootSelect.value = "";
    return;
  }
  const b = state.bootsById.get(bid);
  if (b) {
    els.bootLabel.textContent = `${b.name} — ${b.color} (${b.mat})`;
    if (els.bootSelect) els.bootSelect.value = String(bid);
  } else {
    els.bootLabel.textContent = t("boot_custom_id", { id: bid });
    if (els.bootSelect) els.bootSelect.value = "";
  }
}

function ovrTierClass(ovr) {
  if (ovr >= 85) return "ovr-pill-high";
  if (ovr >= 75) return "ovr-pill-mid";
  return "ovr-pill-low";
}

function renderCustomListbox(container, items, activeIdx, renderItemHtml) {
  container.innerHTML = items
    .map((item, idx) => {
      const active = idx === activeIdx;
      return `<button type="button" role="option" class="custom-option${active ? " active" : ""}" aria-selected="${active}" data-idx="${idx}">${renderItemHtml(item, idx)}</button>`;
    })
    .join("");
}

function setCustomListboxActive(container, idx, scroll = true) {
  let activeBtn = null;
  for (const btn of container.querySelectorAll(".custom-option")) {
    const isAct = Number(btn.dataset.idx) === idx;
    btn.classList.toggle("active", isAct);
    btn.setAttribute("aria-selected", isAct ? "true" : "false");
    if (isAct) activeBtn = btn;
  }
  if (scroll && activeBtn) activeBtn.scrollIntoView({ block: "nearest" });
}

function bindCustomListbox(container, getLen, onSelect) {
  container.addEventListener("click", (e) => {
    const btn = e.target.closest(".custom-option");
    if (!btn) return;
    container.focus();
    onSelect(Number(btn.dataset.idx), false);
  });
  container.addEventListener("keydown", (e) => {
    const total = getLen();
    if (!total) return;
    const cur = Number(container.dataset.activeIdx ?? -1);
    let next = null;
    if (e.key === "ArrowDown") next = Math.min(total - 1, Math.max(0, cur + 1));
    else if (e.key === "ArrowUp") next = Math.max(0, (cur < 0 ? total : cur) - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = total - 1;
    if (next === null) return;
    e.preventDefault();
    onSelect(next, true);
  });
}

function refreshFaceLegendAndList() {
  els.faceSearchLegend.textContent = t("grp_app_search", {
    leg: state.legendsDb.length,
    db: state.playersDb.length,
  });
  els.faceLegendsLabel.textContent = t("chk_include_legends", { n: state.legendsDb.length });

  const q = els.faceSearch.value.trim().toLowerCase();
  const onlySave = els.faceOnlySave.checked;
  const incLeg = els.faceIncludeLegends.checked;
  const saveClubs = state.saveObj ? state.saveObj.roster_pid_clubs : new Map();

  const matches = [];
  const seen = new Set();
  let total = 0;

  if (incLeg) {
    for (const leg of state.legendsDb) {
      const pid = Number(leg.id);
      if (q) {
        const hay = `${leg.name} ${pid} ${leg.nat || ""} ${leg.type || ""} leggenda legend iconic`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      total++;
      if (matches.length < 250) {
        matches.push({
          pid,
          label: `${leg.name} (ID: ${pid})`,
          sub: `${leg.type || "Legend"} PES 2021 • ${leg.nat || ""}`,
          ovr: Number(leg.ovr) || null,
          isLegend: true,
        });
      }
      seen.add(pid);
    }
  }

  for (const [pid, name] of state.playersDb) {
    if (seen.has(pid)) continue;
    const club = saveClubs.get(pid) || "";
    if (onlySave && !club) continue;
    if (q) {
      if (!name.toLowerCase().includes(q) && !String(pid).includes(q) && !club.toLowerCase().includes(q)) continue;
    }
    total++;
    if (matches.length < 250) {
      matches.push({
        pid,
        label: `${name} (ID: ${pid})`,
        sub: club || t("not_in_save"),
        ovr: null,
        isLegend: false,
      });
      seen.add(pid);
    }
  }

  state.filteredFaceItems = matches;
  state.selectedFaceIdx = -1;
  els.faceListbox.dataset.activeIdx = "-1";
  renderCustomListbox(els.faceListbox, matches, -1, (item) => {
    const badge = item.ovr ? `<span class="ovr-pill ${ovrTierClass(item.ovr)}">${item.ovr}</span>` : "";
    const leg = item.isLegend ? `<span class="leg-badge">&#9733; Legend</span>` : "";
    return `${badge}${leg}<span class="opt-main">${escapeHtml(item.label)}</span><span class="opt-sub">${escapeHtml(item.sub)}</span>`;
  });
  els.faceCountLabel.textContent = t("lbl_results_count", { shown: matches.length, total });
}

function refreshCombinerLegendsAndLists() {
  const celebCount = state.binMotionsDb.filter((r) => r.c1 >= 1 && r.c1 <= 162).length;
  els.combAnimLegend.textContent = t("comb_anim_box", { count: state.binMotionsDb.length });
  els.combCelebLegend.textContent = t("comb_celeb_box", { celeb_count: celebCount });

  // 1. Face
  {
    const q = els.combFaceQ.value.trim().toLowerCase();
    const saveClubs = state.saveObj ? state.saveObj.roster_pid_clubs : new Map();
    const items = [];
    const seen = new Set();
    for (const leg of state.legendsDb) {
      const pid = Number(leg.id);
      const lbl = `${leg.name} (ID: ${pid}) — [${leg.type}, OVR ${leg.ovr}]`;
      if (!q || lbl.toLowerCase().includes(q)) {
        items.push([pid, lbl]);
        seen.add(pid);
      }
      if (items.length >= 200) break;
    }
    if (items.length < 200) {
      for (const [pid, name] of state.playersDb) {
        if (seen.has(pid)) continue;
        const club = saveClubs.get(pid);
        if (!club) continue;
        const lbl = `${name} (ID: ${pid}) — ${club}`;
        if (!q || lbl.toLowerCase().includes(q)) {
          items.push([pid, lbl]);
          seen.add(pid);
        }
        if (items.length >= 200) break;
      }
    }
    state.combFaceItems = items;
    els.combFaceSel.innerHTML = items.map(([, lbl], i) => `<option value="${i}">${escapeHtml(lbl)}</option>`).join("");
  }

  // 2. Physique
  {
    const q = els.combPhysQ.value.trim().toLowerCase();
    const items = [];
    for (const r of state.presetPlayers) {
      const hay = `${r.n} ${r.t} ${r.h} ${r.w} ${r.f}`.toLowerCase();
      if (!q || hay.includes(q)) items.push(r);
      if (items.length >= 200) break;
    }
    state.combPhysItems = items;
    els.combPhysSel.innerHTML = items
      .map((r, i) => `<option value="${i}">${escapeHtml(`${r.n} — ${r.h}cm, ${r.w}kg, ${r.f} (${r.t})`)}</option>`)
      .join("");
  }

  // 3. Animations
  {
    const q = els.combAnimQ.value.trim().toLowerCase();
    const fmt = (prefix, cfg) =>
      `${prefix} (DH:${cfg.dribble_hunch} DA:${cfg.dribble_arm} RH:${cfg.run_hunch} RA:${cfg.run_arm} C:${cfg.corner_kick} FK:${cfg.free_kick} PK:${cfg.penalty_kick})`;
    const items = [];
    if (state.loadedData) {
      const d = state.loadedData;
      const cur = {
        dribble_hunch: d.dribble_hunch,
        dribble_arm: d.dribble_arm,
        run_hunch: d.run_hunch,
        run_arm: d.run_arm,
        corner_kick: d.corner_kick,
        free_kick: d.free_kick,
        penalty_kick: d.penalty_kick,
      };
      const lbl = fmt(t("anim_preset_current"), cur);
      if (!q || lbl.toLowerCase().includes(q)) items.push([lbl, cur]);
    }
    for (const [name, cfg] of Object.entries(state.customPresets.animations).sort()) {
      const lbl = fmt(name, cfg);
      if (!q || lbl.toLowerCase().includes(q)) items.push([lbl, cfg]);
    }
    for (const r of state.binMotionsDb) {
      if (q) {
        const hay = `${r.n} ${r.s} ${r.id} ${r.leg ? "legend leggenda" : ""}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const cfg = {
        dribble_hunch: r.dh,
        dribble_arm: r.da,
        run_hunch: r.rh,
        run_arm: r.ra,
        corner_kick: r.ck,
        free_kick: r.fk,
        penalty_kick: r.pk,
      };
      const star = r.leg ? ", ★" : "";
      items.push([fmt(`${r.n} (ID:${r.id}, OVR ${r.ovr}${star})`, cfg), cfg]);
      if (items.length >= 240) break;
    }
    for (const [key, cfg] of DEFAULT_ANIM_PRESETS) {
      const lbl = fmt(t(key), cfg);
      if (!q || lbl.toLowerCase().includes(q)) items.push([lbl, cfg]);
    }
    state.combAnimItems = items;
    els.combAnimSel.innerHTML = items.map(([lbl], i) => `<option value="${i}">${escapeHtml(lbl)}</option>`).join("");
  }

  // 4. Celebrations
  {
    const q = els.combCelebQ.value.trim().toLowerCase();
    const notes = state.customPresets.celebrations;
    const curCid = state.loadedData ? state.loadedData.celebration1 : null;
    const items = [];
    const seen = new Set();

    for (const [cidStr, meta] of Object.entries(notes).sort((a, b) => Number(a[0]) - Number(b[0]))) {
      const cid = Number(cidStr);
      const tag = cid === curCid ? ` ${t("celeb_current_tag")}` : "";
      const lbl = `ID ${cid} — ${meta.label || ""}${tag}`;
      if (!q || lbl.toLowerCase().includes(q)) items.push([cid, lbl]);
      seen.add(cid);
    }
    if (curCid !== null && !seen.has(curCid)) {
      const base = curCid === 0 ? t("celeb_none").trim() : t("celeb_slot", { cid: curCid });
      const lbl = `ID ${curCid} — ${base} ${t("celeb_current_tag")}`;
      if (!q || lbl.toLowerCase().includes(q)) items.push([curCid, lbl]);
      seen.add(curCid);
    }
    if (/^\d+$/.test(q) && Number(q) >= 0 && Number(q) <= 162) {
      const qid = Number(q);
      if (!seen.has(qid)) {
        const lbl = qid === 0 ? `ID 0 ${t("celeb_none")}` : `ID ${qid} — ${t("celeb_slot", { cid: qid })}`;
        items.push([qid, lbl]);
        seen.add(qid);
      }
    }
    let addedPlayers = 0;
    for (const r of state.binMotionsDb) {
      if (!(r.c1 >= 1 && r.c1 <= 162)) continue;
      if (q) {
        const hay = `${r.n} ${r.s} ${r.id} ${r.c1} ${r.leg ? "legend leggenda" : ""}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const star = r.leg ? ", ★" : "";
      items.push([r.c1, `${r.n} (ID:${r.id}, OVR ${r.ovr}${star}) → ${t("celeb_id_short", { cid: r.c1 })}`]);
      if (++addedPlayers >= 200) break;
    }
    for (let cid = 0; cid <= 162; cid++) {
      if (seen.has(cid)) continue;
      const lbl = cid === 0 ? `ID 0 ${t("celeb_none")}` : `ID ${cid} — ${t("celeb_slot", { cid })}`;
      if (!q || lbl.toLowerCase().includes(q)) items.push([cid, lbl]);
      if (items.length >= 280 && !q) break;
    }
    state.combCelebItems = items;
    els.combCelebSel.innerHTML = items.map(([, lbl], i) => `<option value="${i}">${escapeHtml(lbl)}</option>`).join("");
  }
}

function selectPresetIndex(idx, scroll = true) {
  if (!(idx >= 0 && idx < state.filteredPresets.length)) return;
  state.selectedPresetIdx = idx;
  els.presetListbox.dataset.activeIdx = String(idx);
  setCustomListboxActive(els.presetListbox, idx, scroll);
  showPresetDetail(state.filteredPresets[idx]);
}

function refreshPresetDb() {
  els.tabBtnDatabase.textContent = t("tab_database", { n: state.presetPlayers.length });
  const q = els.presetSearch.value.trim().toLowerCase();
  const matches = [];
  let total = 0;
  for (const rec of state.presetPlayers) {
    if (q) {
      const rpLoc = locTerm(POS_NAMES, rec.rp);
      const hay = `${rec.n} ${rec.t} ${rec.l} ${rec.rp} ${rpLoc} ${rec.nat_s}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    total++;
    if (matches.length < 250) matches.push(rec);
  }
  state.filteredPresets = matches;
  state.selectedPresetIdx = matches.length ? 0 : -1;
  els.presetListbox.dataset.activeIdx = String(state.selectedPresetIdx);
  renderCustomListbox(els.presetListbox, matches, state.selectedPresetIdx, (r) => {
    const pill = `<span class="ovr-pill ${ovrTierClass(r.ovr)}">${r.ovr}</span>`;
    return `${pill}<span class="opt-main">${escapeHtml(r.n)}</span><span class="opt-sub">${escapeHtml(`${locTerm(POS_NAMES, r.rp)} • ${r.t}`)}</span>`;
  });
  els.presetCountLabel.textContent = t("lbl_results_count", { shown: matches.length, total });
  if (matches.length) {
    showPresetDetail(matches[0]);
  } else {
    els.presetDetailText.textContent = t("db_not_found");
    renderAllRadars();
  }
}

function getSelectedPreset() {
  const idx = state.selectedPresetIdx >= 0 ? state.selectedPresetIdx : 0;
  return state.filteredPresets[idx] || null;
}

function showPresetDetail(rec) {
  const sk = rec.s.reduce((a, b) => a + b, 0);
  els.presetDetailText.textContent = t("db_detail_fmt", {
    name: rec.n,
    team: rec.t,
    league: rec.l,
    ovr: rec.ovr,
    rp: locTerm(POS_NAMES, rec.rp),
    ps: locTerm(PLAYING_STYLE_NAMES, rec.ps),
    h: rec.h,
    w: rec.w,
    age: rec.age,
    foot: rec.f,
    nat: rec.nat_s,
    sk,
  });
  renderAllRadars();
}

function captureUndoSnapshot() {
  if (!state.saveObj) return;
  const attrs = {};
  for (const [k, inp] of Object.entries(els.attrInputs)) attrs[k] = inp.value;
  const positions = {};
  for (const [k, sel] of Object.entries(els.posSelects)) positions[k] = sel.value;
  const skills = {};
  for (const [k, cb] of Object.entries(els.skillChecks)) skills[k] = cb.checked;
  const com_styles = {};
  for (const [k, cb] of Object.entries(els.comChecks)) com_styles[k] = cb.checked;

  state.undoSnapshot = {
    name: els.fldName.value,
    shirtName: els.fldShirtName.value,
    height: els.fldHeight.value,
    weight: els.fldWeight.value,
    age: els.fldAge.value,
    foot: els.fldFoot.value,
    nat: els.fldNat.value,
    regPos: els.fldRegPos.value,
    style: els.fldStyle.value,
    weakUsage: els.fldWeakUsage.value,
    weakAcc: els.fldWeakAcc.value,
    form: els.fldForm.value,
    injury: els.fldInjury.value,
    clubShirt: els.fldClubShirt.value,
    natShirt: els.fldNatShirt.value,
    baseCopy: els.fldBaseCopy.value,
    bootId: els.fldBootId.value,
    physique: els.physSelects.map((s) => s.value),
    motions: Object.fromEntries(Object.entries(els.motionSelects).map(([k, s]) => [k, s.value])),
    attrs,
    positions,
    skills,
    com_styles,
  };
}

function undoLast() {
  const s = state.undoSnapshot;
  if (!s) return;
  state.undoSnapshot = null;
  state.loading = true;
  try {
    els.fldName.value = s.name;
    els.fldShirtName.value = s.shirtName;
    els.fldHeight.value = s.height;
    els.fldWeight.value = s.weight;
    els.fldAge.value = s.age;
    els.fldFoot.value = s.foot;
    els.fldNat.value = s.nat;
    els.fldRegPos.value = s.regPos;
    els.fldStyle.value = s.style;
    els.fldWeakUsage.value = s.weakUsage;
    els.fldWeakAcc.value = s.weakAcc;
    els.fldForm.value = s.form;
    els.fldInjury.value = s.injury;
    els.fldClubShirt.value = s.clubShirt;
    els.fldNatShirt.value = s.natShirt;
    els.fldBaseCopy.value = s.baseCopy;
    els.fldBootId.value = s.bootId;
    els.physSelects.forEach((sel, i) => (sel.value = s.physique[i]));
    Object.entries(s.motions).forEach(([k, v]) => (els.motionSelects[k].value = v));
    for (const [k, v] of Object.entries(s.attrs)) {
      els.attrInputs[k].value = v;
      if (validateNumberInput(els.attrInputs[k], 40, 99)) {
        els.attrDots[k].style.color = tierColor(Number(v));
      }
    }
    for (const [k, v] of Object.entries(s.positions)) els.posSelects[k].value = v;
    for (const [k, v] of Object.entries(s.skills)) els.skillChecks[k].checked = v;
    for (const [k, v] of Object.entries(s.com_styles)) els.comChecks[k].checked = v;
    updateShirtAsciiHint();
    updateBaseCopyLabel();
    updateBootLabel();
    updateSkillCounts();
  } finally {
    state.loading = false;
  }
  markDirty();
  refreshLiveOvr(true);
  refreshMotionsSummary();
  flashFields([els.ovrBadge]);
  setStatus(t("status_undone"), "info");
}

function populateUiFromSave(saveObj, selectFirst = true) {
  state.saveObj = saveObj;
  const d = saveObj.readPlayer();
  state.loadedData = d;
  state.undoSnapshot = null;

  state.loading = true;
  try {
    els.fldName.value = d.name;
    els.fldShirtName.value = d.shirt_name;
    els.fldHeight.value = String(d.height);
    els.fldWeight.value = String(d.weight);
    els.fldAge.value = String(d.age);
    els.fldFoot.value = d.foot;
    els.fldNat.value = NATIONALITIES[String(d.nationality)] ? String(d.nationality) : "215";
    els.fldRegPos.value = d.reg_pos;
    els.fldStyle.value = d.playing_style;
    els.fldWeakUsage.value = String(d.weak_usage);
    els.fldWeakAcc.value = String(d.weak_acc);
    els.fldForm.value = String(d.form);
    els.fldInjury.value = String(d.injury);
    els.fldClubShirt.value = d.club_shirt === null ? "" : String(d.club_shirt);
    els.fldNatShirt.value = d.national_shirt === null ? "" : String(d.national_shirt);

    for (const [k, v] of Object.entries(d.attributes)) {
      const inp = els.attrInputs[k];
      inp.value = String(v);
      validateNumberInput(inp, 40, 99);
      els.attrDots[k].style.color = tierColor(v);
    }
    for (const [k, v] of Object.entries(d.positions)) els.posSelects[k].value = v;
    for (const [k, v] of Object.entries(d.skills)) els.skillChecks[k].checked = Boolean(v);
    for (const [k, v] of Object.entries(d.com_styles)) els.comChecks[k].checked = Boolean(v);

    els.motionSelects.motDh.value = String(d.dribble_hunch);
    els.motionSelects.motDa.value = String(d.dribble_arm);
    els.motionSelects.motRh.value = String(d.run_hunch);
    els.motionSelects.motRa.value = String(d.run_arm);
    els.motionSelects.motCk.value = String(d.corner_kick);
    els.motionSelects.motFk.value = String(d.free_kick);
    els.motionSelects.motPk.value = String(d.penalty_kick);
    els.motionSelects.motC1.value = String(d.celebration1);

    els.fldBaseCopy.value = String(d.base_copy);
    els.fldBootId.value = String(d.boot_id);
    d.physique.forEach((pval, idx) => (els.physSelects[idx].value = String(pval)));

    for (const [el, lo, hi, opt] of [
      [els.fldHeight, 140, 220, false],
      [els.fldWeight, 40, 135, false],
      [els.fldAge, 15, 50, false],
      [els.fldClubShirt, 0, 999, true],
      [els.fldNatShirt, 0, 999, true],
      [els.fldBaseCopy, 0, 99999999, false],
      [els.fldBootId, 0, 9999, false],
    ]) {
      validateNumberInput(el, lo, hi, opt);
    }
  } finally {
    state.loading = false;
  }

  updateShirtAsciiHint();
  updateBaseCopyLabel();
  updateBootLabel();
  updateSkillCounts();
  refreshMotionsSummary();
  refreshLoadedLabels();
  refreshFaceLegendAndList();
  refreshCombinerLegendsAndLists();
  refreshLiveOvr(false);
  setLoadedUi(true);
  setDirty(false);
  if (selectFirst) switchTab("general");
}

function collectInputs() {
  const intField = (el, lo, hi, label) => {
    const raw = el.value.trim();
    const v = Number(raw);
    if (!raw || !Number.isInteger(v) || v < lo || v > hi) {
      el.setAttribute("aria-invalid", "true");
      el.focus();
      throw new Error(t("err_range_fmt", { label, lo, hi }));
    }
    return v;
  };
  const optIntField = (el, lo, hi, label) => {
    const raw = el.value.trim();
    if (!raw) return null;
    return intField(el, lo, hi, label);
  };

  const attributes = {};
  for (const [k] of LIVE_ATTRIBUTES) {
    attributes[k] = intField(els.attrInputs[k], 40, 99, k);
  }
  const positions = {};
  for (const [k, sel] of Object.entries(els.posSelects)) positions[k] = sel.value;
  const skills = {};
  for (const [k, cb] of Object.entries(els.skillChecks)) skills[k] = cb.checked;
  const com_styles = {};
  for (const [k, cb] of Object.entries(els.comChecks)) com_styles[k] = cb.checked;

  return {
    name: els.fldName.value.trim(),
    shirt_name: els.fldShirtName.value.trim(),
    height: intField(els.fldHeight, 140, 220, t("fld_height")),
    weight: intField(els.fldWeight, 40, 135, t("fld_weight")),
    age: intField(els.fldAge, 15, 50, t("fld_age")),
    foot: els.fldFoot.value,
    reg_pos: els.fldRegPos.value,
    playing_style: els.fldStyle.value,
    weak_usage: Number(els.fldWeakUsage.value),
    weak_acc: Number(els.fldWeakAcc.value),
    form: Number(els.fldForm.value),
    injury: Number(els.fldInjury.value),
    nationality: Number(els.fldNat.value),
    club_shirt: optIntField(els.fldClubShirt, 0, 999, t("fld_club_shirt")),
    national_shirt: optIntField(els.fldNatShirt, 0, 999, t("fld_nat_shirt")),
    dribble_hunch: Number(els.motionSelects.motDh.value),
    dribble_arm: Number(els.motionSelects.motDa.value),
    run_hunch: Number(els.motionSelects.motRh.value),
    run_arm: Number(els.motionSelects.motRa.value),
    corner_kick: Number(els.motionSelects.motCk.value),
    free_kick: Number(els.motionSelects.motFk.value),
    penalty_kick: Number(els.motionSelects.motPk.value),
    celebration1: Number(els.motionSelects.motC1.value),
    base_copy: intField(els.fldBaseCopy, 0, 99999999, "Base Copy ID"),
    boot_id: intField(els.fldBootId, 0, 9999, "Boot ID"),
    physique: els.physSelects.map((s) => Number(s.value)),
    attributes,
    positions,
    skills,
    com_styles,
  };
}

function triggerDownload(bytes, filename, mime = "application/octet-stream") {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function downloadDataBin() {
  if (!state.saveObj) return;
  try {
    const vals = collectInputs();
    const prevLabel = state.saveObj.label || "data.bin";
    state.saveObj.writePlayer(vals);
    triggerDownload(state.saveObj.raw, "data.bin");
    populateUiFromSave(new PS4BALSave(state.saveObj.raw, state.lang, prevLabel), false);
    setStatus(t("status_saved_ok", { name: "data.bin", sha: "browser" }), "ok");
  } catch (err) {
    setStatus(err.message, "err");
  }
}

function exportGarlicZip() {
  if (!state.saveObj) return;
  if (!hasCompleteSceSys(state.sceSysFiles)) {
    setStatus(t("err_need_sce_sys"), "err");
    return;
  }
  try {
    const vals = collectInputs();
    state.saveObj.writePlayer(vals);
    const folder = state.folderName || "BL00000000";
    const entries = {
      [`${folder}/data.bin`]: state.saveObj.raw,
    };
    for (const rel of REQUIRED_SCE_SYS) {
      entries[`${folder}/${rel}`] = state.sceSysFiles.get(rel);
    }
    const prevLabel = state.saveObj.label || "data.bin";
    const zipBytes = window.fflate.zipSync(entries, { level: 1 });
    const outName = `${folder}_edited.zip`;
    triggerDownload(zipBytes, outName, "application/zip");
    populateUiFromSave(new PS4BALSave(state.saveObj.raw, state.lang, prevLabel), false);
    setStatus(t("status_zip_done", { res: outName }), "ok");
  } catch (err) {
    setStatus(err.message, "err");
  }
}

async function loadPackageFromFiles(fileList) {
  if (!fileList || !fileList.length) return;
  if (state.isDirty && state.saveObj && !window.confirm(t("msg_unsaved_load"))) return;

  try {
    // Case A: single .zip
    if (fileList.length === 1 && fileList[0].name.toLowerCase().endsWith(".zip")) {
      const file = fileList[0];
      const buf = new Uint8Array(await file.arrayBuffer());
      const unzipped = window.fflate.unzipSync(buf);
      let binKey = null;
      for (const k of Object.keys(unzipped)) {
        const norm = k.replace(/\\/g, "/");
        if (norm.toLowerCase().endsWith("/data.bin") || norm.toLowerCase() === "data.bin") {
          binKey = k;
          break;
        }
      }
      if (!binKey) throw new Error(t("err_zip_no_bin"));

      const normBin = binKey.replace(/\\/g, "/");
      const slashIdx = normBin.lastIndexOf("/");
      const prefix = slashIdx >= 0 ? normBin.slice(0, slashIdx) : "";
      const folderName = prefix.split("/").filter(Boolean).pop() || "BL00000000";
      const sceMap = new Map();
      for (const [k, bytes] of Object.entries(unzipped)) {
        const norm = k.replace(/\\/g, "/");
        const rel = prefix && norm.startsWith(`${prefix}/`) ? norm.slice(prefix.length + 1) : norm;
        if (REQUIRED_SCE_SYS.includes(rel)) {
          sceMap.set(rel, bytes);
        }
      }

      const raw = new Uint8Array(unzipped[binKey]);
      const saveObj = new PS4BALSave(raw, state.lang, file.name);
      state.originalRaw = new Uint8Array(raw);
      state.folderName = folderName;
      state.sceSysFiles = sceMap;
      populateUiFromSave(saveObj, true);
      setStatus(
        t("status_zip_loaded", { name: file.name, size: (raw.length / 1048576).toFixed(1) }),
        "ok"
      );
      return;
    }

    // Case B: single .bin file
    if (fileList.length === 1 && !fileList[0].webkitRelativePath) {
      const file = fileList[0];
      const raw = new Uint8Array(await file.arrayBuffer());
      const saveObj = new PS4BALSave(raw, state.lang, file.name);
      state.originalRaw = new Uint8Array(raw);
      state.folderName = "BL00000000";
      state.sceSysFiles = null;
      populateUiFromSave(saveObj, true);
      setStatus(
        t("status_bin_loaded", { name: file.name, size: (raw.length / 1048576).toFixed(1) }),
        "info"
      );
      return;
    }

    // Case C: folder upload (multiple files with relative paths)
    let binFile = null;
    const filesArr = Array.from(fileList);
    for (const f of filesArr) {
      const rel = (f._relPath || f.webkitRelativePath || f.name).replace(/\\/g, "/");
      if (rel.toLowerCase().endsWith("/data.bin") || rel.toLowerCase() === "data.bin") {
        binFile = { f, rel };
        break;
      }
    }
    if (!binFile) throw new Error(t("err_zip_no_bin"));

    const slashIdx = binFile.rel.lastIndexOf("/");
    const prefix = slashIdx >= 0 ? binFile.rel.slice(0, slashIdx) : "";
    const folderName = prefix.split("/").filter(Boolean).pop() || "BL00000000";
    const sceMap = new Map();
    for (const f of filesArr) {
      const norm = (f._relPath || f.webkitRelativePath || f.name).replace(/\\/g, "/");
      const rel = prefix && norm.startsWith(`${prefix}/`) ? norm.slice(prefix.length + 1) : norm;
      if (REQUIRED_SCE_SYS.includes(rel)) {
        sceMap.set(rel, new Uint8Array(await f.arrayBuffer()));
      }
    }

    const raw = new Uint8Array(await binFile.f.arrayBuffer());
    const saveObj = new PS4BALSave(raw, state.lang, binFile.rel);
    state.originalRaw = new Uint8Array(raw);
    state.folderName = folderName;
    state.sceSysFiles = sceMap;
    populateUiFromSave(saveObj, true);
    setStatus(
      t("status_folder_loaded", { name: folderName, size: (raw.length / 1048576).toFixed(1) }),
      "ok"
    );
  } catch (err) {
    setStatus(err.message, "err");
  }
}

async function readDropItems(dataTransfer) {
  const items = Array.from(dataTransfer.items || []);
  const collected = [];
  async function walkEntry(entry, prefix = "") {
    if (entry.isFile) {
      const f = await new Promise((resolve, reject) => entry.file(resolve, reject));
      f._relPath = prefix ? `${prefix}/${f.name}` : f.name;
      collected.push(f);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        for (const child of batch) {
          await walkEntry(child, prefix ? `${prefix}/${entry.name}` : entry.name);
        }
      } while (batch.length > 0);
    }
  }
  const entries = items.map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) {
    for (const ent of entries) await walkEntry(ent);
    return collected;
  }
  return Array.from(dataTransfer.files || []);
}

async function initDatabases() {
  const dec = new TextDecoder("utf-8");
  const fetchJson = (url) => fetch(url).then((r) => (r.ok ? r.json() : null));
  const fetchGzipJson = async (url) => {
    const r = await fetch(url);
    if (!r.ok) return [];
    const gz = new Uint8Array(await r.arrayBuffer());
    const plain = window.fflate.gunzipSync(gz);
    return JSON.parse(dec.decode(plain));
  };
  const fetchCsv = async (url) => {
    const r = await fetch(url);
    if (!r.ok) return [];
    return parsePlayersCsv(await r.text());
  };

  try {
    const [weights, legends, playersCsv, presets, binMotions, boots] = await Promise.all([
      fetchJson("./data/pes2021_ovr_weights.json"),
      fetchJson("./data/pes2021_legends.json"),
      fetchCsv("./data/players_db.csv"),
      fetchGzipJson("./data/pes2021_players_db.json.gz"),
      fetchGzipJson("./data/pes2021_bin_motions.json.gz"),
      fetchJson("./data/pes2021_boots.json"),
    ]);

    state.ovrWeights = weights || {};
    state.legendsDb = legends || [];
    state.legendsById = new Map(state.legendsDb.map((x) => [Number(x.id), x]));
    state.playersDb = playersCsv || [];
    state.playersById = new Map(state.playersDb);
    state.presetPlayers = presets || [];
    state.binMotionsDb = binMotions || [];
    state.bootsDb = boots || [];
    state.bootsById = new Map(state.bootsDb.map((b) => [Number(b.id), b]));
    refreshBootSelect();
    updateBootLabel();
    buildMotionExamplesMap();
    refreshMotionOptionLabels();

    refreshFaceLegendAndList();
    refreshCombinerLegendsAndLists();
    refreshPresetDb();
    refreshLiveOvr(false);
  } catch (err) {
    setStatus(`DB load warning: ${err.message}`, "err");
  }
}

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function wireEvents() {
  els.langSelect.value = state.lang;
  els.langSelect.addEventListener("change", () => {
    state.lang = SUPPORTED_LANGS.has(els.langSelect.value) ? els.langSelect.value : "en";
    applyLanguage();
  });

  els.btnOpenSave.addEventListener("click", () => els.fileInput.click());
  els.btnOpenFolder.addEventListener("click", () => els.folderInput.click());
  els.fileInput.addEventListener("change", () => {
    loadPackageFromFiles(els.fileInput.files);
    els.fileInput.value = "";
  });
  els.folderInput.addEventListener("change", () => {
    loadPackageFromFiles(els.folderInput.files);
    els.folderInput.value = "";
  });

  // Dropzone + whole-window drag/drop support
  const dz = els.dropZone;
  dz.addEventListener("click", () => els.fileInput.click());
  dz.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  for (const evName of ["dragenter", "dragover"]) {
    document.body.addEventListener(evName, (e) => {
      e.preventDefault();
      dz.classList.add("dragover");
    });
  }
  for (const evName of ["dragleave", "drop"]) {
    document.body.addEventListener(evName, (e) => {
      e.preventDefault();
      dz.classList.remove("dragover");
    });
  }
  document.body.addEventListener("drop", async (e) => {
    const files = await readDropItems(e.dataTransfer);
    await loadPackageFromFiles(files);
  });

  els.btnResetOrig.addEventListener("click", () => {
    if (!state.originalRaw) return;
    if (state.isDirty && !window.confirm(t("msg_unsaved_reset"))) return;
    const restored = new PS4BALSave(state.originalRaw, state.lang, state.saveObj?.label || "data.bin");
    populateUiFromSave(restored, false);
    setStatus(t("status_reset_ok"), "info");
  });

  els.btnDownloadBin.addEventListener("click", downloadDataBin);
  els.btnExportZip.addEventListener("click", exportGarlicZip);

  // Tabs click + Left/Right arrow keyboard nav
  els.tabList.addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (btn && !btn.disabled) switchTab(btn.dataset.tab);
  });
  els.tabList.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const btns = Array.from(els.tabList.querySelectorAll(".tab-btn")).filter((b) => !b.disabled);
    const idx = btns.findIndex((b) => b.dataset.tab === state.activeTab);
    if (idx < 0) return;
    const next = btns[(idx + (e.key === "ArrowRight" ? 1 : -1) + btns.length) % btns.length];
    next.focus();
    switchTab(next.dataset.tab);
  });

  // Guide modal & OVR badge tooltip
  els.btnGuide.addEventListener("click", () => els.guideDialog.showModal());
  els.btnCloseGuide.addEventListener("click", () => els.guideDialog.close());
  els.guideDialog.addEventListener("click", (e) => {
    if (e.target === els.guideDialog) els.guideDialog.close();
  });

  els.ovrBadge.addEventListener("mouseenter", () => scheduleTooltip(els.ovrBadge, t("ovr_tip")));
  els.ovrBadge.addEventListener("focus", () => showTooltip(els.ovrBadge, t("ovr_tip")));
  els.ovrBadge.addEventListener("mouseleave", hideTooltip);
  els.ovrBadge.addEventListener("blur", hideTooltip);
  els.abOvrInline.addEventListener("mouseenter", () => scheduleTooltip(els.abOvrInline, t("ovr_tip")));
  els.abOvrInline.addEventListener("focus", () => showTooltip(els.abOvrInline, t("ovr_tip")));
  els.abOvrInline.addEventListener("mouseleave", hideTooltip);
  els.abOvrInline.addEventListener("blur", hideTooltip);

  els.dirtyBadge.addEventListener("mouseenter", () => scheduleTooltip(els.dirtyBadge, t("dirty_tip")));
  els.dirtyBadge.addEventListener("focus", () => showTooltip(els.dirtyBadge, t("dirty_tip")));
  els.dirtyBadge.addEventListener("mouseleave", hideTooltip);
  els.dirtyBadge.addEventListener("blur", hideTooltip);
  els.dirtyBadge.addEventListener("click", () => {
    setStatus(t("dirty_tip"), "info");
    flashFields([els.btnDownloadBin, els.btnExportZip]);
  });

  // Hero Tech tooltip
  els.heroTech.addEventListener("mouseenter", () => {
    if (els.heroTech.dataset.tip) scheduleTooltip(els.heroTech, els.heroTech.dataset.tip);
  });
  els.heroTech.addEventListener("focus", () => {
    if (els.heroTech.dataset.tip) showTooltip(els.heroTech, els.heroTech.dataset.tip);
  });
  els.heroTech.addEventListener("mouseleave", hideTooltip);
  els.heroTech.addEventListener("blur", hideTooltip);

  // General field listeners
  for (const inp of [els.fldName, els.fldShirtName, els.fldHeight, els.fldWeight, els.fldAge, els.fldClubShirt, els.fldNatShirt]) {
    inp.addEventListener("input", markDirty);
  }
  els.fldShirtName.addEventListener("input", updateShirtAsciiHint);
  els.fldHeight.addEventListener("input", () => {
    validateNumberInput(els.fldHeight, 140, 220);
    refreshLiveOvr(false);
  });
  els.fldWeight.addEventListener("input", () => {
    validateNumberInput(els.fldWeight, 40, 135);
    refreshLiveOvr(false);
  });
  els.fldAge.addEventListener("input", () => validateNumberInput(els.fldAge, 15, 50));
  els.fldClubShirt.addEventListener("input", () => validateNumberInput(els.fldClubShirt, 0, 999, true));
  els.fldNatShirt.addEventListener("input", () => validateNumberInput(els.fldNatShirt, 0, 999, true));

  for (const sel of [els.fldFoot, els.fldNat, els.fldStyle]) {
    sel.addEventListener("change", markDirty);
  }
  for (const sel of [els.fldRegPos, els.fldWeakUsage, els.fldWeakAcc, els.fldForm, els.fldInjury]) {
    sel.addEventListener("change", () => {
      markDirty();
      refreshLiveOvr(false);
    });
  }

  // Abilities quick buttons
  for (const btn of document.querySelectorAll("[data-all-attr]")) {
    btn.addEventListener("click", () => {
      if (!state.saveObj) return;
      captureUndoSnapshot();
      const val = Number(btn.dataset.allAttr);
      for (const [name, inp] of Object.entries(els.attrInputs)) {
        inp.value = String(val);
        inp.removeAttribute("aria-invalid");
        els.attrDots[name].style.color = tierColor(val);
      }
      markDirty();
      refreshLiveOvr(true);
      flashFields(Object.values(els.attrInputs));
    });
  }
  els.btnMaxOutfield.addEventListener("click", () => {
    if (!state.saveObj) return;
    captureUndoSnapshot();
    const flashed = [];
    for (const [name, inp] of Object.entries(els.attrInputs)) {
      if (!GK_ATTRS.has(name)) {
        inp.value = "99";
        inp.removeAttribute("aria-invalid");
        els.attrDots[name].style.color = tierColor(99);
        flashed.push(inp);
      }
    }
    markDirty();
    refreshLiveOvr(true);
    flashFields(flashed);
  });

  // Positions quick buttons + pitch click/keyboard
  for (const btn of document.querySelectorAll("[data-all-pos]")) {
    btn.addEventListener("click", () => {
      if (!state.saveObj) return;
      captureUndoSnapshot();
      const lvl = btn.dataset.allPos;
      for (const sel of Object.values(els.posSelects)) sel.value = lvl;
      markDirty();
      renderPitchSvg();
      flashFields(Object.values(els.posSelects));
    });
  }
  els.pitchSvg.addEventListener("click", (e) => {
    const node = e.target.closest(".pitch-node");
    if (node) cyclePositionNode(node.dataset.pos);
  });
  els.pitchSvg.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const node = e.target.closest(".pitch-node");
    if (node) {
      e.preventDefault();
      cyclePositionNode(node.dataset.pos);
    }
  });

  // Skills controls
  els.skillFilter.addEventListener("input", filterSkills);
  els.btnSelectAllSkills.addEventListener("click", () => {
    if (!state.saveObj) return;
    captureUndoSnapshot();
    for (const cb of Object.values(els.skillChecks)) cb.checked = true;
    markDirty();
    updateSkillCounts();
  });
  els.btnClearSkills.addEventListener("click", () => {
    if (!state.saveObj) return;
    captureUndoSnapshot();
    for (const cb of Object.values(els.skillChecks)) cb.checked = false;
    markDirty();
    updateSkillCounts();
  });

  // Motions <-> Combiner links
  els.btnToMixer.addEventListener("click", () => switchTab("combiner"));
  for (const btn of document.querySelectorAll(".js-open-motions")) {
    btn.addEventListener("click", () => switchTab("motions"));
  }

  // Appearance
  els.fldBaseCopy.addEventListener("input", () => {
    markDirty();
    validateNumberInput(els.fldBaseCopy, 0, 99999999);
    updateBaseCopyLabel();
  });
  els.fldBootId.addEventListener("input", () => {
    markDirty();
    validateNumberInput(els.fldBootId, 0, 9999);
    updateBootLabel();
  });
  els.bootSelect.addEventListener("change", () => {
    const val = els.bootSelect.value;
    if (!val) return;
    captureUndoSnapshot();
    els.fldBootId.value = val;
    els.fldBootId.removeAttribute("aria-invalid");
    markDirty();
    updateBootLabel();
    flashFields([els.fldBootId]);
  });
  els.btnZeroFace.addEventListener("click", () => {
    captureUndoSnapshot();
    els.fldBaseCopy.value = "0";
    els.fldBaseCopy.removeAttribute("aria-invalid");
    markDirty();
    updateBaseCopyLabel();
  });
  els.btnResetPhys.addEventListener("click", () => {
    captureUndoSnapshot();
    for (const sel of els.physSelects) sel.value = "0";
    markDirty();
  });
  els.faceSearch.addEventListener("input", refreshFaceLegendAndList);
  els.faceOnlySave.addEventListener("change", refreshFaceLegendAndList);
  els.faceIncludeLegends.addEventListener("change", refreshFaceLegendAndList);
  bindCustomListbox(
    els.faceListbox,
    () => state.filteredFaceItems.length,
    (idx, scroll) => {
      if (!(idx >= 0 && idx < state.filteredFaceItems.length)) return;
      state.selectedFaceIdx = idx;
      els.faceListbox.dataset.activeIdx = String(idx);
      setCustomListboxActive(els.faceListbox, idx, scroll);
      els.fldBaseCopy.value = String(state.filteredFaceItems[idx].pid);
      els.fldBaseCopy.removeAttribute("aria-invalid");
      markDirty();
      updateBaseCopyLabel();
      flashFields([els.fldBaseCopy]);
    }
  );

  // Combiner
  els.combFaceQ.addEventListener("input", refreshCombinerLegendsAndLists);
  els.combPhysQ.addEventListener("input", refreshCombinerLegendsAndLists);
  els.combAnimQ.addEventListener("input", refreshCombinerLegendsAndLists);
  els.combCelebQ.addEventListener("input", refreshCombinerLegendsAndLists);

  els.btnCombApplyFace.addEventListener("click", () => {
    if (!state.saveObj) return;
    const idx = Number(els.combFaceSel.value);
    if (!(idx >= 0 && idx < state.combFaceItems.length)) return;
    captureUndoSnapshot();
    const [pid, lbl] = state.combFaceItems[idx];
    els.fldBaseCopy.value = String(pid);
    markDirty();
    updateBaseCopyLabel();
    flashFields([els.fldBaseCopy]);
    setStatus(t("status_face_set", { lbl }), "ok");
  });

  els.btnCombApplyPhys.addEventListener("click", () => {
    if (!state.saveObj) return;
    const idx = Number(els.combPhysSel.value);
    if (!(idx >= 0 && idx < state.combPhysItems.length)) return;
    captureUndoSnapshot();
    const r = state.combPhysItems[idx];
    els.fldHeight.value = String(r.h);
    els.fldWeight.value = String(r.w);
    els.fldFoot.value = r.f;
    markDirty();
    refreshLiveOvr(true);
    flashFields([els.fldHeight, els.fldWeight, els.fldFoot]);
    setStatus(t("status_phys_set", { name: r.n, h: r.h, w: r.w, f: r.f }), "ok");
  });

  els.btnCombApplyAnim.addEventListener("click", () => {
    if (!state.saveObj) return;
    const idx = Number(els.combAnimSel.value);
    if (!(idx >= 0 && idx < state.combAnimItems.length)) return;
    captureUndoSnapshot();
    const [lbl, cfg] = state.combAnimItems[idx];
    els.motionSelects.motDh.value = String(cfg.dribble_hunch);
    els.motionSelects.motDa.value = String(cfg.dribble_arm);
    els.motionSelects.motRh.value = String(cfg.run_hunch);
    els.motionSelects.motRa.value = String(cfg.run_arm);
    els.motionSelects.motCk.value = String(cfg.corner_kick);
    els.motionSelects.motFk.value = String(cfg.free_kick);
    els.motionSelects.motPk.value = String(cfg.penalty_kick);
    markDirty();
    refreshMotionsSummary();
    flashFields([
      els.motionSelects.motDh,
      els.motionSelects.motDa,
      els.motionSelects.motRh,
      els.motionSelects.motRa,
      els.motionSelects.motCk,
      els.motionSelects.motFk,
      els.motionSelects.motPk,
    ]);
    setStatus(t("status_anim_set", { lbl }), "ok");
  });

  els.btnCombSaveAnim.addEventListener("click", () => {
    const name = els.combAnimName.value.trim();
    if (!name) {
      setStatus(t("msg_anim_need_name"), "err");
      return;
    }
    state.customPresets.animations[name] = {
      dribble_hunch: Number(els.motionSelects.motDh.value || 1),
      dribble_arm: Number(els.motionSelects.motDa.value || 1),
      run_hunch: Number(els.motionSelects.motRh.value || 1),
      run_arm: Number(els.motionSelects.motRa.value || 1),
      corner_kick: Number(els.motionSelects.motCk.value || 1),
      free_kick: Number(els.motionSelects.motFk.value || 1),
      penalty_kick: Number(els.motionSelects.motPk.value || 1),
    };
    saveCustomPresets();
    refreshCombinerLegendsAndLists();
    setStatus(t("status_anim_saved", { name }), "info");
  });

  els.btnCombApplyCeleb.addEventListener("click", () => {
    if (!state.saveObj) return;
    const idx = Number(els.combCelebSel.value);
    if (!(idx >= 0 && idx < state.combCelebItems.length)) return;
    captureUndoSnapshot();
    const [cid, lbl] = state.combCelebItems[idx];
    els.motionSelects.motC1.value = String(cid);
    markDirty();
    refreshMotionsSummary();
    flashFields([els.motionSelects.motC1]);
    setStatus(t("status_celeb_set", { lbl }), "ok");
  });

  els.btnCombSaveCeleb.addEventListener("click", () => {
    const idx = Number(els.combCelebSel.value);
    const cid = idx >= 0 && idx < state.combCelebItems.length
      ? state.combCelebItems[idx][0]
      : Number(els.motionSelects.motC1.value || 0);
    const label = els.combCelebNote.value.trim();
    if (!label) {
      setStatus(t("msg_celeb_need_label"), "err");
      return;
    }
    state.customPresets.celebrations[String(cid)] = { label };
    saveCustomPresets();
    refreshCombinerLegendsAndLists();
    refreshMotionOptionLabels();
    setStatus(t("status_celeb_saved", { cid, label }), "info");
  });

  els.btnExportNotes.addEventListener("click", () => {
    const bytes = new TextEncoder().encode(JSON.stringify(state.customPresets, null, 2));
    triggerDownload(bytes, "custom_presets.json", "application/json");
  });
  els.btnImportNotes.addEventListener("click", () => els.importNotesInput.click());
  els.importNotesInput.addEventListener("change", async () => {
    const file = els.importNotesInput.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      Object.assign(state.customPresets.animations, parsed.animations || {});
      Object.assign(state.customPresets.celebrations, parsed.celebrations || {});
      saveCustomPresets();
      refreshCombinerLegendsAndLists();
      refreshMotionOptionLabels();
      setStatus("custom_presets.json imported", "info");
    } catch (err) {
      setStatus(err.message, "err");
    }
    els.importNotesInput.value = "";
  });

  // Preset Database
  els.presetSearch.addEventListener("input", refreshPresetDb);
  bindCustomListbox(els.presetListbox, () => state.filteredPresets.length, selectPresetIndex);
  for (const btn of document.querySelectorAll("[data-apply-preset]")) {
    btn.addEventListener("click", () => {
      if (!state.saveObj) return;
      const rec = getSelectedPreset();
      if (!rec) return;
      captureUndoSnapshot();
      const mode = btn.dataset.applyPreset;
      state.loading = true;
      try {
        if (mode === "phys" || mode === "all") {
          els.fldHeight.value = String(rec.h);
          els.fldWeight.value = String(rec.w);
          els.fldFoot.value = rec.f;
        }
        if (mode === "all") {
          els.fldAge.value = String(rec.age);
          els.fldNat.value = NATIONALITIES[String(rec.nat)] ? String(rec.nat) : "260";
        }
        if (mode === "stats" || mode === "all") {
          els.fldRegPos.value = rec.rp;
          els.fldStyle.value = rec.ps;
          els.fldWeakUsage.value = String(rec.wu);
          els.fldWeakAcc.value = String(rec.wa);
          els.fldForm.value = String(rec.fm);
          els.fldInjury.value = String(rec.ir);
          LIVE_ATTRIBUTES.forEach(([aname], idx) => {
            const val = rec.a[idx];
            els.attrInputs[aname].value = String(val);
            els.attrInputs[aname].removeAttribute("aria-invalid");
            els.attrDots[aname].style.color = tierColor(val);
          });
          POSITION_BITS.forEach(([pname], idx) => {
            els.posSelects[pname].value = rec.p[idx];
          });
          PLAYER_SKILLS.forEach(([sname], idx) => {
            els.skillChecks[sname].checked = Boolean(rec.s[idx]);
          });
          COM_STYLES.forEach(([cname], idx) => {
            els.comChecks[cname].checked = Boolean(rec.c[idx]);
          });
        }
        updateSkillCounts();
      } finally {
        state.loading = false;
      }
      markDirty();
      refreshLiveOvr(true);
      flashFields([els.ovrBadge]);
      setStatus(t("status_preset_applied", { name: rec.n, mode }), "ok");
    });
  }

  for (const btn of document.querySelectorAll(".js-undo")) {
    btn.addEventListener("click", undoLast);
  }

  // Global shortcuts & unload guard
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (!state.saveObj) return;
      if (hasCompleteSceSys(state.sceSysFiles)) exportGarlicZip();
      else downloadDataBin();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") {
      e.preventDefault();
      if (state.saveObj) exportGarlicZip();
    } else if (e.key === "Escape") {
      hideTooltip();
    }
  });
  window.addEventListener("beforeunload", (e) => {
    if (state.isDirty && state.saveObj) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  window.addEventListener("scroll", hideTooltip, { passive: true });
}

function cacheElements() {
  Object.assign(els, {
    langSelect: $("langSelect"),
    fileInput: $("fileInput"),
    folderInput: $("folderInput"),
    btnOpenSave: $("btnOpenSave"),
    btnOpenFolder: $("btnOpenFolder"),
    btnGuide: $("btnGuide"),
    btnCloseGuide: $("btnCloseGuide"),
    guideDialog: $("guideDialog"),
    landingGuide: $("landingGuide"),
    btnResetOrig: $("btnResetOrig"),
    btnDownloadBin: $("btnDownloadBin"),
    btnExportZip: $("btnExportZip"),
    ovrBadge: $("ovrBadge"),
    abOvrInline: $("abOvrInline"),
    heroTitle: $("heroTitle"),
    heroSub: $("heroSub"),
    dirtyBadge: $("dirtyBadge"),
    fileBadge: $("fileBadge"),
    pkgBadge: $("pkgBadge"),
    heroTech: $("heroTech"),
    dropZone: $("dropZone"),
    tabList: $("tabList"),
    tabBtnDatabase: $("tabBtn-database"),
    fldName: $("fldName"),
    fldShirtName: $("fldShirtName"),
    shirtAsciiHint: $("shirtAsciiHint"),
    fldHeight: $("fldHeight"),
    fldWeight: $("fldWeight"),
    fldAge: $("fldAge"),
    fldFoot: $("fldFoot"),
    fldNat: $("fldNat"),
    fldRegPos: $("fldRegPos"),
    fldStyle: $("fldStyle"),
    fldWeakUsage: $("fldWeakUsage"),
    fldWeakAcc: $("fldWeakAcc"),
    fldForm: $("fldForm"),
    fldInjury: $("fldInjury"),
    fldClubShirt: $("fldClubShirt"),
    fldNatShirt: $("fldNatShirt"),
    generalDescText: $("generalDescText"),
    btnMaxOutfield: $("btnMaxOutfield"),
    attrDescText: $("attrDescText"),
    liveRadarSvg: $("liveRadarSvg"),
    pitchSvg: $("pitchSvg"),
    skillFilter: $("skillFilter"),
    skillCountLabel: $("skillCountLabel"),
    btnSelectAllSkills: $("btnSelectAllSkills"),
    btnClearSkills: $("btnClearSkills"),
    skillsGrid: $("skillsGrid"),
    comGrid: $("comGrid"),
    skillDescText: $("skillDescText"),
    motionsSummaryText: $("motionsSummaryText"),
    btnToMixer: $("btnToMixer"),
    fldBaseCopy: $("fldBaseCopy"),
    btnZeroFace: $("btnZeroFace"),
    baseCopyLabel: $("baseCopyLabel"),
    fldBootId: $("fldBootId"),
    bootSelect: $("bootSelect"),
    bootLabel: $("bootLabel"),
    editedFaceVal: $("editedFaceVal"),
    physGrid: $("physGrid"),
    btnResetPhys: $("btnResetPhys"),
    faceSearchLegend: $("faceSearchLegend"),
    faceSearch: $("faceSearch"),
    faceOnlySave: $("faceOnlySave"),
    faceIncludeLegends: $("faceIncludeLegends"),
    faceLegendsLabel: $("faceLegendsLabel"),
    faceCountLabel: $("faceCountLabel"),
    faceListbox: $("faceListbox"),
    combFaceQ: $("combFaceQ"),
    combFaceSel: $("combFaceSel"),
    btnCombApplyFace: $("btnCombApplyFace"),
    combPhysQ: $("combPhysQ"),
    combPhysSel: $("combPhysSel"),
    btnCombApplyPhys: $("btnCombApplyPhys"),
    combAnimLegend: $("combAnimLegend"),
    combAnimQ: $("combAnimQ"),
    combAnimSel: $("combAnimSel"),
    btnCombApplyAnim: $("btnCombApplyAnim"),
    combAnimName: $("combAnimName"),
    btnCombSaveAnim: $("btnCombSaveAnim"),
    combCelebLegend: $("combCelebLegend"),
    combCelebQ: $("combCelebQ"),
    combCelebSel: $("combCelebSel"),
    btnCombApplyCeleb: $("btnCombApplyCeleb"),
    combCelebNote: $("combCelebNote"),
    btnCombSaveCeleb: $("btnCombSaveCeleb"),
    btnExportNotes: $("btnExportNotes"),
    btnImportNotes: $("btnImportNotes"),
    importNotesInput: $("importNotesInput"),
    presetSearch: $("presetSearch"),
    presetCountLabel: $("presetCountLabel"),
    presetDetailText: $("presetDetailText"),
    presetListbox: $("presetListbox"),
    dbRadarSvg: $("dbRadarSvg"),
    dbDeltaChips: $("dbDeltaChips"),
    statusbar: document.querySelector(".statusbar"),
    statusText: $("statusText"),
    hoverTooltip: $("hoverTooltip"),
  });
}

function boot() {
  cacheElements();
  buildStaticUiControls();
  wireEvents();
  setLoadedUi(false);
  applyLanguage();
  renderPitchSvg();
  renderAllRadars();
  initDatabases();
}

boot();
