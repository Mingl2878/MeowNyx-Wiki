/* Battle Assistant Engine — adapted from JieLeo/RocoTactics (MIT License)
 * and integrated with MeowNyx Wiki's RKData, BattleMath, and BattleRecordsClient.
 */
(function (root, factory) {
  const math = typeof module === 'object' && module.exports ? require('./battle-math.js') : root.BattleMath;
  const api = factory(math, root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BattleAssistantEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (BattleMath, env) {
  'use strict';

  const ATTRIBUTION = {
    project: 'JieLeo/RocoTactics',
    url: 'https://github.com/JieLeo/RocoTactics',
    license: 'MIT License (Copyright (c) 2026 Leo331)',
  };

  const STAT_KEYS = ['hp', 'physicalAttack', 'magicalAttack', 'physicalDefense', 'magicalDefense', 'speed'];
  const STAT_TO_RECORD_KEY = {
    hp: 'hp',
    physicalAttack: 'attack',
    magicalAttack: 'magic_attack',
    physicalDefense: 'defense',
    magicalDefense: 'magic_defense',
    speed: 'speed',
  };
  const RECORD_KEY_TO_STAT = {
    hp: 'hp',
    attack: 'physicalAttack',
    magic_attack: 'magicalAttack',
    defense: 'physicalDefense',
    magic_defense: 'magicalDefense',
    speed: 'speed',
  };
  const STAT_LABEL = {
    hp: '生命',
    physicalAttack: '物攻',
    magicalAttack: '魔攻',
    physicalDefense: '物防',
    magicalDefense: '魔防',
    speed: '速度',
  };

  // 31 Natures (+20% / -10%) matching Roco Kingdom World & RocoTactics
  const NATURE_ROWS = [
    ['neutral', '平衡', null, null],
    ['bold', '大胆', 'physicalAttack', 'physicalDefense'],
    ['adamant', '固执', 'physicalAttack', 'magicalAttack'],
    ['naughty', '调皮', 'physicalAttack', 'magicalDefense'],
    ['brave', '勇敢', 'physicalAttack', 'speed'],
    ['defiant', '逞强', 'physicalAttack', 'hp'],
    ['steady', '稳重', 'physicalDefense', 'physicalAttack'],
    ['naive', '天真', 'physicalDefense', 'magicalAttack'],
    ['lazy', '懒散', 'physicalDefense', 'magicalDefense'],
    ['relaxed', '悠闲', 'physicalDefense', 'speed'],
    ['frank', '坦率', 'physicalDefense', 'hp'],
    ['smart', '聪明', 'magicalAttack', 'physicalAttack'],
    ['focused', '专注', 'magicalAttack', 'physicalDefense'],
    ['paranoid', '偏执', 'magicalAttack', 'magicalDefense'],
    ['calm', '冷静', 'magicalAttack', 'speed'],
    ['rational', '理性', 'magicalAttack', 'hp'],
    ['vigilant', '警惕', 'magicalDefense', 'physicalAttack'],
    ['gentle', '温顺', 'magicalDefense', 'physicalDefense'],
    ['shy', '害羞', 'magicalDefense', 'magicalAttack'],
    ['cautious', '慎重', 'magicalDefense', 'speed'],
    ['anxious', '焦虑', 'magicalDefense', 'hp'],
    ['timid', '胆小', 'speed', 'physicalAttack'],
    ['hasty', '急躁', 'speed', 'physicalDefense'],
    ['cheerful', '开朗', 'speed', 'magicalAttack'],
    ['rash', '莽撞', 'speed', 'magicalDefense'],
    ['enthusiastic', '热情', 'speed', 'hp'],
    ['silent', '沉默', 'hp', 'physicalAttack'],
    ['melancholy', '忧郁', 'hp', 'physicalDefense'],
    ['peaceful', '平和', 'hp', 'magicalAttack'],
    ['careless', '粗心', 'hp', 'magicalDefense'],
    ['grounded', '踏实', 'hp', 'speed'],
  ];

  const NATURES = {};
  const NATURE_LIST = [];
  for (const [id, name, up, down] of NATURE_ROWS) {
    const desc = up && down ? `+${STAT_LABEL[up]} / -${STAT_LABEL[down]}` : '无修正';
    const item = Object.freeze({ id, name, up, down, desc });
    NATURES[id] = item;
    NATURE_LIST.push(item);
  }

  function natureMultiplier(natureId, statKey) {
    const n = NATURES[natureId] || NATURES.neutral;
    if (n.up === statKey) return 1.2;
    if (n.down === statKey) return 0.9;
    return 1.0;
  }

  function natureSignForStat(natureId, statKey) {
    const n = NATURES[natureId] || NATURES.neutral;
    if (n.up === statKey) return 1; // +20%
    if (n.down === statKey) return 2; // -10%
    return 0; // 1.0
  }

  // Built-in battle buffs library (area / temp / persist lifecycles)
  const PRESET_BUFFS = Object.freeze([
    { id: 1001, name: '物攻+20%', desc: '物理攻击提升20%', scope: 'temp', mods: { atkPct: 20 } },
    { id: 1002, name: '物攻+50%', desc: '物理攻击提升50%', scope: 'temp', mods: { atkPct: 50 } },
    { id: 1003, name: '魔攻+20%', desc: '魔法攻击提升20%', scope: 'temp', mods: { matkPct: 20 } },
    { id: 1004, name: '魔攻+50%', desc: '魔法攻击提升50%', scope: 'temp', mods: { matkPct: 50 } },
    { id: 1005, name: '物防+30%', desc: '物理防御提升30%', scope: 'temp', mods: { defPct: 30 } },
    { id: 1006, name: '魔防+30%', desc: '魔法防御提升30%', scope: 'temp', mods: { mdefPct: 30 } },
    { id: 1007, name: '速度+30%', desc: '速度提升30%', scope: 'temp', mods: { spdPct: 30 } },
    { id: 1008, name: '物防-30%', desc: '物理防御降低30%', scope: 'temp', mods: { defPct: -30 } },
    { id: 1009, name: '魔防-30%', desc: '魔法防御降低30%', scope: 'temp', mods: { mdefPct: -30 } },
    { id: 1010, name: '速度-30%', desc: '速度降低30%', scope: 'temp', mods: { spdPct: -30 } },
    { id: 1011, name: '烧伤', desc: '物攻降低并每回合受损（随宠保留）', scope: 'persist', mods: { atkPct: -20 } },
    { id: 1012, name: '冻结', desc: '无法行动或能耗增加（随宠保留）', scope: 'persist', mods: {} },
    { id: 1013, name: '中毒', desc: '持续受到毒素伤害（随宠保留）', scope: 'persist', mods: {} },
    { id: 1014, name: '威力+30%', desc: '技能威力提升30%', scope: 'temp', mods: { powerPct: 30 } },
    { id: 1015, name: '减伤50%', desc: '受到的伤害降低50%', scope: 'temp', mods: { dmgTakenMult: 0.5 } },
    { id: 2001, name: '场地·晴天', desc: '火系/光系环境（场地印记）', scope: 'area', mods: {} },
    { id: 2002, name: '场地·暴雨', desc: '水系/电系环境（场地印记）', scope: 'area', mods: {} },
    { id: 2003, name: '场地·霞光梦境', desc: '速度反转空间（场地印记）', scope: 'area', mods: { trickRoom: true } },
    { id: 2004, name: '场地·地刺', desc: '入场时触发地面伤害（场地印记）', scope: 'area', mods: {} },
  ]);

  const BUFF_BY_ID = new Map(PRESET_BUFFS.map(b => [b.id, b]));

  const f32 = Math.fround || (x => Number(x));
  const jsRound = x => Math.floor(Number(x) + 0.5);

  /**
   * Stat calculation at any level (defaults to 60) with effective IV 0..60 and nature multiplier.
   * Matches both BattleMath.statFromEffectiveIV and RocoTactics calc_stat at Lv60.
   */
  function calcStat(statKey, raceVal, ivPoints = 60, natureMult = 1.0, level = 60) {
    const r = Number(raceVal) || 0;
    const iv = Math.max(0, Math.min(60, Math.round(Number(ivPoints) || 0)));
    const lv = Number.isInteger(level) && level >= 1 && level <= 99 ? level : 60;
    const sign = natureMult > 1.05 ? 1 : natureMult < 0.95 ? 2 : 0;
    if (BattleMath && typeof BattleMath.statFromEffectiveIV === 'function') {
      const mKey = statKey === 'hp' ? 'hp' : 'other';
      return BattleMath.statFromEffectiveIV(r, mKey, sign, iv, lv);
    }
    const a = iv / 6.0;
    if (statKey === 'hp') {
      const inner = jsRound((lv / 50 + 0.5) * (r + 3 * a));
      return jsRound((inner + lv + 10) * natureMult) + 100;
    }
    const inner = jsRound((lv / 100 + 0.5) * (r + 3 * a));
    return jsRound((inner + 10) * natureMult) + 50;
  }

  function percentFactor(p) {
    const i = f32(Number(p) || 0);
    if (i >= 0) return f32(1 + f32(i / 100));
    return f32(1 / f32(1 + f32(Math.abs(i) / 100)));
  }

  function canonicalPercentValue(baseVal, pct) {
    return Math.max(1, f32(f32(Math.max(0, Number(baseVal) || 0)) * percentFactor(pct)));
  }

  function levelTerm(lv) {
    const L = Number.isInteger(lv) && lv >= 1 && lv <= 99 ? lv : 60;
    return f32(f32(f32(f32(L) * f32(45)) / f32(100)) + f32(10));
  }

  /**
   * 1:1 deterministic damage calculation matching RocoTactics core/damage.py & MeowNyx BattleMath.
   */
  function calcDamage(attack, defense, power, effectiveness = 1, stab = false, opts = {}) {
    const L = Number.isInteger(opts.attackerLevel) && opts.attackerLevel >= 1 && opts.attackerLevel <= 99 ? opts.attackerLevel : 60;
    const basePw = Math.max(1, (Number(power) || 0) + (Number(opts.flatPowerBonus) || 0));
    const pctBonus = (Number(opts.effectivePowerPercent) || 0) + (Number(opts.powerPercent) || 0) + (stab ? 25 : 0);
    const finalPw = Math.max(1, jsRound(basePw * (1 + pctBonus / 100)));

    const C = Math.max(1, jsRound(canonicalPercentValue(attack, Number(opts.attackModifierPercent) || 0)));
    const O = Math.max(1, jsRound(canonicalPercentValue(defense, Number(opts.defenseModifierPercent) || 0)));
    const hitCount = Math.max(1, jsRound(Number(opts.hitCount) || 1));

    const bFactor = (1000 + 45 * L) / 4100;
    const eff = Math.max(0, Number(effectiveness ?? 1));
    const miscMult =
      Math.max(0, Number(opts.displayMiscMultiplier ?? 1)) *
      Math.max(0, Number(opts.attackerIndependentMultiplier ?? opts.finalMultiplier ?? 1)) *
      Math.max(0, Number(opts.defenderIndependentMultiplier ?? 1));

    const rawSingle = ((C * finalPw * bFactor) / O) * miscMult * eff;
    const single = Math.max(0, Math.floor(rawSingle));
    const extra = Math.max(0, Math.floor(Number(opts.extraDamage) || 0));
    const uses = Math.max(1, jsRound(Number(opts.uses) || 1));
    const total = (single * hitCount + extra) * uses;
    return {
      min: total,
      max: total,
      perHit: single,
      hitCount,
      attack: C,
      defense: O,
      effectivePower: finalPw,
    };
  }

  function calcDamageRange(attack, defMin, defMax, power, effectiveness = 1, stab = false, opts = {}) {
    const lo = calcDamage(attack, defMax, power, effectiveness, stab, opts).min;
    const hi = calcDamage(attack, defMin, power, effectiveness, stab, opts).max;
    return [Math.min(lo, hi), Math.max(lo, hi)];
  }

  function koLabel(dmgMin, dmgMax, currentHp) {
    const hp = Number(currentHp) || 0;
    if (hp <= 0) return { text: '已倒下', level: 'ko' };
    if (dmgMin >= hp) return { text: '必杀', level: 'guaranteed' };
    if (dmgMax >= hp) return { text: '可能斩杀', level: 'possible' };
    if (dmgMin * 2 >= hp) return { text: '2击杀', level: 'two-hit' };
    if (dmgMax * 2 >= hp) return { text: '可能2击', level: 'two-possible' };
    if (dmgMin * 3 >= hp) return { text: '3击杀', level: 'three-hit' };
    return { text: '3击+', level: 'low' };
  }

  /**
   * Direct passive trait modifier evaluation (ported from RocoTactics core/traits.py + MeowNyx rules).
   */
  function evalTraits(attacker, defender, skill, isCounter = false) {
    const out = {
      effectivePowerPercent: 0,
      defenderIndependentMultiplier: 1.0,
      costDelta: 0,
      notes: [],
    };
    if (!attacker || !defender || !skill) return out;

    const atkTraitName = String(attacker.traitName || '').trim();
    const atkTraitDesc = String(attacker.traitDesc || '').trim();
    const defTraitName = String(defender.traitName || '').trim();
    const defTraitDesc = String(defender.traitDesc || '').trim();

    // 顺风: 翼属性技能威力提升30%
    if ((atkTraitName === '顺风' || atkTraitDesc.includes('翼属性技能威力提升30%')) && skill.elementZh === '翼') {
      out.effectivePowerPercent += 30;
      out.notes.push('特性[顺风]：翼系威力+30%');
    }
    // 破空: 速度高于目标时技能威力+30%
    if (atkTraitName === '破空' || atkTraitDesc.includes('速度高于目标时')) {
      const aSpd = attacker.speedVal || 0;
      const dSpd = defender.speedVal || 0;
      if (aSpd > dSpd && dSpd > 0) {
        out.effectivePowerPercent += 30;
        out.notes.push('特性[破空]：高速威力+30%');
      }
    }
    // 勇敢: 应对时技能威力提升30%
    if ((atkTraitName === '勇敢' || atkTraitDesc.includes('应对时，技能威力提升30%')) && isCounter) {
      out.effectivePowerPercent += 30;
      out.notes.push('特性[勇敢]：应对威力+30%');
    }
    // 生命戏法: 生命高于对手时能耗-1
    if (atkTraitName === '生命戏法' || atkTraitDesc.includes('生命值高于目标时，技能能耗-1')) {
      if ((attacker.currentHp || 0) > (defender.currentHp || 0)) {
        out.costDelta -= 1;
        out.notes.push('特性[生命戏法]：能耗-1');
      }
    }
    // 绝对秩序: 能耗>=5威力+100%
    if ((atkTraitName === '绝对秩序' || atkTraitDesc.includes('能耗大于等于5')) && (skill.cost || 0) >= 5) {
      out.effectivePowerPercent += 100;
      out.notes.push('特性[绝对秩序]：高费威力+100%');
    }
    // 偏振: 应对时威力翻倍
    if ((atkTraitName === '偏振' || atkTraitDesc.includes('应对时，技能威力翻倍')) && isCounter) {
      out.effectivePowerPercent += 100;
      out.notes.push('特性[偏振]：应对威力+100%');
    }
    // 小光: 光属性技能威力翻倍
    if ((atkTraitName === '小光' || atkTraitDesc.includes('光属性技能威力翻倍')) && skill.elementZh === '光') {
      out.effectivePowerPercent += 100;
      out.notes.push('特性[小光]：光系威力+100%');
    }
    // 展翅: 满血时受伤-50%
    if (defTraitName === '展翅' || defTraitDesc.includes('生命回满时，受到的伤害降低50%') || defTraitDesc.includes('满血时受到伤害降低50%')) {
      if (defender.maxHp > 0 && defender.currentHp >= defender.maxHp) {
        out.defenderIndependentMultiplier *= 0.5;
        out.notes.push('敌方特性[展翅]：满血受伤-50%');
      }
    }
    // 冥古龙 / 超能阿布 低等级易伤
    if ((defender.level || 60) < 80) {
      if (defender.monsterId === 619 || defTraitDesc.includes('低于80级时受到伤害+40%')) {
        out.defenderIndependentMultiplier *= 1.4;
        out.notes.push('目标低于80级：受伤+40%');
      } else if (defender.monsterId === 623 || defTraitDesc.includes('低于80级时受到伤害+30%')) {
        out.defenderIndependentMultiplier *= 1.3;
        out.notes.push('目标低于80级：受伤+30%');
      }
    }
    return out;
  }

  /**
   * NatureEstimator — Joint (31 Natures × 0..60 IV) constraint propagation engine
   * (1:1 port of RocoTactics core/stats.py NatureEstimator + MeowNyx BattleEvidence export).
   */
  class NatureEstimator {
    constructor(race, level = 60) {
      this.race = {
        hp: Number(race?.hp) || 100,
        physicalAttack: Number(race?.physicalAttack) || 100,
        magicalAttack: Number(race?.magicalAttack) || 100,
        physicalDefense: Number(race?.physicalDefense) || 100,
        magicalDefense: Number(race?.magicalDefense) || 100,
        speed: Number(race?.speed) || 100,
      };
      this.level = Number.isInteger(level) && level >= 1 && level <= 99 ? level : 60;
      this.possibleNatures = new Set(Object.keys(NATURES));
      this.table = {};
      for (const s of STAT_KEYS) {
        this.table[s] = {};
        for (const nid of Object.keys(NATURES)) {
          const mult = natureMultiplier(nid, s);
          const arr = new Array(61);
          for (let iv = 0; iv <= 60; iv++) {
            arr[iv] = calcStat(s, this.race[s], iv, mult, this.level);
          }
          this.table[s][nid] = arr;
        }
      }
      this.feasible = {};
      for (const s of STAT_KEYS) {
        this.feasible[s] = {};
        for (const nid of Object.keys(NATURES)) {
          this.feasible[s][nid] = new Set([0, 60]);
        }
      }
      // Track assume-60IV (PvP standard +10 IV) feasible nature set separately for crisp PvP narrowing
      this.pvp60Natures = new Set(Object.keys(NATURES));
      this.observations = [];
      this.constraints = [];
    }

    _syncNatures() {
      let valid = new Set(this.possibleNatures);
      for (const s of STAT_KEYS) {
        const hasIv = new Set();
        for (const [nid, ivs] of Object.entries(this.feasible[s])) {
          if (ivs.size > 0 && valid.has(nid)) hasIv.add(nid);
        }
        valid = hasIv;
      }
      if (valid.size > 0) {
        this.possibleNatures = valid;
        for (const s of STAT_KEYS) {
          for (const nid of Object.keys(this.feasible[s])) {
            if (!valid.has(nid)) this.feasible[s][nid].clear();
          }
        }
      }
    }

    _applyPredicate(statKey, pred, assume60Pred = null) {
      const trial = {};
      let anyMatch = false;
      for (const nid of Object.keys(this.feasible[statKey])) {
        const kept = new Set();
        if (this.possibleNatures.has(nid)) {
          for (const iv of this.feasible[statKey][nid]) {
            if (pred(this.table[statKey][nid][iv], nid, iv)) {
              kept.add(iv);
              anyMatch = true;
            }
          }
        }
        trial[nid] = kept;
      }
      if (anyMatch) {
        this.feasible[statKey] = trial;
        this._syncNatures();
      }
      // Also narrow PvP 60-IV candidate set if non-empty
      const nextPvp = new Set();
      const check60 = assume60Pred || pred;
      for (const nid of this.pvp60Natures) {
        if (this.possibleNatures.has(nid) && check60(this.table[statKey][nid][60], nid, 60)) {
          nextPvp.add(nid);
        }
      }
      if (nextPvp.size > 0) {
        this.pvp60Natures = nextPvp;
      }
      return anyMatch;
    }

    narrowByMaxHp(observedHp) {
      const hp = Math.round(Number(observedHp) || 0);
      if (hp <= 0) return false;
      const ok = this._applyPredicate('hp', v => v === hp);
      if (ok) {
        this.observations.push(`实测最大生命 = ${hp}`);
      }
      return ok;
    }

    narrowStatRange(statKey, lo, hi, reasonText = '', recordConstraint = null) {
      const minV = Math.max(1, Math.floor(Number(lo) || 1));
      const maxV = Math.max(minV, Math.ceil(Number(hi) || minV));
      const ok = this._applyPredicate(statKey, v => v >= minV && v <= maxV);
      if (ok && reasonText) {
        this.observations.push(reasonText);
      }
      if (recordConstraint) {
        this.constraints.push(recordConstraint);
      }
      return ok;
    }

    narrowSpeedByOrder(mySpeed, iMovedFirst, samePriority = true) {
      const spd = Math.round(Number(mySpeed) || 0);
      if (spd <= 0 || !samePriority) return false;
      const ok = iMovedFirst
        ? this.narrowStatRange('speed', 0, spd, `同先制慢于或等于我方 (速度 ≤ ${spd})`, {
            kind: 'speedOrder',
            stat: 'speed',
            knownStat: spd,
            before: false,
            samePriority: true,
            modifiersKnown: true,
          })
        : this.narrowStatRange('speed', spd, 99999, `同先制快于或等于我方 (速度 ≥ ${spd})`, {
            kind: 'speedOrder',
            stat: 'speed',
            knownStat: spd,
            before: true,
            samePriority: true,
            modifiersKnown: true,
          });
      return ok;
    }

    narrowDefenseByDamage(defStatKey, observedDmg, attackVal, power, effectiveness = 1, stab = false, opts = {}) {
      const obs = Math.round(Number(observedDmg) || 0);
      if (obs <= 0 || !['physicalDefense', 'magicalDefense'].includes(defStatKey)) return false;
      const candidateVals = new Set();
      for (const nid of this.possibleNatures) {
        const ivs = this.feasible[defStatKey]?.[nid];
        if (!ivs) continue;
        for (const iv of ivs) {
          candidateVals.add(this.table[defStatKey][nid][iv]);
        }
      }
      if (!candidateVals.size) return false;
      const validDefs = [];
      for (const tol of [0, 2, 4]) {
        for (const d of candidateVals) {
          const c = calcDamage(attackVal, d, power, effectiveness, stab, opts);
          if (Math.abs(c.perHit - obs) <= tol || Math.abs(c.min - obs) <= tol) {
            validDefs.push(d);
          }
        }
        if (validDefs.length) break;
      }
      if (!validDefs.length) return false;
      const lo = Math.min(...validDefs);
      const hi = Math.max(...validDefs);
      const recStat = STAT_TO_RECORD_KEY[defStatKey];
      const effMult = Number(effectiveness || 1) * (stab ? 1.25 : 1);
      const constraint = effMult > 0 && effMult <= 4 ? {
        kind: 'damageReceived',
        stat: recStat,
        knownStat: Math.round(Number(attackVal) || 100),
        damage: obs,
        power: Math.round(Number(power) || 60),
        level: Number(opts.attackerLevel) || 60,
        effectiveness: effMult,
        reduction: 1,
        modifiersKnown: true,
      } : null;
      return this.narrowStatRange(
        defStatKey,
        lo,
        hi,
        `实测受击 ${obs} → ${STAT_LABEL[defStatKey]} ∈ [${lo}, ${hi}]`,
        constraint
      );
    }

    narrowAttackByDamage(atkStatKey, observedDmg, defenseVal, power, effectiveness = 1, stab = false, opts = {}) {
      const obs = Math.round(Number(observedDmg) || 0);
      if (obs <= 0 || !['physicalAttack', 'magicalAttack'].includes(atkStatKey)) return false;
      const candidateVals = new Set();
      for (const nid of this.possibleNatures) {
        const ivs = this.feasible[atkStatKey]?.[nid];
        if (!ivs) continue;
        for (const iv of ivs) {
          candidateVals.add(this.table[atkStatKey][nid][iv]);
        }
      }
      if (!candidateVals.size) return false;
      const validAtks = [];
      for (const tol of [0, 2, 4]) {
        for (const a of candidateVals) {
          const c = calcDamage(a, defenseVal, power, effectiveness, stab, opts);
          if (Math.abs(c.perHit - obs) <= tol || Math.abs(c.min - obs) <= tol) {
            validAtks.push(a);
          }
        }
        if (validAtks.length) break;
      }
      if (!validAtks.length) return false;
      const lo = Math.min(...validAtks);
      const hi = Math.max(...validAtks);
      const recStat = STAT_TO_RECORD_KEY[atkStatKey];
      const effMult = Number(effectiveness || 1) * (stab ? 1.25 : 1);
      const constraint = effMult > 0 && effMult <= 4 ? {
        kind: 'damageDealt',
        stat: recStat,
        knownStat: Math.round(Number(defenseVal) || 100),
        damage: obs,
        power: Math.round(Number(power) || 60),
        level: this.level,
        effectiveness: effMult,
        reduction: 1,
        modifiersKnown: true,
      } : null;
      return this.narrowStatRange(
        atkStatKey,
        lo,
        hi,
        `实测输出 ${obs} → ${STAT_LABEL[atkStatKey]} ∈ [${lo}, ${hi}]`,
        constraint
      );
    }

    statRange(statKey, assumePvp60 = false) {
      const vals = [];
      const activeSet = assumePvp60 && this.pvp60Natures.size > 0 ? this.pvp60Natures : this.possibleNatures;
      for (const nid of activeSet) {
        const ivs = this.feasible[statKey]?.[nid];
        if (!ivs || !ivs.size) continue;
        if (assumePvp60 && ivs.has(60)) {
          vals.push(this.table[statKey][nid][60]);
        } else {
          for (const iv of ivs) vals.push(this.table[statKey][nid][iv]);
        }
      }
      if (!vals.length) {
        const neutralVal = this.table[statKey].neutral[60];
        return [neutralVal, neutralVal];
      }
      return [Math.min(...vals), Math.max(...vals)];
    }

    statFullBounds(statKey) {
      const all = [];
      for (const nid of Object.keys(NATURES)) {
        all.push(this.table[statKey][nid][0], this.table[statKey][nid][60]);
      }
      return [Math.min(...all), Math.max(...all)];
    }

    candidateNatureObjects(assumePvp60 = true) {
      const set = assumePvp60 && this.pvp60Natures.size > 0 ? this.pvp60Natures : this.possibleNatures;
      return NATURE_LIST.filter(n => set.has(n.id));
    }

    summary(assumePvp60 = true) {
      const ranges = {};
      const bounds = {};
      for (const s of STAT_KEYS) {
        ranges[s] = this.statRange(s, assumePvp60);
        bounds[s] = this.statFullBounds(s);
      }
      const cands = this.candidateNatureObjects(assumePvp60);
      return {
        ranges,
        bounds,
        natureCount: cands.length,
        totalNatures: NATURE_LIST.length,
        candidates: cands,
        observations: this.observations.slice(),
      };
    }

    /**
     * Export narrowed IV and Nature evidence in MeowNyx Wiki's BattleRecord schema
     * so Battle Assistant findings flow directly into battle-records.sqlite!
     */
    toBattleRecordEvidence() {
      const iv = {};
      const nature = {};
      for (const s of STAT_KEYS) {
        const recKey = STAT_TO_RECORD_KEY[s];
        const signs = new Set();
        const pvpSet = this.pvp60Natures.size > 0 ? this.pvp60Natures : this.possibleNatures;
        for (const nid of pvpSet) {
          if (this.feasible[s][nid]?.size > 0) {
            signs.add(natureSignForStat(nid, s));
          }
        }
        const sortedSigns = [...signs].sort((a, b) => a - b);
        if (sortedSigns.length === 1) {
          nature[recKey] = {
            value: sortedSigns[0],
            certainty: 'unique',
            condition: 'effective_iv_60',
            sources: ['对战助手联合约束反推'],
          };
          iv[recKey] = {
            value: 60,
            certainty: 'unique',
            condition: 'effective_iv_60',
            sources: ['对战助手联合约束反推'],
          };
        } else if (sortedSigns.length > 0 && sortedSigns.length < 3) {
          nature[recKey] = {
            candidates: sortedSigns,
            certainty: 'candidate',
            condition: 'effective_iv_60',
            sources: ['对战助手联合约束反推'],
          };
        } else {
          nature[recKey] = { certainty: 'unknown' };
        }
        if (!iv[recKey]) {
          iv[recKey] = { certainty: 'unknown' };
        }
      }
      return { iv, nature, constraints: this.constraints.slice() };
    }
  }

  /**
   * Helper to resolve a monster from RKData by ID or name.
   */
  function resolveMonster(dataApi, idOrName) {
    if (!dataApi) return null;
    if (typeof idOrName === 'number' && idOrName > 0) {
      return dataApi.getMonsterById?.(idOrName) || null;
    }
    const name = String(idOrName || '').trim();
    if (!name) return null;
    const all = dataApi.getMonsters?.() || [];
    return all.find(m => dataApi.getMonsterDisplayName?.(m) === name || m.localized?.zh?.name === name || m.name === name) || null;
  }

  function extractMonsterRace(monster) {
    if (!monster) {
      return { hp: 100, physicalAttack: 100, magicalAttack: 100, physicalDefense: 100, magicalDefense: 100, speed: 100 };
    }
    return {
      hp: Number(monster.base_hp ?? monster.stats?.hp) || 100,
      physicalAttack: Number(monster.base_phy_atk ?? monster.stats?.phy_atk) || 100,
      magicalAttack: Number(monster.base_mag_atk ?? monster.stats?.mag_atk) || 100,
      physicalDefense: Number(monster.base_phy_def ?? monster.stats?.phy_def) || 100,
      magicalDefense: Number(monster.base_mag_def ?? monster.stats?.mag_def) || 100,
      speed: Number(monster.base_spd ?? monster.stats?.speed) || 100,
    };
  }

  function extractMonsterTypesZh(dataApi, monster) {
    if (!monster) return ['普通'];
    const out = [];
    if (monster.main_type) {
      const zh = monster.main_type.localized?.zh || dataApi?.getTypeZh?.(monster.main_type.name) || monster.main_type.name;
      if (zh) out.push(zh);
    }
    if (monster.sub_type) {
      const zh = monster.sub_type.localized?.zh || dataApi?.getTypeZh?.(monster.sub_type.name) || monster.sub_type.name;
      if (zh && !out.includes(zh)) out.push(zh);
    }
    return out.length ? out : ['普通'];
  }

  function extractMonsterTrait(monster) {
    const zh = monster?.trait?.localized?.zh;
    return {
      name: zh?.name || monster?.trait?.name || '无特性',
      description: zh?.description || monster?.trait?.description || '',
    };
  }

  function normalizeSkillDescriptor(dataApi, moveObj) {
    if (!moveObj) return null;
    const id = Number(moveObj.id || moveObj.skillId) || 0;
    const name = dataApi?.getMoveName?.(moveObj) || moveObj.localized?.zh?.name || moveObj.name || '';
    const desc = moveObj.localized?.zh?.description || moveObj.description || moveObj.desc || '';
    const rawCat = moveObj.move_category || moveObj.category || '';
    let category = 'status';
    let categoryZh = '状态';
    if (rawCat === 'Physical Attack' || rawCat === 'physical' || rawCat === '物攻') {
      category = 'physical';
      categoryZh = '物攻';
    } else if (rawCat === 'Magic Attack' || rawCat === 'magical' || rawCat === '魔攻') {
      category = 'magical';
      categoryZh = '魔攻';
    } else if (rawCat === 'Defense' || rawCat === 'defense' || rawCat === '防御') {
      category = 'defense';
      categoryZh = '防御';
    }
    const power = Number(moveObj.power) || 0;
    if (category === 'status' && power > 0 && (desc.includes('更高的一项') || desc.includes('自适应'))) {
      category = 'adaptive';
      categoryZh = '自适应';
    }
    const elementZh = moveObj.move_type?.localized?.zh || moveObj.element || '普通';
    const elementEn = moveObj.move_type?.name || dataApi?.getTypeEn?.(elementZh) || 'Normal';
    const cost = Number(moveObj.energy_cost ?? moveObj.cost) || 0;
    const hitCount = Math.max(1, Number(moveObj.base_combo) || 1);
    const isCounter = desc.includes('应对') || category === 'defense';
    return {
      id,
      name,
      desc,
      category,
      categoryZh,
      power,
      cost,
      elementZh,
      elementEn,
      hitCount,
      isCounter,
    };
  }

  function getMonsterCandidateSkills(dataApi, monster, limit = 8) {
    if (!dataApi || !monster) return [];
    const wd = dataApi.getResolvedWikiData?.(monster);
    const allMoves = dataApi.getMoves?.() || [];
    const moveByName = new Map();
    for (const mv of allMoves) {
      const nm = dataApi.getMoveName?.(mv) || mv.localized?.zh?.name;
      if (nm && !moveByName.has(nm)) moveByName.set(nm, mv);
    }
    const result = [];
    const seen = new Set();
    for (const item of wd?.skills || []) {
      const mv = moveByName.get(item.name);
      if (!mv) continue;
      const desc = normalizeSkillDescriptor(dataApi, mv);
      if (desc && !seen.has(desc.name)) {
        seen.add(desc.name);
        result.push({ ...desc, source: item.source || '默认' });
      }
    }
    // Sort damaging high-power skills and signature skills first for default 4-slot selection
    result.sort((a, b) => {
      const aAtk = a.category === 'physical' || a.category === 'magical' || a.category === 'adaptive' ? 1 : 0;
      const bAtk = b.category === 'physical' || b.category === 'magical' || b.category === 'adaptive' ? 1 : 0;
      if (aAtk !== bAtk) return bAtk - aAtk;
      return (b.power || 0) - (a.power || 0);
    });
    return result.slice(0, limit);
  }

  /**
   * Create a single tracked pet slot for the Battle Assistant.
   */
  function createTrackedPet(dataApi, monster, opts = {}) {
    const race = extractMonsterRace(monster);
    const typesZh = extractMonsterTypesZh(dataApi, monster);
    const trait = extractMonsterTrait(monster);
    const level = Number.isInteger(opts.level) && opts.level >= 1 && opts.level <= 99 ? opts.level : 60;
    const natureId = opts.natureId && NATURES[opts.natureId] ? opts.natureId : 'neutral';
    const ivPoints = opts.ivPoints != null ? Number(opts.ivPoints) : 60;
    const estimator = new NatureEstimator(race, level);

    const exactStats = {};
    for (const s of STAT_KEYS) {
      const mult = opts.customNatureMult?.[s] ?? natureMultiplier(natureId, s);
      const iv = opts.customIv?.[s] ?? ivPoints;
      exactStats[s] = calcStat(s, race[s], iv, mult, level);
    }

    const maxHp = Number(opts.maxHp) > 0 ? Number(opts.maxHp) : exactStats.hp;
    const currentHp = opts.currentHp != null ? Math.max(0, Math.min(maxHp, Number(opts.currentHp))) : maxHp;
    if (opts.side === 'enemy' && Number(opts.maxHp) > 0) {
      estimator.narrowByMaxHp(Number(opts.maxHp));
    }

    const candidatePool = getMonsterCandidateSkills(dataApi, monster, 12);
    const initialSkills = Array.isArray(opts.skills)
      ? opts.skills.map(sk => typeof sk === 'object' ? normalizeSkillDescriptor(dataApi, sk) : candidatePool.find(c => c.id === sk || c.name === sk)).filter(Boolean)
      : (opts.side === 'me' ? candidatePool.slice(0, 4) : []);

    const rawImg = monster?.image || dataApi?.getResolvedWikiData?.(monster)?.image || '';
    const resolvedImg = rawImg
      ? (rawImg.startsWith('assets/') || rawImg.startsWith('http') || rawImg.startsWith('data:')
          ? rawImg
          : `assets/monster/images/${rawImg}`)
      : '';

    return {
      slot: Number(opts.slot) || 0,
      instanceId: opts.instanceId || `${opts.side || 'pet'}-${(Number(opts.slot) || 0) + 1}`,
      side: opts.side || 'me',
      monsterId: Number(monster?.id) || 0,
      name: dataApi?.getMonsterDisplayName?.(monster) || monster?.localized?.zh?.name || monster?.name || '未知精灵',
      image: resolvedImg,
      level,
      typesZh,
      traitName: trait.name,
      traitDesc: trait.description,
      race,
      natureId,
      ivPoints,
      customNatureMult: opts.customNatureMult || null,
      customIv: opts.customIv || null,
      exactStats,
      maxHp,
      currentHp,
      shield: Number(opts.shield) || 0,
      energy: opts.energy != null ? Number(opts.energy) : 10,
      maxEnergy: Number(opts.maxEnergy) || 10,
      alive: currentHp > 0,
      skills: initialSkills.slice(0, 4), // Known/exposed skills
      predictedSkills: [], // Filled from BattleRecords stats or learnset
      buffs: [], // Active temp + persist buffs on this pet
      estimator,
    };
  }

  /**
   * Aggregate active buff modifiers for a pet + its side's area buffs.
   */
  function aggregateBuffMods(pet, areaBuffs = []) {
    const mods = {
      atkPct: 0,
      matkPct: 0,
      defPct: 0,
      mdefPct: 0,
      spdPct: 0,
      powerPct: 0,
      dmgTakenMult: 1.0,
      trickRoom: false,
    };
    const allBuffs = [...(pet?.buffs || []), ...(areaBuffs || [])];
    for (const b of allBuffs) {
      const m = b.mods || BUFF_BY_ID.get(b.id)?.mods || {};
      const stacks = Math.max(1, Number(b.stacks ?? b.layers) || 1);
      if (m.atkPct) mods.atkPct += m.atkPct * stacks;
      if (m.matkPct) mods.matkPct += m.matkPct * stacks;
      if (m.defPct) mods.defPct += m.defPct * stacks;
      if (m.mdefPct) mods.mdefPct += m.mdefPct * stacks;
      if (m.spdPct) mods.spdPct += m.spdPct * stacks;
      if (m.powerPct) mods.powerPct += m.powerPct * stacks;
      if (m.dmgTakenMult) mods.dmgTakenMult *= Math.pow(m.dmgTakenMult, stacks);
      if (m.trickRoom) mods.trickRoom = true;
    }
    return mods;
  }

  function calcEffectiveness(dataApi, moveElemZh, defTypesZh = []) {
    const toEn = val => (val && dataApi && typeof dataApi.getTypeEn === 'function' ? (dataApi.getTypeEn(val) || val) : val);
    const atkEn = toEn(moveElemZh);
    const d1 = defTypesZh[0] ? toEn(defTypesZh[0]) : null;
    const d2 = defTypesZh[1] ? toEn(defTypesZh[1]) : null;
    if (dataApi && typeof dataApi.getTypeEff === 'function') {
      return dataApi.getTypeEff(atkEn, d1, d2);
    }
    if (dataApi && typeof dataApi.getEffectiveness === 'function') {
      let m = dataApi.getEffectiveness(atkEn, d1);
      if (d2) m *= dataApi.getEffectiveness(atkEn, d2);
      return Math.abs(m - 4.0) < 0.01 ? 3.0 : m;
    }
    return 1;
  }

  /**
   * Evaluate 4-skill damage ranges, KO labels, and threats between my active pet and enemy active pet.
   */
  function evaluateActiveMatchup(dataApi, myPet, enemyPet, myAreaBuffs = [], enemyAreaBuffs = [], assumePvp60 = true) {
    if (!myPet || !enemyPet) {
      return { mySkills: [], enemyThreats: [], speedComparison: null };
    }

    const myMods = aggregateBuffMods(myPet, myAreaBuffs);
    const enMods = aggregateBuffMods(enemyPet, enemyAreaBuffs);
    const enSummary = enemyPet.estimator.summary(assumePvp60);

    const mySpd = Math.round(canonicalPercentValue(myPet.exactStats.speed, myMods.spdPct));
    const [enSpdMinRaw, enSpdMaxRaw] = enSummary.ranges.speed;
    const enSpdMin = Math.round(canonicalPercentValue(enSpdMinRaw, enMods.spdPct));
    const enSpdMax = Math.round(canonicalPercentValue(enSpdMaxRaw, enMods.spdPct));
    const trickRoom = myMods.trickRoom || enMods.trickRoom;

    let speedVerdict = '速度区间重叠（可能乱敏）';
    let speedAdvantage = 'tie';
    if (!trickRoom) {
      if (mySpd > enSpdMax) { speedVerdict = '我方稳定先手'; speedAdvantage = 'me'; }
      else if (mySpd < enSpdMin) { speedVerdict = '敌方稳定先手'; speedAdvantage = 'enemy'; }
    } else {
      if (mySpd < enSpdMin) { speedVerdict = '梦境下我方先手'; speedAdvantage = 'me'; }
      else if (mySpd > enSpdMax) { speedVerdict = '梦境下敌方先手'; speedAdvantage = 'enemy'; }
    }

    const getEff = (moveElemZh, defTypesZh) => calcEffectiveness(dataApi, moveElemZh, defTypesZh);

    const myFighter = {
      monsterId: myPet.monsterId,
      level: myPet.level,
      currentHp: myPet.currentHp,
      maxHp: myPet.maxHp,
      speedVal: mySpd,
      traitName: myPet.traitName,
      traitDesc: myPet.traitDesc,
    };
    const enFighter = {
      monsterId: enemyPet.monsterId,
      level: enemyPet.level,
      currentHp: enemyPet.currentHp,
      maxHp: enemyPet.maxHp,
      speedVal: Math.round((enSpdMin + enSpdMax) / 2),
      traitName: enemyPet.traitName,
      traitDesc: enemyPet.traitDesc,
    };

    // 1. My 4 skills vs Enemy active pet
    const mySkills = (myPet.skills || []).map(sk => {
      if (!sk || (sk.category !== 'physical' && sk.category !== 'magical' && sk.category !== 'adaptive') || !(sk.power > 0)) {
        return {
          skill: sk,
          isDamaging: false,
          dmgMin: 0,
          dmgMax: 0,
          pctMin: 0,
          pctMax: 0,
          ko: { text: sk?.categoryZh || '状态', level: 'status' },
          eff: 1,
          stab: false,
          notes: [],
        };
      }
      const isPhys = sk.category === 'physical' || (sk.category === 'adaptive' && myPet.exactStats.physicalAttack >= myPet.exactStats.magicalAttack);
      const atkVal = isPhys ? myPet.exactStats.physicalAttack : myPet.exactStats.magicalAttack;
      const defKey = isPhys ? 'physicalDefense' : 'magicalDefense';
      const [defMin, defMax] = enSummary.ranges[defKey];
      const eff = getEff(sk.elementZh, enemyPet.typesZh);
      const stab = myPet.typesZh.includes(sk.elementZh);
      const traitMod = evalTraits(myFighter, enFighter, sk, sk.isCounter);

      const opts = {
        attackerLevel: myPet.level,
        hitCount: sk.hitCount || 1,
        attackModifierPercent: isPhys ? myMods.atkPct : myMods.matkPct,
        defenseModifierPercent: isPhys ? enMods.defPct : enMods.mdefPct,
        effectivePowerPercent: myMods.powerPct + traitMod.effectivePowerPercent,
        defenderIndependentMultiplier: enMods.dmgTakenMult * traitMod.defenderIndependentMultiplier,
      };
      const [dmgMin, dmgMax] = calcDamageRange(atkVal, defMin, defMax, sk.power, eff, stab, opts);
      const enHp = Math.max(1, enemyPet.currentHp || enemyPet.maxHp || 1);
      const pctMin = Math.round((dmgMin / enHp) * 100);
      const pctMax = Math.round((dmgMax / enHp) * 100);
      return {
        skill: sk,
        isDamaging: true,
        dmgMin,
        dmgMax,
        pctMin,
        pctMax,
        ko: koLabel(dmgMin, dmgMax, enemyPet.currentHp),
        eff,
        stab,
        effectiveCost: Math.max(0, (sk.cost || 0) + traitMod.costDelta),
        notes: traitMod.notes,
      };
    });

    // 2. Enemy exposed skills (used in this battle) + user-configured remembered skills
    const combinedEnemySkills = [];
    const seenNames = new Set();
    for (const sk of enemyPet.skills || []) {
      if (sk && !seenNames.has(sk.name)) {
        seenNames.add(sk.name);
        combinedEnemySkills.push({ ...sk, exposed: true });
      }
    }
    for (const cfgSk of enemyPet.configuredSkills || []) {
      if (cfgSk && !seenNames.has(cfgSk.name)) {
        seenNames.add(cfgSk.name);
        combinedEnemySkills.push({ ...cfgSk, exposed: false, configured: true });
      }
    }

    const enemyThreats = combinedEnemySkills.map(sk => {
      if (!sk || (sk.category !== 'physical' && sk.category !== 'magical' && sk.category !== 'adaptive') || !(sk.power > 0)) {
        return {
          skill: sk,
          exposed: !!sk.exposed,
          usageRate: sk.usageRate ?? null,
          isDamaging: false,
          dmgMin: 0,
          dmgMax: 0,
          pctMin: 0,
          pctMax: 0,
          ko: { text: sk?.categoryZh || '状态', level: 'status' },
          eff: 1,
        };
      }
      const [pAtkMin, pAtkMax] = enSummary.ranges.physicalAttack;
      const [mAtkMin, mAtkMax] = enSummary.ranges.magicalAttack;
      const isPhys = sk.category === 'physical' || (sk.category === 'adaptive' && pAtkMax >= mAtkMax);
      const [atkMin, atkMax] = isPhys ? [pAtkMin, pAtkMax] : [mAtkMin, mAtkMax];
      const myDef = isPhys ? myPet.exactStats.physicalDefense : myPet.exactStats.magicalDefense;
      const eff = getEff(sk.elementZh, myPet.typesZh);
      const stab = enemyPet.typesZh.includes(sk.elementZh);
      const traitMod = evalTraits(enFighter, myFighter, sk, sk.isCounter);

      const opts = {
        attackerLevel: enemyPet.level,
        hitCount: sk.hitCount || 1,
        attackModifierPercent: isPhys ? enMods.atkPct : enMods.matkPct,
        defenseModifierPercent: isPhys ? myMods.defPct : myMods.mdefPct,
        effectivePowerPercent: enMods.powerPct + traitMod.effectivePowerPercent,
        defenderIndependentMultiplier: myMods.dmgTakenMult * traitMod.defenderIndependentMultiplier,
      };
      const dLo = calcDamage(atkMin, myDef, sk.power, eff, stab, opts).min;
      const dHi = calcDamage(atkMax, myDef, sk.power, eff, stab, opts).max;
      const dmgMin = Math.min(dLo, dHi);
      const dmgMax = Math.max(dLo, dHi);
      const myHp = Math.max(1, myPet.currentHp || myPet.maxHp || 1);
      return {
        skill: sk,
        exposed: !!sk.exposed,
        usageRate: sk.usageRate ?? null,
        isDamaging: true,
        dmgMin,
        dmgMax,
        pctMin: Math.round((dmgMin / myHp) * 100),
        pctMax: Math.round((dmgMax / myHp) * 100),
        ko: koLabel(dmgMin, dmgMax, myPet.currentHp),
        eff,
        stab,
      };
    });

    return {
      mySkills,
      enemyThreats,
      speedComparison: {
        mySpd,
        enSpdMin,
        enSpdMax,
        trickRoom,
        verdict: speedVerdict,
        advantage: speedAdvantage,
      },
    };
  }

  /**
   * 6v6 Demo Battle generator (ported from RocoTactics capture/demo_replay.py).
   * Uses real monsters & moves from RKData with hidden enemy natures so each step
   * visibly narrows enemy stats, exposes skills, and updates KO verdicts!
   */
  const DEMO_MY_TEAM = [
    ['火神', 'cheerful', 60],
    ['影狸', 'timid', 60],
    ['翠顶夫人', 'bold', 60],
    ['迪莫', 'smart', 60],
    ['恶魔狼', 'adamant', 60],
    ['遁地鼠', 'brave', 60],
  ];
  const DEMO_ENEMY_TEAM = [
    ['岚鸟', 'adamant', 60],
    ['燃薪虫', 'brave', 60],
    ['千棘盔', 'calm', 60],
    ['叮叮恶魔', 'cheerful', 60],
    ['焰火', 'timid', 60],
    ['喵喵', 'grounded', 60],
  ];

  function createDemoSession(dataApi) {
    const buildTeam = (specs, side) => {
      const list = [];
      specs.forEach(([name, natureId, iv], idx) => {
        const m = resolveMonster(dataApi, name) || (dataApi?.getMonsters?.() || [])[idx];
        if (!m) return;
        const allSkills = getMonsterCandidateSkills(dataApi, m, 8);
        const damaging = allSkills.filter(s => (s.category === 'physical' || s.category === 'magical') && s.power > 0).slice(0, 4);
        const chosenSkills = damaging.length ? damaging : allSkills.slice(0, 4);
        const pet = createTrackedPet(dataApi, m, {
          slot: idx,
          side,
          natureId,
          ivPoints: iv,
          skills: side === 'me' ? chosenSkills : [],
        });
        pet._trueHiddenSkills = chosenSkills;
        pet._trueHiddenNature = natureId;
        pet.predictedSkills = allSkills.slice(0, 4).map((s, i) => ({
          ...s,
          usageRate: Math.max(25, 85 - i * 15),
        }));
        list.push(pet);
      });
      return list;
    };

    const myTeam = buildTeam(DEMO_MY_TEAM, 'me');
    const enemyTeam = buildTeam(DEMO_ENEMY_TEAM, 'enemy');

    // Pre-generate turn-by-turn steps
    const steps = [];
    let mi = 0, ei = 0, round = 0;
    const simMy = myTeam.map(p => ({ ...p, hp: p.maxHp, energy: 10 }));
    const simEn = enemyTeam.map(p => ({ ...p, hp: p.maxHp, energy: 10 }));

    while (mi < simMy.length && ei < simEn.length && round < 24) {
      round++;
      const me = simMy[mi];
      const en = simEn[ei];
      const mySk = me.skills[(round - 1) % Math.max(1, me.skills.length)];
      const enSk = en._trueHiddenSkills[(round - 1) % Math.max(1, en._trueHiddenSkills.length)];
      const myFirst = me.exactStats.speed >= en.exactStats.speed;
      const order = myFirst ? ['me', 'enemy'] : ['enemy', 'me'];
      const turnEvents = [];

      for (const side of order) {
        const att = side === 'me' ? me : en;
        const tgt = side === 'me' ? en : me;
        const sk = side === 'me' ? mySk : enSk;
        if (att.hp <= 0 || tgt.hp <= 0 || !sk) continue;
        const isPhys = sk.category === 'physical';
        const aVal = isPhys ? att.exactStats.physicalAttack : att.exactStats.magicalAttack;
        const dVal = isPhys ? tgt.exactStats.physicalDefense : tgt.exactStats.magicalDefense;
        let eff = 1;
        if (typeof dataApi?.getTypeEff === 'function') {
          eff = dataApi.getTypeEff(sk.elementZh, tgt.typesZh[0], tgt.typesZh[1]);
        } else if (dataApi?.getTypeEn && dataApi?.getEffectiveness) {
          const atkEn = dataApi.getTypeEn(sk.elementZh) || sk.elementZh;
          const d1 = tgt.typesZh[0] ? dataApi.getTypeEn(tgt.typesZh[0]) : null;
          const d2 = tgt.typesZh[1] ? dataApi.getTypeEn(tgt.typesZh[1]) : null;
          eff = dataApi.getEffectiveness(atkEn, d1);
          if (d2) eff *= dataApi.getEffectiveness(atkEn, d2);
        }
        const stab = att.typesZh.includes(sk.elementZh);
        const dmg = calcDamage(aVal, dVal, sk.power || 60, eff, stab, { attackerLevel: 60, hitCount: sk.hitCount || 1 }).min;
        tgt.hp = Math.max(0, tgt.hp - dmg);
        att.energy = Math.max(0, att.energy - (sk.cost || 2));
        turnEvents.push({
          round,
          actorSide: side,
          actorSlot: side === 'me' ? mi : ei,
          targetSide: side === 'me' ? 'enemy' : 'me',
          targetSlot: side === 'me' ? ei : mi,
          skill: sk,
          damage: dmg,
          hpAfter: tgt.hp,
          energyAfter: att.energy,
          eff,
          stab,
          myFirst,
          defeated: tgt.hp <= 0,
        });
      }

      let nextMi = mi;
      let nextEi = ei;
      if (en.hp <= 0 && ei + 1 < simEn.length) nextEi = ei + 1;
      if (me.hp <= 0 && mi + 1 < simMy.length) nextMi = mi + 1;

      steps.push({
        round,
        activeMySlot: mi,
        activeEnemySlot: ei,
        nextMySlot: nextMi,
        nextEnemySlot: nextEi,
        events: turnEvents,
        finished: nextEi >= simEn.length || (en.hp <= 0 && ei + 1 >= simEn.length) || (me.hp <= 0 && mi + 1 >= simMy.length),
        outcome: en.hp <= 0 && ei + 1 >= simEn.length ? 'win' : (me.hp <= 0 && mi + 1 >= simMy.length ? 'loss' : 'ongoing'),
      });

      if (en.hp <= 0) ei++;
      if (me.hp <= 0) mi++;
    }

    return { myTeam, enemyTeam, steps };
  }

  /**
   * Convert current Battle Assistant state into a canonical BattleRecord
   * ready for POST /api/battles/import so assistant data flows into Battle Records!
   */
  function buildBattleRecordFromState(state) {
    const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const id = state.recordId || `assistant-${Date.now()}`;
    const formatPet = (p, side) => {
      const ev = side === 'enemy' && p.estimator ? p.estimator.toBattleRecordEvidence() : null;
      const ivObj = {};
      const natObj = {};
      for (const s of STAT_KEYS) {
        const rk = STAT_TO_RECORD_KEY[s];
        if (side === 'me') {
          ivObj[rk] = { value: p.ivPoints ?? 60, certainty: 'direct', sources: ['对战助手我方配置'] };
          natObj[rk] = { value: natureSignForStat(p.natureId, s), certainty: 'direct', sources: ['对战助手我方配置'] };
        } else if (ev) {
          ivObj[rk] = ev.iv[rk] || { certainty: 'unknown' };
          natObj[rk] = ev.nature[rk] || { certainty: 'unknown' };
        } else {
          ivObj[rk] = { certainty: 'unknown' };
          natObj[rk] = { certainty: 'unknown' };
        }
      }
      const initialSkills = (p.skills || []).map(s => Number(s.id)).filter(n => Number.isInteger(n) && n > 0).slice(0, 4);
      const out = {
        instanceId: p.instanceId || `${side}-${p.slot + 1}`,
        monsterId: Number(p.monsterId) || 0,
        name: p.name || '',
        level: Number(p.level) || 60,
        hpMax: Number(p.maxHp) || 0,
        iv: ivObj,
        nature: natObj,
        constraints: side === 'enemy' && ev ? ev.constraints.slice(0, 32) : [],
      };
      if (initialSkills.length) {
        out.initialSkills = initialSkills;
      }
      return out;
    };

    const mePets = (state.myTeam || []).filter(p => p && p.monsterId > 0).slice(0, 6).map(p => formatPet(p, 'me'));
    const enPets = (state.enemyTeam || []).filter(p => p && p.monsterId > 0).slice(0, 6).map(p => formatPet(p, 'enemy'));

    const events = [];
    let seq = 1;
    // Lead switch-in events
    if (mePets[0]) {
      events.push({
        id: `${id}:lead:me`,
        round: 1,
        seq: seq++,
        kind: 'switch',
        phase: 'executed',
        side: 'me',
        actor: mePets[0].instanceId,
        switchReason: 'lead',
      });
    }
    if (enPets[0]) {
      events.push({
        id: `${id}:lead:enemy`,
        round: 1,
        seq: seq++,
        kind: 'switch',
        phase: 'executed',
        side: 'enemy',
        actor: enPets[0].instanceId,
        switchReason: 'lead',
      });
    }

    for (const log of state.battleLogs || []) {
      const rnd = Math.max(1, Number(log.round) || 1);
      if (log.kind === 'skill' && log.actorInstanceId) {
        const execIdx = seq;
        const skillId = Number(log.skillId) > 0 ? Number(log.skillId) : 0;
        const ev = {
          id: `${id}:ev:${seq++}`,
          round: rnd,
          seq: execIdx,
          execIndex: execIdx,
          kind: 'skill',
          phase: 'executed',
          side: log.side || 'unknown',
          actor: log.actorInstanceId,
          targetSide: log.targetSide || 'unknown',
          target: log.targetInstanceId || '',
          skillClass: log.isCounter ? 'response' : 'ordinary',
        };
        if (skillId > 0) ev.skillId = skillId;
        if (Number.isInteger(log.damage) && log.damage >= 0) ev.damage = log.damage;
        if (Number.isInteger(log.hpAfter) && log.hpAfter >= 0) ev.hpAfter = log.hpAfter;
        if (Number.isInteger(log.energyAfter) && log.energyAfter >= 0) ev.energyAfter = log.energyAfter;
        events.push(ev);
      } else if (log.kind === 'switch' && log.actorInstanceId) {
        events.push({
          id: `${id}:ev:${seq++}`,
          round: rnd,
          seq: seq,
          kind: 'switch',
          phase: 'executed',
          side: log.side || 'unknown',
          actor: log.actorInstanceId,
          switchReason: log.reason || 'self',
        });
      }
    }

    const rounds = Math.max(1, Number(state.currentRound) || 1);
    const outcome = ['win', 'loss', 'draw', 'unknown'].includes(state.outcome) ? state.outcome : 'unknown';

    return {
      version: 1,
      id,
      source: 'battle-assistant-v1',
      mode: 'pvp',
      outcome,
      startedAt: state.startedAt || nowIso,
      endedAt: nowIso,
      rounds,
      sides: {
        me: { pets: mePets },
        enemy: { pets: enPets },
      },
      events,
      quality: {
        roster: { me: mePets.length === 6, enemy: enPets.length === 6 },
        actions: events.length > 2,
        lead: { me: mePets.length > 0, enemy: enPets.length > 0 },
      },
      issues: [],
    };
  }

  return Object.freeze({
    ATTRIBUTION,
    STAT_KEYS,
    STAT_LABEL,
    STAT_TO_RECORD_KEY,
    RECORD_KEY_TO_STAT,
    NATURES,
    NATURE_LIST,
    PRESET_BUFFS,
    natureMultiplier,
    natureSignForStat,
    calcStat,
    calcDamage,
    calcDamageRange,
    koLabel,
    evalTraits,
    NatureEstimator,
    resolveMonster,
    extractMonsterRace,
    extractMonsterTypesZh,
    extractMonsterTrait,
    normalizeSkillDescriptor,
    getMonsterCandidateSkills,
    createTrackedPet,
    aggregateBuffMods,
    calcEffectiveness,
    evaluateActiveMatchup,
    createDemoSession,
    buildBattleRecordFromState,
  });
});
