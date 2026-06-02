import { z } from 'zod';
import { createStarterMpl } from './mpl';

export const RECOMMENDED_OPENROUTER_MODEL = 'openrouter/owl-alpha';

const DEFAULT_BONE_TARGETS = [
  'センター', '上半身', '上半身2', '下半身', '首', '頭',
  '右腕', '左腕', '右手', '左手', '右手首', '左手首', '右ひじ', '左ひじ', '右肩', '左肩',
  '右足', '左足', '右つま先', '左つま先'
];
const DEFAULT_MORPH_TARGETS = ['smile', 'blink', 'angry'];

export type GenerateModelContext = {
  modelName?: string;
  boneNames?: string[];
  morphNames?: string[];
};

const GenerateSchema = z.object({
  prompt: z.string().min(1),
  apiKey: z.string().optional().or(z.literal('')),
  modelContext: z
    .object({
      modelName: z.string().optional(),
      boneNames: z.array(z.string()).optional(),
      morphNames: z.array(z.string()).optional()
    })
    .optional()
});

export type GenerateRequest = z.infer<typeof GenerateSchema>;

function dedupeNames(names: string[] | undefined, max = 24): string[] {
  if (!names?.length) return [];
  const unique = Array.from(
    new Set(
      names
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
  return unique.slice(0, max);
}

function containsAlias(source: string, aliases: string[]): boolean {
  const text = source.toLowerCase();
  return aliases.some((alias) => text.includes(alias.toLowerCase()));
}

function pickTarget(available: string[], aliases: string[], fallback: string): string {
  const found = available.find((name) => containsAlias(name, aliases));
  return found ?? fallback;
}

function buildSystemPrompt(modelContext?: GenerateModelContext): string {
  const availableBones = dedupeNames(modelContext?.boneNames, 30);
  const availableMorphs = dedupeNames(modelContext?.morphNames, 18);

  const modelContextText = [
    modelContext?.modelName ? `当前模型: ${modelContext.modelName}` : '',
    availableBones.length ? `可用骨骼(优先使用): ${availableBones.join(', ')}` : `推荐骨骼: ${DEFAULT_BONE_TARGETS.join(', ')}`,
    availableMorphs.length ? `可用表情(优先使用): ${availableMorphs.join(', ')}` : `推荐表情: ${DEFAULT_MORPH_TARGETS.join(', ')}`
  ]
    .filter(Boolean)
    .join('\n');

  return `
你是一个MMD动作脚本生成器，只输出MPL（Motion Prompt Language）代码。你的输出必须能被下面的解析器正确解析，不要输出任何解释、注释或Markdown格式。

MPL语法示例：
@project name="示例动作"
@fps 30
@duration 3.0
@description 模型轻轻点头
@bones
bone "頭" at 0.0 pos 0 0 0 rot 0 0 0 ease linear
bone "頭" at 1.0 pos 0 0 0 rot 15 0 0 ease smooth
bone "頭" at 2.5 pos 0 0 0 rot 0 0 0 ease smooth
@morphs
morph "smile" at 0.5 value 0.8 ease smooth
morph "smile" at 2.0 value 0.0 ease smooth
@end

必须遵守（严格）：
1) 仅使用模型可用骨骼/表情名称；如果传入了可用列表，禁止使用列表外的名称。
2) 输出至少 8 条 \`bone\` 关键帧（可分布在多骨骼上），关键帧时间须在 \`0\` 到 \`@duration\` 内。
3) 至少 3 个不同骨骼应在时间线上出现明显变化（旋转或位移），且每个变化量（位置或角度）应超过轻微阈值（例如角度 > 6 度或位置 > 0.02）。
4) \`rot\` 使用角度制；\`pos\`/\`rot\` 必须填入三轴数值；数值应合理（角度通常在 -90 到 90 之间）。
5) 输出必须以 \`@project\` 开始，以 \`@end\` 结束，且不要添加其他文本说明或代码块标记。
6) 如果希望动作包含手臂、肩膀或腿部的明显动作，请在输出中给这些骨骼至少两帧非零 \`rot\` 值（例如手臂 20-60 度范围）。

${modelContextText}

根据用户提示词生成自然、可驱动、节奏清晰的动作。只输出 MPL，不要有其他任何文字。
`.trim();
}

function cleanMplOutput(raw: string): string {
  // 去除 markdown 代码块标记
  let cleaned = raw.replace(/```(?:mpl|json)?\s*|```/g, '');
  // 按行拆分，寻找第一个以 @project 开头的行
  const lines = cleaned.split(/\r?\n/);
  const startIdx = lines.findIndex(l => l.trim().startsWith('@project'));
  if (startIdx !== -1) {
    cleaned = lines.slice(startIdx).join('\n');
  }
  // 截断 @end 之后的内容
  const endIdx = cleaned.lastIndexOf('@end');
  if (endIdx !== -1) {
    cleaned = cleaned.slice(0, endIdx + 4);
  }
  return cleaned.trim();
}

export function buildFallback(prompt: string, modelContext?: GenerateModelContext): string {
  const seed = Array.from(prompt).reduce((acc, char) => (acc * 33 + char.charCodeAt(0)) >>> 0, 5381);
  const duration = 3.0 + (seed % 7) * 0.45;
  const yAmp = 0.06 + ((seed >> 3) % 9) * 0.02;
  const yawAmp = 3 + ((seed >> 7) % 14);
  const armAmp = 10 + ((seed >> 11) % 28);
  const stepAmp = 0.04 + ((seed >> 15) % 6) * 0.015;
  const leanAmp = 2 + ((seed >> 19) % 6);
  const useSmile = /笑|开心|可爱|轻快|元气|happy|smile/i.test(prompt);
  const useAngry = /怒|生气|愤怒|angry|power/i.test(prompt);
  const useBlink = /眨|blink|可爱|俏皮/i.test(prompt);
  const useJump = /跳|跃|jump|dance|舞/i.test(prompt);
  const useTurn = /转|旋|turn|spin/i.test(prompt);
  const useLean = /倾|俯|lean|bow|礼/i.test(prompt);

  const availableBones = dedupeNames(modelContext?.boneNames, 64);
  const availableMorphs = dedupeNames(modelContext?.morphNames, 32);

  const centerBone = pickTarget(availableBones, ['センター', 'center', 'root', 'hips'], 'センター');
  const lowerBodyBone = pickTarget(availableBones, ['下半身', 'lower', 'pelvis', 'hip'], '下半身');
  const upperBodyBone = pickTarget(availableBones, ['上半身', 'upper', 'spine', 'chest'], '上半身');
  const rightArmBone = pickTarget(availableBones, ['右腕', 'rightarm', 'arm_r'], '右腕');
  const leftArmBone = pickTarget(availableBones, ['左腕', 'leftarm', 'arm_l'], '左腕');
  const rightLegBone = pickTarget(availableBones, ['右足', 'rightleg', 'leg_r'], '右足');
  const leftLegBone = pickTarget(availableBones, ['左足', 'leftleg', 'leg_l'], '左足');
  const smileMorph = pickTarget(availableMorphs, ['smile', '笑', 'happy'], 'smile');
  const angryMorph = pickTarget(availableMorphs, ['angry', '怒'], 'angry');
  const blinkMorph = pickTarget(availableMorphs, ['blink', 'まばたき', 'eyeclose'], 'blink');

  const centerY1 = useJump ? yAmp * 2.4 : yAmp * 1.2;
  const centerY2 = useJump ? yAmp * 0.3 : yAmp * 0.8;
  const yaw1 = useTurn ? yawAmp : yawAmp * 0.5;
  const yaw2 = useTurn ? -yawAmp : -yawAmp * 0.5;
  const lean1 = useLean ? leanAmp : leanAmp * 0.4;
  const lean2 = useLean ? -leanAmp : -leanAmp * 0.4;
  const t1 = Number((duration * 0.24).toFixed(3));
  const t2 = Number((duration * 0.48).toFixed(3));
  const t3 = Number((duration * 0.74).toFixed(3));
  const t4 = Number((duration * 0.9).toFixed(3));

  const lines = [
    '@project name="local-mmd-fallback"',
    '@fps 30',
    `@duration ${duration.toFixed(2)}`,
    `@description ${prompt}`,
    '@bones',
    `bone "${centerBone}" at 0 pos 0 0 0 rot 0 0 0 ease linear`,
    `bone "${centerBone}" at ${t1} pos 0 ${centerY1.toFixed(3)} 0 rot 0 ${yaw1.toFixed(2)} 0 ease smooth`,
    `bone "${centerBone}" at ${t2} pos 0 ${centerY2.toFixed(3)} 0 rot 0 ${yaw2.toFixed(2)} 0 ease smooth`,
    `bone "${centerBone}" at ${t3} pos 0 ${(centerY1 * 0.6).toFixed(3)} 0 rot 0 ${(yaw1 * 0.6).toFixed(2)} 0 ease smooth`,
    `bone "${lowerBodyBone}" at 0 pos 0 0 0 rot 0 0 0 ease linear`,
    `bone "${lowerBodyBone}" at ${t1} pos 0 0 0 rot 0 ${(-yaw1 * 0.3).toFixed(2)} 0 ease smooth`,
    `bone "${lowerBodyBone}" at ${t2} pos 0 0 0 rot 0 ${(-yaw2 * 0.3).toFixed(2)} 0 ease smooth`,
    `bone "${lowerBodyBone}" at ${t4} pos 0 0 0 rot 0 0 0 ease smooth`,
    `bone "${upperBodyBone}" at ${t1} pos 0 0 0 rot ${lean1.toFixed(2)} 0 0 ease smooth`,
    `bone "${upperBodyBone}" at ${t2} pos 0 0 0 rot ${lean2.toFixed(2)} 0 0 ease smooth`,
    `bone "${upperBodyBone}" at ${t4} pos 0 0 0 rot 0 0 0 ease smooth`,
    `bone "${rightArmBone}" at ${t1} pos 0 0 0 rot 0 0 ${(-armAmp).toFixed(2)} ease smooth`,
    `bone "${leftArmBone}" at ${t1} pos 0 0 0 rot 0 0 ${(armAmp).toFixed(2)} ease smooth`,
    `bone "${rightArmBone}" at ${t2} pos 0 0 0 rot 0 0 ${(armAmp * 0.6).toFixed(2)} ease smooth`,
    `bone "${leftArmBone}" at ${t2} pos 0 0 0 rot 0 0 ${(-armAmp * 0.6).toFixed(2)} ease smooth`,
    `bone "${rightLegBone}" at ${t1} pos 0 ${(-stepAmp).toFixed(3)} 0 rot 0 0 0 ease smooth`,
    `bone "${leftLegBone}" at ${t2} pos 0 ${stepAmp.toFixed(3)} 0 rot 0 0 0 ease smooth`,
    `bone "${rightLegBone}" at ${t4} pos 0 0 0 rot 0 0 0 ease smooth`,
    `bone "${leftLegBone}" at ${t4} pos 0 0 0 rot 0 0 0 ease smooth`
  ];

  lines.push('@morphs');
  if (useAngry) {
    lines.push(`morph "${angryMorph}" at ${t1} value 0.65 ease smooth`);
    lines.push(`morph "${angryMorph}" at ${t3} value 0.15 ease smooth`);
  }
  if (useBlink) {
    lines.push(`morph "${blinkMorph}" at ${t2} value 0.95 ease ease-in`);
    lines.push(`morph "${blinkMorph}" at ${(t2 + 0.18).toFixed(3)} value 0.0 ease ease-out`);
  }
  if (!useSmile && !useAngry && !useBlink) {
    lines.push(`morph "${smileMorph}" at ${t2} value 0.3 ease smooth`);
  }

  lines.push('@end');
  return lines.join('\n');
}

export async function generateMplWithOpenRouter(input: GenerateRequest): Promise<{ mpl: string; model: string }> {
  const parsed = GenerateSchema.parse(input);
  const apiKey = parsed.apiKey || process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL || RECOMMENDED_OPENROUTER_MODEL;

  if (!apiKey) {
    return { mpl: buildFallback(parsed.prompt, parsed.modelContext), model };
  }

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': process.env.OPENROUTER_HTTP_REFERER ?? 'http://localhost:3000',
      'X-Title': process.env.OPENROUTER_APP_TITLE ?? 'MMD Assistant'
    },
    body: JSON.stringify({
      model,
      temperature: 0.45,
      max_tokens: 1200,
      messages: [
        { role: 'system', content: buildSystemPrompt(parsed.modelContext) },
        {
          role: 'user',
          content: [
            '请根据以下描述生成MPL脚本：',
            parsed.prompt,
            /招手|挥手|wave|手臂|手腕|肩膀/i.test(parsed.prompt)
              ? '本次动作明确需要手臂/肩膀/手腕参与，请至少输出右肩/左肩、右ひじ/左ひじ、右手/左手、右手首/左手首中的若干骨骼的非零 rot 关键帧。'
              : '',
            /转身|旋转|turn|spin/i.test(parsed.prompt)
              ? '本次动作明确需要转身，请至少输出センター、下半身、上半身中的一个或多个骨骼的明显 yaw（Y轴）旋转关键帧。'
              : '',
            parsed.modelContext?.modelName ? `模型名：${parsed.modelContext.modelName}` : '',
            parsed.modelContext?.boneNames?.length
              ? `请优先使用这些骨骼：${dedupeNames(parsed.modelContext.boneNames, 24).join(', ')}`
              : '',
            parsed.modelContext?.morphNames?.length
              ? `如需表情，请从这些表情中选择：${dedupeNames(parsed.modelContext.morphNames, 16).join(', ')}`
              : ''
          ]
            .filter(Boolean)
            .join('\n')
        }
      ]
    })
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`OpenRouter request failed: ${response.status} ${detail}`);
  }

  const data = await response.json() as {
    choices?: Array<{ message?: { content?: string } }>;
  };

  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('OpenRouter returned an empty script.');
  }

  // 清洗输出，去除 markdown 和多余文字
  const cleanedMpl = cleanMplOutput(content);

  return { mpl: cleanedMpl, model };
}