/**
 * 极简 GitHub Git Data API 客户端（无第三方依赖，Node 18+ 自带 fetch）
 *
 * 为什么不用 git 命令：Windows 默认没有 git，Mac 也要确认；REST API 两端都能跑。
 * 只用 Git Data API（blob/tree/commit/ref），保留真实文件树，GitHub 网页上能直接看。
 */
export class GitHubError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
    this.body = body;
  }
}

export class GitHubClient {
  constructor({ owner, repo, branch = 'main', token, apiBase = 'https://api.github.com' }) {
    if (!owner || !repo) throw new Error('缺少 owner/repo');
    if (!token) throw new Error('缺少 GitHub token');
    this.owner = owner;
    this.repo = repo;
    this.branch = branch;
    this.token = token;
    this.apiBase = apiBase;
  }

  async request(method, path, body) {
    const url = this.apiBase + path;
    const headers = {
      Authorization: 'Bearer ' + this.token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'dsh-github-sync',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const msg = data && data.message ? data.message : res.statusText;
      throw new GitHubError(method + ' ' + path + ' -> ' + res.status + ' ' + msg, res.status, data);
    }
    return data;
  }

  async getRepo() {
    return this.request('GET', '/repos/' + this.owner + '/' + this.repo);
  }

  /** 返回分支头 commit sha；分支不存在时返回 null。 */
  async getHeadSha() {
    try {
      const ref = await this.request('GET', '/repos/' + this.owner + '/' + this.repo + '/git/ref/heads/' + this.branch);
      return ref.object.sha;
    } catch (e) {
      // 404 = 分支不存在；409 = 仓库还是空的（Git Repository is empty）
      if (e.status === 404 || e.status === 409) return null;
      throw e;
    }
  }

  async getCommitTreeSha(commitSha) {
    const c = await this.request('GET', '/repos/' + this.owner + '/' + this.repo + '/git/commits/' + commitSha);
    return c.tree.sha;
  }

  /** 列出整棵树，返回 [{ path, sha, type, mode }]。 */
  async listTree(commitSha) {
    const treeSha = await this.getCommitTreeSha(commitSha);
    const t = await this.request('GET', '/repos/' + this.owner + '/' + this.repo + '/git/trees/' + treeSha + '?recursive=1');
    return (t.tree || []).filter((e) => e.type === 'blob');
  }

  async createBlob(contentBase64) {
    const b = await this.request('POST', '/repos/' + this.owner + '/' + this.repo + '/git/blobs', {
      content: contentBase64,
      encoding: 'base64',
    });
    return b.sha;
  }

  async getBlobBase64(sha) {
    const b = await this.request('GET', '/repos/' + this.owner + '/' + this.repo + '/git/blobs/' + sha);
    if (b.encoding === 'base64') return b.content.replace(/\n/g, '');
    return Buffer.from(b.content, b.encoding || 'utf8').toString('base64');
  }

  /**
   * 创建一棵新树。entries: [{ path, sha, mode }]；path 为 null 表示删除。
   * baseTreeSha 为空表示全新树。
   */
  async createTree(entries, baseTreeSha) {
    const body = {
      tree: entries.map((e) => (e.sha ? { path: e.path, mode: e.mode || '100644', type: 'blob', sha: e.sha } : { path: e.path, mode: '100644', type: 'blob', sha: null })),
    };
    if (baseTreeSha) body.base_tree = baseTreeSha;
    return this.request('POST', '/repos/' + this.owner + '/' + this.repo + '/git/trees', body);
  }

  async createCommit(message, treeSha, parentShas) {
    return this.request('POST', '/repos/' + this.owner + '/' + this.repo + '/git/commits', {
      message,
      tree: treeSha,
      parents: parentShas,
    });
  }

  async updateRef(commitSha, force = false) {
    return this.request('PATCH', '/repos/' + this.owner + '/' + this.repo + '/git/refs/heads/' + this.branch, {
      sha: commitSha,
      force,
    });
  }

  /**
   * 空仓库特例：Git Data API 在没有任何 commit 的仓库上会返回 409，
   * 所以先用 Contents API 写一个占位文件，产生初始提交。
   */
  async initializeEmptyRepo() {
    const body = {
      message: 'dsh-sync: init repository',
      content: Buffer.from('# dsh-sync\n\n初始化文件，由 dsh-github-sync 插件创建。\n', 'utf8').toString('base64'),
    };
    await this.request('PUT', '/repos/' + this.owner + '/' + this.repo + '/contents/.dsh-sync-init.md', body);
  }

  /**
   * 高层 push：把 files 写成一次 commit。
   * files: Map<path, { base64, sha? }>
   * 返回 { commitSha, changed, unchanged }
   */
  /**
   * 目标分支还不存在：创建一个「孤儿分支」（无父提交），只包含这批文件。
   * 仓库里已有其他分支（比如 main 上的插件代码）时，这是最干净的做法。
   */
  async pushOrphanBranch(files, message) {
    const entries = [];
    for (const [path, f] of files) {
      const sha = f.sha || (await this.createBlob(f.base64));
      entries.push({ path, sha });
    }
    const tree = await this.createTree(entries);          // 不带 base_tree => 全新树
    const commit = await this.createCommit(message, tree.sha, []); // 无父提交
    await this.request('POST', '/repos/' + this.owner + '/' + this.repo + '/git/refs', {
      ref: 'refs/heads/' + this.branch,
      sha: commit.sha,
    });
    return { commitSha: commit.sha, orphan: true };
  }

  /**
   * 整棵树替换（用于把插件代码推到 main，并清掉旧数据）。
   * 不带 base_tree => 提交里的文件恰好等于传入的文件，其余全部删除。
   */
  async replaceAll(files, message) {
    const head = await this.getHeadSha();
    const entries = [];
    for (const [path, f] of files) {
      const sha = f.sha || (await this.createBlob(f.base64));
      entries.push({ path, sha });
    }
    const tree = await this.createTree(entries);
    const commit = await this.createCommit(message, tree.sha, head ? [head] : []);
    if (head) await this.updateRef(commit.sha);
    else await this.request('POST', '/repos/' + this.owner + '/' + this.repo + '/git/refs', {
      ref: 'refs/heads/' + this.branch,
      sha: commit.sha,
    });
    return { commitSha: commit.sha };
  }

  async pushFiles(files, message) {
    let head = await this.getHeadSha();
    if (!head) {
      return await this.pushOrphanBranch(files, message);
    }
    const treeEntries = [];
    for (const [path, f] of files) {
      const blobSha = f.sha || (await this.createBlob(f.base64));
      treeEntries.push({ path, sha: blobSha });
    }
    const baseTree = await this.getCommitTreeSha(head);
    const tree = await this.createTree(treeEntries, baseTree);
    const commit = await this.createCommit(message, tree.sha, [head]);
    await this.updateRef(commit.sha);
    return { commitSha: commit.sha };
  }
}
