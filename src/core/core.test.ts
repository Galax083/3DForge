import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { validateBlueprint, getBlueprintSchemaDocument } from './blueprint';
import { compileBlueprint } from './compiler';
import { exportCompiledAssetToGLB } from './exporter';
import { PRESET_BLUEPRINTS, cloneBlueprint } from './presets';
import { renderContactSheetPNG } from './previewRenderer';
import { solveTwoBoneIK } from './animation';
import { AssetRegistry, resolveSafeExportPath } from '../api/assetStore';
import { NoiseField3D } from './prng';
import {
  createBeveledBoxGeometry,
  createLatheProfileGeometry,
  createSplineTubeGeometry,
} from './primitives';
import { inspectGeometryIntegrity, performCSG } from './csg';
import { buildProceduralMaterial } from './materials';
import { applyModifier } from './modifiers';

test('determinism: identical blueprint and seed produce bit-identical geometry and animations', () => {
  const bpA = cloneBlueprint(PRESET_BLUEPRINTS[0].blueprint);
  const bpB = cloneBlueprint(PRESET_BLUEPRINTS[0].blueprint);
  const a = compileBlueprint(bpA);
  const b = compileBlueprint(bpB);

  assert.deepEqual(a.metrics, b.metrics);
  assert.equal(a.rootGroup.children.length, b.rootGroup.children.length);

  // Compare vertex buffers bit-for-bit
  const meshesA: THREE.Mesh[] = [];
  const meshesB: THREE.Mesh[] = [];
  a.rootGroup.traverse((o) => {
    if (o instanceof THREE.Mesh) meshesA.push(o);
  });
  b.rootGroup.traverse((o) => {
    if (o instanceof THREE.Mesh) meshesB.push(o);
  });
  assert.equal(meshesA.length, meshesB.length);
  for (let i = 0; i < meshesA.length; i++) {
    const posA = meshesA[i].geometry.getAttribute('position').array;
    const posB = meshesB[i].geometry.getAttribute('position').array;
    assert.deepEqual(Array.from(posA), Array.from(posB));
  }

  // Different seed should vary geometry
  const bpC = cloneBlueprint(PRESET_BLUEPRINTS[0].blueprint);
  bpC.seed = bpA.seed + 777;
  const c = compileBlueprint(bpC);
  const posFirstA = Array.from(meshesA[0].geometry.getAttribute('position').array);
  const meshesC: THREE.Mesh[] = [];
  c.rootGroup.traverse((o) => {
    if (o instanceof THREE.Mesh) meshesC.push(o);
  });
  // At least one mesh should differ under a different seed
  let anyDiff = false;
  for (let i = 0; i < Math.min(meshesA.length, meshesC.length); i++) {
    const pA = meshesA[i].geometry.getAttribute('position').array;
    const pC = meshesC[i].geometry.getAttribute('position').array;
    if (pA.length !== pC.length || pA.some((v, idx) => Math.abs(v - pC[idx]) > 1e-4)) {
      anyDiff = true;
      break;
    }
  }
  assert.equal(anyDiff, true, 'Changing seed must deterministically alter procedural output');
  assert.ok(posFirstA.length > 0);

  a.dispose();
  b.dispose();
  c.dispose();
});

test('all 5 presets pass strict Godot 4.8 standards (minY=0, scale, UVs, normalized quaternions, loops)', () => {
  for (const preset of PRESET_BLUEPRINTS) {
    const compiled = compileBlueprint(preset.blueprint);
    const { metrics, godotAudit } = compiled;

    assert.equal(godotAudit.readyForGodot, true, `${preset.id} must be ready for Godot`);
    assert.equal(godotAudit.errors.length, 0, `${preset.id} should have zero errors`);
    assert.ok(metrics.triangleCount > 100, `${preset.id} must have substantial multi-part geometry`);

    // Exact floor grounding (minY === 0)
    assert.ok(
      Math.abs(metrics.boundingBoxMeters.min[1]) <= 0.005,
      `${preset.id} minY should be 0, got ${metrics.boundingBoxMeters.min[1]}`
    );

    // Exact targetHeightMeters calibration
    assert.ok(
      Math.abs(metrics.boundingBoxMeters.size[1] - preset.blueprint.targetHeightMeters) <= 0.01,
      `${preset.id} height should match targetHeightMeters (${preset.blueprint.targetHeightMeters})`
    );

    // Every animation clip has normalized quaternions and seamless loops
    for (const clip of compiled.animations) {
      assert.match(clip.name, /^[a-z][a-z0-9_]*$/);
      const spec = preset.blueprint.animations.find((a) => a.name === clip.name);
      for (const track of clip.tracks) {
        if (track instanceof THREE.QuaternionKeyframeTrack) {
          const vals = track.values;
          for (let i = 0; i < vals.length; i += 4) {
            const norm = Math.hypot(vals[i], vals[i + 1], vals[i + 2], vals[i + 3]);
            assert.ok(Math.abs(norm - 1) < 0.001, `Quaternion must be unit length in ${clip.name}`);
          }
          if (spec?.loop && vals.length >= 8) {
            const last = vals.length - 4;
            const dot = Math.abs(
              vals[0] * vals[last] +
                vals[1] * vals[last + 1] +
                vals[2] * vals[last + 2] +
                vals[3] * vals[last + 3]
            );
            assert.ok(dot > 0.999, `Looping clip ${clip.name} must close seamlessly`);
          }
        }
      }
    }

    compiled.dispose();
  }
});

