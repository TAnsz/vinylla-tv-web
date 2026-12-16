// 本机开发代理（只为本机浏览器调试，绝不进 APK、不进 assets/）
// 用法：node tools/devproxy.mjs [port]
//   - 静态服务 app/src/main/assets/web（页面与接口同源，避开 CORS）
//   - /api/* → http://192.168.31.56:18090/api/*，注入 X-App-Secret
//   - 补 CORS 头 + 处理 OPTIONS 预检
// 密钥只从仓库外 D:\Code\AICoding\MITV\_notes\.dev-app-secret 读，绝不打印、不写日志。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../app/src/main/assets/web');
const UPSTREAM = 'http://192.168.31.56:18090';
const SECRET_FILE = 'D:\\Code\\AICoding\\MITV\\_notes\\.dev-app-secret';
const PORT = Number(process.argv[2] || 8099);

function readSecret() {
  try {
    const s = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (!s || s.length < 32) {
      console.error('[devproxy] 密钥文件不可用（长度异常），拒绝启动');
      process.exit(2);
    }
    return s;
  } catch (e) {
    console.error('[devproxy] 读不到密钥文件，拒绝启动：' + e.message);
    process.exit(2);
  }
}
const SECRET = readSecret();
const REDACTED = '<redacted>';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.svg': 'image/svg+xml' };

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
}

async function proxy(req, res, url) {
  const target = UPSTREAM + url.pathname + (url.search || '');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const headers = { 'X-App-Secret': SECRET };
  if (body) headers['Content-Type'] = req.headers['content-type'] || 'application/json';
  const t0 = Date.now();
  try {
    const up = await fetch(target, { method: req.method, headers, body });
    const text = await up.text();
    cors(res);
    res.statusCode = up.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(text);
    console.log(`[devproxy] ${req.method} ${url.pathname}${url.search ? '?…' : ''} → ${up.status} (${Date.now() - t0}ms) X-App-Secret=${REDACTED}`);
  } catch (e) {
    cors(res);
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ code: -1, data: null, msg: 'devproxy upstream error: ' + e.message }));
    console.log(`[devproxy] ${req.method} ${url.pathname} → 502 X-App-Secret=${REDACTED}`);
  }
}

function staticFile(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/m3/home.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.statusCode = 403; return res.end('forbidden'); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    // Range 支持（HTML5 audio seek 必需；为什么 <audio> seek 不动就是这里没实现 206）
    const range = req.headers.range;
    const m = range && /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : buf.length - 1;
      if (start >= buf.length) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + buf.length); return res.end(); }
      end = Math.min(end, buf.length - 1);
      res.statusCode = 206;
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + buf.length);
      res.setHeader('Content-Length', end - start + 1);
      return res.end(buf.subarray(start, end + 1));
    }
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', buf.length);
    res.end(buf);
  });
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'OPTIONS') { cors(res); res.statusCode = 204; return res.end(); }
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return proxy(req, res, url);
  staticFile(req, res, url);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`[devproxy] listening http://127.0.0.1:${PORT}  root=${ROOT}  upstream=${UPSTREAM}  secret=${REDACTED}`);
});
