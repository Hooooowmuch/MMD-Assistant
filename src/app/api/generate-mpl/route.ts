import { NextResponse } from 'next/server';
import { generateMplWithOpenRouter, buildFallback } from '@/lib/openrouter';  // 导入 buildFallback
import { parseMpl, type MplProject } from '@/lib/mpl';

export const runtime = 'nodejs';

function hasMeaningfulMotion(project: MplProject): boolean {
  if (project.bones.length === 0) return false;

  const epsilon = 1e-4;
  let nonZeroFrames = 0;

  for (const frame of project.bones) {
    const posEnergy = Math.abs(frame.position[0]) + Math.abs(frame.position[1]) + Math.abs(frame.position[2]);
    const rotEnergy = Math.abs(frame.rotation[0]) + Math.abs(frame.rotation[1]) + Math.abs(frame.rotation[2]);
    if (posEnergy + rotEnergy > epsilon) {
      nonZeroFrames++;
    }
  }

  // 至少有少量非零关键帧，否则视为静止动作
  if (nonZeroFrames < 3) {
    return false;
  }

  // 进一步检查：至少存在一个骨骼在时间上发生了明显变化
  const byTarget = new Map<string, Array<{ pos: [number, number, number]; rot: [number, number, number] }>>();
  for (const frame of project.bones) {
    const current = byTarget.get(frame.target) ?? [];
    current.push({ pos: frame.position, rot: frame.rotation });
    byTarget.set(frame.target, current);
  }

  for (const frames of byTarget.values()) {
    if (frames.length < 2) continue;
    const first = frames[0];
    for (let i = 1; i < frames.length; i++) {
      const item = frames[i];
      const delta =
        Math.abs(item.pos[0] - first.pos[0]) +
        Math.abs(item.pos[1] - first.pos[1]) +
        Math.abs(item.pos[2] - first.pos[2]) +
        Math.abs(item.rot[0] - first.rot[0]) +
        Math.abs(item.rot[1] - first.rot[1]) +
        Math.abs(item.rot[2] - first.rot[2]);
      if (delta > 0.35) {
        return true;
      }
    }
  }

  return false;
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const result = await generateMplWithOpenRouter(body);
    // 如果后端传来了模型上下文，我们先尝试把生成结果中的目标名映射到模型实际可用的骨骼/表情名，减少名称不匹配问题
    function mapTargetsInMpl(raw: string, modelContext?: { boneNames?: string[]; morphNames?: string[] }) {
      if (!modelContext) return raw;
      const boneCandidates = modelContext.boneNames ?? [];
      const morphCandidates = modelContext.morphNames ?? [];

      const normalize = (s: string) => s.toLowerCase().normalize('NFKC').replace(/\s+/g, '').replace(/[_.\-]/g, '');

      const boneNorms = boneCandidates.map(b => ({ raw: b, norm: normalize(b) }));
      const morphNorms = morphCandidates.map(m => ({ raw: m, norm: normalize(m) }));

      return raw.replace(/(bone|morph)\s+"([^"]+)"/g, (m, kind, name) => {
        const n = normalize(name);
        const pool = kind === 'bone' ? boneNorms : morphNorms;
        // exact
        let found = pool.find(p => p.norm === n);
        if (!found) {
          // contains
          found = pool.find(p => p.norm.includes(n) || n.includes(p.norm));
        }
        if (!found) {
          // partial token match
          const tokens = n.split(/(?<=\D)(?=\d)|(?<=\d)(?=\D)|(?=[A-Za-z]{2,})/g).filter(Boolean);
          found = pool.find(p => tokens.some(t => p.norm.includes(t) || t.includes(p.norm)));
        }
        if (found) return `${kind} "${found.raw}"`;
        return m;
      });
    }

    const mappedRaw = mapTargetsInMpl(result.mpl, body.modelContext);
    let parsed = parseMpl(mappedRaw);

    // 如果解析出的动作无关键帧，或关键帧几乎全为零（静止动作），则使用 fallback
    if ((parsed.bones.length === 0 && parsed.morphs.length === 0) || !hasMeaningfulMotion(parsed)) {
      console.warn('Generated MPL is empty/static, using fallback for prompt:', body.prompt);
      const fallbackMpl = buildFallback(body.prompt, body.modelContext);
      parsed = parseMpl(fallbackMpl);
      return NextResponse.json({
        ok: true,
        model: result.model + ' (motion-validated-fallback)',
        mpl: fallbackMpl,
        motion: parsed
      });
    }

    return NextResponse.json({
      ok: true,
      model: result.model,
      mpl: result.mpl,
      motion: parsed
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}