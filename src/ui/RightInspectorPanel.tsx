import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  Film,
  Image as ImageIcon,
  Play,
  XCircle,
} from 'lucide-react';
import { validateBlueprint, type AssetBlueprint } from '../core/blueprint';
import type { CompiledAsset } from '../core/compiler';
import { renderContactSheetPNG } from '../core/previewRenderer';

export interface RightInspectorPanelProps {
  compiledAsset: CompiledAsset;
  activeClipName: string | null;
  onApplyBlueprintJson: (bp: AssetBlueprint) => void;
  onExportGlb: (animationsOnly: boolean) => Promise<void>;
  exporting: boolean;
}

function bytesToBlobUrl(bytes: Uint8Array, mime: string): string {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime });
  return URL.createObjectURL(blob);
}

export function RightInspectorPanel({
  compiledAsset,
  activeClipName,
  onApplyBlueprintJson,
  onExportGlb,
  exporting,
}: RightInspectorPanelProps) {
  const [devExpanded, setDevExpanded] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [jsonErrors, setJsonErrors] = useState<string[]>([]);
  const [apiBusy, setApiBusy] = useState(false);
  const [apiOutput, setApiOutput] = useState<string>('');
  const [contactSheetUrl, setContactSheetUrl] = useState<string | null>(null);
  const [contactSheetMode, setContactSheetMode] = useState<'multiview' | 'anim'>('multiview');
  const [lastAssetId, setLastAssetId] = useState<string | null>(null);

  useEffect(() => {
    setJsonText(JSON.stringify(compiledAsset.blueprint, null, 2));
    setJsonErrors([]);
    setContactSheetUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [compiledAsset.blueprint]);

  useEffect(() => {
    return () => {
      if (contactSheetUrl) URL.revokeObjectURL(contactSheetUrl);
    };
  }, [contactSheetUrl]);

  const { godotAudit, metrics } = compiledAsset;

  const statusConfig =
    godotAudit.status === 'green'
      ? {
          icon: CheckCircle2,
          bg: 'bg-emerald-500/12 border-emerald-500/35',
          text: 'text-emerald-300',
          label: 'Semaforo Verde',
        }
      : godotAudit.status === 'yellow'
        ? {
            icon: AlertTriangle,
            bg: 'bg-amber-500/12 border-amber-500/40',
            text: 'text-amber-300',
            label: 'Semaforo Giallo',
          }
        : {
            icon: XCircle,
            bg: 'bg-rose-500/12 border-rose-500/40',
            text: 'text-rose-300',
            label: 'Semaforo Rosso',
          };

  const StatusIcon = statusConfig.icon;

  const handleApplyJson = () => {
    try {
      const parsed = JSON.parse(jsonText);
      const val = validateBlueprint(parsed);
      if (!val.valid || !val.data) {
        setJsonErrors(val.errors.map((e) => `${e.path}: ${e.message} (${e.suggestedFix})`));
        return;
      }
      setJsonErrors([]);
      onApplyBlueprintJson(val.data);
    } catch (err) {
      setJsonErrors([`JSON non valido: ${err instanceof Error ? err.message : String(err)}`]);
    }
  };

  const runApiCall = async (endpoint: 'validate' | 'generate' | 'schema' | 'batch') => {
    setApiBusy(true);
    try {
      let res: Response;
      if (endpoint === 'schema') {
        res = await fetch('/api/v1/schema');
      } else if (endpoint === 'validate') {
        res = await fetch('/api/v1/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(compiledAsset.blueprint),
        });
      } else if (endpoint === 'generate') {
        res = await fetch('/api/v1/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(compiledAsset.blueprint),
        });
      } else {
        res = await fetch('/api/v1/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            blueprint: compiledAsset.blueprint,
            count: 3,
            seedStart: compiledAsset.blueprint.seed,
            seedStep: 17,
            ranges: [{ path: 'archetypeParams.bulk', min: 0.85, max: 1.25 }],
          }),
        });
      }
      const data = await res.json();
      if (endpoint === 'generate' && data.assetId) {
        setLastAssetId(data.assetId);
      }
      setApiOutput(`HTTP ${res.status}\n${JSON.stringify(data, null, 2)}`);
    } catch (err) {
      setApiOutput(`Errore chiamata API: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setApiBusy(false);
    }
  };

  const handleGenerateContactSheet = (mode: 'multiview' | 'anim') => {
    setContactSheetMode(mode);
    const png = renderContactSheetPNG(compiledAsset, {
      width: 640,
      height: 640,
      animationName: mode === 'anim' && activeClipName ? activeClipName : undefined,
    });
    if (contactSheetUrl) URL.revokeObjectURL(contactSheetUrl);
    const url = bytesToBlobUrl(png, 'image/png');
    setContactSheetUrl(url);
  };

  const handleDownloadContactSheet = () => {
    const png = renderContactSheetPNG(compiledAsset, {
      width: 768,
      height: 768,
      animationName: contactSheetMode === 'anim' && activeClipName ? activeClipName : undefined,
    });
    const url = bytesToBlobUrl(png, 'image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${compiledAsset.blueprint.name}_contact_sheet.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <aside
      aria-label="Salute Godot e Inspector API"
      className="flex flex-col h-full bg-[#13161d] border-l border-[#232834] overflow-y-auto studio-scroll"
    >
      {/* Godot 4.8 Traffic-Light Health Card */}
      <section className="p-4 border-b border-[#232834] space-y-3">
        <div className={`p-3 rounded-md border ${statusConfig.bg}`}>
          <div className="flex items-start gap-2.5">
            <StatusIcon className={`w-5 h-5 shrink-0 mt-0.5 ${statusConfig.text}`} />
            <div>
              <div className={`text-sm font-semibold ${statusConfig.text}`}>
                {godotAudit.headlineIt}
              </div>
              <div className="text-[11px] text-[#9aa3b2] mt-0.5">
                {statusConfig.label} · glTF 2.0 · Y-Up · -Z Avanti
              </div>
            </div>
          </div>
        </div>

        {/* Clean Unboxed Technical Metrics Table */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 pt-1 text-xs">
          <div className="flex justify-between border-b border-[#1d222d] pb-1">
            <dt className="text-[#8690a3]">Triangoli</dt>
            <dd className="font-mono tabular-nums text-[#e7eaef]">
              {metrics.triangleCount.toLocaleString('it-IT')}
            </dd>
          </div>
          <div className="flex justify-between border-b border-[#1d222d] pb-1">
            <dt className="text-[#8690a3]">Altezza</dt>
            <dd className="font-mono tabular-nums text-[#e7eaef]">
              {metrics.boundingBoxMeters.size[1].toFixed(2)} m
            </dd>
          </div>
          <div className="flex justify-between border-b border-[#1d222d] pb-1">
            <dt className="text-[#8690a3]">Ossa rig</dt>
            <dd className="font-mono tabular-nums text-[#e7eaef]">{metrics.boneCount}</dd>
          </div>
          <div className="flex justify-between border-b border-[#1d222d] pb-1">
            <dt className="text-[#8690a3]">Socket</dt>
            <dd className="font-mono tabular-nums text-[#e7eaef]">{metrics.sockets.length}</dd>
          </div>
          <div className="flex justify-between border-b border-[#1d222d] pb-1">
            <dt className="text-[#8690a3]">Animazioni</dt>
            <dd className="font-mono tabular-nums text-[#e7eaef]">{metrics.animations.length}</dd>
          </div>
          <div className="flex justify-between border-b border-[#1d222d] pb-1">
            <dt className="text-[#8690a3]">Materiali</dt>
            <dd className="font-mono tabular-nums text-[#e7eaef]">{metrics.materialCount}</dd>
          </div>
        </dl>

        {/* Plain-Italian Audit Checklist */}
        <div className="space-y-2 pt-1">
          {godotAudit.checks.map((chk) => (
            <div key={chk.code} className="text-xs leading-relaxed">
              <div className="flex items-center gap-1.5 font-medium text-[#e2e6ee]">
                {chk.severity === 'ok' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                {chk.severity === 'warning' && <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                {chk.severity === 'error' && <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                <span>{chk.titleIt}</span>
              </div>
              <p className="text-[11px] text-[#8f99ad] pl-5 mt-0.5">{chk.messageIt}</p>
            </div>
          ))}
        </div>

        {/* Direct Export Actions: (a) Full .GLB (Mesh+Skeleton+Anim) and (b) AnimationLibrary (.glb without mesh) */}
        <div className="pt-2 space-y-2">
          <button
            type="button"
            disabled={exporting}
            onClick={() => onExportGlb(false)}
            title="Esporta Mesh + Scheletro Godot 4.x + Materiali PBR + tutte le Animazioni (.glb)"
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-amber-500 text-[#0e1014] text-xs font-bold hover:bg-amber-400 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>{exporting ? 'Esportazione in corso...' : 'Esporta .GLB Completo (Mesh + Rig + Anim)'}</span>
          </button>

          <button
            type="button"
            disabled={exporting || metrics.animations.length === 0}
            onClick={() => onExportGlb(true)}
            title="Esporta file .glb leggero senza mesh (solo scheletro Godot 4.x e clip) da importare come AnimationLibrary riutilizzabile"
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#1a1f2b] border border-[#2c3445] text-xs font-medium text-[#d2d7e0] hover:border-amber-500/60 hover:text-white disabled:opacity-40 transition-colors cursor-pointer"
          >
            <Film className="w-3.5 h-3.5 shrink-0 text-amber-400" />
            <span>Solo AnimationLibrary (.glb senza mesh)</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadContactSheet}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-[#161a24] border border-[#252c3b] text-[11px] font-medium text-[#9aa3b2] hover:border-amber-500/50 hover:text-white transition-colors cursor-pointer"
          >
            <ImageIcon className="w-3.5 h-3.5 shrink-0" />
            <span>Scarica Contact Sheet PNG (2x2 Viste)</span>
          </button>
        </div>
      </section>

      {/* Collapsible Blueprint JSON & Antigravity API Playground */}
      <section className="flex-1 flex flex-col">
        <button
          type="button"
          aria-expanded={devExpanded}
          onClick={() => setDevExpanded((v) => !v)}
          className="w-full flex items-center justify-between px-4 py-3 text-left text-xs font-semibold text-[#d2d7e0] hover:bg-[#181c26] transition-colors border-b border-[#232834] cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Code2 className="w-4 h-4 text-amber-400" />
            <span>Blueprint JSON &amp; API Playground</span>
          </span>
          {devExpanded ? <ChevronDown className="w-4 h-4 text-[#8690a3]" /> : <ChevronRight className="w-4 h-4 text-[#8690a3]" />}
        </button>

        {devExpanded && (
          <div className="p-4 space-y-4 text-xs">
            {/* Contact Sheet Preview for Antigravity */}
            <div className="space-y-2">
              <div className="flex flex-col gap-1.5">
                <span className="font-medium text-[#c5ccd8]">Anteprima Multi-Vista Antigravity</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleGenerateContactSheet('multiview')}
                    className="flex-1 px-2.5 py-1.5 rounded bg-[#1d222e] border border-[#2f3749] text-[11px] text-[#e7eaef] hover:border-amber-500/60 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    2x2 Viste
                  </button>
                  {activeClipName && (
                    <button
                      type="button"
                      onClick={() => handleGenerateContactSheet('anim')}
                      className="flex-1 px-2.5 py-1.5 rounded bg-[#1d222e] border border-[#2f3749] text-[11px] text-[#e7eaef] hover:border-amber-500/60 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      4 Frame Clip
                    </button>
                  )}
                </div>
              </div>
              {contactSheetUrl && (
                <div className="rounded border border-[#283040] overflow-hidden bg-[#0e1015]">
                  <img
                    src={contactSheetUrl}
                    alt="Contact Sheet multi-vista generato per Antigravity"
                    className="w-full h-auto block"
                  />
                </div>
              )}
            </div>

            {/* Live API Playground */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[#c5ccd8] whitespace-nowrap">Test Endpoint REST</span>
                {lastAssetId && (
                  <span className="font-mono text-[10px] text-amber-400 truncate max-w-[130px]" title={lastAssetId}>
                    {lastAssetId}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={apiBusy}
                  onClick={() => runApiCall('validate')}
                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#1a1f2b] border border-[#2c3445] font-mono text-[11px] text-[#d2d7e0] hover:border-amber-500/60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>POST /validate</span>
                </button>
                <button
                  type="button"
                  disabled={apiBusy}
                  onClick={() => runApiCall('generate')}
                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#1a1f2b] border border-[#2c3445] font-mono text-[11px] text-[#d2d7e0] hover:border-amber-500/60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>POST /generate</span>
                </button>
                <button
                  type="button"
                  disabled={apiBusy}
                  onClick={() => runApiCall('batch')}
                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#1a1f2b] border border-[#2c3445] font-mono text-[11px] text-[#d2d7e0] hover:border-amber-500/60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>POST /batch</span>
                </button>
                <button
                  type="button"
                  disabled={apiBusy}
                  onClick={() => runApiCall('schema')}
                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded bg-[#1a1f2b] border border-[#2c3445] font-mono text-[11px] text-[#d2d7e0] hover:border-amber-500/60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>GET /schema</span>
                </button>
              </div>
              {apiOutput && (
                <pre
                  data-testid="api-playground-response"
                  className="p-2.5 rounded bg-[#0b0d12] border border-[#222836] font-mono text-[10px] leading-relaxed text-[#b9c3d4] max-h-44 overflow-auto studio-scroll whitespace-pre-wrap break-all"
                >
                  {apiOutput}
                </pre>
              )}
            </div>

            {/* Editable Blueprint JSON */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="blueprint-json-editor" className="font-medium text-[#c5ccd8]">
                  Blueprint JSON in tempo reale
                </label>
                <button
                  type="button"
                  onClick={handleApplyJson}
                  className="px-2.5 py-1 rounded bg-amber-500 text-[#0e1014] text-[11px] font-semibold hover:bg-amber-400 cursor-pointer"
                >
                  Applica JSON
                </button>
              </div>
              {jsonErrors.length > 0 && (
                <div className="p-2 rounded bg-rose-500/10 border border-rose-500/40 text-[11px] text-rose-300 space-y-1">
                  {jsonErrors.map((e, i) => (
                    <div key={i}>{e}</div>
                  ))}
                </div>
              )}
              <textarea
                id="blueprint-json-editor"
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                spellCheck={false}
                rows={14}
                className="w-full p-2.5 rounded bg-[#0b0d12] border border-[#232938] font-mono text-[10px] leading-relaxed text-[#cbd4e2] focus:outline-none focus:border-amber-500 studio-scroll"
              />
            </div>
          </div>
        )}
      </section>
    </aside>
  );
}
