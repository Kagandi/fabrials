#!/usr/bin/env python3
"""Run one experiment end to end, keeping the result in experiments/.

This is the default path for new experiments:

  1. generate a fresh isolated Harbor task (harbor/make_task.py),
  2. run it with the default MicroHarness config (harbor/job.yaml:
     ACP agent, muse-ember-1.1 via Vercel AI Gateway),
  3. install the passing trial's artifact into experiments/<slug>/ —
     outside Harbor, where the site build serves it like every other
     experiment — and verify the installed game resolves outside the
     container (scripts/build.mjs reports no missing files for it).

A trial that fails verification is NOT installed (its artifacts stay in
jobs/ for inspection) unless --install-anyway is given.

Examples:
  python3 harbor/run_experiment.py --slug muse-ember-dino-3d \\
      --prompt-from experiments/qwen4-35b-dino-splash/meta.json \\
      --title "Dino Dash 3D" --tag three.js
  python3 harbor/run_experiment.py --slug word-game --lib none \\
      --prompt "i'm on a plane with no wifi and bored. can you build me a word game?"
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

HARBOR_DIR = Path(__file__).resolve().parent
REPO_ROOT = HARBOR_DIR.parent
DEFAULT_GATEWAY_MODEL = "meta/muse-ember-1.1"


def load_microharness_key(env: dict[str, str]) -> None:
    """Fill AI_GATEWAY_API_KEY from ~/.microharness/auth.json if unset.

    The key is passed to Harbor only through the subprocess environment
    (harbor/job.yaml resolves ${AI_GATEWAY_API_KEY} into the container);
    it is never printed or written to the repo.
    """
    if env.get("AI_GATEWAY_API_KEY"):
        return
    auth_path = Path.home() / ".microharness" / "auth.json"
    if not auth_path.exists():
        return
    try:
        vercel = json.loads(auth_path.read_text()).get("vercel") or {}
        key = vercel.get("key") if isinstance(vercel, dict) else None
    except Exception:
        return
    if key:
        env["AI_GATEWAY_API_KEY"] = key


def newest_job_result(since: float, jobs_dir: Path) -> Path | None:
    candidates = [
        p for p in jobs_dir.glob("*/result.json")
        if p.stat().st_mtime >= since - 5
    ]
    if not candidates:
        return None
    return max(candidates, key=lambda p: p.stat().st_mtime)


def passing_trial(job_dir: Path) -> Path | None:
    """Trial dir whose verifier reward is 1 and which has a game artifact."""
    for trial in sorted(p for p in job_dir.iterdir() if p.is_dir()):
        reward_file = trial / "verifier" / "reward.txt"
        game = trial / "artifacts" / "game" / "index.html"
        if reward_file.exists() and reward_file.read_text().strip() == "1" and game.exists():
            return trial
    return None


def any_trial(job_dir: Path) -> Path | None:
    for trial in sorted(p for p in job_dir.iterdir() if p.is_dir()):
        if (trial / "artifacts" / "game" / "index.html").exists():
            return trial
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--slug", required=True, help="Experiment slug, e.g. muse-ember-dino-3d")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--prompt", help="Verbatim build prompt")
    group.add_argument("--prompt-from", type=Path, help="Existing experiment meta.json to take the prompt from")
    parser.add_argument("--lib", action="append", dest="libs", metavar="NAME", help="Provided library ('three' default, or 'none'); forwarded to make_task.py")
    parser.add_argument("--allow-host", action="append", dest="allow_hosts", metavar="HOST", help="Extra agent egress host (repeatable)")
    parser.add_argument("--model", help="Harbor/ACP model alias (default muse-ember-1.1 from job.yaml)")
    parser.add_argument("--gateway-model", help=f"MicroHarness --model value (default {DEFAULT_GATEWAY_MODEL} from job.yaml)")
    parser.add_argument("--title", help="Experiment title for meta.json (default: slug)")
    parser.add_argument("--description", default="")
    parser.add_argument("--type", default="game", dest="type")
    parser.add_argument("--tag", action="append", dest="tags", help="Tag (repeatable)")
    parser.add_argument("--force", action="store_true", help="Regenerate the task and replace an existing experiments/<slug>/")
    parser.add_argument("--install-anyway", action="store_true", help="Install even if the verifier reward is 0")
    parser.add_argument("--skip-harbor", action="store_true", help="Skip step 2; install the latest existing trial for this slug's task (debugging)")
    parser.add_argument("--dry-run", action="store_true", help="Print the commands that would run, then exit")
    args = parser.parse_args()

    py = sys.executable
    task_dir = HARBOR_DIR / "runs" / args.slug
    job_config = HARBOR_DIR / "job.yaml"

    make_cmd = [
        py, str(HARBOR_DIR / "make_task.py"),
        "--slug", args.slug,
        "--out", str(task_dir),
    ]
    if args.prompt:
        make_cmd += ["--prompt", args.prompt]
    else:
        make_cmd += ["--prompt-from", str(args.prompt_from)]
    for lib in args.libs or []:
        make_cmd += ["--lib", lib]
    for host in args.allow_hosts or []:
        make_cmd += ["--allow-host", host]
    if args.force:
        make_cmd.append("--force")

    effective_job_config = job_config
    if args.gateway_model:
        # MicroHarness takes its gateway model id from the registry-entry
        # args in job.yaml; write a per-run copy with the override applied.
        text = job_config.read_text()
        if DEFAULT_GATEWAY_MODEL not in text:
            sys.exit(f"error: {DEFAULT_GATEWAY_MODEL} not found in {job_config}; cannot apply --gateway-model")
        effective_job_config = task_dir / "job.yaml"
        make_cmd.append("--force")  # task dir is (re)created below; config written after

    harbor_cmd = ["harbor", "run", "-c", str(effective_job_config), "--path", str(task_dir), "-y"]
    if args.model:
        harbor_cmd += ["--model", args.model]

    install_cmd = [
        py, str(HARBOR_DIR / "install_artifact.py"),
        "--task-dir", str(task_dir),
        "--slug", args.slug,
        "--title", args.title or args.slug,
        "--description", args.description,
        "--type", args.type,
    ]
    for tag in args.tags or [
        t for t in (["three.js"] if not args.libs or "three" in args.libs else [])
    ]:
        install_cmd += ["--tag", tag]
    install_cmd += ["--tag", "microharness"]
    if args.force:
        install_cmd.append("--force")

    if args.dry_run:
        print("[dry-run] " + " ".join(make_cmd))
        if not args.skip_harbor:
            print("[dry-run] " + " ".join(harbor_cmd))
        print("[dry-run] " + " ".join(install_cmd) + "  # --trial-dir jobs/<job>/<trial> (auto-detected)")
        print(f"[dry-run] result kept in: experiments/{args.slug}/ (accessible outside Harbor)")
        return

    import time
    started = time.time()

    print("== 1/3 generating isolated task ==")
    subprocess.run(make_cmd, cwd=REPO_ROOT, check=True)

    if args.gateway_model:
        effective_job_config.write_text(
            job_config.read_text().replace(DEFAULT_GATEWAY_MODEL, args.gateway_model)
        )

    job_dir: Path | None = None
    if not args.skip_harbor:
        print("== 2/3 running Harbor trial (MicroHarness default) ==")
        env = dict(os.environ)
        load_microharness_key(env)
        subprocess.run(harbor_cmd, cwd=REPO_ROOT, env=env, check=False)
        result = newest_job_result(started, REPO_ROOT / "jobs")
        if result is None:
            sys.exit("error: no new Harbor job result found under jobs/ (see output above)")
        job_dir = result.parent
    else:
        jobs = sorted(
            (REPO_ROOT / "jobs").glob("*/" + args.slug + "__*"), key=lambda p: p.stat().st_mtime
        )
        if not jobs:
            sys.exit(f"error: --skip-harbor but no jobs/*/{args.slug}__* trial found")
        job_dir = jobs[-1].parent

    print("== 3/3 installing result into experiments/ ==")
    trial = passing_trial(job_dir) if job_dir else None
    if trial is None and not args.install_anyway:
        sys.exit(
            f"error: no passing trial in {job_dir}; result NOT installed into experiments/. "
            "Inspect jobs/ or rerun with --install-anyway."
        )
    if trial is None:
        trial = any_trial(job_dir) if job_dir else None
    if trial is None:
        sys.exit(f"error: no game artifact in any trial under {job_dir}")

    subprocess.run(install_cmd + ["--trial-dir", str(trial)], cwd=REPO_ROOT, check=True)

    dest = REPO_ROOT / "experiments" / args.slug
    build = subprocess.run(
        ["node", "scripts/build.mjs"], cwd=REPO_ROOT, capture_output=True, text=True
    )
    warnings = (build.stdout + build.stderr).splitlines()
    # Exclude the missing-thumbnail warning: cover.png is captured after
    # install (see harbor/README.md step 4), so it must not fail the run.
    bad = [
        w for w in warnings
        if args.slug in w and "missing" in w.lower() and "thumbnail" not in w.lower()
    ]
    if bad:
        sys.exit(f"error: installed game does not resolve outside Harbor:\n" + "\n".join(bad))
    print(f"kept outside Harbor: experiments/{args.slug}/ (entrypoint: experiments/{args.slug}/index.html)")
    print("preview: python3 -m http.server 8000  # then open http://localhost:8000/")


if __name__ == "__main__":
    main()
