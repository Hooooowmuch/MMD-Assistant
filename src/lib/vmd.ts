import * as THREE from 'three';
import type { MplProject } from './mpl';

const VMD_HEADER = 'Vocaloid Motion Data 0002';
const DEFAULT_MODEL_NAME = 'MMD-Assistant';
const BONE_INTERPOLATION_DEFAULT = new Uint8Array(64);

function writeFixedAscii(view: DataView, offset: number, byteLength: number, text: string): number {
  const bytes = new Uint8Array(byteLength);
  const fallback = text
    .normalize('NFKD')
    .replace(/[^\x00-\x7F]/g, '?')
    .slice(0, byteLength - 1);

  for (let i = 0; i < fallback.length; i += 1) {
    bytes[i] = fallback.charCodeAt(i) & 0xff;
  }

  new Uint8Array(view.buffer, offset, byteLength).set(bytes);
  return offset + byteLength;
}

function sanitizeName(input: string, fallback: string) {
  const trimmed = input.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function toFrame(time: number, fps: number) {
  return Math.max(0, Math.round(time * fps));
}

function writeBoneFrame(view: DataView, offset: number, frame: MplProject['bones'][number], fps: number): number {
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(
      THREE.MathUtils.degToRad(frame.rotation[0]),
      THREE.MathUtils.degToRad(frame.rotation[1]),
      THREE.MathUtils.degToRad(frame.rotation[2]),
      'XYZ'
    )
  );

  offset = writeFixedAscii(view, offset, 15, sanitizeName(frame.target, 'Center'));
  view.setUint32(offset, toFrame(frame.time, fps), true);
  offset += 4;

  view.setFloat32(offset, frame.position[0], true);
  offset += 4;
  view.setFloat32(offset, frame.position[1], true);
  offset += 4;
  view.setFloat32(offset, frame.position[2], true);
  offset += 4;

  view.setFloat32(offset, q.x, true);
  offset += 4;
  view.setFloat32(offset, q.y, true);
  offset += 4;
  view.setFloat32(offset, q.z, true);
  offset += 4;
  view.setFloat32(offset, q.w, true);
  offset += 4;

  new Uint8Array(view.buffer, offset, 64).set(BONE_INTERPOLATION_DEFAULT);
  offset += 64;
  return offset;
}

function writeMorphFrame(view: DataView, offset: number, frame: MplProject['morphs'][number], fps: number): number {
  offset = writeFixedAscii(view, offset, 15, sanitizeName(frame.target, 'morph'));
  view.setUint32(offset, toFrame(frame.time, fps), true);
  offset += 4;
  view.setFloat32(offset, Math.max(0, Math.min(1, frame.value)), true);
  offset += 4;
  return offset;
}

export function buildVmdFromMpl(project: MplProject, modelName?: string): Uint8Array {
  const fps = Math.max(1, project.meta.fps || 30);
  const boneCount = project.bones.length;
  const morphCount = project.morphs.length;

  const totalSize =
    30 +
    20 +
    4 +
    boneCount * 111 +
    4 +
    morphCount * 23 +
    4 +
    4 +
    4 +
    4;

  const buffer = new ArrayBuffer(totalSize);
  const view = new DataView(buffer);
  let offset = 0;

  offset = writeFixedAscii(view, offset, 30, VMD_HEADER);
  offset = writeFixedAscii(view, offset, 20, sanitizeName(modelName ?? project.meta.name, DEFAULT_MODEL_NAME));

  view.setUint32(offset, boneCount, true);
  offset += 4;
  for (const bone of project.bones) {
    offset = writeBoneFrame(view, offset, bone, fps);
  }

  view.setUint32(offset, morphCount, true);
  offset += 4;
  for (const morph of project.morphs) {
    offset = writeMorphFrame(view, offset, morph, fps);
  }

  view.setUint32(offset, 0, true);
  offset += 4;
  view.setUint32(offset, 0, true);
  offset += 4;
  view.setUint32(offset, 0, true);
  offset += 4;
  view.setUint32(offset, 0, true);

  return new Uint8Array(buffer);
}
