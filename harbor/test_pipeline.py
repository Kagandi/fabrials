#!/usr/bin/env python3
"""End-to-end checks for the Harbor isolation pipeline, without Harbor/Docker.

Covers the host side of the boundary:
  1. make_task.py stamps a task whose environment contains only the prompt,
     the starter, and the pinned vendor files -- and no trace of any other
     experiment in the repo.
  2. verify.mjs accepts a compliant game and rejects external references,
     missing files, copied vendor libs, and dependency trees.
  3. install_artifact.py promotes a synthetic trial artifact into
     experiments/<slug>/ with vendor imports re-pointed at the shared copy,
     writes meta.json with the original prompt, and refuses to overwrite.

Run: python3 -m unittest harbor.test_pipeline  (from repo root)
     or python3 harbor/test_pipeline.py
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path

HARBOR_DIR = Path(__file__).resolve().parent
REPO_ROOT = HARBOR_DIR.parent
PROMPT = "i'm on a plane with no wifi and bored. can you build me a simple 3d version of the chrome dino game?"


def run(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, *args], cwd=REPO_ROOT, capture_output=True, text=True, check=True
    )


class MakeTaskTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.task = self.tmp / "task"

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def generate(self, *extra: str) -> Path:
        run(
            str(HARBOR_DIR / "make_task.py"),
            "--slug", "test-dino",
            "--prompt", PROMPT,
            "--out", str(self.task),
            *extra,
        )
        return self.task

    def test_three_task_contains_only_prompt_starter_and_pinned_vendor(self):
        task = self.generate()
        config = tomllib.loads((task / "task.toml").read_text())
        self.assertEqual(config["metadata"]["prompt"], PROMPT)
        self.assertEqual(config["metadata"]["libs"], ["three"])
        self.assertEqual(config["agent"]["network_mode"], "allowlist")
        self.assertNotIn("github.com", config["agent"]["allowed_hosts"])
        self.assertEqual(config["verifier"]["network_mode"], "no-network")
        self.assertEqual(config["artifacts"][0]["source"], "/app/output")

        vendor = task / "environment" / "app" / "vendor"
        for name in ("three.module.js", "three.core.js"):
            self.assertEqual(
                (vendor / name).read_bytes(),
                (REPO_ROOT / "assets" / "vendor" / name).read_bytes(),
                f"{name} must be the pinned assets/vendor copy, byte for byte",
            )

        self.assertIn(PROMPT, (task / "instruction.md").read_text())
        starter = (task / "environment" / "app" / "starter.html").read_text()
        self.assertIn("../vendor/three.module.js", starter)

    def test_task_leaks_no_other_experiment(self):
        task = self.generate()
        existing_slugs = [
            p.name for p in (REPO_ROOT / "experiments").iterdir()
            if p.is_dir() and not p.name.startswith("_")
        ]
        for path in task.rglob("*"):
            if not path.is_file() or "vendor" in path.parts:
                continue
            text = path.read_text(errors="ignore")
            for slug in existing_slugs:
                self.assertNotIn(slug, text, f"{slug} leaked into {path}")
            self.assertNotIn("inkling", text)
            self.assertNotIn("qwen", text)

    def test_no_lib_task_has_no_vendor(self):
        task = self.generate("--lib", "none")
        config = tomllib.loads((task / "task.toml").read_text())
        self.assertEqual(config["metadata"]["libs"], [])
        self.assertFalse((task / "environment" / "app" / "vendor").exists())
        self.assertNotIn("importmap", (task / "environment" / "app" / "starter.html").read_text())

    def test_regeneration_requires_marker(self):
        self.generate()
        result = subprocess.run(
            [sys.executable, str(HARBOR_DIR / "make_task.py"),
             "--slug", "test-dino", "--prompt", PROMPT, "--out", str(self.task)],
            cwd=REPO_ROOT, capture_output=True, text=True,
        )
        self.assertNotEqual(result.returncode, 0)
        # An unrelated directory at the target must never be deleted.
        other = self.tmp / "other"
        other.mkdir()
        (other / "keep.txt").write_text("mine")
        result = subprocess.run(
            [sys.executable, str(HARBOR_DIR / "make_task.py"),
             "--slug", "test-dino", "--prompt", PROMPT, "--out", str(other), "--force"],
            cwd=REPO_ROOT, capture_output=True, text=True,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((other / "keep.txt").read_text(), "mine")


class DefaultConfigTest(unittest.TestCase):
    """harbor/job.yaml defaults to MicroHarness; results land in experiments/."""

    def test_job_yaml_is_microharness_by_default(self):
        try:
            import yaml
        except ImportError:
            self.skipTest("pyyaml not available")
        config = yaml.safe_load((HARBOR_DIR / "job.yaml").read_text())
        agent = config["agents"][0]
        self.assertEqual(agent["name"], "acp")
        self.assertEqual(agent["model_name"], "muse-ember-1.1")
        entry = agent["kwargs"]["registry_entry"]
        self.assertEqual(entry["id"], "microharness")
        local = entry["distribution"]["local"]
        self.assertEqual(local["cmd"], "microharness")
        self.assertIn("--acp", local["args"])
        self.assertEqual(agent["env"]["AI_GATEWAY_API_KEY"], "${AI_GATEWAY_API_KEY}")
        self.assertIn("ai-gateway.vercel.sh", agent["extra_allowed_hosts"])

    def test_generated_image_prebakes_microharness_without_github(self):
        tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, tmp, ignore_errors=True)
        task = tmp / "task"
        run(str(HARBOR_DIR / "make_task.py"), "--slug", "mh-default",
            "--prompt", PROMPT, "--out", str(task))
        dockerfile = (task / "environment" / "Dockerfile").read_text()
        self.assertIn("uv tool install microharness==", dockerfile)
        self.assertIn("/opt/harbor-acp-venv", dockerfile)
        config = tomllib.loads((task / "task.toml").read_text())
        hosts = config["agent"]["allowed_hosts"]
        self.assertIn("ai-gateway.vercel.sh", hosts)
        self.assertIn("deb.debian.org", hosts)
        self.assertNotIn("github.com", hosts)
        self.assertNotIn("astral.sh", hosts)

        lean = tmp / "lean"
        run(str(HARBOR_DIR / "make_task.py"), "--slug", "mh-lean",
            "--prompt", PROMPT, "--out", str(lean), "--no-microharness")
        self.assertNotIn("microharness==", (lean / "environment" / "Dockerfile").read_text())

    def test_run_experiment_dry_run_targets_experiments_dir(self):
        result = subprocess.run(
            [sys.executable, str(HARBOR_DIR / "run_experiment.py"),
             "--slug", "dry-run-check", "--prompt", PROMPT, "--dry-run"],
            cwd=REPO_ROOT, capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("experiments/dry-run-check/", result.stdout)
        self.assertIn("install_artifact", result.stdout)
        self.assertIn("job.yaml", result.stdout)
        self.assertFalse((REPO_ROOT / "experiments" / "dry-run-check").exists())


class VerifyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.output = self.tmp / "output"
        self.vendor = self.tmp / "vendor"
        self.output.mkdir()
        self.vendor.mkdir()
        (self.vendor / "three.module.js").write_text("// three stub")
        self.verify = HARBOR_DIR / "template-task" / "tests" / "verify.mjs"

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def check(self) -> subprocess.CompletedProcess:
        import os
        env = {**os.environ, "FABRIALS_VENDOR_DIR": str(self.vendor)}
        node = shutil.which("node")
        if node is None:
            self.skipTest("node not on PATH")
        return subprocess.run(
            [node, str(self.verify), str(self.output), str(self.tmp / "reward.txt")],
            capture_output=True, text=True, env=env,
        )

    def write(self, name: str, text: str):
        path = self.output / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def test_compliant_game_passes(self):
        self.write("index.html", """<!doctype html><html><head>
