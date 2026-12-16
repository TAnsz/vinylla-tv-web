/* M3 设置页：rail 5（m3-rail.js 接管）/ 左子导航 4（y）/ 右表单 N（y）/ 底栏 3（x）
   契约：服务端地址 / 鉴权状态 / 默认音质 / 测试连接 / 手机扫码配对；「完成」→ home 且焦点落 m3:hero:0 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp;

  var tabs = Array.prototype.slice.call(document.querySelectorAll('.st-tab'));
  var panels = Array.prototype.slice.call(document.querySelectorAll('[data-panel]'));
  var panelBox = document.getElementById('panel');
  var pairPanel = document.getElementById('pair-panel');
  var footer = document.getElementById('bottom');

  function log(m) { if (N && N.log) N.log('i', 'm3-settings ' + m); }
  function cfg() { return (N && N.config) ? N.config() : { configured: false, server: '', quality: '320' }; }
  function id(x) { return document.getElementById(x); }

  function paint() {
    var c = cfg();
    id('st-banner').hidden = !!c.configured;
    id('f-server').textContent = c.server || '未配置';
    id('f-quality').textContent = '较高 ' + (c.quality || '320') + 'k';
    // B5：播放/外观/关于三子页的动态值
    var pf = (A && A.prefs) ? A.prefs() : { quality: '320k', shuffle: false, repeat: 'off' };
    var e;
    e = id('set-quality'); if (e) e.textContent = pf.quality;
    var modeNames = { order: '顺序播放', all: '列表循环', one: '单曲循环', shuffle: '随机播放' };
    e = id('set-mode'); if (e) e.textContent = modeNames[pf.mode] || '顺序播放';
    var bg = true;
    if (N && N.backgroundPlay) { try { bg = !!N.backgroundPlay(); } catch (err) { bg = true; } }
    else { try { bg = localStorage.getItem('vinylla:bgplay') !== '0'; } catch (err) { bg = true; } }
    e = id('set-bgplay'); if (e) e.textContent = bg ? '开启' : '关闭';
    e = id('set-version'); if (e) e.textContent = (c.version || '0.1.12') + (c.versionCode ? ' (' + c.versionCode + ')' : '');
    e = id('set-server'); if (e) e.textContent = c.server || '未配置';
    e = id('set-auth'); if (e) e.textContent = '应用密钥 · 已内置';
    log('paint configured=' + c.configured);
  }

  /** 当前可见面板 → 表单区域 re-register（表单行随子导航变化） */
  function syncFormArea() {
    var vis = panels.filter(function (p) { return !p.classList.contains('hidden'); })[0];
    if (!vis) return [];
    var rows = Array.prototype.slice.call(vis.querySelectorAll('[data-focusable]'));
    rows.forEach(function (r, i) { r.setAttribute('data-nav-key', 'st:form:' + i); });
    F.defineArea('st:form', { axis: 'y', itemCount: rows.length, exitKeys: { left: 'st:sub', down: 'st:bottom' } });
    F.setItems('st:form', rows.map(function (_, i) { return 'st:form:' + i; }));
    return rows;
  }

  function showTab(name, focusTab) {
    tabs.forEach(function (t) { t.classList.toggle('on', t.getAttribute('data-tab') === name); });
    panels.forEach(function (p) { p.classList.toggle('hidden', p.getAttribute('data-panel') !== name); });
    syncFormArea();
    if (focusTab !== false) {
      var idx = tabs.map(function (t) { return t.getAttribute('data-tab'); }).indexOf(name);
      if (idx >= 0) F.focus('st:sub:' + idx);
    }
  }

  tabs.forEach(function (t, i) {
    t.onclick = function () { showTab(t.getAttribute('data-tab')); log('tab ' + t.getAttribute('data-tab')); };
  });

  // ---------------- 服务端地址编辑层（st:edit；data-layer → BACK 先关层，层内焦点自闭合） ----------------
  // 真 <input> 预填当前地址；遥控器方向键仍由 VinyllaNav 走 onFocusKey（左右移光标/上下进出），
  // 数字键走 onDigit（壳把数字键转成 digitN），字母/符号由系统键盘或本机输入法写入 input。
  // ENTER（OK）保存、BACK 取消；空串按「报错不保存」处理（配对页同样拒绝空地址）。
  var editPanel = id('edit-panel');
  var editInput = id('edit-server');
  var editErr = id('edit-server-err');
  var editOpen = false, editBusy = false;
  var EDIT_KEYS = ['st:edit:0', 'st:edit:1', 'st:edit:2', 'st:edit:3', 'st:edit:4'];

  function editVisible() { return editOpen && editPanel && editPanel.style.display !== 'none'; }

  function setEditErr(msg) {
    if (!editErr) return;
    editErr.textContent = msg || '';
    if (msg) editErr.classList.remove('hidden'); else editErr.classList.add('hidden');
  }

  // 编辑层打开时把底下的 rail/表单/底栏隐藏（零半透明遮罩；层级审计只看得到层内 5 个焦点）
  function setEditBackdrop(hidden) {
    var els = document.querySelectorAll('#stage > div > aside, #stage > div > main, #stage > div > footer');
    Array.prototype.forEach.call(els, function (el) { el.style.display = hidden ? 'none' : ''; });
  }

  function openEdit() {
    if (!editPanel || !editInput) return;
    var cur = cfg().server || '';
    editInput.value = cur;
    editInput.removeAttribute('aria-invalid');
    setEditErr('');
    editBusy = false;
    editOpen = true;
    setEditBackdrop(true);
    editPanel.classList.remove('hidden');
    editPanel.style.display = 'flex';
    F.defineArea('st:edit', { axis: 'x', itemCount: EDIT_KEYS.length, exitKeys: {} });
    F.setItems('st:edit', EDIT_KEYS);
    F.focus('st:edit:0');
    // 打开即全选当前地址：遥控器/APKSim commitText/键盘输入都直接替换旧值，不用先删
    try {
      editInput.focus({ preventScroll: true });
      editInput.select();
      if (typeof editInput.selectionStart === 'number' && editInput.value &&
          editInput.selectionStart === editInput.selectionEnd) {
        editInput.setSelectionRange(0, editInput.value.length);
      }
    } catch (e) {}
    log('edit open');
  }

  function closeEdit(restoreRow) {
    if (!editPanel) return;
    editOpen = false;
    editBusy = false;
    editPanel.style.display = 'none';
    editPanel.classList.add('hidden');
    setEditBackdrop(false);
    try { editInput.blur(); } catch (e) {}
    if (restoreRow !== false) F.focus('st:form:0');
    log('edit close');
  }

  function normalizeServer(raw) {
    var v = String(raw == null ? '' : raw).trim();
    if (!v) return { ok: false, msg: '地址不能为空' };
    if (/\s/.test(v)) return { ok: false, msg: '地址里不能有空格' };
    if (!/^https?:\/\//i.test(v)) return { ok: false, msg: '地址要以 http:// 或 https:// 开头' };
    var rest = v.replace(/^https?:\/\//i, '');
    var hostport = rest.split('/')[0];
    var m = /^([A-Za-z0-9_](?:[A-Za-z0-9_.-]*[A-Za-z0-9_])?)(?::(\d{1,5}))?$/.exec(hostport);
    if (!m) return { ok: false, msg: '主机格式不对，例如 http://192.168.31.56:18090' };
    if (m[2] != null) {
      var p = parseInt(m[2], 10);
      if (!(p >= 1 && p <= 65535)) return { ok: false, msg: '端口要在 1–65535 之间' };
    }
    return { ok: true, value: v.replace(/\/+$/, '') };
  }

  function confirmEdit() {
    if (!editOpen || editBusy) return;
    var r = normalizeServer(editInput.value);
    if (!r.ok) {
      setEditErr(r.msg);
      editInput.setAttribute('aria-invalid', 'true');
      F.focus('st:edit:0');
      try { editInput.focus({ preventScroll: true }); } catch (e) {}
      log('edit invalid');
      return;
    }
    if (!N || !N.saveConfig) {
      setEditErr('壳未接入，无法保存');
      F.focus('st:edit:0');
      return;
    }
    editBusy = true;
    setEditErr('');
    editInput.removeAttribute('aria-invalid');
    var q = cfg().quality || '320';
    log('edit save begin');
    N.saveConfig({ server: r.value, quality: q }).then(function () {
      editBusy = false;
      var t = id('f-test');
      if (t) { t.textContent = '未测试'; t.style.color = ''; }
      closeEdit(true);
      paint();
      log('edit saved');
    }, function (err) {
      editBusy = false;
      setEditErr('保存失败：' + ((err && err.msg) || (err && err.code ? 'code=' + err.code : '未知错误')));
      F.focus('st:edit:0');
    });
  }

  function caretPos() {
    try { if (typeof editInput.selectionStart === 'number') return editInput.selectionStart; } catch (e) {}
    return (editInput.value || '').length;
  }
  function selectionEnd() {
    try { if (typeof editInput.selectionEnd === 'number') return Math.max(caretPos(), editInput.selectionEnd); } catch (e) {}
    return caretPos();
  }
  function setCaret(p) { try { editInput.setSelectionRange(p, p); } catch (e) {} }

  function insertAtCaret(text) {
    var v = editInput.value || '';
    var s = caretPos(), e = selectionEnd();
    editInput.value = v.slice(0, s) + text + v.slice(e);
    setCaret(s + text.length);
    setEditErr('');
    editInput.removeAttribute('aria-invalid');
  }
  function backspaceEdit() {
    var v = editInput.value || '';
    var s = caretPos(), e = selectionEnd();
    if (e > s) { editInput.value = v.slice(0, s) + v.slice(e); setCaret(s); }
    else if (s > 0) { editInput.value = v.slice(0, s - 1) + v.slice(s); setCaret(s - 1); }
    else return;
    setEditErr('');
    editInput.removeAttribute('aria-invalid');
  }
  function moveCaret(delta) {
    var v = editInput.value || '';
    var s = caretPos(), e = selectionEnd();
    var p = delta < 0 ? Math.max(0, s - 1) : Math.min(v.length, e + 1);
    setCaret(p);
  }

  if (editInput) {
    // nav.press() 用 el.click() 派发（detail=0）→ 视为 OK 确认；鼠标点输入框只做聚焦编辑
    editInput.addEventListener('click', function (e) {
      if (!editOpen) return;
      if (e.detail === 0) { confirmEdit(); return; }
      try { editInput.focus({ preventScroll: true }); } catch (err) {}
    });
    editInput.addEventListener('input', function () { setEditErr(''); editInput.removeAttribute('aria-invalid'); });
  }
  if (id('edit-save')) id('edit-save').onclick = function () { confirmEdit(); };
  if (id('edit-cancel')) id('edit-cancel').onclick = function () { closeEdit(true); };
  if (id('edit-del')) id('edit-del').onclick = function () { backspaceEdit(); log('edit del'); };
  if (id('edit-clear')) id('edit-clear').onclick = function () {
    editInput.value = '';
    try { editInput.setSelectionRange(0, 0); } catch (e) {}
    setEditErr('');
    editInput.removeAttribute('aria-invalid');
    log('edit clear');
  };

  // 焦点进入层内输入框 → DOM 聚焦（接收字母/输入法）；移到按钮 → 释放 DOM 焦点
  window.onFocusEnter = function (key) {
    if (!editOpen) return;
    if (key === 'st:edit:0') {
      try { editInput.focus({ preventScroll: true }); } catch (e) {}
    } else if (String(key).indexOf('st:edit:') === 0) {
      try { editInput.blur(); } catch (e) {}
    }
  };

  // 层内方向键闭合：输入框左右移光标、下到按钮；按钮左右移动、上回输入框；不逃出层
  window.onFocusKey = function (key, dir) {
    if (!editVisible()) return false;
    if (key === 'st:edit:0') {
      if (dir === 'left') { moveCaret(-1); return true; }
      if (dir === 'right') { moveCaret(1); return true; }
      if (dir === 'down') { F.focus('st:edit:1'); return true; }
      return true;
    }
    if (String(key).indexOf('st:edit:') === 0) {
      var order = ['st:edit:1', 'st:edit:2', 'st:edit:3', 'st:edit:4'];
      var i = order.indexOf(key);
      if (dir === 'up') { F.focus('st:edit:0'); return true; }
      if (dir === 'left') { F.focus(i > 0 ? order[i - 1] : 'st:edit:0'); return true; }
      if (dir === 'right') { if (i >= 0 && i < order.length - 1) F.focus(order[i + 1]); return true; }
      return true;
    }
    return false;
  };

  // 壳把数字键转成 digitN；层内插到光标处
  window.onDigit = function (d) {
    if (!editVisible() || F.current() !== 'st:edit:0') return;
    insertAtCaret(String(d));
  };

  // 浏览器里退格别被 nav 的分层 BACK 抢走（壳里 Backspace 原样落到 input，不走这里）
  window.addEventListener('keydown', function (e) {
    if (!editVisible()) return;
    if (document.activeElement === editInput && (e.key === 'Backspace' || e.key === 'Delete')) e.stopPropagation();
  }, true);

  // nav.js 关掉 data-layer 后回调（含 #pair-panel）：同步内部状态并回原行
  window.onLayerClose = function (el) {
    if (el && el.id === 'edit-panel') {
      closeEdit(true);
    } else if (el && el.id === 'pair-panel') {
      try { if (N && N.closePair) N.closePair(); } catch (e) {}
      try { el.classList.add('hidden'); el.classList.remove('flex'); el.style.display = 'none'; } catch (e2) {}
      F.focus('st:form:4');
    }
  };

  // 表单动作
  function onAct(name) {
    if (name === 'edit-server') {
      openEdit();
    } else if (name === 'test') {
      var el = id('f-test');
      el.textContent = '测试中…';
      if (!N || !N.api) { el.textContent = '壳未接入'; return; }
      N.api('/health', {}).then(function () { el.textContent = '✓ 连接正常'; el.style.color = '#006a63'; log('health ok'); })
        .catch(function (e) { el.textContent = '✗ 失败' + (e && e.code ? ' code=' + e.code : ''); el.style.color = '#ba1a1a'; });
    } else if (name === 'pair') {
      pairPanel.classList.remove('hidden'); pairPanel.classList.add('flex'); pairPanel.style.display = 'flex';
      var img = id('qr'), urlEl = id('pair-url');
      if (!N) { urlEl.textContent = '壳未接入'; return; }
      var p = N.showPair ? N.showPair() : null;
      if (!p || !p.ok) { urlEl.textContent = (p && p.msg) || '配对服务不可用'; return; }
      urlEl.textContent = p.url;
      var qr = N.pairQr ? N.pairQr(p.url) : null;
      if (qr) img.src = qr;
      log('pair ' + p.url);
    } else if (name === 'done') {
      // 完成 → 把当前地址/音质保存（默认地址预填，用户改过的值优先；不带 token 字段，芯片里的 token 不动），
      // 然后回首页并让焦点落在 hero。保存失败也照常进首页（默认地址本来就内置）。
      var finish = function () {
        try { sessionStorage.setItem('vinylla:homeFocus', 'm3:hero:0'); } catch (e) {}
        location.href = 'home.html';
      };
      var c = cfg();
      if (N && N.saveConfig && c.server) {
        log('done save server=' + c.server + ' quality=' + (c.quality || '320'));
        N.saveConfig({ server: c.server, quality: c.quality || '320' }).then(finish, finish);
      } else {
        finish();
      }
    }
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-act]'), function (row) {
    row.onclick = function () { onAct(row.getAttribute('data-act')); };
  });
  // B5：播放子页的三项设置（音质/随机/循环）可直接切换并写 localStorage（app.js 持久化）
  Array.prototype.forEach.call(document.querySelectorAll('[data-set]'), function (row) {
    row.onclick = function () {
      var k = row.getAttribute('data-set');
      if (!A) return;
      if (k === 'quality') {
        var opts = A.qualityOptions ? A.qualityOptions() : ['128k', '320k'];
        var curQ = (A.prefs && A.prefs().quality) || '320k';
        var nx = opts[(opts.indexOf(curQ) + 1) % opts.length];
        if (A.setQuality) A.setQuality(nx);
        log('set quality ' + nx);
      } else if (k === 'mode') { A.cycleMode(); }
      else if (k === 'bgplay') {
        var curBg = true;
        if (N && N.backgroundPlay) { try { curBg = !!N.backgroundPlay(); } catch (err) {} }
        else { try { curBg = localStorage.getItem('vinylla:bgplay') !== '0'; } catch (err) {} }
        var nextBg = !curBg;
        if (N && N.setBackgroundPlay) N.setBackgroundPlay(nextBg);
        try { localStorage.setItem('vinylla:bgplay', nextBg ? '1' : '0'); } catch (err) {}
        log('bgplay=' + nextBg);
      }
      paint();
    };
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-goto]'), function (row) {
    row.onclick = function () { location.href = row.getAttribute('data-goto'); };
  });

  // 底栏三键（与播放状态共享）
  var fbtns = footer ? Array.prototype.slice.call(footer.querySelectorAll('button')) : [];
  fbtns.forEach(function (b) { b.setAttribute('data-focusable', ''); b.setAttribute('tabindex', '-1'); b.setAttribute('data-nav-key', 'st:bottom:' + fbtns.indexOf(b)); });
  if (fbtns[0] && A) fbtns[0].onclick = function () { A.playIndex(A.currentIndex() - 1, null, { nav: false }); };
  if (fbtns[1] && A) fbtns[1].onclick = function () { A.togglePlay(); };
  if (fbtns[2] && A) fbtns[2].onclick = function () { A.playIndex(A.currentIndex() + 1, null, { nav: false }); };
  var footCache = {};
  function paintFooter() {
    if (!A) return;
    var st = A.playerState();
    var t = st.title || '未在播放';
    var a = st.artist || '—';
    if (footCache.title !== t) { footCache.title = t; id('fb-title').textContent = t; }
    if (footCache.artist !== a) { footCache.artist = a; id('fb-artist').textContent = a; }
  }
  setInterval(paintFooter, 500);

  // 区域：子导航 4（y）↔ 表单 N（y）↔ 底栏 3（x）
  F.defineArea('st:sub', { axis: 'y', itemCount: tabs.length, exitKeys: { right: 'st:form', down: 'st:form', left: 'm3:rail' } });
  F.setItems('st:sub', tabs.map(function (_, i) { return 'st:sub:' + i; }));
  F.defineArea('st:bottom', { axis: 'x', itemCount: fbtns.length, exitKeys: { up: 'st:form' } });
  F.setItems('st:bottom', fbtns.map(function (_, i) { return 'st:bottom:' + i; }));

  // BACK：配对面板先关 → 已配置回首页 → 未配置交壳
  function pairOpen() { return pairPanel.style.display === 'flex' || !pairPanel.classList.contains('hidden'); }
  function closePair() { pairPanel.classList.add('hidden'); pairPanel.classList.remove('flex'); pairPanel.style.display = 'none'; if (N && N.closePair) N.closePair(); F.focus('st:form:4'); }
  window.onBack = function () {
    if (pairOpen()) { closePair(); return true; }
    if (cfg().configured) { location.href = 'home.html'; return true; }
    return false;
  };

  paint();
  showTab('server', false);
  if (F.focusExact) F.focusExact('st:sub:0'); else F.focus('st:sub:0');
  paintFooter();
})();
