# SlagForge3D — Guida Operativa Locale per Antigravity & Godot 4.8

SlagForge3D è un motore procedurale **API-first** per generare modelli 3D, materiali PBR (albedo, ORM occlusion/roughness/metalness, normal map Sobel), rig `Skeleton3D` compatibili Godot 4.x e animazioni 2-Bone IK esportabili direttamente in `.glb` dentro il progetto Godot.

---

## 1. Avvio Rapido in Locale

```bash
# 1. Installa le dipendenze
npm install

# 2. Configura la cartella radice del progetto Godot 4.8 (dove risiede project.godot)
export GODOT_PROJECT_DIR="/percorso/al/tuo/progetto_godot"

# 3a. Avvia interfaccia Studio + API REST (porta 3000)
npm run dev

# 3b. Oppure avvia solo il server API Node.js/Express headless (senza Vite/UI)
npm run api
```

Variabili d'ambiente supportate (vedi anche `.env.example`):
- `GODOT_PROJECT_DIR`: cartella radice del progetto Godot 4.8 (default `./exports`). Tutti i salvataggi su disco sono confinati rigidamente dentro questa directory (blocca `..`, percorsi assoluti e symlink esterni) e restituiscono il percorso nativo `res://...`.
- `PORT` / `API_PORT`: porta di ascolto locale (default `3000`).
- `CORS_ORIGINS`: opzionale, origini extra separate da virgola oltre a `localhost` / `127.0.0.1`.

Documentazione interattiva per agenti:
- **OpenAPI 3.1**: `GET http://localhost:3000/api/v1/openapi.json`
- **Schema Blueprint + Regole Godot**: `GET http://localhost:3000/api/v1/schema`
- **Catalogo Preset**: `GET http://localhost:3000/api/v1/presets`

---

## 2. Tre Esempi `curl` Reali (Genera → Ispeziona → Esporta in Godot)

### Esempio 1 — Genera un asset procedurale e ottieni `assetId` + Audit Godot 4.8
```bash
curl -sS -X POST http://localhost:3000/api/v1/generate \
  -H "Content-Type: application/json" \
  -d '{
    "version": "1.0",
    "name": "drone_sentinella_01",
    "seed": 4201,
    "archetype": "humanoid_modular",
    "detailLevel": "stylized",
    "style": "hard_surface",
    "targetHeightMeters": 1.85,
    "palette": {
      "primary": "#47596e",
      "secondary": "#232a35",
      "accent": "#e58e26",
      "emissive": "#38bdf8",
      "metal": "#98a6b8"
    },
    "primaryMaterialPattern": "scifi_panels",
    "archetypeParams": {
      "variant": "robot",
      "bulk": 1.05,
      "csgCutouts": true,
      "hasPauldrons": true,
      "hasTailOrAntenna": true
    },
    "rig": { "enabled": true, "skinningMode": "rigid" },
    "animations": [
      { "name": "idle", "preset": "idle", "duration": 2.0, "loop": true },
      { "name": "walk", "preset": "walk", "duration": 1.1, "loop": true },
      { "name": "attack_01", "preset": "attack_melee", "duration": 0.85, "loop": false }
    ],
    "godot": {
      "colliderMode": "convex",
      "colliderSuffix": "-convcol",
      "originAtFloor": true
    }
  }' | tee /tmp/gen.json
```
Estrai l'`assetId` dalla risposta (es. `ASSET_ID=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("/tmp/gen.json","utf8")).assetId)')`).

### Esempio 2 — Ispeziona l'asset (Contact Sheet 2x2 PNG + Striscia 4 Frame Animazione)
```bash
# Contact Sheet 2x2 (Front -Z, Side +X, 3/4, Wireframe + BBox + Griglia 1m + Legenda)
# Aggiungi &renderer=playwright per usare Playwright/Puppeteer sulla pagina locale con fallback software automatico
curl -sS "http://localhost:3000/api/v1/assets/${ASSET_ID}/preview?width=768&height=768&renderer=auto" \
  -o drone_01_contact_sheet.png

# Striscia orizzontale di 4 keyframe (0%, 25%, 50%, 75%) per ispezionare il ciclo walk
curl -sS "http://localhost:3000/api/v1/assets/${ASSET_ID}/preview?animation=walk&width=768" \
  -o drone_01_walk_strip.png
```
*(In alternativa aggiungi `&saveToPath=assets/previews/drone_01_sheet.png` per salvarlo direttamente in `GODOT_PROJECT_DIR` e ricevere `res://...`.)*

### Esempio 3 — Esporta `.glb` + `.blueprint.json` in `GODOT_PROJECT_DIR` e ricevi il path `res://`
```bash
# (a) Esportazione completa (Mesh + Scheletro Godot 4.x + Materiali PBR + Animazioni)
curl -sS "http://localhost:3000/api/v1/assets/${ASSET_ID}/export.glb?saveToPath=assets/enemies/drone_01.glb"

# (b) Esportazione solo AnimationLibrary (.glb senza mesh, riutilizzabile su varianti in Godot 4.8)
curl -sS "http://localhost:3000/api/v1/assets/${ASSET_ID}/export.glb?exportMode=animation_library&saveToPath=assets/enemies/drone_01_anims.glb"
```
Risposta JSON pronta per le scene `.tscn` di Godot 4.8:
```json
{
  "saved": true,
  "exportMode": "full",
  "resPath": "res://assets/enemies/drone_01.glb",
  "sidecarResPath": "res://assets/enemies/drone_01.blueprint.json",
  "godotTscnExtResource": "[ext_resource type=\"PackedScene\" path=\"res://assets/enemies/drone_01.glb\" id=\"1_drone_01\"]"
}
```

---

## 3. Equivalenti CLI Headless (`scripts/cli.ts`)

```bash
# Contact Sheet 2x2 e striscia 4 frame salvati in GODOT_PROJECT_DIR
npm run cli -- preview robot_guardian --out assets/previews/robot_sheet.png --renderer auto
npm run cli -- preview robot_guardian --out assets/previews/robot_walk.png --animation walk

# Export diretto in GODOT_PROJECT_DIR (.glb + .blueprint.json + res://...)
npm run cli -- export robot_guardian --out assets/enemies/drone_01.glb
npm run cli -- export robot_guardian --out assets/enemies/drone_01_anims.glb --export-mode animation_library
```
