#!/usr/bin/env python3
"""Generate one isolated Harbor task for a single experiment run.

Stamps harbor/template-task/ into harbor/runs/<slug>/ with the given prompt
and the exact set of provided libraries, and nothing else. The generated
task's environment/ contains only the starter output and the pinned vendor
files copied from assets/vendor/ -- no repo checkout, no other experiments,
no tests. Regenerating with --force deletes the previous generated dir
(guarded by a marker file) so every run starts pristine.

Examples:
  python3 harbor/make_task.py --slug qwen-dino-3d --lib three \\
      --prompt-from experiments/qwen4-35b-dino-splash/meta.json
  python3 harbor/make_task.py --slug my-word-game --lib none \\
      --prompt "i'm on a plane with no wifi and bored. can you build me a word game?"

Then run it (see harbor/README.md):
  harbor run --path harbor/runs/<slug> --agent <agent> --model <model>
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
TEMPLATE_DIR = Path(__file__).resolve().parent / "template-task"
RUNS_DIR = Path(__file__).resolve().parent / "runs"
MARKER = ".fabrials-harbor-task"
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")

# Provided libraries, keyed by the --lib name agents/hosts use. "files" are
# copied verbatim (byte-for-byte) from source_dir in this repo; nothing else
# from the repo enters the task. Keep this list explicit: it *is* the input
# side of the isolation boundary.
LIBRARIES = {
    "three": {
        "files": ["three.module.js", "three.core.js"],
        "source_dir": REPO_ROOT / "assets" / "vendor",
        "version": "r187 (0.187.0)",
        "import_name": "three",
        "import_path": "../vendor/three.module.js",
    },
}

# Hosts the agent phase may reach under the task's egress allowlist: what
# agent CLIs need to install themselves and to call their model provider.
# Deliberately excludes github.com and general web access, which would let a
# run fetch a previous experiment's solution. Add hosts per run with
# --allow-host, knowing that reopens exactly that hole.
DEFAULT_ALLOWED_HOSTS = [
    "registry.npmjs.org",
    "registry.yarnpkg.com",
    "pypi.org",
    "files.pythonhosted.org",
    "api.anthropic.com",
    "api.openai.com",
    "dashscope.aliyuncs.com",
    "*.aliyuncs.com",
    "*.googleapis.com",
    "storage.googleapis.com",
    # MicroHarness (default agent, provider vercel) + ACP agent setup apt-get.
    # Deliberately absent: github.com / astral.sh — uv, the ACP runner venv,
    # and microharness itself are pre-baked into the image at build time.
    "ai-gateway.vercel.sh",
    "deb.debian.org",
]


# Pre-baked at image build time (build network is unrestricted) so the agent
# phase — allowlisted, no github.com/astral.sh — never downloads the agent or
# Harbor's ACP runner. Paths must match harbor's acp agent constants
# (_UV_INSTALL_DIR=/opt/harbor-acp-tools, _RUNNER_VENV_PATH=/opt/harbor-acp-venv,
# _PYTHON_INSTALL_DIR=/opt/harbor-acp-python, Python 3.12); if Harbor moves
# them, its setup re-provisions over the network and needs those hosts allowed.
# agent-client-protocol is PINNED: harbor 0.28's acp_runner.py imports
# `text_block` (and other pre-1.0 names) from `acp`, which agent-client-
# protocol >= 1.0.0 removed — an unpinned install now breaks every ACP trial
# with ImportError before the agent starts. 0.12.1 is the last compatible
# release; bump it only together with a harbor upgrade that drops those imports.
MICROHARNESS_BLOCK = """\
# --- MicroHarness default agent (harbor/job.yaml), pre-provisioned ---
COPY --from=ghcr.io/astral-sh/uv:0.9.7 /uv /opt/harbor-acp-tools/uv
RUN chmod +x /opt/harbor-acp-tools/uv \
 && UV_PYTHON_INSTALL_DIR=/opt/harbor-acp-python /opt/harbor-acp-tools/uv python install 3.12 \
 && UV_PYTHON_INSTALL_DIR=/opt/harbor-acp-python /opt/harbor-acp-tools/uv venv --python 3.12 /opt/harbor-acp-venv \
 && /opt/harbor-acp-tools/uv pip install --python /opt/harbor-acp-venv/bin/python agent-client-protocol==0.12.1 \
 && /opt/harbor-acp-tools/uv tool install microharness==0.10.0
