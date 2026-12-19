import {
  TEAM_DB_BASE,
  TEAM_DB_STRIDE,
  TEAM_DB_MAX_SLOTS,
  TEAM_ROSTER_OFF,
  TEAM_ROSTER_SLOTS,
  TEAM_SHIRT_OFF,
  PLAYER_NAT_OFF,
  PLAYER_CLUB_TKEY_OFF,
  PLAYER_NAT_TKEY_OFF,
  TBL_HEADER_OFF,
  TBL_BASE_OFF,
  TBL_STRIDE,
  TBL_NAT_OFF,
  LIVE_ATTRIBUTES,
  REGISTERED_POSITIONS,
  PLAYING_STYLES,
  POSITION_BITS,
  POS_LEVELS,
  PLAYER_SKILLS,
  COM_STYLES,
  TBL_ATTRIBUTES,
  TBL_POSITIONS,
  TBL_SKILLS,
  BAL_TO_TBL_STYLE,
  TBL_TO_BAL_STYLE,
  TRANSLATIONS,
} from "./bal-data.js";

const utf8Dec = new TextDecoder("utf-8", { fatal: false });
const utf8DecFatal = new TextDecoder("utf-8", { fatal: true });
const utf8Enc = new TextEncoder();

export function tr(lang, key, kwargs = null) {
  const table = TRANSLATIONS[lang] || TRANSLATIONS.en || TRANSLATIONS.it;
  let tpl = table[key] ?? TRANSLATIONS.en[key] ?? TRANSLATIONS.it[key] ?? key;
  if (kwargs) {
    tpl = tpl.replace(/\{(\w+)(?::([^}]*))?\}/g, (_, k, fmt) => {
      if (!(k in kwargs)) return `{${k}}`;
      const val = kwargs[k];
      if (fmt && fmt.endsWith("x") && typeof val === "number") {
        const hex = val.toString(16);
        const padMatch = fmt.match(/^0(\d+)x$/);
        return padMatch ? hex.padStart(Number(padMatch[1]), "0") : hex;
      }
      return String(val);
    });
  }
  return tpl;
}

export function pyRound(x) {
  const f = Math.floor(x);
  const diff = x - f;
  if (Math.abs(diff - 0.5) < 1e-12) {
    return f % 2 === 0 ? f : f + 1;
  }
  return Math.round(x);
}

export function u16LE(buf, off) {
  return buf[off] | (buf[off + 1] << 8);
}

export function u32LE(buf, off) {
  return (
    (buf[off] |
      (buf[off + 1] << 8) |
      (buf[off + 2] << 16) |
      (buf[off + 3] << 24)) >>>
    0
  );
}

export function setU16LE(buf, off, val) {
  const v = val & 0xffff;
  buf[off] = v & 0xff;
  buf[off + 1] = (v >>> 8) & 0xff;
}

export function setU32LE(buf, off, val) {
  const v = val >>> 0;
  buf[off] = v & 0xff;
  buf[off + 1] = (v >>> 8) & 0xff;
  buf[off + 2] = (v >>> 16) & 0xff;
  buf[off + 3] = (v >>> 24) & 0xff;
}

export function getBits(buf, byteOff, bitStart, bitLen) {
  const start = byteOff * 8 + bitStart;
  let value = 0;
  for (let i = 0; i < bitLen; i++) {
    const bp = start + i;
    if ((buf[bp >> 3] >> (bp & 7)) & 1) {
      value |= 1 << i;
    }
  }
  return value >>> 0;
}

export function putBits(buf, byteOff, bitStart, bitLen, value) {
  const start = byteOff * 8 + bitStart;
  for (let i = 0; i < bitLen; i++) {
    const bp = start + i;
    const bIdx = bp >> 3;
    const bBit = bp & 7;
    if ((value >> i) & 1) {
      buf[bIdx] |= 1 << bBit;
    } else {
      buf[bIdx] &= ~(1 << bBit);
    }
  }
}

