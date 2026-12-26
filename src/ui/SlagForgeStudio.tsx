import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bone,
  Box,
  Crosshair,
  Download,
  Grid,
  RotateCcw,
  User,
} from 'lucide-react';
import { installBrowserBridge } from '../api/browserBridge';
import type { AnimationSpec, AssetBlueprint } from '../core/blueprint';
import { compileBlueprint } from '../core/compiler';
import { exportCompiledAssetToGLB } from '../core/exporter';
import { cloneBlueprint, PRESET_BLUEPRINTS } from '../core/presets';
import { AnimationPlayerBar } from './AnimationPlayerBar';
import { LeftControlsPanel } from './LeftControlsPanel';
import { RightInspectorPanel } from './RightInspectorPanel';
import { Viewport3D, type ViewportToggles } from './Viewport3D';

export function SlagForgeStudio() {
  const [activePresetId, setActivePresetId] = useState<string>(PRESET_BLUEPRINTS[0].id);
  const [blueprint, setBlueprint] = useState<AssetBlueprint>(() =>
    cloneBlueprint(PRESET_BLUEPRINTS[0].blueprint)
  );
  const [toggles, setToggles] = useState<ViewportToggles>({
    showHumanRef: true,
    showWireframe: false,
    showSkeleton: false,
    showColliders: false,
    showSockets: false,
  });

  const [activeClipName, setActiveClipName] = useState<string | null>(
    PRESET_BLUEPRINTS[0].blueprint.animations[0]?.name ?? null
  );
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [resetCameraNonce, setResetCameraNonce] = useState<number>(0);
  const [exporting, setExporting] = useState<boolean>(false);
  const [mobileTab, setMobileTab] = useState<'viewport' | 'controls' | 'inspector'>('viewport');
  const [exportBanner, setExportBanner] = useState<string | null>(null);

  // Compile deterministic 3D asset whenever Blueprint changes
  const compiledAsset = useMemo(() => compileBlueprint(blueprint), [blueprint]);

  useEffect(() => {
    return () => {
      compiledAsset.dispose();
    };
  }, [compiledAsset]);

  // Keep active clip synchronized when preset or animations change
  useEffect(() => {
    const names = blueprint.animations.map((a) => a.name);
    if (names.length === 0) {
      setActiveClipName(null);
    } else if (!activeClipName || !names.includes(activeClipName)) {
      setActiveClipName(names[0]);
      setCurrentTime(0);
      setScrubTime(0);
    }
  }, [blueprint.animations, activeClipName]);

  // Install window.ProcForgeAPI Browser Bridge so Antigravity can invoke API directly inside the sandbox
  useEffect(() => {
    installBrowserBridge((nextBp) => {
      setActivePresetId('custom');
      setBlueprint(cloneBlueprint(nextBp));
    });
  }, []);

  const handleSelectPreset = useCallback((presetId: string) => {
    const found = PRESET_BLUEPRINTS.find((p) => p.id === presetId);
    if (!found) return;
    setActivePresetId(found.id);
    setBlueprint(cloneBlueprint(found.blueprint));
    setActiveClipName(found.blueprint.animations[0]?.name ?? null);
    setCurrentTime(0);
    setScrubTime(0);
    setIsPlaying(true);
  }, []);

  const handleUpdateBlueprint = useCallback(
    (updater: (prev: AssetBlueprint) => AssetBlueprint) => {
      setBlueprint((prev) => updater(prev));
    },
    []
  );

  const handleUpdateAnimationParams = useCallback(
    (clipName: string, patch: Partial<AnimationSpec>) => {
      setBlueprint((prev) => ({
        ...prev,
        animations: prev.animations.map((a) => (a.name === clipName ? { ...a, ...patch } : a)),
      }));
    },
    []
  );

  const handleExportGlb = useCallback(
    async (animationsOnly: boolean) => {
      setExporting(true);
      setExportBanner(null);
      try {
        const exportMode = animationsOnly ? 'animation_library' : 'full';
        const result = await exportCompiledAssetToGLB(compiledAsset, { exportMode });
        const glbBlob = new Blob([result.glbBytes.buffer as ArrayBuffer], {
          type: 'model/gltf-binary',
        });
        const glbUrl = URL.createObjectURL(glbBlob);
        const a = document.createElement('a');
        a.href = glbUrl;
        a.download = result.filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(glbUrl), 1500);

        setExportBanner(
          animationsOnly
            ? `Esportata AnimationLibrary ${result.filename} (${(result.byteLength / 1024).toFixed(1)} KB, 0 mesh, ${result.animationCount} clip)`
            : `Esportato ${result.filename} (${(result.byteLength / 1024).toFixed(1)} KB) pronto per Godot 4.8`
        );
        setTimeout(() => setExportBanner(null), 4500);
      } catch (err) {
        setExportBanner(
          `Errore export: ${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setExporting(false);
      }
    },
    [compiledAsset]
  );

  const toggleFlag = (key: keyof ViewportToggles) => {
    setToggles((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div
      className="h-screen w-screen flex flex-col bg-[#0e1014] text-[#e7eaef] overflow-hidden"
      data-asset-name={blueprint.name}
      data-asset-seed={blueprint.seed}
      data-godot-status={compiledAsset.godotAudit.status}
    >
      {/* Top Bar Contract: 1-row, 3 zones (Wordmark — Concise Links — 1 Primary Action) */}
      <header className="h-13 shrink-0 px-3 lg:px-5 flex items-center justify-between gap-3 lg:gap-8 bg-[#12151c] border-b border-[#232834]">
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            setMobileTab('viewport');
          }}
          className="text-sm lg:text-base font-bold tracking-tight text-[#f5f7fa] whitespace-nowrap shrink-0"
        >
          SlagForge3D
        </a>

        <nav aria-label="Navigazione studio" className="flex items-center gap-3 lg:gap-6 text-[11px] lg:text-xs font-medium text-[#9aa3b2]">
          <button
            type="button"
            onClick={() => setMobileTab('controls')}
            className={`lg:hidden whitespace-nowrap shrink-0 cursor-pointer ${
              mobileTab === 'controls' ? 'text-amber-400' : 'hover:text-white'
            }`}
          >
            Controlli
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('viewport')}
            className={`lg:hidden whitespace-nowrap shrink-0 cursor-pointer ${
              mobileTab === 'viewport' ? 'text-amber-400' : 'hover:text-white'
            }`}
          >
            3D
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('inspector')}
            className={`lg:hidden whitespace-nowrap shrink-0 cursor-pointer ${
              mobileTab === 'inspector' ? 'text-amber-400' : 'hover:text-white'
            }`}
          >
            Godot
          </button>
          <a
            href="/api/v1/openapi.json"
            target="_blank"
            rel="noreferrer"
            className="hidden lg:inline hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            OpenAPI 3.1
          </a>
          <a
            href="/api/v1/schema"
            target="_blank"
            rel="noreferrer"
            className="hidden lg:inline hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Schema Blueprint
          </a>
          <a
            href="/api/v1/presets"
            target="_blank"
            rel="noreferrer"
            className="hidden lg:inline hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Catalogo Preset
          </a>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            disabled={exporting}
            onClick={() => handleExportGlb(false)}
            aria-label="Esporta file GLB per Godot 4.8"
            className="inline-flex items-center gap-1.5 px-2.5 lg:px-3.5 py-1.5 lg:py-2 rounded-md bg-amber-500 text-[#0e1014] text-[11px] lg:text-xs font-bold hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Esporta .GLB</span>
            <span className="sm:hidden">.GLB</span>
          </button>
        </div>
      </header>

      {/* Main 3-Column Non-Occluding Studio Workspace */}
      <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[272px_1fr_328px]">
        {/* Left Quick Controls */}
        <div className={`min-h-0 ${mobileTab === 'controls' ? 'block' : 'hidden'} lg:block`}>
          <LeftControlsPanel
            blueprint={blueprint}
            activePresetId={activePresetId}
            onSelectPreset={handleSelectPreset}
            onUpdateBlueprint={handleUpdateBlueprint}
          />
        </div>

        {/* Center: Viewport Toolbar + Unobstructed 3D Viewport + Bottom Animation Player */}
        <div
          className={`min-h-0 flex flex-col bg-[#11141b] ${
            mobileTab === 'viewport' ? 'flex' : 'hidden'
          } lg:flex`}
        >
          {/* Dedicated Viewport Inspection Toolbar (above canvas, zero occlusion of 3D subject) */}
          <div className="shrink-0 px-3 py-2 bg-[#141820] border-b border-[#232834] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'showHumanRef', label: 'Sagoma 1.80m', icon: User },
                  { key: 'showWireframe', label: 'Wireframe', icon: Grid },
                  { key: 'showSkeleton', label: 'Scheletro', icon: Bone },
                  { key: 'showColliders', label: 'Collider', icon: Box },
                  { key: 'showSockets', label: 'Socket', icon: Crosshair },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = toggles[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleFlag(item.key)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#222938] border-amber-500/70 text-amber-300'
                        : 'bg-[#171b24] border-[#252b38] text-[#9aa3b2] hover:text-white hover:border-[#394256]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3">
              {exportBanner && (
                <span className="text-xs text-emerald-300 font-medium">{exportBanner}</span>
              )}
              <button
                type="button"
                onClick={() => setResetCameraNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#171b24] border border-[#252b38] text-xs text-[#b4bccb] hover:text-white hover:border-[#394256] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Centra Vista</span>
              </button>
            </div>
          </div>

          {/* 3D Canvas Host */}
          <div className="flex-1 min-h-[280px] relative">
            <Viewport3D
              compiledAsset={compiledAsset}
              toggles={toggles}
              activeClipName={activeClipName}
              isPlaying={isPlaying}
              playbackSpeed={playbackSpeed}
              scrubTime={scrubTime}
              onTimeUpdate={(t) => setCurrentTime(t)}
              resetCameraNonce={resetCameraNonce}
            />
          </div>

          {/* Bottom Animation Player */}
          <AnimationPlayerBar
            blueprint={blueprint}
            activeClipName={activeClipName}
            onSelectClip={(name) => {
              setActiveClipName(name);
              setCurrentTime(0);
              setScrubTime(0);
            }}
            isPlaying={isPlaying}
            onTogglePlay={() => {
              setScrubTime(null);
              setIsPlaying((p) => !p);
            }}
            playbackSpeed={playbackSpeed}
            onChangeSpeed={setPlaybackSpeed}
            currentTime={currentTime}
            onScrub={(t) => {
              setIsPlaying(false);
              setCurrentTime(t);
              setScrubTime(t);
            }}
            onUpdateAnimationParams={handleUpdateAnimationParams}
          />
        </div>

        {/* Right Godot Health & API Inspector */}
        <div className={`min-h-0 ${mobileTab === 'inspector' ? 'block' : 'hidden'} lg:block`}>
          <RightInspectorPanel
            compiledAsset={compiledAsset}
            activeClipName={activeClipName}
            onApplyBlueprintJson={(nextBp) => {
              setActivePresetId('custom');
              setBlueprint(nextBp);
            }}
            onExportGlb={handleExportGlb}
            exporting={exporting}
          />
        </div>
      </main>
    </div>
  );
}
