/**
 * DSH 存储路径与编码规则（从 dsh-session-persistence-jsonl 的 projectKey 复刻）
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';

export const CWD_PLACEHOLDER = '__DSH_SYNC_WORKSPACE__';

export function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
}

/** DSH 的会话目录名编码：分隔符 -> '-'，特殊字符 -> ~XXXX，两端包 '--' */
export function projectKey(cwd) {
  if (!cwd) throw new Error('empty cwd');
  let readable = '';
  let sep = false;
  for (let i = 0; i < cwd.length; i++) {
    const ch = cwd[i];
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!sep) readable += '-';
      sep = true;
    } else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) {
      readable += ch;
      sep = false;
    } else {
      readable += '~' + cwd.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
      sep = false;
    }
  }
  return '--' + ((readable.replace(/^-+/, '') || 'root').slice(0, 251)) + '--';
}

export function sessionsRoot() {
  return path.join(dshHome(), 'sessions');
}

export function projectSessionDir(cwd) {
  return path.join(sessionsRoot(), projectKey(cwd));
}

export function listWorkspaces() {
  const db = path.join(dshHome(), 'storages', 'workspace.json');
  try {
    const data = JSON.parse(fs.readFileSync(db, 'utf8'));
    return Object.entries(data.tables?.workspaces || {}).map(([id, ws]) => ({
      id,
      title: ws.title || path.basename(ws.path),
      path: ws.path,
      sessionIds: ws.sessionIds || [],
    }));
  } catch {
    return [];
  }
}

const SESSION_FILE = 'session.v4.jsonl.zstd';

/**
 * 从 DSH 的投影缓存里读会话展示信息：
 * - title：自动生成或用户改过的标题
 * - blank：是否还没有任何用户消息
 * - lastPromptAt：最后一次提问时间（比创建时间更直观）
 */
export function readSessionMeta(id) {
  try {
    const cacheFile = path.join(dshHome(), 'storages', 'session_projcache', 'sessions', id + '.json');
    const j = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    const rows = j.record?.rows || {};
    const title = rows.title?.val;
    const meta = rows.sessionListMetadata?.val || {};
    return {
      title: typeof title === 'string' && title.trim() ? title.trim() : null,
      blank: Boolean(meta.blank),
      lastPromptAt: typeof meta.lastPromptAt === 'number' ? meta.lastPromptAt : null,
    };
  } catch {
    return { title: null, blank: false, lastPromptAt: null };
  }
}

export function listSessions(cwd) {
  const dir = projectSessionDir(cwd);
  const out = [];
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (!e.isDirectory()) continue;
    const f = path.join(dir, e.name, SESSION_FILE);
    if (!fs.existsSync(f)) continue;
    const st = fs.statSync(f);
    const head = readHeader(f);
    const meta = readSessionMeta(e.name);
    out.push({
      id: e.name,
      file: f,
      size: st.size,
      mtime: st.mtimeMs,
      createdAt: head?.createdAt || null,
      title: meta.title,
      blank: meta.blank,
      lastPromptAt: meta.lastPromptAt,
    });
  }
  return out.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
}

export const ZSTD_MAGIC = [0x28, 0xB5, 0x2F, 0xFD];

/**
 * DSH 会话文件是「一行一帧」的多帧 zstd 拼接。
 * Node 的 zstdDecompressSync 只解第一帧，因此必须自己按帧切分。
 * @returns [{start, end}] 按字节顺序完整覆盖 buffer；无法识别时返回 []。
 */
