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

    var styles = {
      wrap: { padding: '4px 0', fontFamily: 'inherit' },
      card: { border: '1px solid var(--vscode-panel-border, #3a3a3a)', borderRadius: 8, padding: 12, marginBottom: 12 },
      row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 },
      label: { fontSize: 12, opacity: 0.75, minWidth: 64 },
      input: { flex: '1 1 180px', padding: '5px 8px', borderRadius: 6, border: '1px solid #4a4a4a', background: 'transparent', color: 'inherit', fontSize: 13 },
      btn: { padding: '6px 14px', borderRadius: 6, border: '1px solid #4a4a4a', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 13 },
      btnPrimary: { padding: '6px 14px', borderRadius: 6, border: '1px solid #4a7dff', background: '#2b4bd6', color: '#fff', cursor: 'pointer', fontSize: 13 },
      wsItem: { borderTop: '1px solid #333', padding: '8px 0' },
      muted: { fontSize: 12, opacity: 0.6 },
      err: { color: '#ff6b6b', fontSize: 13, whiteSpace: 'pre-wrap' },
      ok: { color: '#5fcf7f', fontSize: 13, whiteSpace: 'pre-wrap' },
      session: { display: 'flex', gap: 8, alignItems: 'center', marginLeft: 26, marginTop: 4, fontSize: 12 },
    };

    function timeText(ms) {
      if (!ms) return '';
      try { return new Date(ms).toLocaleString(); } catch (e) { return ''; }
    }

    function Section() {
      var s0 = useState(null); var state = s0[0]; var setState = s0[1];
      var e0 = useState(''); var error = e0[0]; var setError = e0[1];
      var s1 = useState(''); var notice = s1[0]; var setNotice = s1[1];
      var b0 = useState(false); var busy = b0[0]; var setBusy = b0[1];
      var r0 = useState(''); var repo = r0[0]; var setRepo = r0[1];
      var br0 = useState('main'); var branch = br0[0]; var setBranch = br0[1];
      var t0 = useState(''); var token = t0[0]; var setToken = t0[1];

      function refresh() {
        return api('/state').then(function (data) {
          setState(data);
          setRepo(data.repo);
          setBranch(data.branch);
        }).catch(function (e) { setError(e.message); });
      }

      useEffect(function () { refresh(); }, []);

      function saveConfig() {
        setBusy(true); setError('');
        api('/config', { repo: repo, branch: branch, token: token })
          .then(function () { setToken(''); setNotice('仓库配置已保存'); return refresh(); })
          .catch(function (e) { setError(e.message); })
          .finally(function () { setBusy(false); });
      }

      function toggleWorkspace(ws, checked) {
        var next = {};
        var cur = state.workspaces;
        for (var i = 0; i < cur.length; i++) {
          var w = cur[i];
          var isSel = w.name === ws.name ? checked : w.selected;
          if (isSel) {
            var ses = (w.sessions || []).map(function (s) {
              var sel = w.name === ws.name ? checked : s.selected;
              return { id: s.id, selected: sel };
            });
            next[w.name] = { sessions: ses.filter(function (x) { return x.selected; }).map(function (x) { return x.id; }) };
          }
        }
        return api('/selection', { workspaces: next }).then(function () { setNotice('选择已保存'); return refresh(); })
          .catch(function (e) { setError(e.message); });
      }

      function toggleSession(ws, sessionId, checked) {
        var next = {};
        var cur = state.workspaces;
        for (var i = 0; i < cur.length; i++) {
          var w = cur[i];
          if (!w.selected) continue;
          var ids = (w.sessions || []).filter(function (s) {
            return w.name === ws.name && s.id === sessionId ? checked : s.selected;
          }).map(function (s) { return s.id; });
          if (ids.length) next[w.name] = { sessions: ids };
        }
        return api('/selection', { workspaces: next }).then(function () { setNotice('选择已保存'); return refresh(); })
          .catch(function (e) { setError(e.message); });
      }

      function run(kind) {
        setBusy(true); setError(''); setNotice('正在' + (kind === 'push' ? '推送' : '拉取') + '…');
        api('/' + kind, {})
          .then(function (r) {
            setNotice((kind === 'push' ? '推送完成：' : '拉取完成：') + JSON.stringify(r.result));
            return refresh();
          })
          .catch(function (e) { setError(e.message); setNotice(''); })
          .finally(function () { setBusy(false); });
      }

      if (!state) return h('div', { style: styles.wrap }, error ? h('div', { style: styles.err }, error) : h('div', { style: styles.muted }, '加载中…'));

      var wsNodes = (state.workspaces || []).map(function (ws) {
        var sesNodes = ws.selected ? (ws.sessions || []).map(function (s) {
          return h('label', { key: s.id, style: styles.session },
            h('input', {
              type: 'checkbox',
              checked: Boolean(s.selected),
              onChange: function (ev) { toggleSession(ws, s.id, ev.target.checked); },
            }),
            h('span', { title: s.title ? s.title + '\n' + s.id : s.id, style: { maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, s.title || (s.blank ? '（空白会话）' : '（无标题对话）')),
            h('span', { style: styles.muted, title: s.id }, s.id.slice(0, 8)),
            h('span', { style: styles.muted }, timeText(s.lastPromptAt || s.createdAt))
          );
        }) : null;
        return h('div', { key: ws.name, style: styles.wsItem },
          h('label', { style: styles.row },
            h('input', {
              type: 'checkbox',
              checked: Boolean(ws.selected),
              onChange: function (ev) { toggleWorkspace(ws, ev.target.checked); },
            }),
            h('strong', null, ws.name),
            h('span', { style: styles.muted }, ws.path),
            h('span', { style: styles.muted }, '(' + (ws.sessions || []).length + ' 个会话)')
          ),
          sesNodes
        );
      });

      return h('div', { style: styles.wrap },
        h('h3', { style: { margin: '0 0 8px', fontSize: 15 } }, 'GitHub 工作区同步'),
        h('div', { style: styles.card },
          h('div', { style: styles.row },
            h('span', { style: styles.label }, '仓库'),
            h('input', { style: styles.input, value: repo, placeholder: 'owner/repo', onChange: function (e) { setRepo(e.target.value); } })
          ),
          h('div', { style: styles.row },
            h('span', { style: styles.label }, '分支'),
            h('input', { style: styles.input, value: branch, onChange: function (e) { setBranch(e.target.value); } })
          ),
          h('div', { style: styles.row },
            h('span', { style: styles.label }, 'Token'),
            h('input', {
              style: styles.input, type: 'password', value: token,
              placeholder: state.hasToken ? '已保存（留空则不修改）' : 'ghp_...',
              onChange: function (e) { setToken(e.target.value); },
            })
          ),
          h('div', { style: styles.row },
            h('button', { style: styles.btn, disabled: busy, onClick: saveConfig }, '保存配置')
          )
        ),
        h('div', { style: styles.card },
          h('div', { style: styles.row },
            h('strong', { style: { fontSize: 13 } }, '选择要同步的工作区'),
            h('span', { style: styles.muted }, '勾选工作区 = 同步它的文件；勾选会话 = 连对话记录一起同步')
          ),
          wsNodes.length ? wsNodes : h('div', { style: styles.muted }, '没有找到工作区')
        ),
        h('div', { style: styles.row },
          h('button', { style: styles.btnPrimary, disabled: busy, onClick: function () { run('push'); } }, '推送到 GitHub'),
          h('button', { style: styles.btn, disabled: busy, onClick: function () { run('pull'); } }, '从 GitHub 拉取'),
          h('span', { style: styles.muted }, state.lastSync ? ('上次：' + state.lastSync.kind + ' @ ' + state.lastSync.at) : '')
        ),
        notice ? h('div', { style: styles.ok }, notice) : null,
        error ? h('div', { style: styles.err }, error) : null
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
