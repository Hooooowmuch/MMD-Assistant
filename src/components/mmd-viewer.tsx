'use client';

import { useEffect, useRef, useState } from 'react';
import { Engine, Vec3, Quat, FPS, type Model, type AnimationClip, type BoneInterpolation } from 'reze-engine';
import type { MplProject } from '@/lib/mpl';

export type ModelMotionProfile = {
  modelName: string;
  boneNames: string[];
  morphNames: string[];
};

type MmdViewerProps = {
  modelFile: File | null;
  textureFiles: File[];
  motion: MplProject | null;
  playing: boolean;
  scrubTime: number;
  speed: number;
  onStatusChange?: (status: string) => void;
  onModelProfileChange?: (profile: ModelMotionProfile | null) => void;
};

const MOTION_CLIP_NAME = '__mpl_motion__';

const INTERPOLATION_LINEAR: BoneInterpolation = {
  rotation: [{ x: 20, y: 20 }, { x: 107, y: 107 }],
  translationX: [{ x: 20, y: 20 }, { x: 107, y: 107 }],
  translationY: [{ x: 20, y: 20 }, { x: 107, y: 107 }],
  translationZ: [{ x: 20, y: 20 }, { x: 107, y: 107 }]
};

const INTERPOLATION_SMOOTH: BoneInterpolation = {
  rotation: [{ x: 32, y: 18 }, { x: 96, y: 109 }],
  translationX: [{ x: 32, y: 18 }, { x: 96, y: 109 }],
  translationY: [{ x: 32, y: 18 }, { x: 96, y: 109 }],
  translationZ: [{ x: 32, y: 18 }, { x: 96, y: 109 }]
};

const INTERPOLATION_EASE_IN: BoneInterpolation = {
  rotation: [{ x: 58, y: 8 }, { x: 112, y: 90 }],
  translationX: [{ x: 58, y: 8 }, { x: 112, y: 90 }],
  translationY: [{ x: 58, y: 8 }, { x: 112, y: 90 }],
  translationZ: [{ x: 58, y: 8 }, { x: 112, y: 90 }]
};

const INTERPOLATION_EASE_OUT: BoneInterpolation = {
  rotation: [{ x: 12, y: 42 }, { x: 72, y: 118 }],
  translationX: [{ x: 12, y: 42 }, { x: 72, y: 118 }],
  translationY: [{ x: 12, y: 42 }, { x: 72, y: 118 }],
  translationZ: [{ x: 12, y: 42 }, { x: 72, y: 118 }]
};

function easeToInterpolation(ease: string): BoneInterpolation {
  if (ease === 'smooth') return INTERPOLATION_SMOOTH;
  if (ease === 'ease-in') return INTERPOLATION_EASE_IN;
  if (ease === 'ease-out') return INTERPOLATION_EASE_OUT;
  return INTERPOLATION_LINEAR;
}

function mplToClip(motion: MplProject, model?: Model): AnimationClip {
  const modelBoneNames = model ? model.getSkeleton().bones.map((b) => b.name) : [];

  const matchBone = (target: string): string => {
    if (!modelBoneNames || modelBoneNames.length === 0) return target;
    const nTarget = normalizeName(target);
    // exact match
    for (const b of modelBoneNames) if (normalizeName(b) === nTarget) return b;
    // contains
    for (const b of modelBoneNames) if (normalizeName(b).includes(nTarget) || nTarget.includes(normalizeName(b))) return b;
    // prefix/suffix
    for (const b of modelBoneNames) if (normalizeName(b).startsWith(nTarget) || normalizeName(b).endsWith(nTarget)) return b;
    // fallback: return original target so engine will simply ignore if no bone
    return target;
  };

  const boneTracks = new Map<string, Array<{
    boneName: string;
    frame: number;
    rotation: Quat;
    translation: Vec3;
    interpolation: BoneInterpolation;
  }>>();

  const morphTracks = new Map<string, Array<{
    morphName: string;
    frame: number;
    weight: number;
  }>>();

  let maxFrame = Math.max(1, Math.round(Math.max(0.1, motion.meta.duration) * FPS));

  for (const keyframe of motion.bones) {
    const frame = Math.max(0, Math.round(keyframe.time * FPS));
    maxFrame = Math.max(maxFrame, frame);
    const mappedName = matchBone(keyframe.target);
    const list = boneTracks.get(mappedName) ?? [];
    // compute rotation/translation. Interpret MPL rotation as *delta* from bind pose.
    const deltaRot = Quat.fromEuler(
      (keyframe.rotation[0] * Math.PI) / 180,
      (keyframe.rotation[1] * Math.PI) / 180,
      (keyframe.rotation[2] * Math.PI) / 180
    );
    const deltaTrans = new Vec3(keyframe.position[0], keyframe.position[1], keyframe.position[2]);

    let finalRot = deltaRot;
    let finalTrans = deltaTrans;

    // if we have a model, try to compose with bind pose so small delta motions apply correctly
    if (model) {
      const bones = model.getSkeleton().bones;
      const boneIndex = bones.findIndex((b) => b.name === mappedName);
      if (boneIndex >= 0) {
        const bindRot = model.getBoneLocalRotation(boneIndex).clone();
        const bindTrans = model.getBoneLocalTranslation(boneIndex);
        const composed = bindRot.clone();
        // composed = bindRot * deltaRot
        Quat.multiplyInto(bindRot, deltaRot, composed);
        finalRot = composed;
        finalTrans = bindTrans.add(deltaTrans);
      }
    }

    list.push({
      boneName: mappedName,
      frame,
      rotation: finalRot,
      translation: finalTrans,
      interpolation: easeToInterpolation(keyframe.ease)
    });
    boneTracks.set(mappedName, list);
  }

  for (const keyframe of motion.morphs) {
    const frame = Math.max(0, Math.round(keyframe.time * FPS));
    maxFrame = Math.max(maxFrame, frame);
    const list = morphTracks.get(keyframe.target) ?? [];
    list.push({
      morphName: keyframe.target,
      frame,
      weight: Math.max(0, Math.min(1, keyframe.value))
    });
    morphTracks.set(keyframe.target, list);
  }

  for (const [name, list] of boneTracks) {
    boneTracks.set(name, [...list].sort((left, right) => left.frame - right.frame));
  }

  for (const [name, list] of morphTracks) {
    morphTracks.set(name, [...list].sort((left, right) => left.frame - right.frame));
  }

  return {
    boneTracks,
    morphTracks,
    frameCount: maxFrame
  };
}

