/**
 * app.js — 主应用入口
 * 负责路由导航、数据初始化、页面渲染
 */
(function () {
  const routes = {
    'petdex': PetDexPage,
    'moves': MovesPage,
    'types': TypesPage,
    'speed': SpeedPage,
    'team': TeamPage,
    'damage': DamagePage,
    'battle-records': BattleRecordsPage,
    'battle-assistant': typeof BattleAssistantPage !== 'undefined' ? BattleAssistantPage : undefined,
    'chart': ChartPage,
    'game-description': GameDescriptionPage,
    'updatedata': UpdateDataPage,
    'settings': SettingsPage
  };

  let currentRoute = null;

  /** 获取当前 hash 路由 */
  function getRoute() {
    const hash = location.hash.replace(/^#\/?/, '');
    if (routes[hash]) return hash;
    // 没有指定 hash 时使用默认路由
    const saved = localStorage.getItem('xwiki-default-route');
    return (saved && saved !== 'game-description' && routes[saved]) ? saved : 'petdex';
  }

  /** 导航到指定路由 */
  function navigate(route) {
    if (!routes[route]) route = 'petdex';

    // 更新导航栏高亮
    document.querySelectorAll('.nav-link').forEach(link => {
      link.classList.toggle('active', link.dataset.route === route);
    });

    const activeLink = document.querySelector('.nav-link.active');
    const linkStrip = document.querySelector('.nav-links');
    if (activeLink && linkStrip) {
      const item = activeLink.getBoundingClientRect(), strip = linkStrip.getBoundingClientRect();
      const zoom = window.__getPageZoom?.() || 1;
      // Only move the navigation strip, never scroll the body/active page during a route switch.
      if (item.left < strip.left) linkStrip.scrollLeft += (item.left - strip.left) / zoom;
      else if (item.right > strip.right) linkStrip.scrollLeft += (item.right - strip.right) / zoom;
    }

    // 共用页面生命周期：清理旧画布/全局事件，但各页自己保留设置。
    const previousPage = routes[currentRoute];
    if (currentRoute !== route && previousPage && typeof previousPage.onLeave === 'function') previousPage.onLeave();

    // 渲染页面
    const container = document.getElementById('page-container');
    CommonUI.destroyWithin(container);
    container.innerHTML = '';
    try {
      routes[route].render(container);
      currentRoute = route;
    } catch (err) {
      console.error(`[App] 页面渲染失败 (${route}):`, err);
      container.innerHTML = `<div class="empty-state">页面加载失败: ${err.message}</div>`;
    }
  }

  /** 处理路由变化 */
  function onHashChange() {
    navigate(getRoute());
  }

  /** 初始化 */
  async function init() {
    // Hydrate the shared AppData file before any page consumes personal configuration.
    // Failure is explicitly shown by UserConfig; old local records remain readable, never cleared.
    if (!window.UserConfig) {
      document.getElementById('loading-overlay').textContent = '个人配置组件缺失，请保留完整的 js 目录后重新打开程序。';
      return;
    }
    await window.appPreferencesReady;
    await window.UserConfig.init();
    // 加载数据
    try {
      await RKData.init();
      await GameGlossary.init();
    } catch (err) {
      document.getElementById('loading-overlay').innerHTML = `
        <div style="text-align:center;color:var(--danger);">
          <p>数据加载失败！</p>
          <p style="font-size:13px;margin-top:8px;">${err.message}</p>
          <p style="font-size:13px;margin-top:8px;color:var(--text-muted);">请确保通过 HTTP 服务器访问（不要直接双击HTML文件打开）</p>
        </div>
      `;
      return;
    }

    // 隐藏加载提示
    const overlay = document.getElementById('loading-overlay');
    overlay.classList.add('hidden');
    overlay.style.display = 'none';

    // 初始路由
    navigate(getRoute());

    // 新赛季首次打开软件时，弹窗提醒玩家可通过「数据更新」自行更新精灵数据
    checkNewSeasonUpdatePrompt();

    // 监听路由变化
    window.addEventListener('hashchange', onHashChange);

    const navLinks = document.querySelector('.nav-links');
    navLinks?.addEventListener('wheel', event => {
      if (!event.ctrlKey && navLinks.scrollWidth > navLinks.clientWidth && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault(); navLinks.scrollLeft += event.deltaY;
      }
    }, { passive: false });

    // 点击标题栏「小黑猫Wiki」进入设置页面
    const navBrand = document.querySelector('.nav-brand');
    if (navBrand) {
      navBrand.style.cursor = 'pointer';
      navBrand.addEventListener('click', () => {
        location.hash = '/settings';
      });
    }
  }

  /** 检测是否进入新赛季或季中调整，并在首次打开时弹出「小黑猫提醒您」更新提示 */
  async function checkNewSeasonUpdatePrompt() {
    try {
      const timeApi = window.BattleTimeFilters;
      if (!timeApi || typeof timeApi.currentSeason !== 'function') return;
      const curSeason = timeApi.currentSeason(new Date());
      if (!Number.isInteger(curSeason) || curSeason <= 0) return;

      const allSeasons = typeof timeApi.seasons === 'function' ? timeApi.seasons(new Date()) : [];
      const curObj = allSeasons.find(s => s.number === curSeason);
      const totalWeeks = Array.isArray(curObj?.weeks) && curObj.weeks.length ? curObj.weeks.length : 8;
      const curWeek = curObj?.weeks?.find(w => w.current)?.number || 1;
      const midWeek = Math.floor(totalWeeks / 2) + 1;
      const isMidSeason = curWeek >= midWeek;
      const phaseKey = `S${curSeason}-${isMidSeason ? 'mid' : 'start'}`;

      const storageKey = 'xwiki-prompted-season-phase';
      let savedPhase = localStorage.getItem(storageKey) || '';
      try {
        const res = await fetch('/api/catalog/update/local-info', { credentials: 'same-origin', cache: 'no-store' });
        if (res.ok) {
          const info = await res.json();
          if (info && typeof info.prompted_season_phase === 'string' && info.prompted_season_phase) {
            savedPhase = info.prompted_season_phase;
          }
        }
      } catch (_) {}

      const persistPhase = (val) => {
        try { localStorage.setItem(storageKey, val); } catch (_) {}
        try {
          void fetch('/api/catalog/update/local-info', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompted_season_phase: val }),
          });
        } catch (_) {}
      };

      // If no baseline phase was ever saved on disk yet, record the current phase as baseline
      // so normal restarts do not pop up until time actually crosses into the next season/mid-season.
      if (!savedPhase) {
        persistPhase(phaseKey);
        return;
      }
      if (savedPhase === phaseKey) return;
      persistPhase(phaseKey);

      const seasonTitle = curObj?.name && curObj.name !== ('S' + curSeason)
        ? `S${curSeason}「${curObj.name}」`
        : `S${curSeason}`;
      const promptMsg = isMidSeason
        ? `当前已进入 ${seasonTitle} 赛季季中调整阶段（第 ${curWeek} 周）！\n您可以通过「数据更新」页面，直接从本地游戏客户端解包并更新季中调整后的精灵与技能数据。`
        : `当前已进入 ${seasonTitle} 新赛季（第 ${curWeek} 周）！\n您可以通过「数据更新」页面，直接从本地游戏客户端解包并更新最新赛季的精灵与技能数据。`;

      const overlay = document.createElement('div');
      overlay.className = 'cui-popup-overlay';
      overlay.innerHTML = `
        <div class="cui-popup-card">
          <div style="padding:18px 28px 0;font-size:16px;font-weight:700;color:var(--text-primary);text-align:center;">小黑猫提醒您</div>
          <div class="cui-popup-body">${promptMsg}</div>
          <div class="cui-popup-actions">
            <button type="button" class="cui-popup-btn cui-popup-btn-secondary" id="cui-season-later">稍后再说</button>
            <button type="button" class="cui-popup-btn cui-popup-btn-primary" id="cui-season-goto">前往数据更新</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      let closed = false;
      const close = () => {
        if (closed) return false;
        closed = true;
        overlay.remove();
        return true;
      };
      overlay.querySelector('#cui-season-later')?.addEventListener('click', close);
      overlay.querySelector('#cui-season-goto')?.addEventListener('click', () => {
        if (close()) location.hash = '/updatedata';
      });
      overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
      overlay.addEventListener('contextmenu', e => { e.preventDefault(); close(); });
    } catch (_) {}
  }

  // 关闭模态框（点击遮罩）
  document.addEventListener('click', e => {
    if (e.target.id === 'pet-modal') {
      e.target.style.display = 'none';
    }
  });

  // ESC 关闭模态框
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const modal = document.getElementById('pet-modal');
      if (modal) modal.style.display = 'none';
    }
  });

  // ===================== 夜间模式 =====================
  function applyTheme(isDark) {
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    const moonIcon = document.querySelector('.theme-icon-moon');
    const sunIcon = document.querySelector('.theme-icon-sun');
    if (moonIcon && sunIcon) {
      moonIcon.style.display = isDark ? 'none' : '';
      sunIcon.style.display = isDark ? '' : 'none';
    }
    const toggleBtn = document.getElementById('theme-toggle');
    if (toggleBtn) toggleBtn.classList.toggle('theme-dark', isDark);
    window.dispatchEvent(new CustomEvent('appthemechange', { detail: { theme: isDark ? 'dark' : 'light' } }));
  }

  function initTheme() {
    const saved = localStorage.getItem('xwiki-theme');
    const isDark = saved === 'dark';
    applyTheme(isDark);
    const btn = document.getElementById('theme-toggle');
    if (btn) {
      btn.addEventListener('click', () => {
        const current = document.documentElement.getAttribute('data-theme') === 'dark';
        const next = !current;
        applyTheme(next);
        localStorage.setItem('xwiki-theme', next ? 'dark' : 'light');
      });
    }
  }

  // 启动
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
  initTheme();
})();
