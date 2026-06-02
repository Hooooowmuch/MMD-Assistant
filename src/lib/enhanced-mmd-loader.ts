import * as THREE from 'three';
import { MMDLoader } from 'three-stdlib';
import { evaluateMotion, type MplProject } from './mpl';

export interface EnhancedMMDModel {
  model: THREE.Object3D;
  skeleton: THREE.Skeleton | null;
  morphTargets: Map<string, number>;
  boneMap: Map<string, THREE.Bone>;
  basePose: Map<string, { position: THREE.Vector3; rotation: THREE.Euler }>;
  ikSolver?: IKChain[];
  physicsWorld?: PhysicsSimulation;
  boneNameMapping?: Map<string, string>;
}

export interface IKChain {
  effector: THREE.Bone;
  target: THREE.Object3D;
  bones: THREE.Bone[];
  maxIterations: number;
  minAngle: number;
  maxAngle: number;
}

export interface PhysicsSimulation {
  update: (deltaTime: number) => void;
  dispose: () => void;
}

const BONE_ALIASES: Record<string, string[]> = {
  'センター': ['center', 'root', 'hips', 'groove', '操作中心', '体幹'],
  '下半身': ['lowerbody', 'lower_body', 'hip', 'pelvis', 'spine0', 'waist', '腰'],
  '上半身': ['upperbody', 'upper_body', 'spine', 'chest', 'torso', '胴', '上体'],
  '上半身2': ['upperbody2', 'upper_body2', 'spine1', 'chest2', 'torso2'],
  '首': ['neck', 'neck1'],
  '頭': ['head', 'head1'],
  '左肩': ['leftshoulder', 'lshoulder', 'shoulder_l', 'clavicle_l', '肩l', '左肩p'],
  '右肩': ['rightshoulder', 'rshoulder', 'shoulder_r', 'clavicle_r', '肩r', '右肩p'],
  '左腕': ['leftarm', 'larm', 'arm_l', 'upperarm_l', '腕l'],
  '右腕': ['rightarm', 'rarm', 'arm_r', 'upperarm_r', '腕r'],
  '左ひじ': ['leftelbow', 'lelbow', 'elbow_l', 'forearm_l', 'ひじl'],
  '右ひじ': ['rightelbow', 'relbow', 'elbow_r', 'forearm_r', 'ひじr'],
  '左手': ['lefthand', 'lhand', 'wrist_l', 'hand_l', '手首l'],
  '右手': ['righthand', 'rhand', 'wrist_r', 'hand_r', '手首r'],
  '左足': ['leftleg', 'lleg', 'thigh_l', 'leg_l', 'hip_l', '足l'],
  '右足': ['rightleg', 'rleg', 'thigh_r', 'leg_r', 'hip_r', '足r'],
  '左ひざ': ['leftknee', 'lknee', 'knee_l', 'lowerleg_l', '膝l'],
  '右ひざ': ['rightknee', 'rknee', 'knee_r', 'lowerleg_r', '膝r'],
  '左足首': ['leftankle', 'ankle_l', 'foot_l', '足首l'],
  '右足首': ['rightankle', 'ankle_r', 'foot_r', '足首r'],
  '左目': ['lefteye', 'leye', 'eye_l', 'eyeleft', '目l'],
  '右目': ['righteye', 'reye', 'eye_r', 'eyeright', '目r']
};

function normalizeBoneName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[（）()\[\]{}]/g, '')
    .replace(/\s+/g, '')
    .replace(/[_.\-]/g, '');
}

function extractBoneNameFeatures(name: string): string[] {
  const normalized = normalizeBoneName(name);
  const withoutTrailingDigits = normalized.replace(/\d+$/g, '');
  const withoutSuffixes = withoutTrailingDigits.replace(/(p|ik|twist|copy|ctrl|parent|child)$/g, '');
  return Array.from(
    new Set([
      normalized,
      withoutTrailingDigits,
      withoutSuffixes,
      ...normalized.split(/(?<=\D)(?=\d)|(?<=\d)(?=\D)/g)
    ])
  ).filter(Boolean);
}