function normalizeName(name: string): string {
  return name.toLowerCase().normalize('NFKC').replace(/\s+/g, '').replace(/[_.\-]/g, '');
}

function pickFollowBone(bones: string[]): string | null {
  const preferred = [
    'センター', '全ての親', '上半身', '下半身', '首', '頭',
    '左肩', '右肩', '左腕', '右腕', '左ひじ', '右ひじ', '左手', '右手',
    '左足', '右足', '左ひざ', '右ひざ', '左足首', '右足首', '左つま先', '右つま先'
  ].map(normalizeName);

  for (const pattern of preferred) {
    const match = bones.find((bone) => normalizeName(bone).includes(pattern));
    if (match) return match;
  }

  return bones[0] ?? null;
}

function extractProfile(model: Model, modelName: string): ModelMotionProfile {
  const skeleton = model.getSkeleton();
  const morphing = model.getMorphing();

  const boneNames = skeleton.bones
    .map((bone) => bone.name)
    .filter(Boolean)
    .slice(0, 48);

  const morphNames = morphing.morphs
    .map((morph) => morph.name)
    .filter((name) => /smile|blink|angry|laugh|wink|eye|mouth|眉|笑|眨|怒/i.test(name))
    .slice(0, 24);

  return {
    modelName,
    boneNames,
    morphNames
  };
}

function buildAssetList(modelFile: File, textureFiles: File[]): File[] {
  const files = new Map<string, File>();
  files.set(modelFile.name, modelFile);
  for (const texture of textureFiles) {
    if (!files.has(texture.name)) {
      files.set(texture.name, texture);
    }
  }
  return Array.from(files.values());
}

