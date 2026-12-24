import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { defineConfig } from 'vite';

// 展厅文件的大小（算进度用）和校验码（放在网址后面，内容不变就能长期缓存），给 src/hall-files.js 用
const stamp = (bytes) => ({ size: bytes.length, v: createHash('sha256').update(bytes).digest('hex').slice(0, 10) });
const hallFiles = Object.fromEntries(['models/hall', 'models/open', 'draco'].flatMap((dir) => readdirSync(`public/${dir}`)
  .filter((name) => /\.(glb|vrm|webp|js|wasm)$/.test(name))
  .map((name) => [`/${dir}/${name}`, stamp(readFileSync(`public/${dir}/${name}`))])));

// 模型文件服务器一般不会自动压缩，打包时多存一份压好的（.pack，就是 gzip），浏览器下完自己解开。
// 解不开的老浏览器还是下原文件，所以两份都留着。扩展名不用 .gz，免得有的服务器先替你解一遍
const packs = new Map();
function packModels() {
  return {
    name: 'pack-models',
    apply: 'build',
    writeBundle({ dir }) {
      for (const [url, bytes] of packs) writeFileSync(`${dir}${url}.pack`, bytes);
    },
  };
}

export default defineConfig(({ command }) => {
  if (command === 'build') {
    for (const url of Object.keys(hallFiles).filter((name) => /\.(glb|vrm)$/.test(name))) {
      packs.set(url, gzipSync(readFileSync(`public${url}`), { level: 9 }));
      hallFiles[url].pack = stamp(packs.get(url));
    }
  }
  return {
    base: './', // 网址按网页所在的位置算，放在网站根目录或子目录都行
    define: { __HALL_FILES__: JSON.stringify(hallFiles) },
    plugins: [packModels()],
    build: {
      chunkSizeWarningLimit: 800, // three.js 本身就有这么大，单独放一个文件
      rollupOptions: { output: { manualChunks: { three: ['three'] } } },
    },
  };
});
