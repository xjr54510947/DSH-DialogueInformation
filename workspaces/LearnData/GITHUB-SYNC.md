# GitHub 工作区同步插件

## 它是什么

一个 DSH 插件：在 **设置 → GitHub 同步** 里勾选要同步的工作区（可细到单个对话），一键推送到你的 GitHub 私有仓库，在 Mac 上拉取继续。

代码位置：`C:\Users\Administrator\.dsh\plugins\dsh-github-sync`
安装方式：junction 到 `.dsh\profiles\desktop\node_modules\`，并在 `cordis.patch.yml` 里 insert 了一行。

## 为什么用 GitHub 而不是 git 命令

不是所有机器都装了 git（你这台就没装，winget 下载还被网络拦了）。
插件走 **GitHub REST API**（Git Data API），只用 Node 自带的 fetch，Windows / Mac 都不需要额外装东西。
仓库里是**真实文件树**，GitHub 网页上能直接看每个文件和每次提交。

## 你只需要准备两样东西

### 1. 一个 GitHub 私有仓库

- 新建仓库，勾选 **Private**
- 名字随意，比如 `dsh-workspace-sync`
- **不要**勾选初始化 README（插件会自己建文件）

### 2. 一个 Fine-grained Token

- 打开 https://github.com/settings/tokens?type=beta
- **Generate new token** → 选你的私有仓库
- Repository permissions 里只需要把 **Contents** 设为 **Read and write**
- 有效期按需（建议 90 天）
- 生成后复制 `github_pat_...`（只显示一次）

## 启用步骤（第一次）

1. **重启 DeepSeek Harness**（关闭再打开）。插件在启动时加载，不重启看不到入口。
2. 打开 **设置 → GitHub 同步**。
3. 填写：仓库 `你的用户名/dsh-workspace-sync`、分支 `main`、粘贴 Token，点 **保存配置**。
4. 在下面勾选要同步的工作区：
   - 勾工作区 = 同步它的全部文件
   - 展开后勾对话 = 连聊天记录一起同步（默认全勾）
5. 点 **推送到 GitHub**，看提示变成“推送完成”。

之后在 Mac 上：用同一个插件、同一个仓库和 Token，进去勾同样的工作区，点 **从 GitHub 拉取**。

## Mac 上安装插件（第一次）

插件本体需要两台机器都有。第一次在 Mac 上装：

1. 把 Windows 上这个文件夹整个复制过去（U 盘、OneDrive、scp 都行）：
   `C:\Users\Administrator\.dsh\plugins\dsh-github-sync`
   → 放到 Mac 的 `~/.dsh/plugins/dsh-github-sync`

2. 建符号链接（相当于 Windows 的 junction）：

```bash
mkdir -p ~/.dsh/profiles/desktop/node_modules
ln -s ~/.dsh/plugins/dsh-github-sync ~/.dsh/profiles/desktop/node_modules/dsh-github-sync
```

3. 在 `~/.dsh/profiles/desktop/cordis.patch.yml` 末尾追加：

```yaml
- insert:
    - id: github-sync
      name: dsh-github-sync
```

4. 重启 DSH → 设置 → GitHub 同步 → 填**同一个仓库和 Token** → 勾工作区 → 点「从 GitHub 拉取」。

## 同步了哪些东西

| 内容 | 是否同步 | 说明 |
| --- | --- | --- |
| 工作区文件 | ✅ | 排除 `.git`、`node_modules`、`__pycache__`、`.venv` 等 |
| 对话记录 | ✅（可勾选） | 拉取时按本机路径自动改写，Mac / Windows 都能认 |
| 插件本身、DSH 设置 | ❌ | 不是工作区内容 |
| 删除操作 | ❌ | 只增改不删，宁多留不误删 |

## 关键设计（为什么这样不会互相打脸）

- **路径无关**：会话文件里的 `cwd` 上传时换成占位符，拉取时换成本机真实路径；会话目录名按 DSH 自己的 `projectKey` 规则在本机重算。
- **拉取不倒退**：本机会话事件数 ≥ 远端的，就跳过，避免把 Mac 的进度覆盖回旧的。
- **单向推送不删**：远端有、本地没有的文件保持不变。
- **冲突可见**：GitHub 每次 push 都是一个 commit，历史可追溯，改坏了能回退。

## 限制

- 单文件上限 **90MB**（GitHub API 限制 100MB，留余量）；超出的会跳过并记日志。
- 会话是整文件同步：两台机器**同时改同一个对话**时，事件数多的那份会被保留，少的那份会丢——所以别同时改同一个对话。
- Token 存在 `~/.dsh/github-sync/config.json`，明文。只在这台机器用，别提交进任何仓库。
- 推送/拉取是同步等待的，工作区特别大时按钮会转一会儿。

## 日志与排错

- 插件日志：`~/.dsh/github-sync/sync.log`
- 配置：`~/.dsh/github-sync/config.json`
- 重启后看不到入口：先看 DSH 启动日志里有没有 `github-sync` 的报错。

## 卸载

1. 从 `~/.dsh/profiles/desktop/cordis.patch.yml` 里删掉最后那个 `- insert:` 块
2. 删除 `~/.dsh/profiles/desktop/node_modules/dsh-github-sync` 这个 junction
3. 可选：删除 `~/.dsh/plugins/dsh-github-sync` 和 `~/.dsh/github-sync`
4. 重启应用