export function getBootId(flags) {
  return ((flags >>> 0) >>> 4) & 0x3fff;
}

export function setBootIdInFlags(flags, bootId, lang = "en") {
  if (!(Number.isInteger(bootId) && bootId >= 0 && bootId <= 9999)) {
    throw new Error(tr(lang, "err_boot_range"));
  }
  let f = (flags >>> 0) & (~(0x3fff << 4) >>> 0);
  f |= (bootId & 0x3fff) << 4;
  return f >>> 0;
}

export function appearanceScore(data, pos, expectedPid = null, playerBase = null) {
  if (pos < 0 || pos + 72 > data.length) return -1;
  const pid = u32LE(data, pos);
  const flags = u32LE(data, pos + 4);
  const baseCopy = u32LE(data, pos + 8);
  const boots = u32LE(data, pos + 12);
  if (expectedPid !== null) {
    if (pid !== expectedPid) return -1;
  } else if (pid < 0x80000000) {
    return -1;
  }
  if (baseCopy !== 0 && baseCopy > 1000000) return -1;
  const bootId = getBootId(flags);
  let score = 0;
  if (bootId >= 1 && bootId <= 9999) {
    score += 3;
  } else if (expectedPid !== null && flags === 0 && baseCopy === 0) {
    score += 2;
  }
  if (boots === 0 || boots < 100000) score += 1;
  if (pos >= 16) {
    let allFF = true;
    for (let i = pos - 16; i < pos; i++) {
      if (data[i] !== 0xff) {
        allFF = false;
        break;
      }
    }
    if (allFF) score += 4;
  }
  if (playerBase !== null && pos > playerBase && pos - playerBase < 0x8000) {
    score += 3;
  }
  let zeros = 0;
  for (let i = pos + 40; i < pos + 72; i++) {
    if (data[i] === 0) zeros++;
  }
  if (zeros >= 20) score += 2;
  return score;
}

function readZeroSlice(buf, start, maxLen) {
  let end = start;
  const limit = Math.min(buf.length, start + maxLen);
  while (end < limit && buf[end] !== 0) end++;
  return buf.subarray(start, end);
}

function encodeUtf8Bounded(str, maxBytes) {
  let txt = String(str || "");
  while (utf8Enc.encode(txt).length > maxBytes) {
    txt = txt.slice(0, -1);
  }
  return utf8Enc.encode(txt);
}

function decodeAscii(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] <= 0x7f) out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function decodeCleanName(bytes) {
  if (!bytes.length) return null;
  try {
    const nm = utf8DecFatal.decode(bytes);
    if (/[\x00-\x1f\x7f]/.test(nm)) return null;
    if (!/[\p{L}\p{N}]/u.test(nm)) return null;
    return nm;
  } catch {
    return null;
  }
}

