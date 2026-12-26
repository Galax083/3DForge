import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { CompiledAsset } from '../core/compiler';

export interface ViewportToggles {
  showHumanRef: boolean;
  showWireframe: boolean;
  showSkeleton: boolean;
  showColliders: boolean;
  showSockets: boolean;
}

export interface Viewport3DProps {
  compiledAsset: CompiledAsset | null;
  toggles: ViewportToggles;
  activeClipName: string | null;
  isPlaying: boolean;
  playbackSpeed: number;
  scrubTime: number | null;
  onTimeUpdate: (time: number) => void;
  resetCameraNonce: number;
}

/**
 * Builds a clean, translucent 1.80m human scale reference silhouette grounded at minY = 0.
 */
function createHumanReferenceSilhouette(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'human_reference_180cm';

  const mat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.75,
    metalness: 0.1,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });

  const addPart = (geo: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    group.add(m);
  };

  // Total height strictly 1.80m (head top = 1.80, feet bottom = 0.00)
  addPart(new THREE.CylinderGeometry(0.06, 0.055, 0.82, 10), -0.1, 0.41, 0); // Left leg
  addPart(new THREE.CylinderGeometry(0.06, 0.055, 0.82, 10), 0.1, 0.41, 0); // Right leg
  addPart(new THREE.CylinderGeometry(0.145, 0.125, 0.56, 12), 0, 1.1, 0); // Torso
  addPart(new THREE.CylinderGeometry(0.042, 0.036, 0.62, 10), -0.22, 1.08, 0); // Left arm
  addPart(new THREE.CylinderGeometry(0.042, 0.036, 0.62, 10), 0.22, 1.08, 0); // Right arm
  addPart(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 10), 0, 1.43, 0); // Neck
  addPart(new THREE.SphereGeometry(0.115, 14, 12), 0, 1.62, 0); // Head (top = 1.735)
  // Crown marker cap at exact 1.80m
  const heightRing = new THREE.Mesh(
    new THREE.RingGeometry(0.24, 0.27, 24),
    new THREE.MeshBasicMaterial({ color: 0x94a3b8, side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
  );
  heightRing.rotation.x = -Math.PI / 2;
  heightRing.position.set(0, 1.8, 0);
  group.add(heightRing);

  // Subtle vertical ruler line 0..1.80m
  const rulerGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-0.34, 0, 0),
    new THREE.Vector3(-0.34, 1.8, 0),
    new THREE.Vector3(-0.38, 1.8, 0),
    new THREE.Vector3(-0.3, 1.8, 0),
  ]);
  group.add(
    new THREE.LineSegments(
      rulerGeo,
      new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.65 })
    )
  );

  group.position.set(-1.3, 0, 0.15);
  return group;
}

/**
 * Builds the Godot 4.8 floor direction arrow pointing toward -Z Forward.
 */
function createGodotForwardArrow(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'godot_forward_arrow';

  const shaftMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.008, 1.35), shaftMat);
  shaft.position.set(0, 0.012, -0.82);
  g.add(shaft);

  const head = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.28, 8), shaftMat);
  head.rotation.x = -Math.PI / 2; // Point tip toward -Z
  head.position.set(0, 0.016, -1.62);
  g.add(head);

  return g;
}

/** Soft radial contact shadow disc preventing models from looking detached from the floor. */
function createContactShadowDisc(): THREE.Mesh {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x / (size - 1)) * 2 - 1;
      const dy = (y / (size - 1)) * 2 - 1;
      const d = Math.hypot(dx, dy);
      const alpha = Math.max(0, 1 - d);
      const smooth = alpha * alpha * 0.52;
      const i = (y * size + x) * 4;
      data[i] = 5;
      data[i + 1] = 7;
      data[i + 2] = 12;
      data[i + 3] = Math.round(smooth * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(1.15, 32),
    new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
    })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.004;
  return mesh;
}