<script type="importmap">{ "imports": { "three": "../vendor/three.module.js" } }</script>
</head><body><script type="module">
import * as THREE from "three";
import { helper } from "./game.js";
console.log(THREE, helper);
</script></body></html>""")
        self.write("game.js", "export const helper = 1;\n")
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_unmodified_starter_fails(self):
        page = "<!doctype html><html><body>starter</body></html>"
        (self.tmp / "starter.html").write_text(page)
        self.write("index.html", page)
        result = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("unmodified starter", result.stdout + result.stderr)

    def test_external_reference_fails(self):
        self.write("index.html", '<script src="https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js"></script>')
        self.assertNotEqual(self.check().returncode, 0)

    def test_missing_local_file_and_copied_vendor_fail(self):
        self.write("index.html", '<script type="module" src="./gone.js"></script>')
        self.assertNotEqual(self.check().returncode, 0)
        self.write("gone.js", "")
        self.write("three.module.js", "// copied vendor")
        result = self.check()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("copied vendor", result.stdout + result.stderr)


class InstallArtifactTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.artifacts = self.tmp / "artifacts" / "game"
        self.artifacts.mkdir(parents=True)
        (self.artifacts / "index.html").write_text("""<!doctype html><html><head>
<script type="importmap">{ "imports": { "three": "../vendor/three.module.js" } }</script>
</head><body><script type="module" src="./game.js"></script></body></html>""")
        (self.artifacts / "game.js").write_text('import * as THREE from "three";\nconsole.log(THREE);\n')
        (self.artifacts / "vendor").mkdir()
        (self.artifacts / "vendor" / "three.module.js").write_text("// must not be installed")
        self.task = self.tmp / "task"
        run(str(HARBOR_DIR / "make_task.py"), "--slug", "test-dino",
            "--prompt", PROMPT, "--out", str(self.task))
        self.experiments = self.tmp / "experiments"

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def install(self, *extra: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(HARBOR_DIR / "install_artifact.py"),
             "--artifacts-dir", str(self.tmp / "artifacts"),
             "--task-dir", str(self.task),
             "--experiments-dir", str(self.experiments),
             "--title", "Test Dino", *extra],
            cwd=REPO_ROOT, capture_output=True, text=True,
        )

    def test_install_rewrites_vendor_and_writes_meta(self):
        result = self.install()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        dest = self.experiments / "test-dino"
        html = (dest / "index.html").read_text()
        self.assertIn("../../assets/vendor/three.module.js", html)
        self.assertNotIn("../vendor/", html)
        self.assertFalse((dest / "vendor").exists())
        meta = json.loads((dest / "meta.json").read_text())
        self.assertEqual(meta["prompt"], PROMPT)
        self.assertEqual(meta["title"], "Test Dino")
        self.assertIn("harbor", meta["tags"])

    def test_install_records_token_usage_and_duration_from_trial(self):
        trial = self.tmp / "trial"
        game = trial / "artifacts" / "game"
        shutil.copytree(self.artifacts, game)
        (trial / "agent").mkdir(parents=True)
        (trial / "agent" / "trajectory.json").write_text(json.dumps({"steps": [{}, {}]}))
        (trial / "result.json").write_text(json.dumps({
            "trial_name": "test-dino__abc",
            "config": {"agent": {"model_name": "muse-ember-1.1"}},
            "agent_result": {"n_input_tokens": 1000, "n_cache_tokens": 400, "n_output_tokens": 250},
            "agent_execution": {
                "started_at": "2026-12-11T00:00:00Z",
                "finished_at": "2026-12-11T00:01:30Z",
            },
        }))
        result = subprocess.run(
            [sys.executable, str(HARBOR_DIR / "install_artifact.py"),
             "--trial-dir", str(trial), "--task-dir", str(self.task),
             "--experiments-dir", str(self.experiments), "--title", "Test Dino"],
            cwd=REPO_ROOT, capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        meta = json.loads((self.experiments / "test-dino" / "meta.json").read_text())
        totals = meta["token_usage"]["totals"]
        self.assertEqual(totals, {"steps": 2, "input": 1000, "cached_input": 400,
                                  "fresh_input": 600, "output": 250, "total": 1250})
        self.assertEqual(meta["token_usage"]["runs"][0]["model"], "muse-ember-1.1")
        self.assertEqual(meta["duration"], "1:30")

    def test_install_refuses_overwrite_without_force(self):
        self.assertEqual(self.install().returncode, 0)
        self.assertNotEqual(self.install().returncode, 0)
        self.assertEqual(self.install("--force").returncode, 0)


if __name__ == "__main__":
    unittest.main()