test('blueprint validation returns LLM-fixable structured errors on invalid inputs', () => {
  const res = validateBlueprint({
    name: 'bad_asset',
    archetype: 'unknown_type',
    palette: { primary: 'not-a-hex' },
    sockets: [{ name: 'hand_right', position: [0, 1, 0] }],
    animations: [{ name: 'WalkFast', preset: 'walk' }],
  });

  assert.equal(res.valid, false);
  assert.ok(res.errors.length >= 3);
  for (const err of res.errors) {
    assert.ok(err.path.length > 0);
    assert.ok(err.code.length > 0);
    assert.ok(err.message.length > 0);
    assert.ok(err.suggestedFix.length > 0);
  }

  const schemaDoc = getBlueprintSchemaDocument();
  assert.equal(schemaDoc.godotStandards.coordinateSystem, 'Right-handed, Y-Up, -Z Forward');
});

test('custom parts DSL supports attachTo, mirrorX, radialArray, modifiers, and CSG subtract', () => {
  const res = validateBlueprint({
    name: 'custom_turret_module',
    seed: 1234,
    archetype: 'custom_parts',
    detailLevel: 'low_poly',
    targetHeightMeters: 1.5,
    parts: [
      {
        id: 'base_pedestal',
        primitive: 'beveled_box',
        params: { width: 0.8, height: 0.5, depth: 0.8, bevel: 0.04 },
        material: 'primary',
        csg: [
          {
            operation: 'subtract',
            primitive: 'cylinder',
            params: { radius: 0.16, height: 0.9 },
            position: [0, 0, 0],
          },
        ],
      },
      {
        id: 'turret_head',
        primitive: 'beveled_box',
        params: { width: 0.5, height: 0.35, depth: 0.6, bevel: 0.03 },
        attachTo: { parentId: 'base_pedestal', anchor: 'top', offsetPercent: [0, 0.05, 0] },
        modifiers: [{ type: 'taper', axis: 'y', amount: -0.15 }],
        material: 'accent',
      },
      {
        id: 'twin_barrel',
        primitive: 'cylinder',
        params: { radius: 0.05, height: 0.5 },
        position: [0.22, 0.65, -0.35],
        rotationDeg: [90, 0, 0],
        mirrorX: true,
        material: 'metal',
      },
    ],
    sockets: [{ name: 'socket_muzzle', position: [0, 0.65, -0.6] }],
    rig: { enabled: false },
  });

  assert.equal(res.valid, true);
  const compiled = compileBlueprint(res.data!);
  assert.equal(compiled.godotAudit.readyForGodot, true);
  assert.ok(compiled.metrics.triangleCount > 40);
  assert.deepEqual(compiled.metrics.sockets, ['socket_muzzle']);
  compiled.dispose();
});

test('two-bone analytic IK solver returns finite angles for valid target reach', () => {
  const ik = solveTwoBoneIK(0.45, 0.45, -0.82, -0.22, false);
  assert.ok(Number.isFinite(ik.upperAngleX));
  assert.ok(Number.isFinite(ik.lowerAngleX));
  assert.ok(ik.lowerAngleX <= 0); // Forward knee bend folds shin backward
});

