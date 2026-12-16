# 壳 / 页面接口契约（v1）

> 本文是「界面」写页面时要照着实现的接口。两个公共底座文件是**全项目唯一实现**，页面只调用：
> `assets/web/js/nav.js`（焦点引擎）、`assets/web/js/native-bridge.js`（bridge 包装）。

## 1. 壳注入的原生接口

壳里 `Bridge.kt` 以 **`NativeRaw`** 名字注入（`addJavascriptInterface`），页面**不要直接用**它，
用 `native-bridge.js` 包装出来的 `window.Native`：

```js
window.Native = {
  api(path, params) -> Promise<{code,data,msg}>,  // 壳里用 OkHttp 发，自动带鉴权
  config() -> {server, configured, quality},     // 同步；永远不含 token
  saveConfig({server, token, quality}) -> Promise,
  play(url), pause(), stop(), seek(ms),          // ExoPlayer（HTML5 播不了时用）
  position() -> Promise<number>,                  // resolve 成毫秒
  showPair() -> {ok, url, port, qr},               // qr 是 PNG dataURL（同步）
  closePair(),
  log(level, msg)                                  // 写 logcat，tag=VinyllaBridge
}
```

规则：
- `api()` 成功条件 = 服务端 `code === 0`；其余情况 reject，reject 对象带 `{code,msg}`。
- `params` 默认走 GET query；要 POST 时传 `{__method:'POST', ...}`，整包作为 JSON body。
- token 永不进 JS：`config()` 不返回它，页面也没有任何地方需要它。
- 鉴权两条通路（壳自己加）：已配 token → `Authorization: Bearer …`；`BuildConfig.APP_SECRET`
  非空（由 gitignored 的 `local.properties` 的 `APP_SECRET=` 注入）→ `X-App-Secret: …`。

## 2. 焦点引擎 `VinyllaNav`

```js
VinyllaNav.defineArea(id, {axis:'x'|'y'|'grid', itemCount, columnsPerRow?, exitKeys:{up,down,left,right}})
VinyllaNav.setItems(areaId, keys)   // 数据变了重设；命中保留 focusedKey
VinyllaNav.focus(key)               // 落到某个 key
VinyllaNav.restore(pageKey)         // 按记忆恢复（记忆键 `页:区:itemKey`）
VinyllaNav.setHandlers({onFocusEnter(key), onPress(key), onBack(layer) -> true|false})
VinyllaNav.handleKey(name)          // 别自己调，壳通过 window.__vinyllaKey 进来
VinyllaNav.page = 'home'            // 当前页，BACK 分层用
VinyllaNav.focusedKey               // 只读，唯一事实源
```

写页面的规矩（踩过的坑）：
1. 可聚焦元素：`tabindex="-1"` + `data-nav-key="页:区:index"`，焦点样式只认 `[data-focused="true"]`，
   **禁止**用系统 `:focus`（WebView 的系统 DOM 焦点会和遥控器抢）。
2. 列表容器加 `data-nav-scroll`，滚动由引擎按 key 算 offset；页面里**禁止** `scrollIntoView`。
3. OK 只在 `okup` 且按压始于同一元素时触发；按压中被动画/滚动打断会自动作废。
4. 区域之间只走 `exitKeys` 声明，不许写 `onMoveLeft/onMoveRight` 互跳。
5. `onBack(layer)` 返回 `false` 才是「已到最外层」，壳才会退出 app；弹层关闭只走这条路径，
   关掉后自己 `VinyllaNav.focus()` 回触发按钮。

## 3. 壳负责 / 不负责

| 壳做 | 壳不做 |
|---|---|
| WebView 装载本地页面 | 任何焦点移动 |
| 按键原样转发（方向/OK/BACK/MENU） | 任何界面渲染 |
| HTTP 代理（OkHttp，带鉴权） | 任何业务判断（能不能播、要不要降级） |
| ExoPlayer 兜底 + MediaSession + 前台服务 | 榜单/搜索/歌词逻辑 |
| 局域网配对服务 + 二维码 | 配置界面本身（页面画） |

## 4. 首启路由

页面启动时：`const cfg = Native.config(); if (!cfg.configured) → 进设置页并显示横幅`。
这是用户明确要求的路径，不要在首页再弹一次提示就已经算满足；没配置时首页不应作为落地页。

## 5. 性能闸门

亮色液态玻璃在 Chromium 116 + 弱 GPU 上要克制：
- 玻璃只用 CSS 变量 `--glass-blur` / `--glass-bg`（`css/app.css` 顶部），同一时刻最多 1 层大面积 `backdrop-filter`；
- 列表项**不要**每项一个 blur；焦点移动只跑 `transform` / `box-shadow` / `background-color`；
- 焦点动画 150ms `cubic-bezier(.22,1,.36,1)`，`scale(1.04)`；
- 量法：`adb shell dumpsys gfxinfo com.vinylla.tv.web reset` → 连按方向键 → `adb shell dumpsys gfxinfo com.vinylla.tv.web framestats`，
  看 Draw+Prepare+Execute 帧耗时中位数 / P90；>16ms 先降 `--glass-blur`。
