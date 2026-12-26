import { Shuffle } from 'lucide-react';
import type {
  AssetBlueprint,
  DetailLevel,
  MaterialPattern,
  VisualStyle,
} from '../core/blueprint';
import { PRESET_BLUEPRINTS } from '../core/presets';

export interface LeftControlsPanelProps {
  blueprint: AssetBlueprint;
  activePresetId: string;
  onSelectPreset: (presetId: string) => void;
  onUpdateBlueprint: (updater: (prev: AssetBlueprint) => AssetBlueprint) => void;
}

const COLOR_PALETTES: Array<{
  id: string;
  label: string;
  palette: AssetBlueprint['palette'];
}> = [
  {
    id: 'forge_steel',
    label: 'Acciaio Forgia',
    palette: { primary: '#47596e', secondary: '#232a35', accent: '#e58e26', emissive: '#38bdf8', metal: '#98a6b8' },
  },
  {
    id: 'crimson_obsidian',
    label: 'Ossidiana & Brace',
    palette: { primary: '#3b3539', secondary: '#1f1c20', accent: '#dc4b2f', emissive: '#fbbf24', metal: '#8c888f' },
  },
  {
    id: 'forest_moss',
    label: 'Foresta',
    palette: { primary: '#3f7d4d', secondary: '#5b402c', accent: '#6fa452', emissive: '#a3e635', metal: '#7c6550' },
  },
  {
    id: 'desert_sand',
    label: 'Sabbia & Rame',
    palette: { primary: '#9a7b56', secondary: '#4a3b2c', accent: '#d97706', emissive: '#34d399', metal: '#b8a994' },
  },
  {
    id: 'arctic_cobalt',
    label: 'Ghiaccio & Cobalto',
    palette: { primary: '#567594', secondary: '#202b38', accent: '#38bdf8', emissive: '#67e8f9', metal: '#cbd5e1' },
  },
];

const MATERIAL_OPTIONS: Array<{ value: MaterialPattern; label: string }> = [
  { value: 'scifi_panels', label: 'Pannelli Sci-Fi' },
  { value: 'brushed_metal', label: 'Metallo Spazzolato' },
  { value: 'stone', label: 'Pietra Scolpita' },
  { value: 'wood', label: 'Legno Naturale' },
  { value: 'bark', label: 'Corteccia Organica' },
  { value: 'foliage', label: 'Fogliame Stilizzato' },
  { value: 'matte_plastic', label: 'Plastica Opaca' },
  { value: 'fabric', label: 'Tessuto Tecnico' },
];

