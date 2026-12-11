/**
 * dsh-github-sync — 浏览器侧 bundle（手写，无需构建工具）
 */
window.__ModuleLoader__.load({
  id: 'dsh-github-sync',
  factory: function (require) {
    var react = require('react');
    var h = react.createElement;
    var useState = react.useState;
    var useEffect = react.useEffect;

    function api(path, body) {
      var opts = body === undefined
        ? { headers: { accept: 'application/json' } }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
      return fetch('/api/github-sync' + path, opts).then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok) throw new Error((j && j.error) || ('HTTP ' + r.status));
          return j;
        });
      });
    }

    var S = {
      wrap: { padding: '4px 0', fontFamily: 'inherit', maxWidth: 760 },
      card: { border: '1px solid var(--vscode-panel-border, #3a3a3a)', borderRadius: 10, padding: 14, marginBottom: 14 },
      row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 },
      label: { fontSize: 12, opacity: 0.75, minWidth: 64 },
      input: { flex: '1 1 220px', padding: '6px 9px', borderRadius: 6, border: '1px solid #4a4a4a', background: 'transparent', color: 'inherit', fontSize: 13 },
      btn: { padding: '6px 14px', borderRadius: 6, border: '1px solid #4a4a4a', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 13 },
      btnPrimary: { padding: '7px 16px', borderRadius: 6, border: '1px solid #4a7dff', background: '#2b4bd6', color: '#fff', cursor: 'pointer', fontSize: 13 },
      btnGhost: { padding: '3px 9px', borderRadius: 5, border: '1px solid #4a4a4a', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12 },
      muted: { fontSize: 12, opacity: 0.6 },
      small: { fontSize: 12 },
      err: { color: '#ff6b6b', fontSize: 13, whiteSpace: 'pre-wrap', marginTop: 6 },
      ok: { color: '#5fcf7f', fontSize: 13, whiteSpace: 'pre-wrap', marginTop: 6 },
      item: { borderTop: '1px solid #333', padding: '10px 0' },
      session: { display: 'flex', gap: 8, alignItems: 'center', marginLeft: 22, marginTop: 3, fontSize: 12 },
      tag: { fontSize: 11, padding: '1px 6px', borderRadius: 4, background: '#2a2a2a', opacity: 0.85 },
      step: { display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 6, fontSize: 12.5 },
      dot: { width: 16, height: 16, borderRadius: '50%', border: '1px solid #555', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, flex: '0 0 auto', marginTop: 1 },
      dotDone: { width: 16, height: 16, borderRadius: '50%', background: '#2f7d46', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, flex: '0 0 auto', marginTop: 1 },
      code: { fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12, background: '#222', padding: '2px 5px', borderRadius: 4 },
      link: { color: '#7aa2ff', textDecoration: 'none' },
    };

    function sepOf(home) { return home && home.indexOf('\\') >= 0 ? '\\' : '/'; }
    function baseName(p) { var parts = String(p || '').split(/[\\/]/).filter(Boolean); return parts.length ? parts[parts.length - 1] : ''; }
    function timeText(ms) { if (!ms) return ''; try { return new Date(ms).toLocaleString(); } catch (e) { return ''; } }
    function shortSize(n) {
      if (!n) return '0';
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      return (n / 1024 / 1024).toFixed(1) + ' MB';
    }
    function repoUrl(repo) { return 'https://github.com/' + (repo || ''); }

    function Section() {
      var st = useState(null); var state = st[0]; var setState = st[1];
      var er = useState(''); var error = er[0]; var setError = er[1];
      var nt = useState(''); var notice = nt[0]; var setNotice = nt[1];
      var bz = useState(''); var busy = bz[0]; var setBusy = bz[1];

      var rp = useState(''); var repo = rp[0]; var setRepo = rp[1];
      var bh = useState('main'); var branch = bh[0]; var setBranch = bh[1];
      var tk = useState(''); var token = tk[0]; var setToken = tk[1];
      var conn = useState(null); var connInfo = conn[0]; var setConnInfo = conn[1];

      var addName = useState(''); var newName = addName[0]; var setNewName = addName[1];
      var addPath = useState(''); var newPath = addPath[0]; var setNewPath = addPath[1];

      var rm = useState(null); var remote = rm[0]; var setRemote = rm[1];
      var mp = useState({}); var mapping = mp[0]; var setMapping = mp[1];

      function refresh() {
        return api('/state').then(function (data) {
          setState(data);
          setRepo(data.repo || '');
          setBranch(data.branch || 'main');
          return data;
        }).catch(function (e) { setError(e.message); });
      }
      useEffect(function () { refresh(); }, []);

      function act(label, fn) {
        setBusy(label); setError(''); setNotice('');
        return fn().catch(function (e) { setError(e.message); }).finally(function () { setBusy(''); });
      }

      function saveConfig() {
        return act('保存中…', function () {
          return api('/config', { repo: repo, branch: branch, token: token }).then(function (r) {
            setToken(''); setConnInfo(null); setNotice('仓库配置已保存');
            setState(r.state);
          });
        });
      }

      function testConn() {
        return act('测试中…', function () {
          return api('/test', { repo: repo, branch: branch, token: token || undefined }).then(function (r) {
            setConnInfo(r.info);
            setNotice('连接成功：' + r.info.fullName + (r.info.private ? '（私有仓库）' : '（公开仓库）') + (r.info.empty ? '，仓库还是空的，首次推送会自动初始化' : ''));
          });
        });
      }

      function postTargets(next) {
        return act('保存中…', function () {
          return api('/targets', { targets: next }).then(function (r) { setState(r.state); });
        });
      }

      function targetsPayload(except) {
        var out = {};
        (state.targets || []).forEach(function (t) {
          if (except && except.indexOf(t.name) >= 0) return;
          out[t.name] = {
            path: t.path,
            sessions: t.sessions.filter(function (s) { return s.selected; }).map(function (s) { return s.id; }),
          };
        });
        return out;
      }

      function addTarget() {
        var p = newPath.trim();
        if (!p) { setError('请填写文件夹的绝对路径'); return; }
        var name = (newName || baseName(p) || 'sync').trim();
        var next = targetsPayload();
        next[name] = { path: p, sessions: [] };
        setNewName(''); setNewPath('');
        return postTargets(next).then(function () { setNotice('已添加「' + name + '」'); });
      }

      function removeTarget(name) {
        return postTargets(targetsPayload([name])).then(function () { setNotice('已移除「' + name + '」'); });
      }

      function toggleSession(t, s) {
        var next = targetsPayload();
        var ids = t.sessions.filter(function (x) { return x.selected; }).map(function (x) { return x.id; });
        ids = s.selected ? ids.filter(function (x) { return x !== s.id; }) : ids.concat([s.id]);
        next[t.name] = { path: t.path, sessions: ids };
        return postTargets(next);
      }

      function toggleAllSessions(t, on) {
        var next = targetsPayload();
        next[t.name] = { path: t.path, sessions: on ? t.sessions.map(function (x) { return x.id; }) : [] };
        return postTargets(next);
      }

      function loadRemote() {
        return act('读取仓库中…', function () {
          return api('/remote', {}).then(function (r) {
            setRemote(r);
            var m = {};
            var sep = sepOf(state.home);
            (r.workspaces || []).forEach(function (w) {
              m[w.name] = state.home + sep + 'dsh-sync' + sep + w.name;
            });
            setMapping(m);
            if (r.empty) setNotice('仓库还是空的：先添加同步目录并推送一次，再回到这里做导入。');
            else if (!r.workspaces.length) setNotice('仓库里没有找到可导入的数据。');
          });
        });
      }

      function doImport() {
        return act('导入中…', function () {
          return api('/import', { mapping: mapping }).then(function (r) {
            setState(r.state);
            setRemote(null);
            setNotice('导入完成：写了 ' + r.result.written.length + ' 个文件，跳过 ' + r.result.skipped.length +
              '。到 DSH 里把目标文件夹添加为工作区，就能看到导入的对话了。');
          });
        });
      }

      function run(kind) {
        return act(kind === 'push' ? '推送中…' : '拉取中…', function () {
          return api('/' + kind, {}).then(function (r) {
            setState(r.state);
            if (kind === 'push') {
              if (r.result.nothing) setNotice('已是最新，没有任何变化。');
              else {
                setNotice('推送成功：上传 ' + r.result.pushed + ' 个文件，跳过 ' + r.result.skipped + ' 个未变化的文件。');

              }
            } else {
              if (r.result.empty) setNotice('仓库还是空的，没有可拉取的内容。');
              else setNotice('拉取完成：写入 ' + r.result.written + ' 个文件，跳过 ' + r.result.skipped + ' 个。');
            }
          });
        });
      }

      if (!state) {
        return h('div', { style: S.wrap }, error ? h('div', { style: S.err }, error) : h('div', { style: S.muted }, '加载中…'));
      }

      var configured = Boolean(state.hasToken && state.repo);
      var hasTargets = (state.targets || []).length > 0;

      var steps = h('div', { style: S.card },
        h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 10 } }, '三步开始使用'),
        h('div', { style: S.step },
          h('span', { style: configured ? S.dotDone : S.dot }, configured ? '✓' : '1'),
          h('div', null,
            h('div', null, '准备一个 GitHub 仓库'),
            h('div', { style: S.muted }, '建议建私有仓库。Token 选 Fine-grained，只需给这个仓库 Contents: Read and write 权限。')
          )
        ),
        h('div', { style: S.step },
          h('span', { style: hasTargets ? S.dotDone : S.dot }, hasTargets ? '✓' : '2'),
          h('div', null,
            h('div', null, '添加要同步的文件夹'),
            h('div', { style: S.muted }, '勾上文件夹 = 它的文件会进仓库；再勾会话 = 连对话记录一起进仓库。')
          )
        ),
        h('div', { style: S.step },
          h('span', { style: (state.lastSync ? S.dotDone : S.dot) }, state.lastSync ? '✓' : '3'),
          h('div', null,
            h('div', null, '点「推送到 GitHub」'),
            h('div', { style: S.muted }, '之后在别的电脑上，装好插件、填同一个仓库、点「从仓库导入」即可恢复。')
          )
        )
      );

      var repoCard = h('div', { style: S.card },
        h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 10 } }, '1 · GitHub 仓库'),
        h('div', { style: S.row },
          h('span', { style: S.label }, '仓库'),
          h('input', {
            style: S.input, value: repo, placeholder: 'owner/repo 或 https://github.com/owner/repo',
            onChange: function (e) { setRepo(e.target.value); setConnInfo(null); },
          })
        ),
        h('div', { style: S.row },
          h('span', { style: S.label }, '分支'),
          h('input', { style: S.input, value: branch, onChange: function (e) { setBranch(e.target.value); } })
        ),
        h('div', { style: S.row },
          h('span', { style: S.label }, 'Token'),
          h('input', {
            style: S.input, type: 'password', value: token,
            placeholder: state.hasToken ? '已保存（留空表示不修改）' : '粘贴 ghp_... 或 github_pat_...',
            onChange: function (e) { setToken(e.target.value); },
          })
        ),
        h('div', { style: S.row },
          h('button', { style: S.btnPrimary, disabled: Boolean(busy), onClick: testConn }, '测试连接'),
          h('button', { style: S.btn, disabled: Boolean(busy), onClick: saveConfig }, '保存配置'),
          state.repo ? h('a', { style: S.link, href: repoUrl(state.repo), target: '_blank', rel: 'noreferrer' }, '打开仓库 ↗') : null
        ),
        connInfo ? h('div', { style: S.ok },
          '已连接 ' + connInfo.fullName + (connInfo.private ? '（私有）' : '（公开）') +
          ' · 默认分支 ' + (connInfo.defaultBranch || '-') +
          (connInfo.empty ? ' · 空仓库' : '') +
          (connInfo.permissions && connInfo.permissions.push === false ? ' · ⚠ 当前 Token 没有写权限' : '')) : null
      );

      var targetNodes = (state.targets || []).map(function (t) {
        var selectedCount = t.sessions.filter(function (s) { return s.selected; }).length;
        var sesNodes = t.sessions.map(function (s) {
          return h('label', { key: s.id, style: S.session },
            h('input', {
              type: 'checkbox', checked: Boolean(s.selected),
              onChange: function () { toggleSession(t, s); },
            }),
            h('span', {
              title: s.title ? s.title + '\n' + s.id : s.id,
              style: { maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
            }, s.title || (s.blank ? '（空白会话）' : '（无标题对话）')),
            h('span', { style: S.muted }, s.id.slice(-8)),
            h('span', { style: S.muted }, timeText(s.lastPromptAt || s.createdAt))
          );
        });

        return h('div', { key: t.name, style: S.item },
          h('div', { style: S.row },
            h('strong', null, t.name),
            h('span', { style: S.muted }, t.path),
            t.exists ? null : h('span', { style: { color: '#ffb86b', fontSize: 12 } }, '⚠ 目录不存在'),
            h('span', { style: S.tag }, t.sessions.length + ' 个会话 / 已选 ' + selectedCount),
            h('span', { style: { flex: 1 } }),
            h('button', { style: S.btnGhost, onClick: function () { toggleAllSessions(t, true); } }, '全选会话'),
            h('button', { style: S.btnGhost, onClick: function () { toggleAllSessions(t, false); } }, '清空'),
            h('button', { style: S.btnGhost, onClick: function () { removeTarget(t.name); } }, '移除')
          ),
          t.sessions.length ? h('div', null, sesNodes) : h('div', { style: S.muted }, '这个文件夹里还没有对话记录（只同步文件）')
        );
      });

      var targetsCard = h('div', { style: S.card },
        h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 10 } }, '2 · 同步目录'),
        hasTargets ? h('div', null, targetNodes) : h('div', { style: S.muted }, '还没有添加目录。下面填一个文件夹路径就能开始。'),
        h('div', { style: { ...S.row, marginTop: 12 } },
          h('span', { style: S.label }, '新目录'),
          h('input', {
            style: S.input, value: newPath, list: 'dsh-sync-ws', placeholder: 'D:\\资料\\我的笔记（绝对路径）',
            onChange: function (e) { setNewPath(e.target.value); },
          }),
          h('input', {
            style: { ...S.input, flex: '0 1 140px' }, value: newName, placeholder: '仓库里的名字（可留空）',
            onChange: function (e) { setNewName(e.target.value); },
          }),
          h('button', { style: S.btn, disabled: Boolean(busy), onClick: addTarget }, '添加')
        ),
        h('datalist', { id: 'dsh-sync-ws' },
          (state.workspaces || []).map(function (w) { return h('option', { key: w.path, value: w.path }, w.name); })
        ),
        (state.workspaces || []).length ? h('div', { style: S.muted },
          '可以直接输入已有的工作区路径：' + state.workspaces.map(function (w) { return w.name; }).join('、')) : null
      );

      var remoteCard = null;
      if (configured) {
        var remoteRows = (remote && remote.workspaces || []).map(function (w) {
          return h('div', { key: w.name, style: S.item },
            h('div', { style: S.row },
              h('strong', null, w.name),
              h('span', { style: S.tag }, w.files + ' 个文件 · ' + shortSize(w.bytes)),
              h('span', { style: S.tag }, (w.sessions.length || w.sessionFiles) + ' 个会话')
            ),
            w.sessions.length ? h('div', { style: { ...S.muted, marginBottom: 6 } },
              w.sessions.slice(0, 6).map(function (s) { return (s.title || s.id.slice(-8)); }).join(' · ') +
              (w.sessions.length > 6 ? ' …' : '')) : null,
            h('div', { style: S.row },
              h('span', { style: S.label }, '放到本机'),
              h('input', {
                style: S.input, value: mapping[w.name] || '',
                onChange: function (e) { var m = { ...mapping }; m[w.name] = e.target.value; setMapping(m); },
              })
            )
          );
        });

        remoteCard = h('div', { style: S.card },
          h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 10 } }, '3 · 从仓库导入（换电脑时用）'),
          h('div', { style: S.row },
            h('button', { style: S.btn, disabled: Boolean(busy), onClick: loadRemote }, '检查仓库内容'),
            remote && remote.empty ? h('span', { style: S.muted }, '仓库是空的') : null,
            remote && !remote.empty ? h('span', { style: S.muted }, remote.head ? ('最新提交 ' + remote.head.slice(0, 7)) : '') : null
          ),
          remote && !remote.empty && remoteRows.length ? h('div', null, remoteRows,
            h('div', { style: { ...S.row, marginTop: 12 } },
              h('button', { style: S.btnPrimary, disabled: Boolean(busy), onClick: doImport }, '导入到上面这些文件夹'),
              h('span', { style: S.muted }, '只会新增，不会覆盖本机更新的对话')
            )
          ) : null,
          remote && !remote.empty && !remoteRows.length ? h('div', { style: S.muted }, '仓库里没有可导入的数据。') : null
        );
      }

      var actionsCard = h('div', { style: S.card },
        h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 10 } }, '4 · 同步'),
        h('div', { style: S.row },
          h('button', { style: S.btnPrimary, disabled: Boolean(busy) || !configured, onClick: function () { run('push'); } }, busy === '推送中…' ? '推送中…' : '推送到 GitHub'),
          h('button', { style: S.btn, disabled: Boolean(busy) || !configured, onClick: function () { run('pull'); } }, busy === '拉取中…' ? '拉取中…' : '从 GitHub 拉取'),
          state.lastSync ? h('span', { style: S.muted },
            '上次：' + (state.lastSync.kind === 'push' ? '推送' : state.lastSync.kind === 'pull' ? '拉取' : '导入') +
            ' @ ' + timeText(Date.parse(state.lastSync.at))) : null
        ),
        state.lastSync && state.lastSync.summary && state.lastSync.summary.commit
          ? h('div', { style: S.small },
            h('a', {
              style: S.link,
              href: repoUrl(state.repo) + '/commit/' + state.lastSync.summary.commit,
              target: '_blank', rel: 'noreferrer',
            }, '查看本次提交 ' + state.lastSync.summary.commit.slice(0, 7) + ' ↗'))
          : null
      );

      return h('div', { style: S.wrap },
        h('h3', { style: { margin: '0 0 10px', fontSize: 15 } }, 'GitHub 同步'),
        h('div', { style: { ...S.muted, marginBottom: 12 } }, '把选中的文件夹和对话备份到你自己私有的 GitHub 仓库，换电脑、换设备都能拿回来。'),
        configured && hasTargets && state.lastSync ? null : steps,
        repoCard,
        targetsCard,
        remoteCard,
        actionsCard,
        notice ? h('div', { style: S.ok }, notice) : null,
        error ? h('div', { style: S.err }, error) : null
      );
    }

    var inject = ['slots'];

    function apply(ctx) {
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: 'github-sync',
          order: 100,
          label: function () { return 'GitHub 同步'; },
        }, Section);
      });
    }

    return { name: 'dsh-github-sync-client', inject: inject, apply: apply };
  },
});
