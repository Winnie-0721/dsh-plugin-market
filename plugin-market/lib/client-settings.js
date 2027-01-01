/**
 * deepseek-harness-market — 主组件（后端行）自带的设置面板客户端模块
 *
 * 只注册「插件市场设置」卡片（包详情页 plugins.bundle.config + 主组件行详情页 plugins.row.config），
 * 不注册任何标签页或侧边栏入口。
 * 为什么独立放在主包：它随后端行一起启停，与 dsh-market-ui（插件市场ui界面）解耦——
 * 关掉「插件市场ui界面」组件时，主组件行和包详情页里的「插件市场设置」依然保留。
 */
var SETTINGS_STYLES = `
.dshpm-switch { position:relative; flex:none; width:34px; height:18px; padding:0; border:1px solid var(--dsw-alias-border-l2,#0000001a); border-radius:999px; background:var(--dsw-alias-state-idle-primary,#d4d4d4); cursor:pointer; transition:background-color .2s ease; }
.dshpm-switch::after { content:""; position:absolute; top:1px; left:1px; width:14px; height:14px; border-radius:50%; background:#fff; transition:transform .16s ease; }
.dshpm-switch[aria-checked="true"] { background:var(--dsw-alias-state-success-primary,#22c55e); }
.dshpm-switch[aria-checked="true"]::after { transform:translateX(16px); }
.dshpm-switch:disabled { opacity:.5; cursor:not-allowed; }
.dshpm-switch:focus-visible { outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset:2px; }
.dshpm-select { border:1px solid var(--dsw-alias-border-l2,#0000001a); border-radius:8px; padding:5px 9px; background:var(--dsw-alias-bg-base,#fff); color:inherit; font:inherit; }
.dshpm-configCard { display:flex; flex-direction:column; gap:12px; padding:16px; border:1px solid var(--dsw-alias-border-l2,#0000001a); border-radius:12px; background:var(--dsw-alias-bg-base,#fff); }
.dshpm-configRow { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.dshpm-configLabel { display:flex; flex-direction:column; gap:2px; }
.dshpm-configHint { font-size:.79em; color:var(--dsw-alias-label-tertiary,#6b7280); }
`;

