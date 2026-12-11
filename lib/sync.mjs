/**
 * 同步引擎：把「同步目录（本地文件夹）+ 选中的会话」推送/拉取到 GitHub 仓库。
 *
 * 仓库布局：
 *   data/manifest.json                                    清单（仓库里有什么）
 *   data/workspaces/<名字>/<相对路径>                      同步目录的文件
 *   data/sessions/<名字>/<会话id>/session.v4.jsonl.zstd    会话（cwd 已规范化）
 *
 * 「名字」是仓库里的文件夹名，和本机路径解耦：
 *   本机路径可以是任何文件夹，换机器时名字不变，所以仓库结构稳定。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  collectFiles, normalizeSession, denormalizeSession, countSessionEvents,
  projectKey, sessionsRoot, listSessions, dshHome,
} from './paths.mjs';

const DATA_PREFIX = 'data/';
const MANIFEST_PATH = DATA_PREFIX + 'manifest.json';

/**
 * GitHub 的 blob sha 是 git 对象哈希：sha1("blob <字节数>\0" + 内容)。
 * 用纯内容 sha1 永远对不上远端，会导致每次全量重传。
 */
function gitBlobSha(buf) {
  const header = Buffer.from('blob ' + buf.length + '\0');
  return crypto.createHash('sha1').update(Buffer.concat([header, buf])).digest('hex');
}

function normRel(rel) {
  return rel.split(path.sep).join('/');
}

export class SyncEngine {
  constructor({ client, config, log = () => {} }) {
    this.client = client;
    this.config = config;
    this.log = log;
  }

  /** { 名字: { path, sessions } } */
  targets() {
    return this.config.targets || {};
  }

  /** 本地收集：返回 Map<repoPath, {buffer, sha}>。不放时间戳，内容没变就不产生提交。 */
  collectLocal() {
    const out = new Map();
    const manifest = { version: 2, workspaces: [] };
    const targets = this.targets();

    for (const [name, t] of Object.entries(targets)) {
      if (!t || !t.path) continue;
      if (!fs.existsSync(t.path) || !fs.statSync(t.path).isDirectory()) {
        this.log('跳过（本机目录不存在）: ' + name + ' -> ' + t.path);
        continue;
      }
      const entry = { name, sessions: [] };
      const { files, skipped } = collectFiles(t.path, this.config);
      for (const f of files) {
        const buf = fs.readFileSync(f.abs);
        out.set(DATA_PREFIX + 'workspaces/' + name + '/' + normRel(f.rel), { buffer: buf, sha: gitBlobSha(buf) });
      }
      if (skipped.length) this.log('目录 ' + name + ' 跳过 ' + skipped.length + ' 个文件');

      const wanted = t.sessions || [];
      const all = listSessions(t.path);
      const picked = wanted.includes('*') ? all : all.filter((s) => wanted.includes(s.id));
      for (const s of picked) {
        const buf = normalizeSession(s.file);
        out.set(DATA_PREFIX + 'sessions/' + name + '/' + s.id + '/session.v4.jsonl.zstd', { buffer: buf, sha: gitBlobSha(buf) });
        entry.sessions.push({ id: s.id, title: s.title || null, events: countSessionEvents(buf), createdAt: s.createdAt || null });
      }
      manifest.workspaces.push(entry);
    }

    const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
    out.set(MANIFEST_PATH, { buffer: manifestBuf, sha: gitBlobSha(manifestBuf) });
    return out;
  }

  async remoteIndex() {
    const head = await this.client.getHeadSha();
    if (!head) return { head: null, files: new Map(), tree: [] };
    const tree = await this.client.listTree(head);
    return { head, files: new Map(tree.map((e) => [e.path, e.sha])), tree };
  }

