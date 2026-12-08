#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
文件整理器 v1.0 —— 自动工作流最小可用示例

学习要点（对应工作流的五个要素）：
  ① 配置区   —— 工作流的“参数”：整理什么、分几类、放哪里
  ② 分类     —— 纯函数，输入文件名，输出类别（好测试、无副作用）
  ③ 冲突处理 —— 目标已存在同名文件时怎么办
  ④ 扫描     —— 决定“从哪里开始”
  ⑤ 执行+留痕 —— 真正搬文件，并写一份报告，出问题能回溯

用法：
  python organizer.py             # 真正整理
  python organizer.py --dry-run   # 只预演，不动任何文件
  python organizer.py --recursive # 连 inbox 的子文件夹也一起整理
"""

from __future__ import annotations

import argparse
import shutil
import sys
from datetime import datetime
from pathlib import Path

# Windows 终端默认编码可能是 GBK，强制用 UTF-8 输出，避免中文报错
if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


# ============ ① 配置区：想改规则，只改这里 ============
ROOT = Path(__file__).resolve().parent   # 脚本所在目录，自动定位，不写死绝对路径
INBOX = ROOT / "inbox"                   # 收件箱：要整理的文件丢这里
OUT = ROOT / "organized"                 # 归档区：整理后的家
REPORTS = ROOT / "reports"               # 报告区：每次运行留一份记录

# 扩展名 -> 类别。不在表里的一律进“其他”
CATEGORIES = {
    "图片": {".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".bmp"},
    "文档": {".pdf", ".docx", ".doc", ".pptx", ".xlsx", ".csv", ".txt", ".md"},
    "音视频": {".mp3", ".wav", ".mp4", ".mkv", ".mov"},
    "压缩包": {".zip", ".rar", ".7z", ".tar", ".gz"},
    "代码": {".py", ".js", ".ts", ".json", ".html", ".css"},
}
FALLBACK = "其他"                        # 兜底类别
# =====================================================


# ============ ② 分类：纯函数，好讲好测 ============
def classify(filename: str) -> str:
    """根据扩展名判断类别。只看文件名，不碰磁盘。"""
    ext = Path(filename).suffix.lower()   # lower() 让 .JPG 和 .jpg 等价
    for category, exts in CATEGORIES.items():
        if ext in exts:
            return category
    return FALLBACK


# ============ ③ 冲突处理：目标重名怎么办 ============
def unique_target(target: Path) -> Path:
    """如果目标已存在同名文件，自动加时间戳后缀，绝不覆盖。"""
    if not target.exists():
        return target
    stamp = datetime.now().strftime("%H%M%S")
    candidate = target.with_name(f"{target.stem}_{stamp}{target.suffix}")
    n = 1
    while candidate.exists():            # 极端情况：带时间戳的也重名
        candidate = target.with_name(f"{target.stem}_{stamp}-{n}{target.suffix}")
        n += 1
    return candidate


# ============ ④ 扫描：决定工作范围 ============
def scan(recursive: bool) -> list:
    """列出待整理的文件；跳过隐藏文件，跳过文件夹本身。"""
    if not INBOX.exists():
        return []
    walker = INBOX.rglob("*") if recursive else INBOX.iterdir()
    files = []
    for p in sorted(walker):
        if not p.is_file():
            continue
        if any(part.startswith(".") for part in p.relative_to(INBOX).parts):
            continue                      # 跳过 .hidden、.DS_Store 这类
        files.append(p)
    return files


# ============ ⑤ 执行 + 留痕 ============
def run_organize(dry_run: bool, recursive: bool) -> int:
    files = scan(recursive)
    started = datetime.now()
    moves = []       # (源文件, 目标路径, 类别)
    skipped = []     # (源文件, 失败原因)

    for src in files:
        category = classify(src.name)
        dest_dir = OUT / category
        dest = unique_target(dest_dir / src.name)

        if dry_run:                      # 预演：只记录打算怎么做
            moves.append((src, dest, category))
            continue

        try:
            dest_dir.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(dest))   # 同盘移动 = 秒完成，不复制内容
            moves.append((src, dest, category))
        except (PermissionError, OSError) as e:
            # 关键：单个文件失败不中断整批，记录后继续
            skipped.append((src, f"{type(e).__name__}: {e}"))

    report_path = None if dry_run else write_report(started, moves, skipped)
    print_summary(dry_run, moves, skipped, report_path)
    return 0


def write_report(started, moves, skipped) -> Path:
    """每次运行写一份 Markdown 报告 —— 这就是‘留痕’。"""
    REPORTS.mkdir(parents=True, exist_ok=True)
    stamp = started.strftime("%Y%m%d-%H%M%S")
    path = REPORTS / f"整理报告-{stamp}.md"

    lines = [
        "# 文件整理报告",
        "",
        f"- 运行时间：{started.strftime('%Y-%m-%d %H:%M:%S')}",
        f"- 整理 {len(moves)} 个，跳过 {len(skipped)} 个",
        "",
        "## 明细",
        "",
        "| 文件 | 类别 | 去向 |",
        "| --- | --- | --- |",
    ]
    for src, dest, category in moves:
        lines.append(f"| {src.name} | {category} | {dest.relative_to(ROOT)} |")
    if skipped:
        lines += ["", "## 跳过的文件", ""]
        for src, reason in skipped:
            lines.append(f"- {src.name}：{reason}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def print_summary(dry_run, moves, skipped, report_path):
    title = "预演结果（什么都没动）" if dry_run else "整理完成"
    print(f"\n=== {title} ===")
    if not moves and not skipped:
        print("inbox 是空的，没有需要整理的文件。")
    for src, dest, category in moves:
        print(f"  [{category}] {src.name}  ->  {dest.relative_to(ROOT)}")
    for src, reason in skipped:
        print(f"  [跳过] {src.name}  ({reason})")
    print(f"\n共 {len(moves)} 个成功 / {len(skipped)} 个跳过")
    if report_path:
        print(f"报告已保存：{report_path.relative_to(ROOT)}")


def main() -> int:
    parser = argparse.ArgumentParser(description="把 inbox 里的文件按类型自动归档")
    parser.add_argument("--dry-run", action="store_true", help="只预演，不移动任何文件")
    parser.add_argument("--recursive", action="store_true", help="包含子文件夹")
    args = parser.parse_args()
    return run_organize(dry_run=args.dry_run, recursive=args.recursive)


if __name__ == "__main__":
    raise SystemExit(main())