test('GLB binary export (full + animationsOnly) and 2x2 Contact Sheet PNG produce valid binary artifacts', async () => {
  const compiled = compileBlueprint(PRESET_BLUEPRINTS[0].blueprint);

  // Full GLB with embedded PBR PNG textures
  const fullGlb = await exportCompiledAssetToGLB(compiled, { animationsOnly: false });
  assert.ok(fullGlb.byteLength > 2000);
  const view = new DataView(fullGlb.glbBytes.buffer, fullGlb.glbBytes.byteOffset, fullGlb.glbBytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x46546c67, 'Valid glTF binary magic header');
  assert.equal(view.getUint32(4, true), 2, 'glTF version 2');
  const jsonLen = view.getUint32(12, true);
  const gltfJson = JSON.parse(new TextDecoder().decode(fullGlb.glbBytes.subarray(20, 20 + jsonLen)));
  assert.ok(Array.isArray(gltfJson.images) && gltfJson.images.length >= 2, 'Procedural PBR PNG textures must be embedded');
  assert.ok(Array.isArray(gltfJson.skins) && gltfJson.skins.length >= 1, 'Skeleton skin must be exported');
  assert.ok(
    Array.isArray(gltfJson.animations) && gltfJson.animations.length === compiled.animations.length,
    `All ${compiled.animations.length} animation clips must be exported`
  );

  // AnimationsOnly GLB (Godot AnimationLibrary)
  const animOnlyGlb = await exportCompiledAssetToGLB(compiled, { animationsOnly: true });
  assert.ok(animOnlyGlb.byteLength > 500);
  assert.ok(animOnlyGlb.filename.endsWith('_animations.glb'));

  // 2x2 Multi-view Contact Sheet PNG
  const sheetPng = renderContactSheetPNG(compiled, { width: 512, height: 512 });
  assert.equal(sheetPng[0], 137);
  assert.equal(sheetPng[1], 80);
  assert.equal(sheetPng[2], 78);
  assert.equal(sheetPng[3], 71);

  // 4-Keyframe Animation Strip PNG
  const stripPng = renderContactSheetPNG(compiled, { width: 640, height: 220, animationName: 'walk' });
  assert.equal(stripPng[0], 137);
  assert.equal(stripPng[1], 80);

  compiled.dispose();
});

test('API AssetRegistry supports generate, JSON Patch mutate, batch, and blocks path traversal', () => {
  const registry = new AssetRegistry();
  const gen = registry.generateFromBlueprint(PRESET_BLUEPRINTS[3].blueprint);
  assert.equal(gen.validation.valid, true);
  assert.ok(gen.record);

  const mut = registry.mutate(gen.record!.assetId, {
    seed: 9999,
    patch: [{ op: 'replace', path: '/targetHeightMeters', value: 1.6 }],
  });
  assert.equal(mut.found, true);
  assert.equal(mut.validation?.valid, true);
  assert.equal(mut.record?.compiled.blueprint.seed, 9999);
  assert.equal(mut.record?.compiled.blueprint.targetHeightMeters, 1.6);

  const batch = registry.generateBatch({
    blueprint: PRESET_BLUEPRINTS[4].blueprint,
    count: 3,
    seedStart: 100,
    seedStep: 10,
    ranges: [{ path: 'targetHeightMeters', min: 1.0, max: 2.0 }],
  });
  assert.equal(batch.valid, true);
  assert.equal(batch.items?.length, 3);
  assert.equal(batch.items?.[0].seed, 100);
  assert.equal(batch.items?.[2].seed, 120);

  // Path traversal defense verification
  const safe = resolveSafeExportPath('/tmp/godot_proj', 'assets/characters/hero.glb');
  assert.equal(safe.relativePath, 'assets/characters/hero.glb');
  assert.ok(safe.sidecarPath.endsWith('hero.blueprint.json'));

  assert.throws(() => resolveSafeExportPath('/tmp/godot_proj', '../../etc/passwd'));
  assert.throws(() => resolveSafeExportPath('/tmp/godot_proj', '/etc/passwd'));
  assert.throws(() => resolveSafeExportPath('/tmp/godot_proj', 'ok/../..//evil.glb'));
});

