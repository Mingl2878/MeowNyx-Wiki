/**
 * data.js — 数据加载与管理层
 * 负责从本地 JSON 加载精灵、技能、属性数据，并提供查询接口
 */
const RKData = (function () {
  let monsters = [];
  let moves = [];
  let types = [];
  let wikiData = {};    // canonical display name -> { monster_id, image, skills }
  let wikiIndex = null; // stable ID + validated legacy-name index
  let typeMap = {};      // name -> type object
  let typeZhMap = {};    // zh name -> type object
  let monsterById = new Map();
  let childIdsByParentId = new Map();
  let loaded = false;
  let catalogRevision = null;
  let catalogRecovery = '';

  async function loadCatalogViews() {
    // The Go host injects this flag. A host failure must not fall back to an old
    // bundled catalog and subsequently overwrite a user's newer data.
    if (typeof window !== 'undefined' && window.__MEOWNYX_NATIVE_CATALOG__ === true) {
      const response = await fetch('/api/catalog/data');
      const data = await response.json();
      if (!response.ok || data.ok !== true || data.format !== 'meownyx-catalog-view/1') {
        throw new Error(data.error || '无法读取当前图鉴版本，已停止加载以保护资料');
      }
      catalogRevision = data.revision;
      catalogRecovery = data.recovery || '';
      return [data.monsters, data.moves, data.types, data.wiki];
    }
    // Pure static previews and developer tools read the same compact catalog.
    // This codec only projects OUR local schema; official importing is pure Go.
    if (typeof CatalogData !== 'undefined') {
      const response = await fetch('data/catalog.json');
      if (response.ok !== false) {
        const views = CatalogData.toLegacy(await response.json());
        return [views.monsters, views.moves, views.types, views.wiki];
      }
      if (response.status !== 404) throw new Error('规范化图鉴读取失败，未退回旧资料');
    }
    // One-time compatibility with older installations and isolated legacy tests.
    return Promise.all([
      fetch('data/monsters.json').then(r => { if (r.ok === false) throw new Error('无法读取精灵资料'); return r.json(); }),
      fetch('data/moves.json').then(r => { if (r.ok === false) throw new Error('无法读取技能资料'); return r.json(); }),
      fetch('data/types.json').then(r => { if (r.ok === false) throw new Error('无法读取属性资料'); return r.json(); }),
      fetch('data/wiki_monster_data.json').then(r => {
        if (r.ok === false) throw new Error('无法读取图鉴技能数据，已停止加载以避免保存空技能');
        return r.json();
      })
    ]);
  }

  /** 属性中文名映射（与 types.json 的 localized.zh 一致） */
  const TYPE_ZH = {
    'Normal': '普', 'Grass': '草', 'Fire': '火', 'Water': '水',
    'Electric': '电', 'Light': '光', 'Dark': '恶', 'Dragon': '龙',
    'Mechanical': '钢', 'Ice': '冰', 'Ground': '地', 'Flying': '翼',
    'Ghost': '幽', 'Poison': '毒', 'Bug': '虫', 'Fighting': '武',
    'Cute': '萌', 'Leader': '首领', 'Illusion': '幻',
    'None': '无'
  };

  /** 属性单字简称（用于 pill 按钮等紧凑显示） */
  const TYPE_SHORT_ZH = {
    'Normal': '普', 'Grass': '草', 'Fire': '火', 'Water': '水',
    'Light': '光', 'Ground': '地', 'Ice': '冰', 'Dragon': '龙',
    'Electric': '电', 'Poison': '毒', 'Bug': '虫', 'Fighting': '武',
    'Flying': '翼', 'Cute': '萌', 'Ghost': '幽', 'Dark': '恶',
    'Mechanical': '钢', 'Illusion': '幻',
    'None': '无'
  };

  /** 中文属性名 → 英文属性名（含简称和全称，用于图标路径和克制计算） */
  const ZH_TO_EN = {
    '普': 'Normal', '普通': 'Normal', '草': 'Grass', '火': 'Fire', '水': 'Water',
    '电': 'Electric', '光': 'Light', '恶': 'Dark', '龙': 'Dragon',
    '钢': 'Mechanical', '机械': 'Mechanical', '冰': 'Ice', '地': 'Ground',
    '翼': 'Flying', '幽': 'Ghost', '毒': 'Poison', '虫': 'Bug', '武': 'Fighting',
    '萌': 'Cute', '幻': 'Illusion',
    '无': 'None', '无属性': 'None'
  };

  /** 所有属性简称列表（用于按钮等UI） */
  const ALL_TYPES = ['普','草','火','水','光','地','冰','龙','电','毒','虫','武','翼','萌','幽','恶','钢','幻'];

  /** 属性 pill 按钮排列顺序（英文属性名） */
  const PILL_ORDER = [
    'Normal', 'Grass', 'Fire', 'Water', 'Light', 'Ground',
    'Ice', 'Dragon', 'Electric', 'Poison', 'Bug', 'Fighting',
    'Flying', 'Cute', 'Ghost', 'Dark', 'Mechanical', 'Illusion'
  ];

  /** 属性简称 → 全称 */
  const TYPE_ZH_FULL = { '普': '普通', '钢': '机械', '无': '无属性' };

  /** 获取精灵中文名（不含形态） */
  function getMonsterName(m) {
    return m.localized?.zh?.name || '';
  }

  /** 获取精灵显示名（含形态后缀） */
  function getMonsterDisplayName(m) {
    const name = m.localized?.zh?.name || '';
    const form = m.form || '';
    if (form && form !== 'default' && form !== 'Original') {
      return `${name}（${form}）`;
    }
    return name;
  }

  /** 获取精灵显示名 HTML（形态后缀灰色小字） */
  function getMonsterDisplayNameHtml(m) {
    const name = m.localized?.zh?.name || '';
    const form = m.form || '';
    if (form && form !== 'default' && form !== 'Original') {
      return `${name}<span class="pet-form-suffix">（${form}）</span>`;
    }
    return name;
  }

  /** 获取技能中文名 */
  function getMoveName(mv) {
    return mv.localized?.zh?.name || '';
  }

  /** 主技能类别的唯一中文映射；不能把状态/防御或未知技能当成物攻。 */
  function getMoveCategoryZh(move) {
    return ({ 'Physical Attack': '物攻', 'Magic Attack': '魔攻', Status: '状态',
      Defense: '防御', 'Conditional Attack': '条件攻击', Energy: '能量' })[move?.move_category] || null;
  }

  function isAttackMove(move) {
    return move?.move_category === 'Physical Attack' || move?.move_category === 'Magic Attack';
  }

  /** 获取技能中文描述 */
  function getMoveDesc(mv) {
    if (mv.localized && mv.localized.zh && mv.localized.zh.description) return mv.localized.zh.description;
    return mv.localized?.zh?.description || '';
  }

  /** 获取属性中文名 */
  function getTypeZh(typeName) {
    return TYPE_ZH[typeName] || typeName;
  }

  /** 获取属性图标路径（接受中文或英文名称，"无"属性使用普通系图标） */
  function getTypeIcon(typeName) {
    if (!typeName) return '';
    const en = ZH_TO_EN[typeName] || typeName;
    if (en === 'None') return `assets/icons/type/normal.png`;
    return `assets/icons/type/${en.toLowerCase()}.png`;
  }

  /** 生成属性徽章 HTML（图标+文字） */
  function typeBadgeHtml(typeName) {
    if (!typeName) return '';
    const zh = getTypeZh(typeName);
    const icon = getTypeIcon(typeName);
    return `<span class="type-badge type-${typeName}"><img src="${icon}" class="type-badge-icon" alt="${zh}">${zh}</span>`;
  }

  /** 获取属性单字简称 */
  function getTypeShortZh(typeName) {
    return TYPE_SHORT_ZH[typeName] || typeName;
  }

  /** 从属性对象获取中文名 */
  function getTypeObjZh(typeObj) {
    if (!typeObj) return null;
    if (typeObj.localized && typeObj.localized.zh) return typeObj.localized.zh;
    return getTypeZh(typeObj.name);
  }

  /** 中文属性名 → 英文属性名 */
  function getTypeEn(zhName) {
    return ZH_TO_EN[zhName] || zhName;
  }

  /** 属性简称 → 全称 */
  function getTypeZhFull(t) {
    return TYPE_ZH_FULL[t] || t;
  }

  /** 多属性克制计算（支持双属性复合，接受中文或英文名称） */
  function getTypeEff(atkType, defType1, defType2) {
    const atkEn = ZH_TO_EN[atkType] || atkType;
    const def1En = ZH_TO_EN[defType1] || defType1;
    let m1 = getEffectiveness(atkEn, def1En);
    if (!defType2) return m1;
    const def2En = ZH_TO_EN[defType2] || defType2;
    let m2 = getEffectiveness(atkEn, def2En);
    const product = m1 * m2;
    if (Math.abs(product - 4.0) < 0.01) return 3.0;
    // 双重抵抗为四分之一；不再转换成三分之一。
    return product;
  }

  /** 获取精灵基础种族值 */
  function getBaseStat(pet, stat) {
    const map = { attack: 'base_phy_atk', magic_attack: 'base_mag_atk', defense: 'base_phy_def', magic_defense: 'base_mag_def', hp: 'base_hp', speed: 'base_spd' };
    return Math.round(pet[map[stat]] || 0);
  }

  /** Species-level default; overrides belong exclusively to configurable species. */
  function getPetLevel(pet, optionalOverride) {
    const policy = typeof PetLevels !== 'undefined' ? PetLevels.config(pet) : null;
    const wolf = typeof PetLevels !== 'undefined' && PetLevels.isWolf(pet, monsters);
    if (!wolf && !(policy ? policy.enabled : pet?.level_configurable === true)) return 60;
    const fallback = wolf ? 60 : policy ? policy.defaultLevel : typeof pet.default_level === 'number' && Number.isFinite(pet.default_level) ? pet.default_level : 99;
    const hasOverride = optionalOverride !== undefined && optionalOverride !== null && optionalOverride !== ''
      && Number.isFinite(Number(optionalOverride));
    return BattleMath.normalizeLevel(hasOverride ? optionalOverride : fallback);
  }

  /** 计算精灵最终属性值；其他页面不传覆盖，特殊精灵使用资料默认等级。 */
  function getPetStat(pet, stat, nature, iv, level) {
    if (!pet) return 0;
    return BattleMath.statFromBase(getBaseStat(pet, stat), stat, nature, iv, getPetLevel(pet, level));
  }

  /** 初始化：加载所有数据 */
  async function init() {
    if (loaded) return;
    try {
      const [monRes, moveRes, typeRes, wikiRes] = await loadCatalogViews();
      monsters = Array.isArray(monRes) ? monRes : (monRes.data || []);
      moves = Array.isArray(moveRes) ? moveRes : (moveRes.data || []);
      types = Array.isArray(typeRes) ? typeRes : (typeRes.data || []);
      wikiIndex = MonsterIdentity.createIndex(monsters, wikiRes);
      wikiData = wikiIndex.wiki;

      // 图片缓存击穿：为所有精灵图片 URL 附加会话级版本参数。
      // 即使 WebView2 残留旧缓存（如头像替换前的旧图），URL 变化后也会强制重新加载。
      const _imgVer = 'v=' + Date.now();
      monsters.forEach(m => { if (m.image) m.image = m.image + '?' + _imgVer; });
      Object.values(wikiData).forEach(wd => { if (wd && wd.image) wd.image = wd.image + '?' + _imgVer; });

      // 构建精灵 ID / 进化子节点索引，供学习面来源解析使用。
      monsterById = new Map(monsters.map(m => [m.id, m]));
      childIdsByParentId = new Map();
      monsters.forEach(m => {
        if (m.evolves_from_id == null) return;
        const children = childIdsByParentId.get(m.evolves_from_id) || [];
        children.push(m.id);
        childIdsByParentId.set(m.evolves_from_id, children);
      });

      // 构建属性映射
      types.forEach(t => {
        typeMap[t.name] = t;
        const zh = getTypeZh(t.name);
        typeZhMap[zh] = t;
      });

      // 添加"无属性"类型（仅木桩使用，不克制任何属性，也不被任何属性克制）
      if (!typeMap['None']) {
        const noneType = {
          id: 0, name: 'None',
          localized: { zh: '无' },
          vulnerable_to: [],
          resistant_to: []
        };
        types.push(noneType);
        typeMap['None'] = noneType;
        typeZhMap['无'] = noneType;
      }

      // 添加自定义"木桩"精灵（全属性100，无属性）
      if (!monsters.find(m => m.id === 9001)) {
        monsters.push({
          id: 9001,
          hidden: true,
          name: 'WoodDummy',
          form: 'default',
          main_type: { id: 0, name: 'None', localized: { zh: '无' }, vulnerable_to: [], resistant_to: [] },
          sub_type: null,
          default_legacy_type: { id: 0, name: 'None', localized: { zh: '无' }, vulnerable_to: [], resistant_to: [] },
          leader_potential: false,
          is_leader_form: false,
          preferred_attack_style: 'Physical',
          localized: { zh: { name: '木桩' } },
          base_hp: 100, base_phy_atk: 100, base_mag_atk: 100, base_phy_def: 100, base_mag_def: 100, base_spd: 100,
          evolves_from_id: null, dex_number: 0,
          trait: { localized: { zh: { name: '无', description: '木桩没有特性。' } }, description: '木桩没有特性。' },
          image: '',
          icon: 'assets/icons/type/normal.png'
        });
      }

      loaded = true;
      console.log(`[RKData] 加载完成: ${monsters.length} 精灵, ${moves.length} 技能, ${types.length} 属性, ${Object.keys(wikiData).length} wiki数据`);
    } catch (err) {
      console.error('[RKData] 数据加载失败:', err);
      throw err;
    }
  }

  /** 获取所有精灵 */
  function getMonsters() { return monsters; }

  /** 获取所有技能 */
  function getMoves() { return moves; }

  /** 获取所有属性 */
  function getTypes() { return types; }

  /** 按ID获取精灵 */
  function getMonsterById(id) {
    return monsters.find(m => m.id === id);
  }

  /** The selected entry's flat, ordered relation list; absent/empty means no members.
   * Includes self/hidden entries for callers to filter, never infers a family from edges. */
  function getEvolutionMembers(monsterOrId) {
    const monster = typeof monsterOrId === 'object' ? monsterOrId : getMonsterById(monsterOrId);
    if (!Array.isArray(monster?.evolution_members)) return [];
    const seen = new Set();
    return monster.evolution_members.map(id => getMonsterById(id)).filter(member => {
      if (!member || seen.has(member.id)) return false;
      seen.add(member.id);
      return true;
    });
  }

  /** Leader transformations are paired by stable ID, not shared names or dex numbers. */
  function getLeaderBase(monsterOrId) {
    const monster = typeof monsterOrId === 'object' ? monsterOrId : getMonsterById(monsterOrId);
    if (!monster || (!monster.is_leader_form && monster.evolution_stage !== '首领形态')
      || monster.leader_of_id == null || monster.leader_of_id === monster.id) return null;
    const base = getMonsterById(monster.leader_of_id);
    return base && !base.is_leader_form && base.evolution_stage !== '首领形态' ? base : null;
  }

  function getLeaderForms(monsterOrId) {
    const monster = typeof monsterOrId === 'object' ? monsterOrId : getMonsterById(monsterOrId);
    if (!monster || monster.is_leader_form || monster.evolution_stage === '首领形态') return [];
    return monsters.filter(member => member.id !== monster.id && member.leader_of_id === monster.id
      && (member.is_leader_form || member.evolution_stage === '首领形态'));
  }

  /** Pure local name matching. Aliases belong to this stable ID, never its learnset parent. */
  function matchesMonsterName(monster, keyword, options = {}) {
    if (!monster) return false;
    const normalize = value => MonsterIdentity.normalizeName(value).toLowerCase();
    const query = normalize(keyword);
    if (!query) return options.exact !== true;
    const names = [getMonsterName(monster), getMonsterDisplayName(monster)];
    const aliases = getExactWikiData(monster)?.aliases;
    if (Array.isArray(aliases)) names.push(...aliases);
    // Do not strip form suffixes or resolve a name back to a guessed monster.
    // Callers making an exact selection must still require one eligible ID.
    return names.some(name => typeof name === 'string' && (options.exact === true ? normalize(name) === query : normalize(name).includes(query)));
  }

  /** 按当前名称、显示名及本ID的历史别名搜索精灵；不重建或修改资料。 */
  function searchMonsters(keyword) {
    if (!keyword) return monsters;
    return monsters.filter(m => matchesMonsterName(m, keyword));
  }

  /** 按属性筛选精灵 */
  function filterMonstersByType(typeName) {
    if (!typeName || typeName === 'all') return monsters;
    return monsters.filter(m =>
      (m.main_type && m.main_type.name === typeName) ||
      (m.sub_type && m.sub_type.name === typeName)
    );
  }

  /** 获取属性克制倍率 */
  function getEffectiveness(atkType, defType) {
    if (!atkType || !defType) return 1.0;
    const defTypeObj = typeMap[defType];
    if (!defTypeObj) return 1.0;
    if (defTypeObj.vulnerable_to && defTypeObj.vulnerable_to.includes(atkType)) return 2.0;
    if (defTypeObj.resistant_to && defTypeObj.resistant_to.includes(atkType)) return 0.5;
    return 1.0;
  }

  /** 计算精灵总种族值 */
  function getTotalStats(m) {
    return (m.base_hp || 0) + (m.base_phy_atk || 0) + (m.base_mag_atk || 0) +
           (m.base_phy_def || 0) + (m.base_mag_def || 0) + (m.base_spd || 0);
  }

  /** 有效种族值统一入口：HP + 较高攻击 + 双防 + 可选速度。 */
  function getEffectiveStats(m) {
    const preferences = typeof AppPreferences === 'undefined' ? null : AppPreferences;
    const policy = preferences?.getEffectiveSpeedPolicy?.() || {
      mode: preferences?.getEffectiveIncludeSpeed?.() === false ? 'exclude' : 'include', threshold: 80
    };
    const speed = m.base_spd || 0;
    const includeSpeed = policy.mode === 'include' || (policy.mode === 'threshold' && speed >= policy.threshold);
    return (m.base_hp || 0) + Math.max(m.base_phy_atk || 0, m.base_mag_atk || 0) +
      (m.base_phy_def || 0) + (m.base_mag_def || 0) + (includeSpeed ? speed : 0);
  }

  /** 获取wiki精灵数据（图片+技能） */
  function getWikiData(name) {
    if (!name) return null;
    // ID 索引兼容历史别名；空壳条目不会遮蔽别名中的完整技能。
    const exact = wikiIndex?.getByName(name);
    if (exact) return exact;
    // 回退：去掉形态后缀（如"霜翼领主（冬天的样子）"→"霜翼领主"）
    const parenIdx = name.search(/[（(]/);
    if (parenIdx > 0) {
      const baseName = name.substring(0, parenIdx).trim();
      if (wikiData[baseName]) return wikiData[baseName];
    }
    return null;
  }

  /**
   * 解析精灵实际使用的学习面来源。
   * 高级形态与地区形态保留独立技能；首领及可唯一确定高级来源的非最终形态继承。
   */
  function getExactWikiData(monster) {
    if (!monster) return null;
    return wikiIndex?.getByMonster(monster) || null;
  }

  function findReachableHighForms(monster) {
    const result = [];
    const queue = [...(childIdsByParentId.get(monster.id) || [])];
    const seen = new Set([monster.id]);
    while (queue.length) {
      const id = queue.shift();
      if (seen.has(id)) continue;
      seen.add(id);
      const child = monsterById.get(id);
      if (!child) continue;
      if (child.evolution_stage === '高级形态' && !child.is_leader_form) result.push(child);
      queue.push(...(childIdsByParentId.get(id) || []));
    }
    return result;
  }

  function resolveSkillSource(monsterOrId) {
    const monster = typeof monsterOrId === 'object' ? monsterOrId : monsterById.get(monsterOrId);
    if (!monster) return { monster: null, sourceMonster: null, wiki: null, reason: 'missing-monster' };
    // 精确键优先；历史冬季形态缺少精确键时保留既有基础名回退兼容性。
    const ownWiki = getExactWikiData(monster) || getWikiData(getMonsterDisplayName(monster));
    if (monster.learnset_mode === 'own') {
      return { monster, sourceMonster: monster, wiki: ownWiki, reason: 'explicit-own' };
    }
    if (monster.learnset_mode === 'inherit') {
      const sourceMonster = monsterById.get(monster.learnset_inherits_from_id) || null;
      const sourceWiki = sourceMonster ? getExactWikiData(sourceMonster) || getWikiData(getMonsterDisplayName(sourceMonster)) : null;
      return { monster, sourceMonster, wiki: sourceWiki, reason: sourceMonster ? 'explicit-inherit' : 'invalid-explicit-source' };
    }
    if (monster.learnset_mode != null) {
      return { monster, sourceMonster: monster, wiki: ownWiki, reason: 'unknown-mode-own-fallback' };
    }
    return resolveLegacySkillSource(monster, ownWiki);
  }

  // Compatibility ONLY for old records without an explicit learning mode. Keep the
  // old directed-edge fallback; neither evolution_members nor leader_of_id grants skills.
  function resolveLegacySkillSource(monster, ownWiki) {
    // 地区主/变体与非首领高级形态使用自身精确技能面。
    if (!monster.is_leader_form && (monster.form_category === '主形态' || monster.form_category === '变体形态' || monster.evolution_stage === '高级形态')) {
      return { monster, sourceMonster: monster, wiki: ownWiki, reason: 'own-form-or-high' };
    }

    // 首领沿上游链寻找第一个高级形态。
    if (monster.is_leader_form || monster.evolution_stage === '首领形态') {
      const seen = new Set([monster.id]);
      let current = monster;
      while (current && current.evolves_from_id != null) {
        current = monsterById.get(current.evolves_from_id);
        if (!current || seen.has(current.id)) break;
        seen.add(current.id);
        if (current.evolution_stage === '高级形态' && !current.is_leader_form) {
          return { monster, sourceMonster: current, wiki: getExactWikiData(current) || getWikiData(getMonsterDisplayName(current)), reason: 'leader-parent-high' };
        }
      }
      return { monster, sourceMonster: monster, wiki: ownWiki, reason: 'leader-own-fallback' };
    }

    const candidates = findReachableHighForms(monster);
    if (candidates.length === 1) {
      const sourceMonster = candidates[0];
      return { monster, sourceMonster, wiki: getExactWikiData(sourceMonster) || getWikiData(getMonsterDisplayName(sourceMonster)), reason: 'unique-high-descendant' };
    }
    if (candidates.length > 1) {
      const main = candidates.find(candidate => candidate.form_category === '主形态');
      if (main) return { monster, sourceMonster: main, wiki: getExactWikiData(main) || getWikiData(getMonsterDisplayName(main)), reason: 'branch-main-form' };
    }
    return { monster, sourceMonster: monster, wiki: ownWiki, reason: candidates.length ? 'branch-own-fallback' : 'own-no-high-descendant' };
  }

  function getResolvedWikiData(monsterOrId) {
    return resolveSkillSource(monsterOrId).wiki;
  }

  /** 技能类型 → 图标文件名 */
  const SKILL_TYPE_ICON_MAP = {
    '物攻': 'physical-attack',
    '魔攻': 'magic-attack',
    '防御': 'defense',
    '状态': 'status',
    '条件攻击': 'conditional-attack',
    '能量': 'energy'
  };

  /**
   * 构建技能卡片 HTML（技能列表/图鉴详情/配队技能选择 共用）
   * @param {object} opts
   * @param {string} opts.name      技能名称
   * @param {string} opts.desc      技能描述
   * @param {string} opts.type      技能类型（物攻/魔攻/状态/防御…）
   * @param {string} opts.element   技能属性（普通/草/火…）
   * @param {number|null} opts.energy  能耗
   * @param {number|null} opts.power   威力（可选）
   * @param {string} opts.extraClass   额外 CSS class（如 'skill-equipped'）
   * @param {string} opts.extraAttrs   额外 data 属性（如 'data-skill-name="xxx"'）
   * @param {string} opts.extraHtml    额外 HTML（如折射说明）
   * @returns {string} HTML
   */
  // Formula-dependent power remains unknown in encyclopaedia cards. Simulation
  // presets are explicit user shortcuts, not replacement canonical move data.
  const BANNED_SKILLS_BY_PET_ID = Object.freeze({
    // 阿布 / 超能阿布：火焰切割，花火
    648: new Set(['火焰切割', '花火']),
    623: new Set(['火焰切割', '花火']),
    // 水蓝蓝 → 波波拉 → 水灵 ⇢ 圣水守护：润泽
    15: new Set(['润泽']),
    16: new Set(['润泽']),
    17: new Set(['润泽']),
    18: new Set(['润泽']),
    // 烈钻鸟 → 长尾火鸟 → 火羽：幽灵爆发
    528: new Set(['幽灵爆发']),
    529: new Set(['幽灵爆发']),
    530: new Set(['幽灵爆发'])
  });

  function isMonsterSkillBanned(petOrId, skillName) {
    const id = typeof petOrId === 'object' ? petOrId?.id : Number(petOrId);
    if (!id || !skillName) return false;
    const set = BANNED_SKILLS_BY_PET_ID[id];
    return !!(set && set.has(String(skillName).trim()));
  }

  function isVariablePowerMove(moveOrName) {
    const move = typeof moveOrName === 'string' ? moves.find(m => getMoveName(m) === moveOrName) : moveOrName;
    return !!move && [10, 35, 70, 376].includes(move.id);
  }

  function buildSkillCardHtml(opts) {
    const { name, desc, type, element, energy, power, extraClass, extraAttrs, extraHtml } = opts;
    const elemIcon = element ? getTypeIcon(element) : '';
    const elemIconHtml = element ? `<img src="${elemIcon}" class="detail-skill-elem-icon" alt="${element}">` : '';
    const typeIconName = SKILL_TYPE_ICON_MAP[type] || '';
    const typeIconHtml = typeIconName ? `<img src="assets/icons/move-sub/${typeIconName}.png" class="detail-skill-type-icon" alt="${type}">` : '';

    // These four formula skills display '?' even if their source holds 0 or 1.
    const unknownPower = isVariablePowerMove(opts.move || name);
    const hasPower = unknownPower || (power != null && power > 0);
    const rightBadge = hasPower
      ? `<span class="detail-skill-tag detail-skill-power">${typeIconHtml}${unknownPower ? '?' : power}</span>`
      : `<span class="detail-skill-tag type-${type || ''}">${typeIconHtml}${type || ''}</span>`;

    return `
      <div class="detail-skill-item ${extraClass || ''}" data-skill-type="${type || ''}" data-skill-elem="${element || ''}" data-skill-energy="${energy != null ? energy : ''}" ${extraAttrs || ''}>
        <img src="assets/monster/skill/${name}.png" class="detail-skill-icon" alt="${name}" loading="lazy" onerror="this.style.display='none'">
        <div class="detail-skill-body">
          <div class="detail-skill-header">
            <span class="detail-skill-name-line">${elemIconHtml}<span class="detail-skill-name">${name}</span></span>
            <span class="detail-skill-tags">
              ${energy != null ? `<span class="detail-skill-tag detail-skill-energy"><img src="assets/icons/move-sub/energy.png" class="detail-skill-type-icon" alt="能耗">${energy}</span>` : ''}
              ${rightBadge}
            </span>
          </div>
          ${desc ? `<span class="detail-skill-desc">${desc}</span>` : ''}
          ${extraHtml || ''}
        </div>
      </div>`;
  }

  /**
   * 提取精灵特性的中文名和描述
   * @param {object} m  精灵对象
   * @returns {{ name: string, desc: string }}
   */
  function getTraitInfo(m) {
    if (!m || !m.trait) return { name: '', desc: '' };
    const zh = m.trait.localized && m.trait.localized.zh;
    const description = (zh && zh.description) || '';
    const notes = typeof m._trait_notes === 'string' ? m._trait_notes : '';
    // Only these reviewed displays omit the heading; other local notes retain provenance.
    const notesPrefix = [129, 467, 468, 469, 509, 510, 646, 647].includes(m.id) ? '\n' : '\n本地补充（非官方图鉴原文）：\n';
    return {
      name: (zh && zh.name) || '',
      desc: description + (notes ? notesPrefix + notes : '')
    };
  }

  /**
   * 构建特性图标 HTML
   * @param {string} traitName       特性名称
   * @param {object} [opts]
   * @param {string} [opts.className]  CSS class（默认 'trait-name-icon'）
   * @param {string} [opts.fallback]   图标加载失败时的回退 src（默认隐藏）
   * @returns {string} HTML
   */
  function traitIconHtml(traitName, opts) {
    opts = opts || {};
    if (!traitName) return '';
    const cls = opts.className || 'trait-name-icon';
    const onerror = opts.fallback
      ? `this.src='${opts.fallback}';this.onerror=null;`
      : `this.style.display='none';this.onerror=null;`;
    return `<img src="assets/monster/trait/${traitName}.png" class="${cls}" alt="${traitName}" loading="lazy" onerror="${onerror}">`;
  }

  /**
   * 构建特性详情 HTML（图鉴详情弹窗 / 技能选择弹窗 共用）
   * @param {string} traitName
   * @param {string} traitDesc
   * @returns {string} HTML
   */
  function traitDescriptionHtml(traitDesc, monsterId) {
    const escaped = String(traitDesc || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (![646, 647].includes(monsterId)) return escaped;
    // Only reviewed dice labels become icons. Source notes remain plain text.
    return escaped.replace(/(点数\d+)[（(](普通|草|火|水|电|光|恶|龙|机械|冰|地|翼|幽|毒|虫|武|萌|幻)[）)]/g, (_, point, type) =>
      `${point}（<img class="trait-point-type-icon" src="${getTypeIcon(type)}" alt="${type}" title="${type}">）`);
  }

  function buildTraitDetailHtml(traitName, traitDesc, monsterId) {
    if (!traitName) return '';
    const descHtml = traitDescriptionHtml(traitDesc, monsterId);
    return `
      <div class="detail-trait-box">
        <div class="detail-trait-head">
          ${traitIconHtml(traitName, { className: 'detail-trait-icon', fallback: 'assets/icons/type/light.png' })}
          <span><span class="detail-trait-name">${traitName}${traitDesc ? ':' : ''}</span>${traitDesc ? ` <span class="detail-trait-desc">${descHtml}</span>` : ''}</span>
        </div>
      </div>`;
  }

  return {
    init,
    getCatalogRevision: () => catalogRevision,
    getCatalogRecovery: () => catalogRecovery,
    getMonsters, getMoves, getTypes,
    getMonsterById, getEvolutionMembers, getLeaderForms, getLeaderBase,
    matchesMonsterName, searchMonsters, filterMonstersByType,
    getEffectiveness, getTypeEff, getTotalStats, getEffectiveStats,
    getBaseStat, getPetStat, getPetLevel,
    getMonsterName, getMonsterDisplayName, getMonsterDisplayNameHtml, getMoveName, getMoveDesc,
    getMoveCategoryZh, isAttackMove,
    getTypeZh, getTypeShortZh, getTypeEn, getTypeZhFull, getTypeObjZh,
    getTypeIcon, typeBadgeHtml,
    getWikiData, getExactWikiData, resolveSkillSource, getResolvedWikiData,
    buildSkillCardHtml, isVariablePowerMove, isMonsterSkillBanned,
    getTraitInfo, traitIconHtml, buildTraitDetailHtml, traitDescriptionHtml,
    TYPE_ZH, TYPE_SHORT_ZH, ZH_TO_EN, ALL_TYPES, TYPE_ZH_FULL, PILL_ORDER,
    get isLoaded() { return loaded; }
  };
})();
