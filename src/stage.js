// 画面的底子：画布、场景、镜头、发光效果、自动降清晰度，以及“换模型时不卡一下”的准备工作。
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { createAutoQuality } from './auto-quality.js';

export const canvas = document.getElementById('scene');
export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });

// 没有显卡、靠处理器硬算的电脑：清晰度降低，发光效果也不开
export const isSoftwareGpu = (() => {
  try {
    const gl = renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return Boolean(info) && /swiftshader|llvmpipe|software|basic render/i.test(String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)));
  } catch {
    return false;
  }
})();

renderer.debug.checkShaderErrors = import.meta.env.DEV; // 检查要等显卡，正式版不等
const FULL_RATIO = isSoftwareGpu ? 0.75 : Math.min(window.devicePixelRatio || 1, 1.5);
renderer.setPixelRatio(FULL_RATIO);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.02;

export const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

export const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.1, 160);

// 只让真正发光的地方有光晕（门槛高于 1），白头发和浅色地面不会跟着发亮
const composer = new EffectComposer(renderer);
// 画布自带的抗锯齿管不到这里，不开的话细描边会断成点。2 倍够用，4 倍在集成显卡上掉帧
if (!isSoftwareGpu) {
  composer.renderTarget1.samples = 2;
  composer.renderTarget2.samples = 2;
}
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.14, 0.35, 1.12);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(bloom);
// 光晕本来要先叠回大图、再整张出图。大图带抗锯齿，多叠一次在集成显卡上要四毫秒，所以改成出图时一起加，结果一样
const output = new OutputPass();
const lastLine = 'gl_FragColor = texture2D( tDiffuse, vUv );';
if (output.material.fragmentShader.includes(lastLine)) { // three.js 换了版本对不上时，照原来的办法叠
  const quad = bloom.fsQuad;
  const draw = quad.render.bind(quad);
  quad.render = (r) => { if (quad.material !== bloom.blendMaterial) draw(r); };
  output.material.uniforms.tBloom = { value: bloom.renderTargetsHorizontal[0].texture };
  output.material.fragmentShader = output.material.fragmentShader
    .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse, tBloom;')
    .replace(lastLine, 'vec4 glow = texture2D( tBloom, vUv );\n\t\t\tgl_FragColor = texture2D( tDiffuse, vUv ) + vec4( glow.rgb * glow.a, 0.0 );');
}
composer.addPass(output);
// 加进来时光晕会被设成整屏大小，看不出差别，白费约两成时间，所以改成一半
const fitBloom = () => bloom.setSize(Math.max(1, Math.floor(window.innerWidth / 2)), Math.max(1, Math.floor(window.innerHeight / 2)));
fitBloom();

export const quality = createAutoQuality({
  levels: isSoftwareGpu ? [FULL_RATIO] : [...new Set([1, 0.82, 0.67, 0.55].map((k) => Math.max(Math.min(0.7, FULL_RATIO), FULL_RATIO * k)))],
  apply(ratio) {
    renderer.setPixelRatio(ratio);
    composer.setPixelRatio(ratio);
    fitBloom();
  },
});

export function resizeStage() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  fitBloom();
  quality.hold(1500);
}

export function renderView() {
  if (isSoftwareGpu) renderer.render(scene, camera);
  else composer.render();
}

// 显卡程序放到后台准备，页面不会卡住。要先指定画到哪里，不然准备出来的和真正用的不是同一份
export function compileInBackground(object, lit = scene) {
  const keep = renderer.getRenderTarget();
  renderer.setRenderTarget(isSoftwareGpu ? null : composer.renderTarget1);
  const done = renderer.compileAsync(object, camera, lit);
  renderer.setRenderTarget(keep);
  return done;
}

// 发光效果的几个程序和展厅没关系，趁展厅文件还在下就先备着。没备成也能画，只是第一帧慢一点
export const passesReady = (async () => {
  if (isSoftwareGpu) return;
  const plane = new THREE.PlaneGeometry(2, 2);
  const quads = new THREE.Group();
  const { materialHighPassFilter, separableBlurMaterials, compositeMaterial, blendMaterial } = bloom;
  for (const mat of [materialHighPassFilter, ...separableBlurMaterials, compositeMaterial, blendMaterial]) quads.add(new THREE.Mesh(plane, mat));
  await compileInBackground(quads, quads);
})().catch(() => {});

// 新角色先在后台备好再换上，不然换上那一下会停住一秒：
// 程序放后台准备；贴图分几帧送进显卡；最后往一张很小的画布上分几次画一遍，骨骼、表情数据和驱动要做的事也摊开
const nextTurn = () => new Promise((done) => setTimeout(done, 16));
export async function warmUp(object) {
  await compileInBackground(object);
  const textures = new Set();
  const meshes = [];
  object.traverse((o) => {
    if (o.isMesh) meshes.push(o);
    for (const mat of [o.material ?? []].flat()) {
      for (const v of [...Object.values(mat), ...Object.values(mat.uniforms ?? {}).map((u) => u?.value)]) {
        if (v?.isTexture && v.image && !v.isRenderTargetTexture) textures.add(v);
      }
    }
  });
  let from = performance.now();
  for (const texture of textures) {
    renderer.initTexture(texture);
    if (performance.now() - from < 6) continue;
    await nextTurn();
    from = performance.now();
  }
  if (isSoftwareGpu) return;
  const tiny = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType, samples: 2 });
  const shown = meshes.filter((m) => m.visible);
  const each = Math.ceil(shown.length / 6); // 一件一帧太慢，分六次
  for (let i = 0; i < shown.length; i += each) {
    drawAlone(object, shown, shown.slice(i, i + each), tiny);
    await nextTurn();
  }
  tiny.dispose();
}

// 灯光留着，别的都先藏起来，只画 some 这几件；画完马上恢复
function drawAlone(object, meshes, some, target) {
  const others = scene.children.filter((o) => o.visible && !o.isLight);
  const keep = renderer.getRenderTarget();
  others.forEach((o) => { o.visible = false; });
  meshes.forEach((m) => { m.visible = some.includes(m); });
  scene.add(object);
  try {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
  } finally {
    renderer.setRenderTarget(keep);
    scene.remove(object);
    meshes.forEach((m) => { m.visible = true; });
    others.forEach((o) => { o.visible = true; });
  }
}
