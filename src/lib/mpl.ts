export type MplEase = 'linear' | 'smooth' | 'ease-in' | 'ease-out';

export type MplProjectMeta = {
  name: string;
  fps: number;
  duration: number;
  description?: string;
};

export type MplBoneKeyframe = {
  type: 'bone';
  target: string;
  time: number;
  position: [number, number, number];
  rotation: [number, number, number];
  ease: MplEase;
};

export type MplMorphKeyframe = {
  type: 'morph';
  target: string;
  time: number;
  value: number;
  ease: MplEase;
};

export type MplProject = {
  meta: MplProjectMeta;
  bones: MplBoneKeyframe[];
  morphs: MplMorphKeyframe[];
  raw: string;
};

export type MotionState = {
  bones: Record<string, { position: [number, number, number]; rotation: [number, number, number] }>;
  morphs: Record<string, number>;
};

const defaultProject = (): MplProject => ({
  meta: { name: 'untitled', fps: 30, duration: 4 },
  bones: [],
  morphs: [],
  raw: ''
});

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const parseNumber = (value: string | undefined, fallback = 0): number => {
  if (typeof value !== 'string') return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const normalizeEase = (value: string | undefined): MplEase => {
  if (value === 'smooth') return 'smooth';
  if (value === 'ease-in') return 'ease-in';
  if (value === 'ease-out') return 'ease-out';
  return 'linear';
};

const parseQuoted = (value: string): string => {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

const interpolate = (from: number, to: number, t: number, ease: MplEase): number => {
  const progress = clamp(t, 0, 1);
  let adjusted = progress;

  if (ease === 'smooth') {
    adjusted = progress * progress * (3 - 2 * progress);
  } else if (ease === 'ease-in') {
    adjusted = progress * progress;
  } else if (ease === 'ease-out') {
    adjusted = 1 - (1 - progress) * (1 - progress);
  }

  return from + (to - from) * adjusted;
};

const parseBoneLine = (line: string): MplBoneKeyframe | null => {
  const match = line.match(
    /^bone\s+"([^"]+)"(?:\s+at\s+([-\d.]+))?(?:\s+pos\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+))?(?:\s+rot\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+))?(?:\s+ease\s+([a-z-]+))?$/i
  );

  if (!match) return null;

  return {
    type: 'bone',
    target: match[1],
    time: parseNumber(match[2], 0),
    position: [parseNumber(match[3], 0), parseNumber(match[4], 0), parseNumber(match[5], 0)],
    rotation: [parseNumber(match[6], 0), parseNumber(match[7], 0), parseNumber(match[8], 0)],
    ease: normalizeEase(match[9])
  };
};

const parseMorphLine = (line: string): MplMorphKeyframe | null => {
  const match = line.match(/^morph\s+"([^"]+)"(?:\s+at\s+([-\d.]+))?(?:\s+value\s+([-\d.]+))?(?:\s+ease\s+([a-z-]+))?$/i);

  if (!match) return null;

  return {
    type: 'morph',
    target: match[1],
    time: parseNumber(match[2], 0),
    value: clamp(parseNumber(match[3], 0), 0, 1),
    ease: normalizeEase(match[4])
  };
};

export function parseMpl(raw: string): MplProject {
  const project = defaultProject();
  project.raw = raw;

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }

    if (trimmed.startsWith('@project ')) {
      const nameMatch = trimmed.match(/name\s*=\s*("[^"]+"|[^\s]+)/i);
      if (nameMatch) project.meta.name = parseQuoted(nameMatch[1]);
      continue;
    }

    if (trimmed.startsWith('@description ')) {
      project.meta.description = trimmed.slice('@description '.length).trim();
      continue;
    }

    if (trimmed.startsWith('@fps ')) {
      project.meta.fps = Math.max(1, parseNumber(trimmed.slice(5), 30));
      continue;
    }

    if (trimmed.startsWith('@duration ')) {
      project.meta.duration = Math.max(0.1, parseNumber(trimmed.slice(10), 4));
      continue;
    }

    const bone = parseBoneLine(trimmed);
    if (bone) {
      project.bones.push(bone);
      continue;
    }

    const morph = parseMorphLine(trimmed);
    if (morph) {
      project.morphs.push(morph);
    }
  }

  project.bones.sort((left, right) => left.time - right.time);
  project.morphs.sort((left, right) => left.time - right.time);
  return project;
}