function createCompatibleMaterial(originalMaterial: THREE.Material): THREE.Material {
  const baseMat = originalMaterial as THREE.MeshToonMaterial | THREE.MeshBasicMaterial;

  const compatible = new THREE.MeshBasicMaterial({
    name: baseMat.name,
    color: baseMat.color ?? new THREE.Color(0xffffff),
    map: baseMat.map ?? null,
    alphaMap: baseMat.alphaMap ?? null,
    transparent: baseMat.transparent,
    opacity: baseMat.opacity ?? 1,
    side: baseMat.side ?? THREE.FrontSide,
    depthWrite: baseMat.depthWrite !== false,
    depthTest: baseMat.depthTest !== false,
    fog: false,
    toneMapped: false
  });

  (compatible as THREE.MeshBasicMaterial & { skinning: boolean; morphTargets: boolean }).skinning = true;
  (compatible as THREE.MeshBasicMaterial & { skinning: boolean; morphTargets: boolean }).morphTargets = true;

  if (compatible.map) {
    compatible.map.colorSpace = THREE.SRGBColorSpace;
    compatible.map.needsUpdate = true;
  }

  compatible.needsUpdate = true;
  return compatible;
}

function createIKChains(skeleton: THREE.Skeleton): IKChain[] {
  const chains: IKChain[] = [];
  const boneMap = new Map<string, THREE.Bone>();
  
  skeleton.bones.forEach(bone => {
    boneMap.set(bone.name, bone);
  });
  
  const ikConfigs = [
    { effector: '左足IK', target: '左足', bones: ['左ひざ', '左足'] },
    { effector: '右足IK', target: '右足', bones: ['右ひざ', '右足'] },
    { effector: '左手IK', target: '左手', bones: ['左ひじ', '左腕'] },
    { effector: '右手IK', target: '右手', bones: ['右ひじ', '右腕'] }
  ];
  
  for (const config of ikConfigs) {
    const effectorBone = boneMap.get(config.effector);
    const targetBone = boneMap.get(config.target);
    
    if (effectorBone && targetBone) {
      const ikBones = config.bones
        .map(name => boneMap.get(name))
        .filter((bone): bone is THREE.Bone => bone !== undefined);
      
      if (ikBones.length > 0) {
        const targetObj = new THREE.Object3D();
        targetObj.position.copy(targetBone.position);
        chains.push({
          effector: effectorBone,
          target: targetObj,
          bones: ikBones,
          maxIterations: 40,
          minAngle: 0.0,
          maxAngle: Math.PI
        });
      }
    }
  }
  
  return chains;
}

function solveIK(chain: IKChain): void {
  const effectorPos = new THREE.Vector3();
  const targetPos = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  
  chain.effector.getWorldPosition(effectorPos);
  chain.target.getWorldPosition(targetPos);
  
  for (let i = 0; i < chain.maxIterations; i++) {
    let converged = true;
    
    for (const bone of chain.bones) {
      bone.updateMatrixWorld(true);
      
      const bonePos = new THREE.Vector3();
      bone.getWorldPosition(bonePos);
      
      const effectorToBone = new THREE.Vector3().subVectors(bonePos, effectorPos).normalize();
      const targetToBone = new THREE.Vector3().subVectors(bonePos, targetPos).normalize();
      
      const angle = effectorToBone.angleTo(targetToBone);
      
      if (angle > 0.001) {
        axis.crossVectors(effectorToBone, targetToBone).normalize();
        
        const parentInverse = new THREE.Quaternion();
        if (bone.parent) {
          parentInverse.copy(bone.parent.quaternion).invert();
        }
        
        const localAxis = axis.clone().applyQuaternion(parentInverse);
        rotation.setFromAxisAngle(localAxis, Math.min(angle, chain.maxAngle));
        
        bone.quaternion.premultiply(rotation);
        bone.quaternion.normalize();
        
        converged = false;
      }
    }
    
    if (converged) break;
    
    chain.effector.getWorldPosition(effectorPos);
  }
}

export class EnhancedMMDLoader {
  private loader: MMDLoader;
  private manager: THREE.LoadingManager;
  
  constructor(textureFiles: Array<{ name: string; url: string }> = []) {
    this.manager = new THREE.LoadingManager();
    
    const textureLookup = new Map(
      textureFiles.map(file => [file.name.toLowerCase(), file.url])
    );
    
    this.manager.setURLModifier((url) => {
      const normalized = decodeURIComponent(url).toLowerCase();
      const fileName = normalized.split('/').pop();
      return (fileName && textureLookup.get(fileName)) ?? textureLookup.get(normalized) ?? url;
    });
    
    this.loader = new MMDLoader(this.manager);
  }
  
