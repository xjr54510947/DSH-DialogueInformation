# dsh-github-sync

DeepSeek Harness 插件：在 **设置 → GitHub 同步** 里勾选工作区和对话，同步到你自己的 GitHub 私有仓库，换一台电脑拉取继续用。

## 这个仓库的结构

| 路径 | 内容 |
| --- | --- |
| `/` 根目录 | 插件代码（可直接被 DSH 插件管理器安装） |
| `data/` | 同步数据：工作区文件、会话记录、manifest（**私密内容**） |

## 在第二台电脑（Mac）上安装

1. 在这个私有仓库页面点 **Code → Download ZIP**，解压
2. 把解压出的文件夹重命名为 `dsh-github-sync`，移动到 `~/.dsh/plugins/`
3. 打开 DSH → **设置 → 插件 → 添加插件** → 选择「本地目录」，选中刚移动的文件夹 → 安装
4. 重启 DSH
5. 打开 **设置 → GitHub 同步**，填写同一个仓库地址和 Token，勾选工作区，点「从 GitHub 拉取」

## 在 Windows 上（已装好，仅备查）

插件目录：`%USERPROFILE%\.dsh\plugins\dsh-github-sync`
通过 junction 链接进 profile 的 node_modules，并在 `cordis.patch.yml` 里插入一行。

## 配置

- 仓库：`owner/repo`
- 分支：`main`
- Token：Fine-grained，仓库访问选这个仓库，Permissions → Contents = Read and write

配置保存在 `~/.dsh/github-sync/config.json`，日志在 `~/.dsh/github-sync/sync.log`。

## 实现要点

- 不用 git 命令，走 GitHub REST Git Data API；Windows / Mac 都不需要额外装东西
- 会话文件是「一行一帧」的多帧 zstd，插件只重写 header 帧，其余字节原样保留
- 会话里的 `cwd` 上传时替换为占位符，拉取时按本机路径还原
- 推送用 git 对象哈希做增量判断；拉取先比对内容再写盘
- 只增改不删除；空仓库 / 不存在的数据分支会自动初始化