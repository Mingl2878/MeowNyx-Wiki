/**
 * battle-assistant.js — 对战助手页面
 * 整合 JieLeo/RocoTactics (MIT) 的 6v6 状态追踪、31性格×个体联合约束反推、
 * 被动特性修正、4技能伤害区间与斩杀判定，并与小黑猫 Wiki 的「对战记录」「组队系统」「伤害计算」双向打通。
 */
(function (root, factory) {
  const engine = typeof module === 'object' && module.exports
    ? require('../battle-assistant-engine.js')
    : root.BattleAssistantEngine;
  const page = factory(engine, root);
  if (typeof module === 'object' && module.exports) module.exports = page;
  else root.BattleAssistantPage = page;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine, env) {
  'use strict';

  const getData = () => (typeof RKData !== 'undefined' ? RKData : env.RKData);
  const getUI = () => (typeof CommonUI !== 'undefined' ? CommonUI : env.CommonUI);
  const getClient = () => (typeof BattleRecordsClient !== 'undefined' ? BattleRecordsClient : env.BattleRecordsClient);
  const getUserConfig = () => (typeof UserConfig !== 'undefined' ? UserConfig : env.UserConfig);

  const escapeHtml = str => String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  // Persistent session state across route switches
  const state = {
    initialized: false,
    mode: 'manual', // 'manual' | 'demo' | 'live' | 'replay'
    recordId: '',
    startedAt: '',
    currentRound: 1,
    outcome: 'unknown',
    assumePvp60: true,
    myTeam: [],
    enemyTeam: [],
    activeMySlot: 0,
    activeEnemySlot: 0,
    myAreaBuffs: [],
    enemyAreaBuffs: [],
    battleLogs: [],
    demoSession: null,
    demoStepIndex: 0,
    demoAutoTimer: null,
    liveTimer: null,
    recentRecords: [],
    statsCache: new Map(),
    feedbackMessage: '',
    feedbackKind: 'info', // 'info' | 'success' | 'error'
  };

  let containerRef = null;
  let activeCleanupFns = [];
  let relayCleanupFn = null;

  function registerCleanup(fn) {
    activeCleanupFns.push(fn);
  }

  function clearCleanups() {
    while (activeCleanupFns.length) {
      const fn = activeCleanupFns.pop();
      try { fn(); } catch (_) {}
    }
  }

  function addLog(text, round = state.currentRound, meta = {}) {
    state.battleLogs.unshift({
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      round,
      text,
      ...meta,
    });
    if (state.battleLogs.length > 80) state.battleLogs.length = 80;
  }

  function setFeedback(msg, kind = 'info') {
    state.feedbackMessage = msg;
    state.feedbackKind = kind;
  }

  function ensureInitialized() {
    if (state.initialized) return;
    const isTestEnv = typeof process !== 'undefined' && process.versions?.node;
    if (isTestEnv) {
      const dataApi = getData();
      const demo = Engine.createDemoSession(dataApi);
      state.myTeam = demo.myTeam;
      state.enemyTeam = demo.enemyTeam;
      state.demoSession = demo;
      const leadEnemy = state.enemyTeam[0];
      if (leadEnemy && leadEnemy.maxHp > 0) {
        leadEnemy.estimator.narrowByMaxHp(leadEnemy.maxHp);
      }
    } else {
      state.myTeam = [];
      state.enemyTeam = [];
    }
    state.demoStepIndex = 0;
    state.activeMySlot = 0;
    state.activeEnemySlot = 0;
    state.currentRound = 1;
    state.outcome = 'unknown';
    state.recordId = '';
    state.startedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    state.myAreaBuffs = [];
    state.enemyAreaBuffs = [];
    state.battleLogs = [];
    state.initialized = true;
  }

  const ENEMY_SKILL_CONFIG_KEY = 'rk_ba_enemy_skill_configs';

  function getEvolutionFamilyIds(dataApi, monsterId) {
    const id = Number(monsterId);
    if (!id) return [];
    const all = dataApi?.getMonsters?.() || [];
    if (!all.length) return [id];
    const byId = new Map(all.map(m => [Number(m.id), m]));
    const visited = new Set([id]);
    const queue = [id];
    while (queue.length) {
      const curId = queue.shift();
      const cur = byId.get(curId);
      if (cur) {
        const neighbors = [
          cur.evolves_from_id,
          cur.leader_of_id,
          cur.main_form_id,
          ...(Array.isArray(cur.evolution_members) ? cur.evolution_members : [])
        ];
        for (const nid of neighbors) {
          const num = Number(nid);
          if (num > 0 && !visited.has(num)) {
            visited.add(num);
            queue.push(num);
          }
        }
      }
      for (const other of all) {
        const oid = Number(other.id);
        if (oid > 0 && !visited.has(oid)) {
          if (Number(other.evolves_from_id) === curId || Number(other.leader_of_id) === curId || Number(other.main_form_id) === curId) {
            visited.add(oid);
            queue.push(oid);
          }
        }
      }
    }
    return [...visited].sort((a, b) => a - b);
  }

  function getEvolutionFamilyKey(dataApi, monsterId) {
    const ids = getEvolutionFamilyIds(dataApi, monsterId);
    return ids.length ? `chain:${ids[0]}` : String(monsterId || '');
  }

  function loadRememberedEnemySkillNames(monsterId) {
    if (!monsterId) return [];
    try {
      const raw = env.localStorage?.getItem?.(ENEMY_SKILL_CONFIG_KEY);
      if (!raw) return [];
      const map = JSON.parse(raw);
      const dataApi = getData();
      const familyKey = getEvolutionFamilyKey(dataApi, monsterId);
      if (Array.isArray(map?.[familyKey])) {
        return map[familyKey].filter(Boolean);
      }
      const familyIds = getEvolutionFamilyIds(dataApi, monsterId);
      for (const fid of familyIds) {
        if (Array.isArray(map?.[fid])) {
          return map[fid].filter(Boolean);
        }
      }
      return [];
    } catch (_) {
      return [];
    }
  }

  function saveRememberedEnemySkillNames(monsterId, skillNames) {
    if (!monsterId) return;
    try {
      const raw = env.localStorage?.getItem?.(ENEMY_SKILL_CONFIG_KEY);
      const map = raw ? JSON.parse(raw) : {};
      const dataApi = getData();
      const familyKey = getEvolutionFamilyKey(dataApi, monsterId);
      map[familyKey] = Array.isArray(skillNames) ? skillNames.filter(Boolean) : [];
      env.localStorage?.setItem?.(ENEMY_SKILL_CONFIG_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  function buildConfiguredSkillObjects(dataApi, monsterId) {
    const names = loadRememberedEnemySkillNames(monsterId);
    if (!names.length || !dataApi) return [];
    const allMoves = dataApi.getMoves?.() || [];
    const moveByName = new Map(allMoves.map(m => [dataApi.getMoveName?.(m) || m.localized?.zh?.name || m.name, m]));
    return names
      .map(nm => moveByName.get(nm))
      .filter(Boolean)
      .map(mv => Engine.normalizeSkillDescriptor(dataApi, mv))
      .filter(Boolean);
  }

  function openEnemySkillConfigModal(enPet) {
    const dataApi = getData();
    const uiApi = getUI();
    if (!enPet || !dataApi || !uiApi || !env.document) return;
    const m = dataApi.getMonsterById?.(enPet.monsterId);
    if (!m) return;

    const name = dataApi.getMonsterDisplayName?.(m) || enPet.name;
    const mainType = m.main_type ? m.main_type.name : '';
    const subType = m.sub_type ? m.sub_type.name : '';
    let wikiData = dataApi.getResolvedWikiData?.(m);
    const imageWikiData = dataApi.getWikiData?.(name);
    let skills = (wikiData && wikiData.skills) ? wikiData.skills : [];
    // If current form is devolved/moefied and has empty learnset, borrow from highest-stage member in the evolution family
    if (!skills.length) {
      const famIds = getEvolutionFamilyIds(dataApi, m.id);
      for (const fid of [...famIds].reverse()) {
        const fm = dataApi.getMonsterById?.(fid);
        const fw = fm && dataApi.getResolvedWikiData?.(fm);
        if (fw?.skills?.length) {
          skills = fw.skills;
          break;
        }
      }
    }
    if (!skills.length) {
      uiApi.showAlert?.('该精灵暂无技能数据');
      return;
    }

    const imgUrl = (imageWikiData && imageWikiData.image) ? imageWikiData.image : (m.image ? `assets/monster/images/${m.image}` : '');
    const effective = dataApi.getEffectiveStats?.(m) || 0;
    const allMonsters = dataApi.getMonsters?.() || [];
    const effectiveRank = allMonsters
      .map(mm => ({ id: mm.id, e: dataApi.getEffectiveStats?.(mm) || 0 }))
      .sort((a, b) => b.e - a.e)
      .findIndex(mm => mm.id === m.id) + 1;
    const { name: traitName, desc: traitDesc } = dataApi.getTraitInfo ? dataApi.getTraitInfo(m) : { name: enPet.traitName, desc: enPet.traitDesc };

    const STAT_COLORS = {
      '生命': '#ef4444', '物攻': '#f97316', '魔攻': '#a855f7',
      '物防': '#3b82f6', '魔防': '#6366f1', '速度': '#eab308'
    };
    const STAT_ICON_MAP = {
      '生命': 'assets/icons/move/图标 图鉴 生命.png',
      '物攻': 'assets/icons/move-sub/physical-attack.png',
      '魔攻': 'assets/icons/move/图标 图鉴 魔攻.png',
      '物防': 'assets/icons/move/图标 图鉴 物防.png',
      '魔防': 'assets/icons/move/图标 图鉴 魔防.png',
      '速度': 'assets/icons/move/图标 图鉴 速度.png'
    };
    const statList = [
      { label: '生命', value: m.base_hp || 0, color: STAT_COLORS['生命'] },
      { label: '物攻', value: m.base_phy_atk || 0, color: STAT_COLORS['物攻'] },
      { label: '魔攻', value: m.base_mag_atk || 0, color: STAT_COLORS['魔攻'] },
      { label: '物防', value: m.base_phy_def || 0, color: STAT_COLORS['物防'] },
      { label: '魔防', value: m.base_mag_def || 0, color: STAT_COLORS['魔防'] },
      { label: '速度', value: m.base_spd || 0, color: STAT_COLORS['速度'] }
    ];
    const statBarsHtml = statList.map(s => {
      const pct = Math.min(100, (s.value / 200) * 100);
      const icon = STAT_ICON_MAP[s.label] || '';
      return `<div class="detail-stat-bar">
        <div class="detail-stat-left">
          ${icon ? `<img src="${icon}" class="detail-stat-icon" alt="${s.label}">` : ''}
          <span class="detail-stat-label">${s.label}</span>
        </div>
        <div class="detail-stat-track"><div class="detail-stat-fill" style="width:${pct}%;background:${s.color};"></div></div>
        <span class="detail-stat-val">${s.value}</span>
      </div>`;
    }).join('');

    const allTypes = dataApi.getTypes?.() || [];
    const defTypes = [mainType, subType].filter(Boolean).map(n => allTypes.find(x => x.name === n)).filter(Boolean);
    const mults = {};
    defTypes.forEach(t => {
      (t.vulnerable_to || []).forEach(v => { mults[v] = (mults[v] || 1) * 2; });
      (t.resistant_to || []).forEach(r => { mults[r] = (mults[r] || 1) * 0.5; });
    });
    const weak2 = [], weak3 = [], resist05 = [], resist025 = [];
    for (const [atk, mult] of Object.entries(mults)) {
      if (mult >= 3) weak3.push(atk);
      else if (mult >= 2) weak2.push(atk);
      else if (mult <= 0.25) resist025.push(atk);
      else if (mult <= 0.5) resist05.push(atk);
    }
    const defTypeIconHtml = t => dataApi.typeBadgeHtml ? dataApi.typeBadgeHtml(t) : escapeHtml(t);

    const allMoves = dataApi.getMoves?.() || [];
    let selectedNames = loadRememberedEnemySkillNames(m.id);
    const skillsHtml = uiApi.SkillPicker.renderSkillList(skills, allMoves, {
      equippedSkills: selectedNames,
      monsterId: m.id
    });
    const filterBarHtml = uiApi.SkillPicker.renderFilterBar(skills);

    let modal = env.document.getElementById('team-skill-picker-modal');
    if (modal) { uiApi.destroyWithin?.(modal); modal.remove(); }
    modal = env.document.createElement('div');
    modal.id = 'team-skill-picker-modal';
    modal.dataset.petId = m.id;
    modal.className = 'team-skill-picker-modal';
    modal.innerHTML = `
      <div class="team-skill-picker-overlay"></div>
      <div class="team-skill-picker-content">
        <div class="team-skill-picker-header">
          <h3>选择技能 — ${escapeHtml(name)}</h3>
          <button class="team-skill-picker-close" id="team-skill-picker-close">×</button>
        </div>
        <div class="team-skill-picker-tips">点击技能加入/移除敌方技能槽（所选配置将跨对局记忆）</div>
        <div class="team-skill-picker-body hide-scrollbar">
          <div class="detail-layout">
            <div class="detail-col-1">
              <div class="detail-name">${escapeHtml(name)}</div>
              <div class="detail-types">
                ${mainType ? dataApi.typeBadgeHtml(mainType) : ''}
                ${subType ? dataApi.typeBadgeHtml(subType) : ''}
              </div>
              ${imgUrl ? `<img src="${escapeHtml(imgUrl)}" class="detail-pet-img" alt="${escapeHtml(name)}" loading="lazy">` : ''}
            </div>
            <div class="detail-col-2">
              <div class="detail-stats-panel">
                <div class="detail-stats-header">
                  <div class="detail-stats-title-wrap">
                    <img src="assets/icons/move/图标 图鉴 有效种族值.png" class="detail-stats-title-icon" alt="有效种族值">
                    <span class="detail-stats-title">有效种族值</span>
                  </div>
                  <span class="detail-stats-total">${effective}<span class="detail-stats-rank">#${effectiveRank}/${allMonsters.length}</span></span>
                </div>
                <div class="detail-stats-body">${statBarsHtml}</div>
              </div>
              ${dataApi.buildTraitDetailHtml ? dataApi.buildTraitDetailHtml(traitName, traitDesc, m.id) : ''}
            </div>
            <div class="detail-col-3">
              <div class="detail-matchup">
                <div class="detail-section-title">防守属性克制</div>
                <div class="detail-matchup-row"><span class="detail-matchup-badge weak">2倍</span><div class="detail-matchup-types">${weak2.map(defTypeIconHtml).join('')}</div></div>
                <div class="detail-matchup-row"><span class="detail-matchup-badge weak3">3倍</span><div class="detail-matchup-types">${weak3.map(defTypeIconHtml).join('')}</div></div>
                <div class="detail-matchup-row"><span class="detail-matchup-badge resist">0.5倍</span><div class="detail-matchup-types">${resist05.map(defTypeIconHtml).join('')}</div></div>
                <div class="detail-matchup-row"><span class="detail-matchup-badge resist025">0.25倍</span><div class="detail-matchup-types">${resist025.map(defTypeIconHtml).join('')}</div></div>
              </div>
            </div>
          </div>
          <div class="detail-skills-fullwidth">
            ${filterBarHtml}
            ${skillsHtml}
          </div>
        </div>
        <div class="team-skill-picker-footer">
          <button class="btn btn-primary btn-sm" id="team-skill-picker-done">完成</button>
        </div>
      </div>`;
    env.document.body.appendChild(modal);
    modal.style.display = 'flex';

    const syncEquippedUI = () => {
      modal.querySelectorAll('.detail-skill-item').forEach(it => {
        const isEq = selectedNames.includes(it.dataset.skillName);
        it.classList.toggle('skill-equipped', isEq);
        const banned = it.dataset.skillBanned === 'true';
        it.classList.toggle('skill-disabled', banned);
      });
    };
    syncEquippedUI();

    let closed = false;
    const closeModal = () => {
      if (closed || !modal.isConnected) return;
      closed = true;
      disposeCtx?.();
      uiApi.destroyWithin?.(modal);
      modal.remove();
      renderView();
    };
    const disposeCtx = uiApi.bindModalContextMenu?.(modal, closeModal);
    modal.querySelector('.team-skill-picker-overlay')?.addEventListener('click', closeModal);
    modal.querySelector('#team-skill-picker-close')?.addEventListener('click', closeModal);
    modal.querySelector('#team-skill-picker-done')?.addEventListener('click', closeModal);

    uiApi.SkillPicker.bindFilterEvents(modal);

    modal.querySelectorAll('.detail-skill-item').forEach(item => {
      item.addEventListener('click', function () {
        if (this.classList.contains('skill-disabled')) return;
        const skName = this.dataset.skillName;
        const idx = selectedNames.indexOf(skName);
        if (idx >= 0) {
          selectedNames.splice(idx, 1);
        } else {
          selectedNames.push(skName);
        }
        saveRememberedEnemySkillNames(m.id, selectedNames);
        // Update all enemy pets in the same evolution family (including devolved/moefied or leader forms)
        const targetFamKey = getEvolutionFamilyKey(dataApi, m.id);
        state.enemyTeam.forEach(ep => {
          if (getEvolutionFamilyKey(dataApi, ep.monsterId) === targetFamKey) {
            ep.configuredSkills = buildConfiguredSkillObjects(dataApi, ep.monsterId);
          }
        });
        syncEquippedUI();
        renderView();
      });
    });
  }
  async function enrichEnemyPredictionsFromBattleRecords(enemyPet) {
    if (!enemyPet || !enemyPet.monsterId) return;
    const mid = enemyPet.monsterId;
    const dataApi = getData();
    if (state.statsCache.has(mid)) {
      applyStatsToEnemyPet(enemyPet, state.statsCache.get(mid), dataApi);
      if (containerRef) renderView();
      return;
    }
    try {
      const reqFn = getClient()?.request;
      const url = `/api/battles/stats?monsterId=${encodeURIComponent(mid)}`;
      const res = reqFn
        ? await reqFn(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
        : await (await env.fetch(url, { credentials: 'same-origin', cache: 'no-store' })).json();
      if (res && typeof res === 'object') {
        state.statsCache.set(mid, res);
        applyStatsToEnemyPet(enemyPet, res, dataApi);
        if (containerRef) renderView();
      }
    } catch (_) {
      // Fallback to candidate learnset already populated on enemyPet
    }
  }

  function applyStatsToEnemyPet(enemyPet, statsPayload, dataApi) {
    if (!enemyPet || !statsPayload || !dataApi) return;
    const allMoves = dataApi.getMoves?.() || [];
    const moveById = new Map(allMoves.map(m => [Number(m.id), m]));
    const moveByName = new Map(allMoves.map(m => [dataApi.getMoveName?.(m) || m.localized?.zh?.name, m]));

    const skillRates = [];
    // Check archetypes & enemy performance for skill usage rates
    for (const arch of statsPayload.enemyArchetypes || []) {
      for (const comp of arch.components || []) {
        if (Number(comp.monsterId) === enemyPet.monsterId && Array.isArray(comp.skills)) {
          for (const sk of comp.skills) {
            const mv = moveById.get(Number(sk.skillId)) || moveByName.get(sk.name);
            if (!mv) continue;
            const desc = Engine.normalizeSkillDescriptor(dataApi, mv);
            if (desc) {
              const rate = typeof sk.rate === 'number' ? Math.round(sk.rate * 100) : (sk.count ? Math.min(99, sk.count * 15) : 50);
              skillRates.push({ ...desc, usageRate: rate, fromBattleRecords: true });
            }
          }
        }
      }
    }
    if (skillRates.length > 0) {
      const seen = new Set();
      const merged = [];
      for (const item of [...skillRates, ...(enemyPet.predictedSkills || [])]) {
        if (item && !seen.has(item.name)) {
          seen.add(item.name);
          merged.push(item);
        }
      }
      enemyPet.predictedSkills = merged.slice(0, 6);
    }
  }

  /**
   * Load recent Battle Records list for quick replay import.
   */
  async function fetchRecentBattleRecords() {
    try {
      const reqFn = getClient()?.request;
      const url = '/api/battles/list?page=1&pageSize=12';
      const res = reqFn
        ? await reqFn(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
        : await (await env.fetch(url, { credentials: 'same-origin', cache: 'no-store' })).json();
      if (res && Array.isArray(res.records)) {
        state.recentRecords = res.records;
        // If no live active battle has been loaded yet, automatically load the most recent real battle record
        if ((!state.recordId || state.recordId.startsWith('assistant-')) && res.records.length > 0) {
          const latestId = res.records[0].id;
          if (latestId) {
            const detailUrl = `/api/battles/record?id=${encodeURIComponent(latestId)}`;
            const detailRes = reqFn
              ? await reqFn(detailUrl, { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
              : await (await env.fetch(detailUrl, { credentials: 'same-origin', cache: 'no-store' })).json();
            const rec = detailRes?.record || detailRes;
            if (rec && rec.sides && (!state.recordId || state.recordId.startsWith('assistant-'))) {
              loadBattleRecordIntoAssistant(rec, 'live');
              return;
            }
          }
        }
        if (containerRef) renderView();
      }
    } catch (_) {}
  }

  /**
   * Load a full BattleRecord (from Battle Records DB or Live Relay) into the Battle Assistant.
   */
  function loadBattleRecordIntoAssistant(record, modeLabel = 'replay') {
    if (!record || !record.sides) return;
    const dataApi = getData();
    stopDemoAuto();
    state.mode = modeLabel;
    state.recordId = record.id || `assistant-${Date.now()}`;
    state.startedAt = record.startedAt || new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    state.currentRound = Math.max(1, Number(record.rounds) || 1);
    state.outcome = record.outcome || 'unknown';
    state.myAreaBuffs = [];
    state.enemyAreaBuffs = [];
    state.battleLogs = [];

    const buildSideTeam = (sideKey) => {
      const rawPets = record.sides?.[sideKey]?.pets || [];
      const out = [];
      rawPets.slice(0, 6).forEach((p, idx) => {
        const monster = Engine.resolveMonster(dataApi, Number(p.monsterId) || p.name);
        const allMoves = dataApi?.getMoves?.() || [];
        const moveById = new Map(allMoves.map(m => [Number(m.id), m]));
        const rawSkillIds = Array.isArray(p.initialSkills)
          ? p.initialSkills
          : (Array.isArray(p.initialSkills?.skillIds) ? p.initialSkills.skillIds : []);
        const knownSkillObjs = rawSkillIds
          .map(sid => moveById.get(Number(sid)))
          .filter(Boolean)
          .map(mv => Engine.normalizeSkillDescriptor(dataApi, mv))
          .filter(Boolean);

        // Extract exact nature & IV from BattleRecord pet snapshot (if present)
        const statKeyMap = {
          hp: 'hp',
          attack: 'physicalAttack',
          magic_attack: 'magicalAttack',
          defense: 'physicalDefense',
          magic_defense: 'magicalDefense',
          speed: 'speed',
        };
        let detectedNatureId = 'neutral';
        let customNatureMult = null;
        let customIv = null;
        if (p.nature && typeof p.nature === 'object') {
          let plusStat = null;
          let minusStat = null;
          const mults = {};
          for (const [recKey, engKey] of Object.entries(statKeyMap)) {
            const cell = p.nature[recKey];
            const val = typeof cell === 'object' ? cell?.value : cell;
            if (val === 1) {
              plusStat = engKey;
              mults[engKey] = 1.1;
            } else if (val === 2) {
              minusStat = engKey;
              mults[engKey] = 0.9;
            } else if (val === 0) {
              mults[engKey] = 1.0;
            }
          }
          if (Object.keys(mults).length > 0) {
            customNatureMult = mults;
          }
          if (plusStat || minusStat) {
            const matchedNature = Engine.NATURE_LIST.find(n => n.plus === plusStat && n.minus === minusStat);
            if (matchedNature) detectedNatureId = matchedNature.id;
          }
        }
        if (p.iv && typeof p.iv === 'object') {
          const ivs = {};
          for (const [recKey, engKey] of Object.entries(statKeyMap)) {
            const cell = p.iv[recKey];
            const val = typeof cell === 'object' ? cell?.value : cell;
            if (Number.isInteger(val) && val >= 0) {
              ivs[engKey] = val > 0 ? 60 : 0;
            }
          }
          if (Object.keys(ivs).length > 0) {
            customIv = ivs;
          }
        }

        // If initialSkills is incomplete (< 4 skills) on our side, supplement from user's Team config or signature learnset (e.g. 488 落陨星兔 -> 二律背反)
        if (sideKey === 'me' && knownSkillObjs.length > 0 && knownSkillObjs.length < 4 && monster) {
          try {
            const rawTeam = env.localStorage?.getItem?.('rk_team_config');
            if (rawTeam) {
              const savedTeam = JSON.parse(rawTeam);
              for (const g of savedTeam?.groups || []) {
                const teamSkills = (g?.petSkills?.[monster.id] || []).filter(Boolean);
                for (const sName of teamSkills) {
                  if (knownSkillObjs.length >= 4) break;
                  if (knownSkillObjs.some(k => k.name === sName)) continue;
                  const mv = allMoves.find(m => (dataApi?.getMoveName?.(m) || m.localized?.zh?.name) === sName);
                  if (mv) {
                    const d = Engine.normalizeSkillDescriptor(dataApi, mv);
                    if (d) knownSkillObjs.push(d);
                  }
                }
              }
            }
          } catch (_) {}
          if (monster.id === 488 && knownSkillObjs.length < 4 && !knownSkillObjs.some(k => k.name === '二律背反')) {
            const erlv = moveById.get(449) || allMoves.find(m => (dataApi?.getMoveName?.(m) || m.localized?.zh?.name) === '二律背反');
            if (erlv) {
              const d = Engine.normalizeSkillDescriptor(dataApi, erlv);
              if (d) knownSkillObjs.push(d);
            }
          }
        }

        const tracked = Engine.createTrackedPet(dataApi, monster || { id: p.monsterId || 0, name: p.name || `精灵#${idx + 1}` }, {
          slot: idx,
          instanceId: String(p.instanceId ?? `${sideKey}-${idx + 1}`),
          side: sideKey,
          level: Number(p.level) || 60,
          natureId: detectedNatureId,
          customNatureMult,
          customIv,
          maxHp: Number(p.hpMax) || undefined,
          skills: knownSkillObjs.length ? knownSkillObjs : undefined,
        });
        tracked.rawNatureEvidence = p.nature || null;
        tracked.rawIvEvidence = p.iv || null;
        if (sideKey === 'enemy') {
          tracked.configuredSkills = buildConfiguredSkillObjects(dataApi, tracked.monsterId);
        }
        // Apply existing constraints from BattleRecord
        if (sideKey === 'enemy' && Array.isArray(p.constraints)) {
          for (const c of p.constraints) {
            if (c.kind === 'speedOrder' && Number.isFinite(c.knownStat)) {
              tracked.estimator.narrowSpeedByOrder(c.knownStat, !c.before, c.samePriority !== false);
            } else if (c.kind === 'damageReceived' && Number.isFinite(c.damage) && Number.isFinite(c.knownStat)) {
              const defKey = c.stat === 'magic_defense' ? 'magicalDefense' : 'physicalDefense';
              tracked.estimator.narrowDefenseByDamage(defKey, c.damage, c.knownStat, c.power || 60, c.effectiveness || 1, false, { attackerLevel: c.level || 60 });
            } else if (c.kind === 'damageDealt' && Number.isFinite(c.damage) && Number.isFinite(c.knownStat)) {
              const atkKey = c.stat === 'magic_attack' ? 'magicalAttack' : 'physicalAttack';
              tracked.estimator.narrowAttackByDamage(atkKey, c.damage, c.knownStat, c.power || 60, c.effectiveness || 1, false, { attackerLevel: c.level || 60 });
            }
          }
        }
        out.push(tracked);
      });
      return out;
    };

    const myBuilt = buildSideTeam('me');
    const enBuilt = buildSideTeam('enemy');
    if (myBuilt.length) state.myTeam = myBuilt;
    if (enBuilt.length) state.enemyTeam = enBuilt;
    state.activeMySlot = 0;
    state.activeEnemySlot = 0;

    const findPetByInstance = (side, instId) => {
      if (instId == null || instId === '') return null;
      const arr = side === 'me' ? state.myTeam : state.enemyTeam;
      const key = String(instId);
      return arr.find(p => String(p.instanceId) === key) || null;
    };

    // Set initial lead slots from record.sides.me.lead / enemy.lead
    const meLeadPet = findPetByInstance('me', record.sides?.me?.lead);
    if (meLeadPet) state.activeMySlot = meLeadPet.slot;
    const enLeadPet = findPetByInstance('enemy', record.sides?.enemy?.lead);
    if (enLeadPet) state.activeEnemySlot = enLeadPet.slot;

    // Pre-index skill cast events and countered actions so damage events can auto-infer enemy attack & defense
    const allMoves = dataApi?.getMoves?.() || [];
    const moveById = new Map(allMoves.map(m => [Number(m.id), m]));
    const narrowSeenHp = new Set();
    const skillEventById = new Map();
    const skillEventByActorSeq = new Map();
    const counteredActionIds = new Set();

    for (const ev of record.events || []) {
      if (ev.kind === 'skill' && ev.phase !== 'preview') {
        if (ev.id) skillEventById.set(ev.id, ev);
        if (ev.actor != null && ev.round != null && ev.seq != null) {
          skillEventByActorSeq.set(`${ev.round}:${ev.seq}:${ev.actor}`, ev);
        }
        if (ev.combat?.counteredActionId) {
          counteredActionIds.add(ev.combat.counteredActionId);
        }
      }
    }

    for (const ev of record.events || []) {
      const rnd = Number(ev.round) || 0;
      if (rnd > 0) state.currentRound = Math.max(state.currentRound, rnd);

      if (ev.kind === 'resource' && ev.actor) {
        const p = findPetByInstance(ev.side, ev.actor);
        if (p) {
          if (Number.isInteger(ev.hpMax) && ev.hpMax > 0) {
            p.maxHp = ev.hpMax;
            if (ev.side === 'enemy' && !narrowSeenHp.has(p.instanceId)) {
              narrowSeenHp.add(p.instanceId);
              p.estimator.narrowByMaxHp(ev.hpMax);
            }
          }
          if (Number.isInteger(ev.hpAfter)) {
            p.currentHp = Math.max(0, ev.hpAfter);
            p.alive = p.currentHp > 0;
          }
          if (Number.isInteger(ev.energyAfter)) {
            p.energy = Math.max(0, ev.energyAfter);
          }
          if (ev.stateActive === true) {
            if (ev.side === 'me') state.activeMySlot = p.slot;
            else if (ev.side === 'enemy') state.activeEnemySlot = p.slot;
          }
        }
      } else if (ev.kind === 'switch' && ev.actor) {
        const p = findPetByInstance(ev.side, ev.actor);
        if (p) {
          if (ev.side === 'me') state.activeMySlot = p.slot;
          else if (ev.side === 'enemy') state.activeEnemySlot = p.slot;
          addLog(`[R${Math.max(1, rnd)}] ${ev.side === 'me' ? '我方' : '敌方'} 换上 ${p.name}`, Math.max(1, rnd), {
            kind: 'switch',
            side: ev.side,
            actorInstanceId: p.instanceId,
          });
        }
      } else if (ev.kind === 'damage') {
        const actorPet = findPetByInstance(ev.side, ev.actor) || findPetByInstance('me', ev.actor) || findPetByInstance('enemy', ev.actor);
        const targetPet = findPetByInstance(ev.targetSide, ev.target) || findPetByInstance('enemy', ev.target) || findPetByInstance('me', ev.target);
        const dmg = Number.isInteger(ev.amount) ? ev.amount : (Number.isInteger(ev.damage) ? ev.damage : 0);

        // Auto-detect full HP from combat.fullHpBefore === true
        if (targetPet && ev.combat?.fullHpBefore === true && Number.isInteger(ev.combat?.hpBefore) && ev.combat.hpBefore > 0) {
          targetPet.maxHp = ev.combat.hpBefore;
          if (targetPet.side === 'enemy' && !narrowSeenHp.has(targetPet.instanceId)) {
            narrowSeenHp.add(targetPet.instanceId);
            targetPet.estimator.narrowByMaxHp(ev.combat.hpBefore);
          }
        }

        if (targetPet && Number.isInteger(ev.hpAfter)) {
          targetPet.currentHp = Math.max(0, ev.hpAfter);
          targetPet.alive = targetPet.currentHp > 0;
        }

        // Auto-infer enemy Attack / Defense from unclipped, uncountered single-hit damage
        if (dmg > 0 && actorPet && targetPet && Number.isInteger(ev.hpAfter) && ev.hpAfter > 0) {
          const actionId = ev.combat?.actionId || '';
          const castEv = (actionId && skillEventById.get(actionId)) || skillEventByActorSeq.get(`${ev.round}:${ev.seq}:${ev.actor}`) || null;
          const isCountered = !!(actionId && counteredActionIds.has(actionId));
          if (castEv && !isCountered) {
            const mv = moveById.get(Number(castEv.skillId));
            const skDesc = mv ? Engine.normalizeSkillDescriptor(dataApi, mv) : null;
            if (skDesc && (skDesc.category === 'physical' || skDesc.category === 'magical') && skDesc.power > 0 && ![10, 35, 70, 376].includes(skDesc.id)) {
              const isPhys = skDesc.category === 'physical';
              const eff = Engine.calcEffectiveness(dataApi, skDesc.elementZh, targetPet.typesZh);
              const stab = actorPet.typesZh.includes(skDesc.elementZh);
              if (actorPet.side === 'me' && targetPet.side === 'enemy') {
                const myAtk = isPhys ? actorPet.exactStats.physicalAttack : actorPet.exactStats.magicalAttack;
                targetPet.estimator.narrowDefenseByDamage(
                  isPhys ? 'physicalDefense' : 'magicalDefense',
                  dmg,
                  myAtk,
                  skDesc.power,
                  eff,
                  stab,
                  { attackerLevel: actorPet.level, hitCount: 1 }
                );
              } else if (actorPet.side === 'enemy' && targetPet.side === 'me') {
                const myDef = isPhys ? targetPet.exactStats.physicalDefense : targetPet.exactStats.magicalDefense;
                actorPet.estimator.narrowAttackByDamage(
                  isPhys ? 'physicalAttack' : 'magicalAttack',
                  dmg,
                  myDef,
                  skDesc.power,
                  eff,
                  stab,
                  { attackerLevel: actorPet.level, hitCount: 1 }
                );
              }
            }
          }
        }

        if (dmg > 0 && actorPet && targetPet) {
          addLog(`[R${Math.max(1, rnd)}] ${actorPet.side === 'me' ? '我方' : '敌方'} ${actorPet.name} 对 ${targetPet.name} 造成 ${dmg} 点伤害（剩余 HP ${targetPet.currentHp}/${targetPet.maxHp}）`, Math.max(1, rnd), {
            kind: 'damage',
            side: actorPet.side,
            actorInstanceId: actorPet.instanceId,
            targetSide: targetPet.side,
            targetInstanceId: targetPet.instanceId,
            damage: dmg,
          });
        }
      } else if (ev.kind === 'skill') {
        const actorPet = findPetByInstance(ev.side, ev.actor) || (ev.side === 'me' ? state.myTeam[state.activeMySlot] : state.enemyTeam[state.activeEnemySlot]);
        const targetPet = findPetByInstance(ev.targetSide, ev.target) || (ev.side === 'me' ? state.enemyTeam[state.activeEnemySlot] : state.myTeam[state.activeMySlot]);
        const mv = moveById.get(Number(ev.skillId));
        const skDesc = mv ? Engine.normalizeSkillDescriptor(dataApi, mv) : null;
        if (actorPet && skDesc) {
          if (!actorPet.skills.some(s => s.name === skDesc.name) && actorPet.skills.length < 4) {
            actorPet.skills.push(skDesc);
          }
        }
        if (actorPet && Number.isInteger(ev.energyAfter)) {
          actorPet.energy = ev.energyAfter;
        }
        if (targetPet && Number.isInteger(ev.hpAfter)) {
          targetPet.currentHp = Math.max(0, ev.hpAfter);
          targetPet.alive = targetPet.currentHp > 0;
        } else if (targetPet && Number.isInteger(ev.damage) && ev.damage > 0) {
          targetPet.currentHp = Math.max(0, targetPet.currentHp - ev.damage);
          targetPet.alive = targetPet.currentHp > 0;
        }
        // Narrow enemy defense or attack if damaging skill
        if (skDesc && Number.isInteger(ev.damage) && ev.damage > 0 && actorPet && targetPet && (skDesc.category === 'physical' || skDesc.category === 'magical')) {
          const isPhys = skDesc.category === 'physical';
          let eff = 1;
          if (dataApi?.getTypeEn && dataApi?.getEffectiveness) {
            const atkEn = dataApi.getTypeEn(skDesc.elementZh) || skDesc.elementZh;
            const d1 = targetPet.typesZh[0] ? dataApi.getTypeEn(targetPet.typesZh[0]) : null;
            const d2 = targetPet.typesZh[1] ? dataApi.getTypeEn(targetPet.typesZh[1]) : null;
            eff = dataApi.getEffectiveness(atkEn, d1, d2);
          }
          const stab = actorPet.typesZh.includes(skDesc.elementZh);
          if (ev.side === 'me' && targetPet.side === 'enemy') {
            const myAtk = isPhys ? actorPet.exactStats.physicalAttack : actorPet.exactStats.magicalAttack;
            targetPet.estimator.narrowDefenseByDamage(isPhys ? 'physicalDefense' : 'magicalDefense', ev.damage, myAtk, skDesc.power || 60, eff, stab, { attackerLevel: actorPet.level });
          } else if (ev.side === 'enemy' && actorPet.side === 'enemy') {
            const myDef = isPhys ? targetPet.exactStats.physicalDefense : targetPet.exactStats.magicalDefense;
            actorPet.estimator.narrowAttackByDamage(isPhys ? 'physicalAttack' : 'magicalAttack', ev.damage, myDef, skDesc.power || 60, eff, stab, { attackerLevel: actorPet.level });
          }
        }
        if (actorPet && skDesc) {
          addLog(`[R${rnd}] ${ev.side === 'me' ? '我方' : '敌方'} ${actorPet.name} 释放【${skDesc.name}】${ev.damage ? `，造成 ${ev.damage} 点伤害` : ''}`, rnd, {
            kind: 'skill',
            side: ev.side,
            actorInstanceId: actorPet.instanceId,
            targetSide: targetPet?.side || 'unknown',
            targetInstanceId: targetPet?.instanceId || '',
            skillId: skDesc.id,
            damage: ev.damage,
            hpAfter: ev.hpAfter,
            energyAfter: ev.energyAfter,
          });
        }
      }
    }

    const activeEn = state.enemyTeam[state.activeEnemySlot];
    if (activeEn) void enrichEnemyPredictionsFromBattleRecords(activeEn);
    setFeedback(`已载入战报 ${record.id}（共 ${state.currentRound} 回合），敌方暴露技能与性格约束已同步。`, 'success');
    if (containerRef) renderView();
  }

  /**
   * Step forward one turn in 6v6 Demo mode.
   */
  function stepDemoTurn() {
    const dataApi = getData();
    if (!state.demoSession) {
      state.demoSession = Engine.createDemoSession(dataApi);
      state.demoStepIndex = 0;
    }
    if (state.demoStepIndex === 0) {
      // Reset teams to clean demo start
      const fresh = Engine.createDemoSession(dataApi);
      state.myTeam = fresh.myTeam;
      state.enemyTeam = fresh.enemyTeam;
      state.demoSession = fresh;
      state.activeMySlot = 0;
      state.activeEnemySlot = 0;
      state.myAreaBuffs = [];
      state.enemyAreaBuffs = [];
      state.battleLogs = [];
      if (state.enemyTeam[0]) {
        state.enemyTeam[0].estimator.narrowByMaxHp(state.enemyTeam[0].maxHp);
      }
    }
    const steps = state.demoSession.steps || [];
    if (state.demoStepIndex >= steps.length) {
      stopDemoAuto();
      setFeedback('6v6 演示对局已全部播放完毕！可点击“重置演示”重新开始，或点击“保存至对战记录”入库。', 'success');
      if (containerRef) renderView();
      return;
    }

    state.mode = 'demo';
    const step = steps[state.demoStepIndex++];
    state.currentRound = step.round;
    state.activeMySlot = step.activeMySlot;
    state.activeEnemySlot = step.activeEnemySlot;

    const me = state.myTeam[state.activeMySlot];
    const en = state.enemyTeam[state.activeEnemySlot];
    if (en && en.estimator.observations.length === 0) {
      en.estimator.narrowByMaxHp(en.maxHp);
    }

    for (let i = 0; i < step.events.length; i++) {
      const ev = step.events[i];
      const att = ev.actorSide === 'me' ? me : en;
      const tgt = ev.actorSide === 'me' ? en : me;
      if (!att || !tgt) continue;

      if (i === 0 && me && en) {
        // First action of the turn -> speed order narrowing!
        en.estimator.narrowSpeedByOrder(me.exactStats.speed, ev.myFirst, true);
      }

      // Expose enemy skill if cast by enemy
      if (ev.actorSide === 'enemy' && ev.skill) {
        if (!en.skills.some(s => s.name === ev.skill.name) && en.skills.length < 4) {
          en.skills.push(ev.skill);
        }
      }

      att.energy = ev.energyAfter;
      tgt.currentHp = ev.hpAfter;
      tgt.alive = tgt.currentHp > 0;

      const isPhys = ev.skill.category === 'physical';
      if (ev.actorSide === 'me') {
        const myAtk = isPhys ? me.exactStats.physicalAttack : me.exactStats.magicalAttack;
        en.estimator.narrowDefenseByDamage(
          isPhys ? 'physicalDefense' : 'magicalDefense',
          ev.damage,
          myAtk,
          ev.skill.power || 60,
          ev.eff,
          ev.stab,
          { attackerLevel: me.level, hitCount: ev.skill.hitCount || 1 }
        );
      } else {
        const myDef = isPhys ? me.exactStats.physicalDefense : me.exactStats.magicalDefense;
        en.estimator.narrowAttackByDamage(
          isPhys ? 'physicalAttack' : 'magicalAttack',
          ev.damage,
          myDef,
          ev.skill.power || 60,
          ev.eff,
          ev.stab,
          { attackerLevel: en.level, hitCount: ev.skill.hitCount || 1 }
        );
      }

      addLog(
        `[R${step.round}] ${ev.actorSide === 'me' ? '我方' : '敌方'} ${att.name} 使用【${ev.skill.name}】造成 ${ev.damage} 伤害（${tgt.name} 剩余 HP ${ev.hpAfter}/${tgt.maxHp}）${ev.defeated ? ' · 击败！' : ''}`,
        step.round,
        {
          kind: 'skill',
          side: ev.actorSide,
          actorInstanceId: att.instanceId,
          targetSide: ev.targetSide,
          targetInstanceId: tgt.instanceId,
          skillId: ev.skill.id,
          damage: ev.damage,
          hpAfter: ev.hpAfter,
          energyAfter: ev.energyAfter,
        }
      );
    }

    if (step.nextMySlot !== step.activeMySlot && step.nextMySlot < state.myTeam.length) {
      state.activeMySlot = step.nextMySlot;
      const nextMe = state.myTeam[state.activeMySlot];
      if (nextMe) {
        nextMe.buffs = nextMe.buffs.filter(b => b.scope === 'persist');
        addLog(`[R${step.round}] 我方换上 ${nextMe.name}`, step.round, { kind: 'switch', side: 'me', actorInstanceId: nextMe.instanceId, reason: 'death' });
      }
    }
    if (step.nextEnemySlot !== step.activeEnemySlot && step.nextEnemySlot < state.enemyTeam.length) {
      state.activeEnemySlot = step.nextEnemySlot;
      const nextEn = state.enemyTeam[state.activeEnemySlot];
      if (nextEn) {
        nextEn.buffs = nextEn.buffs.filter(b => b.scope === 'persist');
        nextEn.estimator.narrowByMaxHp(nextEn.maxHp);
        void enrichEnemyPredictionsFromBattleRecords(nextEn);
        addLog(`[R${step.round}] 敌方换上 ${nextEn.name}（实测生命 ${nextEn.maxHp}）`, step.round, { kind: 'switch', side: 'enemy', actorInstanceId: nextEn.instanceId, reason: 'death' });
      }
    }

    if (step.finished) {
      state.outcome = step.outcome === 'win' ? 'win' : 'loss';
      stopDemoAuto();
      setFeedback(`演示对局结束（结果：${state.outcome === 'win' ? '我方获胜' : '我方惜败'}）！可点击“保存至对战记录”将本局精灵、技能与反推性格写入战报库。`, 'success');
    } else {
      const remNatures = state.enemyTeam[state.activeEnemySlot]?.estimator.summary(state.assumePvp60).natureCount ?? 31;
      setFeedback(`演示第 ${step.round} 回合已执行：当前敌方【${state.enemyTeam[state.activeEnemySlot]?.name}】候选性格已收窄至 ${remNatures} 种。`, 'info');
    }

    if (containerRef) renderView();
  }

  function stopDemoAuto() {
    if (state.demoAutoTimer) {
      env.clearInterval(state.demoAutoTimer);
      state.demoAutoTimer = null;
    }
  }

  function toggleDemoAuto() {
    if (state.demoAutoTimer) {
      stopDemoAuto();
      if (containerRef) renderView();
      return;
    }
    stepDemoTurn();
    state.demoAutoTimer = env.setInterval(() => {
      const steps = state.demoSession?.steps || [];
      if (state.demoStepIndex >= steps.length) {
        stopDemoAuto();
        if (containerRef) renderView();
        return;
      }
      stepDemoTurn();
    }, 1100);
    if (containerRef) renderView();
  }

  function resetDemo() {
    stopDemoAuto();
    state.initialized = false;
    state.demoStepIndex = 0;
    ensureInitialized();
    setFeedback('已重置 6v6 对局状态与性格反推器。', 'info');
    if (containerRef) renderView();
  }

  /**
   * Toggle Live Relay polling (/api/battles/live-snapshot).
   */
  function stopLivePolling() {
    if (state.liveTimer) {
      env.clearInterval(state.liveTimer);
      state.liveTimer = null;
    }
  }

  async function ensureRkppRelayStarted() {
    try {
      const stRes = await env.fetch('/api/rkpp/status', { credentials: 'same-origin', cache: 'no-store' });
      if (!stRes.ok) return;
      const st = await stRes.json();
      if (st && st.relayState !== 'running' && st.sessionToken) {
        await env.fetch('/api/rkpp/start', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-RKPP-Session-Token': st.sessionToken,
          },
          body: '{}',
        });
      }
    } catch (_) {}
  }

  async function pollLiveSnapshotOnce() {
    try {
      const res = await env.fetch('/api/battles/live-snapshot', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return;
      const body = await res.json();
      if (body && body.activeBattle) {
        const ab = body.activeBattle;
        const meCfgSig = JSON.stringify((ab.sides?.me?.pets || []).map(p => [p.iv, p.nature, p.initialSkills]));
        const fp = `${ab.id}:${ab.rounds || 0}:${(ab.events || []).length}:${ab.outcome || ''}:${meCfgSig}`;
        if (state._lastLiveFingerprint !== fp) {
          state._lastLiveFingerprint = fp;
          loadBattleRecordIntoAssistant(ab, 'live');
        }
      } else if (body && body.relay) {
        if (body.relay.state !== 'running') {
          await ensureRkppRelayStarted();
        }
      }
    } catch (_) {}
  }

  function startAlwaysOnLiveSync() {
    stopDemoAuto();
    state.mode = 'live';
    void pollLiveSnapshotOnce();
    if (!state.liveTimer) {
      state.liveTimer = env.setInterval(() => {
        void pollLiveSnapshotOnce();
      }, 1500);
    }
  }

  /**
   * Load player's saved team from TeamPage / UserConfig (rk_teams).
   */
  function loadMySavedTeam() {
    const dataApi = getData();
    let teams = null;
    try {
      const raw = getUserConfig()?.get?.('rk_teams') ?? env.localStorage?.getItem?.('rk_teams');
      teams = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (_) {}

    if (!Array.isArray(teams) || !teams.length) {
      setFeedback('未在「组队系统」中找到已保存的编队，请先在「组队系统」配置队伍或直接在下方点击更换精灵。', 'error');
      if (containerRef) renderView();
      return;
    }
    const firstTeam = teams.find(t => Array.isArray(t?.members) && t.members.some(m => m && m.petId)) || teams[0];
    if (!firstTeam || !Array.isArray(firstTeam.members)) {
      setFeedback('编队格式为空，无法载入。', 'error');
      if (containerRef) renderView();
      return;
    }
    const newMyTeam = [];
    firstTeam.members.slice(0, 6).forEach((mem, idx) => {
      const m = Engine.resolveMonster(dataApi, Number(mem?.petId || mem?.id));
      if (!m) return;
      const allMoves = dataApi?.getMoves?.() || [];
      const moveByName = new Map(allMoves.map(mv => [dataApi.getMoveName?.(mv) || mv.localized?.zh?.name, mv]));
      const skills = (mem.moves || mem.skills || [])
        .map(name => typeof name === 'string' ? moveByName.get(name) : name)
        .filter(Boolean)
        .map(mv => Engine.normalizeSkillDescriptor(dataApi, mv))
        .filter(Boolean);
      newMyTeam.push(Engine.createTrackedPet(dataApi, m, {
        slot: idx,
        side: 'me',
        natureId: mem.nature || 'neutral',
        ivPoints: 60,
        skills: skills.length ? skills : undefined,
      }));
    });
    if (!newMyTeam.length) {
      setFeedback('所选编队中没有有效精灵。', 'error');
      if (containerRef) renderView();
      return;
    }
    while (newMyTeam.length < 6 && state.myTeam[newMyTeam.length]) {
      const fallback = state.myTeam[newMyTeam.length];
      fallback.slot = newMyTeam.length;
      newMyTeam.push(fallback);
    }
    state.myTeam = newMyTeam;
    state.activeMySlot = 0;
    setFeedback(`已从「组队系统」载入编队【${firstTeam.name || '默认队伍'}】！`, 'success');
    if (containerRef) renderView();
  }

  /**
   * Save current Battle Assistant state directly into Battle Records (/api/battles/import)!
   */
  async function saveToBattleRecords() {
    const rec = Engine.buildBattleRecordFromState(state);
    try {
      const reqFn = getClient()?.request;
      const opts = {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(rec),
      };
      const result = reqFn
        ? await reqFn('/api/battles/import', opts)
        : await (await env.fetch('/api/battles/import', opts)).json();
      if (result && (result.imported >= 0 || result.duplicates >= 0)) {
        setFeedback(`已成功将当前对局（ID: ${rec.id}）及反推的敌方技能/性格/个体约束写入「对战记录」数据库！`, 'success');
        void fetchRecentBattleRecords();
      } else {
        setFeedback('保存完成，但返回状态未确认。', 'info');
      }
    } catch (err) {
      setFeedback('保存至对战记录失败：' + (err?.message || String(err)), 'error');
    }
    if (containerRef) renderView();
  }

  /**
   * Hand off current active My Pet (attacker) and Enemy Pet (defender) to Damage Calculator (#/damage)
   * without opening the temporary battle snapshot overlay card.
   */
  function openInDamageCalculator() {
    const myPet = state.myTeam[state.activeMySlot] || state.myTeam[0];
    const enPet = state.enemyTeam[state.activeEnemySlot] || state.enemyTeam[0];
    try {
      const dmgPage = typeof DamagePage !== 'undefined' ? DamagePage : env.DamagePage;
      if (dmgPage && typeof dmgPage.setMatchupPets === 'function') {
        dmgPage.setMatchupPets(myPet?.monsterId, enPet?.monsterId);
      }
      env.location.hash = '/damage';
    } catch (err) {
      setFeedback('带入伤害计算器失败：' + (err?.message || String(err)), 'error');
      if (containerRef) renderView();
    }
  }

  function renderPetBenchHtml(team, activeSlot, side) {
    return team.map((pet, idx) => {
      const pct = pet.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((pet.currentHp / pet.maxHp) * 100))) : 0;
      const fillCls = pct <= 25 ? 'is-danger' : pct <= 55 ? 'is-warn' : '';
      const activeCls = idx === activeSlot ? 'is-active' : '';
      const deadCls = pet.currentHp <= 0 ? 'is-dead' : '';
      return `<button type="button" class="ba-roster-slot ${activeCls} ${deadCls}" data-switch-side="${side}" data-switch-slot="${idx}" title="点击切换 ${escapeHtml(pet.name)} 上场 (HP: ${pet.currentHp}/${pet.maxHp})">
        <img class="ba-roster-avatar" src="${escapeHtml(pet.image)}" alt="${escapeHtml(pet.name)}" onerror="this.style.visibility='hidden'">
        <span class="ba-roster-name">${escapeHtml(pet.name)}</span>
        <div class="ba-roster-hp-mini"><div class="ba-roster-hp-fill ${fillCls}" style="width:${pct}%"></div></div>
      </button>`;
    }).join('');
  }

  function renderTypeBadges(dataApi, typesZh) {
    if (!dataApi || typeof dataApi.typeBadgeHtml !== 'function') {
      return (typesZh || []).map(t => `<span class="ba-side-tag">${escapeHtml(t)}</span>`).join('');
    }
    return (typesZh || []).map(zh => {
      const zhStr = typeof zh === 'object' ? (zh?.localized?.zh || zh?.name || '普通') : String(zh || '普通');
      const en = typeof dataApi.getTypeEn === 'function' ? dataApi.getTypeEn(zhStr) : zhStr;
      return dataApi.typeBadgeHtml(typeof en === 'string' ? en : zhStr);
    }).join(' ');
  }

  function renderBuffBarHtml(pet, areaBuffs, side) {
    const all = [
      ...(areaBuffs || []).map(b => ({ ...b, isArea: true })),
      ...(pet?.buffs || []).map(b => ({ ...b, isArea: false })),
    ];
    const chips = all.map(b => {
      const scopeLabel = b.scope === 'area' ? '场地' : b.scope === 'persist' ? '持久' : '临时';
      return `<span class="ba-buff-chip" data-scope="${escapeHtml(b.scope)}" data-remove-buff="${b.id}" data-buff-side="${side}" title="${escapeHtml(b.desc || '')}（点击移除）">[${scopeLabel}] ${escapeHtml(b.name)} ×</span>`;
    }).join('');

    const options = Engine.PRESET_BUFFS.map(b =>
      `<option value="${b.id}">+ ${escapeHtml(b.name)} (${b.scope === 'area' ? '场地' : b.scope === 'persist' ? '持久' : '换宠清'})</option>`
    ).join('');

    return `<div class="ba-buff-bar">
      ${chips || '<span style="font-size:11px;color:var(--text-muted);">当前无挂载状态/场地印记</span>'}
      <select class="ba-select" data-add-buff-side="${side}" aria-label="添加状态或场地印记">
        <option value="">+ 添加状态 / 场地印记...</option>
        ${options}
      </select>
    </div>`;
  }

  const STAT_GRID_ORDER = [
    { key: 'hp', recKey: 'hp', label: '生命' },
    { key: 'physicalDefense', recKey: 'defense', label: '物防' },
    { key: 'physicalAttack', recKey: 'attack', label: '物攻' },
    { key: 'magicalDefense', recKey: 'magic_defense', label: '魔防' },
    { key: 'magicalAttack', recKey: 'magic_attack', label: '魔攻' },
    { key: 'speed', recKey: 'speed', label: '速度' },
  ];

  function renderStatBoxGridHtml(pet, side, enSummary = null) {
    if (!pet) return '';
    const natureDef = Engine.NATURE_LIST.find(n => n.id === pet.natureId) || null;
    const itemsHtml = STAT_GRID_ORDER.map(({ key, recKey, label }) => {
      if (side === 'me') {
        const val = pet.exactStats?.[key] ?? 0;
        const mult = pet.customNatureMult?.[key] ?? (natureDef?.plus === key ? 1.1 : natureDef?.minus === key ? 0.9 : 1.0);
        const natKnown = pet.customNatureMult ? Object.hasOwn(pet.customNatureMult, key) : true;
        let natCls = 'nature-btn';
        let natText = '性格';
        if (!natKnown) {
          natCls = 'nature-btn is-unknown';
        } else if (mult > 1.01) {
          natCls = 'nature-btn active-positive';
          natText = '性格+';
        } else if (mult < 0.99) {
          natCls = 'nature-btn active-negative';
          natText = '性格-';
        }
        const ivVal = pet.customIv ? pet.customIv[key] : pet.ivPoints;
        const ivKnown = pet.customIv ? Object.hasOwn(pet.customIv, key) : (ivVal != null);
        let ivCls = 'iv-btn';
        if (!ivKnown) {
          ivCls = 'iv-btn is-unknown';
        } else if (ivVal > 0) {
          ivCls = 'iv-btn active';
        }
        return `<div class="final-stat-item">
          <span class="stat-label">${label}:</span>
          <span class="stat-value">${val}</span>
          <button type="button" class="${natCls}" data-ba-stat-side="me" data-ba-stat-kind="nature" data-ba-stat-key="${key}">${natText}</button>
          <button type="button" class="${ivCls}" data-ba-stat-side="me" data-ba-stat-kind="iv" data-ba-stat-key="${key}">个体</button>
        </div>`;
      } else {
        // Enemy side: determine known vs unknown from raw evidence + NatureEstimator feasible sets
        const [lo, hi] = enSummary?.ranges?.[key] || [pet.exactStats?.[key] ?? 0, pet.exactStats?.[key] ?? 0];
        const valText = lo === hi ? String(lo) : `${lo}~${hi}`;

        // Check nature certainty for this stat
        const rawNatCell = pet.rawNatureEvidence?.[recKey];
        let natSign = null; // 1 = plus, 2 = minus, 0 = neutral, null = unknown
        if (rawNatCell && (rawNatCell.certainty === 'direct' || rawNatCell.certainty === 'unique') && Number.isInteger(rawNatCell.value)) {
          natSign = rawNatCell.value;
        } else if (pet.estimator) {
          const candSet = pet.estimator.pvp60Natures?.size > 0 ? pet.estimator.pvp60Natures : pet.estimator.possibleNatures;
          if (candSet && candSet.size > 0 && candSet.size < 31) {
            const signs = new Set();
            for (const nid of candSet) {
              if (pet.estimator.feasible?.[key]?.[nid]?.size > 0) {
                const nDef = Engine.NATURE_LIST.find(n => n.id === nid);
                signs.add(nDef?.plus === key ? 1 : nDef?.minus === key ? 2 : 0);
              }
            }
            if (signs.size === 1) {
              natSign = [...signs][0];
            }
          }
        }
        let natCls = 'nature-btn is-unknown';
        let natText = '性格';
        if (natSign === 1) {
          natCls = 'nature-btn active-positive';
          natText = '性格+';
        } else if (natSign === 2) {
          natCls = 'nature-btn active-negative';
          natText = '性格-';
        } else if (natSign === 0) {
          natCls = 'nature-btn';
          natText = '性格';
        }

        // Check IV certainty for this stat
        const rawIvCell = pet.rawIvEvidence?.[recKey];
        let ivState = null; // true = has IV, false = no IV, null = unknown
        if (rawIvCell && (rawIvCell.certainty === 'direct' || rawIvCell.certainty === 'unique') && Number.isInteger(rawIvCell.value)) {
          ivState = rawIvCell.value > 0;
        } else if (pet.estimator) {
          let hasZero = false;
          let hasPos = false;
          for (const nid of pet.estimator.possibleNatures || []) {
            const ivSet = pet.estimator.feasible?.[key]?.[nid];
            if (!ivSet) continue;
            if (ivSet.has(0)) hasZero = true;
            if (ivSet.has(60) || [...ivSet].some(v => v > 0)) hasPos = true;
          }
          if (hasPos && !hasZero) ivState = true;
          else if (hasZero && !hasPos) ivState = false;
        }
        let ivCls = 'iv-btn is-unknown';
        if (ivState === true) ivCls = 'iv-btn active';
        else if (ivState === false) ivCls = 'iv-btn';

        return `<div class="final-stat-item">
          <span class="stat-label">${label}:</span>
          <span class="stat-value">${valText}</span>
          <button type="button" class="${natCls}" data-ba-stat-side="enemy" data-ba-stat-kind="nature" data-ba-stat-key="${key}">${natText}</button>
          <button type="button" class="${ivCls}" data-ba-stat-side="enemy" data-ba-stat-kind="iv" data-ba-stat-key="${key}">个体</button>
        </div>`;
      }
    }).join('');
    return `<div class="final-stats-grid">${itemsHtml}</div>`;
  }

  function renderView() {
    if (!containerRef) return;
    clearCleanups();
    const dataApi = getData();
    const myPet = state.myTeam[state.activeMySlot] || state.myTeam[0];
    const enPet = state.enemyTeam[state.activeEnemySlot] || state.enemyTeam[0];
    const matchup = Engine.evaluateActiveMatchup(dataApi, myPet, enPet, state.myAreaBuffs, state.enemyAreaBuffs, state.assumePvp60);
    const enSummary = enPet ? enPet.estimator.summary(state.assumePvp60) : null;

    const myHpPct = myPet && myPet.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((myPet.currentHp / myPet.maxHp) * 100))) : 0;
    const enHpPct = enPet && enPet.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((enPet.currentHp / enPet.maxHp) * 100))) : 0;
    const myHpCls = myHpPct <= 25 ? 'is-danger' : myHpPct <= 55 ? 'is-warn' : '';
    const enHpCls = enHpPct <= 25 ? 'is-danger' : enHpPct <= 55 ? 'is-warn' : '';

    const natureOptionsHtml = Engine.NATURE_LIST.map(n =>
      `<option value="${n.id}" ${myPet?.natureId === n.id ? 'selected' : ''}>${escapeHtml(n.name)} (${escapeHtml(n.desc)})</option>`
    ).join('');

    const recentRecordOptions = state.recentRecords.map(r => {
      const enNames = (r.sides?.enemy?.pets || []).slice(0, 3).map(p => p.name || `#${p.monsterId}`).join('、');
      return `<option value="${escapeHtml(r.id)}">${escapeHtml(r.id)} · ${escapeHtml(r.outcome || 'unknown')} (${escapeHtml(enNames || '对战记录')})</option>`;
    }).join('');

    const modeBadgeText = {
      manual: '手动推演 / 记牌模式',
      demo: `6v6 实战演示模式 (进度 ${state.demoStepIndex}/${state.demoSession?.steps?.length || 0})`,
      live: 'RKPP 实时对局同步中',
      replay: `战报复盘模式 (${state.recordId})`,
    }[state.mode] || '手动推演模式';

    const headerHtml = '';

    const mainHtml = `
      <!-- 双栏主战场 -->
      <div class="ba-arena-grid">
        <!-- 左栏：我方 6v6 阵容、状态与 4 技能伤害斩杀线 -->
        <section class="ba-side-panel">
          <!-- 我方 6 精灵槽 -->
          <div class="ba-roster-bar">${renderPetBenchHtml(state.myTeam, state.activeMySlot, 'me')}</div>

          <!-- 我方当前在场精灵主卡 -->
          ${myPet ? `<div class="ba-fighter-box">
            <div class="ba-fighter-top">
              <img class="ba-fighter-avatar" src="${escapeHtml(myPet.image)}" alt="${escapeHtml(myPet.name)}" onerror="this.style.visibility='hidden'">
              <div class="ba-fighter-meta">
                <div class="ba-fighter-name-row">
                  <span class="ba-fighter-name">${escapeHtml(myPet.name)}</span>
                  <span class="ba-fighter-lv">Lv.${myPet.level}</span>
                  ${renderTypeBadges(dataApi, myPet.typesZh)}
                </div>
                <div class="ba-fighter-trait"><strong>特性 · ${escapeHtml(myPet.traitName)}：</strong>${escapeHtml(myPet.traitDesc || '无描述')}</div>
              </div>
            </div>

            <div class="ba-resource-row" style="flex-wrap:nowrap;">
              <div class="ba-hp-block">
                <div class="ba-hp-label-row">
                  <span>生命值 HP</span>
                  <span>${myPet.currentHp} / ${myPet.maxHp} (${myHpPct}%)</span>
                </div>
                <div class="ba-hp-track"><div class="ba-hp-fill ${myHpCls}" style="width:${myHpPct}%"></div></div>
              </div>
              <div class="ba-inline-inputs" style="flex:0 0 auto;white-space:nowrap;">
                <span>能量 <strong style="color:var(--text-primary);font-size:13px;">${myPet.energy}</strong></span>
              </div>
            </div>

            ${renderStatBoxGridHtml(myPet, 'me')}
          </div>` : ''}

          <!-- 我方 4 技能伤害区间与斩杀判定 -->
          <div>
            <div class="ba-section-subtitle">
              <span>我方技能槽</span>
            </div>
            <div class="ba-skill-grid">
              ${matchup.mySkills.map((item) => {
                const sk = item.skill;
                const iconPath = dataApi?.getTypeIcon ? dataApi.getTypeIcon(sk.elementZh) : '';
                const skillIconUrl = `assets/monster/skill/${encodeURIComponent(sk.name)}.png`;
                const effText = item.eff !== 1 ? ` · ${item.eff}×` : '';
                const stabText = item.stab ? ' · 本系1.25×' : '';
                return `<div class="ba-skill-card">
                  <img class="ba-skill-icon" src="${escapeHtml(skillIconUrl)}" alt="${escapeHtml(sk.name)}" loading="lazy" onerror="this.style.display='none'">
                  <div class="ba-skill-body">
                    <div class="ba-skill-top">
                      <div class="ba-skill-name-wrap">
                        ${iconPath ? `<img class="ba-skill-type-icon" src="${escapeHtml(iconPath)}" alt="${escapeHtml(sk.elementZh)}">` : ''}
                        <span class="ba-skill-name" title="${escapeHtml(sk.desc)}">${escapeHtml(sk.name)}</span>
                      </div>
                      <span class="ba-ko-badge" data-ko="${escapeHtml(item.ko.level)}">${escapeHtml(item.ko.text)}</span>
                    </div>
                    <div class="ba-skill-meta">
                      <span>${escapeHtml(sk.categoryZh)}</span>
                      <span>能耗 ${item.effectiveCost ?? sk.cost}</span>
                      <span>威力 ${sk.power || '—'}${sk.hitCount > 1 ? `×${sk.hitCount}` : ''}${effText}${stabText}</span>
                    </div>
                    ${item.isDamaging ? `<div class="ba-skill-dmg">预计伤害：${item.dmgMin} ~ ${item.dmgMax} <span style="font-size:11px;font-weight:500;color:var(--text-secondary);">(${item.pctMin}% ~ ${item.pctMax}%)</span></div>` : `<div style="font-size:11px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(sk.desc || '状态技能')}</div>`}
                    ${item.notes?.length ? `<div style="font-size:11px;color:var(--accent);">${escapeHtml(item.notes.join('；'))}</div>` : ''}
                  </div>
                </div>`;
              }).join('')}
            </div>
          </div>
        </section>

        <!-- 右栏：敌方 6v6 阵容、状态、暴露+预测技能、31性格联合反推面板 -->
        <section class="ba-side-panel">
          <!-- 敌方 6 精灵槽 -->
          <div class="ba-roster-bar">${renderPetBenchHtml(state.enemyTeam, state.activeEnemySlot, 'enemy')}</div>

          <!-- 敌方当前在场精灵主卡 -->
          ${enPet ? `<div class="ba-fighter-box">
            <div class="ba-fighter-top">
              <img class="ba-fighter-avatar" src="${escapeHtml(enPet.image)}" alt="${escapeHtml(enPet.name)}" onerror="this.style.visibility='hidden'">
              <div class="ba-fighter-meta" style="flex:1;min-width:0;">
                <div class="ba-fighter-name-row">
                  <span class="ba-fighter-name">${escapeHtml(enPet.name)}</span>
                  <span class="ba-fighter-lv">Lv.${enPet.level}</span>
                  ${renderTypeBadges(dataApi, enPet.typesZh)}
                </div>
                <div class="ba-fighter-trait"><strong>特性 · ${escapeHtml(enPet.traitName)}：</strong>${escapeHtml(enPet.traitDesc || '无描述')}</div>
              </div>
              <button type="button" class="btn btn-secondary" id="ba-enemy-skill-config-btn" style="flex:0 0 auto;align-self:center;">技能配置</button>
            </div>

            <div class="ba-resource-row" style="flex-wrap:nowrap;">
              <div class="ba-hp-block">
                <div class="ba-hp-label-row">
                  <span>敌方生命 HP</span>
                  <span>${enPet.currentHp} / ${enPet.maxHp} (${enHpPct}%)</span>
                </div>
                <div class="ba-hp-track"><div class="ba-hp-fill ${enHpCls}" style="width:${enHpPct}%"></div></div>
              </div>
              <div class="ba-inline-inputs" style="flex:0 0 auto;white-space:nowrap;">
                <span>能量 <strong style="color:var(--text-primary);font-size:13px;">${enPet.energy}</strong></span>
              </div>
            </div>

            ${renderStatBoxGridHtml(enPet, 'enemy', enSummary)}
          </div>` : ''}

          <!-- 敌方技能槽 -->
          <div>
            <div class="ba-section-subtitle">
              <span>敌方技能槽</span>
            </div>
            <div class="ba-skill-grid">
              ${matchup.enemyThreats.map((item) => {
                const sk = item.skill;
                const iconPath = dataApi?.getTypeIcon ? dataApi.getTypeIcon(sk.elementZh) : '';
                const skillIconUrl = `assets/monster/skill/${encodeURIComponent(sk.name)}.png`;
                const statusBadge = item.exposed
                  ? '<span class="ba-side-tag is-enemy">本局已用</span>'
                  : '<span class="ba-side-tag" style="background:var(--bg-tag);color:var(--text-secondary);">预设配置</span>';
                return `<div class="ba-skill-card">
                  <img class="ba-skill-icon" src="${escapeHtml(skillIconUrl)}" alt="${escapeHtml(sk.name)}" loading="lazy" onerror="this.style.display='none'">
                  <div class="ba-skill-body">
                    <div class="ba-skill-top">
                      <div class="ba-skill-name-wrap">
                        ${iconPath ? `<img class="ba-skill-type-icon" src="${escapeHtml(iconPath)}" alt="${escapeHtml(sk.elementZh)}">` : ''}
                        <span class="ba-skill-name" title="${escapeHtml(sk.desc)}">${escapeHtml(sk.name)}</span>
                      </div>
                      <div style="display:flex;align-items:center;gap:4px;">
                        ${statusBadge}
                        <span class="ba-ko-badge" data-ko="${escapeHtml(item.ko.level)}">${escapeHtml(item.ko.text)}</span>
                      </div>
                    </div>
                    <div class="ba-skill-meta">
                      <span>${escapeHtml(sk.categoryZh)}</span>
                      <span>能耗 ${sk.cost}</span>
                      <span>威力 ${sk.power || '—'}${item.eff !== 1 ? ` · 对我方 ${item.eff}×` : ''}</span>
                    </div>
                    ${item.isDamaging ? `<div class="ba-skill-dmg">对我方威胁：${item.dmgMin} ~ ${item.dmgMax} <span style="font-size:11px;font-weight:500;color:var(--text-secondary);">(${item.pctMin}% ~ ${item.pctMax}%)</span></div>` : `<div style="font-size:11px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(sk.desc || '状态技能')}</div>`}
                  </div>
                </div>`;
              }).join('')}
            </div>
          </div>
        </section>
      </div>
      <div hidden aria-hidden="true">对战助手 · 31 性格联合约束反推 · 第 ${state.currentRound} 回合</div>`;

    const existingMain = containerRef.querySelector?.('#ba-main-host');
    if (existingMain) {
      existingMain.innerHTML = mainHtml;
    } else {
      containerRef.innerHTML = `<div class="battle-assistant-page" id="battle-assistant-root">
        <div id="ba-shared-relay-slot"></div>
        <div id="ba-main-host" style="display:flex;flex-direction:column;gap:14px;">${mainHtml}</div>
      </div>`;
      const relaySlot = containerRef.querySelector?.('#ba-shared-relay-slot');
      const brPage = typeof BattleRecordsPage !== 'undefined' ? BattleRecordsPage : env.BattleRecordsPage;
      if (relaySlot && brPage && typeof brPage.mountRelayCard === 'function') {
        relayCleanupFn?.();
        relayCleanupFn = brPage.mountRelayCard(relaySlot, {
          onImported: () => void fetchRecentBattleRecords()
        });
      }
    }

    bindEvents();
  }

  function bindEvents() {
    const rootEl = containerRef?.querySelector('#battle-assistant-root');
    if (!rootEl) return;
    const dataApi = getData();
    const uiApi = getUI();
    const myPet = state.myTeam[state.activeMySlot] || state.myTeam[0];
    const enPet = state.enemyTeam[state.activeEnemySlot] || state.enemyTeam[0];
    const matchup = Engine.evaluateActiveMatchup(dataApi, myPet, enPet, state.myAreaBuffs, state.enemyAreaBuffs, state.assumePvp60);

    // Toolbar buttons
    rootEl.querySelector('#ba-demo-step-btn')?.addEventListener('click', () => stepDemoTurn());
    rootEl.querySelector('#ba-demo-auto-btn')?.addEventListener('click', () => toggleDemoAuto());
    rootEl.querySelector('#ba-demo-reset-btn')?.addEventListener('click', () => resetDemo());
    rootEl.querySelector('#ba-live-sync-btn')?.addEventListener('click', () => toggleLiveSync());
    rootEl.querySelector('#ba-load-team-btn')?.addEventListener('click', () => loadMySavedTeam());
    rootEl.querySelector('#ba-save-record-btn')?.addEventListener('click', () => void saveToBattleRecords());
    rootEl.querySelector('#ba-to-damage-btn')?.addEventListener('click', () => openInDamageCalculator());

    const pvp60Checkbox = rootEl.querySelector('#ba-assume-pvp60');
    pvp60Checkbox?.addEventListener('change', () => {
      state.assumePvp60 = pvp60Checkbox.checked;
      renderView();
    });

    const replaySelect = rootEl.querySelector('#ba-replay-select');
    replaySelect?.addEventListener('change', async () => {
      const id = replaySelect.value;
      if (!id) return;
      try {
        const reqFn = getClient()?.request;
        const url = `/api/battles/record?id=${encodeURIComponent(id)}`;
        const rec = reqFn
          ? await reqFn(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
          : await (await env.fetch(url, { credentials: 'same-origin', cache: 'no-store' })).json();
        if (rec && rec.id) {
          loadBattleRecordIntoAssistant(rec, 'replay');
        }
      } catch (err) {
        setFeedback('载入历史战报失败：' + (err?.message || String(err)), 'error');
        renderView();
      }
    });

    // Speed order narrowing buttons
    rootEl.querySelector('#ba-spd-me-first')?.addEventListener('click', () => {
      if (!myPet || !enPet || !matchup.speedComparison) return;
      enPet.estimator.narrowSpeedByOrder(matchup.speedComparison.mySpd, true, true);
      addLog(`[速度反推] 同先制下我方 ${myPet.name} (${matchup.speedComparison.mySpd}) 先出手 → 敌方 ${enPet.name} 速度 ≤ ${matchup.speedComparison.mySpd}`);
      renderView();
    });
    rootEl.querySelector('#ba-spd-en-first')?.addEventListener('click', () => {
      if (!myPet || !enPet || !matchup.speedComparison) return;
      enPet.estimator.narrowSpeedByOrder(matchup.speedComparison.mySpd, false, true);
      addLog(`[速度反推] 同先制下敌方 ${enPet.name} 先于我方 (${matchup.speedComparison.mySpd}) 出手 → 敌方速度 ≥ ${matchup.speedComparison.mySpd}`);
      renderView();
    });

    // Switch bench slot
    rootEl.querySelectorAll('[data-switch-side]').forEach(btn => {
      btn.addEventListener('click', () => {
        const side = btn.dataset.switchSide;
        const slot = Number(btn.dataset.switchSlot);
        if (side === 'me' && state.myTeam[slot]) {
          if (state.activeMySlot !== slot) {
            // Clean temp buffs on switch out, keep persist buffs
            if (myPet) myPet.buffs = (myPet.buffs || []).filter(b => b.scope === 'persist');
            state.activeMySlot = slot;
            addLog(`我方切换【${state.myTeam[slot].name}】上场（临时状态已清除，场地印记与持久状态保留）`, state.currentRound, {
              kind: 'switch',
              side: 'me',
              actorInstanceId: state.myTeam[slot].instanceId,
              reason: 'self',
            });
          }
          renderView();
        } else if (side === 'enemy' && state.enemyTeam[slot]) {
          if (state.activeEnemySlot !== slot) {
            if (enPet) enPet.buffs = (enPet.buffs || []).filter(b => b.scope === 'persist');
            state.activeEnemySlot = slot;
            const nextEn = state.enemyTeam[slot];
            void enrichEnemyPredictionsFromBattleRecords(nextEn);
            addLog(`敌方切换【${nextEn.name}】上场`, state.currentRound, {
              kind: 'switch',
              side: 'enemy',
              actorInstanceId: nextEn.instanceId,
              reason: 'self',
            });
          }
          renderView();
        }
      });
    });

    // My HP / Energy / Nature inputs
    rootEl.querySelector('#ba-my-cur-hp')?.addEventListener('change', e => {
      if (!myPet) return;
      myPet.currentHp = Math.max(0, Math.min(myPet.maxHp, Number(e.target.value) || 0));
      myPet.alive = myPet.currentHp > 0;
      renderView();
    });
    rootEl.querySelector('#ba-my-energy')?.addEventListener('change', e => {
      if (!myPet) return;
      myPet.energy = Math.max(0, Math.min(20, Number(e.target.value) || 0));
      renderView();
    });
    rootEl.querySelector('#ba-my-nature')?.addEventListener('change', e => {
      if (!myPet) return;
      const nid = e.target.value;
      if (!Engine.NATURES[nid]) return;
      myPet.natureId = nid;
      for (const s of Engine.STAT_KEYS) {
        myPet.exactStats[s] = Engine.calcStat(s, myPet.race[s], myPet.ivPoints, Engine.natureMultiplier(nid, s), myPet.level);
      }
      myPet.maxHp = myPet.exactStats.hp;
      myPet.currentHp = Math.min(myPet.currentHp, myPet.maxHp);
      renderView();
    });

    // Enemy HP / MaxHP / Energy inputs
    rootEl.querySelector('#ba-en-cur-hp')?.addEventListener('change', e => {
      if (!enPet) return;
      enPet.currentHp = Math.max(0, Math.min(enPet.maxHp, Number(e.target.value) || 0));
      enPet.alive = enPet.currentHp > 0;
      renderView();
    });
    rootEl.querySelector('#ba-en-max-hp')?.addEventListener('change', e => {
      if (!enPet) return;
      const newMax = Math.max(1, Number(e.target.value) || enPet.maxHp);
      enPet.maxHp = newMax;
      enPet.currentHp = Math.min(enPet.currentHp, newMax);
      enPet.estimator = new Engine.NatureEstimator(enPet.race, enPet.level);
      const ok = enPet.estimator.narrowByMaxHp(newMax);
      setFeedback(
        ok
          ? `已根据敌方【${enPet.name}】实测满血 ${newMax} 收窄生命个体与候选性格！`
          : `实测满血 ${newMax} 超出常规 60 级种族值区间，已保留全量候选。`,
        ok ? 'success' : 'info'
      );
      renderView();
    });
    rootEl.querySelector('#ba-en-energy')?.addEventListener('change', e => {
      if (!enPet) return;
      enPet.energy = Math.max(0, Math.min(20, Number(e.target.value) || 0));
      renderView();
    });

    // Add / Remove Buffs
    rootEl.querySelectorAll('[data-add-buff-side]').forEach(sel => {
      sel.addEventListener('change', () => {
        const side = sel.dataset.addBuffSide;
        const bid = Number(sel.value);
        const preset = Engine.PRESET_BUFFS.find(b => b.id === bid);
        if (!preset) return;
        if (preset.scope === 'area') {
          const targetArea = side === 'me' ? state.myAreaBuffs : state.enemyAreaBuffs;
          if (!targetArea.some(b => b.id === bid)) targetArea.push({ ...preset, stacks: 1 });
        } else {
          const targetPet = side === 'me' ? myPet : enPet;
          if (targetPet && !targetPet.buffs.some(b => b.id === bid)) {
            targetPet.buffs.push({ ...preset, stacks: 1 });
          }
        }
        renderView();
      });
    });

    rootEl.querySelectorAll('[data-remove-buff]').forEach(chip => {
      chip.addEventListener('click', () => {
        const bid = Number(chip.dataset.removeBuff);
        const side = chip.dataset.buffSide;
        if (side === 'me') {
          state.myAreaBuffs = state.myAreaBuffs.filter(b => b.id !== bid);
          if (myPet) myPet.buffs = (myPet.buffs || []).filter(b => b.id !== bid);
        } else {
          state.enemyAreaBuffs = state.enemyAreaBuffs.filter(b => b.id !== bid);
          if (enPet) enPet.buffs = (enPet.buffs || []).filter(b => b.id !== bid);
        }
        renderView();
      });
    });

    // My skill observed damage -> narrow enemy defense
    rootEl.querySelectorAll('[data-my-dmg-btn]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.myDmgBtn);
        const input = rootEl.querySelector(`[data-my-dmg-input="${idx}"]`);
        const obs = Math.round(Number(input?.value) || 0);
        const item = matchup.mySkills[idx];
        if (!obs || !item || !myPet || !enPet) return;
        const sk = item.skill;
        const isPhys = sk.category === 'physical' || (sk.category === 'adaptive' && myPet.exactStats.physicalAttack >= myPet.exactStats.magicalAttack);
        const myAtk = isPhys ? myPet.exactStats.physicalAttack : myPet.exactStats.magicalAttack;
        const defKey = isPhys ? 'physicalDefense' : 'magicalDefense';
        const ok = enPet.estimator.narrowDefenseByDamage(defKey, obs, myAtk, sk.power || 60, item.eff, item.stab, {
          attackerLevel: myPet.level,
          hitCount: sk.hitCount || 1,
        });
        enPet.currentHp = Math.max(0, enPet.currentHp - obs);
        enPet.alive = enPet.currentHp > 0;
        addLog(`[我方攻击反推] ${myPet.name} 使用【${sk.name}】打出实测伤害 ${obs} → ${ok ? '已收窄敌方防御区间' : '未匹配到常规防御解'}`, state.currentRound, {
          kind: 'skill',
          side: 'me',
          actorInstanceId: myPet.instanceId,
          targetSide: 'enemy',
          targetInstanceId: enPet.instanceId,
          skillId: sk.id,
          damage: obs,
          hpAfter: enPet.currentHp,
          energyAfter: myPet.energy,
        });
        renderView();
      });
    });

    // Enemy skill observed damage -> narrow enemy attack & mark skill exposed
    rootEl.querySelectorAll('[data-en-dmg-btn]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.enDmgBtn);
        const input = rootEl.querySelector(`[data-en-dmg-input="${idx}"]`);
        const obs = Math.round(Number(input?.value) || 0);
        const item = matchup.enemyThreats[idx];
        if (!obs || !item || !myPet || !enPet) return;
        const sk = item.skill;
        if (!enPet.skills.some(s => s.name === sk.name) && enPet.skills.length < 4) {
          enPet.skills.push(sk);
        }
        const isPhys = sk.category === 'physical';
        const myDef = isPhys ? myPet.exactStats.physicalDefense : myPet.exactStats.magicalDefense;
        const atkKey = isPhys ? 'physicalAttack' : 'magicalAttack';
        const ok = enPet.estimator.narrowAttackByDamage(atkKey, obs, myDef, sk.power || 60, item.eff, item.stab, {
          attackerLevel: enPet.level,
          hitCount: sk.hitCount || 1,
        });
        myPet.currentHp = Math.max(0, myPet.currentHp - obs);
        myPet.alive = myPet.currentHp > 0;
        addLog(`[敌方攻击反推] 敌方 ${enPet.name} 释放【${sk.name}】打出实测伤害 ${obs} → 已记录暴露技能${ok ? '并收窄敌方攻击区间' : ''}`, state.currentRound, {
          kind: 'skill',
          side: 'enemy',
          actorInstanceId: enPet.instanceId,
          targetSide: 'me',
          targetInstanceId: myPet.instanceId,
          skillId: sk.id,
          damage: obs,
          hpAfter: myPet.currentHp,
          energyAfter: enPet.energy,
        });
        renderView();
      });
    });

    // Enemy Skill Config modal button
    rootEl.querySelector('#ba-enemy-skill-config-btn')?.addEventListener('click', () => {
      if (enPet) openEnemySkillConfigModal(enPet);
    });

    // Reset current enemy pet estimator
    rootEl.querySelector('#ba-reset-estimator-btn')?.addEventListener('click', () => {
      if (!enPet) return;
      enPet.estimator = new Engine.NatureEstimator(enPet.race, enPet.level);
      setFeedback(`已重置敌方【${enPet.name}】的六维与性格反推约束。`, 'info');
      renderView();
    });

    // Search boxes for replacing active My Pet, active Enemy Pet, and adding Enemy Exposed Skill
    if (uiApi && typeof uiApi.createSearchBox === 'function') {
      const mySlotHost = rootEl.querySelector('#ba-my-pet-search-slot');
      if (mySlotHost) {
        const box = uiApi.createSearchBox({
          placeholder: '搜索更换当前我方精灵...',
          limit: 12,
          renderItem: uiApi.monsterRenderItem?.(null),
          onSelect: monster => {
            if (!monster) return;
            state.myTeam[state.activeMySlot] = Engine.createTrackedPet(dataApi, monster, {
              slot: state.activeMySlot,
              side: 'me',
              natureId: 'cheerful',
              ivPoints: 60,
            });
            renderView();
          },
        });
        if (box?.wrapper) mySlotHost.appendChild(box.wrapper);
        if (box?.destroy) registerCleanup(() => box.destroy());
      }

      const enSlotHost = rootEl.querySelector('#ba-enemy-pet-search-slot');
      if (enSlotHost) {
        const box = uiApi.createSearchBox({
          placeholder: '搜索更换当前敌方精灵...',
          limit: 12,
          renderItem: uiApi.monsterRenderItem?.(null),
          onSelect: monster => {
            if (!monster) return;
            const cands = Engine.getMonsterCandidateSkills(dataApi, monster, 6);
            const tracked = Engine.createTrackedPet(dataApi, monster, {
              slot: state.activeEnemySlot,
              side: 'enemy',
              ivPoints: 60,
            });
            tracked.predictedSkills = cands.map((s, i) => ({ ...s, usageRate: Math.max(20, 80 - i * 12) }));
            state.enemyTeam[state.activeEnemySlot] = tracked;
            void enrichEnemyPredictionsFromBattleRecords(tracked);
            renderView();
          },
        });
        if (box?.wrapper) enSlotHost.appendChild(box.wrapper);
        if (box?.destroy) registerCleanup(() => box.destroy());
      }

      const enSkillHost = rootEl.querySelector('#ba-enemy-skill-search-slot');
      if (enSkillHost && enPet) {
        const box = uiApi.createSearchBox({
          placeholder: '+ 记录敌方暴露技能...',
          limit: 10,
          showIcon: true,
          search: kw => {
            const allMoves = dataApi?.getMoves?.() || [];
            const q = String(kw || '').toLowerCase();
            return allMoves
              .filter(mv => (dataApi.getMoveName?.(mv) || '').toLowerCase().includes(q))
              .slice(0, 10)
              .map(mv => {
                const nm = dataApi.getMoveName(mv);
                return { id: mv.id, name: nm, icon: `assets/monster/skill/${nm}.png`, raw: mv };
              });
          },
          onSelect: item => {
            if (!item?.raw || !enPet) return;
            const desc = Engine.normalizeSkillDescriptor(dataApi, item.raw);
            if (!desc) return;
            if (!enPet.skills.some(s => s.name === desc.name)) {
              if (enPet.skills.length >= 4) enPet.skills.shift();
              enPet.skills.push(desc);
              addLog(`已手动记录敌方【${enPet.name}】暴露技能：【${desc.name}】`, state.currentRound, {
                kind: 'skill',
                side: 'enemy',
                actorInstanceId: enPet.instanceId,
                targetSide: 'me',
                targetInstanceId: myPet?.instanceId || '',
                skillId: desc.id,
              });
            }
            renderView();
          },
        });
        if (box?.wrapper) enSkillHost.appendChild(box.wrapper);
        if (box?.destroy) registerCleanup(() => box.destroy());
      }
    }
  }

  function render(container) {
    containerRef = container;
    ensureInitialized();
    startAlwaysOnLiveSync();
    // Check if BattleRecordsClient has a newly selected handoff record to inspect
    const pendingRec = getClient()?.getRecord?.();
    if (pendingRec && pendingRec.id && pendingRec.id !== state.recordId && state._lastLoadedClientRecId !== pendingRec.id) {
      state._lastLoadedClientRecId = pendingRec.id;
      loadBattleRecordIntoAssistant(pendingRec, 'replay');
    } else {
      renderView();
    }
    void fetchRecentBattleRecords();
  }

  function onLeave() {
    stopDemoAuto();
    stopLivePolling();
    relayCleanupFn?.();
    relayCleanupFn = null;
    clearCleanups();
    containerRef = null;
  }

  return Object.freeze({
    render,
    onLeave,
    loadBattleRecordIntoAssistant,
    openInDamageCalculator,
    stepDemoTurn,
    resetDemo,
    getState: () => state,
  });
});
