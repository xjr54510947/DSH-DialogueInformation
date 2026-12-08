# GitHub 工作区同步插件

## 一个仓库，两种内容

仓库地址：`https://github.com/xjr54510947/DeepseekHarness`（私有）

| 路径 | 内容 | 谁会读它 |
| --- | --- | --- |
| 根目录 | 插件代码（`package.json` `index.mjs` `client.js` `lib/`） | DSH 插件管理器安装用 |
| `data/` | 工作区文件、会话记录、`manifest.json` | 插件同步时读写 |

插件在推送时只碰 `data/` 下的路径，不会动根目录的代码；所以代码和数据可以共存在一个仓库里，互不干扰。

## Mac 上安装（第一次）

**1. 下载**

打开仓库页面 → 绿色 **Code** 按钮 → **Download ZIP**（私有仓库需要你已登录 GitHub）。

**2. 放置**

解压后把文件夹重命名为 `dsh-github-sync`，移动到：

    ~/.dsh/plugins/dsh-github-sync

**3. 用插件管理器安装**

DSH → **设置 → 插件 → 添加插件** → 安装方式选 **本地目录** → 选中上面的文件夹 → 安装。

插件管理器会自己处理 profile 的 patch 和链接，**不用手动建符号链接**。

**4. 重启 DSH**

**5. 配置**

设置 → GitHub 同步：

- 仓库：`xjr54510947/DeepseekHarness`
- 分支：`main`
- Token：粘贴你那个 Fine-grained token（需 Contents 读写 + 选中该仓库）
- 保存配置

**6. 勾选并拉取**

勾上工作区（可展开勾对话）→ 点 **从 GitHub 拉取**。

> 注意：Mac 上要先有这个工作区，插件才知道往哪写文件。先在本机打开一次对应目录（比如 `~/Documents/DSH/LearnData`），让 DSH 登记它，再去拉取。

## 日常使用

    开工前：从 GitHub 拉取
    收工后：推送到 GitHub

两边都用同一个仓库、同一个 token、同一条分支。

## 同步了什么

| 内容 | 同步 | 说明 |
| --- | --- | --- |
| 工作区文件 | ✅ | 排除 `.git` `node_modules` `__pycache__` `.venv` |
| 对话记录 | ✅ 可勾选 | 拉取时按本机路径还原 |
| 插件代码 | ❌ | 它在仓库根目录，但不是同步对象（推送只写 `data/`） |
| 删除动作 | ❌ | 只增改不删 |

## 设计要点（踩过的坑都在这）

1. **不走 git 命令**，用 GitHub REST Git Data API —— 两台机器都不需要装 git。
2. **会话是多帧 zstd**（一行一帧），Node 只解第一帧。插件只重写 header 那一帧，其余字节原样保留，绝不截断对话。
3. **会话 `cwd` 脱敏**：上传时替换成占位符 `__DSH_SYNC_WORKSPACE__`，拉取时换成本机真实路径。
4. **增量判断用 git 对象哈希**（`sha1("blob <len>\0" + 内容)`），不是纯内容 sha1，否则每次都会全量重传。
5. **拉取前先比对内容**，一样就不写盘。
6. **空仓库 / 新分支自动初始化**（孤儿分支），不需要手动建第一个 commit。

## 限制

- 单文件 90MB 上限（GitHub 100MB 限制，留余量）
- 两台机器别同时改同一个对话：事件数多的那份会保留，少的丢失
- Token 明文存在 `~/.dsh/github-sync/config.json`
- 日志：`~/.dsh/github-sync/sync.log`

## 升级插件

Windows 上改完代码后：把改动提交到仓库根目录（GitHub 网页直接拖文件也行），Mac 上重新下载安装一次即可。

## 卸载

- 设置 → 插件 → 找到 `dsh-github-sync` → 卸载
- 删除 `~/.dsh/plugins/dsh-github-sync` 和 `~/.dsh/github-sync`
- 重启 DSH