export function splitZstdFrames(buffer) {
  const cands = [];
  for (let i = 0; i + 3 < buffer.length; i++) {
    if (buffer[i] === ZSTD_MAGIC[0] && buffer[i + 1] === ZSTD_MAGIC[1] &&
        buffer[i + 2] === ZSTD_MAGIC[2] && buffer[i + 3] === ZSTD_MAGIC[3]) {
      cands.push(i);
    }
  }
  const frames = [];
  if (!cands.length) return frames;
  let start = cands[0];
  let k = 1;
  while (start < buffer.length) {
    const end = k < cands.length ? cands[k] : buffer.length;
    let ok = false;
    if (end > start) {
      try { zlib.zstdDecompressSync(buffer.subarray(start, end)); ok = true; } catch { /* 不是真边界，继续找 */ }
    }
    if (ok) { frames.push({ start, end }); start = end; k++; }
    else if (k < cands.length) { k++; }
    else break;
  }
  return frames;
}

export function decodeSessionFrames(buffer) {
  return splitZstdFrames(buffer).map((fr) => zlib.zstdDecompressSync(buffer.subarray(fr.start, fr.end)).toString('utf8'));
}

export function decodeSession(file) {
  return decodeSessionFrames(fs.readFileSync(file)).join('');
}

export function readHeader(file) {
  try {
    const buf = fs.readFileSync(file);
    const frames = splitZstdFrames(buf);
    if (!frames.length) return null;
    const first = zlib.zstdDecompressSync(buf.subarray(frames[0].start, frames[0].end)).toString('utf8');
    return JSON.parse(first.split('\n')[0]);
  } catch {
    return null;
  }
}

/** 只重写第一帧（header），其余帧字节原样保留 —— 不会破坏会话内容。 */
function rewriteFirstFrame(buffer, mutate) {
  const frames = splitZstdFrames(buffer);
  if (!frames.length) return buffer;
  const first = zlib.zstdDecompressSync(buffer.subarray(frames[0].start, frames[0].end)).toString('utf8');
  const head = JSON.parse(first.split('\n')[0]);
  mutate(head);
  const recompressed = zlib.zstdCompressSync(Buffer.from(JSON.stringify(head) + '\n', 'utf8'));
  const rest = frames.slice(1).map((fr) => buffer.subarray(fr.start, fr.end));
  return Buffer.concat([recompressed, ...rest]);
}

/** 把会话规范化：cwd 换成占位符，内容与机器无关。 */
export function normalizeSession(file) {
  return rewriteFirstFrame(fs.readFileSync(file), (head) => { head.cwd = CWD_PLACEHOLDER; });
}

/** 把规范化会话还原到本机路径。 */
export function denormalizeSession(buffer, cwd) {
  return rewriteFirstFrame(buffer, (head) => { head.cwd = cwd; });
}

/** 事件数 = 总行数 - header 行。 */
export function countSessionEvents(buffer) {
  try {
    const frames = splitZstdFrames(buffer);
    let lines = 0;
    for (const fr of frames) {
      lines += zlib.zstdDecompressSync(buffer.subarray(fr.start, fr.end)).toString('utf8').split('\n').filter((l) => l.trim()).length;
    }
    return Math.max(0, lines - 1);
  } catch {
    return 0;
  }
}

export const DEFAULT_EXCLUDES = ['.git', 'node_modules', '__pycache__', '.venv', 'venv', '.idea', '.dsh-sync', '.DS_Store', 'Thumbs.db'];
export const DEFAULT_MAX_MB = 90; // GitHub 单文件 100MB 上限，留余量

export function collectFiles(base, opts = {}) {
  const excludes = opts.exclude || DEFAULT_EXCLUDES;
  const maxBytes = (opts.maxFileMB || DEFAULT_MAX_MB) * 1024 * 1024;
  const files = [];
  const skipped = [];
  const walk = (dir, rel) => {
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const abs = path.join(dir, e.name);
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (excludes.includes(e.name)) { skipped.push({ path: r, reason: 'excluded-dir' }); continue; }
        walk(abs, r);
      } else if (e.isFile()) {
        const st = fs.statSync(abs);
        if (st.size > maxBytes) { skipped.push({ path: r, reason: 'too-large' }); continue; }
        files.push({ abs, rel: r, size: st.size, mtime: st.mtimeMs });
      }
    }
  };
  walk(base, '');
  return { files, skipped };
}
