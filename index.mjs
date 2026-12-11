/**
 * dsh-github-sync — Host 半侧插件
 *
 * 提供 /api/github-sync/* 路由，供浏览器侧 UI 读取目录/会话、选择、推送、拉取、导入。
 * 用自定义 HTTP 路由而不是 typert Remote，避免代码生成步骤，插件可以纯手写。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dshHome, listWorkspaces, listSessions } from './lib/paths.mjs';
import { GitHubClient, humanizeError } from './lib/github.mjs';
import { SyncEngine } from './lib/sync.mjs';

export const name = 'dsh-github-sync';
export const inject = ['webServer'];

const CONFIG_DIR = path.join(dshHome(), 'github-sync');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const LOG_FILE = path.join(CONFIG_DIR, 'sync.log');

function emptyConfig() {
  return { version: 2, repo: '', branch: 'main', token: '', targets: {}, lastSync: null };
}

/** 兼容 0.1 的 selection.workspaces 结构：迁移成 targets（带本机路径）。 */
function migrate(cfg) {
  if (cfg && cfg.version >= 2 && cfg.targets) return cfg;
  const out = emptyConfig();
  out.repo = cfg?.repo || '';
  out.branch = cfg?.branch || 'main';
  out.token = cfg?.token || '';
  out.lastSync = cfg?.lastSync || null;
  const sel = cfg?.selection?.workspaces || {};
  const workspaces = listWorkspaces();
  for (const [name, s] of Object.entries(sel)) {
    const ws = workspaces.find((w) => w.title === name || path.basename(w.path) === name);
    if (ws) out.targets[name] = { path: ws.path, sessions: (s && s.sessions) || ['*'] };
  }
  return out;
}

function loadConfig() {
  try {
    return migrate(JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')));
  } catch {
    return emptyConfig();
  }
}

function saveConfig(cfg) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}

function log(line) {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.appendFileSync(LOG_FILE, new Date().toISOString() + ' ' + line + '\n', 'utf8');
  } catch { /* ignore */ }
}