  /** 读取远端「仓库里有什么」——导入向导用。 */
  async inspectRemote() {
    const { head, tree } = await this.remoteIndex();
    if (!head) return { head: null, empty: true, manifest: null, workspaces: [] };
    const byPath = new Map(tree.map((e) => [e.path, e]));

    let manifest = null;
    const mf = byPath.get(MANIFEST_PATH);
    if (mf) {
      try {
        const b64 = await this.client.getBlobBase64(mf.sha);
        manifest = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
      } catch (e) { this.log('manifest 读取失败: ' + e.message); }
    }

    const stats = new Map();
    for (const e of tree) {
      const m = e.path.match(/^data\/workspaces\/([^/]+)\//);
      const s = e.path.match(/^data\/sessions\/([^/]+)\//);
      const name = m ? m[1] : s ? s[1] : null;
      if (!name) continue;
      const st = stats.get(name) || { files: 0, bytes: 0, sessionFiles: 0 };
      if (m) { st.files += 1; st.bytes += e.size || 0; }
      if (s && /session\.v4\.jsonl\.zstd$/.test(e.path)) st.sessionFiles += 1;
      stats.set(name, st);
    }

    const names = new Set([...(manifest?.workspaces || []).map((w) => w.name), ...stats.keys()]);
    const workspaces = [...names].map((name) => {
      const st = stats.get(name) || { files: 0, bytes: 0, sessionFiles: 0 };
      const fromManifest = (manifest?.workspaces || []).find((w) => w.name === name);
      return {
        name,
        files: st.files,
        bytes: st.bytes,
        sessionFiles: st.sessionFiles,
        sessions: fromManifest?.sessions || [],
      };
    });
    return { head, empty: false, manifest, workspaces };
  }

  /** 推送：只上传内容变化的文件。 */
  async push({ dryRun = false } = {}) {
    const targets = this.targets();
    const names = Object.keys(targets);
    if (!names.length) throw new Error('还没有添加任何同步目录，请先在「同步目录」里添加一个文件夹。');

    const local = this.collectLocal();
    if (local.size <= 1) throw new Error('同步目录里没有文件，或目录都不存在，请检查路径。');

    const remote = await this.remoteIndex();
    const changed = [];
    let same = 0;
    for (const [repoPath, f] of local) {
      if (remote.files.get(repoPath) === f.sha) { same += 1; continue; }
      changed.push({ repoPath, buffer: f.buffer });
    }
    this.log('本地 ' + local.size + ' 个文件，需上传 ' + changed.length + '，未变 ' + same);
    if (dryRun) return { changed: changed.length, dryRun: true };

    if (!changed.length) return { pushed: 0, skipped: same, commit: null, nothing: true };

    const entries = new Map();
    for (const c of changed) entries.set(c.repoPath, { base64: c.buffer.toString('base64') });
    const message = 'dsh-sync: push ' + new Date().toISOString() + ' (' + entries.size + ' files)';
    const result = await this.client.pushFiles(entries, message);
    return { pushed: entries.size, skipped: same, commit: result.commitSha };
  }

  /** 拉取：把远端文件写回本机；会话按本机路径还原。names 为空表示全部同步目录。 */
  async pull({ names, dryRun = false } = {}) {
    const { head, files } = await this.remoteIndex();
    if (!head) return { empty: true, written: [], skipped: [] };
    const targets = this.targets();
    const want = names && names.length ? new Set(names) : null;

    const written = [];
    const skipped = [];
    const now = () => new Date().toISOString();

    for (const [repoPath, sha] of files) {
      const m = repoPath.match(/^data\/workspaces\/([^/]+)\/(.+)$/);
      const sm = repoPath.match(/^data\/sessions\/([^/]+)\/([^/]+)\/session\.v4\.jsonl\.zstd$/);
      if (!m && !sm) continue;

      const name = m ? m[1] : sm[1];
      const t = targets[name];
      if (!t) { skipped.push({ path: repoPath, reason: 'no-target' }); continue; }
      if (want && !want.has(name)) continue;

      if (m) {
        const root = path.resolve(t.path);
        const target = path.resolve(root, m[2]);
        if (target !== root && !target.startsWith(root + path.sep)) {
          skipped.push({ path: repoPath, reason: 'unsafe-path' });
          continue;
        }
        if (fs.existsSync(target)) {
          const localSha = gitBlobSha(fs.readFileSync(target));
          if (localSha === sha) { skipped.push({ path: repoPath, reason: 'same' }); continue; }
        }
        if (dryRun) { written.push(target); continue; }
        const b64 = await this.client.getBlobBase64(sha);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, Buffer.from(b64, 'base64'));
        written.push(target);
      } else {
        const id = sm[2];
        const b64 = await this.client.getBlobBase64(sha);
        const remoteBuf = Buffer.from(b64, 'base64');
        const dir = path.join(sessionsRoot(), projectKey(t.path), id);
        const target = path.join(dir, 'session.v4.jsonl.zstd');
        if (fs.existsSync(target)) {
          const localEvents = countSessionEvents(fs.readFileSync(target));
          const remoteEvents = countSessionEvents(remoteBuf);
          // 本机这条对话更长，说明是更新的版本，不覆盖
          if (localEvents >= remoteEvents) { skipped.push({ path: repoPath, reason: 'local-newer' }); continue; }
        }
        if (dryRun) { written.push(target); continue; }
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(target, denormalizeSession(remoteBuf, t.path));
        // 删除过期的投影缓存，让 DSH 重新生成（标题/列表）
        try {
          fs.rmSync(path.join(dshHome(), 'storages', 'session_projcache', 'sessions', id + '.json'), { force: true });
        } catch { /* ignore */ }
        written.push(target);
      }
    }
    this.log('拉取完成 ' + now() + '：写入 ' + written.length + '，跳过 ' + skipped.length);
    return { head, written, skipped };
  }
}
