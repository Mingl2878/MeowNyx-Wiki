/**
 * updatedata.js — 数据更新页面
 * 复用 style.css 的控件外观；表单排列只由本页面限定的规则负责。
 */
const UpdateDataPage = (function () {
  let currentTab = 'home';
  let currentEditorMonster = null;
  let editorSkillList = [];   // [{name, source}]
  let addPetSkillList = [];   // [{name, source}]
  let editorTypeSel = new Set();   // 编辑精灵属性选择
  let addPetTypeSel = new Set();   // 新增精灵属性选择
  let editorSearchText = '';        // 保存编辑精灵搜索框文字
  let editorSearchObj = null;       // 保存选中的精灵对象（用于恢复图标）
  // 地区形态 & 进化关系状态
  let editorFormCategory = '无多形态';
  let editorMainFormName = '';
  let editorEvolvesFromID = null;   // 明确普通前置
  let editorLeaderOfID = null;      // 独立首领化来源，不混入普通进化
  let addPetFormCategory = '无多形态';
  let addPetMainFormName = '';
  let addPetEvolvesFromID = null;

  // 数据更新页面专用样式（注入在页面 HTML 中，避免 CSS 缓存问题）
  const PAGE_STYLE = `<style>
    /* 仅数据编辑表单需要换行和120px最小宽度；不得放回共用 .calc-root 布局。 */
    #ud-tab-content .input-row { display: flex; gap: 15px; flex-wrap: wrap; }
    #ud-tab-content .input-group { flex: 1; min-width: 120px; }
    /* 大按钮 */
    .ud-btn-lg {
      padding: 12px 32px !important;
      font-size: 15px !important;
      border-radius: 8px !important;
      box-shadow: 0 2px 8px rgba(0,0,0,0.12);
      min-width: 140px;
      transition: all 0.2s ease;
    }
    .ud-btn-lg:hover {
      transform: translateY(-1px);
      box-shadow: 0 4px 12px rgba(0,0,0,0.18);
    }
    .ud-btn-lg:active {
      transform: translateY(0);
      box-shadow: 0 1px 4px rgba(0,0,0,0.1);
    }
    /* 按钮行靠右 */
    .ud-btn-row { display: flex; gap: 12px; justify-content: flex-end; margin-top: 16px; }
    /* 属性选择网格 — 3行×6个 */
    .ud-type-grid {
      display: grid;
      grid-template-columns: repeat(6, minmax(0, 40px));
      gap: 8px;
      justify-content: center;
    }
    /* 新增/编辑技能属性网格 — 2行×9个 */
    #ud-tab-content #ud-addmove-type-pills.ud-type-grid,
    #ud-tab-content #ud-editmove-type-pills.ud-type-grid {
      grid-template-columns: repeat(9, minmax(0, 40px));
      gap: 6px;
    }
    .ud-type-icon {
      aspect-ratio: 1;
      border-radius: 50%;
      cursor: pointer;
      transition: all 0.3s;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--border);
      background: var(--bg-secondary);
    }
    .ud-type-icon img { width: 26px; height: 26px; object-fit: contain; }
    .ud-type-icon:hover { border-color: var(--text-muted); transform: translateY(-2px); }
    .ud-type-icon.active { transform: scale(1.1); border-color: transparent; }
    .ud-type-icon.active[data-type="Normal"]     { background: #9099a1; }
    .ud-type-icon.active[data-type="Grass"]      { background: #5dbc5d; }
    .ud-type-icon.active[data-type="Fire"]       { background: #e8643c; }
    .ud-type-icon.active[data-type="Water"]      { background: #3d8ee0; }
    .ud-type-icon.active[data-type="Light"]      { background: #e8a73a; }
    .ud-type-icon.active[data-type="Ground"]     { background: #b8865a; }
    .ud-type-icon.active[data-type="Ice"]        { background: #5cc6e8; }
    .ud-type-icon.active[data-type="Dragon"]     { background: #7a5bef; }
    .ud-type-icon.active[data-type="Electric"]   { background: #f0b737; }
    .ud-type-icon.active[data-type="Poison"]     { background: #9555a5; }
    .ud-type-icon.active[data-type="Bug"]        { background: #8a9a30; }
    .ud-type-icon.active[data-type="Fighting"]   { background: #c45a3c; }
    .ud-type-icon.active[data-type="Flying"]     { background: #8aa5e8; }
    .ud-type-icon.active[data-type="Cute"]       { background: #e88ab0; }
    .ud-type-icon.active[data-type="Ghost"]      { background: #6a4a7a; }
    .ud-type-icon.active[data-type="Dark"]       { background: #5a4a6a; }
    .ud-type-icon.active[data-type="Mechanical"] { background: #8895a7; }
    .ud-type-icon.active[data-type="Illusion"]   { background: #d06cf0; }
    /* 进化阶段 pill */
    .ud-evo-pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 8px 24px;
      border-radius: 20px;
      border: 1px solid var(--border);
      background: var(--bg-secondary);
      color: var(--text-secondary);
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.2s ease;
      user-select: none;
    }
    .ud-evo-pill:hover { border-color: var(--text-muted); color: var(--text-primary); }
    .ud-evo-pill.active {
      border-color: transparent;
      background: var(--accent);
      color: #fff;
    }
    .ud-evo-pills { display: flex; gap: 12px; justify-content: center; }
    /* 种族值输入框 — 缩小 */
    .ud-stat-input {
      width: 80px !important;
      padding: 8px 10px !important;
      font-size: 14px !important;
      border: 2px solid var(--border) !important;
      border-radius: 8px !important;
      background: var(--bg-card) !important;
      color: var(--text-primary) !important;
      text-align: center !important;
    }
    .ud-stat-input:focus {
      outline: none;
      border-color: var(--accent) !important;
      box-shadow: 0 0 0 3px rgba(108,92,231,0.1) !important;
    }
    /* 技能卡片 — 删除按钮浮在卡片右上角外侧 */
    .ud-skill-item-wrap { position: relative; }
    .ud-skill-remove {
      position: absolute;
      top: -8px;
      right: -8px;
      z-index: 10;
      line-height: 1;
      width: 22px;
      height: 22px;
      padding: 0;
      font-size: 14px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    #ud-tab-content .detail-skill-tag { margin: 1px !important; }
    #ud-tab-content .detail-skill-item { position: relative !important; padding-right: 22px !important; }
    #ud-tab-content .detail-skill-energy {
      border: 1px solid #ccc !important;
      background: #fff !important;
      color: #000 !important;
      border-radius: 10px !important;
      padding: 1px 8px !important;
      font-size: 11px !important;
      font-weight: 600 !important;
      min-width: 18px !important;
      text-align: center !important;
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 2px !important;
    }
    #ud-tab-content .detail-skill-tag.type-物攻, #ud-tab-content .detail-skill-tag.type-魔攻, #ud-tab-content .detail-skill-tag.type-防御, #ud-tab-content .detail-skill-tag.type-状态 {
      border: 1px solid #ccc !important;
      background: #fff !important;
      color: #000 !important;
      border-radius: 10px !important;
      padding: 1px 8px !important;
      font-size: 11px !important;
      font-weight: 600 !important;
    }
    #ud-tab-content .detail-skill-tag.detail-skill-power {
      border: 1px solid #ccc !important;
      background: #fff !important;
      color: #000 !important;
    }
    /* 技能来源分组 */
    .ud-skill-source-group { margin-bottom: 12px; }
    .ud-skill-source-title {
      font-size: 13px;
      font-weight: 700;
      color: var(--text-primary);
      padding: 4px 12px;
      border: 1px solid var(--border);
      border-radius: 12px;
      display: inline-block;
      margin-bottom: 8px;
    }
    /* Tab 栏 */
    #ud-page .ud-tabs {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      max-width: 100%;
      gap: 8px;
      margin: 0 auto 24px;
      padding: 6px;
      background: var(--bg-secondary);
      border: 1px solid var(--border);
      border-radius: 12px;
      width: fit-content;
    }
    .ud-tab {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 10px 28px;
      border-radius: 8px;
      color: var(--text-secondary);
      font-size: 15px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s ease;
      white-space: nowrap;
      text-decoration: none;
      user-select: none;
    }
    .ud-tab:hover {
      background: var(--bg-hover);
      color: var(--text-primary);
    }
    .ud-tab.active {
      background: var(--accent);
      color: #fff;
      font-weight: 700;
      box-shadow: 0 2px 8px rgba(0,0,0,0.12);
    }
    /* 编辑精灵：两行四卡片网格布局 */
    #ud-tab-content .ud-editor-cards-row {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      margin-bottom: 16px;
      align-items: stretch;
    }
    #ud-tab-content .ud-editor-cards-row > .card {
      display: flex;
      flex-direction: column;
      margin: 0;
      min-width: 0;
    }
    #ud-tab-content .ud-editor-cards-row > .card > .card-body {
      flex: 1;
    }
    /* 编辑精灵：图鉴详情同款种族值条输入框 */
    #ud-tab-content .ud-stats-panel {
      margin-bottom: 18px;
    }
    #ud-tab-content .ud-stat-bar-input {
      width: 52px;
      padding: 2px 6px;
      text-align: right;
      font-weight: 700;
      font-size: 14px;
      color: var(--text-primary);
      background: transparent;
      border: 1px solid transparent;
      border-radius: 6px;
      outline: none;
      transition: all 0.15s ease;
      -moz-appearance: textfield;
    }
    #ud-tab-content .ud-stat-bar-input:hover,
    #ud-tab-content .ud-stat-bar-input:focus {
      background: var(--bg-card);
      border-color: var(--accent);
    }
    #ud-tab-content .ud-stat-bar-input::-webkit-outer-spin-button,
    #ud-tab-content .ud-stat-bar-input::-webkit-inner-spin-button {
      -webkit-appearance: none;
      margin: 0;
    }
  </style>`;

  let manualExpanded = false;

  function render(container) {
    window.CatalogUpdater?.unmount();
    if (currentTab !== 'home') manualExpanded = true;
    container.innerHTML = `<div class="calc-root" id="ud-page"><div class="scroll-container" style="padding:8px 24px 40px;">
      ${PAGE_STYLE}
      <div class="ud-tabs">
        <a class="ud-tab" data-tab="home">自动更新</a>
        <a class="ud-tab" id="ud-manual-toggle" style="${manualExpanded ? 'display:none;' : ''}">手动更新</a>
        <a class="ud-tab ud-manual-sub" data-tab="addPet" style="${manualExpanded ? '' : 'display:none;'}">新增精灵</a>
        <a class="ud-tab ud-manual-sub" data-tab="editor" style="${manualExpanded ? '' : 'display:none;'}">编辑精灵</a>
        <a class="ud-tab ud-manual-sub" data-tab="addMove" style="${manualExpanded ? '' : 'display:none;'}">新增技能</a>
        <a class="ud-tab ud-manual-sub" data-tab="editMove" style="${manualExpanded ? '' : 'display:none;'}">编辑技能</a>
      </div>
      <div id="ud-tab-content"></div>
    </div></div>`;
    bindTabEvents();
    renderTab();
  }

  function bindTabEvents() {
    const manualToggleBtn = document.getElementById('ud-manual-toggle');
    if (manualToggleBtn) {
      manualToggleBtn.addEventListener('click', () => {
        manualExpanded = true;
        if (currentTab === 'home') currentTab = 'addPet';
        updateTabHighlight();
        renderTab();
      });
    }
    document.querySelectorAll('.ud-tab[data-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        // 切换前保存搜索框文字
        const editorInput = document.querySelector('#ud-editor-search-slot .search-bar');
        if (editorInput) editorSearchText = editorInput.value;
        const nextTab = btn.dataset.tab;
        if (nextTab === 'home') {
          manualExpanded = false;
        } else {
          manualExpanded = true;
        }
        currentTab = nextTab;
        updateTabHighlight();
        renderTab();
      });
    });
    updateTabHighlight();
  }

  function updateTabHighlight() {
    const manualToggleBtn = document.getElementById('ud-manual-toggle');
    if (manualToggleBtn) {
      manualToggleBtn.style.display = manualExpanded ? 'none' : '';
    }
    document.querySelectorAll('.ud-manual-sub').forEach(btn => {
      btn.style.display = manualExpanded ? '' : 'none';
    });
    document.querySelectorAll('.ud-tab[data-tab]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === currentTab);
    });
  }

  function renderTab() {
    const el = document.getElementById('ud-tab-content');
    if (!el) return;
    window.CatalogUpdater?.unmount();
    if (typeof CommonUI !== 'undefined') CommonUI.destroyWithin?.(el);
    if (currentTab === 'home')          { el.innerHTML = renderHome();       bindHome(); }
    else if (currentTab === 'editor')   { el.innerHTML = renderEditor();     bindEditor(); if (currentEditorMonster) { editorSkillList = getMonsterSkillNames(currentEditorMonster).slice(); editorTypeSel = new Set(); if (currentEditorMonster.main_type) editorTypeSel.add(currentEditorMonster.main_type.name); if (currentEditorMonster.sub_type) editorTypeSel.add(currentEditorMonster.sub_type.name); renderEditorForm(currentEditorMonster); } }
    else if (currentTab === 'addPet')   { el.innerHTML = renderAddPet();     bindAddPet(); }
    else if (currentTab === 'addMove')  { el.innerHTML = renderAddMove();    bindAddMove(); }
    else if (currentTab === 'editMove') { el.innerHTML = renderEditMove();   bindEditMove(); if (currentEditMove) renderEditMoveForm(currentEditMove); }
  }

  // ─── 通用组件 ───
  const escapeText = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const UD_STAT_ICON_MAP = {
    '生命': 'assets/icons/move/图标 图鉴 生命.png',
    '物攻': 'assets/icons/move-sub/physical-attack.png',
    '魔攻': 'assets/icons/move/图标 图鉴 魔攻.png',
    '物防': 'assets/icons/move/图标 图鉴 物防.png',
    '魔防': 'assets/icons/move/图标 图鉴 魔防.png',
    '速度': 'assets/icons/move/图标 图鉴 速度.png'
  };
  function statBarRow(label, id, val) {
    const num = Number(val) || 0;
    const pct = Math.max(0, Math.min(100, (num / 200) * 100));
    const icon = UD_STAT_ICON_MAP[label] || '';
    return `<div class="detail-stat-bar">
      <div class="detail-stat-left">
        ${icon ? `<img src="${icon}" class="detail-stat-icon" alt="${label}">` : ''}
        <span class="detail-stat-label">${label}</span>
      </div>
      <div class="detail-stat-track"><div class="detail-stat-fill" id="${id}-fill" style="width:${pct}%;"></div></div>
      <input type="number" id="${id}" class="detail-stat-val ud-stat-bar-input" value="${escapeText(num)}" min="0" max="999">
    </div>`;
  }
  function bindStatBarInputs(ids, totalElId, baseMonster) {
    const updateBars = () => {
      const vals = ids.map(id => +(document.getElementById(id)?.value) || 0);
      ids.forEach((id, idx) => {
        const fillEl = document.getElementById(id + '-fill');
        if (fillEl) fillEl.style.width = Math.max(0, Math.min(100, (vals[idx] / 200) * 100)) + '%';
      });
      const totalEl = document.getElementById(totalElId);
      if (totalEl) {
        if (typeof RKData !== 'undefined' && typeof RKData.getEffectiveStats === 'function') {
          const tempPet = {
            ...(baseMonster || {}),
            base_hp: vals[0],
            base_phy_atk: vals[1],
            base_mag_atk: vals[2],
            base_phy_def: vals[3],
            base_mag_def: vals[4],
            base_spd: vals[5],
          };
          totalEl.textContent = String(RKData.getEffectiveStats(tempPet));
        } else {
          const minAtk = Math.min(vals[1], vals[2]);
          totalEl.textContent = String(vals[0] + vals[1] + vals[2] + vals[3] + vals[4] + vals[5] - minAtk);
        }
      }
    };
    ids.forEach(id => {
      document.getElementById(id)?.addEventListener('input', updateBars);
    });
  }
  function statField(label, id, val) {
    return `<div class="input-group" style="flex:1 1 0;min-width:0;">
      <label class="accent-label">${label}</label>
      <input type="number" id="${id}" value="${escapeText(val || 0)}" min="0" max="999">
    </div>`;
  }

  function textField(label, id, val, placeholder) {
    return `<div class="input-group" style="flex:1;">
      <label class="accent-label">${label}</label>
      <input type="text" id="${id}" value="${escapeText(val || '')}" placeholder="${escapeText(placeholder || '')}">
    </div>`;
  }

  function textareaField(label, id, val, placeholder) {
    return `<div class="input-group" style="flex:1 1 100%;">
      <label class="accent-label">${label}</label>
      <textarea id="${id}" rows="3" placeholder="${escapeText(placeholder || '')}">${escapeText(val || '')}</textarea>
    </div>`;
  }

  function selectField(label, id, optionsHtml) {
    return `<div class="input-group">
      <label class="accent-label">${label}</label>
      <select id="${id}">${optionsHtml}</select>
    </div>`;
  }

  // ─── 地区形态选择器 HTML ───
  const FORM_CATEGORIES = [
    { value: '无多形态', label: '无地区形态' },
    { value: '主形态',   label: '主形态' },
    { value: '变体形态', label: '变体形态' },
  ];

  function formCategoryHtml(prefix, currentCat, mainFormName) {
    return `<div class="skill-section">
      <h4>地区形态</h4>
      <div class="ud-evo-pills" id="${prefix}-formcat-pills">
        ${FORM_CATEGORIES.map(c => `<span class="ud-evo-pill ${c.value === currentCat ? 'active' : ''}" data-cat="${c.value}">${c.label}</span>`).join('')}
      </div>
      <div id="${prefix}-mainform-wrap" style="${currentCat === '变体形态' ? '' : 'display:none;'}margin-top:8px;">
        <div class="input-group" style="flex:0 0 auto;min-width:auto;">
          <label class="accent-label">主形态名称</label>
          <input type="text" id="${prefix}-mainform-name" value="${escapeText(mainFormName || '')}" placeholder="填写主形态的形态名，如：蓬松的样子" style="width:260px;padding:8px 12px;border:2px solid var(--border);border-radius:8px;font-size:14px;">
        </div>
      </div>
    </div>`;
  }

  function bindFormCategory(prefix, getCat, setCat, getMainForm, setMainForm) {
    const pills = document.getElementById(prefix + '-formcat-pills');
    if (!pills) return;
    pills.onclick = e => {
      const pill = e.target.closest('.ud-evo-pill');
      if (!pill) return;
      const cat = pill.dataset.cat;
      setCat(cat);
      pills.innerHTML = FORM_CATEGORIES.map(c =>
        `<span class="ud-evo-pill ${c.value === cat ? 'active' : ''}" data-cat="${c.value}">${c.label}</span>`
      ).join('');
      const wrap = document.getElementById(prefix + '-mainform-wrap');
      if (wrap) wrap.style.display = cat === '变体形态' ? '' : 'none';
    };
  }

  // ─── 进化/退化关系选择器 ───
  function evolutionRelHtml(prefix, evolvesFromID, label = '普通进化前置') {
    const hasEvo = evolvesFromID != null;
    let parentName = '';
    if (hasEvo) {
      const parent = RKData.getMonsters().find(m => m.id === evolvesFromID);
      if (parent) parentName = RKData.getMonsterDisplayName(parent);
    }
    return `<div class="skill-section">
      <h4>${escapeText(label)}</h4>
      <div class="ud-evo-pills" id="${prefix}-evorel-pills">
        <span class="ud-evo-pill ${!hasEvo ? 'active' : ''}" data-evo="none">无关联</span>
        <span class="ud-evo-pill ${hasEvo ? 'active' : ''}" data-evo="has">有关联</span>
      </div>
      <div id="${prefix}-evorel-wrap" style="${hasEvo ? '' : 'display:none;'}margin-top:8px;">
        <div style="text-align:center;">
          <div style="margin-bottom:8px;color:var(--text-secondary);font-size:13px;">从下方搜索选择上游（进化前）精灵：</div>
          <div id="${prefix}-evorel-slot" style="position:relative;text-align:center;"></div>
          ${hasEvo && parentName ? `<div style="margin-top:8px;font-size:14px;color:var(--text-primary);">当前上游：<b>${escapeText(parentName)}</b>（ID: ${evolvesFromID}）</div>` : ''}
        </div>
      </div>
    </div>`;
  }

  let evoRelSearchState = {};   // prefix -> { currentParentId, searchBox }

  function bindEvolutionRel(prefix, getEvoID, setEvoID, extraFilter = () => true) {
    const pills = document.getElementById(prefix + '-evorel-pills');
    if (!pills) return;

    evoRelSearchState[prefix] = { currentParentId: getEvoID() };

    pills.onclick = e => {
      const pill = e.target.closest('.ud-evo-pill');
      if (!pill) return;
      const has = pill.dataset.evo === 'has';
      const wrap = document.getElementById(prefix + '-evorel-wrap');
      if (!has) {
        setEvoID(null);
        evoRelSearchState[prefix].currentParentId = null;
        if (wrap) wrap.style.display = 'none';
        pills.innerHTML = `<span class="ud-evo-pill active" data-evo="none">无关联</span><span class="ud-evo-pill" data-evo="has">有关联</span>`;
      } else {
        if (wrap) wrap.style.display = '';
        pills.innerHTML = `<span class="ud-evo-pill" data-evo="none">无关联</span><span class="ud-evo-pill active" data-evo="has">有关联</span>`;
        // 创建搜索框
        const slot = document.getElementById(prefix + '-evorel-slot');
        if (slot) {
          slot.innerHTML = '';
          const sb = CommonUI.createSearchBox({
            placeholder: '搜索关联来源...',
            limit: 15,
            extraFilter,
            onSelect: (pet) => {
              setEvoID(pet.id);
              evoRelSearchState[prefix].currentParentId = pet.id;
              const pname = RKData.getMonsterDisplayName(pet);
              const info = document.createElement('div');
              info.style.cssText = 'margin-top:8px;font-size:14px;color:var(--text-primary);';
              info.innerHTML = `当前上游：<b>${escapeText(pname)}</b>（ID: ${pet.id}）`;
              slot.innerHTML = '';
              slot.appendChild(sb.wrapper);
              slot.appendChild(info);
              sb.setValue(pname);
            },
            renderItem: CommonUI.monsterRenderItem(null)
          });
          if (sb && sb.wrapper) slot.appendChild(sb.wrapper);
        }
      }
    };

    // 如果初始有关联，创建搜索框
    if (getEvoID() != null) {
      const slot = document.getElementById(prefix + '-evorel-slot');
      if (slot) {
        const sb = CommonUI.createSearchBox({
          placeholder: '搜索关联来源...',
          limit: 15,
          extraFilter,
          onSelect: (pet) => {
            setEvoID(pet.id);
            evoRelSearchState[prefix].currentParentId = pet.id;
            const pname = RKData.getMonsterDisplayName(pet);
            const info = document.createElement('div');
            info.style.cssText = 'margin-top:8px;font-size:14px;color:var(--text-primary);';
            info.innerHTML = `当前上游：<b>${escapeText(pname)}</b>（ID: ${pet.id}）`;
            slot.innerHTML = '';
            slot.appendChild(sb.wrapper);
            slot.appendChild(info);
            sb.setValue(pname);
          },
          renderItem: CommonUI.monsterRenderItem(null)
        });
        if (sb && sb.wrapper) {
          slot.appendChild(sb.wrapper);
          if (evoRelSearchState[prefix].currentParentId != null) {
            const parent = RKData.getMonsters().find(m => m.id === evoRelSearchState[prefix].currentParentId);
            if (parent) sb.setValue(RKData.getMonsterDisplayName(parent));
          }
        }
      }
    }
  }

  function typeOptions() {
    return RKData.getTypes().map(t =>
      `<option value="${t.name}">${RKData.getTypeZh(t.name)}</option>`
    ).join('');
  }

  // ─── 技能列表渲染（复用技能列表页面的 .detail-skill-item 样式）───
  const CATEGORY_MAP = { 'Physical Attack':'物攻', 'Magic Attack':'魔攻', 'Status':'状态', 'Defense':'防御' };
  
  function findMoveByName(name) {
    return RKData.getMoves().find(mv => RKData.getMoveName(mv) === name);
  }

  function getMoveField(name, field) {
    const mv = findMoveByName(name);
    if (!mv) return '';
    if (field === 'type') return CATEGORY_MAP[mv.move_category] || '';
    if (field === 'element') return (mv.move_type && mv.move_type.localized && mv.move_type.localized.zh) || (mv.move_type && mv.move_type.name) || '';
    if (field === 'energy') return mv.energy_cost;
    if (field === 'power') return mv.power;
    if (field === 'desc') return RKData.getMoveDesc(mv);
    return '';
  }

  // 技能来源分组顺序
  const SKILL_SOURCE_ORDER = ['默认', '血脉', '技能石', '传说'];
  const SKILL_SOURCE_LABEL = { '默认': '基础技能', '血脉': '血脉技能', '技能石': '技能石', '传说': '传说技能' };

  function getMonsterSkillNamesWithSource(m) {
    const wd = RKData.getResolvedWikiData(m);
    if (wd && wd.skills) return wd.skills.map(s => ({ name: s.name, source: s.source || '默认' }));
    return [];
  }

  function skillListHtml(skills) {
    if (!skills || skills.length === 0)
      return '<div class="empty-state" style="padding:16px;">暂无技能</div>';
    // 按 source 分组（skills 为 [{name, source}]）
    const groups = {};
    skills.forEach((s, idx) => {
      const src = s.source || '默认';
      if (!groups[src]) groups[src] = [];
      groups[src].push({ name: s.name, idx });
    });
    // 按 SKILL_SOURCE_ORDER 排序
    const orderedSources = [...SKILL_SOURCE_ORDER.filter(s => groups[s]), ...Object.keys(groups).filter(s => !SKILL_SOURCE_ORDER.includes(s))];
    return orderedSources.map(src => {
      const label = SKILL_SOURCE_LABEL[src] || src;
      const items = groups[src];
      return `<div class="ud-skill-source-group">
        <div class="ud-skill-source-title">${escapeText(label)} (${items.length})</div>
        <div class="detail-skill-list" style="grid-template-columns: repeat(4, 1fr); gap: 8px;">${items.map(({ name, idx }) => {
          const mv = findMoveByName(name);
          const card = RKData.buildSkillCardHtml({
            name: name,
            desc: mv ? RKData.getMoveDesc(mv) : '',
            type: mv ? (CATEGORY_MAP[mv.move_category] || '') : '',
            element: mv ? ((mv.move_type && mv.move_type.localized && mv.move_type.localized.zh) || (mv.move_type && mv.move_type.name) || '') : '',
            energy: mv ? mv.energy_cost : null,
            power: mv ? mv.power : null,
            extraAttrs: `data-skill-idx="${idx}"`,
            extraHtml: `<button type="button" class="btn btn-danger btn-sm ud-skill-remove" data-idx="${idx}">×</button>`
          });
          return card;
        }).join('')}</div>
      </div>`;
    }).join('');
  }

  function findSkillSource(name) {
    // 从 wiki 数据中查找技能来源
    const allMonsters = RKData.getMonsters();
    for (const m of allMonsters) {
      const wd = RKData.getResolvedWikiData(m);
      if (wd && wd.skills) {
        const skill = wd.skills.find(s => s.name === name);
        if (skill) return skill.source || '默认';
      }
    }
    return null;
  }

  function getMonsterSkillNames(m) {
    const wd = RKData.getResolvedWikiData(m);
    if (wd && wd.skills) return wd.skills.map(s => ({ name: s.name, source: s.source || '默认' }));
    return [];
  }

  // ─── 属性选择器（使用页面专用 .ud-type-grid + .ud-type-icon 样式）───
  function renderTypePills(containerId, selSet, maxCount) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.className = 'ud-type-grid';
    const allTypes = RKData.ALL_TYPES;
    container.innerHTML = allTypes.map(t => {
      const enName = RKData.getTypeEn(t) || t;
      const icon = RKData.getTypeIcon(t);
      const active = selSet.has(enName) ? 'active' : '';
      return `<div class="ud-type-icon ${active}" data-type="${enName}"><img src="${icon}" alt="${t}"></div>`;
    }).join('');
    container.onclick = e => {
      const icon = e.target.closest('.ud-type-icon');
      if (!icon) return;
      const type = icon.dataset.type;
      if (selSet.has(type)) {
        selSet.delete(type);
      } else {
        if (selSet.size >= maxCount) {
          const first = selSet.values().next().value;
          selSet.delete(first);
        }
        selSet.add(type);
      }
      renderTypePills(containerId, selSet, maxCount);
    };
  }

  // ─── 进化阶段 pill 选择器（单选，使用页面专用 .ud-evo-pill 样式）───
  let evoStageValue = '';
  function renderEvoPills(containerId, stages, currentVal) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.className = 'ud-evo-pills';
    evoStageValue = currentVal || stages[0];
    container.innerHTML = stages.map(s =>
      `<span class="ud-evo-pill ${s === evoStageValue ? 'active' : ''}" data-stage="${s}">${s}</span>`
    ).join('');
    container.onclick = e => {
      const pill = e.target.closest('.ud-evo-pill');
      if (!pill) return;
      evoStageValue = pill.dataset.stage;
      container.innerHTML = stages.map(s =>
        `<span class="ud-evo-pill ${s === evoStageValue ? 'active' : ''}" data-stage="${s}">${s}</span>`
      ).join('');
    };
  }
  function getEvoValue() { return evoStageValue; }

  // 技能来源选项
  const SKILL_SOURCE_SELECT = [
    { value: '默认', label: '基础技能' },
    { value: '血脉', label: '血脉技能' },
    { value: '技能石', label: '技能石' },
    { value: '传说', label: '传说技能' },
  ];

  // ─── 技能搜索添加器（带来源选择）───
  function bindSkillAdder(slotId, listId, skillArr) {
    const slot = document.getElementById(slotId);
    if (!slot) return;
    // 来源选择按钮组
    let currentSource = '默认';
    const sourceBar = document.createElement('div');
    sourceBar.style.cssText = 'display:flex;gap:8px;margin-bottom:8px;justify-content:center;';
    sourceBar.innerHTML = SKILL_SOURCE_SELECT.map(s =>
      `<span class="ud-evo-pill ${s.value === currentSource ? 'active' : ''}" data-source="${s.value}" style="padding:6px 16px;font-size:13px;">${s.label}</span>`
    ).join('');
    sourceBar.onclick = e => {
      const pill = e.target.closest('.ud-evo-pill');
      if (!pill) return;
      currentSource = pill.dataset.source;
      sourceBar.innerHTML = SKILL_SOURCE_SELECT.map(s =>
        `<span class="ud-evo-pill ${s.value === currentSource ? 'active' : ''}" data-source="${s.value}" style="padding:6px 16px;font-size:13px;">${s.label}</span>`
      ).join('');
    };

    const searchWrapper = document.createElement('div');
    searchWrapper.style.cssText = 'text-align:center;';
    searchWrapper.appendChild(sourceBar);

    const searchBox = CommonUI.createSearchBox({
      placeholder: '输入技能名称搜索...',
      limit: 10,
      showIcon: true,
      search: (kw) => {
        const allMoves = RKData.getMoves();
        return allMoves.filter(mv => {
          const name = RKData.getMoveName(mv);
          return name.toLowerCase().includes(kw) && !skillArr.some(s => s.name === name);
        }).slice(0, 10).map(mv => {
          const name = RKData.getMoveName(mv);
          return { id: name, name: name, icon: `assets/monster/skill/${name}.png` };
        });
      },
      onSelect: (item) => {
        skillArr.push({ name: item.name, source: currentSource });
        document.getElementById(listId).innerHTML = skillListHtml(skillArr);
      }
    });
    if (searchBox && searchBox.wrapper) searchWrapper.appendChild(searchBox.wrapper);
    slot.appendChild(searchWrapper);
  }

  // ─── Tab 1: 更新与工具 ───
  let localSourcePathDraft = '';
  let localAesKeyDraft = '';

  function renderHome() {
    return `<div class="card ud-local-pak-panel" id="ud-local-pak-card">
      <div class="ud-local-pak-header">
        <h3>从本地游戏客户端 Pak / 解包表更新</h3>
      </div>
      <div class="ud-local-pak-row">
        <input type="text" id="ud-local-source-path" value="${escapeText(localSourcePathDraft)}" placeholder="输入《洛克王国：世界》客户端 Paks 目录、已解包 Bin 目录或 JSON 配置表目录...">
        <button type="button" class="btn btn-secondary" id="ud-local-detect-btn">自动探测客户端</button>
        <button type="button" class="btn btn-primary" id="ud-local-check-btn">检查本地客户端更新</button>
      </div>
      <p class="ud-local-pak-hint" id="ud-local-pak-status">支持直接选择游戏安装目录下的 Win64\\NRC\\Content\\Paks，或包含 BinDataCompressed / PETBASE_CONF 的解包目录；检查后在下方候选列表中核对并确认应用。</p>
    </div>
    <div id="ud-official-catalog" class="card"><p>正在载入官方图鉴更新工具…</p></div>`;
  }
  function bindHome() {
    const pathInput = document.getElementById('ud-local-source-path');
    const aesInput = document.getElementById('ud-local-aes-key');
    const detectBtn = document.getElementById('ud-local-detect-btn');
    const checkLocalBtn = document.getElementById('ud-local-check-btn');
    const applyLocalBtn = document.getElementById('ud-local-apply-btn');
    const reloadLocalBtn = document.getElementById('ud-local-reload-btn');
    const statusText = document.getElementById('ud-local-pak-status');
    if (applyLocalBtn) {
      applyLocalBtn.addEventListener('click', () => {
        if (window.CatalogUpdater && typeof window.CatalogUpdater.apply === 'function') {
          void window.CatalogUpdater.apply();
        }
      });
    }
    if (reloadLocalBtn) {
      reloadLocalBtn.addEventListener('click', () => {
        if (window.CatalogUpdater && typeof window.CatalogUpdater.reload === 'function') {
          void window.CatalogUpdater.reload();
        }
      });
    }
    if (pathInput) {
      pathInput.addEventListener('input', () => { localSourcePathDraft = pathInput.value; });
    }
    if (aesInput) {
      aesInput.addEventListener('input', () => { localAesKeyDraft = aesInput.value; });
    }
    const fetchLocalInfo = async (fillInput) => {
      try {
        const res = await fetch('/api/catalog/update/local-info', { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) return;
        const info = await res.json();
        if (info && info.detected_game_path && pathInput && (fillInput || !pathInput.value.trim())) {
          pathInput.value = info.detected_game_path;
          localSourcePathDraft = info.detected_game_path;
          if (statusText) statusText.textContent = '已自动检测到本机客户端 Paks 目录：' + info.detected_game_path;
        } else if (fillInput && statusText) {
          statusText.textContent = info?.detected_game_path
            ? '已填入本机客户端路径：' + info.detected_game_path
            : '未在常见盘符检测到默认游戏目录，请手动粘贴游戏 Paks 目录或已解包 Bin 目录路径。';
        }
      } catch (_) {}
    };
    if (detectBtn) {
      detectBtn.addEventListener('click', () => { void fetchLocalInfo(true); });
    }
    if (typeof env === 'undefined' && typeof window !== 'undefined' && typeof window.fetch === 'function') {
      try { void fetchLocalInfo(false); } catch (_) {}
    }
    if (checkLocalBtn) {
      checkLocalBtn.addEventListener('click', async () => {
        if (!window.CatalogUpdater || typeof window.CatalogUpdater.checkLocal !== 'function') {
          if (statusText) statusText.textContent = '更新组件未载入，请保留完整程序文件后重试。';
          return;
        }
        const chosenPath = pathInput ? pathInput.value.trim() : '';
        const chosenAes = aesInput ? aesInput.value.trim() : '';
        checkLocalBtn.disabled = true;
        if (statusText) statusText.textContent = '正在启动本地客户端配置表解包与差异检查，请稍候在下方查看候选预览…';
        try {
          const ok = await window.CatalogUpdater.checkLocal(chosenPath, chosenAes);
          if (statusText) {
            statusText.textContent = ok
              ? '本地客户端检查请求已提交，请在下方核对差异候选项并点击“确认并应用”。'
              : '本地检查未能完成，请查看下方错误说明或确认所选目录有效。';
          }
        } finally {
          checkLocalBtn.disabled = false;
        }
      });
    }
    const host = document.getElementById('ud-official-catalog');
    if (!host) return;
    if (window.CatalogUpdater) void window.CatalogUpdater.mount(host);
    else host.textContent = '官方图鉴更新组件未载入，请保留完整程序文件后重试。此时不会更新任何资料，仍可进入手工 Tab。';
  }

  // ─── Tab 2: 编辑精灵 ───
  function renderEditor() {
    return `<div style="width:100%;">
      <div class="card" style="margin-bottom:16px;">
        <div class="card-header"><h3>搜索精灵</h3></div>
        <div class="card-body" style="padding:20px;">
          <div id="ud-editor-search-slot" style="position:relative;"></div>
        </div>
      </div>
      <div id="ud-editor-form"></div>
    </div>`;
  }

  function bindEditor() {
    const slot = document.getElementById('ud-editor-search-slot');
    if (!slot) return;
    const searchBox = CommonUI.createSearchBox({
      placeholder: '搜索精灵名称...',
      limit: 20,
      onSelect: (pet) => {
        currentEditorMonster = pet;
        editorSearchText = RKData.getMonsterDisplayName(pet);
        editorSkillList = getMonsterSkillNames(pet).slice();
        editorTypeSel = new Set();
        if (pet.main_type) editorTypeSel.add(pet.main_type.name);
        if (pet.sub_type) editorTypeSel.add(pet.sub_type.name);
        renderEditorForm(pet);
      },
      renderItem: CommonUI.monsterRenderItem(null)
    });
    if (searchBox && searchBox.wrapper) {
      slot.appendChild(searchBox.wrapper);
      // 恢复搜索框文字
      if (editorSearchText) {
        searchBox.setValue(editorSearchText);
      }
    }
  }

  function editorLevelSettings(m) {
    const policy = PetLevels.config(m);
    return { enabled: m.level_configurable === true, default: policy.defaultLevel, min: policy.min, max: policy.max, step: policy.step };
  }
  function levelSettingsHtml(settings) {
    return `<div class="skill-section ud-level-settings"><h4>等级调节</h4>
      <label class="ud-level-enable"><input type="checkbox" id="ud-level-enabled" ${settings.enabled ? 'checked' : ''}>手动开启（特性含“等级”时自动开启）</label>
      <div id="ud-level-options-wrap" style="${settings.enabled ? 'margin-top:10px;' : 'display:none;margin-top:10px;'}">
        <div class="input-row">${[['默认等级','default',99],['最低等级','min',99],['最高等级','max',99],['步进','step',98]].map(([label,key,max]) => `<div class="input-group"><label for="ud-level-${key}">${label}</label><input type="number" id="ud-level-${key}" min="1" max="${max}" step="1" value="${settings[key]}"></div>`).join('')}</div>
        <small>以默认等级为步进基准，保留范围两端。</small>
      </div></div>`;
  }
  function readEditorLevelSettings() {
    const result = { enabled: document.getElementById('ud-level-enabled').checked };
    for (const key of ['default','min','max','step']) result[key] = Number(document.getElementById('ud-level-' + key).value);
    PetLevels.steps({ min: result.min, max: result.max, step: result.step, defaultLevel: result.default });
    return result;
  }

  function renderEditorForm(m) {
    const el = document.getElementById('ud-editor-form');
    if (!el || !m) return;
    const skillsLoaded = Array.isArray(RKData.getResolvedWikiData(m)?.skills);
    const originalSkillList = JSON.stringify(editorSkillList);
    const initialLevels = editorLevelSettings(m);
    const traitName = (m.trait && m.trait.localized && m.trait.localized.zh && m.trait.localized.zh.name) || '';
    const traitDesc = (m.trait && m.trait.localized && m.trait.localized.zh && m.trait.localized.zh.description) || '';

    // 读取当前精灵的形态和进化数据
    editorFormCategory = m.form_category || '无多形态';
    editorMainFormName = m.main_form_name || '';
    editorEvolvesFromID = m.evolves_from_id ?? null;
    editorLeaderOfID = m.leader_of_id ?? null;
    const originalPredecessor = editorEvolvesFromID;
    const originalLeaderBase = editorLeaderOfID;
    const memberText = Array.isArray(m.evolution_members)
      ? m.evolution_members.map(id => { const pet = RKData.getMonsters().find(item => item.id === id); return pet ? RKData.getMonsterDisplayName(pet) : `ID ${id}`; }).join('、') || '无'
      : '未提供';

    const initialEff = typeof RKData !== 'undefined' && typeof RKData.getEffectiveStats === 'function'
      ? RKData.getEffectiveStats(m)
      : (m.base_hp + m.base_phy_atk + m.base_mag_atk + m.base_phy_def + m.base_mag_def + m.base_spd - Math.min(m.base_phy_atk, m.base_mag_atk));

    el.innerHTML = `<div class="ud-editor-cards-row">
      <!-- 卡片 1：精灵ID、种族值、属性 -->
      <div class="card">
        <div class="card-header" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <h3>${escapeText(RKData.getMonsterDisplayName(m))}</h3>
          <span style="font-size:13px;font-weight:700;color:var(--text-secondary);">ID: ${escapeText(m.id)}${m.dex_number ? ` · #${escapeText(m.dex_number)}` : ''}</span>
        </div>
        <div class="card-body" style="padding:20px;">
          <div class="detail-stats-panel ud-stats-panel">
            <div class="detail-stats-header">
              <div class="detail-stats-title-wrap">
                <img src="assets/icons/move/图标 图鉴 有效种族值.png" class="detail-stats-title-icon" alt="有效种族值">
                <span class="detail-stats-title">有效种族值</span>
              </div>
              <span class="detail-stats-total" id="ud-editor-eff-total">${initialEff}</span>
            </div>
            <div class="detail-stats-body">
              ${statBarRow('生命','ud-base_hp',m.base_hp)}
              ${statBarRow('物攻','ud-base_phy_atk',m.base_phy_atk)}
              ${statBarRow('魔攻','ud-base_mag_atk',m.base_mag_atk)}
              ${statBarRow('物防','ud-base_phy_def',m.base_phy_def)}
              ${statBarRow('魔防','ud-base_mag_def',m.base_mag_def)}
              ${statBarRow('速度','ud-base_spd',m.base_spd)}
            </div>
          </div>
          <div class="skill-section" style="margin-bottom:0;">
            <h4>属性（最多2个）</h4>
            <div id="ud-editor-type-pills"></div>
          </div>
        </div>
      </div>

      <!-- 卡片 2：进化阶段、地区形态、进化关联成员、普通进化前置 -->
      <div class="card">
        <div class="card-header"><h3>进化与形态</h3></div>
        <div class="card-body" style="padding:20px;">
          <div class="skill-section">
            <h4>进化阶段</h4>
            <div id="ud-evo-pills"></div>
          </div>
          ${formCategoryHtml('ud-editor', editorFormCategory, editorMainFormName)}
          <div class="skill-section"><h4>进化关联成员</h4><p>${escapeText(memberText)}</p></div>
          ${evolutionRelHtml('ud-editor', editorEvolvesFromID)}
          ${m.is_leader_form || editorLeaderOfID != null ? evolutionRelHtml('ud-editor-leader', editorLeaderOfID, '首领化来源') : ''}
        </div>
      </div>

      <!-- 卡片 3：特性、等级调节 -->
      <div class="card">
        <div class="card-header"><h3>特性与等级</h3></div>
        <div class="card-body" style="padding:20px;">
          <div class="skill-section">
            <h4>特性</h4>
            <div class="input-row">
              ${textField('特性名称','ud-trait-name',traitName,'特性名称')}
            </div>
            <div class="input-row" style="margin-top:8px;">
              ${textareaField('特性描述','ud-trait-desc',traitDesc,'特性描述')}
            </div>
          </div>
          ${levelSettingsHtml(initialLevels)}
        </div>
      </div>
    </div>

    <!-- 第二行 卡片 4：技能列表 -->
    <div class="card">
      <div class="card-header"><h3>技能列表</h3></div>
      <div class="card-body" style="padding:20px;">
        <div id="ud-save-result" style="margin-bottom:12px;"></div>
        <div class="input-row" style="margin-bottom:12px;">
          <div class="input-group" style="flex:1;">
            <div id="ud-editor-skill-slot" style="position:relative;"></div>
          </div>
        </div>
        ${skillsLoaded ? '' : '<p style="color:var(--danger);">技能数据未成功关联；保存其他资料不会覆盖技能。请先修复数据后再编辑技能。</p>'}
        <div id="ud-editor-skill-list" class="ud-skill-list">${skillListHtml(editorSkillList)}</div>
        <div class="ud-btn-row">
          <button type="button" class="btn btn-primary ud-btn-lg" id="ud-save-btn">保存修改</button>
          <button type="button" class="btn btn-secondary ud-btn-lg" id="ud-reset-btn">重置</button>
        </div>
      </div>
    </div>`;

    // 实时联动种族值进度条与有效种族值
    bindStatBarInputs(
      ['ud-base_hp', 'ud-base_phy_atk', 'ud-base_mag_atk', 'ud-base_phy_def', 'ud-base_mag_def', 'ud-base_spd'],
      'ud-editor-eff-total',
      m
    );
    // 等级调节勾选时才展开选项
    const lvEnableCheckbox = document.getElementById('ud-level-enabled');
    const lvOptionsWrap = document.getElementById('ud-level-options-wrap');
    if (lvEnableCheckbox && lvOptionsWrap) {
      lvEnableCheckbox.addEventListener('change', () => {
        lvOptionsWrap.style.display = lvEnableCheckbox.checked ? '' : 'none';
      });
    }
    // 属性 pill
    renderTypePills('ud-editor-type-pills', editorTypeSel, 2);
    // 进化阶段 pill
    const editorStages = ['基础形态','高级形态','首领形态'];
    if (m.evolution_stage === '未确认') editorStages.push('未确认');
    renderEvoPills('ud-evo-pills', editorStages, m.evolution_stage);
    // 地区形态
    bindFormCategory('ud-editor',
      () => editorFormCategory, v => editorFormCategory = v,
      () => editorMainFormName, v => editorMainFormName = v);
    // 进化关系
    bindEvolutionRel('ud-editor',
      () => editorEvolvesFromID, v => editorEvolvesFromID = v,
      candidate => candidate.id !== m.id && (!Array.isArray(m.evolution_members) || m.evolution_members.includes(candidate.id)));
    bindEvolutionRel('ud-editor-leader',
      () => editorLeaderOfID, v => editorLeaderOfID = v,
      candidate => candidate.id !== m.id && !candidate.is_leader_form && candidate.evolution_stage !== '首领形态');
    // 技能搜索
    bindSkillAdder('ud-editor-skill-slot', 'ud-editor-skill-list', editorSkillList);

    // 技能删除
    document.getElementById('ud-editor-skill-list').addEventListener('click', e => {
      const rm = e.target.closest('.ud-skill-remove');
      if (rm) { editorSkillList.splice(+rm.dataset.idx, 1); document.getElementById('ud-editor-skill-list').innerHTML = skillListHtml(editorSkillList); }
    });

    // 保存
    document.getElementById('ud-save-btn').addEventListener('click', async () => {
      const r = document.getElementById('ud-save-result');
      const typeArr = [...editorTypeSel];
      let levels;
      try { levels = readEditorLevelSettings(); } catch (err) { if (r) r.textContent = err.message; return; }
      const skillsChanged = JSON.stringify(editorSkillList) !== originalSkillList;
      if (skillsChanged && !skillsLoaded) {
        if (r) r.textContent = '技能数据未成功关联，已阻止覆盖。请修复数据并刷新后重试。';
        return;
      }
      const allowEmptySkills = skillsChanged && editorSkillList.length === 0;
      if (allowEmptySkills && !window.confirm('确认清空这只精灵的全部技能？此操作只修改当前精灵，不会清空它的进化来源。')) return;
      const payload = {
        // Version belongs to the data currently loaded by RKData, never to the latest update status.
        ...(typeof RKData !== 'undefined' && RKData.getCatalogRevision ? { base_revision: RKData.getCatalogRevision?.() || null } : {}),
        id: m.id,
        base_hp: +document.getElementById('ud-base_hp').value || 0,
        base_phy_atk: +document.getElementById('ud-base_phy_atk').value || 0,
        base_mag_atk: +document.getElementById('ud-base_mag_atk').value || 0,
        base_phy_def: +document.getElementById('ud-base_phy_def').value || 0,
        base_mag_def: +document.getElementById('ud-base_mag_def').value || 0,
        base_spd: +document.getElementById('ud-base_spd').value || 0,
        main_type: typeArr[0] || '',
        sub_type: typeArr[1] || '',
        evolution_stage: getEvoValue(),
        form_category: editorFormCategory,
        main_form_name: document.getElementById('ud-editor-mainform-name') ? document.getElementById('ud-editor-mainform-name').value.trim() : '',
        ...(editorEvolvesFromID !== originalPredecessor ? { evolves_from_id: editorEvolvesFromID } : {}),
        ...(editorLeaderOfID !== originalLeaderBase ? { leader_of_id: editorLeaderOfID } : {}),
        trait_name: document.getElementById('ud-trait-name').value.trim(),
        trait_desc: document.getElementById('ud-trait-desc').value.trim(),
        ...(JSON.stringify(levels) !== JSON.stringify(initialLevels) ? { level_controls: levels } : {}),
        // 未编辑技能时不回传列表，避免查询失败或旧页面状态覆盖已有学习面。
        ...(skillsChanged ? { skillList: editorSkillList, allowEmptySkills } : {})
      };
      if (r) r.innerHTML = '<span style="color:var(--text-secondary);">正在保存...</span>';
      try {
        const res = await fetch('/api/edit/monster', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
        const data = await res.json();
        if (r) r.textContent = data.ok && res.ok !== false
          ? '✓ 保存成功！点击“重新载入资料”后生效；当前草稿不会自动清除。'
          : `保存失败: ${data.error || '服务返回异常'}。若资料版本已变化，请先确认重新载入后再编辑。`;
      } catch (err) {
        if (r) r.textContent = `请求失败: ${err.message}`;
      }
    });

    // 重置
    document.getElementById('ud-reset-btn').addEventListener('click', () => {
      currentEditorMonster = m;
      editorSkillList = getMonsterSkillNames(m).slice();
      editorTypeSel = new Set();
      if (m.main_type) editorTypeSel.add(m.main_type.name);
      if (m.sub_type) editorTypeSel.add(m.sub_type.name);
      renderEditorForm(m);
    });
  }

  // ─── Tab 3: 新增精灵 ───
  function renderAddPet() {
    return `<div style="width:100%;">
      <div class="ud-editor-cards-row">
        <!-- 卡片 1：基本信息、种族值、属性 -->
        <div class="card">
          <div class="card-header"><h3>基本信息与属性</h3></div>
          <div class="card-body" style="padding:20px;">
            <div class="skill-section">
              <div class="input-row">
                ${textField('名称','ud-addpet-name','','精灵名称')}
              </div>
            </div>
            <div class="detail-stats-panel ud-stats-panel">
              <div class="detail-stats-header">
                <div class="detail-stats-title-wrap">
                  <img src="assets/icons/move/图标 图鉴 有效种族值.png" class="detail-stats-title-icon" alt="有效种族值">
                  <span class="detail-stats-title">有效种族值</span>
                </div>
                <span class="detail-stats-total" id="ud-addpet-eff-total">500</span>
              </div>
              <div class="detail-stats-body">
                ${statBarRow('生命','ud-addpet-hp',100)}
                ${statBarRow('物攻','ud-addpet-phy',100)}
                ${statBarRow('魔攻','ud-addpet-mag',100)}
                ${statBarRow('物防','ud-addpet-def',100)}
                ${statBarRow('魔防','ud-addpet-mdef',100)}
                ${statBarRow('速度','ud-addpet-spd',100)}
              </div>
            </div>
            <div class="skill-section" style="margin-bottom:0;">
              <h4>属性（最多2个）</h4>
              <div id="ud-addpet-type-pills"></div>
            </div>
          </div>
        </div>

        <!-- 卡片 2：进化与形态 -->
        <div class="card">
          <div class="card-header"><h3>进化与形态</h3></div>
          <div class="card-body" style="padding:20px;">
            <div class="skill-section">
              <h4>进化阶段</h4>
              <div id="ud-addpet-evo-pills"></div>
            </div>
            ${formCategoryHtml('ud-addpet', addPetFormCategory, addPetMainFormName)}
            ${evolutionRelHtml('ud-addpet', addPetEvolvesFromID, '普通进化前置／首领化来源（按阶段保存）')}
          </div>
        </div>

        <!-- 卡片 3：特性与等级 -->
        <div class="card">
          <div class="card-header"><h3>特性与等级</h3></div>
          <div class="card-body" style="padding:20px;">
            <div class="skill-section">
              <h4>特性</h4>
              <div class="input-row">
                ${textField('特性名称','ud-addpet-trait-name','','特性名称')}
              </div>
              <div class="input-row" style="margin-top:8px;">
                ${textareaField('特性描述','ud-addpet-trait-desc','','特性描述')}
              </div>
            </div>
            <div class="skill-section ud-level-settings"><h4>等级调节</h4>
              <label class="ud-level-enable"><input type="checkbox" id="ud-addpet-level-enabled">手动开启（特性含“等级”时自动开启）</label>
              <div id="ud-addpet-level-options-wrap" style="display:none;margin-top:10px;">
                <div class="input-row">${[['默认等级','default',60,99],['最低等级','min',1,99],['最高等级','max',99,99],['步进','step',1,98]].map(([label,key,val,max]) => `<div class="input-group"><label for="ud-addpet-level-${key}">${label}</label><input type="number" id="ud-addpet-level-${key}" min="1" max="${max}" step="1" value="${val}"></div>`).join('')}</div>
                <small>以默认等级为步进基准，保留范围两端。</small>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 第二行 卡片 4：技能列表 -->
      <div class="card">
        <div class="card-header"><h3>技能列表</h3></div>
        <div class="card-body" style="padding:20px;">
          <div id="ud-addpet-result" style="margin-bottom:12px;"></div>
          <div class="input-row" style="margin-bottom:12px;">
            <div class="input-group" style="flex:1;">
              <div id="ud-addpet-skill-slot" style="position:relative;"></div>
            </div>
          </div>
          <div id="ud-addpet-skill-list" class="ud-skill-list">${skillListHtml(addPetSkillList)}</div>
          <div class="ud-btn-row">
            <button type="button" class="btn btn-primary ud-btn-lg" id="ud-addpet-save">添加精灵</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  function bindAddPet() {
    addPetTypeSel = new Set();
    bindStatBarInputs(
      ['ud-addpet-hp', 'ud-addpet-phy', 'ud-addpet-mag', 'ud-addpet-def', 'ud-addpet-mdef', 'ud-addpet-spd'],
      'ud-addpet-eff-total',
      null
    );
    const addLvEnable = document.getElementById('ud-addpet-level-enabled');
    const addLvWrap = document.getElementById('ud-addpet-level-options-wrap');
    if (addLvEnable && addLvWrap) {
      addLvEnable.addEventListener('change', () => {
        addLvWrap.style.display = addLvEnable.checked ? '' : 'none';
      });
    }
    renderTypePills('ud-addpet-type-pills', addPetTypeSel, 2);
    renderEvoPills('ud-addpet-evo-pills', ['基础形态','高级形态','首领形态'], '基础形态');
    // 地区形态
    bindFormCategory('ud-addpet',
      () => addPetFormCategory, v => addPetFormCategory = v,
      () => addPetMainFormName, v => addPetMainFormName = v);
    // 进化关系
    bindEvolutionRel('ud-addpet',
      () => addPetEvolvesFromID, v => addPetEvolvesFromID = v);
    bindSkillAdder('ud-addpet-skill-slot', 'ud-addpet-skill-list', addPetSkillList);
    document.getElementById('ud-addpet-skill-list').addEventListener('click', e => {
      const rm = e.target.closest('.ud-skill-remove');
      if (rm) { addPetSkillList.splice(+rm.dataset.idx, 1); document.getElementById('ud-addpet-skill-list').innerHTML = skillListHtml(addPetSkillList); }
    });
    document.getElementById('ud-addpet-save').addEventListener('click', async () => {
      const r = document.getElementById('ud-addpet-result');
      const typeArr = [...addPetTypeSel];
      const payload = {
        // Version belongs to the data currently loaded by RKData, never to the latest update status.
        ...(typeof RKData !== 'undefined' && RKData.getCatalogRevision ? { base_revision: RKData.getCatalogRevision?.() || null } : {}),
        name: document.getElementById('ud-addpet-name').value.trim(),
        evolution_chain_name: '',
        form_category: addPetFormCategory,
        main_form_name: addPetMainFormName,
        evolves_from_id: getEvoValue() === '首领形态' ? null : addPetEvolvesFromID,
        leader_of_id: getEvoValue() === '首领形态' ? addPetEvolvesFromID : null,
        base_hp: +document.getElementById('ud-addpet-hp').value || 0,
        base_phy_atk: +document.getElementById('ud-addpet-phy').value || 0,
        base_mag_atk: +document.getElementById('ud-addpet-mag').value || 0,
        base_phy_def: +document.getElementById('ud-addpet-def').value || 0,
        base_mag_def: +document.getElementById('ud-addpet-mdef').value || 0,
        base_spd: +document.getElementById('ud-addpet-spd').value || 0,
        main_type: typeArr[0] || '',
        sub_type: typeArr[1] || '',
        evolution_stage: getEvoValue(),
        trait_name: document.getElementById('ud-addpet-trait-name').value.trim(),
        trait_desc: document.getElementById('ud-addpet-trait-desc').value.trim(),
        skillList: addPetSkillList
      };
      if (!payload.name) { r.innerHTML = '<span style="color:var(--danger);">请填写精灵名称</span>'; return; }
      r.innerHTML = '<span style="color:var(--text-secondary);">正在添加...</span>';
      try {
        const res = await fetch('/api/add/monster', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
        const data = await res.json();
        r.textContent = data.ok && res.ok !== false
          ? '✓ 添加成功！点击“重新载入资料”后生效；当前草稿不会自动清除。'
          : `添加失败: ${data.error || '服务返回异常'}。若资料版本已变化，请先确认重新载入后再编辑。`;
      } catch (err) {
        r.textContent = `请求失败: ${err.message}`;
      }
    });
  }

  // ─── Tab 4: 新增技能 ───
  let addMoveTypeSel = new Set();
  let addMoveCatValue = '物攻';
  function renderAddMove() {
    const cats = ['物攻','魔攻','状态','防御'];
    return `<div style="max-width:640px;margin:0 auto;width:100%;">
      <div class="card">
        <div class="card-header"><h3>新增技能</h3></div>
        <div class="card-body" style="padding:20px;">
          <div id="ud-addmove-result" style="margin-bottom:16px;"></div>
          <div class="skill-section">
            <div class="input-row" style="flex-wrap:nowrap;">
              <div class="input-group" style="flex:1.6 1 0;min-width:0;">
                <label class="accent-label">技能名称</label>
                <input type="text" id="ud-addmove-name" value="" placeholder="技能名称">
              </div>
              ${statField('威力','ud-addmove-power',0)}
              ${statField('能耗','ud-addmove-energy',0)}
              ${statField('连击数','ud-addmove-combo',1)}
            </div>
          </div>
          <div class="skill-section">
            <h4>属性（选择1个）</h4>
            <div id="ud-addmove-type-pills"></div>
          </div>
          <div class="skill-section">
            <h4>技能类型</h4>
            <div class="ud-evo-pills" id="ud-addmove-cat-pills">
              ${cats.map(c => `<span class="ud-evo-pill ${c === addMoveCatValue ? 'active' : ''}" data-cat="${c}">${c}</span>`).join('')}
            </div>
          </div>
          <div class="skill-section">
            <div class="input-row">
              ${textareaField('技能描述','ud-addmove-desc','','技能描述')}
            </div>
          </div>
          <div class="ud-btn-row">
            <button type="button" class="btn btn-primary ud-btn-lg" id="ud-addmove-save">添加技能</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  function bindAddMove() {
    // 属性选择器（单选）
    addMoveTypeSel = new Set();
    renderTypePills('ud-addmove-type-pills', addMoveTypeSel, 1);
    // 技能类型按钮组（单选）
    const catPills = document.getElementById('ud-addmove-cat-pills');
    if (catPills) {
      catPills.onclick = e => {
        const pill = e.target.closest('.ud-evo-pill');
        if (!pill) return;
        addMoveCatValue = pill.dataset.cat;
        const cats = ['物攻','魔攻','状态','防御'];
        catPills.innerHTML = cats.map(c =>
          `<span class="ud-evo-pill ${c === addMoveCatValue ? 'active' : ''}" data-cat="${c}">${c}</span>`
        ).join('');
      };
    }
    const saveBtn = document.getElementById('ud-addmove-save');
    if (!saveBtn) return;
    saveBtn.addEventListener('click', async () => {
      const r = document.getElementById('ud-addmove-result');
      const typeArr = [...addMoveTypeSel];
      const payload = {
        // Version belongs to the data currently loaded by RKData, never to the latest update status.
        ...(typeof RKData !== 'undefined' && RKData.getCatalogRevision ? { base_revision: RKData.getCatalogRevision?.() || null } : {}),
        name: document.getElementById('ud-addmove-name').value.trim(),
        type: typeArr[0] || '',
        category: addMoveCatValue,
        power: +document.getElementById('ud-addmove-power').value || 0,
        energy: +document.getElementById('ud-addmove-energy').value || 0,
        combo: +document.getElementById('ud-addmove-combo').value || 1,
        description: document.getElementById('ud-addmove-desc').value.trim()
      };
      if (!payload.name) { r.innerHTML = '<span style="color:var(--danger);">请填写技能名称</span>'; return; }
      r.innerHTML = '<span style="color:var(--text-secondary);">正在添加...</span>';
      try {
        const res = await fetch('/api/add/move', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
        const data = await res.json();
        r.textContent = data.ok && res.ok !== false
          ? '✓ 添加成功！点击“重新载入资料”后生效；当前草稿不会自动清除。'
          : `添加失败: ${data.error || '服务返回异常'}。若资料版本已变化，请先确认重新载入后再编辑。`;
      } catch (err) {
        r.textContent = `请求失败: ${err.message}`;
      }
    });
  }

  function onLeave() { window.CatalogUpdater?.unmount(); }

  // ─── Tab 5: 编辑技能 ───
  let currentEditMove = null;
  let editMoveSearchText = '';
  let editMoveTypeSel = new Set();
  let editMoveCatValue = '物攻';

  function renderEditMove() {
    return `<div style="max-width:640px;margin:0 auto;width:100%;">
      <div class="card" style="margin-bottom:16px;">
        <div class="card-header"><h3>选择要编辑的技能</h3></div>
        <div class="card-body" style="padding:20px;display:flex;justify-content:center;">
          <div id="ud-editmove-search-slot" style="width:100%;max-width:420px;"></div>
        </div>
      </div>
      <div id="ud-editmove-form"></div>
    </div>`;
  }

  function bindEditMove() {
    const slot = document.getElementById('ud-editmove-search-slot');
    if (!slot) return;
    const sb = CommonUI.createSearchBox({
      placeholder: '搜索技能名称...',
      limit: 12,
      showIcon: true,
      search: (kw) => {
        const cleanKw = String(kw || '').trim().toLowerCase();
        const allMoves = RKData.getMoves();
        return allMoves.filter(mv => {
          const nm = RKData.getMoveName(mv);
          return !cleanKw || nm.toLowerCase().includes(cleanKw) || String(mv.id) === cleanKw;
        }).slice(0, 12).map(mv => {
          const nm = RKData.getMoveName(mv);
          return { id: mv.id, name: nm, icon: `assets/monster/skill/${nm}.png`, rawMove: mv };
        });
      },
      onSelect: (item) => {
        const mv = item.rawMove || RKData.getMoves().find(m => m.id === item.id || RKData.getMoveName(m) === item.name);
        if (!mv) return;
        currentEditMove = mv;
        editMoveSearchText = RKData.getMoveName(mv);
        renderEditMoveForm(mv);
      }
    });
    if (sb && sb.wrapper) {
      slot.appendChild(sb.wrapper);
      if (editMoveSearchText) sb.setValue(editMoveSearchText);
    }
  }

  function renderEditMoveForm(mv) {
    const host = document.getElementById('ud-editmove-form');
    if (!host || !mv) return;
    const cats = ['物攻','魔攻','状态','防御'];
    const name = RKData.getMoveName(mv);
    const desc = RKData.getMoveDesc(mv);
    const power = mv.power != null ? mv.power : 0;
    const energy = mv.energy_cost != null ? mv.energy_cost : 0;
    const combo = mv.base_combo != null && mv.base_combo > 0 ? mv.base_combo : 1;
    editMoveCatValue = CATEGORY_MAP[mv.move_category] || '状态';
    editMoveTypeSel = new Set();
    const tName = mv.move_type?.name || RKData.getTypeEn(mv.move_type?.localized?.zh || '') || '';
    if (tName) editMoveTypeSel.add(tName);

    host.innerHTML = `<div class="card">
      <div class="card-header"><h3>编辑技能 — ${escapeText(name)} (ID: ${mv.id})</h3></div>
      <div class="card-body" style="padding:20px;">
        <div id="ud-editmove-result" style="margin-bottom:16px;"></div>
        <div class="skill-section">
          <div class="input-row" style="flex-wrap:nowrap;">
            <div class="input-group" style="flex:1.6 1 0;min-width:0;">
              <label class="accent-label">技能名称</label>
              <input type="text" id="ud-editmove-name" value="${escapeText(name)}" placeholder="技能名称">
            </div>
            ${statField('威力','ud-editmove-power',power)}
            ${statField('能耗','ud-editmove-energy',energy)}
            ${statField('连击数','ud-editmove-combo',combo)}
          </div>
        </div>
        <div class="skill-section">
          <h4>属性（选择1个）</h4>
          <div id="ud-editmove-type-pills"></div>
        </div>
        <div class="skill-section">
          <h4>技能类型</h4>
          <div class="ud-evo-pills" id="ud-editmove-cat-pills">
            ${cats.map(c => `<span class="ud-evo-pill ${c === editMoveCatValue ? 'active' : ''}" data-cat="${c}">${c}</span>`).join('')}
          </div>
        </div>
        <div class="skill-section">
          <div class="input-row">
            ${textareaField('技能描述','ud-editmove-desc',desc,'技能描述')}
          </div>
        </div>
        <div class="ud-btn-row">
          <button type="button" class="btn btn-secondary ud-btn-lg" id="ud-editmove-reset">重置</button>
          <button type="button" class="btn btn-primary ud-btn-lg" id="ud-editmove-save">保存修改</button>
        </div>
      </div>
    </div>`;

    renderTypePills('ud-editmove-type-pills', editMoveTypeSel, 1);
    const catPills = document.getElementById('ud-editmove-cat-pills');
    if (catPills) {
      catPills.onclick = e => {
        const pill = e.target.closest('.ud-evo-pill');
        if (!pill) return;
        editMoveCatValue = pill.dataset.cat;
        catPills.innerHTML = cats.map(c =>
          `<span class="ud-evo-pill ${c === editMoveCatValue ? 'active' : ''}" data-cat="${c}">${c}</span>`
        ).join('');
      };
    }

    document.getElementById('ud-editmove-reset')?.addEventListener('click', () => {
      renderEditMoveForm(mv);
    });

    document.getElementById('ud-editmove-save')?.addEventListener('click', async () => {
      const r = document.getElementById('ud-editmove-result');
      const typeArr = [...editMoveTypeSel];
      const payload = {
        ...(typeof RKData !== 'undefined' && RKData.getCatalogRevision ? { base_revision: RKData.getCatalogRevision?.() || null } : {}),
        id: mv.id,
        name: document.getElementById('ud-editmove-name').value.trim(),
        type: typeArr[0] || '',
        category: editMoveCatValue,
        power: +document.getElementById('ud-editmove-power').value || 0,
        energy: +document.getElementById('ud-editmove-energy').value || 0,
        combo: +document.getElementById('ud-editmove-combo').value || 1,
        description: document.getElementById('ud-editmove-desc').value.trim()
      };
      if (!payload.name) {
        r.innerHTML = '<span style="color:var(--danger);">请填写技能名称</span>';
        return;
      }
      r.innerHTML = '<span style="color:var(--text-secondary);">正在保存...</span>';
      try {
        const res = await fetch('/api/edit/move', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.ok && res.ok !== false) {
          r.innerHTML = '<span style="color:var(--accent);font-weight:600;">✓ 保存成功！</span>';
          // 同步刷新内存中的技能数据
          if (mv.localized?.zh) {
            mv.localized.zh.name = payload.name;
            mv.localized.zh.description = payload.description;
          }
          mv.energy_cost = payload.energy;
          mv.power = (payload.category === '状态' || payload.category === '防御') && payload.power <= 0 ? null : payload.power;
          mv.base_combo = payload.combo <= 1 ? null : payload.combo;
        } else {
          r.textContent = `保存失败: ${data.error || '服务返回异常'}。`;
        }
      } catch (err) {
        r.textContent = `请求失败: ${err.message}`;
      }
    });
  }

  return { render, onLeave };
})();
