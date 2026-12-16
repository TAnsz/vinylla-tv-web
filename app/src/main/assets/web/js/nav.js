/**
 * VinyllaNav —— 全项目唯一焦点引擎（正式版 v1）
 *
 * 对外 API（签名冻结，页面零改动调用）：
 * ```js
 * VinyllaNav.defineArea(id, {axis:'x'|'y'|'grid', itemCount, columnsPerRow?, exitKeys:{up,down,left,right}})
 * VinyllaNav.setItems(areaId, keys)   // 数据变了重设，内部保留 focusedKey 命中
 * VinyllaNav.focus(key)               // 焦点落到某 key
 * VinyllaNav.restore(pageKey)         // 按记忆恢复
 * // 另外保留 keys.js 兼容入口：move(dir) / press() / back() / current()
 * ```
 *
 * 铁律：
 * 1. `focusedKey` 单一事实源，页面里不许再存 focusedIndex。
 * 2. 可聚焦元素 `tabindex="-1"`，焦点只用 `data-focused` 属性表示，不用系统 `:focus`。
 * 3. OK 只在 **okup 且按压始于同一元素** 时触发（pressKey 记 okdown 时的焦点）。
 * 4. 滚动由 key 算 offset，**不用 scrollIntoView**。
 * 5. 区域间移动只走 `exitKeys` 声明，不写 onMoveLeft/onMoveRight 互跳。
 * 6. BACK 先问页面（window.onBack），没有就走路由：非根页 history.back()，根页返回 false 让壳退出。
 *
 * 关于元素寻址：界面交付的页面用 `data-focusable` 标注元素、key 里第二段是区域名。
 * 引擎按「区域名 → 容器」解析：`#名` / `[data-area=名]` / `.名` / 别名表 / 文档顺序兜底。
 * 页面不需要加 data-nav-key。
 */