test('3D Simplex & Ridged Simplex noise + upgraded primitives (3D bevel, Lathe, Bishop spline tube)', () => {
  const n1 = new NoiseField3D(1337);
  const n2 = new NoiseField3D(1337);
  let minS = Infinity;
  let maxS = -Infinity;
  for (let i = 0; i < 64; i++) {
    const a = n1.simplex3(i * 0.23, i * 0.17, i * 0.31);
    const b = n2.simplex3(i * 0.23, i * 0.17, i * 0.31);
    assert.equal(a, b, 'Simplex 3D must be strictly deterministic');
    assert.ok(a >= -1 && a <= 1);
    minS = Math.min(minS, a);
    maxS = Math.max(maxS, a);
  }
  assert.ok(maxS - minS > 0.6, 'Simplex 3D should span a strong dynamic range');

  // Upgraded true 3D beveled box
  const bBox = createBeveledBoxGeometry(0.8, 0.5, 0.4, 0.05, 2);
  const bRep = inspectGeometryIntegrity(bBox);
  assert.equal(bRep.hasFiniteVertices, true);
  assert.equal(bRep.hasValidUVs, true);
  assert.equal(bRep.invertedNormalCount, 0);
  assert.ok(bRep.signedVolume > 0.12 && bRep.signedVolume < 0.16, 'Beveled volume must be slightly less than 0.8*0.5*0.4=0.16');

  // Upgraded watertight Lathe profile
  const lathe = createLatheProfileGeometry(
    [[0.12, 0], [0.22, 0.25], [0.16, 0.6], [0.08, 0.8]],
    16
  );
  const lRep = inspectGeometryIntegrity(lathe);
  assert.equal(lRep.hasFiniteVertices, true);
  assert.equal(lRep.hasValidUVs, true);
  assert.equal(lRep.invertedNormalCount, 0);
  assert.ok(lRep.signedVolume > 0.04, 'Closed Lathe must have positive outward volume');

  // Upgraded Bishop-frame elliptical fluted 3D spline tube + controlled Simplex groundPreserve displacement
  const tube = createSplineTubeGeometry(
    [[0, 0, 0], [0.1, 0.4, 0.08], [-0.08, 0.85, -0.05], [0.04, 1.2, 0.06]],
    [0.14, 0.11, 0.08, 0.04],
    14,
    10,
    'catmull_rom',
    { aspectRatio: 1.15, fluteCount: 5, fluteDepth: 0.1 }
  );
  const sculpted = applyModifier(
    tube,
    { type: 'noiseDisplace', noiseType: 'simplex', frequency: 2.5, amplitude: 0.025, octaves: 3, groundPreserve: true },
    77
  );
  const tRep = inspectGeometryIntegrity(sculpted);
  assert.equal(tRep.hasFiniteVertices, true);
  assert.equal(tRep.hasValidUVs, true);
  assert.equal(tRep.invertedNormalCount, 0);
  assert.ok(tRep.signedVolume > 0.015);

  bBox.dispose();
  lathe.dispose();
  tube.dispose();
  sculpted.dispose();
});

test('watertight CSG union, subtract, and intersect preserve positive volume, zero inverted normals, and valid UVs', () => {
  const boxA = createBeveledBoxGeometry(1.0, 1.0, 1.0, 0.04, 1);
  const boxB = new THREE.BoxGeometry(0.6, 0.6, 1.4);
  boxB.translate(0.15, 0.05, 0);

  const volA = inspectGeometryIntegrity(boxA).signedVolume;
  const volB = inspectGeometryIntegrity(boxB).signedVolume;

  const sub = performCSG(boxA, boxB, 'subtract');
  const uni = performCSG(boxA, boxB, 'union');
  const inter = performCSG(boxA, boxB, 'intersect');

  const rSub = inspectGeometryIntegrity(sub);
  const rUni = inspectGeometryIntegrity(uni);
  const rInt = inspectGeometryIntegrity(inter);

  for (const [label, rep] of [
    ['subtract', rSub],
    ['union', rUni],
    ['intersect', rInt],
  ] as const) {
    assert.equal(rep.hasFiniteVertices, true, `CSG ${label} vertices must be finite`);
    assert.equal(rep.hasValidUVs, true, `CSG ${label} UVs must be valid`);
    assert.equal(rep.degenerateCount, 0, `CSG ${label} must have 0 degenerate triangles`);
    assert.equal(rep.invertedNormalCount, 0, `CSG ${label} must have 0 inverted normals`);
    assert.ok(rep.signedVolume > 0, `CSG ${label} must have positive outward volume`);
  }

  assert.ok(rSub.signedVolume < volA && rSub.signedVolume > volA * 0.4, 'Subtract volume must shrink cleanly');
  assert.ok(rUni.signedVolume > volA && rUni.signedVolume < volA + volB, 'Union volume must exceed A and stay below A+B');
  assert.ok(rInt.signedVolume > 0.1 && rInt.signedVolume < Math.min(volA, volB), 'Intersect volume must match overlap');

  boxA.dispose();
  boxB.dispose();
  sub.dispose();
  uni.dispose();
  inter.dispose();
});