  async loadModel(modelFile: File): Promise<EnhancedMMDModel> {
    return new Promise((resolve, reject) => {
      const extension = modelFile.name.split('.').pop()?.toLowerCase();
      
      if (extension !== 'pmx' && extension !== 'pmd') {
        reject(new Error('仅支持 PMX 或 PMD 模型文件'));
        return;
      }
      
      const objectUrl = URL.createObjectURL(modelFile);

      const meshBuilder = this.loader.meshBuilder as {
        setCrossOrigin: (crossOrigin: string) => {
          build: (
            data: unknown,
            resourcePath: string,
            onProgress?: (event: ProgressEvent) => void,
            onError?: (event: unknown) => void
          ) => THREE.Object3D;
        };
      };
      const builder = meshBuilder.setCrossOrigin((this.loader as unknown as { crossOrigin: string }).crossOrigin);

      const onProgress = undefined;
      const onError = (error: unknown) => {
        URL.revokeObjectURL(objectUrl);
        reject(error instanceof Error ? error : new Error('模型加载失败'));
      };

      const onModelParsed = (data: unknown) => {
        try {
          const model = builder.build(data, '', onProgress, onError);
          this.enhanceModelMaterials(model);
          
          const skinnedMeshes: THREE.SkinnedMesh[] = [];
          model.traverse((child) => {
            if (child instanceof THREE.SkinnedMesh) {
              skinnedMeshes.push(child);
            }
          });
          
          console.log('🔍 Found SkinnedMeshes:', skinnedMeshes.length);
          
          const skeleton = skinnedMeshes.length > 0 ? skinnedMeshes[0].skeleton : null;
          
          if (!skeleton) {
            console.error('❌ No skeleton found in model!');
            reject(new Error('模型中没有找到骨架数据'));
            URL.revokeObjectURL(objectUrl);
            return;
          }
          
          console.log('🦴 Skeleton Info:', {
            boneCount: skeleton.bones.length,
            boneNames: skeleton.bones.slice(0, 20).map(b => b.name)
          });
          
          const boneMap = this.createBoneMapFromMeshes(skinnedMeshes);
          const morphTargets = this.extractMorphTargets(model);
          const basePose = this.captureBasePoseFromBoneMap(boneMap);
          const boneNameMapping = this.createBoneNameMapping(boneMap);
          const ikSolver = createIKChains(skeleton);
          
          console.log('🎯 Bone Map Created:', {
            totalBones: boneMap.size,
            hasCenter: boneMap.has('センター'),
            hasUpperBody: boneMap.has('上半身'),
            hasLowerBody: boneMap.has('下半身'),
            sampleBones: Array.from(boneMap.keys()).slice(0, 15)
          });

          resolve({
            model,
            skeleton,
            morphTargets,
            boneMap,
            basePose,
            ikSolver,
            boneNameMapping
          });
          URL.revokeObjectURL(objectUrl);
        } catch (error) {
          console.error('❌ Model loading error:', error);
          reject(error);
          URL.revokeObjectURL(objectUrl);
        }
      };

      if (extension === 'pmx') {
        this.loader.loadPMX(objectUrl, onModelParsed, onProgress, onError as (event: ErrorEvent) => void);
      } else {
        this.loader.loadPMD(objectUrl, onModelParsed, onProgress, onError as (event: ErrorEvent) => void);
      }
    });
  }
  
