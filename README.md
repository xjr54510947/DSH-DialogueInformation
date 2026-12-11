# dsh-github-sync

把 DSH 里的**文件夹**和**对话记录**备份到你自己的 GitHub 私有仓库。换电脑、换设备、重装系统，装回插件、填同一个仓库、点「从仓库导入」就全回来了。

每个用户用自己的仓库，数据和代码互不干扰 —— 插件只是工具。

## 安装

```sh
dsh plugin --profile default add github:<你的用户名>/<仓库名>

# 或从 npm 安装（发布后）
dsh plugin --profile default add dsh-github-sync
```

装完重启 DSH，设置页会出现「GitHub 同步」。

## 三步开始用

1. **准备仓库**：在 GitHub 建一个**私有**仓库（空的也行）。
2. **建 Token**：GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens，只选这一个仓库，权限给 `Contents: Read and write`。
3. **填配置**：插件里粘贴 `owner/repo`（也可以直接粘仓库网址）和 Token，点「测试连接」，绿了就行。

然后添加要同步的文件夹，勾选对话，点「推送到 GitHub」。

## 仓库里会有什么

```
data/manifest.json                                     清单：仓库里有哪些目录、哪些对话
data/workspaces/<名字>/<相对路径>                       文件夹里的文件
data/sessions/<名字>/<会话id>/session.v4.jsonl.zstd     对话记录
```

- 「名字」是仓库里的文件夹名，和本机路径解耦：本机文件夹随便放，换机器也不用改名
- 对话保持 DSH 原生格式，拉回来能直接在 DSH 里打开
- 推送**只增改、不删除**：删掉本机文件不会删远端

## 换电脑怎么恢复

1. 装插件，填同一个仓库和 Token
2. 点「检查仓库内容」
3. 给每个仓库目录填一个本机目标文件夹（默认建议 `用户目录/dsh-sync/名字`）
4. 点「导入」—— 文件和对话都会落盘
5. 到 DSH 里把目标文件夹添加为工作区，对话就出现在会话列表里

## 会跳过什么

- 目录：`.git`、`node_modules`、`__pycache__`、`.venv`、`venv`、`.idea`、`.dsh-sync`、`.DS_Store`、`Thumbs.db`
- 单个文件超过 90MB
- 符号链接、空目录

## 安全说明

- Token 保存在本机 `~/.dsh/github-sync/config.json`，**明文**。用 Fine-grained Token 且只授权一个仓库，风险可控
- 对话记录是**压缩不是加密**：仓库设为私有，别公开
- 插件只会访问 `api.github.com`

## 卸载

```sh
dsh plugin --profile default remove dsh-github-sync
```

本机配置留在 `~/.dsh/github-sync/`，需要的话手动删除。

## License

MIT
