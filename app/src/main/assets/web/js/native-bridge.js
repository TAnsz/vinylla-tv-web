/**
 * 把壳注入的裸 bridge（`window.NativeRaw`）包成契约里的 `window.Native`。
 *
 * ```js
 * window.Native = {
 *   api(path, params) -> Promise<{code,data,msg}>,   // 壳里发请求，自动带鉴权；失败 reject
 *   config() -> {server, configured, quality},      // 同步；不含 token
 *   saveConfig({server, token, quality}) -> Promise,
 *   play(url), pause(), stop(), seek(ms),
 *   position() -> Promise<number>,                  // resolve 成毫秒数
 *   showPair() -> {ok, url, port, qr} | {ok:false,msg},  // qr 是 PNG dataURL（同步）
 *   closePair(),
 *   log(level, msg)
 * }
 * ```
 * 约定：后端 `code === 0` 视为成功；`api()` 其余情况 reject（带 {code,msg}）。
 */
(function (global) {
  'use strict';

  var raw = global.NativeRaw;

  // ---------------- 壳 → 页面：语音 query / 音量 OSD（任何页面都可收到） ----------------
  // 收到语音 query：不在 voice.html 就跳过去（?q=）；已在 voice.html 则派发事件
  global.__nativeVoiceQuery = function (q) {
    q = String(q == null ? '' : q).trim();
    if (!q) return;
    if (/(^|\/)voice\.html$/.test(global.location.pathname)) {
      try { global.dispatchEvent(new CustomEvent('vinylla:voice', { detail: q })); } catch (e) {}
    } else {
      global.location.href = 'voice.html?q=' + encodeURIComponent(q);
    }
  };

  // 音量 OSD：右上 pill（音量条 + 数字），2 秒自动消失；不碰播放、不碰布局
  var volEl = null, volTimer = null;
  global.__showVolume = function (level, max) {
    if (!document.body) return;
    max = Math.max(1, Number(max) || 1); level = Math.max(0, Math.min(max, Number(level) || 0));
    if (!volEl) {
      volEl = document.createElement('div');
      volEl.id = 'volume-osd';
      volEl.style.cssText = 'position:fixed;right:28px;top:28px;z-index:9999;display:flex;align-items:center;gap:10px;' +
        'padding:10px 16px;border-radius:999px;background:#121c2d;color:#fff;font-size:15px;font-weight:600;' +
        'font-family:inherit;pointer-events:none;opacity:0;transition:opacity .15s;';
      document.body.appendChild(volEl);
    }
    var pct = Math.round(100 * level / max);
    volEl.innerHTML = '<span class="material-symbols-outlined" style="font-size:20px">' + (level === 0 ? 'volume_off' : 'volume_up') + '</span>' +
      '<span style="display:inline-block;width:90px;height:6px;border-radius:999px;background:rgba(255,255,255,.28);overflow:hidden">' +
      '<span style="display:block;height:100%;width:' + pct + '%;background:#8B9BFF"></span></span>' +
      '<span>' + level + '/' + max + '</span>';
    volEl.style.opacity = '1';
    if (volTimer) clearTimeout(volTimer);
    volTimer = setTimeout(function () { if (volEl) volEl.style.opacity = '0'; }, 2000);
  };


  // 离线二维码先定义：没有壳（浏览器里跑）时也能用，方便本地自测与出码耗时测量
  function makeQrDataUrl(text, cellSize, margin) {
    if (!global.qrcode) return null;
    try {
      var qr = global.qrcode(0, 'M');
      qr.addData(String(text));
      qr.make();
      // 12px/格：29 模块的 URL 出图约 440px，页面按 160 CSS px（dpr2 = 320 设备像素）显示不虚
      return qr.createDataURL(cellSize || 12, margin == null ? 4 : margin);
    } catch (e) {
      if (global.Native && global.Native.log) global.Native.log('e', 'qr 生成失败: ' + e);
      return null;
    }
  }
  global.VinyllaQr = { make: makeQrDataUrl };

  // ---- 离线提示 + 封面兜底（两道都是全局的，页面脚本不用各自处理）----
  var offlineEl = null;
  function offlineBadge(show, msg) {
    if (!document.body) return;
    if (!offlineEl) {
      offlineEl = document.createElement('div');
      offlineEl.id = 'offline-badge';
      offlineEl.style.cssText = 'position:fixed;right:48px;bottom:38px;padding:4px 12px;border-radius:999px;' +
        'background:rgba(245,165,36,.20);color:#7A4A00;font-size:12px;font-weight:600;z-index:60;pointer-events:none';
      document.body.appendChild(offlineEl);
    }
    offlineEl.textContent = msg || '';
    offlineEl.style.display = show ? 'block' : 'none';
  }
  global.VinyllaOffline = offlineBadge;

  /** 按歌曲 id 稳定挑一张自制默认封面（m3/img/ph-1..6.svg）；无图/加载失败都用它 */
  function placeholderFor(key) {
    var s = String(key == null ? '' : key), h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return 'img/ph-' + (h % 6 + 1) + '.svg';
  }
  global.VinyllaPlaceholderImage = placeholderFor;

  // 封面兜底（全站唯一一套；页面只声明 data-local 备用本地图，不再各自写 onerror）：
  //   1. 远程封面失败 → 先换 data-local 指的本地封面（只试一次）
  //   2. 本地也没有/也失败 → 去掉 src 铺渐变色块，绝不留裂图图标
  function imgPlaceholder(img) {
    if (img.getAttribute('data-ph-tried') === '1') { img.style.background = '#EEF0FF'; return; }
    img.setAttribute('data-ph-tried', '1');
    img.style.background = '';
    img.src = placeholderFor(img.getAttribute('data-ph-key') || img.getAttribute('src') || img.getAttribute('alt') || '');
  }

  function imgFailed(img) {
    var local = img.getAttribute('data-local');
    if (local && img.getAttribute('data-local-tried') !== '1') {
      img.setAttribute('data-local-tried', '1');
      img.src = local;
      return;
    }
    imgPlaceholder(img);
  }

  function bindImgFallback(root) {
    var scope = (root && root.querySelectorAll) ? root : document;
    var imgs = scope.querySelectorAll('img:not([data-fallback])');
    Array.prototype.forEach.call(imgs, function (img) {
      img.setAttribute('data-fallback', '1');
      img.addEventListener('error', function () { imgFailed(img); });
      // 插入前就已经 404 的图不会再派发 error，这里当场补一次
      if (img.getAttribute('src') && img.complete && img.naturalWidth === 0) imgFailed(img);
    });
  }
  global.VinyllaBindImages = bindImgFallback;
  if (document.body) {
    bindImgFallback();
    new MutationObserver(function () { bindImgFallback(); })
      .observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener('DOMContentLoaded', function () { bindImgFallback(); });
  }

  // ---- 本机开发代理开关（默认关闭）----
  // 只有访问过 ?dev=1 的浏览器才打开（写 localStorage），之后页面用同源 /api/*（由 tools/devproxy.mjs 转发）。
  // APK 里没有这个开关的来源；不手动带 ?dev=1 就不会走这条路。
  var DEV_KEY = 'devProxy';
  var DEV = false;
  try {
    if (/[?&]dev=1(?:&|$)/.test(global.location.search)) global.localStorage.setItem(DEV_KEY, '1');
    if (/[?&]dev=0(?:&|$)/.test(global.location.search)) global.localStorage.removeItem(DEV_KEY);
    DEV = global.localStorage.getItem(DEV_KEY) === '1';
  } catch (e) { DEV = false; }

  if (!raw && DEV) {
    var devState = { trackId: '', url: '', position: 0, duration: 0, playing: false, ended: false, errorCode: 0, errorMsg: '', mode: 'order' };
    function devEmit() {
      try { if (global.__nativePlayerState) global.__nativePlayerState(JSON.stringify(devState)); } catch (e) {}
    }
    setInterval(function () {
      if (devState.playing && !devState.errorCode) {
        devState.position += 250;
        if (devState.duration > 0 && devState.position >= devState.duration) {
          devState.position = devState.duration; devState.playing = false; devState.ended = true;
        }
      }
      devEmit();
    }, 250);
    global.__devNativeFail = function (code, msg) {
      devState.errorCode = code || 4; devState.errorMsg = msg || 'MEDIA_ELEMENT_ERROR: Format error'; devState.playing = false; devEmit();
    };
    global.Native = {
      api: function (path, params) {
        var method = 'GET', body = null, qs = '';
        try {
          var o = JSON.parse(JSON.stringify(params || {}));
          if (o && o.__method === 'POST') {
            method = 'POST';
            delete o.__method;
            body = JSON.stringify(o);
          } else {
            var flat = [];
            for (var k in o) {
              if (k === '__method' || o[k] == null || o[k] === '') continue;
              flat.push(encodeURIComponent(k) + '=' + encodeURIComponent(o[k]));
            }
            if (flat.length) qs = '?' + flat.join('&');
          }
        } catch (e) { /* 参数构造失败就裸 GET */ }
        return global.fetch(String(path) + qs, {
          method: method,
          headers: body ? { 'Content-Type': 'application/json' } : {},
          body: body
        }).then(function (r) {
          return r.text().then(function (t) {
            var j;
            try { j = JSON.parse(t); } catch (e) { throw { code: -1, msg: 'dev 代理返回非 JSON' }; }
            if (!j || j.code !== 0) throw j || { code: -1, msg: 'bad json' };
            return j;
          });
        });
      },
      config: function () {
        var s = null, q = '320';
        try {
          s = global.localStorage.getItem('vinylla:dev:server');
          q = global.localStorage.getItem('vinylla:dev:quality') || '320';
        } catch (e) {}
        var server = s == null ? 'devproxy' : s;
        return { server: server, configured: !!server, quality: q };
      },
      saveConfig: function (c) {
        c = c || {};
        try {
          if (c.server != null) global.localStorage.setItem('vinylla:dev:server', String(c.server).trim());
          if (c.quality != null) global.localStorage.setItem('vinylla:dev:quality', String(c.quality));
        } catch (e) {}
        return Promise.resolve({ code: 0 });
      },
      play: function (u) { devState.url = String(u || ''); if (global.console) global.console.log('[dev] play ' + devState.url.split('?')[0]); },
      playItem: function (obj) {
        obj = obj || {};
        devState.trackId = String(obj.id || '');
        devState.url = String(obj.url || '');
        devState.position = 0;
        devState.duration = Math.max(0, Number(obj.duration || 0) * 1000);
        devState.playing = true; devState.ended = false; devState.errorCode = 0; devState.errorMsg = '';
        if (global.console) global.console.log('[dev] playItem id=' + devState.trackId + ' ' + devState.url.split('?')[0]);
        setTimeout(devEmit, 0);
      },
      pause: function () { devState.playing = false; devEmit(); },
      resume: function () { if (devState.ended) { devState.position = 0; devState.ended = false; } devState.playing = true; devEmit(); },
      stop: function () { devState.playing = false; devState.ended = false; devState.position = 0; devEmit(); },
      seek: function (ms) { devState.position = Math.max(0, Math.min(devState.duration || 0, Number(ms) || 0)); if (devState.position < devState.duration) devState.ended = false; devEmit(); },
      setQueue: function () {}, setMode: function (mode) { devState.mode = String(mode || 'order'); },
      playerState: function () {
        return { trackId: devState.trackId, url: devState.url, position: devState.position, duration: devState.duration,
          playing: devState.playing, buffering: false, ended: devState.ended, errorCode: devState.errorCode,
          errorMsg: devState.errorMsg, mode: devState.mode };
      },
      setBackgroundPlay: function (b) { try { localStorage.setItem('vinylla:bgplay', b ? '1' : '0'); } catch (e) {} },
      backgroundPlay: function () { try { return localStorage.getItem('vinylla:bgplay') !== '0'; } catch (e) { return true; } },
      closePair: function () {},
      position: function () { return Promise.resolve(devState.position); },
      showPair: function () { return { ok: false, msg: 'dev 环境无配对服务' }; },
      setLayer: function () {},
      log: function (l, m) { if (global.console) global.console.log('[dev:' + l + '] ' + m); }
    };
    global.__devProxy = true;
    return;
  }

  if (!raw) {
    global.Native = null;
    global.__nativeMissing = true;
    return;
  }

  var seq = 0;
  var pending = {};
  var lastPair = null;
  var lastQrMs = null;

  /** 壳在后台线程把二维码编好后推过来（离线生成，不依赖外网二维码服务） */
  global.__onPairQr = function (dataUrl) {
    var img = document.getElementById('qr');
    // 页面已经本地出码就不要用壳这条慢路径覆盖（壳是兜底）
    if (img && dataUrl && !(img.src && img.src.indexOf('data:') === 0)) img.src = dataUrl;
    var urlEl = document.getElementById('pair-url');
    if (urlEl && lastPair && lastPair.url) urlEl.textContent = lastPair.url;
  };

  global.__nativeResolve = function (id, text) {
    var p = pending[id];
    if (!p) return;
    delete pending[id];
    var obj;
    try {
      obj = JSON.parse(text);
    } catch (e) {
      obj = { code: -1, data: null, msg: 'bridge 返回的不是 JSON' };
    }
    if (obj && obj.code === 0) p.resolve(obj);
    else p.reject(obj || { code: -1, msg: 'unknown' });
  };

  function call(invoke) {
    return new Promise(function (resolve, reject) {
      var id = 'c' + (++seq);
      pending[id] = { resolve: resolve, reject: reject };
      try {
        invoke(id);
      } catch (e) {
        delete pending[id];
        reject({ code: -1, msg: 'bridge 调用失败: ' + e });
      }
    });
  }

  global.Native = {
    api: function (path, params) {
      var p = call(function (id) {
        raw._api(id, String(path), JSON.stringify(params || {}));
      });
      // 接口失败 → 右上角给一行「离线数据」小提示（回退 fixture 由各页面自己做）
      return p.then(function (r) {
        if (global.VinyllaOffline) global.VinyllaOffline(false);
        return r;
      }, function (e) {
        if (global.VinyllaOffline) global.VinyllaOffline(true, '离线数据');
        throw e;
      });
    },

    config: function () {
      try {
        return JSON.parse(raw.configJson());
      } catch (e) {
        return { server: '', configured: false, quality: '320' };
      }
    },

    saveConfig: function (cfg) {
      return call(function (id) {
        raw._saveConfig(id, JSON.stringify(cfg || {}));
      });
    },

    play: function (url) { raw.play(String(url)); },
    playItem: function (obj) { if (raw.playItem) raw.playItem(JSON.stringify(obj || {})); },
    pause: function () { raw.pause(); },
    resume: function () { if (raw.resume) raw.resume(); else if (raw.play && raw.currentUrl) raw.play(String(raw.currentUrl)); },
    stop: function () { raw.stop(); },
    seek: function (ms) { raw.seek(Math.round(Number(ms) || 0)); },
    setQueue: function (list) { if (raw.setQueue) raw.setQueue(JSON.stringify(list || [])); },
    setMode: function (mode) { if (raw.setMode) raw.setMode(String(mode || 'order')); },
    playerState: function () {
      try { return JSON.parse(raw.playerState ? raw.playerState() : '{}'); } catch (e) { return {}; }
    },
    setBackgroundPlay: function (enabled) { if (raw.setBackgroundPlay) raw.setBackgroundPlay(!!enabled); },
    backgroundPlay: function () {
      try { return raw.getBackgroundPlay ? !!raw.getBackgroundPlay() : true; } catch (e) { return true; }
    },

    /** 告知壳当前页所在层（root=最外层 home/settings，sub=二级页）；用于壳的 BACK 诊断日志 */
    setLayer: function (layer) {
      try { if (raw.setLayer) raw.setLayer(String(layer || 'root')); } catch (e) { /* 无此接口的旧壳忽略 */ }
    },

    position: function () {
      return call(function (id) { raw._position(id); }).then(function (r) {
        return (r && r.data && r.data.position) || 0;
      });
    },

    showPair: function () {
      try {
        lastPair = JSON.parse(raw.showPair());
      } catch (e) {
        lastPair = { ok: false, msg: '配对服务不可用' };
      }
      var urlEl = document.getElementById('pair-url');
      if (urlEl && lastPair && lastPair.url) urlEl.textContent = lastPair.url;
      return lastPair;
    },

    /** 兼容页面写法：`Native.pairUrl()` 返回 Promise<string> */
    pairUrl: function () {
      var p = lastPair;
      if (!p || !p.ok) p = global.Native.showPair();
      if (p && p.ok && p.url) return Promise.resolve(p.url);
      return Promise.reject({ code: -1, msg: (p && p.msg) || '配对服务不可用' });
    },

    /** 同步本地出码：返回 PNG dataURL；库缺失返回 null（调用方退回壳 push） */
    pairQr: function (url) {
      var started = global.performance ? global.performance.now() : 0;
      var dataUrl = makeQrDataUrl(url);
      if (started && dataUrl) {
        var ms = global.performance.now() - started;
        lastQrMs = +ms.toFixed(1);
        if (global.Native.log) global.Native.log('i', 'qr local ' + lastQrMs + 'ms len=' + dataUrl.length);
      }
      return dataUrl;
    },

    /** 最近一次本地出码耗时（ms），自测/验收用 */
    pairQrMs: function () { return lastQrMs; },
    closePair: function () { raw.closePair(); },

    /**
     * 跨页状态落盘的降级通道：file:// 下若 sessionStorage 不共享，
     * 页面改用 kvGet/kvSet（壳里 SharedPreferences，非加密，别放敏感数据）。
     * 壳会为每次读取打一行 `kv-get key=… hit=yes/no`。
     */
    kvSet: function (key, value) {
      if (raw.kvSet) raw.kvSet(String(key), String(value == null ? '' : value));
    },
    kvGet: function (key) {
      try {
        return raw.kvGet ? raw.kvGet(String(key)) : null;
      } catch (e) {
        return null;
      }
    },

    log: function (level, msg) { raw.log(String(level || 'i'), String(msg == null ? '' : msg)); }
  };

})(window);
