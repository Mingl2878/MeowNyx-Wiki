'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('../js/battle-assistant-engine.js');
const Page = require('../js/pages/battle-assistant.js');

test('NatureEstimator has all 31 natures and narrows stats by max HP, speed order, and damage', () => {
  assert.equal(Engine.NATURE_LIST.length, 31);
  const race = { hp: 110, physicalAttack: 120, magicalAttack: 80, physicalDefense: 95, magicalDefense: 90, speed: 115 };
  const est = new Engine.NatureEstimator(race, 60);

  // True hidden nature: adamant (+physicalAttack / -magicalAttack) with 60 IV
  const trueStats = {};
  for (const s of Engine.STAT_KEYS) {
    trueStats[s] = Engine.calcStat(s, race[s], 60, Engine.natureMultiplier('adamant', s), 60);
  }

  assert.equal(est.narrowByMaxHp(trueStats.hp), true);
  // HP is neutral (1.0x), so +hp and -hp natures at 60 IV should be excluded from pvp60Natures
  const afterHp = est.summary(true);
  assert.ok(afterHp.natureCount < 31);
  assert.ok(afterHp.candidates.some(n => n.id === 'adamant'));

  // Narrow by speed order: enemy is slower than or equal to trueStats.speed
  assert.equal(est.narrowSpeedByOrder(trueStats.speed, true, true), true);
  const afterSpd = est.summary(true);
  assert.ok(afterSpd.candidates.every(n => n.up !== 'speed'));

  // Narrow enemy attack by observed damage dealt by enemy
  const myDef = 210;
  const obsDmg = Engine.calcDamage(trueStats.physicalAttack, myDef, 90, 1, true, { attackerLevel: 60 }).min;
  assert.equal(est.narrowAttackByDamage('physicalAttack', obsDmg, myDef, 90, 1, true, { attackerLevel: 60 }), true);

  const afterDmg = est.summary(true);
  assert.ok(afterDmg.candidates.every(n => n.up === 'physicalAttack'));
  assert.ok(afterDmg.candidates.some(n => n.id === 'adamant'));

  // Check exported BattleRecord evidence & constraints
  const ev = est.toBattleRecordEvidence();
  assert.equal(ev.nature.attack.certainty, 'unique');
  assert.equal(ev.nature.attack.value, 1); // +20% positive nature on attack
  assert.ok(ev.constraints.length >= 2);
});

test('evalTraits applies passive modifiers accurately', () => {
  const att = { monsterId: 48, level: 60, currentHp: 300, maxHp: 300, speedVal: 260, traitName: '顺风', traitDesc: '翼属性技能威力提升30%' };
  const def = { monsterId: 100, level: 60, currentHp: 350, maxHp: 350, speedVal: 200, traitName: '展翅', traitDesc: '生命回满时，受到的伤害降低50%' };
  const sk = { name: '疾风袭', elementZh: '翼', cost: 3, power: 80 };
  const res = Engine.evalTraits(att, def, sk, false);
  assert.equal(res.effectivePowerPercent, 30);
  assert.equal(res.defenderIndependentMultiplier, 0.5);
  assert.equal(res.notes.length, 2);
});

test('createDemoSession and buildBattleRecordFromState produce valid canonical BattleRecord', () => {
  const mockData = {
    getMonsters: () => [
      { id: 13, name: '火神', base_hp: 102, base_phy_atk: 95, base_mag_atk: 125, base_phy_def: 85, base_mag_def: 95, base_spd: 130, main_type: { name: 'Fire', localized: { zh: '火' } } },
      { id: 48, name: '岚鸟', base_hp: 105, base_phy_atk: 115, base_mag_atk: 75, base_phy_def: 90, base_mag_def: 85, base_spd: 122, main_type: { name: 'Flying', localized: { zh: '翼' } } },
    ],
    getMonsterById: id => id === 13
      ? { id: 13, name: '火神', base_hp: 102, base_phy_atk: 95, base_mag_atk: 125, base_phy_def: 85, base_mag_def: 95, base_spd: 130, main_type: { name: 'Fire', localized: { zh: '火' } } }
      : { id: 48, name: '岚鸟', base_hp: 105, base_phy_atk: 115, base_mag_atk: 75, base_phy_def: 90, base_mag_def: 85, base_spd: 122, main_type: { name: 'Flying', localized: { zh: '翼' } } },
    getMonsterDisplayName: m => m.name,
    getMoves: () => [
      { id: 113, name: '吹火', move_category: 'Magic Attack', power: 80, energy_cost: 2, move_type: { name: 'Fire', localized: { zh: '火' } } },
      { id: 201, name: '俯冲', move_category: 'Physical Attack', power: 85, energy_cost: 2, move_type: { name: 'Flying', localized: { zh: '翼' } } },
    ],
    getMoveName: m => m.name,
    getResolvedWikiData: () => ({ skills: [{ name: '吹火', source: '默认' }, { name: '俯冲', source: '默认' }] }),
    getTypeEn: zh => zh === '火' ? 'Fire' : 'Flying',
    getEffectiveness: () => 1,
  };

  const demo = Engine.createDemoSession(mockData);
  assert.ok(demo.myTeam.length > 0);
  assert.ok(demo.enemyTeam.length > 0);
  assert.ok(demo.steps.length > 0);

  const rec = Engine.buildBattleRecordFromState({
    recordId: 'test-assistant-1',
    currentRound: 3,
    outcome: 'win',
    myTeam: demo.myTeam,
    enemyTeam: demo.enemyTeam,
    battleLogs: [
      { kind: 'skill', round: 1, side: 'me', actorInstanceId: demo.myTeam[0].instanceId, targetSide: 'enemy', targetInstanceId: demo.enemyTeam[0].instanceId, skillId: 113, damage: 120, hpAfter: 250, energyAfter: 8 },
    ],
  });
  assert.equal(rec.version, 1);
  assert.equal(rec.id, 'test-assistant-1');
  assert.equal(rec.outcome, 'win');
  assert.ok(Array.isArray(rec.sides.me.pets));
  assert.ok(Array.isArray(rec.sides.enemy.pets));
  assert.ok(rec.events.some(e => e.kind === 'skill' && e.skillId === 113 && e.damage === 120));
});

