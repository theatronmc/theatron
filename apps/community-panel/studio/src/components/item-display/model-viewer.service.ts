import * as THREE from "three";
import { BlockModel, Cull, Mesh, Vector } from "deepslate";

/**
 * Converts a Blockbench / Minecraft Java model (elements + per-face `uv` + element `rotation`) into
 * a `THREE.BufferGeometry`, using **deepslate**'s model engine to do the parts a hand-rolled
 * converter cannot get right across every model: the per-face UV mapping (each of the six faces has
 * its own axis convention and winding), the per-face `uv` rotation (0/90/180/270), and element
 * rotation about `rotation.origin`. The converter corrects the library’s rescale factor and
 * preserves unshaded elements before three.js renders the resulting buffers.
 */

type UvRect = [number, number, number, number];

/**
 * Each uploaded texture is its own full `[0,1]` atlas. `getTextureAtlas` is only used
 * by deepslate's own WebGL renderer (not by `getMesh`), so a placeholder is fine.
 */
const SINGLE_TEXTURE_ATLAS = {
  getTextureUV: (): UvRect => [0, 0, 1, 1],
  getTextureAtlas: (): ImageData => new ImageData(1, 1),
  getPixelSize: (): number => 16,
};

type ModelElement = Parameters<BlockModel["getElementMesh"]>[0] & { shade?: boolean };
type ElementFace = NonNullable<ModelElement["faces"]>[keyof NonNullable<ModelElement["faces"]>];
type ElementRotation = NonNullable<ModelElement["rotation"]>;

function rescaleMesh(mesh: Mesh, rotation: ElementRotation) {
  const factor = 1 / Math.cos(THREE.MathUtils.degToRad(rotation.angle));
  const [ox, oy, oz] = rotation.origin;
  for (const quad of mesh.quads)
    for (const vertex of [quad.v1, quad.v2, quad.v3, quad.v4]) {
      const { x, y, z } = vertex.pos;
      vertex.pos = new Vector(
        rotation.axis === "x" ? x : ox + (x - ox) * factor,
        rotation.axis === "y" ? y : oy + (y - oy) * factor,
        rotation.axis === "z" ? z : oz + (z - oz) * factor,
      );
    }
}

function faceMesh(model: BlockModel, element: ModelElement, direction: string, face: ElementFace) {
  const rotation = element.rotation;
  const mesh = model.getElementMesh(
    rotation?.rescale
      ? { ...element, faces: { [direction]: face }, rotation: { ...rotation, rescale: false } }
      : { ...element, faces: { [direction]: face } },
    SINGLE_TEXTURE_ATLAS,
    Cull.none(),
    () => [1, 1, 1],
  );
  if (rotation?.rescale) rescaleMesh(mesh, rotation);
  return mesh;
}

function bucketElementMeshes(
  model: BlockModel,
  elements: ModelElement[],
  shaded: Map<string, Mesh>,
  unshaded: Map<string, Mesh>,
) {
  for (const element of elements) {
    for (const [direction, face] of Object.entries(element.faces ?? {})) {
      const mesh = faceMesh(model, element, direction, face);
      const bucket = element.shade === false ? unshaded : shaded;
      const key = face.texture ?? "#layer0";
      const existing = bucket.get(key) ?? new Mesh();
      existing.merge(mesh);
      bucket.set(key, existing);
    }
  }
}

function textureResolver(json: unknown, textures: Record<string, THREE.Texture>) {
  const sourceTextures = (json as { textures?: Record<string, string> }).textures ?? {};
  const sourceKeys = Object.keys(sourceTextures);
  return (reference: string): THREE.Texture | undefined => {
    const key = reference.startsWith("#") ? reference.slice(1) : reference;
    const sourceIndex = sourceKeys.indexOf(key);
    return textures[`layer${sourceIndex >= 0 ? sourceIndex : 0}`] ?? textures.layer0 ?? Object.values(textures)[0];
  };
}

export function blockbenchJsonToThreeGroup(json: unknown, texture: THREE.Texture | Record<string, THREE.Texture>) {
  const group = new THREE.Group();

  const textures = texture instanceof THREE.Texture ? { layer0: texture } : texture;
  const textureForReference = textureResolver(json, textures);

  // Minecraft art is pixel-art: nearest filtering, no mipmaps. `flipY=false` keeps the image's
  // top-left origin, which is the space deepslate's UVs are in.
  for (const loaded of Object.values(textures)) {
    loaded.magFilter = THREE.NearestFilter;
    loaded.minFilter = THREE.NearestFilter;
    loaded.generateMipmaps = false;
    loaded.flipY = false;
  }

  const model = BlockModel.fromJson(json);
  // No parent to resolve — flatten with a null provider so textures/elements are finalized.
  model.flatten({ getBlockModel: () => null });

  // Build UVs against original bounds. Scaling the authored bounds instead would also
  // change Minecraft's implicit UVs when a face does not specify them.
  const shaded = new Map<string, Mesh>();
  const unshaded = new Map<string, Mesh>();
  const elements = (json as { elements?: ModelElement[] }).elements;
  if (elements) {
    bucketElementMeshes(model, elements, shaded, unshaded);
  } else {
    shaded.set("#layer0", model.getMesh(SINGLE_TEXTURE_ATLAS, Cull.none()));
  }
  for (const [buckets, shade] of [
    [shaded, true],
    [unshaded, false],
  ] as const) {
    for (const [reference, mesh] of buckets) {
      if (mesh.isEmpty()) continue;
      mesh.computeNormals();
      const meshTexture = textureForReference(reference);
      if (meshTexture) group.add(meshToThree(mesh, meshTexture, shade));
    }
  }
  return group;
}

function meshToThree(mesh: Mesh, texture: THREE.Texture, shade: boolean) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let base = 0;
  for (const quad of mesh.quads) {
    for (const v of [quad.v1, quad.v2, quad.v3, quad.v4]) {
      positions.push(v.pos.x, v.pos.y, v.pos.z);
      uvs.push(v.texture?.[0] ?? 0, v.texture?.[1] ?? 0);
      normals.push(v.normal?.x ?? 0, v.normal?.y ?? 0, v.normal?.z ?? 0);
    }
    // Two triangles per quad.
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);

  const material = shade
    ? new THREE.MeshStandardMaterial({
        map: texture,
        metalness: 0,
        roughness: 1,
        alphaTest: 0.1,
        side: THREE.DoubleSide,
      })
    : new THREE.MeshBasicMaterial({
        map: texture,
        alphaTest: 0.1,
        side: THREE.DoubleSide,
      });

  return new THREE.Mesh(geometry, material);
}
