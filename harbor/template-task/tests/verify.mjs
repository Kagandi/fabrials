#!/usr/bin/env node
// Verifies the collected game artifact in /app/output against the isolation
// contract: static, self-contained, no external references, no dependency
// trees, no copied vendor libraries. Local references may resolve inside the
// output dir, or to a provided library under /app/vendor/ (the host installer
// re-points those at the site's shared assets/vendor/ copy afterwards).
//
// Usage: node verify.mjs [output-dir] [reward-file]
// Defaults match the in-container layout; tests pass explicit paths.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const outputDir = path.resolve(process.argv[2] ?? "/app/output");
const rewardFile = process.argv[3] ?? "/logs/verifier/reward.txt";
// Provided libraries sit beside output/ in the container. On the host (unit
// tests) the caller can point FABRIALS_VENDOR_DIR at a staged vendor dir.
const vendorDir = path.resolve(
  process.env.FABRIALS_VENDOR_DIR ?? path.join(path.dirname(outputDir), "vendor"),
);

const failures = [];
const fail = (msg) => failures.push(msg);

const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const ALLOWED_VENDOR_FILES = new Set(["three.module.js", "three.core.js"]);
const TEXT_EXT = new Set([".html", ".htm", ".js", ".mjs", ".css", ".json", ".svg", ".txt"]);

function walk(dir, base = dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      fail(`symlink in output: ${path.relative(base, full)}`);
      continue;
    }
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".git") {
        fail(`forbidden directory in output: ${path.relative(base, full)}`);
        continue;
      }
      walk(full, base, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

const isExternal = (ref) =>
  /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(ref) && !/^data:/i.test(ref);

function collectRefs(file, source) {
  const refs = []; // { ref, kind: "attr" | "import" }
  const push = (ref, kind = "attr") => refs.push({ ref, kind });
  if (file.endsWith(".html") || file.endsWith(".htm")) {
    for (const m of source.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/g)) push(m[1]);
    for (const m of source.matchAll(/<script type="importmap">([\s\S]*?)<\/script>/g)) {
      try {
        const visit = (v) => {
          if (typeof v === "string") push(v);
          else if (v && typeof v === "object") Object.values(v).forEach(visit);
        };
        visit(JSON.parse(m[1]));
      } catch {
        fail(`${path.relative(outputDir, file)}: unparseable import map`);
      }
    }
    // Inline module scripts import through the same specifiers as .js files.
    for (const m of source.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)) {
      for (const ref of jsImports(m[1])) push(ref, "import");
    }
  }
  if (/\.(js|mjs)$/.test(file)) {
    for (const ref of jsImports(source)) push(ref, "import");
  }
  if (file.endsWith(".css")) {
    for (const m of source.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) push(m[1]);
  }
  return refs;
}

function jsImports(source) {
  const refs = [];
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s+['"]([^'"]+)['"]/g,
  ];
  for (const pattern of patterns) {
    for (const m of source.matchAll(pattern)) refs.push(m[1]);
  }
  return refs;
}

function collectImportMapKeys(files) {
  const keys = new Set();
  for (const file of files) {
    if (!/\.html?$/.test(file)) continue;
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(/<script type="importmap">([\s\S]*?)<\/script>/g)) {
      try {
        const map = JSON.parse(m[1]);
        for (const scope of Object.values(map)) {
          if (scope && typeof scope === "object") Object.keys(scope).forEach((k) => keys.add(k));
        }
      } catch { /* reported by collectRefs */ }
    }
  }
  return keys;
}

function checkRef(fromFile, ref, kind, importMapKeys) {
  const clean = ref.split("?")[0].split("#")[0];
  if (!clean || ref.startsWith("#")) return;
  if (/^data:/i.test(ref) || /^blob:/i.test(ref)) return;
  if (isExternal(ref)) {
    fail(`${path.relative(outputDir, fromFile)}: external reference "${ref}"`);
    return;
  }
  if (clean.startsWith("/")) {
    fail(`${path.relative(outputDir, fromFile)}: absolute path reference "${ref}"`);
    return;
  }
  // Bare import specifiers ("three") resolve via an import map, not the
  // filesystem. Plain filenames in src/href (src="game.js") are paths.
  if (kind === "import" && !clean.startsWith(".")) {
    if (importMapKeys.has(ref)) return;
    fail(`${path.relative(outputDir, fromFile)}: bare import "${ref}" has no import-map entry`);
    return;
  }
  const resolved = path.resolve(path.dirname(fromFile), clean);
  const relToOutput = path.relative(outputDir, resolved);
  const insideOutput = relToOutput === "" || !relToOutput.startsWith("..");
  if (insideOutput) {
    if (!existsSync(resolved)) {
      fail(`${path.relative(outputDir, fromFile)}: missing local file "${ref}"`);
    }
    return;
  }
  // Outside output/: allowed only for a provided vendor library.
  const relToVendor = path.relative(vendorDir, resolved);
  if (
    ALLOWED_VENDOR_FILES.has(path.basename(resolved)) &&
    !relToVendor.startsWith("..") &&
    existsSync(resolved)
  ) {
    return;
  }
  fail(`${path.relative(outputDir, fromFile)}: reference escapes output "${ref}"`);
}

let ok = true;
try {
  if (!existsSync(outputDir)) {
    fail(`output directory missing: ${outputDir}`);
  } else {
    const files = walk(outputDir);

    const entry = path.join(outputDir, "index.html");
    if (!existsSync(entry) || statSync(entry).size === 0) {
      fail("output/index.html is missing or empty");
    } else {
      // The untouched starter must not pass: the agent has to build something.
      const starter = path.join(path.dirname(outputDir), "starter.html");
      if (
        existsSync(starter) &&
        readFileSync(entry, "utf8") === readFileSync(starter, "utf8")
      ) {
        fail("output/index.html is the unmodified starter page");
      }
    }

    let total = 0;
    for (const file of files) {
      total += statSync(file).size;
      const name = path.basename(file);
      if (ALLOWED_VENDOR_FILES.has(name)) {
        fail(`copied vendor library in output: ${path.relative(outputDir, file)} (import it from /app/vendor instead)`);
      }
      if (name === "package-lock.json") {
        fail(`lockfile in output: ${path.relative(outputDir, file)}`);
      }
      if (name === "package.json") {
        try {
          const pkg = JSON.parse(readFileSync(file, "utf8"));
          const deps = { ...pkg.dependencies, ...pkg.devDependencies };
          if (Object.keys(deps).length > 0) {
            fail(`package.json declares dependencies in output: ${Object.keys(deps).join(", ")}`);
          }
        } catch {
          fail(`unparseable package.json: ${path.relative(outputDir, file)}`);
        }
      }
    }
    if (total > MAX_TOTAL_BYTES) {
      fail(`output is ${total} bytes, over the 50 MB limit`);
    }

    const importMapKeys = collectImportMapKeys(files);
    for (const file of files) {
      if (!TEXT_EXT.has(path.extname(file).toLowerCase())) continue;
      const source = readFileSync(file, "utf8");
      for (const { ref, kind } of collectRefs(file, source)) checkRef(file, ref, kind, importMapKeys);
    }
  }
} catch (error) {
  fail(`verifier error: ${error.message}`);
}

ok = failures.length === 0;
for (const f of failures) console.log(`FAIL: ${f}`);
console.log(ok ? `verify: ${outputDir} OK` : `verify: ${failures.length} problem(s)`);

try {
  writeFileSync(rewardFile, ok ? "1\n" : "0\n");
} catch {
  // Reward file dir may not exist on the host; the exit code still signals.
}
process.exit(ok ? 0 : 1);
