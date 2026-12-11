# Isolated experiment runs with Harbor

New experiments are generated inside a [Harbor](https://github.com/laude-institute/harbor)
task: a throwaway container that contains **only the prompt and the libraries
the run is allowed to use**. The agent's output is collected from the
container as an artifact and promoted into `experiments/<slug>/` on the host.
Nothing else crosses the boundary in either direction.

## Why

Before this, experiments were generated directly in a repo worktree. That
leaks in both directions:

- the agent could read every previous experiment — and several prompts repeat
  verbatim across models (`chrome dino`, `car sim`, `flight sim`), so a later
  run could copy an earlier model's solution instead of answering the prompt;
- the agent could modify the site build, other experiments, or shared assets;
- inputs were inconsistent: some games imported the vendored three.js, some
  bundled it, some expected `npm install`, some shipped a server.

## The isolation model

```
host (this repo)                                   container (one per run)
----------------                                   -----------------------
experiments/*/meta.json                  prompt ──▶ instruction.md + /app
assets/vendor/three.*.js (pinned r187) ──vendor──▶ /app/vendor/
                                                   /app/starter.html
                                                   /app/output/  (empty)

agent builds in /app/output/  ──artifact──▶  jobs/<job>/<trial>/artifacts/game/
verifier (fresh container, tests/ mounted
  only now, no network) checks the output ──▶ reward 0/1
host installer copies artifacts/game/ ──▶ experiments/<slug>/ (+ meta.json),
  rewriting ../vendor/ imports to ../../assets/vendor/
```

Guarantees, and where each is enforced:

| Boundary | Mechanism |
|---|---|
| Agent sees no other experiment, repo file, git history, or host path | The environment image is built solely from `environment/app/` (README, starter, empty `output/`, `vendor/`). There is no repo checkout in the image. |
| Agent cannot fetch a sibling solution | `[agent] network_mode = "allowlist"` in `task.toml`: only package registries and model-provider hosts. `github.com` and general web access are excluded so the published site/repo cannot be used as a lookup. |
| Tests/solution cannot leak to the agent | `tests/` and `solution/` are Harbor-side only; tests mount into the *verifier's* fresh container after the agent phase, and the verifier has `network_mode = "no-network"`. |
| Output is exactly the game, nothing else | Only `/app/output` is collected (declared `artifacts` in `task.toml`). The verifier rejects external references, missing local files, copied vendor libraries, `node_modules`/lockfiles, declared dependencies, and the unmodified starter. |
| Host repo cannot be damaged by a run | The installer is the only path in. It refuses to overwrite an existing `experiments/<slug>/` without `--force`, never copies `vendor/three.*` or `node_modules`, and re-points vendor imports at the shared `assets/vendor/` used by all existing experiments. |
| Every run starts pristine | `make_task.py` regenerates the task from `template-task/` (refusing to delete directories it didn't generate) and copies the pinned vendor bytes fresh from `assets/vendor/`. |

Honest limits: the allowlist still permits package registries, so a run could
in principle pull a three.js-like package from npm instead of using the
provided copy — the verifier rejects dependency trees in the output, but
treat registry access as a (monitored) necessity for agent CLIs, not a
perfect seal. And no sandbox can remove what a model already memorized;
isolation here means *this repo's* experiments and files cannot leak in.

## Workflow

1. Generate a fresh task for the run (prompt verbatim, libraries explicit):

   ```sh
   # reuse an existing experiment's prompt (read host-side; not copied in):
   python3 harbor/make_task.py --slug qwen-dino-3d --lib three \
       --prompt-from experiments/qwen4-35b-dino-splash/meta.json

   # or inline, no libraries:
   python3 harbor/make_task.py --slug word-game --lib none \
       --prompt "i'm on a plane with no wifi and bored. can you build me a word game?"
   ```

   The generated task lands in `harbor/runs/<slug>/` (gitignored, ~2 MB of
   vendored three.js). `--allow-host <host>` extends the agent allowlist when
   a specific agent needs it; `--force` regenerates pristine.

2. Run it. The default config is **MicroHarness** (`harbor/job.yaml`: Harbor's
   `acp` agent launching MicroHarness, model `muse-ember-1.1` via Vercel AI
   Gateway — the same model map as `~/.microharness/config.json`). The task
   is the fairness boundary: same prompt + same inputs, only the agent/model
   varies between runs.

   ```sh
   harbor run -c harbor/job.yaml --path harbor/runs/<slug>
   # any other agent/model still works by overriding:
   harbor run --path harbor/runs/<slug> --agent <agent> --model <model>
   ```

   MicroHarness and Harbor's ACP runner are pre-baked into the image at
   build time (`make_task.py`, `--no-microharness` to skip), so the agent
   phase needs no github.com/astral.sh egress — only the model gateway
   (`ai-gateway.vercel.sh`) and Debian apt hosts joins the allowlist. The
   API key comes from `${AI_GATEWAY_API_KEY}`; `run_experiment.py` fills it
   from `~/.microharness/auth.json` when unset.

   **Everything-in-one default path** — generate, run, and keep the result
   in `experiments/` (accessible outside Harbor, served by the site build):

   ```sh
   python3 harbor/run_experiment.py --slug muse-ember-dino-3d \
       --prompt-from experiments/qwen4-35b-dino-splash/meta.json \
       --title "Dino Dash 3D" --tag three.js
   ```

   A trial that fails verification is not installed; it stays in `jobs/`
   unless `--install-anyway`. After installing, the wrapper runs
   `scripts/build.mjs` and fails if the installed game has missing files.

3. Install the winning trial's artifact:

   ```sh
   python3 harbor/install_artifact.py \
       --trial-dir jobs/<job>/<trial> --task-dir harbor/runs/<slug> \
       --title "Dino 3D" --tag three.js --tag qwen-4-35b
   ```

   This writes `experiments/<slug>/` (`index.html` etc. plus a `meta.json`
   carrying the *original* prompt from the task), rewriting
   `../vendor/three.module.js` → `../../assets/vendor/three.module.js`.
   It also records the trial's `token_usage` (input/cached/fresh/output
   tokens, steps, model — from the trial `result.json`'s `agent_result`)
   and `duration` (agent wall-clock, `m:ss`) into `meta.json`, which is
   what the usage bars and duration on the site cards render
   (`--no-usage` / `--duration` override). Trials whose agent reported no
   token counts (oracle/nop) simply omit both fields.

4. Capture a 16:9 `cover.png` into the experiment folder, then
   `node scripts/build.mjs` as with any other experiment.

## The output contract (what the agent must produce)

Defined in `template-task/instruction.md.tmpl` and enforced by
`template-task/tests/verify.mjs`:

- finished game = contents of `/app/output/`, entrypoint `index.html`;
- plain static files only — no build step, server code, `node_modules`, or
  dependencies; fully offline;
- provided libraries are imported in place (`../vendor/...` in-container);
  the host re-points them, so they must not be copied into `output/`;
- every local reference must resolve inside `output/` or to `../vendor/`.

## Files

```
harbor/
  job.yaml              default job config: MicroHarness (ACP) + muse-ember-1.1
  run_experiment.py     default end-to-end path: generate -> run -> install into experiments/
  make_task.py          generator: template + prompt + libraries -> harbor/runs/<slug>/
  install_artifact.py   host-side promotion of a trial artifact into experiments/
  template-task/        the canonical task template (Dockerfile, contract, verifier, oracle)
  test_pipeline.py      host-side tests: generation, verifier, installer
  runs/                 generated tasks (gitignored)
```

## Verifying the pipeline itself

```sh
python3 -m unittest harbor.test_pipeline   # generation + verifier + installer, no Docker
harbor lint harbor/runs/<slug>             # static task checks (clean)

# oracle = scripted solution, proves env -> artifact -> verifier end to end:
harbor run --path harbor/runs/oracle-smoke --agent oracle   # reward 1.0
harbor run --path harbor/runs/oracle-smoke --agent nop      # reward 0.0 (negative control)

# default MicroHarness config, agent install only (no model call):
harbor run -c harbor/job.yaml --path harbor/runs/<slug> --install-only
```

Requires `harbor` (developed against 0.28.0) and Docker for real runs.

## Notes on the template choices

- **One task per run, generated fresh** rather than a committed dataset:
  prompts repeat across models, and the comparison being made here is
  model-vs-model on identical inputs. Generating per run also guarantees no
  previous run's container state or edited task files carry over.
- **Verifier runs `separate`** in a fresh copy of the image with only the
  collected artifact re-materialized at `/app/output` — the agent's mutated
  filesystem (e.g. a tampered `/app/vendor`) cannot influence grading.
- **three.js is copied from `assets/vendor/` at generation time** (pinned
  r187, byte-for-byte) rather than fetched, so the input side is identical
  to what the deployed site serves.