test('battle-assistant.css rules are strictly scoped to .battle-assistant-page', () => {
  const css = fs.readFileSync(path.join(__dirname, '../css/battle-assistant.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].flatMap(m => m[1].trim().split(',').map(s => s.trim()));
  assert.ok(selectors.length > 10);
  assert.ok(selectors.every(s => s === '.battle-assistant-page' || s.startsWith('.battle-assistant-page ')), 'All selectors must be scoped to .battle-assistant-page');
  assert.equal(typeof Page.render, 'function');
  assert.equal(typeof Page.onLeave, 'function');

  // Verify full Page.render execution with real RKData.typeBadgeHtml / getTypeIcon contract
  globalThis.RKData = {
    getMonsters: () => [
      { id: 13, name: '火神', localized: { zh: { name: '火神' } }, base_hp: 102, base_phy_atk: 95, base_mag_atk: 125, base_phy_def: 85, base_mag_def: 95, base_spd: 130, main_type: { name: 'Fire', localized: { zh: '火' } } },
      { id: 48, name: '岚鸟', localized: { zh: { name: '岚鸟' } }, base_hp: 105, base_phy_atk: 115, base_mag_atk: 75, base_phy_def: 90, base_mag_def: 85, base_spd: 122, main_type: { name: 'Flying', localized: { zh: '翼' } } },
    ],
    getMonsterById: id => ({ id, name: '火神', localized: { zh: { name: '火神' } }, base_hp: 102, base_phy_atk: 95, base_mag_atk: 125, base_phy_def: 85, base_mag_def: 95, base_spd: 130, main_type: { name: 'Fire', localized: { zh: '火' } } }),
    getMonsterDisplayName: m => m.localized?.zh?.name || m.name,
    getMoves: () => [
      { id: 113, name: '吹火', localized: { zh: { name: '吹火', description: '火系魔法攻击' } }, move_category: 'Magic Attack', power: 80, energy_cost: 2, move_type: { name: 'Fire', localized: { zh: '火' } } },
    ],
    getMoveName: m => m.localized?.zh?.name || m.name,
    getResolvedWikiData: () => ({ skills: [{ name: '吹火', source: '默认' }] }),
    getTypeEn: zh => {
      if (typeof zh !== 'string') throw new TypeError('zh must be string');
      return zh === '火' ? 'Fire' : 'Flying';
    },
    getTypeZh: en => {
      if (typeof en !== 'string') throw new TypeError('en.toLowerCase is not a function');
      return en === 'Fire' ? '火' : '翼';
    },
    getTypeIcon: typeName => {
      if (typeof typeName !== 'string') throw new TypeError('en.toLowerCase is not a function');
      return `assets/icons/type/${typeName.toLowerCase()}.png`;
    },
    typeBadgeHtml: typeName => {
      if (typeof typeName !== 'string') throw new TypeError('en.toLowerCase is not a function');
      return `<span class="type-badge type-${typeName}">${typeName.toLowerCase()}</span>`;
    },
    getTypeEff: () => 1,
  };
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ records: [] }) });

  const container = {
    innerHTML: '',
    querySelector: () => null,
  };
  Page.render(container);
  assert.match(container.innerHTML, /对战助手/);
  assert.match(container.innerHTML, /31 性格联合约束反推/);
  Page.stepDemoTurn();
  assert.match(container.innerHTML, /第 1 回合/);
  Page.onLeave();
});