function eqBytes4(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function bytesIndexOfSubarray(haystack, needle, fromIndex = 0) {
  const nLen = needle.length;
  const limit = haystack.length - nLen;
  outer: for (let i = fromIndex; i <= limit; i++) {
    for (let j = 0; j < nLen; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

export class PS4BALSave {
  constructor(rawBytes, lang = "en", label = "data.bin") {
    this.lang = lang in TRANSLATIONS ? lang : "en";
    this.label = label;
    this.raw = new Uint8Array(rawBytes);
    if (this.raw.length < 0x200000) {
      throw new Error(tr(this.lang, "err_small_file"));
    }
    const hdr0 = u32LE(this.raw, 0);
    const hdr1 = u32LE(this.raw, 4);
    if (hdr0 !== 11 || hdr1 !== 0x50) {
      throw new Error(tr(this.lang, "err_bad_header", { h0: hdr0, h1: hdr1 }));
    }
    const found = this._findPlayerRecord();
    this.player_base = found.base;
    this.player_id = found.pid;
    this.appearance_off = this._findAppearanceRecord();
    this.tbl_off = this._findTblRecord();
    this.teams = this._parseTeamDb();
    const tinfo = this._findPlayerTeams();
    this.club_team = tinfo.club_team;
    this.club_slot = tinfo.club_slot;
    this.nat_team = tinfo.nat_team;
    this.nat_slot = tinfo.nat_slot;
    this.roster_pid_clubs = this._buildRosterPidClubs();
  }

  _findPlayerRecord() {
    const hintPids = [];
    for (const hintOff of [0x00c9d4fc, 0x00c73dc4, 0x00c06d00]) {
      if (hintOff + 4 <= this.raw.length) {
        hintPids.push(u32LE(this.raw, hintOff));
      }
    }
    const marker = utf8Enc.encode("Players");
    const created = [];
    const limit = this.raw.length - 0x200;
    for (let off = 0x30; off < limit; off += 4) {
      const pid = u32LE(this.raw, off);
      if (pid >= 0x80000001 && pid <= 0x80004000) {
        const base = off - 0x30;
        const h = this.raw[base];
        const w = this.raw[base + 1];
        if (h >= 140 && h <= 220 && w >= 40 && w <= 135) {
          const nm = decodeCleanName(readZeroSlice(this.raw, base + 0x38, 46));
          if (nm) {
            let sc = 0;
            for (const hp of hintPids) {
              if (hp === pid) sc += 5;
            }
            let hasPlayers = true;
            for (let i = 0; i < 7; i++) {
              if (this.raw[base + 0xef + i] !== marker[i]) {
                hasPlayers = false;
                break;
              }
            }
            if (hasPlayers) sc += 10;
            if (u32LE(this.raw, off + 4) === 0xffffffff) sc += 3;
            if (nm.length >= 2) sc += 2;
            created.push({ sc, base, pid, nm });
          }
        }
      }
    }
    if (created.length) {
      created.sort((a, b) => b.sc - a.sc || a.base - b.base);
      if (created[0].sc > 0) return created[0];
    }

    const realHints = [...new Set(hintPids.filter((hp) => hp >= 1 && hp < 0x80000000))];
    const existing = [];
    const pat = new Uint8Array(4);
    for (const hp of realHints) {
      setU32LE(pat, 0, hp);
      let pos = 0x30;
      while (true) {
        const idx = bytesIndexOfSubarray(this.raw, pat, pos);
        if (idx < 0 || idx + 0x1e0 > this.raw.length) break;
        const base = idx - 0x30;
        const h = this.raw[base];
        const w = this.raw[base + 1];
        if (h >= 140 && h <= 220 && w >= 40 && w <= 135) {
          const nm = decodeCleanName(readZeroSlice(this.raw, base + 0x38, 46));
          if (nm) {
            let sc = hintPids.filter((x) => x === hp).length * 4;
            if (u32LE(this.raw, idx + 4) === hp) sc += 5;
            if (base >= 16) {
              let allFF = true;
              for (let i = base - 20; i < base - 4; i++) {
                if (this.raw[i] !== 0xff) {
                  allFF = false;
                  break;
                }
              }
              if (allFF) sc += 2;
            }
            existing.push({ sc, base, pid: hp, nm });
          }
        }
        pos = idx + 1;
      }
    }
    if (existing.length) {
      existing.sort((a, b) => b.sc - a.sc || a.base - b.base);
      return existing[0];
    }

    if (created.length) return created[0];
    throw new Error(tr(this.lang, "err_no_player"));
  }

  _findAppearanceRecord() {
    const pidBytes = new Uint8Array(4);
    setU32LE(pidBytes, 0, this.player_id);
    let bestPos = -1;
    let bestScore = -1;
    let pos = 0;
    while (true) {
      const idx = bytesIndexOfSubarray(this.raw, pidBytes, pos);
      if (idx < 0) break;
      const sc = appearanceScore(this.raw, idx, this.player_id, this.player_base);
      if (sc > bestScore) {
        bestScore = sc;
        bestPos = idx;
      }
      pos = idx + 1;
    }
    if (bestPos < 0 || bestScore < 3) {
      throw new Error(tr(this.lang, "err_no_app"));
    }
    return bestPos;
  }

  _findTblRecord() {
    if (TBL_BASE_OFF + TBL_STRIDE > this.raw.length) return null;
    const cnt = u32LE(this.raw, TBL_HEADER_OFF);
    if (cnt < 1 || cnt > 50000 || TBL_BASE_OFF + cnt * TBL_STRIDE > this.raw.length) {
      return null;
    }
    const slotHint = u32LE(this.raw, this.player_base + 0x2c);
    if (this.player_id >= 0x80000000) {
      if (u32LE(this.raw, TBL_BASE_OFF + 0x2c) === this.player_id) {
        return TBL_BASE_OFF;
      }
    } else if (slotHint < cnt) {
      const cand = TBL_BASE_OFF + slotHint * TBL_STRIDE;
      if (u32LE(this.raw, cand + 0x28) === slotHint && u32LE(this.raw, cand + 0x2c) === this.player_id) {
        return cand;
      }
    }
    for (let idx = 0; idx < cnt; idx++) {
      const cand = TBL_BASE_OFF + idx * TBL_STRIDE;
      if (u32LE(this.raw, cand + 0x2c) === this.player_id) {
        return cand;
      }
    }
    return null;
  }

  _parseTeamDb() {
    const teams = [];
    for (let idx = 0; idx < TEAM_DB_MAX_SLOTS; idx++) {
      const start = TEAM_DB_BASE + idx * TEAM_DB_STRIDE;
      if (start + TEAM_DB_STRIDE > this.raw.length) break;
      const tkey = this.raw.slice(start, start + 4);
      if (tkey[0] === 0xff && tkey[1] === 0xff && tkey[2] === 0xff && tkey[3] === 0xff) continue;
      const nameRaw = readZeroSlice(this.raw, start + 4, 70);
      if (!nameRaw.length) continue;
      const shortRaw = readZeroSlice(this.raw, start + 74, 4);
      teams.push({
        index: idx,
        start,
        tkey,
        name: utf8Dec.decode(nameRaw),
        short: decodeAscii(shortRaw),
      });
    }
    return teams;
  }

  _teamPlayerSlot(team) {
    for (let slot = 0; slot < TEAM_ROSTER_SLOTS; slot++) {
      const pid = u32LE(this.raw, team.start + TEAM_ROSTER_OFF + slot * 8 + 4);
      if (pid === this.player_id) return slot;
    }
    return null;
  }

  _findPlayerTeams() {
    const clubTkey = this.raw.subarray(this.player_base + PLAYER_CLUB_TKEY_OFF, this.player_base + PLAYER_CLUB_TKEY_OFF + 4);
    const natTkey = this.raw.subarray(this.player_base + PLAYER_NAT_TKEY_OFF, this.player_base + PLAYER_NAT_TKEY_OFF + 4);
    let club_team = null;
    let club_slot = null;
    let nat_team = null;
    let nat_slot = null;
    for (const t of this.teams) {
      const slot = this._teamPlayerSlot(t);
      if (slot === null) continue;
      if (eqBytes4(t.tkey, natTkey)) {
        nat_team = t;
        nat_slot = slot;
      } else if (eqBytes4(t.tkey, clubTkey) || club_team === null) {
        club_team = t;
        club_slot = slot;
      }
    }
    return { club_team, club_slot, nat_team, nat_slot };
  }

  _buildRosterPidClubs() {
    const map = new Map();
    for (const t of this.teams) {
      for (let slot = 0; slot < TEAM_ROSTER_SLOTS; slot++) {
        const pid = u32LE(this.raw, t.start + TEAM_ROSTER_OFF + slot * 8 + 4);
        if (pid > 0 && pid < 0x80000000 && !map.has(pid)) {
          map.set(pid, t.name);
        }
      }
    }
    return map;
  }

  getShirtNumber(team, slot) {
    if (!team || slot === null || slot === undefined) return null;
    return u16LE(this.raw, team.start + TEAM_SHIRT_OFF + slot * 2);
  }

  setShirtNumber(team, slot, shirt) {
    if (!(Number.isInteger(shirt) && shirt >= 0 && shirt <= 999)) {
      throw new Error(tr(this.lang, "err_shirt_range"));
    }
    setU16LE(this.raw, team.start + TEAM_SHIRT_OFF + slot * 2, shirt);
  }

  readPlayer() {
    const b = this.raw.subarray(this.player_base, this.player_base + 0x210);
    const appFlags = u32LE(this.raw, this.appearance_off + 4);
    const baseCopy = u32LE(this.raw, this.appearance_off + 8);
    const physique = [];
    for (let i = 0; i < 7; i++) {
      const pb = this.raw[this.appearance_off + 12 + i];
      physique.push((pb & 0x0f) - 7);
      physique.push(((pb >> 4) & 0x0f) - 7);
    }

    const useTbl = this.player_id < 0x80000000 && this.tbl_off !== null;
    let rpIdx;
    let psIdx;
    let age;
    let weakUsage;
    let weakAcc;
    let form;
    let injury;
    let nationality;
    const attributes = {};
    const positions = {};
    const skills = {};

    if (useTbl) {
      const t = this.raw.subarray(this.tbl_off, this.tbl_off + TBL_STRIDE);
      rpIdx = getBits(t, 29, 3, 4);
      const tblPs = getBits(t, 28, 6, 5);
      psIdx = tblPs < TBL_TO_BAL_STYLE.length ? TBL_TO_BAL_STYLE[tblPs] : 0;
      age = getBits(t, 26, 2, 6);
      weakUsage = getBits(t, 33, 2, 2) + 1;
      weakAcc = getBits(t, 32, 6, 2) + 1;
      form = getBits(t, 29, 7, 3) + 1;
      injury = getBits(t, 33, 0, 2) + 1;
      nationality = u16LE(t, TBL_NAT_OFF);
      for (const [name, bo, bs] of TBL_ATTRIBUTES) {
        attributes[name] = getBits(t, bo, bs, 6) + 40;
      }
      for (const [name, bo, bs] of TBL_POSITIONS) {
        const idx = getBits(t, bo, bs, 2);
        positions[name] = idx < 3 ? POS_LEVELS[idx] : "C";
      }
      for (const [name, bo, bs] of TBL_SKILLS) {
        skills[name] = Boolean(getBits(t, bo, bs, 1));
      }
    } else {
      rpIdx = getBits(b, 7, 4, 4);
      psIdx = getBits(b, 29, 3, 5);
      age = getBits(b, 28, 0, 6);
      weakUsage = getBits(b, 35, 0, 2) + 1;
      weakAcc = getBits(b, 34, 4, 2) + 1;
      form = getBits(b, 23, 4, 3) + 1;
      injury = getBits(b, 34, 6, 2) + 1;
      nationality = u16LE(b, PLAYER_NAT_OFF);
      for (const [name, bo, bs, ln] of LIVE_ATTRIBUTES) {
        attributes[name] = getBits(b, bo, bs, ln);
      }
      for (const [name, bo, bs, ln] of POSITION_BITS) {
        const idx = getBits(b, bo, bs, ln);
        positions[name] = idx < 3 ? POS_LEVELS[idx] : "C";
      }
      for (const [name, bo, bs] of PLAYER_SKILLS) {
        skills[name] = Boolean(getBits(b, bo, bs, 1));
      }
    }

    const com_styles = {};
    for (const [name, bo, bs] of COM_STYLES) {
      com_styles[name] = Boolean(getBits(b, bo, bs, 1));
    }

    return {
      player_id: this.player_id,
      name: utf8Dec.decode(readZeroSlice(b, 0x38, 46)),
      shirt_name: utf8Dec.decode(readZeroSlice(b, 0x75, 16)),
      height: b[0],
      weight: b[1],
      age,
      foot: getBits(b, 3, 7, 1) ? "Left" : "Right",
      reg_pos: rpIdx < REGISTERED_POSITIONS.length ? REGISTERED_POSITIONS[rpIdx] : "CF",
      playing_style: psIdx < PLAYING_STYLES.length ? PLAYING_STYLES[psIdx] : "-",
      weak_usage: weakUsage,
      weak_acc: weakAcc,
      form,
      injury,
      nationality,
      celebration1: b[2],
      dribble_hunch: getBits(b, 30, 0, 3) + 1,
      run_hunch: getBits(b, 30, 3, 3) + 1,
      penalty_kick: getBits(b, 30, 6, 3) + 1,
      dribble_arm: getBits(b, 11, 4, 4) + 1,
      run_arm: getBits(b, 15, 4, 4) + 1,
      corner_kick: getBits(b, 19, 4, 4) + 1,
      free_kick: getBits(b, 28, 6, 5) + 1,
      attributes,
      positions,
      skills,
      com_styles,
      boot_id: getBootId(appFlags),
      base_copy: baseCopy,
      edited_face: Boolean(appFlags & 1),
      physique,
      club: this.club_team ? this.club_team.name : null,
      club_shirt: this.getShirtNumber(this.club_team, this.club_slot),
      national_team: this.nat_team ? this.nat_team.name : null,
      national_shirt: this.getShirtNumber(this.nat_team, this.nat_slot),
    };
  }

  writePlayer(vals) {
    const buf = new Uint8Array(this.raw.subarray(this.player_base, this.player_base + 0x210));

    const nmBytes = encodeUtf8Bounded(vals.name, 45);
    buf.fill(0, 0x38, 0x38 + 46);
    buf.set(nmBytes, 0x38);

    const snmBytes = encodeUtf8Bounded(String(vals.shirt_name || "").toUpperCase(), 15);
    buf.fill(0, 0x75, 0x75 + 16);
    buf.set(snmBytes, 0x75);
    buf.fill(0, 0xb2, 0xb2 + 16);
    buf.set(snmBytes, 0xb2);
    if (this.player_id < 0x80000000 && utf8Dec.decode(buf.subarray(0xef, 0xf6)) !== "Players") {
      buf.fill(0, 0xef, 0xef + 46);
      buf.set(nmBytes, 0xef);
      buf.fill(0, 0x12c, 0x12c + 16);
      buf.set(snmBytes, 0x12c);
      buf.fill(0, 0x169, 0x169 + 16);
      buf.set(snmBytes, 0x169);
    }

    buf[0] = Number(vals.height) & 0xff;
    buf[1] = Number(vals.weight) & 0xff;
    buf[2] = Number(vals.celebration1) & 0xff;
    putBits(buf, 28, 0, 6, Number(vals.age));
    putBits(buf, 3, 7, 1, vals.foot === "Left" ? 1 : 0);
    putBits(buf, 7, 4, 4, REGISTERED_POSITIONS.indexOf(vals.reg_pos));
    putBits(buf, 29, 3, 5, PLAYING_STYLES.indexOf(vals.playing_style));
    putBits(buf, 35, 0, 2, Number(vals.weak_usage) - 1);
    putBits(buf, 34, 4, 2, Number(vals.weak_acc) - 1);
    putBits(buf, 23, 4, 3, Number(vals.form) - 1);
    putBits(buf, 34, 6, 2, Number(vals.injury) - 1);
    setU16LE(buf, PLAYER_NAT_OFF, Number(vals.nationality));

    putBits(buf, 30, 0, 3, Number(vals.dribble_hunch) - 1);
    putBits(buf, 30, 3, 3, Number(vals.run_hunch) - 1);
    putBits(buf, 30, 6, 3, Number(vals.penalty_kick) - 1);
    putBits(buf, 11, 4, 4, Number(vals.dribble_arm) - 1);
    putBits(buf, 15, 4, 4, Number(vals.run_arm) - 1);
    putBits(buf, 19, 4, 4, Number(vals.corner_kick) - 1);
    putBits(buf, 28, 6, 5, Number(vals.free_kick) - 1);

    for (const [name, bo, bs, ln] of LIVE_ATTRIBUTES) {
      putBits(buf, bo, bs, ln, Number(vals.attributes[name]));
    }
    for (const [name, bo, bs, ln] of POSITION_BITS) {
      putBits(buf, bo, bs, ln, POS_LEVELS.indexOf(vals.positions[name]));
    }
    for (const [name, bo, bs] of PLAYER_SKILLS) {
      putBits(buf, bo, bs, 1, vals.skills[name] ? 1 : 0);
    }
    for (const [name, bo, bs] of COM_STYLES) {
      putBits(buf, bo, bs, 1, vals.com_styles[name] ? 1 : 0);
    }

    this.raw.set(buf, this.player_base);

    if (this.tbl_off !== null) {
      const tbuf = new Uint8Array(this.raw.subarray(this.tbl_off, this.tbl_off + TBL_STRIDE));
      const psBal = PLAYING_STYLES.indexOf(vals.playing_style);
      const psTbl = psBal >= 0 && psBal < BAL_TO_TBL_STYLE.length ? BAL_TO_TBL_STYLE[psBal] : 0;
      putBits(tbuf, 26, 2, 6, Number(vals.age));
      putBits(tbuf, 29, 3, 4, REGISTERED_POSITIONS.indexOf(vals.reg_pos));
      putBits(tbuf, 28, 6, 5, psTbl);
      putBits(tbuf, 33, 2, 2, Number(vals.weak_usage) - 1);
      putBits(tbuf, 32, 6, 2, Number(vals.weak_acc) - 1);
      putBits(tbuf, 29, 7, 3, Number(vals.form) - 1);
      putBits(tbuf, 33, 0, 2, Number(vals.injury) - 1);
      setU16LE(tbuf, TBL_NAT_OFF, Number(vals.nationality));
      for (const [name, bo, bs] of TBL_ATTRIBUTES) {
        const v6 = Math.max(0, Math.min(63, Number(vals.attributes[name]) - 40));
        putBits(tbuf, bo, bs, 6, v6);
      }
      for (const [name, bo, bs] of TBL_POSITIONS) {
        putBits(tbuf, bo, bs, 2, POS_LEVELS.indexOf(vals.positions[name]));
      }
      for (const [name, bo, bs] of TBL_SKILLS) {
        putBits(tbuf, bo, bs, 1, vals.skills[name] ? 1 : 0);
      }
      this.raw.set(tbuf, this.tbl_off);
    }

    const pid = u32LE(this.raw, this.appearance_off);
    if (pid !== this.player_id) {
      throw new Error(tr(this.lang, "err_app_align"));
    }
    let flags = u32LE(this.raw, this.appearance_off + 4);
    flags = setBootIdInFlags(flags, Number(vals.boot_id), this.lang);
    const baseCopy = Number(vals.base_copy);
    if (baseCopy > 0) {
      flags = (flags & ~1) >>> 0;
    } else if (this.player_id >= 0x80000000) {
      flags = (flags | 1) >>> 0;
    } else {
      flags = (flags & ~1) >>> 0;
    }
    setU32LE(this.raw, this.appearance_off + 4, flags);
    setU32LE(this.raw, this.appearance_off + 8, baseCopy);

    if (Array.isArray(vals.physique) && vals.physique.length === 14) {
      for (let idx = 0; idx < 7; idx++) {
        const lo = Math.max(0, Math.min(14, Number(vals.physique[idx * 2]) + 7));
        const hi = Math.max(0, Math.min(14, Number(vals.physique[idx * 2 + 1]) + 7));
        this.raw[this.appearance_off + 12 + idx] = (hi << 4) | lo;
      }
    }

    if (this.club_team && this.club_slot !== null && vals.club_shirt !== null && vals.club_shirt !== undefined) {
      this.setShirtNumber(this.club_team, this.club_slot, Number(vals.club_shirt));
    }
    if (this.nat_team && this.nat_slot !== null && vals.national_shirt !== null && vals.national_shirt !== undefined) {
      this.setShirtNumber(this.nat_team, this.nat_slot, Number(vals.national_shirt));
    }
  }
}

export function estimateOvr(regPos, attrs, height, _weight, wu, wa, _fm, _ir, weights) {
  const entry = weights?.[regPos];
  if (!entry) return null;
  const aVec = Array.isArray(attrs)
    ? attrs.map(Number)
    : LIVE_ATTRIBUTES.map(([name]) => Number(attrs[name] ?? 40));

  let rawVal;
  if (entry && !Array.isArray(entry) && Array.isArray(entry.w)) {
    const w = entry.w;
    const feats = [...aVec, Number(height), Number(wa ?? 2), Number(wu ?? 2), 1.0];
    let sVal = 0;
    for (let i = 0; i < w.length; i++) sVal += w[i] * feats[i];
    if (Array.isArray(entry.knots) && Array.isArray(entry.slopes)) {
      const ks = entry.knots;
      const sl = entry.slopes;
      rawVal = Number(entry.anchor ?? ks[0]);
      const nSl = sl.length;
      for (let j = 0; j < nSl; j++) {
        const sj = sl[j];
        if (j === 0) {
          const k0 = ks[0];
          rawVal += sj * (Math.min(sVal, k0) - k0);
        } else if (j === nSl - 1) {
          rawVal += sj * Math.max(0.0, sVal - ks[ks.length - 1]);
        } else {
          const lo = ks[j - 1];
          const hi = ks[j];
          rawVal += sj * Math.min(Math.max(sVal - lo, 0.0), hi - lo);
        }
      }
    } else {
      const c = entry.c || [1.0, 0.0, 0.0, 0.0];
      rawVal =
        sVal * c[0] +
        Math.max(0.0, sVal - 78.0) * c[1] +
        Math.max(0.0, 62.0 - sVal) * c[2] +
        c[3];
    }
  } else {
    const feats = [...aVec, Number(height), 1.0];
    let sum = 0;
    for (let i = 0; i < entry.length; i++) sum += entry[i] * feats[i];
    rawVal = sum;
  }
  return Math.max(40, Math.min(99, Math.floor(rawVal + 0.5)));
}

export function computePesHexagon(attrs) {
  const avg = (keys) => {
    let total = 0;
    for (const k of keys) total += Number(attrs[k] ?? 40);
    return Math.max(40, Math.min(99, pyRound(total / keys.length)));
  };
  return [
    avg(["Offensive Awareness", "Finishing", "Place Kicking"]),
    avg(["Ball Control", "Dribbling", "Tight Possession", "Curl"]),
    avg(["Low Pass", "Lofted Pass"]),
    avg(["Defensive Awareness", "Ball Winning", "Aggression"]),
    avg(["Kicking Power", "Jump", "Physical Contact", "Balance", "Stamina"]),
    avg(["Speed", "Acceleration"]),
  ];
}

export function parsePlayersCsv(text) {
  const rows = [];
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) return rows;
  const header = lines[0].split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
  const idIdx = header.indexOf("PlayerID");
  const nmIdx = header.indexOf("PlayerName");
  if (idIdx < 0 || nmIdx < 0) return rows;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const parts = line.split(",");
    const pid = Number.parseInt((parts[idIdx] || "").trim().replace(/^"|"$/g, ""), 10);
    const name = (parts[nmIdx] || "").trim().replace(/^"|"$/g, "");
    if (pid > 0 && name) rows.push([pid, name]);
  }
  return rows;
}