/** 接受 owner/repo，也接受整条 https://github.com/owner/repo(.git)。 */
function splitRepo(repo) {
  const raw = String(repo || '').trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const m = raw.match(/^([\w.-]+)\/([\w.-]+)$/) ||
    raw.match(/^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)$/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2], full: m[1] + '/' + m[2] };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 2e6) { reject(new Error('请求体过大')); req.destroy(); } });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('请求不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function sanitizeName(name) {
  return String(name || '').trim().replace(/[\\/:*?"<>|]/g, '-').replace(/^\.+/, '').slice(0, 80);
}

function buildClient(cfg, override = {}) {
  const parsed = splitRepo(override.repo ?? cfg.repo);
  if (!parsed) throw new Error('仓库地址格式应为 owner/name，例如 octocat/hello-world');
  const token = (override.token ?? cfg.token) || '';
  if (!token) throw new Error('还没有填写 GitHub Token');
  return new GitHubClient({
    owner: parsed.owner,
    repo: parsed.repo,
    branch: (override.branch ?? cfg.branch) || 'main',
    token,
    ...(process.env.DSH_GITHUB_SYNC_API_BASE ? { apiBase: process.env.DSH_GITHUB_SYNC_API_BASE } : {}),
  });
}

function buildState() {
  const cfg = loadConfig();
  const targets = Object.entries(cfg.targets || {}).map(([name, t]) => {
    const exists = Boolean(t.path) && fs.existsSync(t.path);
    let sessions = [];
    if (exists) {
      sessions = listSessions(t.path).map((s) => ({
        id: s.id,
        title: s.title || null,
        blank: Boolean(s.blank),
        size: s.size,
        lastPromptAt: s.lastPromptAt || null,
        createdAt: s.createdAt || null,
        selected: (t.sessions || []).includes('*') || (t.sessions || []).includes(s.id),
      }));
    }
    return { name, path: t.path, exists, sessions };
  });

  return {
    version: 2,
    repo: cfg.repo || '',
    branch: cfg.branch || 'main',
    hasToken: Boolean(cfg.token),
    lastSync: cfg.lastSync || null,
    home: os.homedir(),
    targets,
    workspaces: listWorkspaces().map((w) => ({ name: w.title, path: w.path })),
  };
}

async function handle(req, res, routePath) {
  const cfg = loadConfig();
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'GET' && routePath === '/state') {
    return sendJson(res, 200, buildState());
  }

  if (req.method === 'POST' && routePath === '/config') {
    const body = await readBody(req);
    if (body.repo !== undefined) {
      const parsed = splitRepo(body.repo);
      if (body.repo && !parsed) return sendJson(res, 400, { error: '仓库地址格式应为 owner/name，可以粘贴 https://github.com/owner/repo' });
      cfg.repo = parsed ? parsed.full : '';
    }
    if (body.branch !== undefined) cfg.branch = String(body.branch).trim() || 'main';
    if (body.token !== undefined && body.token !== '') cfg.token = String(body.token).trim();
    if (body.clearToken) cfg.token = '';
    saveConfig(cfg);
    log('config updated: ' + cfg.repo + ' branch=' + cfg.branch);
    return sendJson(res, 200, { ok: true, hasToken: Boolean(cfg.token), state: buildState() });
  }

  if (req.method === 'POST' && routePath === '/test') {
    const body = await readBody(req);
    try {
      const client = buildClient(cfg, body);
      const info = await client.testAccess();
      return sendJson(res, 200, { ok: true, info });
    } catch (e) {
      return sendJson(res, 400, { error: humanizeError(e) });
    }
  }

  if (req.method === 'POST' && routePath === '/targets') {
    const body = await readBody(req);
    if (!body.targets || typeof body.targets !== 'object') return sendJson(res, 400, { error: '缺少 targets' });
    const next = {};
    for (const [rawName, t] of Object.entries(body.targets)) {
      const name = sanitizeName(rawName);
      if (!name) return sendJson(res, 400, { error: '同步目录的名字不能为空' });
      const p = String((t && t.path) || '').trim();
      if (!p) return sendJson(res, 400, { error: '目录「' + name + '」没有填写本机路径' });
      if (!path.isAbsolute(p)) return sendJson(res, 400, { error: '目录「' + name + '」需要填写绝对路径，例如 D:\\资料\\' + name });
      next[name] = { path: path.normalize(p), sessions: Array.isArray(t.sessions) ? t.sessions : ['*'] };
    }
    cfg.targets = next;
    saveConfig(cfg);
    log('targets updated: ' + Object.keys(next).join(', '));
    return sendJson(res, 200, { ok: true, state: buildState() });
  }

  if (req.method === 'POST' && routePath === '/remote') {
    try {
      const body = await readBody(req);
      const client = buildClient(cfg, body);
      const engine = new SyncEngine({ client, config: cfg, log: (l) => log('[engine] ' + l) });
      const info = await engine.inspectRemote();
      log('inspect remote: ' + (info.empty ? 'empty' : (info.workspaces || []).map((w) => w.name).join(',')));
      return sendJson(res, 200, { ok: true, ...info });
    } catch (e) {
      return sendJson(res, 400, { error: humanizeError(e) });
    }
  }

  if (req.method === 'POST' && routePath === '/import') {
    const body = await readBody(req);
    const mapping = body && body.mapping;
    if (!mapping || typeof mapping !== 'object' || !Object.keys(mapping).length) {
      return sendJson(res, 400, { error: '请先选择要导入的仓库目录和本机目标文件夹' });
    }
    const next = { ...(cfg.targets || {}) };
    for (const [rawName, p] of Object.entries(mapping)) {
      const name = sanitizeName(rawName);
      const abs = String(p || '').trim();
      if (!name || !abs) return sendJson(res, 400, { error: '导入信息不完整' });
      if (!path.isAbsolute(abs)) return sendJson(res, 400, { error: '目标文件夹需要绝对路径：' + abs });
      next[name] = { path: path.normalize(abs), sessions: ['*'] };
    }
    cfg.targets = next;
    saveConfig(cfg);

    try {
      const client = buildClient(cfg, body);
      const engine = new SyncEngine({ client, config: cfg, log: (l) => log('[engine] ' + l) });
      const result = await engine.pull({ names: Object.keys(mapping) });
      cfg.lastSync = { at: new Date().toISOString(), kind: 'import', summary: { written: result.written.length, skipped: result.skipped.length } };
      saveConfig(cfg);
      log('import done: ' + JSON.stringify(cfg.lastSync.summary));
      return sendJson(res, 200, { ok: true, result, state: buildState() });
    } catch (e) {
      log('import failed: ' + (e && e.message));
      return sendJson(res, 500, { error: humanizeError(e) });
    }
  }

  if (req.method === 'POST' && (routePath === '/push' || routePath === '/pull')) {
    try {
      const client = buildClient(cfg);
      const engine = new SyncEngine({ client, config: cfg, log: (l) => log('[engine] ' + l) });
      const result = routePath === '/push' ? await engine.push({}) : await engine.pull({});
      const summary = routePath === '/push'
        ? { pushed: result.pushed, skipped: result.skipped, commit: result.commit, nothing: Boolean(result.nothing) }
        : { written: result.written.length, skipped: result.skipped.length, empty: Boolean(result.empty) };
      cfg.lastSync = { at: new Date().toISOString(), kind: routePath.slice(1), summary };
      saveConfig(cfg);
      log(routePath + ' done: ' + JSON.stringify(summary));
      return sendJson(res, 200, { ok: true, result: summary, state: buildState() });
    } catch (e) {
      log(routePath + ' failed: ' + (e && e.message));
      return sendJson(res, 500, { error: humanizeError(e) });
    }
  }

  return sendJson(res, 404, { error: '未知接口: ' + req.method + ' ' + (url.pathname || '') });
}

export function apply(ctx) {
  ctx.effect(() => {
    const dispose = ctx.webServer.register({
      kind: 'prefix',
      path: '/api/github-sync',
      handler: (req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const routePath = url.pathname.slice('/api/github-sync'.length) || '/';
        handle(req, res, routePath).catch((e) => {
          log('unhandled: ' + (e && e.stack));
          try { sendJson(res, 500, { error: humanizeError(e) }); } catch { /* ignore */ }
        });
      },
    });
    return dispose;
  });
  ctx.logger?.info?.('dsh-github-sync: routes registered at /api/github-sync');
}
