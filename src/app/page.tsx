'use client';

import { useEffect, useMemo, useState } from 'react';
import { PmxViewer } from '@/components/pmx-viewer';
import type { ModelMotionProfile } from '@/components/mmd-viewer';
import { parsePmxFolderInput, pmxFileAtRelativePath, type PmxFolderInputResult } from 'reze-engine';
import { createStarterMpl, parseMpl, summarizeProject } from '@/lib/mpl';
import type { MplProject } from '@/lib/mpl';
import { buildVmdFromMpl } from '@/lib/vmd';

export default function HomePage() {
  const [folderFiles, setFolderFiles] = useState<File[]>([]);
  const [selectedPmxPath, setSelectedPmxPath] = useState<string | null>(null);
  const [folderStatus, setFolderStatus] = useState('等待选择 PMX 文件夹');
  const [prompt, setPrompt] = useState('让模型做一个轻快的招手和转身动作，整体风格自然、适合展示。');
  const [mplText, setMplText] = useState(createStarterMpl(prompt));
  const [motion, setMotion] = useState<MplProject>(() => parseMpl(createStarterMpl(prompt)));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [status, setStatus] = useState('等待选择 PMX 文件夹');
  const [modelProfile, setModelProfile] = useState<ModelMotionProfile | null>(null);

  const folderInputResult = useMemo<PmxFolderInputResult | null>(() => {
    if (folderFiles.length === 0) return null;
    const fileList = {
      length: folderFiles.length,
      item: (index: number) => folderFiles[index] ?? null,
      [Symbol.iterator]: function* () {
        yield* folderFiles;
      }
    } as unknown as FileList;
    return parsePmxFolderInput(fileList);
  }, [folderFiles]);

  const modelFile = useMemo(() => {
    if (folderFiles.length === 0) return null;
    if (selectedPmxPath) {
      return pmxFileAtRelativePath(folderFiles, selectedPmxPath) ?? null;
    }
    return folderFiles.find((file) => file.name.toLowerCase().endsWith('.pmx')) ?? null;
  }, [folderFiles, selectedPmxPath]);

  const textureFiles = useMemo(() => {
    if (!modelFile) {
      return folderFiles.filter((file) => !file.name.toLowerCase().endsWith('.pmx'));
    }
    return folderFiles.filter((file) => file !== modelFile && !file.name.toLowerCase().endsWith('.pmx'));
  }, [folderFiles, modelFile]);

  const handleFolderUpload = (files: FileList | null) => {
    const parsed = parsePmxFolderInput(files);

    setError('');
    setModelProfile(null);

    if (parsed.status === 'empty') {
      setFolderFiles([]);
      setSelectedPmxPath(null);
      setStatus('文件夹为空，请选择包含 PMX 的文件夹');
      setFolderStatus('文件夹为空');
      return;
    }

    if (parsed.status === 'not_directory') {
      setFolderFiles([]);
      setSelectedPmxPath(null);
      setStatus('请选择文件夹而不是单个文件');
      setFolderStatus('请使用文件夹导入');
      return;
    }

    if (parsed.status === 'no_pmx') {
      setFolderFiles([]);
      setSelectedPmxPath(null);
      setStatus('文件夹中未找到 PMX 文件');
      setFolderStatus('未找到 PMX 文件');
      return;
    }

    const filesArray = Array.from(files ?? []);
    setFolderFiles(filesArray);

    if (parsed.status === 'single') {
      const pmxPath = (parsed.pmxFile as File & { webkitRelativePath?: string }).webkitRelativePath || parsed.pmxFile.name;
      setSelectedPmxPath(pmxPath);
      setStatus(`已选择文件夹：${parsed.pmxFile.name}`);
      setFolderStatus(`单个 PMX：${parsed.pmxFile.name}`);
      return;
    }

    const nextPath = parsed.pmxRelativePaths[0] ?? null;
    setSelectedPmxPath(nextPath);
    setStatus(`文件夹中包含多个 PMX，默认选择：${nextPath ?? '未选择'}`);
    setFolderStatus(`检测到 ${parsed.pmxRelativePaths.length} 个 PMX 文件`);
  };

  const handlePmxSelection = (relativePath: string) => {
    setSelectedPmxPath(relativePath);
    setStatus(`已切换 PMX：${relativePath}`);
  };

  useEffect(() => {
    setMotion(parseMpl(mplText));
  }, [mplText]);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const delta = (now - last) / 1000;
      last = now;
      if (playing) {
        setTime((current) => {
          const duration = Math.max(motion.meta.duration, 0.1);
          const next = current + delta * speed;
          return next % duration;
        });
      }
      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [playing, motion.meta.duration, speed]);

  const motionSummary = useMemo(() => summarizeProject(motion), [motion]);

  const onGenerate = async () => {
    setLoading(true);
    setError('');

    try {
      const response = await fetch('/api/generate-mpl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          modelContext: modelProfile
            ? {
                modelName: modelProfile.modelName,
                boneNames: modelProfile.boneNames,
                morphNames: modelProfile.morphNames
              }
            : undefined
        })
      });

      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new Error(data.error || 'MPL 生成失败');
      }

      setMplText(data.mpl);
      setMotion(parseMpl(data.mpl));
      setTime(0);
    } catch (generationError) {
      setError(generationError instanceof Error ? generationError.message : '未知错误');
      setMplText(createStarterMpl(prompt));
      setMotion(parseMpl(createStarterMpl(prompt)));
    } finally {
      setLoading(false);
    }
  };

  const onExport = () => {
    const vmdBytes = buildVmdFromMpl(motion, modelFile?.name);
    const baseName = (modelFile?.name ?? motion.meta.name ?? 'mmd-motion').replace(/\.[^/.]+$/, '');
    const outputBytes = new Uint8Array(vmdBytes.length);
    outputBytes.set(vmdBytes);
    const blob = new Blob([outputBytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${baseName || 'mmd-motion'}.vmd`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="min-h-screen bg-mesh-gradient text-slate-100">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 lg:px-8">
        <section className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="rounded-[2rem] border border-white/10 bg-white/6 p-6 shadow-glow backdrop-blur-xl">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.4em] text-aqua-400/80">Local PMX Motion Studio</p>
                <h1 className="mt-3 text-4xl font-semibold tracking-tight text-balance text-white sm:text-5xl">
                  提示词生成 MPL，实时驱动 PMX 预览
                </h1>
                <p className="mt-3 text-sm text-slate-300">{status}</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-slate-300">
                {motionSummary}
              </div>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <label className="space-y-2 text-sm md:col-span-2">
                <span className="text-slate-200">PMX 文件夹导入</span>
                <input
                  type="file"
                  multiple
                  webkitdirectory="true"
                  className="w-full rounded-2xl border border-white/10 bg-slate-950/60 px-4 py-3 text-sm text-slate-200 outline-none file:mr-4 file:rounded-full file:border-0 file:bg-ember-500 file:px-4 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-ember-600"
                  onChange={(event) => handleFolderUpload(event.target.files)}
                />
                <p className="text-xs text-slate-400">请选择包含 PMX、纹理和相关资源的整个文件夹，系统会自动识别 PMX 并加载其同目录资源。</p>
              </label>

              <div className="rounded-2xl border border-white/10 bg-slate-950/50 p-4 md:col-span-2">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">已导入文件夹</h3>
                    <p className="text-xs text-slate-400">{folderStatus}</p>
                  </div>
                  <div className="text-xs text-slate-400">{folderFiles.length} 个文件</div>
                </div>

                {folderInputResult?.status === 'multiple' ? (
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-slate-400">选择 PMX：</span>
                    {folderInputResult.pmxRelativePaths.map((path) => (
                      <button
                        key={path}
                        type="button"
                        onClick={() => handlePmxSelection(path)}
                        className={`rounded-full border px-3 py-1 text-xs transition ${selectedPmxPath === path
                          ? 'border-aqua-400/50 bg-aqua-500/20 text-aqua-100'
                          : 'border-white/10 bg-white/5 text-slate-200 hover:bg-white/10'
                          }`}
                      >
                        {path}
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="grid gap-2 text-xs text-slate-300 sm:grid-cols-2">
                  <div className="rounded-xl border border-white/10 bg-black/25 px-3 py-2">PMX: {modelFile?.name ?? '未选择'}</div>
                  <div className="rounded-xl border border-white/10 bg-black/25 px-3 py-2">纹理/资源: {textureFiles.length}</div>
                </div>
              </div>
            </div>

            <label className="mt-4 block space-y-2 text-sm">
              <span className="text-slate-200">动作提示词</span>
              <textarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                rows={6}
                className="w-full rounded-[1.5rem] border border-white/10 bg-slate-950/60 px-4 py-3 text-sm leading-7 text-slate-100 outline-none placeholder:text-slate-500"
                placeholder="描述你希望模型如何移动、情绪如何变化、节奏如何控制"
              />
            </label>

            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onGenerate}
                disabled={loading}
                className="rounded-full bg-ember-500 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-ember-500/20 transition hover:bg-ember-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? '生成中...' : '调用模型生成 MPL'}
              </button>
              <button
                type="button"
                onClick={() => setMplText(createStarterMpl(prompt))}
                className="rounded-full border border-white/15 bg-white/5 px-6 py-3 text-sm font-semibold text-slate-100 transition hover:bg-white/10"
              >
                重置为本地模板
              </button>
              <button
                type="button"
                onClick={onExport}
                className="rounded-full border border-aqua-400/30 bg-aqua-500/10 px-6 py-3 text-sm font-semibold text-aqua-100 transition hover:bg-aqua-500/20"
              >
                导出 VMD
              </button>
            </div>

            {error ? (
              <p className="mt-4 rounded-2xl border border-amber-400/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">{error}</p>
            ) : null}
          </div>

          <div className="rounded-[2rem] border border-white/10 bg-black/20 p-6 shadow-glow backdrop-blur-xl">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-lg font-semibold text-white">运行控制</h2>
              <div className="flex items-center gap-3 text-sm text-slate-300">
                <button
                  type="button"
                  onClick={() => setPlaying((value) => !value)}
                  className="rounded-full border border-white/10 bg-white/5 px-4 py-2 transition hover:bg-white/10"
                >
                  {playing ? '暂停' : '播放'}
                </button>
                <button
                  type="button"
                  onClick={() => setTime(0)}
                  className="rounded-full border border-white/10 bg-white/5 px-4 py-2 transition hover:bg-white/10"
                >
                  回到起点
                </button>
              </div>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <label className="space-y-2 text-sm">
                <span className="text-slate-200">当前进度</span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(motion.meta.duration, 0.1)}
                  step={0.01}
                  value={time}
                  onChange={(event) => {
                    setPlaying(false);
                    setTime(Number(event.target.value));
                  }}
                  className="w-full"
                />
                <div className="flex justify-between text-xs text-slate-400">
                  <span>{time.toFixed(2)}s</span>
                  <span>{motion.meta.duration.toFixed(2)}s</span>
                </div>
              </label>

              <label className="space-y-2 text-sm">
                <span className="text-slate-200">播放速度</span>
                <input
                  type="range"
                  min={0.25}
                  max={2}
                  step={0.05}
                  value={speed}
                  onChange={(event) => setSpeed(Number(event.target.value))}
                  className="w-full"
                />
                <div className="text-xs text-slate-400">{speed.toFixed(2)}x</div>
              </label>
            </div>

            <div className="mt-6 grid gap-4 md:grid-cols-2">
              <div className="rounded-3xl border border-white/10 bg-slate-950/40 p-4">
                <h3 className="mb-3 text-sm font-semibold text-slate-100">MPL 脚本</h3>
                <textarea
                  value={mplText}
                  onChange={(event) => setMplText(event.target.value)}
                  rows={16}
                  className="h-[420px] w-full resize-none rounded-2xl border border-white/10 bg-black/30 p-4 font-mono text-xs leading-6 text-emerald-100 outline-none"
                />
              </div>

              <div className="rounded-3xl border border-white/10 bg-slate-950/40 p-4">
                <h3 className="mb-3 text-sm font-semibold text-slate-100">标准动作数据</h3>
                <pre className="h-[420px] overflow-auto rounded-2xl border border-white/10 bg-black/30 p-4 text-xs leading-6 text-slate-200">
                  {JSON.stringify(motion, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        </section>

        <section className="grid gap-6">
          <PmxViewer
            modelFile={modelFile}
            textureFiles={textureFiles}
            motion={motion}
            playing={playing}
            scrubTime={time}
            speed={speed}
            onStatusChange={setStatus}
            onModelProfileChange={setModelProfile}
          />
        </section>
      </div>
    </main>
  );
}