test('procedural PBR generator synthesizes real Sobel tangent-space normal maps and variable curvature/cavity roughness', () => {
  const bundle = buildProceduralMaterial(
    'mat_test_panels',
    {
      pattern: 'scifi_panels',
      baseColor: '#47596e',
      secondaryColor: '#232a35',
      roughness: 0.42,
      metalness: 0.78,
      emissiveIntensity: 0,
      edgeWear: 0.35,
      dirt: 0.2,
      normalStrength: 1.0,
      textureResolution: 256,
      tiling: [1, 1],
    },
    4201
  );

  const normRaw = bundle.textures.normal.userData.rawImage.data as Uint8Array;
  const roughRaw = bundle.textures.roughness.userData.rawImage.data as Uint8Array;
  const aoRaw = bundle.textures.occlusion.userData.rawImage.data as Uint8Array;

  let nonFlatNormalPixels = 0;
  let minRough = 255;
  let maxRough = 0;
  let minAo = 255;
  let maxAo = 0;

  for (let i = 0; i < normRaw.length; i += 4) {
    const nx = normRaw[i];
    const ny = normRaw[i + 1];
    const nz = normRaw[i + 2];
    assert.ok(nz >= 128, 'Tangent-space normal Z must point outward (+Z)');
    if (Math.abs(nx - 128) > 12 || Math.abs(ny - 128) > 12) {
      nonFlatNormalPixels++;
    }
    minRough = Math.min(minRough, roughRaw[i + 1]);
    maxRough = Math.max(maxRough, roughRaw[i + 1]);
    minAo = Math.min(minAo, aoRaw[i]);
    maxAo = Math.max(maxAo, aoRaw[i]);
  }

  const albedoRaw = bundle.textures.albedo.userData.rawImage.data as Uint8Array;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  const pxCount = albedoRaw.length / 4;
  for (let i = 0; i < albedoRaw.length; i += 4) {
    sumR += albedoRaw[i];
    sumG += albedoRaw[i + 1];
    sumB += albedoRaw[i + 2];
  }
  assert.ok(sumB / pxCount > sumG / pxCount && sumG / pxCount > sumR / pxCount, 'Cool slate baseColor #47596e must preserve B > G > R chroma');

  assert.ok(nonFlatNormalPixels > 1200, 'Sobel normal map must contain substantial relief gradients');
  assert.ok(maxRough - minRough >= 85, `Roughness map must vary strongly between glossy edges and matte cavities (spread=${maxRough - minRough})`);
  assert.ok(maxAo - minAo >= 55, `AO cavity map must darken crevices relative to ridges (spread=${maxAo - minAo})`);

  bundle.textures.albedo.dispose();
  bundle.textures.roughness.dispose();
  bundle.textures.metalness.dispose();
  bundle.textures.normal.dispose();
  bundle.textures.occlusion.dispose();
  bundle.material.dispose();
});

test('all 5 upgraded presets pass green Godot audit and export cleanly to binary .glb with ORM + Sobel normals', async () => {
  for (const preset of PRESET_BLUEPRINTS) {
    const compiled = compileBlueprint(preset.blueprint);
    assert.equal(compiled.godotAudit.status, 'green', `${preset.id} must achieve green Godot 4.8 status`);
    assert.equal(compiled.godotAudit.errors.length, 0, `${preset.id} must have 0 audit errors`);

    const glb = await exportCompiledAssetToGLB(compiled, { animationsOnly: false });
    assert.ok(glb.byteLength > 2000, `${preset.id} GLB must be non-trivial`);

    const view = new DataView(glb.glbBytes.buffer, glb.glbBytes.byteOffset, glb.glbBytes.byteLength);
    assert.equal(view.getUint32(0, true), 0x46546c67, `${preset.id} valid glTF magic`);
    assert.equal(view.getUint32(4, true), 2, `${preset.id} glTF v2`);
    const jsonLen = view.getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(glb.glbBytes.subarray(20, 20 + jsonLen)));

    assert.ok(Array.isArray(gltf.materials) && gltf.materials.length >= 1, `${preset.id} materials exported`);
    const primaryMat = gltf.materials.find((m: { name?: string }) => m.name?.startsWith('mat_'));
    assert.ok(primaryMat, `${preset.id} has procedural PBR material`);
    assert.ok(primaryMat.pbrMetallicRoughness?.baseColorTexture, `${preset.id} embeds baseColorTexture`);
    assert.ok(primaryMat.pbrMetallicRoughness?.metallicRoughnessTexture, `${preset.id} embeds ORM metallicRoughnessTexture`);
    assert.ok(primaryMat.occlusionTexture, `${preset.id} embeds occlusionTexture in ORM R channel`);
    assert.ok(primaryMat.normalTexture, `${preset.id} embeds Sobel normalTexture`);

    compiled.dispose();
  }
});
