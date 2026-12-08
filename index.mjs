/**
 * dsh-github-sync — Host 半侧插件
 *
 * 提供 /api/github-sync/* 路由，供浏览器侧 UI 读取工作区/会话、勾选、推送、拉取。
 * 用自定义 HTTP 路由而不是 typert Remote，避免代码生成步骤，插件可以纯手写。
 */
import fs from 'node:fs';
import path from 'node:path';
import { dshHome, listWorkspaces, listSessions } from './lib/paths.mjs';
import { GitHubClient } from './lib/github.mjs';
import { SyncEngine } from './lib/sync.mjs';

export const name = 'dsh-github-sync';
export const inject = ['webServer'];

const CONFIG_DIR = path.join(dshHome(), 'github-sync');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const LOG_FILE = path.join(CONFIG_DIR, 'sync.log');

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return { repo: '', branch: 'main', token: '', selection: { workspaces: {} }, lastSync: null };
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

function splitRepo(repo) {
  const m = String(repo || '').trim().match(/^([\w.-]+)\/([\w.-]+)$/);
  if (!m) return null;
  return { owner: m[1], repo: m[2] };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) { reject(new Error('body too large')); req.destroy(); } });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function buildState() {
  const cfg = loadConfig();
  const selection = cfg.selection?.workspaces || {};
  const workspaces = listWorkspaces().map((ws) => {
    const sessions = listSessions(ws.path).map((s) => ({
      id: s.id,
      title: s.title || null,
      createdAt: s.createdAt,
      size: s.size,
      mtime: s.mtime,
      selected: (selection[ws.title]?.sessions || []).includes('*') || (selection[ws.title]?.sessions || []).includes(s.id),
    }));
    const sel = selection[ws.title];
    return {
      name: ws.title,
      path: ws.path,
      selected: Boolean(sel),
      sessions,
    };
  });
  return {
    repo: cfg.repo || '',
    branch: cfg.branch || 'main',
    hasToken: Boolean(cfg.token),
    lastSync: cfg.lastSync || null,
    workspaces,
  };
}

async function handle(req, res, routePath) {
  const cfg = loadConfig();

  if (req.method === 'GET' && routePath === '/state') {
    return sendJson(res, 200, buildState());
  }

  if (req.method === 'POST' && routePath === '/config') {
    const body = await readBody(req);
    if (body.repo !== undefined) cfg.repo = String(body.repo).trim();
    if (body.branch !== undefined) cfg.branch = String(body.branch).trim() || 'main';
    if (body.token !== undefined && body.token !== '') cfg.token = String(body.token).trim();
    if (body.repo !== undefined || body.branch !== undefined) {
      const parsed = splitRepo(cfg.repo);
      if (!parsed) return sendJson(res, 400, { error: '仓库格式应为 owner/name' });
    }
    saveConfig(cfg);
    log('config updated: ' + cfg.repo + ' branch=' + cfg.branch);
    return sendJson(res, 200, { ok: true, hasToken: Boolean(cfg.token) });
  }

  if (req.method === 'POST' && routePath === '/selection') {
    const body = await readBody(req);
    if (!body.workspaces || typeof body.workspaces !== 'object') {
      return sendJson(res, 400, { error: '缺少 workspaces' });
    }
    cfg.selection = { workspaces: body.workspaces };
    saveConfig(cfg);
    log('selection updated: ' + Object.keys(body.workspaces).join(', '));
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'POST' && (routePath === '/push' || routePath === '/pull')) {
    const parsed = splitRepo(cfg.repo);
    if (!parsed) return sendJson(res, 400, { error: '请先填写仓库（owner/name）' });
    if (!cfg.token) return sendJson(res, 400, { error: '请先填写 GitHub Token' });
    const selected = cfg.selection?.workspaces || {};
    if (!Object.keys(selected).length) return sendJson(res, 400, { error: '请先勾选要同步的工作区' });

    const client = new GitHubClient({ owner: parsed.owner, repo: parsed.repo, branch: cfg.branch || 'main', token: cfg.token });
    const engine = new SyncEngine({ client, config: cfg, log: (l) => log('[engine] ' + l) });
    try {
      const lines = [];
      const origLog = console.log;
      const result = routePath === '/push'
        ? await engine.push({})
        : await engine.pull({});
      cfg.lastSync = {
        at: new Date().toISOString(),
        kind: routePath.slice(1),
        summary: result,
      };
      saveConfig(cfg);
      log(routePath + ' done: ' + JSON.stringify(result));
      return sendJson(res, 200, { ok: true, result });
    } catch (e) {
      log(routePath + ' failed: ' + (e && e.message));
      return sendJson(res, 500, { error: (e && e.message) || String(e) });
    }
  }

  return sendJson(res, 404, { error: 'unknown endpoint: ' + req.method + ' ' + routePath });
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
          try { sendJson(res, 500, { error: String(e && e.message) }); } catch { /* ignore */ }
        });
      },
    });
    return dispose;
  });
  ctx.logger?.info?.('dsh-github-sync: routes registered at /api/github-sync');
}
