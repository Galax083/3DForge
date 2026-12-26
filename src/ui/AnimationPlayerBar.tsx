import { Pause, Play } from 'lucide-react';
import type { AnimationSpec, AssetBlueprint } from '../core/blueprint';

export interface AnimationPlayerBarProps {
  blueprint: AssetBlueprint;
  activeClipName: string | null;
  onSelectClip: (name: string) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  playbackSpeed: number;
  onChangeSpeed: (speed: number) => void;
  currentTime: number;
  onScrub: (time: number) => void;
  onUpdateAnimationParams: (clipName: string, patch: Partial<AnimationSpec>) => void;
}

export function AnimationPlayerBar({
  blueprint,
  activeClipName,
  onSelectClip,
  isPlaying,
  onTogglePlay,
  playbackSpeed,
  onChangeSpeed,
  currentTime,
  onScrub,
  onUpdateAnimationParams,
}: AnimationPlayerBarProps) {
  const animations = blueprint.animations;
  const activeAnim = animations.find((a) => a.name === activeClipName) ?? animations[0] ?? null;
  const duration = activeAnim?.duration ?? 1;

  if (animations.length === 0) {
    return (
      <div className="px-4 py-3 bg-[#13161d] border-t border-[#232834] text-xs text-[#8690a3]">
        Nessuna animazione definita nel Blueprint corrente.
      </div>
    );
  }

  return (
    <section
      aria-label="Player Animazioni"
      className="px-4 py-2.5 bg-[#13161d] border-t border-[#232834] flex flex-col gap-2"
    >
      {/* Row 1: Clip Selector + Play/Pause + Speed + Timeline Scrubber */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Metti in pausa animazione' : 'Riproduci animazione'}
          className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-amber-500 text-[#0e1014] hover:bg-amber-400 transition-colors shrink-0 cursor-pointer"
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        {/* Clip list */}
        <div className="flex items-center gap-1 bg-[#0e1015] p-1 rounded-md border border-[#232834] overflow-x-auto">
          {animations.map((anim) => {
            const active = activeAnim?.name === anim.name;
            return (
              <button
                key={anim.name}
                type="button"
                onClick={() => onSelectClip(anim.name)}
                className={`px-2.5 py-1 rounded text-xs font-mono transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#222938] text-amber-400 font-semibold'
                    : 'text-[#9aa3b2] hover:text-white'
                }`}
              >
                {anim.name}
              </button>
            );
          })}
        </div>

        {/* Speed selector */}
        <div className="flex items-center gap-1 bg-[#0e1015] p-1 rounded-md border border-[#232834] shrink-0">
          {[0.25, 0.5, 1].map((spd) => (
            <button
              key={spd}
              type="button"
              onClick={() => onChangeSpeed(spd)}
              className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums transition-colors whitespace-nowrap cursor-pointer ${
                playbackSpeed === spd
                  ? 'bg-[#252c3b] text-white font-semibold'
                  : 'text-[#8690a3] hover:text-white'
              }`}
            >
              {spd}x
            </button>
          ))}
        </div>

        {/* Timeline Scrubber */}
        <div className="flex-1 min-w-[140px] flex items-center gap-2.5">
          <input
            type="range"
            aria-label="Posizione temporale animazione"
            min={0}
            max={duration}
            step={0.01}
            value={Math.min(duration, Math.max(0, currentTime))}
            onChange={(e) => onScrub(parseFloat(e.target.value))}
            className="flex-1 studio-slider"
          />
          <span className="font-mono text-[11px] tabular-nums text-[#9aa3b2] whitespace-nowrap">
            {currentTime.toFixed(2)}s / {duration.toFixed(2)}s
          </span>
        </div>
      </div>

      {/* Row 2: Quick Procedural Animation Regeneration (Ritmo & Ampiezza) */}
      {activeAnim && (
        <div className="flex flex-wrap items-center gap-6 pt-1 border-t border-[#1d222d] text-xs">
          <div className="flex items-center gap-2.5 min-w-[190px]">
            <label htmlFor="anim-freq-slider" className="text-[11px] text-[#9aa3b2] whitespace-nowrap">
              Ritmo
            </label>
            <input
              id="anim-freq-slider"
              type="range"
              min={0.5}
              max={2.5}
              step={0.25}
              value={activeAnim.frequency}
              onChange={(e) =>
                onUpdateAnimationParams(activeAnim.name, { frequency: parseFloat(e.target.value) })
              }
              className="w-28 studio-slider"
            />
            <span className="font-mono text-[11px] tabular-nums text-[#d2d7e0] w-9">
              {activeAnim.frequency.toFixed(2)}x
            </span>
          </div>

          <div className="flex items-center gap-2.5 min-w-[190px]">
            <label htmlFor="anim-amp-slider" className="text-[11px] text-[#9aa3b2] whitespace-nowrap">
              Ampiezza
            </label>
            <input
              id="anim-amp-slider"
              type="range"
              min={0.25}
              max={2.0}
              step={0.05}
              value={activeAnim.amplitude}
              onChange={(e) =>
                onUpdateAnimationParams(activeAnim.name, { amplitude: parseFloat(e.target.value) })
              }
              className="w-28 studio-slider"
            />
            <span className="font-mono text-[11px] tabular-nums text-[#d2d7e0] w-9">
              {Math.round(activeAnim.amplitude * 100)}%
            </span>
          </div>

          <span className="text-[11px] text-[#7a8499] ml-auto">
            {activeAnim.loop ? 'Ciclo continuo senza scatti' : 'Animazione singola (one-shot)'}
          </span>
        </div>
      )}
    </section>
  );
}