(function (global) {
  'use strict';

  // 落盘 key 统一挂在 'vinylla:' 前缀下：vinylla:focus（本文件） / vinylla:session（app.js）
  var MEM_KEY = 'vinylla:focus';
  // 切页着陆焦点：点 rail 的某项 → 目标页读一次这个 key 并把焦点落在同一项（不自动跳进内容区）
  var LAND_KEY = 'vinylla:land';
  var landing = null;
  try {
    landing = global.sessionStorage.getItem(LAND_KEY) || null;
    if (landing) global.sessionStorage.removeItem(LAND_KEY);
  } catch (e) { landing = null; }

  // 单页内的弹层/侧板：BACK 先关它，再问 onBack，最后才退壳。
  // 页面标记 data-layer 的以后自动纳入；已知的先用 id 兜住（页面 HTML 不在本文件范围内）。
  var LAYERS = ['[data-layer]', '#pair-panel'];
  var TABS_ID = 'tabs:bar';   // 顶部 tab 栏：引擎自动注册，页面不用声明
  var areas = {};          // areaId -> {axis, itemCount, columnsPerRow, exitKeys, items}
  var elByKey = {};        // key -> element
  var memory = {};         // areaId -> key（同时持久化到 sessionStorage，跨页面跳转可恢复）
  var state = { focusedKey: null, pressKey: null, page: null, bootFocused: false };

  // 区域名 → 容器选择器（页面不改，靠这张表兜住命名差异；只影响"哪些元素属于哪个区"）
  var AREA_CONTAINER = {
    'home:list': '#rows',
    'player:ctl': '.ctl',
    'queue:rows': '#qlist',
    'search:acts': '[data-act]',
    'search:kbd': '#kbd',
    'search:hot': '#hot',
    'search:recent': '#recent',
    'toplist:boards': '#boards',
    'm3st:rows': '#st-rows',
    'toplist:songs': '#songs'
  };

  // ---------------- 持久化 ----------------

  // 【仪器】与 app.js 的 session 日志回答同一个问题：file:// 下会话存储是否跨页共享
  function logMem(action, raw) {
    if (global.Native && global.Native.log) {
      var page = ((global.location && global.location.pathname) || '').split('/').pop() || '?';
      global.Native.log('i', 'focusmem ' + action + ' hit=' + (raw ? 'yes' : 'no') +
        ' len=' + ((raw && raw.length) || 0) + ' at=' + page);
    }
  }

  function loadMemory() {
    var raw = null;
    try {
      raw = global.sessionStorage && global.sessionStorage.getItem(MEM_KEY);
      if (raw) memory = JSON.parse(raw) || {};
    } catch (e) { memory = {}; }
    logMem('read', raw);
  }

  function saveMemory() {
    try {
      var payload = JSON.stringify(memory);
      global.sessionStorage && global.sessionStorage.setItem(MEM_KEY, payload);
      logMem('write', payload);
    } catch (e) { /* 隐私模式/配额问题忽略 */ }
  }

  loadMemory();

  // ---------------- 元素寻址 ----------------

  function suffixOf(areaId) {
    var parts = String(areaId).split(':');
    return parts[1] || '';
  }

  function focusables(root) {
    var scope = root || document;
    return Array.prototype.filter.call(scope.querySelectorAll('[data-focusable]'), function (el) {
      // 顶部 tab 栏不属于内容区；隐藏面板/抽屉里的元素也不参与（offsetParent=null 即不可见）
      return !el.closest('[data-nav]') && el.offsetParent !== null;
    });
  }

  /**
   * 区域 → 元素池。顺序：别名表选择器 → 区域名当 id → [data-area] → class → 文档顺序兜底。
   * 别名选择器既可能命中容器（取其内部 data-focusable），也可能直接命中可聚焦元素本身。
   */
  function resolvePool(areaId) {
    var alias = AREA_CONTAINER[areaId];
    if (alias) {
      try {
        var hits = Array.prototype.filter.call(document.querySelectorAll(alias), function (el) {
          return !el.closest('[data-nav]');
        });
        if (hits.length) {
          if (hits[0].hasAttribute('data-focusable')) return hits;
          var merged = [];
          hits.forEach(function (c) { merged = merged.concat(focusables(c)); });
          if (merged.length) return merged;
        }
      } catch (e) { /* 选择器写错就退回下面 */ }
    }

    var s = suffixOf(areaId);
    if (s) {
      var byId = document.getElementById(s);
      if (byId) {
        // 区域名对应元素本身可聚焦（比如首页「查看全部」入口）
        if (byId.hasAttribute('data-focusable')) return [byId];
        var p1 = focusables(byId); if (p1.length) return p1;
      }
      var byArea = document.querySelector('[data-area="' + s + '"]');
      if (byArea) {
        if (byArea.hasAttribute('data-focusable')) return [byArea];
        var p2 = focusables(byArea); if (p2.length) return p2;
      }
      var byClass = document.querySelector('.' + s);
      if (byClass) {
        if (byClass.hasAttribute('data-focusable')) return [byClass];
        var p3 = focusables(byClass); if (p3.length) return p3;
      }
    }

    // 兜底：文档顺序里还没被别的区域领走的元素
    return focusables(null).filter(function (el) {
      for (var k in elByKey) {
        if (elByKey.hasOwnProperty(k) && elByKey[k] === el) return false;
      }
      return true;
    });
  }

  // ---------------- 焦点 ----------------

  function elOf(key) {
    var el = elByKey[key];
    if (el && document.body.contains(el)) return el;
    return document.querySelector('[data-nav-key="' + key + '"]');
  }

  function areaOfKey(key) {
    for (var id in areas) {
      if (!areas.hasOwnProperty(id)) continue;
      if (areas[id].items.indexOf(key) >= 0) return id;
    }
    var p = String(key).split(':');
    return p[0] + ':' + p[1];
  }

  /** 第一个有内容区（排除 tab 栏） */
  function firstContentArea(excludeId) {
    for (var id in areas) {
      if (!areas.hasOwnProperty(id)) continue;
      if (id === TABS_ID || id === excludeId) continue;
      if (areas[id].items.length) return id;
    }
    return null;
  }

  /** 顶部 tab 栏自动注册：上下进出内容区，OK 直接跳页 */
  function initTabBar() {
    if (areas[TABS_ID]) return;
    var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-nav] [data-page]'));
    if (!tabs.length) return;
    var keys = tabs.map(function (el, i) { return TABS_ID + ':' + i; });
    areas[TABS_ID] = {
      axis: 'x', itemCount: keys.length, columnsPerRow: 1,
      exitKeys: { down: '@content' }, items: keys
    };
    keys.forEach(function (k, i) {
      elByKey[k] = tabs[i];
      if (!tabs[i].hasAttribute('tabindex')) tabs[i].setAttribute('tabindex', '-1');
    });
  }

  /** 滚动：按元素相对容器的偏移算目标 scrollTop（不用 scrollIntoView） */
  function revealKey(key) {
    var el = elOf(key);
    if (!el) return;
    // 找最近的可滚动祖先
    var box = el.parentNode, scroller = null;
    while (box && box !== document.body) {
      var cs = global.getComputedStyle(box);
      var oy = cs ? cs.overflowY : 'visible';
      if ((oy === 'auto' || oy === 'scroll') && box.scrollHeight > box.clientHeight + 1) {
        scroller = box;
        break;
      }
      box = box.parentNode;
    }
    if (!scroller) return;
    var pad = 20;   // 焦点环外扩 16 设计 px（outline/offset + 光晕）+ 余量：滚动后环不能被滚动容器裁掉
    var top = el.offsetTop;
    var cur = scroller.scrollTop;
    var viewH = scroller.clientHeight;
    if (top - pad < cur) scroller.scrollTop = Math.max(0, top - pad);
    else if (top + el.offsetHeight + pad > cur + viewH) scroller.scrollTop = top + el.offsetHeight + pad - viewH;
  }

  function setFocus(key) {
    var el = elOf(key);
    if (!el) return false;
    if (state.focusedKey !== key) {
      var prev = state.focusedKey ? elOf(state.focusedKey) : null;
      if (prev) prev.removeAttribute('data-focused');
      state.focusedKey = key;
      el.setAttribute('data-focused', 'true');
      memory[areaOfKey(key)] = key;
      saveMemory();
      revealKey(key);
      if (typeof global.onFocusEnter === 'function') {
        try { global.onFocusEnter(key); } catch (e) { /* 页面回调异常不能打断焦点 */ }
      }
    } else {
      revealKey(key);
    }
    return true;
  }

  function defineArea(id, spec) {
    spec = spec || {};
    areas[id] = {
      axis: spec.axis || 'y',
      itemCount: spec.itemCount || 0,
      columnsPerRow: spec.columnsPerRow || 1,
      leftAlwaysExit: !!spec.leftAlwaysExit,
      exitKeys: spec.exitKeys || {},
      items: (areas[id] && areas[id].items) || []
    };
    return areas[id];
  }

  function setItems(areaId, keys) {
    var a = areas[areaId] || defineArea(areaId, {});
    keys = (keys || []).slice();
    a.items = keys;
    a.itemCount = keys.length;

    // key → element 绑定（按区域容器内的文档顺序）
    var pool = resolvePool(areaId);
    keys.forEach(function (key, i) {
      var el = pool[i] || document.querySelector('[data-nav-key="' + key + '"]');
      if (el) {
        elByKey[key] = el;
        if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      }
    });

    // 命中保留：当前焦点还在新列表里就不动；掉出列表则清掉，等页面 focus/restore
    if (state.focusedKey && areaOfKey(state.focusedKey) === areaId && keys.indexOf(state.focusedKey) < 0) {
      var prev = elOf(state.focusedKey);
      if (prev) prev.removeAttribute('data-focused');
      state.focusedKey = null;
    }
    if (memory[areaId] && keys.indexOf(memory[areaId]) < 0) {
      delete memory[areaId];
      saveMemory();
    }
  }

  /** 第一次 focus()：如果这个区有记忆，就恢复到记忆项 —— 跨页面 BACK 回到原处靠这条 */
  function takeLanding() {
    if (!landing) return null;
    var lk = landing;
    if (!elOf(lk)) return null;
    landing = null;
    state.bootFocused = true;
    if (!setFocus(lk)) return null;
    logLanding(lk);
    return lk;
  }
  function logLanding(key) {
    if (global.Native && global.Native.log) global.Native.log('i', 'focus landing ' + key);
  }

  function focusWithMemory(key) {
    var areaId = areaOfKey(key);
    var remembered = memory[areaId];
    if (!state.bootFocused && remembered && remembered !== key && elOf(remembered)) {
      state.bootFocused = true;
      return setFocus(remembered);
    }
    state.bootFocused = true;
    return setFocus(key);
  }

  function focus(key) {
    if (landing) {
      var lk = takeLanding();
      if (lk) return true;
    }
    return focusWithMemory(key);
  }

  /** 稳定落点：忽略区域记忆（避免旧 key 把焦点带偏）；仍优先消费待处理的切页着陆 */
  function focusExact(key) {
    if (landing) {
      var lk = takeLanding();
      if (lk) return true;
    }
    state.bootFocused = true;
    return setFocus(key);
  }

  function restore(pageKey) {
    // 精确区域 id
    if (memory[pageKey] && elOf(memory[pageKey])) return setFocus(memory[pageKey]);
    var prefix = pageKey + ':';
    var moved = false;
    Object.keys(memory).forEach(function (areaId) {
      if (moved || areaId.indexOf(prefix) !== 0) return;
      var key = memory[areaId];
      if (elOf(key) && setFocus(key)) moved = true;
    });
    return moved;
  }

  function moveWithin(areaId, dir, idx) {
    var a = areas[areaId];
    var cols = a.columnsPerRow > 0 ? a.columnsPerRow : 1;
    var n = -1;
    if (a.axis === 'x') {
      if (dir === 'left') n = idx - 1;
      else if (dir === 'right') n = idx + 1;
    } else if (a.axis === 'grid') {
      if (dir === 'left') n = idx - 1;
      else if (dir === 'right') n = idx + 1;
      else if (dir === 'up') n = idx - cols;
      else if (dir === 'down') n = idx + cols;
      // 网格横向不跨行
      if ((dir === 'left' || dir === 'right') &&
          (n < 0 || n >= a.items.length || Math.floor(n / cols) !== Math.floor(idx / cols))) {
        n = -1;
      }
    } else {
      if (dir === 'up') n = idx - 1;
      else if (dir === 'down') n = idx + 1;
    }
    if (n >= 0 && n < a.items.length) return a.items[n];
    return null;
  }

  function move(dir) {
    if (!state.focusedKey) {
      if (landing) { var lk0 = takeLanding(); if (lk0) return true; }
      for (var id in areas) {
        if (areas.hasOwnProperty(id) && areas[id].items.length) return setFocus(areas[id].items[0]);
      }
      return false;
    }
    var areaId = areaOfKey(state.focusedKey);
    var a = areas[areaId];
    if (!a) return false;
    var idx = a.items.indexOf(state.focusedKey);
    if (idx < 0) idx = 0;

    // 某些网格（歌单广场）按用户要求：LEFT 不管第几列都回左栏
    var target = (dir === 'left' && a.leftAlwaysExit) ? null : moveWithin(areaId, dir, idx);
    if (target) return setFocus(target);

    var exitArea = a.exitKeys[dir];
    // '@content'：从 tab 栏进内容区（优先记忆项）
    if (exitArea === '@content') {
      var pick = firstContentArea(areaId);
      if (pick) {
        var mem0 = memory[pick];
        var to0 = (mem0 && areas[pick].items.indexOf(mem0) >= 0) ? mem0 : areas[pick].items[0];
        return setFocus(to0);
      }
      return false;
    }
    if (exitArea && areas[exitArea] && areas[exitArea].items.length) {
      var ta = areas[exitArea];
      var to = null;
      // 上下跳去上一/下一块时，横排/网格保留当前列（同一列正上方/正下方），不要再落到第一项
      if ((dir === 'up' || dir === 'down') && (ta.axis === 'x' || ta.axis === 'grid')) {
        var wantIdx = idx;
        if (ta.axis === 'grid') {
          var srcCols = a.columnsPerRow || 1;
          var col = idx % srcCols;
          wantIdx = (dir === 'up' ? 0 : Math.max(0, Math.ceil(ta.items.length / (ta.columnsPerRow || 1)) - 1) * (ta.columnsPerRow || 1)) + col;
        }
        to = ta.items[Math.max(0, Math.min(ta.items.length - 1, wantIdx))];
      }
      if (!to) {
        var remembered = memory[exitArea];
        to = (remembered && ta.items.indexOf(remembered) >= 0)
          ? remembered
          : ((dir === 'up' || dir === 'left')
            ? ta.items[ta.items.length - 1]
            : ta.items[0]);
      }
      return setFocus(to);
    }
    // 内容区顶边再往上：回 tab 栏（页面零改动，靠引擎补这一跳）
    if (dir === 'up' && areaId !== TABS_ID && areas[TABS_ID] && areas[TABS_ID].items.length) {
      return setFocus(memory[TABS_ID] || areas[TABS_ID].items[0]);
    }
    return false;
  }

  function press() {
    if (!state.focusedKey) return false;
    // 顶部 tab 栏：按 OK 直接跳页（页面里 href 是 #hash，靠默认行为跳不过去）
    var el = elOf(state.focusedKey);
    if (el && el.closest('[data-nav]') && el.getAttribute('data-page')) {
      var target = el.getAttribute('data-page');
      if (target) { global.location.href = target + '.html'; return true; }
    }
    if (typeof global.onPress === 'function') {
      try { global.onPress(state.focusedKey); } catch (e) { return false; }
      return true;
    }
    // 页面用 onclick 写的（界面六屏就是），OK 直接派发点击，页面不用改成回调
    if (el && typeof el.click === 'function') {
      el.click();
      return true;
    }
    return false;
  }

  // ---------------- BACK 路由 ----------------

  function isRootPage() {
    var p = (global.location && global.location.pathname) || '';
    return /home\.html$/.test(p) || /\/$/.test(p) || /index\.html$/.test(p);
  }

  function isSettingsPage() {
    var p = (global.location && global.location.pathname) || '';
    return /settings\.html$/.test(p);
  }

  /** 当前可见的单页内层（弹层/侧板） */
  function visibleLayer() {
    for (var i = 0; i < LAYERS.length; i++) {
      var list = document.querySelectorAll(LAYERS[i]);
      for (var j = 0; j < list.length; j++) {
        var el = list[j];
        var cs = global.getComputedStyle(el);
        if (cs && cs.display !== 'none' && cs.visibility !== 'hidden' && el.offsetParent !== null) {
          return el;
        }
      }
    }
    return null;
  }

  function closeTopLayer() {
    var el = visibleLayer();
    if (!el) return false;
    el.style.display = 'none';
    if (typeof global.onLayerClose === 'function') {
      try { global.onLayerClose(el); } catch (e) { /* ignore */ }
    }
    return true;
  }

  function back() {
    // ① 单页内弹层/侧板：先关
    if (closeTopLayer()) return true;
    // ② 页面自己的 onBack（返回 false 表示已到最外层）
    if (typeof global.onBack === 'function') {
      var r = global.onBack();
      if (r === true) return true;
      if (r === false) return false;
    }
    // 设置页：配好了就回首页（首启落地页没有历史，BACK 不能把用户困住）
    if (isSettingsPage()) {
      var cfg = (global.Native && global.Native.config) ? global.Native.config() : null;
      if (cfg && cfg.configured) {
        global.location.href = 'home.html';
        return true;
      }
      return false;
    }
    if (isRootPage()) return false;   // 根页：交壳退出
    global.history.back();            // 二级页：返回上一层
    return true;
  }

  var holdTimer = null, longFired = false;
  function cancelHold() { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } }

  function handleKey(name) {
    if (name === 'okdown') {
      state.pressKey = state.focusedKey;
      longFired = false;
      cancelHold();
      var k0 = state.focusedKey;
      // 长按 OK（~600ms）→ 页面注册的 onLongOk(key)；松手不再触发普通 OK
      if (k0 && typeof global.onLongOk === 'function') {
        holdTimer = setTimeout(function () {
          holdTimer = null;
          if (state.focusedKey === k0 && state.pressKey === k0) {
            longFired = true;
            try { global.onLongOk(k0); } catch (e) { if (global.Native && global.Native.log) global.Native.log('e', 'onLongOk 异常: ' + e); }
          }
        }, 600);
      }
      return true;
    }
    if (name === 'okup') {
      cancelHold();
      var same = !!state.focusedKey && state.pressKey === state.focusedKey;
      state.pressKey = null;
      if (longFired) { longFired = false; return true; }
      if (same) { press(); return true; }
      return true;
    }
    if (name === 'back') return back();
    if (name === 'menu') {
      // MENU 键：壳转成 'menu' 到页面；页面注册 onMenuKey（player 切队列面板）
      if (typeof global.onMenuKey === 'function') { try { global.onMenuKey(); return true; } catch (e) {} }
      return true;
    }
    if (name && name.indexOf('digit') === 0) {
      // 数字键（语音结果选择页用）
      var d = parseInt(name.slice(5), 10);
      if (typeof global.onDigit === 'function') { try { global.onDigit(d); return true; } catch (e) {} }
      return false;
    }
    if (name === 'up' || name === 'down' || name === 'left' || name === 'right') {
      // 页面级方向键拦截（如进度条 ←/→ 调 seek）
      if (typeof global.onFocusKey === 'function') { try { if (global.onFocusKey(state.focusedKey, name)) return true; } catch (e) {} }
      return move(name);
    }
    return false;
  }

  global.VinyllaNav = {
    defineArea: defineArea,
    setItems: setItems,
    focus: focus,
    focusExact: focusExact,
    land: function (key) { try { global.sessionStorage.setItem(LAND_KEY, String(key || '')); } catch (e) {} },
    restore: restore,
    move: move,
    press: press,
    back: back,
    current: function () { return state.focusedKey; },
    handleKey: handleKey,
    get focusedKey() { return state.focusedKey; }
  };

  // 壳统一入口
  global.__vinyllaKey = function (name) {
    var t0 = global.performance ? global.performance.now() : 0;
    var r;
    try {
      r = handleKey(name);
    } catch (e) {
      if (global.Native && global.Native.log) global.Native.log('e', 'handleKey ' + name + ' 异常: ' + e);
      r = false;
    }
    if (t0 && name !== 'back' && global.Native && global.Native.log) {
      global.requestAnimationFrame(function () {
        global.Native.log('i', 'metric ' + name + ' ' + (global.performance.now() - t0).toFixed(1) + 'ms focus=' + state.focusedKey);
      });
    }
    return r === true;
  };

  /** 所有可交互元素强制 tabindex="-1"（DOM 永不获焦，WebView 默认焦点不会触发 focus:ring-*） */
  function lockDomFocus() {
    var els = document.querySelectorAll('#stage a, #stage button, #stage input, #stage select, #stage textarea, #stage [data-focusable], #stage [tabindex]');
    Array.prototype.forEach.call(els, function (el) {
      if (el.getAttribute('tabindex') !== '-1') el.setAttribute('tabindex', '-1');
    });
  }
  /** dev 自检：发现任何 tabindex > -1 就 warn（只打日志，不抛错） */
  function checkDomFocus() {
    var bad = Array.prototype.filter.call(document.querySelectorAll('#stage [tabindex]'), function (el) {
      return parseInt(el.getAttribute('tabindex'), 10) > -1;
    });
    if (bad.length && global.console) global.console.warn('[vinylla] tabindex>-1 自检: ' + bad.length + ' 个元素（应为 0）');
  }

  // 启动：先锁 DOM 焦点；tab 栏自动注册；页面首帧没给焦点时兜一下
  lockDomFocus();
  checkDomFocus();
  initTabBar();

  /**
   * 兜底区域：页面没有声明任何区域、但有 [data-focusable] 时，自动给它们一条纵向导航。
   * 这样只有几个按钮的页面（如 M3 的 lyrics.html / error.html）不用改 js 也能用遥控器。
   */
  function autoArea() {
    if (firstContentArea(null)) return false;
    var els = focusables(null);
    if (!els.length) return false;
    var keys = els.map(function (el, i) {
      var k = 'auto:' + i;
      el.setAttribute('data-nav-key', k);
      elByKey[k] = el;
      return k;
    });
    areas['auto:content'] = { axis: 'y', itemCount: keys.length, columnsPerRow: 1, exitKeys: {}, items: keys };
    setFocus(memory['auto:content'] || keys[0]);
    return true;
  }

  // 浏览器/兜底：BACK 键先走引擎的分层逻辑（弹层 → onBack → 路由），
  // 用捕获阶段拦住 keys.js 直接 history.back()，避免"弹层没关就退页"。
  document.addEventListener('keydown', function (e) {
    var code = e.keyCode || e.which;
    if (e.key === 'Escape' || e.key === 'Backspace' || code === 4) {
      e.preventDefault();
      e.stopPropagation();
      back();
    }
  }, true);

  global.addEventListener('load', function () {
    lockDomFocus();
    initTabBar();
    if (landing) takeLanding();
    if (state.focusedKey) return;
    if (firstContentArea(null)) {
      // 页面已有区域：按记忆恢复首焦点
      var id0 = firstContentArea(null);
      var mem0 = memory[id0];
      if (!state.bootFocused && mem0 && areas[id0].items.indexOf(mem0) >= 0) {
        state.bootFocused = true;
        setFocus(mem0);
      } else {
        setFocus(areas[id0].items[0]);
      }
      return;
    }
    // 数据是异步来的页面（首页/榜单）：等一拍再决定要不要用兜底区域
    setTimeout(function () {
      if (state.focusedKey || firstContentArea(null)) return;
      autoArea();
    }, 400);
    var id = firstContentArea(null);
    if (!id) return;
    var mem = memory[id];
    if (!state.bootFocused && mem && areas[id].items.indexOf(mem) >= 0) {
      state.bootFocused = true;
      setFocus(mem);
    } else {
      setFocus(areas[id].items[0]);
    }
  });

  // 动态注入的按钮/链接（搜索结果、空态等）也一律锁 tabindex="-1"
  if (global.MutationObserver && document.body) {
    new MutationObserver(function () { lockDomFocus(); })
      .observe(document.body, { childList: true, subtree: true });
  }
})(window);
