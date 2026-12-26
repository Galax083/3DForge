import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface GlbAuditSummary {
  filePath: string;
  fileBytes: number;
  magic: string;
  version: number;
  meshCount: number;
  skinCount: number;
  materialCount: number;
  imageCount: number;
  colliderMeshes: number;
  triangles: number;
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
  center: [number, number, number];
  minY: number;
  hasExtrasBloat: boolean;
  warnings: string[];
}

export function auditGlbBytes(glbBytes: Uint8Array, filePath = '<memory>'): GlbAuditSummary {
  if (glbBytes.byteLength < 20) {
    throw new Error(`Invalid GLB: file too small (${glbBytes.byteLength} bytes)`);
  }
  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  const magic = new TextDecoder().decode(glbBytes.subarray(0, 4));
  const version = view.getUint32(4, true);
  if (magic !== 'glTF' || version !== 2) {
    throw new Error(`Invalid GLB header: magic="${magic}", version=${version}`);
  }

  const jsonLen = view.getUint32(12, true);
  const jsonText = new TextDecoder().decode(glbBytes.subarray(20, 20 + jsonLen));
  const gltf = JSON.parse(jsonText) as {
    meshes?: Array<{ name?: string; primitives?: Array<{ indices?: number; attributes?: { POSITION?: number } }> }>;
    skins?: unknown[];
    materials?: Array<{ name?: string; extras?: Record<string, unknown> }>;
    images?: unknown[];
    accessors?: Array<{ min?: number[]; max?: number[]; count?: number; type?: string }>;
    nodes?: Array<{ name?: string; mesh?: number }>;
  };

  const meshes = gltf.meshes ?? [];
  const skins = gltf.skins ?? [];
  const materials = gltf.materials ?? [];
  const images = gltf.images ?? [];
  const accessors = gltf.accessors ?? [];
  const nodes = gltf.nodes ?? [];

  const isColliderName = (n: string) =>
    n.endsWith('-col') || n.endsWith('-convcol') || n.endsWith('-colonly');

  let colliderMeshes = 0;
  const colliderMeshIndices = new Set<number>();
  for (const node of nodes) {
    if (typeof node.mesh === 'number' && node.name && isColliderName(node.name)) {
      colliderMeshes++;
      colliderMeshIndices.add(node.mesh);
    }
  }

  let triangles = 0;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  meshes.forEach((mesh, meshIdx) => {
    const skipBounds = colliderMeshIndices.has(meshIdx);
    for (const prim of mesh.primitives ?? []) {
      if (typeof prim.indices === 'number' && accessors[prim.indices]?.count) {
        triangles += (accessors[prim.indices].count as number) / 3;
      } else if (typeof prim.attributes?.POSITION === 'number' && accessors[prim.attributes.POSITION]?.count) {
        triangles += (accessors[prim.attributes.POSITION].count as number) / 3;
      }
      if (!skipBounds && typeof prim.attributes?.POSITION === 'number') {
        const acc = accessors[prim.attributes.POSITION];
        if (acc?.min && acc?.max) {
          for (let i = 0; i < 3; i++) {
            if (acc.min[i] < min[i]) min[i] = acc.min[i];
            if (acc.max[i] > max[i]) max[i] = acc.max[i];
          }
        }
      }
    }
  });

  if (!Number.isFinite(min[0])) {
    min[0] = min[1] = min[2] = 0;
    max[0] = max[1] = max[2] = 0;
  }

  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const size: [number, number, number] = [r3(max[0] - min[0]), r3(max[1] - min[1]), r3(max[2] - min[2])];
  const center: [number, number, number] = [
    r3((max[0] + min[0]) * 0.5),
    r3((max[1] + min[1]) * 0.5),
    r3((max[2] + min[2]) * 0.5),
  ];

  let hasExtrasBloat = false;
  for (const m of materials) {
    if (m.extras && ('ormRaw' in m.extras || 'occlusionRaw' in m.extras)) {
      hasExtrasBloat = true;
    }
  }

  const warnings: string[] = [];
  if (skins.length > 1) warnings.push(`skinCount=${skins.length} (>1)`);
  if (meshes.length > 12) warnings.push(`meshCount=${meshes.length} (>12)`);
  if (glbBytes.byteLength > 5_000_000) warnings.push(`fileBytes=${glbBytes.byteLength} (>5MB)`);
  if (hasExtrasBloat) warnings.push('materials[].extras contains raw ormRaw/occlusionRaw bloat');

  return {
    filePath,
    fileBytes: glbBytes.byteLength,
    magic,
    version,
    meshCount: meshes.length,
    skinCount: skins.length,
    materialCount: materials.length,
    imageCount: images.length,
    colliderMeshes,
    triangles: Math.round(triangles),
    min: [r3(min[0]), r3(min[1]), r3(min[2])],
    max: [r3(max[0]), r3(max[1]), r3(max[2])],
    size,
    center,
    minY: r3(min[1]),
    hasExtrasBloat,
    warnings,
  };
}

async function main() {
  const target = process.argv[2];
  if (!target) {
    console.error(JSON.stringify({ error: 'Usage: tsx scripts/auditGlb.ts <path-to.glb>' }));
    process.exit(1);
  }
  const abs = path.resolve(target);
  const buf = await fs.readFile(abs);
  const summary = auditGlbBytes(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), abs);
  console.log(JSON.stringify(summary, null, 2));
}

if (typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    process.exit(1);
  });
}
