/**
 * 同步引擎：把「选中的工作区文件 + 选中的会话」推送/拉取到 GitHub 仓库。
 *
 * 仓库布局：
 *   manifest.json                                  选中清单与元数据
 *   workspaces/<工作区名>/<相对路径>                工作区文件
 *   sessions/<工作区名>/<会话id>/session.v4.jsonl.zstd  会话（cwd 已规范化）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  collectFiles, normalizeSession, denormalizeSession, countSessionEvents,
  projectKey, sessionsRoot, listWorkspaces, listSessions, dshHome,
} from './paths.mjs';

/**
 * GitHub 的 blob sha 是 git 对象哈希：sha1("blob <字节数>\0" + 内容)。
 * 用纯内容 sha1 永远对不上远端，会导致每次全量重传。
 */
/** 仓库内数据目录前缀：根目录留给插件代码，数据统一放 data/ 下 */
const DATA_PREFIX = 'data/';

function gitBlobSha(buf) {
  const header = Buffer.from('blob ' + buf.length + '\0');
  return crypto.createHash('sha1').update(Buffer.concat([header, buf])).digest('hex');
}

export class SyncEngine {
  constructor({ client, config, log = () => {} }) {
    this.client = client;
    this.config = config;
    this.log = log;
  }

  /** 本地收集：返回 Map<repoPath, {buffer, sha}> 以及被选中的会话信息。 */
  collectLocal() {
    const out = new Map();
    // 不放时间戳：内容没变时 manifest 也不变，push 才能做到零提交
    const manifest = { version: 1, workspaces: [] };
    const selected = this.config.selection?.workspaces || {};

    for (const [name, sel] of Object.entries(selected)) {
      const ws = this.findWorkspace(name);
      if (!ws) { this.log('跳过（本机找不到工作区）: ' + name); continue; }
      const wsEntry = { name, sessions: [] };

      const { files, skipped } = collectFiles(ws.path, this.config);
      for (const f of files) {
        const buf = fs.readFileSync(f.abs);
        out.set(DATA_PREFIX + 'workspaces/' + name + '/' + f.rel, { buffer: buf, sha: gitBlobSha(buf) });
      }
      if (skipped.length) this.log('工作区 ' + name + ' 跳过 ' + skipped.length + ' 个文件');

      const wanted = sel.sessions || [];
      const allSessions = listSessions(ws.path);
      const picked = wanted.includes('*') ? allSessions : allSessions.filter((s) => wanted.includes(s.id));
      for (const s of picked) {
        const buf = normalizeSession(s.file);
        out.set(DATA_PREFIX + 'sessions/' + name + '/' + s.id + '/session.v4.jsonl.zstd', { buffer: buf, sha: gitBlobSha(buf) });
        wsEntry.sessions.push({ id: s.id, createdAt: s.createdAt, events: countSessionEvents(buf) });
      }
      manifest.workspaces.push(wsEntry);
    }
    const manifestBuf = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
    out.set(DATA_PREFIX + 'manifest.json', { buffer: manifestBuf, sha: gitBlobSha(manifestBuf) });
    return out;
  }

  findWorkspace(name) {
    return listWorkspaces().find((w) => w.title === name || path.basename(w.path) === name);
  }

  async remoteIndex() {
    const head = await this.client.getHeadSha();
    if (!head) return { head: null, files: new Map() };
    const tree = await this.client.listTree(head);
    const files = new Map();
    for (const e of tree) files.set(e.path, e.sha);
    return { head, files };
  }

  /** 推送：只上传内容变化的文件。 */
  async push({ dryRun = false } = {}) {
    const local = this.collectLocal();
    const remote = await this.remoteIndex();
    const changed = [];
    const same = [];

    for (const [repoPath, f] of local) {
      const remoteSha = remote.files.get(repoPath);
      if (remoteSha === f.sha) { same.push(repoPath); continue; }
      changed.push({ repoPath, buffer: f.buffer });
    }
    // 远端有、本地没有的路径：不删除（保守：只增改不删）
    this.log('本地 ' + local.size + ' 个文件，需上传 ' + changed.length + '，未变 ' + same.length);
    if (depthLimit(dryRun)) return { changed: changed.length, dryRun: true };

    // blob 上传交给 pushFiles：它会先处理「空仓库需要初始化」的情况
    const entries = new Map();
    for (const c of changed) entries.set(c.repoPath, { base64: c.buffer.toString('base64') });

    const message = 'dsh-sync: push ' + new Date().toISOString() + ' (' + entries.size + ' files)';
    const result = await this.client.pushFiles(entries, message);
    return { pushed: entries.size, commit: result.commitSha, skipped: same.length };
  }

  /** 拉取：把远端文件写回本机；会话按本机路径还原。 */
  async pull({ dryRun = false } = {}) {
    const head = await this.client.getHeadSha();
    if (!head) return { empty: true };
    const tree = await this.client.listTree(head);
    const remote = new Map(tree.map((e) => [e.path, e.sha]));

    const written = [];
    const skipped = [];

    for (const [repoPath, sha] of remote) {
      const m = repoPath.match(/^data\/workspaces\/([^/]+)\/(.+)$/);
      const sm = repoPath.match(/^data\/sessions\/([^/]+)\/([^/]+)\/session\.v4\.jsonl\.zstd$/);
      if (!m && !sm) continue;

      if (m) {
        const name = m[1];
        const rel = m[2];
        const sel = this.config.selection?.workspaces?.[name];
        if (!sel) continue; // 不在选中范围，不动
        const ws = this.findWorkspace(name);
        if (!ws) { skipped.push(repoPath); continue; }
        const target = path.join(ws.path, rel);
        // 内容已经一致就不重写，避免无谓的磁盘写入和 mtime 抖动
        if (fs.existsSync(target)) {
          const localSha = gitBlobSha(fs.readFileSync(target));
          if (localSha === sha) { skipped.push(repoPath); continue; }
        }
        if (dryRun) { written.push(target); continue; }
        const b64 = await this.client.getBlobBase64(sha);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, Buffer.from(b64, 'base64'));
        written.push(target);
      } else {
        const name = sm[1];
        const id = sm[2];
        const sel = this.config.selection?.workspaces?.[name];
        if (!sel) continue;
        const ws = this.findWorkspace(name);
        if (!ws) { skipped.push(repoPath); continue; }
        const b64 = await this.client.getBlobBase64(sha);
        const remoteBuf = Buffer.from(b64, 'base64');
        const dir = path.join(sessionsRoot(), projectKey(ws.path), id);
        const target = path.join(dir, 'session.v4.jsonl.zstd');
        if (fs.existsSync(target)) {
          const localEvents = countSessionEvents(fs.readFileSync(target));
          const remoteEvents = countSessionEvents(remoteBuf);
          if (localEvents >= remoteEvents) { skipped.push(repoPath); continue; } // 本机更新
        }
        if (dryRun) { written.push(target); continue; }
        fs.mkdirSync(dir, { recursive: true });
        const restored = denormalizeSession(remoteBuf, ws.path);
        fs.writeFileSync(target, restored);
        // 删除过期的投影缓存，让 DSH 重新生成
        try {
          fs.rmSync(path.join(this.dshStorages(), 'session_projcache', 'sessions', id + '.json'), { force: true });
        } catch {}
        written.push(target);
      }
    }
    return { head, written, skipped };
  }

  dshStorages() {
    return path.join(dshHome(), 'storages');
  }
}

function depthLimit(v) { return v === true; }