ENV PATH="/root/.local/bin:${PATH}" """


def toml_string(value: str) -> str:
    """JSON string syntax is valid TOML basic-string syntax for our inputs."""
    return json.dumps(value, ensure_ascii=False)


def toml_string_list(values: list[str]) -> str:
    return "[" + ", ".join(toml_string(v) for v in values) + "]"


def render(text: str, replacements: dict[str, str], source: Path) -> str:
    for token, value in replacements.items():
        text = text.replace(token, value)
    leftover = re.findall(r"@@[A-Z_]+@@", text)
    if leftover:
        sys.exit(f"error: unrendered placeholders {leftover} in {source}")
    return text


def starter_script(libs: list[str]) -> str:
    if "three" in libs:
        return (
            "// Starter: replace this with the game. `three` is provided at\n"
            '// ../vendor/three.module.js via the import map above.\n'
            'import * as THREE from "three";\n\n'
            "const canvas = document.getElementById(\"game\");\n"
            "const renderer = new THREE.WebGLRenderer({ canvas });\n"
            "const scene = new THREE.Scene();\n"
            "const camera = new THREE.PerspectiveCamera(60, 960 / 540, 0.1, 100);\n"
            "camera.position.set(0, 2, 6);\n"
            "camera.lookAt(0, 0, 0);\n"
            "scene.add(new THREE.AmbientLight(0xffffff, 0.8));\n"
            "const box = new THREE.Mesh(\n"
            "  new THREE.BoxGeometry(1, 1, 1),\n"
            "  new THREE.MeshStandardMaterial({ color: 0xa78bfa }),\n"
            ");\n"
            "scene.add(box);\n"
            "renderer.setAnimationLoop(() => {\n"
            "  box.rotation.y += 0.01;\n"
            "  renderer.render(scene, camera);\n"
            "});\n"
        )
    return (
        "// Starter: replace this with the game (canvas 2D, no libraries).\n"
        'const canvas = document.getElementById("game");\n'
        'const ctx = canvas.getContext("2d");\n'
        "ctx.fillStyle = \"#a78bfa\";\n"
        "ctx.fillRect(430, 220, 100, 100);\n"
    )


def importmap_block(libs: list[str]) -> str:
    if "three" not in libs:
        return ""
    lib = LIBRARIES["three"]
    return (
        '<script type="importmap">\n'
        f'{{ "imports": {{ "{lib["import_name"]}": "{lib["import_path"]}" }} }}\n'
        "</script>\n"
    )


def import_rules(libs: list[str]) -> str:
    if "three" in libs:
        return (
            "- Import three.js exactly as "
            '`import * as THREE from "three"` with the starter import map '
            "(`../vendor/three.module.js`, i.e. the sibling of `output/`). "
            "Those bytes are pinned; do not fetch a different version, "
            "and do not inline a copy into `output/`."
        )
    return (
        "- No libraries are provided for this task. Use platform APIs "
        "(canvas, WebGL, DOM) directly; do not fetch library code."
    )


def libs_section(libs: list[str]) -> str:
    if not libs:
        return "No libraries are provided for this task. Use platform APIs only."
    parts = []
    for name in libs:
        lib = LIBRARIES[name]
        files = "\n".join(f"  {f}" for f in lib["files"])
        parts.append(
            f"- `{name}` {lib['version']} in `vendor/`:\n{files}\n"
            f'  Import it as `import * as THREE from "{lib["import_name"]}"` '
            f"using the import map in `output/index.html` "
            f'(`"{lib["import_path"]}"`).'
        )
    return "\n".join(parts)


def vendor_tree(libs: list[str]) -> str:
    if not libs:
        return ""
    lines = ["vendor/          provided libraries (read-only inputs)"]
    for name in libs:
        for f in LIBRARIES[name]["files"]:
            lines.append(f"  {f}")
    return "\n".join(lines)


def vendor_note(libs: list[str]) -> str:
    if not libs:
        return "no vendor libraries for this task"
    names = ", ".join(
        f"{n} {LIBRARIES[n]['version']} ({', '.join(LIBRARIES[n]['files'])})" for n in libs
    )
    return f"pinned {names}, copied from the repo's assets/vendor/"


def resolve_libs(names: list[str] | None) -> list[str]:
    if names is None:
        return ["three"]
    if names == ["none"]:
        return []
    unknown = [n for n in names if n not in LIBRARIES]
    if unknown:
        sys.exit(f"error: unknown --lib {unknown}; known: {sorted(LIBRARIES)} plus 'none'")
    return names


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--slug", required=True, help="Experiment slug, e.g. qwen-dino-3d")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--prompt", help="The verbatim build prompt for the agent")
    group.add_argument(
        "--prompt-from",
        type=Path,
        help="meta.json of an existing experiment; its prompt field is reused (read host-side only, never copied into the task)",
    )
    parser.add_argument(
        "--lib",
        action="append",
        dest="libs",
        metavar="NAME",
        help="Provided library: 'three' (default) or 'none'. Repeatable.",
    )
    parser.add_argument(
        "--allow-host",
        action="append",
        dest="allow_hosts",
        metavar="HOST",
        help="Extra egress host for the agent phase (repeatable). Default list: "
        + ", ".join(DEFAULT_ALLOWED_HOSTS),
    )
    parser.add_argument("--timeout", type=int, default=1800, help="Agent timeout in seconds (default 1800)")
    parser.add_argument("--out", type=Path, help="Task output dir (default: harbor/runs/<slug>)")
    parser.add_argument(
        "--no-microharness",
        action="store_true",
        help="Do not pre-bake MicroHarness + the Harbor ACP runner into the image (use for oracle/nop/other agents)",
    )
    parser.add_argument("--force", action="store_true", help="Replace an existing generated task dir")
    args = parser.parse_args()

    if not SLUG_RE.match(args.slug):
        sys.exit("error: --slug must match ^[a-z0-9][a-z0-9-]*$")

    if args.prompt_from:
        meta_path = args.prompt_from if args.prompt_from.is_absolute() else REPO_ROOT / args.prompt_from
        try:
            prompt = json.loads(meta_path.read_text())["prompt"]
        except Exception as error:
            sys.exit(f"error: cannot read prompt from {meta_path}: {error}")
    else:
        prompt = args.prompt

    libs = resolve_libs(args.libs)
    allowed_hosts = list(dict.fromkeys([*DEFAULT_ALLOWED_HOSTS, *(args.allow_hosts or [])]))
    out = args.out or (RUNS_DIR / args.slug)
    out = out if out.is_absolute() else (REPO_ROOT / out)

    if out.exists():
        if not args.force:
            sys.exit(f"error: {out} already exists (pass --force to regenerate it pristine)")
        if not (out / MARKER).exists():
            sys.exit(f"error: refusing to delete {out}: no {MARKER} marker (not a generated task)")
        shutil.rmtree(out)

    replacements = {
        "@@SLUG@@": args.slug,
        "@@PROMPT@@": prompt,
        "@@SLUG_TOML@@": toml_string(args.slug),
        "@@PROMPT_TOML@@": toml_string(prompt),
        "@@LIBS@@": toml_string_list(libs),
        "@@ALLOWED_HOSTS@@": toml_string_list(allowed_hosts),
        "@@TIMEOUT@@": str(float(args.timeout)),
        "@@IMPORTMAP@@": importmap_block(libs),
        "@@STARTER_SCRIPT@@": starter_script(libs),
        "@@IMPORT_RULES@@": import_rules(libs),
        "@@LIBS_SECTION@@": libs_section(libs),
        "@@VENDOR_TREE@@": vendor_tree(libs),
        "@@VENDOR_NOTE@@": vendor_note(libs),
        "@@MICROHARNESS_BLOCK@@": "" if args.no_microharness else MICROHARNESS_BLOCK,
    }

    shutil.copytree(TEMPLATE_DIR, out)
    for tmpl in sorted(out.rglob("*.tmpl")):
        rendered = render(tmpl.read_text(), replacements, tmpl)
        tmpl.with_suffix("").write_text(rendered)
        tmpl.unlink()

    vendor_dir = out / "environment" / "app" / "vendor"
    if libs:
        vendor_dir.mkdir(parents=True, exist_ok=True)
        for name in libs:
            lib = LIBRARIES[name]
            for filename in lib["files"]:
                src = lib["source_dir"] / filename
                if not src.exists():
                    sys.exit(f"error: provided library file missing: {src}")
                shutil.copyfile(src, vendor_dir / filename)

    for script in [out / "tests" / "test.sh", out / "solution" / "solve.sh"]:
        script.chmod(0o755)
    (out / MARKER).write_text("generated by harbor/make_task.py; safe to regenerate\n")

    print(f"generated isolated Harbor task: {out}")
    print(f"  prompt: {prompt!r}")
    print(f"  provided libraries: {libs or 'none'}")
    print(f"  agent egress allowlist: {allowed_hosts}")
    print("run it with e.g.:")
    shown_path = out.relative_to(REPO_ROOT) if out.is_relative_to(REPO_ROOT) else out
    print(f"  harbor run -c harbor/job.yaml --path {shown_path}   # MicroHarness default")
    print(f"  # or the full pipeline (generate -> run -> install into experiments/):")
    print(f"  python3 harbor/run_experiment.py --slug {args.slug} ...")


if __name__ == "__main__":
    main()
