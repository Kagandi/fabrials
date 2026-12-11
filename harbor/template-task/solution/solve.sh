#!/bin/bash
# Oracle solution: proves the pipeline (isolated env -> artifact collection
# -> verifier -> host installer) end to end without spending a model run.
# It is NOT a real solution to any prompt; it just writes a minimal valid
# page into /app/output, importing three.js when the task provides it.
set -eu

mkdir -p /app/output

if [ -f /app/vendor/three.module.js ]; then
  cat > /app/output/index.html <<'HTML'
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>oracle smoke</title>
<script type="importmap">
{ "imports": { "three": "../vendor/three.module.js" } }
</script>
</head>
<body>
<h1>oracle smoke</h1>
<script type="module">
import * as THREE from "three";
const scene = new THREE.Scene();
console.log("three scene ready", scene.type);
</script>
</body>
</html>
HTML
else
  cat > /app/output/index.html <<'HTML'
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>oracle smoke</title>
</head>
<body>
<h1>oracle smoke</h1>
<script type="module">
console.log("plain starter ready");
</script>
</body>
</html>
HTML
fi