export function LeftControlsPanel({
  blueprint,
  activePresetId,
  onSelectPreset,
  onUpdateBlueprint,
}: LeftControlsPanelProps) {
  const handleNextSeed = () => {
    onUpdateBlueprint((prev) => ({
      ...prev,
      seed: ((prev.seed * 1664525 + 1013904223) >>> 0) % 999999,
    }));
  };

  return (
    <aside
      aria-label="Controlli Rapidi Modello"
      className="flex flex-col h-full bg-[#13161d] border-r border-[#232834] overflow-y-auto studio-scroll"
    >
      {/* Presets Section */}
      <section className="p-4 border-b border-[#232834]">
        <h2 className="text-xs font-semibold text-[#9aa3b2] mb-2.5">Modelli Pronti</h2>
        <div className="flex flex-col gap-1.5">
          {PRESET_BLUEPRINTS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectPreset(preset.id)}
                className={`w-full text-left px-3 py-2.5 rounded-md border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1d2330] border-amber-500/70 text-[#f3f5f8]'
                    : 'bg-[#171b24] border-[#232936] text-[#c5ccd8] hover:border-[#374054] hover:text-white'
                }`}
              >
                <div className="text-[13px] font-semibold leading-snug">{preset.labelIt}</div>
                <div className="text-[11px] text-[#8690a3] mt-0.5">{preset.categoryIt}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* High-Level Non-Expert Parameters */}
      <section className="p-4 space-y-5 flex-1">
        <h2 className="text-xs font-semibold text-[#9aa3b2]">Rifinitura Rapida</h2>

        {/* Seed & Variant Generator */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="seed-input" className="text-xs font-medium text-[#d2d7e0]">
              Variante (Seed)
            </label>
            <span className="font-mono text-xs tabular-nums text-amber-400">#{blueprint.seed}</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              id="seed-input"
              type="number"
              min={0}
              max={99999999}
              value={blueprint.seed}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                if (Number.isFinite(n) && n >= 0) {
                  onUpdateBlueprint((prev) => ({ ...prev, seed: n }));
                }
              }}
              className="w-24 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#0e1015] border border-[#2a303f] rounded-md text-[#e7eaef] focus:outline-none focus:border-amber-500"
            />
            <button
              type="button"
              onClick={handleNextSeed}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-[#1d222e] border border-[#30384a] text-xs font-medium text-[#e7eaef] hover:bg-[#252c3b] hover:border-amber-500/60 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Nuova Variante</span>
            </button>
          </div>
        </div>

        {/* Target Height in Meters */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="height-slider" className="text-xs font-medium text-[#d2d7e0]">
              Altezza in metri
            </label>
            <span className="font-mono text-xs tabular-nums text-[#e7eaef]">
              {blueprint.targetHeightMeters.toFixed(2)} m
            </span>
          </div>
          <input
            id="height-slider"
            type="range"
            min={0.4}
            max={6.0}
            step={0.05}
            value={blueprint.targetHeightMeters}
            onChange={(e) => {
              const val = parseFloat(e.target.value);
              onUpdateBlueprint((prev) => ({ ...prev, targetHeightMeters: val }));
            }}
            className="w-full studio-slider"
          />
          <div className="flex justify-between text-[10px] text-[#737d90] font-mono tabular-nums">
            <span>0.4m</span>
            <span>Umano 1.8m</span>
            <span>6.0m</span>
          </div>
        </div>

        {/* Proportions / Bulk */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="bulk-slider" className="text-xs font-medium text-[#d2d7e0]">
              Corporatura / Volume
            </label>
            <span className="font-mono text-xs tabular-nums text-[#e7eaef]">
              {Math.round(blueprint.archetypeParams.bulk * 100)}%
            </span>
          </div>
          <input
            id="bulk-slider"
            type="range"
            min={0.65}
            max={1.5}
            step={0.05}
            value={blueprint.archetypeParams.bulk}
            onChange={(e) => {
              const val = parseFloat(e.target.value);
              onUpdateBlueprint((prev) => ({
                ...prev,
                archetypeParams: { ...prev.archetypeParams, bulk: val },
              }));
            }}
            className="w-full studio-slider"
          />
        </div>

        {/* Detail Level */}
        <div className="space-y-2">
          <span className="block text-xs font-medium text-[#d2d7e0]">Livello di dettaglio</span>
          <div className="grid grid-cols-3 gap-1 p-1 bg-[#0e1015] border border-[#232834] rounded-md">
            {(
              [
                { id: 'low_poly', label: 'Leggero' },
                { id: 'stylized', label: 'Stilizzato' },
                { id: 'mid_poly', label: 'Alto' },
              ] as Array<{ id: DetailLevel; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateBlueprint((prev) => ({ ...prev, detailLevel: opt.id }))}
                className={`py-1.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  blueprint.detailLevel === opt.id
                    ? 'bg-amber-500 text-[#0e1014] font-semibold'
                    : 'text-[#9aa3b2] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Style */}
        <div className="space-y-1.5">
          <label htmlFor="style-select" className="block text-xs font-medium text-[#d2d7e0]">
            Stile visivo
          </label>
          <select
            id="style-select"
            value={blueprint.style}
            onChange={(e) =>
              onUpdateBlueprint((prev) => ({ ...prev, style: e.target.value as VisualStyle }))
            }
            className="w-full px-2.5 py-2 text-xs bg-[#0e1015] border border-[#2a303f] rounded-md text-[#e7eaef] focus:outline-none focus:border-amber-500"
          >
            <option value="hard_surface">Hard-Surface / Meccanico</option>
            <option value="stylized">Stilizzato per Videogiochi</option>
            <option value="organic">Organico / Naturale</option>
            <option value="low_poly">Low-Poly Sfaccettato</option>
          </select>
        </div>

        {/* Surface Material Pattern */}
        <div className="space-y-1.5">
          <label htmlFor="material-select" className="block text-xs font-medium text-[#d2d7e0]">
            Materiale PBR principale
          </label>
          <select
            id="material-select"
            value={blueprint.primaryMaterialPattern}
            onChange={(e) =>
              onUpdateBlueprint((prev) => ({
                ...prev,
                primaryMaterialPattern: e.target.value as MaterialPattern,
              }))
            }
            className="w-full px-2.5 py-2 text-xs bg-[#0e1015] border border-[#2a303f] rounded-md text-[#e7eaef] focus:outline-none focus:border-amber-500"
          >
            {MATERIAL_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        {/* Color Palette */}
        <div className="space-y-2.5">
          <span className="block text-xs font-medium text-[#d2d7e0]">Palette colori</span>
          <div className="grid grid-cols-5 gap-1.5">
            {COLOR_PALETTES.map((pal) => (
              <button
                key={pal.id}
                type="button"
                title={pal.label}
                aria-label={`Applica palette ${pal.label}`}
                onClick={() =>
                  onUpdateBlueprint((prev) => ({ ...prev, palette: { ...pal.palette } }))
                }
                className="h-7 rounded border border-[#2d3444] overflow-hidden flex hover:border-amber-400 transition-colors cursor-pointer"
              >
                <span className="flex-1" style={{ backgroundColor: pal.palette.primary }} />
                <span className="flex-1" style={{ backgroundColor: pal.palette.accent }} />
                <span className="w-2" style={{ backgroundColor: pal.palette.emissive }} />
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1">
            {(
              [
                { key: 'primary', label: 'Base' },
                { key: 'accent', label: 'Accento' },
                { key: 'emissive', label: 'Luce' },
              ] as const
            ).map((swatch) => (
              <label
                key={swatch.key}
                className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#0e1015] border border-[#252b38] text-[11px] text-[#b4bccb] cursor-pointer"
              >
                <input
                  type="color"
                  value={blueprint.palette[swatch.key]}
                  onChange={(e) => {
                    const hex = e.target.value;
                    onUpdateBlueprint((prev) => ({
                      ...prev,
                      palette: { ...prev.palette, [swatch.key]: hex },
                    }));
                  }}
                  className="w-4 h-4 rounded border-0 bg-transparent cursor-pointer p-0"
                />
                <span>{swatch.label}</span>
              </label>
            ))}
          </div>
        </div>
      </section>
    </aside>
  );
}