export function serializeMpl(project: MplProject): string {
  const lines = [
    `@project name="${project.meta.name}"`,
    `@fps ${project.meta.fps}`,
    `@duration ${project.meta.duration}`
  ];

  if (project.meta.description) {
    lines.push(`@description ${project.meta.description}`);
  }

  if (project.bones.length > 0) {
    lines.push('@bones');
    for (const bone of project.bones) {
      lines.push(
        `bone "${bone.target}" at ${bone.time.toFixed(3)} pos ${bone.position.map((value) => value.toFixed(3)).join(' ')} rot ${bone.rotation.map((value) => value.toFixed(3)).join(' ')} ease ${bone.ease}`
      );
    }
  }

  if (project.morphs.length > 0) {
    lines.push('@morphs');
    for (const morph of project.morphs) {
      lines.push(`morph "${morph.target}" at ${morph.time.toFixed(3)} value ${morph.value.toFixed(3)} ease ${morph.ease}`);
    }
  }

  lines.push('@end');
  return lines.join('\n');
}

function sampleTarget<T extends { time: number; ease: MplEase }>(items: T[], time: number): { previous: T | null; next: T | null } {
  if (items.length === 0) return { previous: null, next: null };

  let previous: T | null = items[0];
  let next: T | null = items[items.length - 1];

  for (const item of items) {
    if (item.time <= time) previous = item;
    if (item.time >= time) {
      next = item;
      break;
    }
  }

  return { previous, next };
}

export function evaluateMotion(project: MplProject, time: number): MotionState {
  const bones: MotionState['bones'] = {};
  const morphs: MotionState['morphs'] = {};
  const timeline = clamp(time, 0, Math.max(project.meta.duration, 0.001));

  const groupedBones = new Map<string, MplBoneKeyframe[]>();
  for (const bone of project.bones) {
    const current = groupedBones.get(bone.target) ?? [];
    current.push(bone);
    groupedBones.set(bone.target, current);
  }

  const groupedMorphs = new Map<string, MplMorphKeyframe[]>();
  for (const morph of project.morphs) {
    const current = groupedMorphs.get(morph.target) ?? [];
    current.push(morph);
    groupedMorphs.set(morph.target, current);
  }

  for (const [target, items] of groupedBones) {
    const { previous, next } = sampleTarget(items, timeline);
    if (!previous && !next) continue;
    if (previous && next && previous === next) {
      bones[target] = { position: previous.position, rotation: previous.rotation };
      continue;
    }

    if (!previous || !next) {
      const keyframe = previous ?? next;
      if (keyframe) bones[target] = { position: keyframe.position, rotation: keyframe.rotation };
      continue;
    }

    const range = Math.max(next.time - previous.time, 0.0001);
    const progress = (timeline - previous.time) / range;
    const position: [number, number, number] = [0, 1, 2].map((index) => interpolate(previous.position[index], next.position[index], progress, next.ease)) as [number, number, number];
    const rotation: [number, number, number] = [0, 1, 2].map((index) => interpolate(previous.rotation[index], next.rotation[index], progress, next.ease)) as [number, number, number];
    bones[target] = { position, rotation };
  }

  for (const [target, items] of groupedMorphs) {
    const { previous, next } = sampleTarget(items, timeline);
    if (!previous && !next) continue;
    if (previous && next && previous === next) {
      morphs[target] = previous.value;
      continue;
    }

    if (!previous || !next) {
      const keyframe = previous ?? next;
      if (keyframe) morphs[target] = keyframe.value;
      continue;
    }

    const range = Math.max(next.time - previous.time, 0.0001);
    const progress = (timeline - previous.time) / range;
    morphs[target] = interpolate(previous.value, next.value, progress, next.ease);
  }

  return { bones, morphs };
}

export function createStarterMpl(prompt = '请生成一个简洁的舞步动画'): string {
  return [
    '@project name="local-mmd-demo"',
    '@fps 30',
    '@duration 4',
    `@description ${prompt}`,
    '@bones',
    'bone "センター" at 0 pos 0 0 0 rot 0 0 0 ease linear',
    'bone "センター" at 1.0 pos 0 0.15 0 rot 0 0 0 ease smooth',
    'bone "センター" at 2.0 pos 0 0 0 rot 0 8 0 ease smooth',
    'bone "センター" at 3.0 pos 0 0.12 0 rot 0 -8 0 ease smooth',
    '@morphs',
    'morph "smile" at 1.0 value 0.65 ease smooth',
    'morph "smile" at 3.0 value 0.15 ease smooth',
    '@end'
  ].join('\n');
}

export function summarizeProject(project: MplProject): string {
  return `${project.bones.length} bone keyframes, ${project.morphs.length} morph keyframes, ${project.meta.fps} fps, ${project.meta.duration}s`;
}