export function MmdViewer({
  modelFile,
  textureFiles,
  motion,
  playing,
  scrubTime,
  speed,
  onStatusChange,
  onModelProfileChange
}: MmdViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const modelRef = useRef<Model | null>(null);
  const currentMotionNameRef = useRef<string | null>(null);
  const scrubTimeRef = useRef(scrubTime);
  const motionRef = useRef<MplProject | null>(motion);
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [engineReady, setEngineReady] = useState(false);

  useEffect(() => {
    scrubTimeRef.current = scrubTime;
    motionRef.current = motion;
  }, [motion, scrubTime]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let disposed = false;

    const bootstrap = async () => {
      if (!('gpu' in navigator)) {
        onStatusChange?.('当前浏览器不支持 WebGPU，reze-engine 无法初始化');
        return;
      }

      try {
        const engine = new Engine(canvas);
        await engine.init();
        if (disposed) {
          engine.dispose();
          return;
        }

        engine.setIKEnabled(true);
        engine.setPhysicsEnabled(true);
        engine.addGround();
        engine.runRenderLoop();

        engineRef.current = engine;
        setEngineReady(true);
        onStatusChange?.('reze-engine 已初始化，等待 PMX 模型');
      } catch (error) {
        onStatusChange?.(`引擎初始化失败：${error instanceof Error ? error.message : '未知错误'}`);
      }
    };

    void bootstrap();

    return () => {
      disposed = true;
      setEngineReady(false);
      onModelProfileChange?.(null);
      onStatusChange?.('');

      if (engineRef.current) {
        engineRef.current.stopRenderLoop();
        engineRef.current.dispose();
        engineRef.current = null;
      }

      modelRef.current = null;
      currentMotionNameRef.current = null;
    };
  }, [onModelProfileChange, onStatusChange]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !engineReady) return;

    let cancelled = false;

    const clearCurrentModel = () => {
      if (currentMotionNameRef.current && modelRef.current) {
        try {
          modelRef.current.stop();
        } catch {
          // ignore stop errors
        }
      }
      modelRef.current = null;
      currentMotionNameRef.current = null;
      onModelProfileChange?.(null);
    };

    const loadModel = async () => {
      if (!modelFile) {
        clearCurrentModel();
        onStatusChange?.('等待上传 PMX 模型');
        setLoadingProgress(0);
        return;
      }

      onStatusChange?.(`正在加载 ${modelFile.name}`);
      setLoadingProgress(0);

      try {
        if (currentMotionNameRef.current) {
          try {
            engine.removeModel(currentMotionNameRef.current);
          } catch {
            // ignore if not yet registered
          }
        }

        const assets = buildAssetList(modelFile, textureFiles);
        const modelName = modelFile.name.replace(/\.[^/.]+$/, '') || 'model';
        const model = await engine.loadModel(modelName, {
          files: assets,
          pmxFile: modelFile
        });

        if (cancelled) {
          try {
            engine.removeModel(modelName);
          } catch {
            // ignore cleanup errors
          }
          return;
        }

        modelRef.current = model;
        currentMotionNameRef.current = modelName;
        setLoadingProgress(100);

        const profile = extractProfile(model, modelFile.name);
        onModelProfileChange?.(profile);
        onStatusChange?.(`模型已加载：${modelFile.name} (骨骼: ${profile.boneNames.length}, 表情: ${profile.morphNames.length})`);

        try {
          const followBone = pickFollowBone(profile.boneNames);
          if (followBone) {
            engine.setCameraFollow(model, followBone, new Vec3(0, 3.5, 0));
          }
        } catch {
          // camera follow is optional
        }

        if (motionRef.current) {
          model.loadClip(MOTION_CLIP_NAME, mplToClip(motionRef.current, model));
          model.show(MOTION_CLIP_NAME);
          model.seek(scrubTimeRef.current);
          model.pause();
        }
      } catch (error) {
        clearCurrentModel();
        setLoadingProgress(0);
        onStatusChange?.(`模型加载失败：${error instanceof Error ? error.message : '未知错误'}`);
      }
    };

    void loadModel();

    return () => {
      cancelled = true;
    };
  }, [engineReady, modelFile, textureFiles, onModelProfileChange, onStatusChange]);

  useEffect(() => {
    const model = modelRef.current;
    if (!model || !motion) return;

    try {
      model.loadClip(MOTION_CLIP_NAME, mplToClip(motion, model));
      model.show(MOTION_CLIP_NAME);
      model.seek(scrubTimeRef.current);
      model.pause();
    } catch (error) {
      onStatusChange?.(`动作加载失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }, [modelFile?.name, motion, onStatusChange]);

  useEffect(() => {
    const model = modelRef.current;
    if (!model) return;

    try {
      // Page timeline drives time; keep clip selected and pose it explicitly.
      model.seek(scrubTime);
      model.pause();
    } catch (error) {
      onStatusChange?.(`动作同步失败：${error instanceof Error ? error.message : '未知错误'}`);
    }
  }, [playing, scrubTime, speed, onStatusChange]);

  return (
    <div className="relative h-full w-full min-h-[520px] overflow-hidden rounded-3xl border border-white/10 bg-black/20 shadow-glow">
      <canvas ref={canvasRef} className="h-full w-full" />
      {loadingProgress > 0 && loadingProgress < 100 && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="text-center">
            <div className="mb-2 text-2xl font-bold text-white">{loadingProgress}%</div>
            <div className="h-2 w-48 overflow-hidden rounded-full bg-gray-700">
              <div
                className="h-full bg-gradient-to-r from-aqua-500 to-ember-500 transition-all duration-300"
                style={{ width: `${loadingProgress}%` }}
              />
            </div>
          </div>
        </div>
      )}
      {!engineReady && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/35 backdrop-blur-sm">
          <div className="rounded-2xl border border-white/10 bg-slate-950/70 px-5 py-4 text-sm text-slate-200">
            正在初始化 reze-engine...
          </div>
        </div>
      )}
    </div>
  );
}