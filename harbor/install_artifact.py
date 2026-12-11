#!/usr/bin/env python3
"""Promote a finished Harbor trial's game artifact into experiments/<slug>/.

This is the only path by which run output enters the repo. It copies the
artifact collected from the container's /app/output (trial artifacts/game/)
into a new experiments/<slug>/ folder, re-points the in-container vendor
imports (../vendor/three.module.js) at the site's shared copy
(../../assets/vendor/three.module.js, matching every existing experiment),
and writes meta.json from the task's recorded prompt.

Examples:
  python3 harbor/install_artifact.py \\
      --trial-dir jobs/<job>/<trial> --task-dir harbor/runs/<slug> \\
      --title "Dino 3D" --tag three.js --tag qwen-4-35b
  python3 harbor/install_artifact.py --artifacts-dir <trial>/artifacts --slug <slug> --prompt "..."

Refuses to overwrite an existing experiment unless --force is given.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
import tomllib
from datetime import date
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
EXCLUDE_DIRS = {"node_modules", ".git", "__pycache__"}
EXCLUDE_FILES = {"three.module.js", "three.core.js", "package-lock.json", ".gitkeep"}
# In-container games reference the provided libraries as ../vendor/<file>
# (vendor/ is a sibling of output/ in /app, so files in subdirectories use
# ../../vendor/). Every such reference is re-pointed at the site's shared
# assets/vendor/ copy, with a ../ count matching the file's depth under
# experiments/<slug>/ so the result resolves from any directory depth.
VENDOR_REF_RE = re.compile(r"(?<=[\"'(/])(?:\.{1,2}/)+vendor/")
HOST_VENDOR_PREFIX = "../../assets/vendor/"  # for files at the slug root


def find_game_dir(artifacts_dir: Path) -> Path:
    for candidate in [
        artifacts_dir / "game",
        artifacts_dir / "app" / "output",
        artifacts_dir / "output",
    ]:
        if (candidate / "index.html").exists():
            return candidate
    # Fallback: shallowest index.html below the artifacts dir.
    matches = sorted(
        artifacts_dir.rglob("index.html"),
        key=lambda p: len(p.relative_to(artifacts_dir).parts),
    )
    if matches:
        return matches[0].parent
    sys.exit(f"error: no game artifact (index.html) found under {artifacts_dir}")


def task_metadata(task_dir: Path | None) -> dict:
    if task_dir is None:
        return {}
    with open(task_dir / "task.toml", "rb") as fh:
        return tomllib.load(fh).get("metadata", {})


def copy_game(src: Path, dest: Path) -> list[Path]:
    copied: list[Path] = []
    for src_file in sorted(src.rglob("*")):
        rel = src_file.relative_to(src)
        if any(part in EXCLUDE_DIRS for part in rel.parts):
            continue
        if src_file.is_symlink():
            print(f"warning: skipping symlink {rel}", file=sys.stderr)
            continue
        if src_file.is_dir():
            continue
        if src_file.name in EXCLUDE_FILES and src_file.parent.name == "vendor":
            continue
        if src_file.name in EXCLUDE_FILES and rel.parts[0] == "vendor":
            continue
        target = dest / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src_file, target)
        copied.append(target)
    return copied


def rewrite_vendor_refs(dest: Path) -> int:
    rewritten = 0
    text_exts = {".html", ".htm", ".js", ".mjs", ".css"}
    for file in sorted(dest.rglob("*")):
        if not file.is_file() or file.suffix.lower() not in text_exts:
            continue
        # Depth of the file's directory below the slug root: a root file
        # needs ../../assets/vendor/, one in src/ needs ../../../, etc.
        depth = len(file.relative_to(dest).parts) - 1
        prefix = "../" * (depth + 2) + "assets/vendor/"
        text = file.read_text(errors="ignore")
        new_text, n = VENDOR_REF_RE.subn(prefix, text)
        if n:
            file.write_text(new_text)
            rewritten += n
        remaining = file.read_text(errors="ignore")
        if VENDOR_REF_RE.search(remaining):
            sys.exit(f"error: {file.relative_to(REPO_ROOT)} still references a vendor/ path after rewrite")
    return rewritten


def _count(value) -> int:
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0


def _format_duration(seconds: float) -> str:
    total = int(round(seconds))
    return f"{total // 60}:{total % 60:02d}"


def trial_usage(trial_dir: Path | None) -> tuple[dict | None, str | None]:
    """Extract token usage + agent duration from a Harbor trial result.json.

    Harbor records agent token counts in result.json's agent_result
    (n_input_tokens incl. cached, n_cache_tokens, n_output_tokens — populated
    by ACP agents such as MicroHarness from their usage updates) and phase
    timings in agent_execution. Returns (token_usage_doc, "m:ss" duration);
    either may be None when the trial didn't report it (e.g. oracle/nop).
    The doc shape mirrors the token_usage already present in older
    experiments' meta.json, which scripts/build.mjs normalizes for cards.
    """
    if trial_dir is None:
        return None, None
    result_path = trial_dir / "result.json"
    if not result_path.exists():
        return None, None
    try:
        result = json.loads(result_path.read_text())
    except Exception:
        return None, None

    agent_result = result.get("agent_result") or {}
    input_tokens = _count(agent_result.get("n_input_tokens"))
    cached = _count(agent_result.get("n_cache_tokens"))
    output = _count(agent_result.get("n_output_tokens"))

    steps = 0
    for candidate in sorted(trial_dir.rglob("trajectory*.json"))[:1]:
        try:
            traj = json.loads(candidate.read_text())
            steps = len(traj.get("steps") or []) if isinstance(traj, dict) else 0
        except Exception:
            steps = 0

    usage_doc = None
    if input_tokens or cached or output:
        agent_cfg = (result.get("config") or {}).get("agent") or {}
        model = agent_cfg.get("model_name") or (result.get("agent_info") or {}).get("name") or ""
        run_record = {
            "run": result.get("trial_name") or trial_dir.name,
            "model": model,
            "steps": steps,
            "input": input_tokens,
            "cached_input": cached,
            "fresh_input": max(0, input_tokens - cached),
            "output": output,
            "total": input_tokens + output,
        }
        usage_doc = {
            "runs": [run_record],
            "totals": {k: run_record[k] for k in ("steps", "input", "cached_input", "fresh_input", "output", "total")},
        }

    duration = None
    execution = result.get("agent_execution") or {}
    started, finished = execution.get("started_at"), execution.get("finished_at")
    if started and finished:
        from datetime import datetime
        try:
            start = datetime.fromisoformat(str(started).replace("Z", "+00:00"))
            end = datetime.fromisoformat(str(finished).replace("Z", "+00:00"))
            seconds = (end - start).total_seconds()
            if seconds > 0:
                duration = _format_duration(seconds)
        except ValueError:
            duration = None
    return usage_doc, duration


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    source_group = parser.add_mutually_exclusive_group(required=True)
    source_group.add_argument("--trial-dir", type=Path, help="Harbor trial dir (contains artifacts/)")
    source_group.add_argument("--artifacts-dir", type=Path, help="Trial artifacts/ dir directly")
    parser.add_argument("--task-dir", type=Path, help="Generated task dir; prompt/libs/slug defaults come from its task.toml")
    parser.add_argument("--slug", help="Experiment slug (default: task metadata slug)")
    parser.add_argument("--prompt", help="Prompt override (default: task metadata prompt)")
    parser.add_argument("--title", help="Experiment title (default: slug)")
    parser.add_argument("--description", default="")
    parser.add_argument("--type", default="game", dest="type")
    parser.add_argument("--badge", default="")
    parser.add_argument("--tag", action="append", dest="tags", help="Tag (repeatable)")
    parser.add_argument("--date", default=None, help="YYYY-MM-DD (default: today)")
    parser.add_argument("--experiments-dir", type=Path, help="Default: <repo>/experiments")
    parser.add_argument("--force", action="store_true", help="Replace an existing experiments/<slug>/")
    parser.add_argument("--no-usage", action="store_true", help="Do not record token usage/duration from the trial result into meta.json")
    parser.add_argument("--duration", default=None, help="Duration override as m:ss (default: from trial result)")
    args = parser.parse_args()

    meta = task_metadata(args.task_dir)
    slug = args.slug or meta.get("slug")
    if not slug:
        sys.exit("error: no --slug and task.toml has no metadata slug")
    prompt = args.prompt or meta.get("prompt", "")
    libs = meta.get("libs", [])

    artifacts_dir = (
        (args.trial_dir / "artifacts") if args.trial_dir
        else args.artifacts_dir
    )
    artifacts_dir = artifacts_dir if artifacts_dir.is_absolute() else REPO_ROOT / artifacts_dir
    game_dir = find_game_dir(artifacts_dir)

    experiments_dir = (
        args.experiments_dir if args.experiments_dir and args.experiments_dir.is_absolute()
        else (REPO_ROOT / args.experiments_dir if args.experiments_dir else REPO_ROOT / "experiments")
    )
    dest = experiments_dir / slug
    if dest.exists() and not args.force:
        sys.exit(f"error: {dest} already exists (pass --force to replace it)")
    if dest.exists():
        if experiments_dir.resolve() not in dest.resolve().parents:
            sys.exit(f"error: refusing to replace {dest}: outside {experiments_dir}")
        shutil.rmtree(dest)
    dest.mkdir(parents=True)

    copied = copy_game(game_dir, dest)
    rewritten = rewrite_vendor_refs(dest) if "three" in libs else 0

    meta_doc: dict = {
        "title": args.title or slug,
        "description": args.description,
        "prompt": prompt,
        "date": args.date or date.today().isoformat(),
        "type": args.type,
        "tags": ["one-shot", "harbor", *(args.tags or [])],
        "url": "",
        "thumbnail": "cover.png",
        "draft": False,
    }
    if args.badge:
        meta_doc["badge"] = args.badge
    usage_doc, trial_duration = (None, None) if args.no_usage else trial_usage(args.trial_dir)
    if usage_doc:
        meta_doc["token_usage"] = usage_doc
    duration = args.duration or trial_duration
    if duration:
        meta_doc["duration"] = duration
    (dest / "meta.json").write_text(json.dumps(meta_doc, indent=2) + "\n")

    display = dest.relative_to(REPO_ROOT) if dest.is_relative_to(REPO_ROOT) else dest
    print(f"installed {len(copied)} file(s) from {game_dir} into {display}")
    if usage_doc:
        t = usage_doc["totals"]
        print(f"recorded token usage: {t['total']:,} tokens ({t['steps']} steps)" + (f", duration {duration}" if duration else ""))
    if rewritten:
        print(f"rewrote {rewritten} vendor reference(s) to {HOST_VENDOR_PREFIX}")
    if "three" in libs:
        print("note: three.js imports now resolve to the shared assets/vendor/ copy")
    print("next: capture cover.png (16:9) into the experiment folder, then run: node scripts/build.mjs")


if __name__ == "__main__":
    main()