export function Viewport3D({
  compiledAsset,
  toggles,
  activeClipName,
  isPlaying,
  playbackSpeed,
  scrubTime,
  onTimeUpdate,
  resetCameraNonce,
}: Viewport3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  // Mutable refs so React prop updates never recreate the WebGLRenderer
  const stateRef = useRef({
    isPlaying,
    playbackSpeed,
    onTimeUpdate,
    toggles,
  });
  stateRef.current = { isPlaying, playbackSpeed, onTimeUpdate, toggles };

  const runtimeRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    isSoftwareGl: boolean;
    assetHost: THREE.Group;
    helperHost: THREE.Group;
    humanRef: THREE.Group;
    contactShadow: THREE.Mesh;
    mixer: THREE.AnimationMixer | null;
    activeAction: THREE.AnimationAction | null;
    skeletonHelper: THREE.SkeletonHelper | null;
    requestRender: () => void;
    fitCameraToAsset: (asset: CompiledAsset) => void;
    lastTimeEmitMs: number;
  } | null>(null);

  // 1. Initialize WebGLRenderer & Studio Scene ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // Detect software WebGL (SwiftShader / llvmpipe) to adapt cost cleanly without changing scene content
    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas');
        const gl = probe.getContext('webgl2') || probe.getContext('webgl');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param) || '');
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x11141b);
    scene.fog = new THREE.FogExp2(0x11141b, 0.032);

    const w = Math.max(300, container.clientWidth);
    const h = Math.max(240, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(40, w / h, 0.05, 120);
    camera.position.set(2.3, 1.85, -3.1); // Positioned toward -Z so we view the character's front (-Z)!

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    // Studio IBL reflections via RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    // 3-Point Warm/Cool Studio Lighting Rig
    const hemi = new THREE.HemisphereLight(0xcbe2ff, 0x1e222b, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.1);
    keyLight.position.set(3.8, 6.2, -4.4);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 22;
    keyLight.shadow.camera.left = -4;
    keyLight.shadow.camera.right = 4;
    keyLight.shadow.camera.top = 4;
    keyLight.shadow.camera.bottom = -4;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 1.05);
    rimLight.position.set(-4.2, 3.2, 4.5);
    scene.add(rimLight);

    // 1-Meter Metric Studio Grid
    const grid = new THREE.GridHelper(16, 16, 0x3b4454, 0x1e2430);
    grid.position.y = 0.001;
    scene.add(grid);

    // Subtle floor shadow catcher plane
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.28 });
    const floorPlane = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), floorMat);
    floorPlane.rotation.x = -Math.PI / 2;
    floorPlane.position.y = 0;
    floorPlane.receiveShadow = true;
    scene.add(floorPlane);

    const contactShadow = createContactShadowDisc();
    scene.add(contactShadow);

    const forwardArrow = createGodotForwardArrow();
    scene.add(forwardArrow);

    const humanRef = createHumanReferenceSilhouette();
    humanRef.visible = stateRef.current.toggles.showHumanRef;
    scene.add(humanRef);

    const assetHost = new THREE.Group();
    assetHost.name = 'slagforge_asset_host';
    scene.add(assetHost);

    const helperHost = new THREE.Group();
    helperHost.name = 'slagforge_helper_host';
    scene.add(helperHost);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.6;
    controls.maxDistance = 24;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.set(0, 0.9, 0);
    controls.update();

    let frameId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    let lastTickMs = performance.now();

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 6);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 6);
      } else {
        frameId = window.setTimeout(cb, 90);
      }
    }

    function renderOnce() {
      if (disposed) return;
      const rt = runtimeRef.current;
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0, (now - lastTickMs) / 1000));
      lastTickMs = now;

      if (rt?.mixer && rt.activeAction && stateRef.current.isPlaying) {
        rt.mixer.update(dt * stateRef.current.playbackSpeed);
        if (now - rt.lastTimeEmitMs > 110) {
          rt.lastTimeEmitMs = now;
          const clipDur = rt.activeAction.getClip().duration || 1;
          stateRef.current.onTimeUpdate(rt.activeAction.time % clipDur);
        }
      }

      if (rt?.skeletonHelper) {
        rt.skeletonHelper.visible = stateRef.current.toggles.showSkeleton;
      }

      controls.update();
      renderer.render(scene, camera);

      const done = () => {
        renderBusy = false;
        if (disposed) return;
        const shouldContinue = Boolean(rt?.activeAction && stateRef.current.isPlaying) || renderDirty;
        if (shouldContinue) {
          requestRender();
        }
      };

      if (isSoftwareGl) {
        afterDraw(done);
      } else {
        done();
      }
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      renderDirty = false;
      frameId = requestAnimationFrame(renderOnce);
    }

    const fitCameraToAsset = (asset: CompiledAsset) => {
      const [sx, sy, sz] = asset.metrics.boundingBoxMeters.size;
      const maxDim = Math.max(0.7, sx, sy, sz);
      const centerY = sy * 0.5;
      controls.target.set(0, centerY, 0);
      // Camera positioned in front-right 3/4 facing -Z front of asset
      camera.position.set(maxDim * 1.15, centerY + maxDim * 0.48, -maxDim * 1.55);
      controls.update();
      const footprint = Math.max(0.45, Math.max(sx, sz) * 0.65);
      contactShadow.scale.set(footprint, footprint, 1);
      humanRef.position.set(-Math.max(0.95, sx * 0.65 + 0.55), 0, 0.1);
      requestRender();
    };

    controls.addEventListener('change', requestRender);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
    };
    const onContextRestored = () => {
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !container) return;
      const nw = Math.max(240, container.clientWidth);
      const nh = Math.max(200, container.clientHeight);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
      requestRender();
    });
    resizeObserver.observe(container);

    runtimeRef.current = {
      scene,
      camera,
      renderer,
      controls,
      isSoftwareGl,
      assetHost,
      helperHost,
      humanRef,
      contactShadow,
      mixer: null,
      activeAction: null,
      skeletonHelper: null,
      requestRender,
      fitCameraToAsset,
      lastTimeEmitMs: 0,
    };

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      runtimeRef.current = null;
    };
  }, []);

  // 2. Swap compiled 3D asset into scene host without rebuilding WebGLRenderer
  useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt) return;

    // Clear previous host children & helpers
    rt.assetHost.clear();
    rt.helperHost.clear();
    if (rt.mixer) {
      rt.mixer.stopAllAction();
      rt.mixer = null;
      rt.activeAction = null;
    }
    rt.skeletonHelper = null;

    if (!compiledAsset) {
      rt.requestRender();
      return;
    }

    // Apply max anisotropy on GPU for razor-sharp procedural textures
    const maxAniso = rt.isSoftwareGl ? 1 : Math.min(8, rt.renderer.capabilities.getMaxAnisotropy());
    for (const bundle of compiledAsset.materials.values()) {
      bundle.textures.albedo.anisotropy = maxAniso;
      bundle.textures.normal.anisotropy = maxAniso;
    }

    rt.assetHost.add(compiledAsset.rootGroup);

    // Skeleton helper
    if (compiledAsset.builtSkeleton) {
      const skelHelper = new THREE.SkeletonHelper(compiledAsset.builtSkeleton.rootBone);
      skelHelper.visible = stateRef.current.toggles.showSkeleton;
      rt.helperHost.add(skelHelper);
      rt.skeletonHelper = skelHelper;
    }

    // Socket 3D gizmo markers (amber octahedron + local axis tripod attached to each socket node!)
    for (const sock of compiledAsset.socketNodes) {
      const markerGroup = new THREE.Group();
      markerGroup.name = `viz_${sock.name}`;
      markerGroup.userData.isSocketViz = true;
      markerGroup.visible = stateRef.current.toggles.showSockets;

      const dot = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.045, 0),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b, depthTest: false })
      );
      dot.renderOrder = 20;
      markerGroup.add(dot);

      const axes = new THREE.AxesHelper(0.16);
      axes.renderOrder = 20;
      markerGroup.add(axes);

      sock.add(markerGroup);
    }

    // Initialize AnimationMixer
    rt.mixer = new THREE.AnimationMixer(compiledAsset.rootGroup);
    rt.fitCameraToAsset(compiledAsset);
    rt.requestRender();

    return () => {
      // Remove viewport-only socket gizmos from socket nodes on swap
      for (const sock of compiledAsset.socketNodes) {
        const toRemove = sock.children.filter((c) => c.userData.isSocketViz);
        toRemove.forEach((c) => sock.remove(c));
      }
    };
  }, [compiledAsset]);

  // 3. Apply visual toggles (human silhouette, wireframe, skeleton, colliders, sockets)
  useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt) return;

    rt.humanRef.visible = toggles.showHumanRef;
    if (rt.skeletonHelper) {
      rt.skeletonHelper.visible = toggles.showSkeleton;
    }

    if (compiledAsset) {
      compiledAsset.rootGroup.traverse((obj) => {
        if (obj.userData.isSocketViz) {
          obj.visible = toggles.showSockets;
        }
        if (obj instanceof THREE.Mesh) {
          if (obj.userData.isGodotCollider || obj.userData.isGodotGuide) {
            obj.visible = toggles.showColliders;
          } else {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach((m) => {
              if ('wireframe' in m) {
                (m as THREE.MeshStandardMaterial).wireframe = toggles.showWireframe;
              }
            });
          }
        }
      });
    }

    rt.requestRender();
  }, [compiledAsset, toggles]);

  // 4. Bind active AnimationClip and playback state
  useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt || !rt.mixer || !compiledAsset) return;

    rt.mixer.stopAllAction();
    rt.activeAction = null;

    if (activeClipName) {
      const clip = compiledAsset.animations.find((c) => c.name === activeClipName);
      if (clip) {
        const action = rt.mixer.clipAction(clip);
        const spec = compiledAsset.blueprint.animations.find((a) => a.name === clip.name);
        action.loop = spec?.loop === false ? THREE.LoopOnce : THREE.LoopRepeat;
        action.clampWhenFinished = true;
        action.reset();
        action.play();
        if (scrubTime !== null) {
          rt.mixer.setTime(scrubTime);
        }
        rt.activeAction = action;
      }
    }

    rt.requestRender();
  }, [compiledAsset, activeClipName]);

  // 5. Handle manual timeline scrubbing & play/pause kick
  useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt) return;
    if (scrubTime !== null && rt.mixer && rt.activeAction) {
      rt.mixer.setTime(scrubTime);
    }
    rt.requestRender();
  }, [scrubTime, isPlaying, playbackSpeed]);

  // 6. Camera recenter trigger
  useEffect(() => {
    if (resetCameraNonce === 0) return;
    const rt = runtimeRef.current;
    if (rt && compiledAsset) {
      rt.fitCameraToAsset(compiledAsset);
    }
  }, [resetCameraNonce, compiledAsset]);

  return (
    <div className="relative w-full h-full bg-[#11141b] overflow-hidden select-none">
      <div
        ref={mountRef}
        data-testid="slagforge-viewport-canvas"
        className="w-full h-full"
        aria-label="Viewport 3D interattiva di SlagForge3D"
      />
      {/* Quiet bottom-left floor orientation legend (non-occluding, no backdrop-blur) */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-2.5 px-2.5 py-1 rounded bg-[#0e1014]/90 border border-[#242a36] text-[11px] text-[#9aa3b2] max-w-[calc(100%-24px)] overflow-hidden">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0">
          <span className="inline-block w-3 h-[2px] bg-cyan-400" aria-hidden="true" />
          <span>Avanti Godot (-Z)</span>
        </span>
        <span aria-hidden="true" className="text-[#3a4252] shrink-0">·</span>
        <span className="whitespace-nowrap shrink-0">Griglia 1.00 m</span>
        <span aria-hidden="true" className="hidden sm:inline text-[#3a4252] shrink-0">·</span>
        <span className="hidden sm:inline whitespace-nowrap shrink-0">Origine a pavimento (Y = 0)</span>
      </div>
    </div>
  );
}
