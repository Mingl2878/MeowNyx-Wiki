/**
 * speed.js — 速度线页面
 * 速度档位表（基础速度 → 各加成下实际速度）
 */
const SpeedPage = (function () {
  let tierState = { iv: true, nature: true, fixed: 0, percent: 0, search: '', searchDisplay: '', searchPetId: null, selectedCol: null, negNature: false, showMonsters: true, selectedSpeed: null, selectedLevel: 60, selectedRowKey: null, mingSpeedLevel: 99, abuSpeedLevel: 99, fireGiantStacks: 10, bee174Stacks: 5, bee175Stacks: 5, formOverrides: {} };

  function getFireGiantTraitMeta() {
    let spdPerStack = 10, maxStacks = 10;
    try {
      const m = typeof RKData !== 'undefined' && typeof RKData.getMonsterById === 'function' ? RKData.getMonsterById(547) : null;
      const desc = String(m?.trait?.localized?.zh?.description || '');
      const sm = desc.match(/速度\s*[+＋]\s*(\d+)/);
      if (sm) spdPerStack = parseInt(sm[1], 10) || 10;
      const mm = desc.match(/最多触发\s*(\d+)\s*次/);
      if (mm) maxStacks = parseInt(mm[1], 10) || 10;
    } catch (_) {}
    return { spdPerStack, maxStacks };
  }

  function getBeeQueenTraitMeta(petId) {
    let spdPctPerStack = petId === 175 ? 15 : 10, maxStacks = 8;
    try {
      const m = typeof RKData !== 'undefined' && typeof RKData.getMonsterById === 'function' ? RKData.getMonsterById(petId) : null;
      const desc = String(m?.trait?.localized?.zh?.description || '');
      const pm = desc.match(/攻防速\s*[+＋]\s*(\d+)\s*%/);
      if (pm) spdPctPerStack = parseInt(pm[1], 10) || spdPctPerStack;
    } catch (_) {}
    return { spdPctPerStack, maxStacks };
  }

  function getMoveSpeedBonus(moveName, fallbackVal) {
    try {
      const moves = typeof RKData !== 'undefined' && typeof RKData.getMoves === 'function' ? RKData.getMoves() : [];
      const mv = moves.find(m => RKData.getMoveName(m) === moveName);
      if (mv) {
        const desc = String(RKData.getMoveDesc(mv) || '');
        const match = desc.match(/速度[^+\-\d]*([+-]?\d+)/);
        if (match) {
          const n = parseInt(match[1], 10);
          if (Number.isFinite(n) && n !== 0) return Math.abs(n);
        }
      }
    } catch (_) {}
    return fallbackVal;
  }

  function getQuickFreezeSpeedBonus(fallbackVal = 20) {
    try {
      const moves = typeof RKData !== 'undefined' && typeof RKData.getMoves === 'function' ? RKData.getMoves() : [];
      const mv = moves.find(m => RKData.getMoveName(m) === '速冻');
      if (mv) {
        const desc = String(RKData.getMoveDesc(mv) || '');
        const direct = desc.match(/速度[^+\-\d]*([+-]?\d+)/);
        if (direct) {
          const n = Math.abs(parseInt(direct[1], 10));
          if (Number.isFinite(n) && n > 0) return n;
        }
        const layerMatch = desc.match(/(\d+)\s*层/);
        const layers = layerMatch ? parseInt(layerMatch[1], 10) : 2;
        let perLayer = 10;
        const gloss = (typeof window !== 'undefined' && (window.GameGlossary?.entries?.() || window.__GAME_DESCRIPTIONS__)) || [];
        if (Array.isArray(gloss)) {
          const entry = gloss.find(g => g && g.name === '减速印记');
          const gm = entry && String(entry.description || '').match(/速度[^+\-\d]*([+-]?\d+)/);
          if (gm) {
            const gn = Math.abs(parseInt(gm[1], 10));
            if (Number.isFinite(gn) && gn > 0) perLayer = gn;
          }
        }
        if (Number.isFinite(layers) && layers > 0) return layers * perLayer;
      }
    } catch (_) {}
    return fallbackVal;
  }

  /* ===== 搜索习惯持久化（localStorage） ===== */
  const PET_PRIORITY_KEY = 'rk_speed_pet_priority';
  // 结构: { "speed值": [monsterId, monsterId, ...] }
  let petPriority = {};
  function loadPetPriority() {
    if (window.UserConfig) { petPriority = window.UserConfig.getObject(PET_PRIORITY_KEY, {}); return; }
    try {
      const raw = localStorage.getItem(PET_PRIORITY_KEY);
      petPriority = raw ? JSON.parse(raw) : {};
    } catch (e) { petPriority = {}; }
  }
  function savePetPriority(speed) {
    if (window.UserConfig) { void window.UserConfig.patch(PET_PRIORITY_KEY, { [speed]: petPriority[speed] }); return; }
    try { localStorage.setItem(PET_PRIORITY_KEY, JSON.stringify(petPriority)); } catch (e) {}
  }
  function recordPetSearch(monster) {
    if (!monster || !monster.base_spd) return;
    const spd = monster.base_spd;
    if (!petPriority[spd]) petPriority[spd] = [];
    // 移除已有记录（去重）
    petPriority[spd] = petPriority[spd].filter(id => id !== monster.id);
    // 插入到首位
    petPriority[spd].unshift(monster.id);
    // 限制每行最多记录 20 条
    if (petPriority[spd].length > 20) petPriority[spd].length = 20;
    savePetPriority(spd);
  }
  function readDamageHistory() {
    let history = [];
    try {
      const active = typeof DamagePage !== 'undefined' ? DamagePage.getState()?.searchedPets : null;
      if (Array.isArray(active) && active.length) history = active;
      else {
        const saved = JSON.parse(localStorage.getItem('rk_searched_pets') || '[]');
        if (Array.isArray(saved)) history = saved;
      }
    } catch (_) { /* History is optional; never reset the speed page on cache failure. */ }
    return [...new Set(history.filter(id => typeof id === 'number' || (typeof id === 'string' && /^\d+$/.test(id)))
      .map(Number).filter(id => Number.isSafeInteger(id) && id > 0 && id !== 9001))];
  }
  function getPetPriority(spd) {
    // Keep current speed-search precedence. Damage's independent selection order
    // includes quick clicks without moving its visible history; only use the old
    // history as a read-only fallback until an explicit choice creates that order.
    const legacy = readDamageHistory();
    const damagePriority = window.DamageSpeedPriority?.read(legacy) ?? legacy;
    return [...new Set([...damagePriority, ...(petPriority[spd] || [])])];
  }
  loadPetPriority();

  /* ===== 形态覆盖持久化（localStorage） ===== */
  const FORM_OVERRIDE_KEY = 'rk_speed_form_overrides';
  function loadFormOverrides() {
    if (window.UserConfig) { tierState.formOverrides = window.UserConfig.getObject(FORM_OVERRIDE_KEY, {}); return; }
    try {
      const raw = localStorage.getItem(FORM_OVERRIDE_KEY);
      tierState.formOverrides = raw ? JSON.parse(raw) : {};
    } catch (e) { tierState.formOverrides = {}; }
  }
  function saveFormOverrides(key) {
    if (window.UserConfig) { void window.UserConfig.patch(FORM_OVERRIDE_KEY, { [key]: tierState.formOverrides[key] ?? null }); return; }
    try {
      // The shared leader module owns other keys in this object. Patch only this
      // form key into the latest fallback value, never replay a page-local snapshot.
      const raw = JSON.parse(localStorage.getItem(FORM_OVERRIDE_KEY) || '{}');
      const saved = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
      if (key in tierState.formOverrides) saved[key] = tierState.formOverrides[key];
      else delete saved[key];
      localStorage.setItem(FORM_OVERRIDE_KEY, JSON.stringify(saved));
    } catch (e) {}
  }
  function getFormGroupKey(m) {
    const name = RKData.getMonsterName(m);
    const gk = m.form_category === '主形态' ? (m.form || 'default') : (m.main_form_name || m.form || 'default');
    return name + '|' + gk + '|' + (m.base_spd || 0);
  }
  function setFormOverride(m) {
    if (!m) return;
    const key = getFormGroupKey(m);
    if (m.form_category === '主形态') {
      // 选主形态：清除覆盖
      delete tierState.formOverrides[key];
    } else {
      // 选子形态：设置覆盖
      tierState.formOverrides[key] = m.id;
    }
    saveFormOverrides(key);
  }
  loadFormOverrides();

  // Current controls/search/selection are intentionally process-memory only.
  // Page navigation keeps tierState; a fresh WebView starts from the defaults above.
  // Historical persisted view values are neither imported nor read/written here.

  /* ===== 属性计算公式（与 data.js getPetStat 一致，非HP） ===== */
  function calcSpeedStat(base, iv, nature, level = 60) {
    return BattleMath.statFromBase(base, 'speed', nature, iv, level);
  }

  function applyBonus(val) {
    return BattleMath.basePower(val, tierState.fixed, tierState.percent);
  }

  // Species-owned speed rows (619 冥古龙, 623 超能阿布, 547 火巨人, 174 花魁蜂后, 175 女王蜂), independent of damage levels and personal config.
  // Their selected levels/stacks live only in this page's session state, never on the pet.
  const MING_SPEED_LEVELS = Object.freeze([1, 9, 19, 29, 39, 49, 59, 69, 79, 89, 99]);
  const ABU_SPEED_LEVELS = Object.freeze([60, 62, 64, 66, 68, 70, 72, 74, 76, 78, 80, 82, 84, 86, 88, 90, 92, 94, 96, 98, 99]);
  function isSpecialSpeedSpecies(petId) {
    return petId === 619 || petId === 623 || petId === 547 || petId === 174 || petId === 175;
  }
  function getSpeciesLevelSteps(petId) {
    return petId === 623 ? ABU_SPEED_LEVELS : MING_SPEED_LEVELS;
  }
  function getSpeedLevel(pet) {
    if (pet?.id === 619) return tierState.mingSpeedLevel;
    if (pet?.id === 623) return tierState.abuSpeedLevel ?? 99;
    if (pet?.id === 547 || pet?.id === 174 || pet?.id === 175) return 60;
    return RKData.getPetLevel(pet);
  }
  function calcRowSpeedStat(base, iv, nature, level = 60, rowKey = '') {
    const raw = calcSpeedStat(base, iv, nature, level);
    if (rowKey === 'pet:547') {
      const { spdPerStack } = getFireGiantTraitMeta();
      return raw + (tierState.fireGiantStacks ?? 10) * spdPerStack;
    }
    if (rowKey === 'pet:174') {
      const { spdPctPerStack } = getBeeQueenTraitMeta(174);
      return BattleMath.basePower(raw, 0, (tierState.bee174Stacks ?? 5) * spdPctPerStack);
    }
    if (rowKey === 'pet:175') {
      const { spdPctPerStack } = getBeeQueenTraitMeta(175);
      return BattleMath.basePower(raw, 0, (tierState.bee175Stacks ?? 5) * spdPctPerStack);
    }
    return raw;
  }
  function speedRowKey(base, level, petId) {
    return isSpecialSpeedSpecies(petId) ? `pet:${petId}` : `${base}:${level}`;
  }
  function rowContainsPet(row, pet) {
    return !!pet && row.base === pet.base_spd && row.key === speedRowKey(pet.base_spd, getSpeedLevel(pet), pet.id);
  }

  function levelRows(speeds, monsters) {
    const rows = speeds.map(base => ({ base, level: 60, key: speedRowKey(base, 60) }));
    for (const pet of monsters) {
      if (pet.hidden || !pet.base_spd) continue;
      const level = getSpeedLevel(pet), key = speedRowKey(pet.base_spd, level, pet.id);
      if ((isSpecialSpeedSpecies(pet.id) || level !== 60) && !rows.some(row => row.key === key)) {
        rows.push({ base: pet.base_spd, level, key });
      }
    }
    const specialRows = [];
    for (const spKey of ['pet:623', 'pet:619', 'pet:547', 'pet:174', 'pet:175']) {
      const idx = rows.findIndex(row => row.key === spKey);
      if (idx >= 0) specialRows.push(rows.splice(idx, 1)[0]);
    }
    rows.sort((a, b) => b.base - a.base || b.level - a.level);
    for (const spRow of specialRows) {
      // Place 70·Lv99 between 75 and 70, 90·Lv99 between 92 and 90, 49/44/40 after 50 (adaptive to spRow.base)
      const targetTier = spRow.base;
      const insertIdx = rows.findIndex(row => row.base <= targetTier);
      rows.splice(insertIdx < 0 ? rows.length : insertIdx, 0, spRow);
    }
    return rows;
  }

  function stepSpeciesSpeedLevel(rowKey, direction, isRightClick = false) {
    if (rowKey === 'pet:174' || rowKey === 'pet:175') {
      const petId = rowKey === 'pet:175' ? 175 : 174;
      const stateKey = rowKey === 'pet:175' ? 'bee175Stacks' : 'bee174Stacks';
      const { maxStacks } = getBeeQueenTraitMeta(petId);
      const current = tierState[stateKey] ?? maxStacks;
      const delta = isRightClick ? 5 : 1;
      const next = direction < 0 ? Math.max(0, current - delta) : Math.min(maxStacks, current + delta);
      if (next === current) return;
      tierState[stateKey] = next;
      renderTierTable();
      return;
    }
    if (rowKey === 'pet:547') {
      const { maxStacks } = getFireGiantTraitMeta();
      const current = tierState.fireGiantStacks ?? maxStacks;
      const delta = isRightClick ? 5 : 1;
      const next = direction < 0 ? Math.max(0, current - delta) : Math.min(maxStacks, current + delta);
      if (next === current) return;
      tierState.fireGiantStacks = next;
      renderTierTable();
      return;
    }
    if (rowKey === 'pet:623') {
      const current = tierState.abuSpeedLevel ?? 99;
      let next;
      if (direction < 0) {
        if (current <= 60) return;
        if (isRightClick) {
          next = current === 99 ? 90 : Math.max(60, current - 10);
        } else {
          next = current === 99 ? 98 : Math.max(60, current - 2);
        }
      } else {
        if (current >= 99) return;
        if (isRightClick) {
          next = Math.min(99, current + 10);
        } else {
          next = current >= 98 ? 99 : Math.min(99, current + 2);
        }
      }
      if (next === current) return;
      tierState.abuSpeedLevel = next;
      if (tierState.selectedRowKey === rowKey) tierState.selectedLevel = next;
      renderTierTable();
      return;
    }
    const current = tierState.mingSpeedLevel;
    const next = direction < 0 ? MING_SPEED_LEVELS.filter(level => level < current).at(-1)
      : MING_SPEED_LEVELS.find(level => level > current);
    if (next === undefined) return;
    tierState.mingSpeedLevel = next;
    if (tierState.selectedRowKey === rowKey) tierState.selectedLevel = next;
    renderTierTable();
  }

  function stepMingSpeedLevel(direction) {
    stepSpeciesSpeedLevel('pet:619', direction);
  }

  function render(container) {
    onLeave();
    loadPetPriority(); loadFormOverrides();
    const freezeBonus = getQuickFreezeSpeedBonus(20);
    const gearBonus = getMoveSpeedBonus('啮合传递', 30);
    const agiBonus = getMoveSpeedBonus('快速移动', 80);
    const weakBonus = getMoveSpeedBonus('示弱', 130);
    container.innerHTML = `
      <div class="speed-tier-box speed-responsive scroll-container">
        <div class="speed-tier-controls" style="flex-direction:column; align-items:center; gap:12px;">
          <div class="tier-ctrl-group" style="display:flex; justify-content:center;">
            <div id="tier-search-slot"></div>
          </div>
          <div class="tier-ctrl-group" style="display:flex; align-items:center; gap:12px;">
            <div style="display:flex; align-items:center; gap:4px;">
              <span class="tier-ctrl-label" style="font-size:16px;">固定加成:</span>
              <input type="number" id="tier-fixed" value="0" class="tier-num-input">
              <button class="tier-quick-btn" data-fixed="-${freezeBonus}" title="速冻 (-${freezeBonus})">-${freezeBonus}</button>
              <button class="tier-quick-btn" data-fixed="0">0</button>
<button class="tier-quick-btn" data-fixed="${freezeBonus}" title="速冻 (+${freezeBonus})">+${freezeBonus}</button>
<button class="tier-quick-btn" data-fixed="${gearBonus}" title="啮合传递 (+${gearBonus})">+${gearBonus}</button>
<button class="tier-quick-btn" data-fixed="50">+50</button>
              <button class="tier-quick-btn" data-fixed="${agiBonus}" title="快速移动 (+${agiBonus})">+${agiBonus}</button>
              <button class="tier-quick-btn" data-fixed="${weakBonus}" title="示弱 (+${weakBonus})">+${weakBonus}</button>
            </div>
            <div style="display:flex; align-items:center; gap:4px;">
              <span class="tier-ctrl-label" style="font-size:16px;">百分比:</span>
              <input type="number" id="tier-percent" value="0" class="tier-num-input">
              <span class="tier-unit">%</span>
              <button class="tier-quick-btn" data-percent="0">0%</button>
              <button class="tier-quick-btn" data-percent="20">20%</button>
            </div>
          </div>
          <div class="tier-ctrl-group" style="display:flex; align-items:center; gap:8px;">
            <button class="tier-quick-btn" id="tier-negnature-btn" style="min-width:auto;">-性格</button>
            <button class="tier-quick-btn" id="tier-iv-btn" style="min-width:auto;">+个体</button>
            <button class="tier-quick-btn" id="tier-nature-btn" style="min-width:auto;">+性格</button>
            <button class="tier-quick-btn" id="tier-monsters-btn" style="min-width:auto;">精灵</button>
            <button class="tier-quick-btn" id="tier-screenshot-btn" style="min-width:auto;">截图</button>
          </div>
        </div>
        <div class="speed-tier-table-wrap">
          <table class="speed-tier-table" id="speed-tier-table"></table>
          <div class="tier-overlay" id="tier-overlay" style="display:none;"></div>
        </div>
      </div>
    `;
    bindTierTable();
    // 创建搜索框
    const acSearch = CommonUI.createSearchBox({
      placeholder: '搜索精灵名称...',
      limit: 10,
      onInput: (val) => {
        tierState.search = val.trim().toLowerCase();
        tierState.searchDisplay = val;
        tierState.searchPetId = null;
        tierState.selectedCol = null;
        tierState.selectedSpeed = null;
        tierState.selectedRowKey = null;
        // Typing must not close the candidate dropdown via table scroll events.
        // Empty input already closes it, and must remove temporary low-speed rows now.
        if (!tierState.search) renderTierTable();
      },
      onSelect: (pet) => {
        const displayName = RKData.getMonsterDisplayName(pet);
        tierState.search = displayName.toLowerCase();
        tierState.searchDisplay = displayName;
        tierState.searchPetId = pet.id;
        tierState.selectedCol = null;
        tierState.selectedSpeed = null;
        tierState.selectedRowKey = null;
        tierState.scrollIntoView = true;
        setFormOverride(pet);
        recordPetSearch(pet);
        window.SpeedLeaderDisplay?.recordSearch(pet, RKData.getMonsters());
        renderTierTable();
      },
      renderItem: CommonUI.monsterRenderItem(m => '速度资质 ' + (m.base_spd || 0) + (m.id === 547 ? ' · ' + (tierState.fireGiantStacks ?? 10) + '层' : m.id === 174 ? ' · ' + (tierState.bee174Stacks ?? 5) + '层' : m.id === 175 ? ' · ' + (tierState.bee175Stacks ?? 5) + '层' : (isSpecialSpeedSpecies(m.id) || getSpeedLevel(m) !== 60 ? ' · Lv' + getSpeedLevel(m) : '')))
    });
    acSearch.input.id = 'tier-search';
    if (tierState.searchDisplay) {
      // 恢复搜索框：设置文本 + 手动同步图标，不触发 onInput 避免覆盖状态
      acSearch.setValue(tierState.searchDisplay);
    }
    document.getElementById('tier-search-slot').appendChild(acSearch.wrapper);
    renderTierTable();
    bindResponsiveLayout();
  }

  /* ===== 形态组索引（用于多形态精灵去重） ===== */
  let formGroupIndex = null;
  function buildFormGroupIndex() {
    formGroupIndex = new Map();
    const all = RKData.getMonsters();
    for (const m of all) {
      if (m.hidden) continue;
      const name = RKData.getMonsterName(m);
      const gk = m.form_category === '主形态' ? (m.form || 'default') : (m.main_form_name || m.form || 'default');
      const key = name + '|' + gk;
      if (!formGroupIndex.has(key)) formGroupIndex.set(key, []);
      formGroupIndex.get(key).push(m);
    }
    for (const arr of formGroupIndex.values()) {
      arr.sort((a, b) => {
        if (a.form_category === '主形态' && b.form_category !== '主形态') return -1;
        if (a.form_category !== '主形态' && b.form_category === '主形态') return 1;
        return 0;
      });
    }
  }
  function getMainForm(m) {
    if (!formGroupIndex) buildFormGroupIndex();
    const name = RKData.getMonsterName(m);
    const gk = m.form_category === '主形态' ? (m.form || 'default') : (m.main_form_name || m.form || 'default');
    const key = name + '|' + gk;
    const group = formGroupIndex.get(key);
    if (!group) return null;
    return group.find(x => x.form_category === '主形态') || null;
  }

  /* ===== 速度档位表逻辑 ===== */
  function bindTierTable() {
    const fixedInput = document.getElementById('tier-fixed');
    fixedInput.value = tierState.fixed;
    fixedInput.addEventListener('input', function () {
      tierState.fixed = parseFloat(this.value) || 0;
      renderTierTable();
    });
    const percentInput = document.getElementById('tier-percent');
    percentInput.value = tierState.percent;
    percentInput.addEventListener('input', function () {
      tierState.percent = parseFloat(this.value) || 0;
      renderTierTable();
    });

    // 快捷按钮（固定加成：左键加对应数值，右键减对应数值，负值同理；点 0 则归零）
    document.querySelectorAll('.tier-quick-btn[data-fixed]').forEach(btn => {
      btn.addEventListener('click', function () {
        const val = parseFloat(this.dataset.fixed);
        const input = document.getElementById('tier-fixed');
        const nextVal = val === 0 ? 0 : (parseFloat(tierState.fixed) || 0) + val;
        input.value = nextVal;
        tierState.fixed = nextVal;
        renderTierTable();
      });
      btn.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        e.stopPropagation();
        const val = parseFloat(this.dataset.fixed);
        const input = document.getElementById('tier-fixed');
        const nextVal = val === 0 ? 0 : (parseFloat(tierState.fixed) || 0) - val;
        input.value = nextVal;
        tierState.fixed = nextVal;
        renderTierTable();
      });
    });
    document.querySelectorAll('.tier-quick-btn[data-percent]').forEach(btn => {
      btn.addEventListener('click', function () {
        const val = parseFloat(this.dataset.percent);
        const input = document.getElementById('tier-percent');
        input.value = val;
        tierState.percent = val;
        renderTierTable();
      });
    });

    // +个体切换
    const ivBtn = document.getElementById('tier-iv-btn');
    ivBtn.addEventListener('click', function () {
      tierState.iv = !tierState.iv;
      this.style.background = tierState.iv ? '#667eea' : '';
      this.style.color = tierState.iv ? '#fff' : '';
      if (!tierState.iv && tierState.selectedCol === 'iv') tierState.selectedCol = null;
      renderTierTable();
    });
    if (tierState.iv) { ivBtn.style.background = '#667eea'; ivBtn.style.color = '#fff'; }

    // +性格切换
    const natureBtn = document.getElementById('tier-nature-btn');
    natureBtn.addEventListener('click', function () {
      tierState.nature = !tierState.nature;
      this.style.background = tierState.nature ? '#667eea' : '';
      this.style.color = tierState.nature ? '#fff' : '';
      if (!tierState.nature && tierState.selectedCol === 'ivNature') tierState.selectedCol = null;
      renderTierTable();
    });
    if (tierState.nature) { natureBtn.style.background = '#667eea'; natureBtn.style.color = '#fff'; }

    // -性格切换
    const negNatureBtn = document.getElementById('tier-negnature-btn');
    negNatureBtn.addEventListener('click', function () {
      tierState.negNature = !tierState.negNature;
      if (tierState.negNature) {
        this.style.background = '#e53935';
        this.style.color = '#fff';
      } else {
        this.style.background = '';
        this.style.color = '';
      }
      if (!tierState.negNature && tierState.selectedCol === 'negNature') tierState.selectedCol = null;
      renderTierTable();
    });
    if (tierState.negNature) { negNatureBtn.style.background = '#e53935'; negNatureBtn.style.color = '#fff'; }

    // 精灵列切换
    const monstersBtn = document.getElementById('tier-monsters-btn');
    if (tierState.showMonsters) { monstersBtn.style.background = '#667eea'; monstersBtn.style.color = '#fff'; }
    monstersBtn.addEventListener('click', function () {
      tierState.showMonsters = !tierState.showMonsters;
      if (tierState.showMonsters) {
        this.style.background = '#667eea';
        this.style.color = '#fff';
      } else {
        this.style.background = '';
        this.style.color = '';
      }
      renderTierTable();
    });

    // 截图按钮（不包含精灵栏；若速度有变化则显示“基础数值+变化数值”）
    const screenshotBtn = document.getElementById('tier-screenshot-btn');
    if (screenshotBtn) {
      let isShotCopied = false;
      const origShotText = screenshotBtn.textContent;
      screenshotBtn.addEventListener('click', async function (e) {
        e.stopPropagation();
        if (isShotCopied) {
          this.textContent = origShotText;
          this.style.background = '';
          this.style.color = '';
          isShotCopied = false;
          return;
        }
        const table = document.getElementById('speed-tier-table');
        if (!table || typeof window.html2canvas !== 'function') return;

        // 构造离屏容器，仅保留数值列（剔除精灵列），并将有速度变化的格子改为“基础数值+变化数值”
        const shotWrap = document.createElement('div');
        shotWrap.className = 'speed-tier-box speed-responsive';
        const bgCard = getComputedStyle(document.documentElement).getPropertyValue('--bg-card').trim() || '#ffffff';
        const fontStack = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
        shotWrap.style.cssText = `position:fixed;left:-9999px;top:0;width:max-content;padding:12px;background:${bgCard};font-family:${fontStack};box-sizing:border-box;`;

        const clonedTable = table.cloneNode(true);
        clonedTable.removeAttribute('id');
        clonedTable.style.width = 'auto';
        clonedTable.style.minWidth = '0';

        // 移除精灵列
        clonedTable.querySelectorAll('col[data-col-key="monsters"], th.th-monsters, td.td-monsters').forEach(el => el.remove());
        clonedTable.querySelectorAll('col').forEach(col => {
          col.style.width = '120px';
        });

        // 将有速度变化的单元格改为显示“基础数值+变化数值”
        clonedTable.querySelectorAll('td.tier-btn[data-col]').forEach(td => {
          const diff = Number(td.dataset.bonusDiff || 0);
          const raw = Number(td.dataset.rawVal || 0);
          if (diff !== 0 && Number.isFinite(raw)) {
            const label = td.querySelector('.speed-column-label');
            if (label) {
              label.textContent = `${raw}${diff > 0 ? '+' + diff : diff}`;
            }
          }
        });

        // 高亮边框样式直接在克隆行/格上体现
        const hlRow = clonedTable.querySelector('tr.tier-highlight');
        if (hlRow) {
          const selCell = hlRow.querySelector('td.tier-selected');
          if (selCell) {
            selCell.style.outline = '2px solid #e53935';
            selCell.style.outlineOffset = '-2px';
          } else {
            hlRow.style.outline = '2px solid #667eea';
            hlRow.style.outlineOffset = '-2px';
          }
        }

        shotWrap.appendChild(clonedTable);
        document.body.appendChild(shotWrap);
        try {
          const canvas = await window.html2canvas(shotWrap, {
            backgroundColor: bgCard,
            scale: 2,
            useCORS: true,
            logging: false
          });
          const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
          if (blob && navigator.clipboard && typeof window.ClipboardItem === 'function') {
            await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
            isShotCopied = true;
            this.textContent = '✓ 已截图';
            this.style.background = '#4caf50';
            this.style.color = '#fff';
            setTimeout(() => {
              if (isShotCopied && this.isConnected) {
                this.textContent = origShotText;
                this.style.background = '';
                this.style.color = '';
                isShotCopied = false;
              }
            }, 2000);
          }
        } catch (err) {
          console.error('速度表截图失败:', err);
        } finally {
          shotWrap.remove();
        }
      });
    }
  }

  function renderTierTable() {
    const table = document.getElementById('speed-tier-table');
    if (!table) return;

    // 获取所有不重复的基础速度值，降序排列
    const monsters = RKData.getMonsters();
    // Read the shared explicit-search choice once. Damage/speed history only sorts
    // the remaining avatars; it never elects or restores a suppressed member.
    const visibleIds = window.SpeedLeaderDisplay?.visibleIds(monsters) ?? new Set(monsters.map(m => m.id));
    const preferredIds = window.SpeedLeaderDisplay?.preferredIds?.(monsters) ?? new Set();
    const speedSet = new Set();
    monsters.forEach(m => { if (m.base_spd && !isSpecialSpeedSpecies(m.id) && getSpeedLevel(m) === 60) speedSet.add(m.base_spd); });
    const speeds = [...speedSet]
      .filter(s => s >= 50 && (s % 5 === 0 || s === 92))
      .sort((a, b) => b - a);

    // 如果有搜索，找到匹配精灵的速度
    let highlightSpeed = null;
    let highlightMonster = null;
    let highlightLevel = tierState.selectedRowKey === 'pet:619' ? tierState.mingSpeedLevel : tierState.selectedRowKey === 'pet:623' ? (tierState.abuSpeedLevel ?? 99) : tierState.selectedLevel || 60;
    let highlightRowKey = tierState.selectedRowKey;
    if (tierState.search) {
      const matched = monsters.find(m => m.id === tierState.searchPetId) || monsters.find(m =>
        RKData.getMonsterName(m).toLowerCase() === tierState.search ||
        RKData.getMonsterDisplayName(m).toLowerCase() === tierState.search
      );
      if (matched && matched.base_spd) {
        highlightSpeed = matched.base_spd;
        highlightMonster = matched;
        highlightLevel = getSpeedLevel(matched);
        highlightRowKey = speedRowKey(highlightSpeed, highlightLevel, matched.id);
        // 如果搜索到的普通精灵速度不在表格中，临时新增一行
        if (!isSpecialSpeedSpecies(matched.id) && highlightLevel === 60 && !speeds.includes(highlightSpeed)) {
          speeds.push(highlightSpeed);
          speeds.sort((a, b) => b - a);
        }
      }
    }
    // 没有搜索高亮时，使用手动选中的速度
    if (highlightSpeed === null && tierState.selectedSpeed !== null) {
      highlightSpeed = tierState.selectedSpeed;
    }


    // 构建表头（根据开关动态构建）
    const cols = [
      { key: 'speed', label: '速度' },
      ...(tierState.negNature ? [{ key: 'negNature', label: '-性格' }] : []),
      { key: 'base', label: '基础' },
      ...(tierState.iv ? [{ key: 'iv', label: '+个体' }] : []),
      ...(tierState.nature ? [{ key: 'ivNature', label: '+个体+性格' }] : []),
      ...(tierState.showMonsters ? [{ key: 'monsters', label: '精灵' }] : [])
    ];

    const rowPets = [];
    let html = '<colgroup>';
    cols.forEach(c => { html += `<col data-col-key="${c.key}">`; });
    html += '</colgroup><thead><tr>';
    cols.forEach(c => { html += `<th${c.key === 'monsters' ? ' class="th-monsters"' : ''}><span class="speed-column-label">${c.label}</span></th>`; });
    html += '</tr></thead><tbody>';

    // 计算高亮行各列的值（用于比较）
    let highlightVals = null;
    if (highlightSpeed !== null) {
      highlightVals = {
        negNature: applyBonus(calcRowSpeedStat(highlightSpeed, false, 2, highlightLevel, highlightRowKey)),
        base: applyBonus(calcRowSpeedStat(highlightSpeed, false, 0, highlightLevel, highlightRowKey)),
        iv: applyBonus(calcRowSpeedStat(highlightSpeed, true, 0, highlightLevel, highlightRowKey)),
        ivNature: applyBonus(calcRowSpeedStat(highlightSpeed, true, 1, highlightLevel, highlightRowKey))
      };
    }

    levelRows(speeds, monsters).forEach(row => {
      const { base, level, key } = row;
      const isHighlight = highlightSpeed !== null && key === highlightRowKey;
      // 高亮行：选中某列后，只有选中列显示加成值，其他列显示常规值
      const showBonus = (colKey) => {
        if (!isHighlight) return false;
        if (!tierState.selectedCol) return true;
        return tierState.selectedCol === colKey;
      };
      const rawBaseVal = calcRowSpeedStat(base, false, 0, level, key);
      const rawIvVal = calcRowSpeedStat(base, true, 0, level, key);
      const rawIvNatureVal = calcRowSpeedStat(base, true, 1, level, key);
      const rawNegNatureVal = calcRowSpeedStat(base, false, 2, level, key);
      const baseVal = showBonus('base') ? applyBonus(rawBaseVal) : rawBaseVal;
      const ivVal = showBonus('iv') ? applyBonus(rawIvVal) : rawIvVal;
      const ivNatureVal = showBonus('ivNature') ? applyBonus(rawIvNatureVal) : rawIvNatureVal;
      const negNatureVal = showBonus('negNature') ? applyBonus(rawNegNatureVal) : rawNegNatureVal;
      const rawByCol = { base: rawBaseVal, iv: rawIvVal, ivNature: rawIvNatureVal, negNature: rawNegNatureVal };

      const rowClass = isHighlight ? 'tier-highlight' : '';
      const isSpecialLvRow = key === 'pet:619' || key === 'pet:623' || key === 'pet:547' || key === 'pet:174' || key === 'pet:175';
      let rowSuffixText = '';
      let minBound = false, maxBound = false, lvSpeciesName = '冥古龙';
      if (key === 'pet:174' || key === 'pet:175') {
        const petId = key === 'pet:175' ? 175 : 174;
        const stateKey = key === 'pet:175' ? 'bee175Stacks' : 'bee174Stacks';
        const { maxStacks } = getBeeQueenTraitMeta(petId);
        const curStacks = tierState[stateKey] ?? maxStacks;
        rowSuffixText = ` · ${curStacks}层`;
        minBound = curStacks <= 0;
        maxBound = curStacks >= maxStacks;
        lvSpeciesName = key === 'pet:175' ? '女王蜂' : '花魁蜂后';
      } else if (key === 'pet:547') {
        const { maxStacks } = getFireGiantTraitMeta();
        const curStacks = tierState.fireGiantStacks ?? maxStacks;
        rowSuffixText = ` · ${curStacks}层`;
        minBound = curStacks <= 0;
        maxBound = curStacks >= maxStacks;
        lvSpeciesName = '火巨人';
      } else if (key === 'pet:623') {
        rowSuffixText = ` · Lv${level}`;
        minBound = level <= ABU_SPEED_LEVELS[0];
        maxBound = level >= ABU_SPEED_LEVELS.at(-1);
        lvSpeciesName = '阿布';
      } else if (key === 'pet:619') {
        rowSuffixText = ` · Lv${level}`;
        minBound = level <= MING_SPEED_LEVELS[0];
        maxBound = level >= MING_SPEED_LEVELS.at(-1);
        lvSpeciesName = '冥古龙';
      } else if (level !== 60) {
        rowSuffixText = ` · Lv${level}`;
      }
      html += `<tr class="${rowClass}" data-level="${level}" data-base-speed="${base}" data-row-key="${key}">`;
      html += `<td class="td-speed"><span class="speed-column-label${isSpecialLvRow ? ' speed-level-selector' : ''}"><span class="speed-row-label">${base}${rowSuffixText}</span>${isSpecialLvRow ? `<span class="speed-level-actions"><button type="button" class="speed-level-step" data-level-step="-1" aria-label="降低${lvSpeciesName}速度计算等级"${minBound ? ' disabled' : ''}>&lt;</button><button type="button" class="speed-level-step" data-level-step="1" aria-label="提高${lvSpeciesName}速度计算等级"${maxBound ? ' disabled' : ''}>&gt;</button></span>` : ''}</span></td>`;

      // 构建列数据（根据开关动态插入）
      const colOrder = [];
      const colData = [];
      if (tierState.negNature) { colOrder.push('negNature'); colData.push(['negNature', negNatureVal]); }
      colOrder.push('base'); colData.push(['base', baseVal]);
      if (tierState.iv) { colOrder.push('iv'); colData.push(['iv', ivVal]); }
      if (tierState.nature) { colOrder.push('ivNature'); colData.push(['ivNature', ivNatureVal]); }

      colData.forEach(([colKey, val]) => {
        let cellClass = 'tier-btn';
        if (isHighlight) {
          if (tierState.selectedCol === colKey) {
            cellClass += ' tier-selected';
          } else if (tierState.selectedCol) {
            // 选中后：左侧列变灰，右侧列如果常规值 < 选中列加成值也变灰
            const selIdx = colOrder.indexOf(tierState.selectedCol);
            const curIdx = colOrder.indexOf(colKey);
            if (curIdx < selIdx) {
              cellClass += ' tier-grayed';
            } else {
              // 右侧列：比较常规值与选中列加成值
              const curRegular = calcRowSpeedStat(base,
                colKey === 'iv' || colKey === 'ivNature',
                colKey === 'ivNature' ? 1 : colKey === 'negNature' ? 2 : 0, level, key);
              if (curRegular < highlightVals[tierState.selectedCol]) {
                cellClass += ' tier-grayed';
              } else {
                cellClass += ' tier-dim';
              }
            }
          }
        } else if (tierState.selectedCol && highlightVals) {
          // 非高亮行：如果该列被选中且当前值低于高亮行的值，则灰掉
          const currentVal = calcRowSpeedStat(base,
            colKey === 'iv' || colKey === 'ivNature',
            colKey === 'ivNature' ? 1 : colKey === 'negNature' ? 2 : 0, level, key);
          if (currentVal < highlightVals[tierState.selectedCol]) {
            cellClass += ' tier-grayed';
          }
        }
        const rawCellVal = rawByCol[colKey];
        const bonusDiff = val - rawCellVal;
        html += `<td class="${cellClass.trim()}" data-col="${colKey}" data-speed="${base}" data-level="${level}" data-raw-val="${rawCellVal}" data-bonus-diff="${bonusDiff}" role="button" tabindex="0" aria-pressed="${isHighlight && tierState.selectedCol === colKey ? 'true' : 'false'}"><span class="speed-column-label">${val}</span></td>`;
      });
      // 精灵列
      if (tierState.showMonsters) {
        const pets = monsters.filter(m => {
          if (m.hidden || !visibleIds.has(m.id) || !rowContainsPet(row, m)) return false;
          // Advanced forms and confirmed leaders share the ordinary eligible pool.
          if (level === 60 && !isSpecialLvRow && m.evolution_stage !== '高级形态' &&
              m.evolution_stage !== '首领形态' && !m.is_leader_form) return false;
          // The shared leader choice is an exact ID, not a same-name form guess.
          // Independent form groups keep their existing override/main-form policy.
          if (!preferredIds.has(m.id) && (m.form_category === '变体形态' || m.form_category === '主形态')) {
            const fgKey = getFormGroupKey(m);
            const overrideId = tierState.formOverrides[fgKey];
            const mainForm = getMainForm(m);
            if (overrideId && visibleIds.has(overrideId)) {
              // 有覆盖：只显示被覆盖的形态
              if (m.id !== overrideId) return false;
            } else {
              // 无覆盖：只显示主形态，隐藏同速变体
              if (m.form_category === '变体形态' && mainForm && visibleIds.has(mainForm.id) && mainForm.base_spd === m.base_spd) return false;
            }
          }
          return true;
        });
        // 按搜索习惯排序：记录中的精灵排前面，顺序按记录顺序
        const priorityIds = getPetPriority(base);
        pets.sort((a, b) => {
          const ai = priorityIds.indexOf(a.id);
          const bi = priorityIds.indexOf(b.id);
          if (ai === -1 && bi === -1) return 0;
          if (ai === -1) return 1;
          if (bi === -1) return -1;
          return ai - bi;
        });
        // Keep the complete eligible pool. Search injection/priority precedes viewport slicing.
        const searchedPet = highlightMonster && visibleIds.has(highlightMonster.id) && rowContainsPet(row, highlightMonster) ? highlightMonster : null;
        const orderedPets = prioritizeSearchedPet(pets, searchedPet);
        rowPets.push(orderedPets);
        html += '<td class="td-monsters" style="text-align:left;padding:3px 8px;line-height:0;white-space:nowrap;"><div class="speed-avatar-strip"></div></td>';
      }
      html += '</tr>';
    });
    html += '</tbody>';
    syncTierTable(table, html);

    // One delegated handler per event; reused rows never accumulate listeners.
    table.onclick = e => {
      const step = e.target.closest('.speed-level-step');
      if (step) {
        e.stopPropagation();
        const rowKey = step.closest('tr')?.dataset?.rowKey || 'pet:619';
        if (!step.disabled) stepSpeciesSpeedLevel(rowKey, Number(step.dataset.levelStep), false);
        return;
      }
      const avatar = e.target.closest('.speed-tier-avatar[data-pet-id]');
      if (avatar) {
        e.stopPropagation();
        if (typeof PetDexPage !== 'undefined' && PetDexPage.showPetDetail) PetDexPage.showPetDetail(Number(avatar.dataset.petId));
        return;
      }
      const cell = e.target.closest('.tier-btn[data-col]');
      if (!cell) return;
      const col = cell.dataset.col, spd = Number(cell.dataset.speed), level = Number(cell.dataset.level);
      const key = cell.closest('tr').dataset.rowKey;
      if (tierState.search) {
        // Comparison-column clicks keep the searched species/row highlighted.
        tierState.selectedCol = tierState.selectedCol === col ? null : col;
        if (key === highlightRowKey) {
          tierState.selectedSpeed = spd;
          tierState.selectedLevel = level;
          tierState.selectedRowKey = key;
        }
      } else if (tierState.selectedRowKey === key && tierState.selectedCol === col) {
        tierState.selectedSpeed = null;
        tierState.selectedRowKey = null;
        tierState.selectedCol = null;
      } else {
        tierState.selectedSpeed = spd;
        tierState.selectedLevel = level;
        tierState.selectedRowKey = key;
        tierState.selectedCol = col;
      }
      renderTierTable();
    };
    table.oncontextmenu = e => {
      const step = e.target.closest('.speed-level-step');
      if (step) {
        e.preventDefault();
        e.stopPropagation();
        const rowKey = step.closest('tr')?.dataset?.rowKey || 'pet:619';
        if (!step.disabled) stepSpeciesSpeedLevel(rowKey, Number(step.dataset.levelStep), true);
      }
    };
    table.onkeydown = e => {
      if (e.target.closest('.speed-level-step')) {
        // Native buttons supply Enter/Space click exactly once. Do not prevent it.
        e.stopPropagation();
      } else if (e.target.closest('.tier-btn[data-col]') && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault(); e.stopPropagation();
        e.target.closest('.tier-btn[data-col]').click();
      }
    };
    table.onkeyup = e => { if (e.target.closest('.speed-level-step')) e.stopPropagation(); };
    layoutState = { table, rowPets, hasHighlight: highlightSpeed !== null };
    updateResponsiveLayout();
  }

  // Reconcile by stable row/column keys. In particular a Ming level change must
  // not replace its row, label, buttons or selected cell (and lose keyboard focus).
  function syncTierTable(table, html) {
    const body = table.querySelector('tbody');
    if (!body) { table.innerHTML = html; return; }
    const focused = table.contains(document.activeElement) ? document.activeElement : null;
    const next = document.createElement('table');
    next.innerHTML = html;
    for (const tag of ['colgroup', 'thead']) {
      const current = table.querySelector(tag), incoming = next.querySelector(tag);
      if (current.innerHTML !== incoming.innerHTML) current.innerHTML = incoming.innerHTML;
    }
    const rows = new Map([...body.children].map(row => [row.dataset.rowKey, row]));
    [...next.querySelector('tbody').children].forEach((incoming, index) => {
      const row = rows.get(incoming.dataset.rowKey) || incoming;
      rows.delete(incoming.dataset.rowKey);
      if (row !== incoming) {
        row.className = incoming.className;
        Object.assign(row.dataset, incoming.dataset);
        const cellKey = cell => cell.dataset.col || cell.className;
        const cells = new Map([...row.children].map(cell => [cellKey(cell), cell]));
        [...incoming.children].forEach((fresh, i) => {
          const cell = cells.get(cellKey(fresh)) || fresh;
          cells.delete(cellKey(fresh));
          if (cell !== fresh) {
            cell.className = fresh.className;
            Object.assign(cell.dataset, fresh.dataset);
            if (cell.className === 'td-speed') {
              cell.querySelector('.speed-row-label').textContent = fresh.querySelector('.speed-row-label').textContent;
              cell.querySelectorAll('.speed-level-step').forEach((button, j) => {
                button.disabled = fresh.querySelectorAll('.speed-level-step')[j].disabled;
              });
            } else if (cell.dataset.col) {
              cell.querySelector('.speed-column-label').textContent = fresh.querySelector('.speed-column-label').textContent;
              cell.setAttribute('aria-pressed', fresh.getAttribute('aria-pressed'));
            } else {
              // Invalidate avatar capacity so a changed search/pool is repopulated.
              cell.innerHTML = fresh.innerHTML;
            }
          }
          if (row.children[i] !== cell) row.insertBefore(cell, row.children[i] || null);
        });
        cells.forEach(cell => cell.remove());
      }
      if (body.children[index] !== row) body.insertBefore(row, body.children[index] || null);
    });
    rows.forEach(row => row.remove());
    if (focused && table.contains(focused)) {
      const target = focused.disabled ? focused.closest('tr')?.querySelector('.speed-level-step:not(:disabled)') : focused;
      if (target && document.activeElement !== target) target.focus({ preventScroll: true });
    }
  }

  // Capacity is a layout-pixel calculation, independent of visual/CSS zoom.
  function avatarCapacity(width, avatarWidth = 32, margin = 1) {
    const stride = avatarWidth + 2 * margin;
    return Number.isFinite(width) && stride > 0 ? Math.max(0, Math.floor(width / stride)) : 0;
  }

  function prioritizeSearchedPet(pets, searched) {
    if (!searched) return pets.slice();
    return [searched, ...pets.filter(pet => pet.id !== searched.id)];
  }

  let layoutState = null;
  let layoutFrame = null;
  let layoutObserver = null;
  let layoutGeneration = 0;
  const layoutEvents = ['resize', 'appzoomchange', 'appfontchange'];

  function scheduleResponsiveLayout() {
    if (!layoutState || layoutFrame !== null) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = null;
      updateResponsiveLayout();
    });
  }

  function bindResponsiveLayout() {
    const generation = layoutGeneration;
    layoutEvents.forEach(type => window.addEventListener(type, scheduleResponsiveLayout));
    document.fonts?.addEventListener('loadingdone', scheduleResponsiveLayout);
    document.fonts?.ready.then(() => {
      if (generation === layoutGeneration) scheduleResponsiveLayout();
    });
    if (typeof ResizeObserver !== 'undefined' && layoutState) {
      let lastWidth = -1;
      layoutObserver = new ResizeObserver(entries => {
        const width = entries[0]?.contentRect.width;
        // Height changes (e.g. populated rows) must not drive another layout pass.
        if (width === lastWidth) return;
        lastWidth = width;
        scheduleResponsiveLayout();
      });
      layoutObserver.observe(layoutState.table.parentElement);
    }
  }

  function onLeave() {
    layoutGeneration++;
    layoutEvents.forEach(type => window.removeEventListener(type, scheduleResponsiveLayout));
    document.fonts?.removeEventListener('loadingdone', scheduleResponsiveLayout);
    layoutObserver?.disconnect();
    layoutObserver = null;
    if (layoutFrame !== null) cancelAnimationFrame(layoutFrame);
    layoutFrame = null;
    layoutState = null;
  }

  function updateResponsiveLayout() {
    if (!layoutState || !layoutState.table.isConnected) return;
    const { table, rowPets, hasHighlight } = layoutState;
    const columns = [...table.querySelectorAll('col')];
    const headers = [...table.querySelectorAll('thead th')];
    const numeric = columns.map((col, i) => ({ col, i })).filter(({ col }) => col.dataset.colKey !== 'monsters');
    const hasAvatars = columns.some(col => col.dataset.colKey === 'monsters');
    // Keep the former 185px numeric width when there is room. On narrow windows shrink
    // only to the actual text footprint, then scroll horizontally rather than crushing avatars.
    const minimums = numeric.map(({ i }) => {
      const widths = [...table.querySelectorAll(`tr > :nth-child(${i + 1}) .speed-column-label`)].map(label => label.offsetWidth);
      const style = getComputedStyle(headers[i]);
      return Math.ceil(Math.max(0, ...widths) + (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) + 2);
    });
    const avatarHeader = headers[columns.findIndex(col => col.dataset.colKey === 'monsters')];
    const avatarHeaderStyle = avatarHeader && getComputedStyle(avatarHeader);
    const avatarHeadingWidth = avatarHeader ? (avatarHeader.querySelector('.speed-column-label')?.offsetWidth || 0) +
      (parseFloat(avatarHeaderStyle.paddingLeft) || 0) + (parseFloat(avatarHeaderStyle.paddingRight) || 0) : 0;
    const avatarMinimum = hasAvatars ? Math.max(32 + 2 + 16, avatarHeadingWidth) + 2 : 0;
    const minimumWidth = minimums.reduce((sum, n) => sum + n, 0) + avatarMinimum;
    const minWidthStyle = `${minimumWidth}px`;
    if (table.style.minWidth !== minWidthStyle) table.style.minWidth = minWidthStyle;
    const spare = Math.max(0, table.parentElement.clientWidth - minimumWidth);
    const preferredExtra = minimums.map(n => Math.max(0, 185 - n));
    const extraTotal = preferredExtra.reduce((sum, n) => sum + n, 0);
    const fraction = extraTotal ? Math.min(1, spare / extraTotal) : 0;
    numeric.forEach(({ col }, i) => {
      const width = `${minimums[i] + preferredExtra[i] * fraction}px`;
      if (col.style.width !== width) col.style.width = width;
    });
    const strips = [...table.querySelectorAll('.speed-avatar-strip')];
    // Read every width before writing avatars; fixed layout and the clipped strips make
    // capacity independent of their contents, so adding/removing avatars cannot feed back.
    const capacities = strips.map(strip => avatarCapacity(parseFloat(getComputedStyle(strip).width)));
    strips.forEach((strip, i) => {
      const capacity = capacities[i];
      if (strip.dataset.capacity === String(capacity)) return;
      strip.dataset.capacity = String(capacity);
      strip.innerHTML = rowPets[i].slice(0, capacity).map(m => {
        const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const rawName = RKData.getMonsterDisplayName(m);
        const name = escape(rawName);
        const image = m.image ? `<img src="${escape('assets/monster/images/' + m.image)}" alt="" loading="lazy">` : escape(rawName.charAt(0));
        return `<button type="button" class="speed-tier-avatar" title="${name}" aria-label="${name}" data-pet-id="${m.id}">${image}</button>`;
      }).join('');
    });
    positionOverlay(table, hasHighlight);
  }

  function positionOverlay(table, hasHighlight) {
    const overlay = document.getElementById('tier-overlay');
    if (!overlay) return;
    if (!hasHighlight) { overlay.style.display = 'none'; return; }

    const wrap = table.parentElement;
    const wrapRect = wrap.getBoundingClientRect();
    const _z = (window.__getPageZoom && window.__getPageZoom()) || 1;
    const highlightRow = table.querySelector('tr.tier-highlight');
    if (!highlightRow) { overlay.style.display = 'none'; return; }

    if (tierState.selectedCol) {
      // 选中状态：overlay 只包裹选中的单元格
      const selectedTd = highlightRow.querySelector('.tier-selected');
      if (selectedTd) {
        const tdRect = selectedTd.getBoundingClientRect();
        overlay.style.display = 'block';
        overlay.classList.add('tier-overlay-selected');
        overlay.style.left = ((tdRect.left - wrapRect.left) / _z) + 'px';
        overlay.style.top = ((tdRect.top - wrapRect.top) / _z) + 'px';
        overlay.style.width = (tdRect.width / _z) + 'px';
        overlay.style.height = (tdRect.height / _z) + 'px';
      }
    } else {
      // 未选中：overlay 包裹整行4个数值（td-speed + 3个 tier-btn）
      const firstTd = highlightRow.querySelector('.td-speed');
      const lastTd = highlightRow.querySelector('td:last-child');
      if (firstTd && lastTd) {
        const firstRect = firstTd.getBoundingClientRect();
        const lastRect = lastTd.getBoundingClientRect();
        overlay.style.display = 'block';
        overlay.classList.remove('tier-overlay-selected');
        overlay.style.left = ((firstRect.left - wrapRect.left) / _z) + 'px';
        overlay.style.top = ((firstRect.top - wrapRect.top) / _z) + 'px';
        overlay.style.width = ((lastRect.right - firstRect.left) / _z) + 'px';
        overlay.style.height = (firstRect.height / _z) + 'px';
      }
    }
    // 自动滚动让高亮行可见（仅搜索选中时）
    if (highlightRow && tierState.scrollIntoView) {
      tierState.scrollIntoView = false;
      highlightRow.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  return { render, onLeave };
})();
