# Vendored three.js

`three.module.js` and `three.core.js` are the unminified ES module builds of
[three.js](https://threejs.org) **r187 (0.187.0)**, fetched from
`https://cdn.jsdelivr.net/npm/three@0.187.0/build/`.

They are checked in so experiments that import `three` work on GitHub Pages
without a `node_modules` install or a CDN. Experiments resolve it with an
import map:

```html
<script type="importmap">
  { "imports": { "three": "../../assets/vendor/three.module.js" } }
</script>
```

three.js is MIT licensed; see <https://github.com/mrdoob/three.js/blob/dev/LICENSE>.