window.__ModuleLoader__.load({
  id: "deepseek-harness-market",
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');
    var el = React.createElement;
    var SELF_NAME = 'deepseek-harness-market';
    var BACKEND_ROW_ID = 'plugin-market-backend';
    var ROW_CONFIG_KEY = SELF_NAME + '#' + BACKEND_ROW_ID;
    var API_PREFIX = '/plugin-market';
    // 与 UI 子组件（dsh-market-ui）通信的事件名：保存成功后把最新 marketPrefs 广播给浏览器内的 UI 模块。
    var PREFS_EVENT = 'deepseek-harness-market:prefs-changed';

    var STRINGS = {
      zh: {
        'config.title': '插件市场设置',
        'config.pluginsTab': '在官方插件页显示「插件市场」标签',
        'config.pluginsTabHint': '默认开启；关闭前请确认仍保留了侧边栏入口',
        'config.sidebarEntry': '显示独立侧边栏入口',
        'config.sidebarEntryHint': '开启后同时注册侧边栏行与独立主面板',
        'config.channel': '市场自更新通道',
        'config.channelAuto': '自动（跟随当前已装版本类型）',
        'config.channelStable': '稳定版（latest）',
        'config.channelBeta': '测试版（beta / rc）',
        'config.channelDev': '开发预览（dev）',
        'notice.lastDoorClosed': '至少要保留一个市场入口（官方插件页标签或独立侧边栏入口）。',
        'notice.prefsFailed': '保存插件市场设置失败，已恢复原设置。',
        'notice.prefsLoadFailed': '读取插件市场设置失败，开关暂不可用。',
        'action.retryLoad': '重试'
      },
      en: {
        'config.title': 'Plugin market settings',
        'config.pluginsTab': 'Show the Plugin market tab in the official Plugins page',
        'config.pluginsTabHint': 'On by default; keep at least one entry when turning it off',
        'config.sidebarEntry': 'Show the standalone sidebar entry',
        'config.sidebarEntryHint': 'Also registers the standalone sidebar row and main panel',
        'config.channel': 'Market self-update channel',
        'config.channelAuto': 'Auto (follow the installed version type)',
        'config.channelStable': 'Stable (latest)',
        'config.channelBeta': 'Beta (beta / rc)',
        'config.channelDev': 'Dev preview (dev)',
        'notice.lastDoorClosed': 'At least one market entry must stay enabled (either the Plugins tab or the sidebar entry).',
        'notice.prefsFailed': 'Could not save plugin market settings; reverted.',
        'notice.prefsLoadFailed': 'Could not load plugin market settings; controls are temporarily unavailable.',
        'action.retryLoad': 'Retry'
      }
    };

    var activeLang = 'zh';
    var localeListeners = [];
    function detectLang() {
      try { return (typeof navigator !== 'undefined' && String(navigator.language || '').toLowerCase().indexOf('zh') === 0) ? 'zh' : 'en'; }
      catch (_) { return 'zh'; }
    }
    function t(key) { var table = STRINGS[activeLang] || STRINGS.zh; return table[key] || STRINGS.zh[key] || key; }

    function postPrefs(body) {
      if (typeof fetch !== 'function') return Promise.reject(new Error('fetch unavailable'));
      return fetch(API_PREFIX + '/market-prefs', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify(body)
      }).then(function (res) { return res.json(); }).then(function (payload) {
        if (!payload || payload.ok !== true || !payload.marketPrefs) throw new Error('save market prefs failed');
        return payload.marketPrefs;
      });
    }
    function readStatusPrefs() {
      if (typeof fetch !== 'function') return Promise.resolve(null);
      return fetch(API_PREFIX + '/status', { headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
        .then(function (res) { return res.json(); })
        .then(function (payload) { return payload && payload.marketPrefs ? payload.marketPrefs : null; })
        .catch(function () { return null; });
    }
    function broadcastPrefs(prefs) {
      try {
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent(PREFS_EVENT, { detail: prefs }));
        }
      } catch (_) {}
    }

    function Switch(props) {
      return el('button', {
        type: 'button',
        className: 'dshpm-switch',
        role: 'switch',
        disabled: props.disabled === true,
        'aria-checked': props.checked ? 'true' : 'false',
        'aria-label': props.label,
        title: props.title || props.label,
        onClick: props.onToggle
      });
    }

    function normalizePrefs(p) {
      var src = p && typeof p === 'object' ? p : {};
      return {
        pluginsTab: src.pluginsTab !== false,
        sidebarEntry: src.sidebarEntry === true,
        channel: typeof src.channel === 'string' ? src.channel : ''
      };
    }

    function applyPatchToPrefs(base, patch) {
      var next = { pluginsTab: base.pluginsTab, sidebarEntry: base.sidebarEntry, channel: base.channel || '' };
      if (typeof patch.pluginsTab === 'boolean') next.pluginsTab = patch.pluginsTab;
      if (typeof patch.sidebarEntry === 'boolean') next.sidebarEntry = patch.sidebarEntry;
      if (Object.prototype.hasOwnProperty.call(patch, 'channel')) next.channel = patch.channel === null ? '' : String(patch.channel || '');
      return next;
    }

    function MarketSettingsForm() {
      var initial = { pluginsTab: true, sidebarEntry: false, channel: '' };
      var state = React.useState(initial);
      var prefs = state[0], setPrefs = state[1];
      var loadedState = React.useState(false);
      var loaded = loadedState[0], setLoaded = loadedState[1];
      var noticeState = React.useState(null);
      var notice = noticeState[0], setNotice = noticeState[1];
      var prefsRef = React.useRef(initial);
      var confirmedRef = React.useRef(initial);
      var pendingRef = React.useRef([]);
      var queueRef = React.useRef(Promise.resolve());
      var loadedRef = React.useRef(false);
      var loadingState = React.useState(false);
      var loading = loadingState[0], setLoading = loadingState[1];
      var aliveRef = React.useRef(true);

      function update(next) {
        var normalized = { pluginsTab: next.pluginsTab !== false, sidebarEntry: next.sidebarEntry === true, channel: next.channel || '' };
        prefsRef.current = normalized;
        if (aliveRef.current) setPrefs(normalized);
      }
      function syncLocalFromQueue() {
        var next = confirmedRef.current;
        for (var i = 0; i < pendingRef.current.length; i += 1) next = applyPatchToPrefs(next, pendingRef.current[i].patch);
        update(next);
      }
      function removePending(item) {
        var idx = pendingRef.current.indexOf(item);
        if (idx !== -1) pendingRef.current.splice(idx, 1);
      }

      function loadPrefs() {
        setLoading(true);
        return readStatusPrefs().then(function (p) {
          if (aliveRef.current) setLoading(false);
          if (!aliveRef.current) return false;
          if (!p || typeof p !== 'object') {
            setNotice(t('notice.prefsLoadFailed'));
            return false;
          }
          confirmedRef.current = normalizePrefs(p);
          loadedRef.current = true;
          setLoaded(true);
          setNotice(null);
          syncLocalFromQueue();
          return true;
        });
      }

      React.useEffect(function () {
        aliveRef.current = true;
        var onPrefsChanged = function (ev) {
          var detail = ev && ev.detail;
          if (!detail || typeof detail !== 'object') return;
          if (typeof detail.pluginsTab !== 'boolean' && typeof detail.sidebarEntry !== 'boolean' && detail.channel === undefined) return;
          // 外部面板已确认的广播：只刷新本地已确认基线（叠加本地面板尚未确认的队列操作），不再向外广播。
          confirmedRef.current = normalizePrefs(detail);
          loadedRef.current = true;
          setLoaded(true);
          syncLocalFromQueue();
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener(PREFS_EVENT, onPrefsChanged);
        }
        loadPrefs();
        return function () {
          aliveRef.current = false;
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener(PREFS_EVENT, onPrefsChanged);
          }
        };
      }, []);

      function save(field, value) {
        if (!loadedRef.current) return; // 未从 /status 读到真实配置前绝不提交
        var patch;
        if (field === 'pluginsTab') patch = { pluginsTab: value === true };
        else if (field === 'sidebarEntry') patch = { sidebarEntry: value === true };
        else if (field === 'channel') patch = { channel: value === '' ? null : value };
        else return;
        // 前端预检基于当前已知（含已排队）状态，最终由服务端权威校验。
        var next = applyPatchToPrefs(prefsRef.current, patch);
        if (!next.pluginsTab && !next.sidebarEntry) { setNotice(t('notice.lastDoorClosed')); return; }
        update(next);
        setNotice(null);
        var item = { patch: patch };
        pendingRef.current.push(item);
        var run = function () {
          return postPrefs(patch).then(function (saved) {
            confirmedRef.current = normalizePrefs(saved);
            removePending(item);
            syncLocalFromQueue();
            // 只在服务端确认成功后广播给其它页面；失败回滚不广播，避免其它页面闪烁。
            broadcastPrefs(saved);
          }, function () {
            removePending(item);
            syncLocalFromQueue();
            if (aliveRef.current) setNotice(t('notice.prefsFailed'));
          });
        };
        queueRef.current = queueRef.current.then(run, run);
      }

      return el('div', { className: 'dshpm-configCard' },
        el('div', { style: { fontWeight: 600 } }, t('config.title')),
        notice ? el('div', { style: { color: 'var(--dsw-alias-state-warn-text,#b45309)' } },
          notice,
          !loaded ? el('button', {
            type: 'button',
            className: 'dshpm-retryLoadBtn',
            style: { marginLeft: '10px' },
            disabled: loading,
            onClick: function () { if (!loading) loadPrefs(); }
          }, loading ? '…' : t('action.retryLoad')) : null
        ) : null,
        el('div', { className: 'dshpm-configRow' },
          el('div', { className: 'dshpm-configLabel' }, el('span', null, t('config.pluginsTab')), el('span', { className: 'dshpm-configHint' }, t('config.pluginsTabHint'))),
          el(Switch, { checked: prefs.pluginsTab, disabled: !loaded, onToggle: function () { save('pluginsTab', !prefs.pluginsTab); }, label: t('config.pluginsTab') })),
        el('div', { className: 'dshpm-configRow' },
          el('div', { className: 'dshpm-configLabel' }, el('span', null, t('config.sidebarEntry')), el('span', { className: 'dshpm-configHint' }, t('config.sidebarEntryHint'))),
          el(Switch, { checked: prefs.sidebarEntry, disabled: !loaded, onToggle: function () { save('sidebarEntry', !prefs.sidebarEntry); }, label: t('config.sidebarEntry') })),
        el('div', { className: 'dshpm-configRow' },
          el('div', { className: 'dshpm-configLabel' }, el('span', null, t('config.channel'))),
          el('select', { value: prefs.channel || '', disabled: !loaded, className: 'dshpm-select', onChange: function (ev) { save('channel', ev.target.value); } },
            el('option', { value: '' }, t('config.channelAuto')),
            el('option', { value: 'stable' }, t('config.channelStable')),
            el('option', { value: 'beta' }, t('config.channelBeta')),
            el('option', { value: 'dev' }, t('config.channelDev'))))
      );
    }

    exports.inject = ['slots'];
    exports.apply = function (ctx) {
      var slots = ctx && typeof ctx.get === 'function' ? ctx.get('slots') : ctx && ctx.slots;
      if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') return;
      var locale = ctx && typeof ctx.get === 'function' ? ctx.get('locale') : null;
      activeLang = locale && typeof locale.getLocale === 'function' ? (locale.getLocale().active || '').slice(0, 2) : detectLang();
      var registerDisposer = function (dispose) {
        if (typeof dispose !== 'function') return;
        if (ctx && typeof ctx.effect === 'function') ctx.effect(function () { return dispose; }, 'market-settings');
      };
      if (locale && typeof locale.subscribe === 'function') {
        registerDisposer(locale.subscribe(function () {
          var active = locale.getLocale().active || '';
          activeLang = active.toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en';
        }));
      }
      registerDisposer(slots.inject('plugins.bundle.config', function () {
        return slots.register({ name: 'plugins.bundle.config', key: SELF_NAME }, function (ownerProps) {
          if (!ownerProps || ownerProps.view !== 'page') return null;
          return el(MarketSettingsForm, {});
        });
      }));
      registerDisposer(slots.inject('plugins.row.config', function () {
        return slots.register({ name: 'plugins.row.config', key: ROW_CONFIG_KEY }, function (ownerProps) {
          if (!ownerProps || ownerProps.view !== 'page') return null;
          return el(MarketSettingsForm, {});
        });
      }));
    };
    return module.exports;
  },
  meta: function () {
    return { stylesheets: { 'client-settings.css': { text: function () { return SETTINGS_STYLES; } } } };
  }
});