  private enhanceModelMaterials(model: THREE.Object3D): void {
    model.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      
      if (Array.isArray(child.material)) {
        child.material = child.material.map(mat => {
          if (mat instanceof THREE.MeshToonMaterial || mat instanceof THREE.MeshBasicMaterial) {
            return createCompatibleMaterial(mat);
          }
          return mat;
        });
      } else {
        if (child.material instanceof THREE.MeshToonMaterial || child.material instanceof THREE.MeshBasicMaterial) {
          child.material = createCompatibleMaterial(child.material);
        }
      }
    });
  }
  
  private createBoneMapFromMeshes(skinnedMeshes: THREE.SkinnedMesh[]): Map<string, THREE.Bone> {
    const boneMap = new Map<string, THREE.Bone>();

    for (const mesh of skinnedMeshes) {
      for (const bone of mesh.skeleton.bones) {
        if (!boneMap.has(bone.name)) {
          boneMap.set(bone.name, bone);
        }
      }
    }
    
    console.log('✅ Created unified bone map from skinned meshes:', boneMap.size, 'bones');
    return boneMap;
  }
  
  private captureBasePoseFromBoneMap(boneMap: Map<string, THREE.Bone>): Map<string, { position: THREE.Vector3; rotation: THREE.Euler }> {
    const basePose = new Map<string, { position: THREE.Vector3; rotation: THREE.Euler }>();

    for (const [name, bone] of boneMap.entries()) {
      basePose.set(name, {
        position: bone.position.clone(),
        rotation: bone.rotation.clone()
      });
    }
    
    return basePose;
  }

  private resolveBoneName(enhancedModel: EnhancedMMDModel, mplBoneName: string): string | undefined {
    if (enhancedModel.boneMap.has(mplBoneName)) {
      return mplBoneName;
    }

    const mapped = enhancedModel.boneNameMapping?.get(mplBoneName);
    if (mapped && enhancedModel.boneMap.has(mapped)) {
      return mapped;
    }

    const normalizedTarget = normalizeBoneName(mplBoneName);
    for (const boneName of enhancedModel.boneMap.keys()) {
      const normalizedBone = normalizeBoneName(boneName);
      const strippedBone = normalizedBone.replace(/\d+$/g, '').replace(/(p|ik|twist|copy|ctrl|parent|child)$/g, '');
      const strippedTarget = normalizedTarget.replace(/\d+$/g, '').replace(/(p|ik|twist|copy|ctrl|parent|child)$/g, '');
      if (
        normalizedBone === normalizedTarget ||
        strippedBone === strippedTarget ||
        normalizedBone.startsWith(normalizedTarget) ||
        strippedBone.startsWith(strippedTarget)
      ) {
        return boneName;
      }
    }

    return undefined;
  }

  
  private extractMorphTargets(model: THREE.Object3D): Map<string, number> {
    const morphs = new Map<string, number>();
    
    model.traverse((child) => {
      if (child instanceof THREE.SkinnedMesh && child.morphTargetDictionary) {
        for (const [name, index] of Object.entries(child.morphTargetDictionary)) {
          if (!morphs.has(name)) {
            morphs.set(name, 0);
          }
        }
      }
    });
    
    return morphs;
  }
  
  private createBoneNameMapping(boneMap: Map<string, THREE.Bone>): Map<string, string> {
    const mapping = new Map<string, string>();
    
    // 标准MPL骨骼名称列表
    const standardBones = [
      'センター', '上半身', '下半身', '頭', '首',
      '左腕', '右腕', '左足', '右足',
      '左肩', '右肩', '左ひざ', '右ひざ',
      '左ひじ', '右ひじ', '左手', '右手',
      '左目', '右目'
    ];
    
    const normalizedBoneNames = Array.from(boneMap.keys()).map((boneName) => ({
      boneName,
      normalized: normalizeBoneName(boneName),
      features: extractBoneNameFeatures(boneName)
    }));

    // 为每个标准骨骼名称尝试在模型中找到匹配的骨骼
    for (const standardName of standardBones) {
      if (mapping.has(standardName)) continue;
      
      const normalizedStandard = normalizeBoneName(standardName);
      const aliases = (BONE_ALIASES[standardName] || []).map(normalizeBoneName);
      let bestMatch: string | null = null;
      let bestScore = 0;
      
      for (const entry of normalizedBoneNames) {
        let score = 0;
        
        if (entry.normalized === normalizedStandard) {
          score = 100;
        } else if (entry.normalized.startsWith(normalizedStandard) || entry.normalized.includes(normalizedStandard)) {
          score = 80;
        } else {
          const strippedStandard = normalizedStandard.replace(/\d+$/g, '').replace(/(p|ik|twist|copy|ctrl|parent|child)$/g, '');
          if (entry.normalized === strippedStandard || entry.features.includes(strippedStandard)) {
            score = Math.max(score, 78);
          }
          for (const alias of aliases) {
            const strippedAlias = alias.replace(/\d+$/g, '').replace(/(p|ik|twist|copy|ctrl|parent|child)$/g, '');
            if (
              entry.normalized.includes(alias) ||
              entry.features.includes(alias) ||
              (strippedAlias && (entry.normalized.includes(strippedAlias) || entry.features.includes(strippedAlias)))
            ) {
              score = Math.max(score, 72);
              break;
            }
          }
        }
        
        if (score > bestScore) {
          bestScore = score;
          bestMatch = entry.boneName;
        }
      }
      
      if (bestMatch && bestScore >= 68) {
        mapping.set(standardName, bestMatch);
      }
    }
    
    console.log('🔗 Bone Name Mapping Created:', {
      mappingSize: mapping.size,
      totalModelBones: boneMap.size,
      mappings: Array.from(mapping.entries()),
      sampleModelBones: Array.from(boneMap.keys()).slice(0, 30)
    });
    
    return mapping;
  }

  applyMotion(
    enhancedModel: EnhancedMMDModel,
    motion: MplProject,
    time: number
  ): void {
    const frameState = evaluateMotion(motion, time);
    
    let appliedBones = 0;
    let skippedBones = 0;
    const debugInfo: Array<{mplName: string, actualName: string, found: boolean}> = [];
    
    // 遍历 MPL 中定义的所有骨骼
    for (const [mplBoneName, motionBone] of Object.entries(frameState.bones)) {
      const actualBoneName = this.resolveBoneName(enhancedModel, mplBoneName);
      const found = !!actualBoneName;
      
      debugInfo.push({
        mplName: mplBoneName,
        actualName: actualBoneName || 'N/A',
        found
      });
      
      if (!found || !actualBoneName) {
        skippedBones++;
        if (appliedBones === 0) {
          console.warn(`⚠️ First bone not found: MPL="${mplBoneName}"`);
        }
        continue;
      }
      
      const bone = enhancedModel.boneMap.get(actualBoneName);
      const baseData = enhancedModel.basePose.get(actualBoneName);
      
      if (!bone || !baseData) {
        skippedBones++;
        continue;
      }
      
      appliedBones++;
      
      // 应用位置偏移 - 根据骨骼类型使用不同的缩放
      const posScale = 1;
      
      bone.position.set(
        baseData.position.x + motionBone.position[0] * posScale,
        baseData.position.y + motionBone.position[1] * posScale,
        baseData.position.z + motionBone.position[2] * posScale
      );
      
      // 应用旋转（增量旋转）
      const baseQuaternion = new THREE.Quaternion().setFromEuler(baseData.rotation);
      const motionQuaternion = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(
          THREE.MathUtils.degToRad(motionBone.rotation[0]),
          THREE.MathUtils.degToRad(motionBone.rotation[1]),
          THREE.MathUtils.degToRad(motionBone.rotation[2]),
          'XYZ'
        )
      );
      
      // 正确的四元数乘法顺序：基础旋转 * 动作旋转
      bone.quaternion.copy(baseQuaternion).multiply(motionQuaternion);
    }
    
    // 关键修复：更新所有 SkinnedMesh 的骨架，兼容多网格/多骨架 PMX
    enhancedModel.model.traverse((child) => {
      if (child instanceof THREE.SkinnedMesh && child.skeleton) {
        child.skeleton.update();
      }
    });
    
    // 更新整个模型的矩阵树
    enhancedModel.model.updateMatrixWorld(true);
    
    // 应用表情
    let appliedMorphs = 0;
    
    enhancedModel.model.traverse((child) => {
      if (!(child instanceof THREE.SkinnedMesh) || !child.morphTargetInfluences) return;
      
      for (const [morphName, value] of Object.entries(frameState.morphs)) {
        if (child.morphTargetDictionary && morphName in child.morphTargetDictionary) {
          const index = child.morphTargetDictionary[morphName];
          if (typeof index === 'number') {
            child.morphTargetInfluences[index] = value;
            appliedMorphs++;
          }
        }
      }
    });
    
    // 输出调试信息
    if (appliedBones > 0 || skippedBones > 0) {
      console.log('🎭 Motion Applied:', {
        time: time.toFixed(3),
        appliedBones,
        skippedBones,
        appliedMorphs,
        firstFewBones: debugInfo.slice(0, 5)
      });
    }
    
    // 应用 IK
    if (enhancedModel.ikSolver && enhancedModel.ikSolver.length > 0) {
      for (const chain of enhancedModel.ikSolver) {
        solveIK(chain);
      }
      enhancedModel.model.traverse((child) => {
        if (child instanceof THREE.SkinnedMesh && child.skeleton) {
          child.skeleton.update();
        }
      });
      enhancedModel.model.updateMatrixWorld(true);
    }
  }

  dispose(enhancedModel: EnhancedMMDModel): void {
    enhancedModel.model.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      
      const material = mesh.material;
      if (Array.isArray(material)) {
        material.forEach(m => m.dispose());
      } else if (material) {
        material.dispose();
      }
    });
    
    if (enhancedModel.physicsWorld) {
      enhancedModel.physicsWorld.dispose();
    }
  }
}