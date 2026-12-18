# Attack on Titan · Playable Sky Island 3D

An interactive **Three.js + Custom GLSL** 3D floating Sky Island recreating the iconic concentric walls of *Attack on Titan* (**Wall Maria, Wall Rose, and Wall Sina**), complete with canon proportions, real **Poly Haven 2K blue-sky HDRI** lighting, destructible segmented walls, rigid-body debris physics, and a **playable Colossal Titan**.

> **Zero external paid APIs · Zero build step · GitHub Pages ready**

![Sky Island Overview](docs/overview.png)

## Key Features

- **Canon Concentric Wall Proportions (`250 : 380 : 480`):**
  - **Wall Sina:** `Ø 500 km` (core radius `250 km`, enclosing **Mitras** capital)
  - **Wall Rose:** `Ø 760 km` (`130 km` gap from Sina)
  - **Wall Maria:** `Ø 960 km` (`100 km` gap from Rose)
  - **12 Protruding Semicircular Districts** + **Mitras Royal Capital** (zero people inside — pure architecture & landscape)
  - **Exact Titan : Wall Height Ratio:** `60 m : 50 m` (`1.2×`)
- **Real Blue-Sky HDRI & Sun Alignment:**
  - Uses CC0 **Poly Haven 2K** (`kloofendal_48d_partly_cloudy_puresky_2k.hdr`) loaded via `HDRLoader` + `PMREMGenerator` for realistic blue-sky reflections and daylight IBL.
  - Dynamically detects the brightest sun pixel inside the HDRI and aligns directional shadows, solar disc halo, and god rays to `0.000°` angular error.
- **Playable Colossal Titan & Destruction Physics:**
  - Walk, sprint, turn, punch, gate-kick, and unleash radial steam blasts.
  - **Segmented destructible walls (`198` segments)**, **merlons (`946`)**, **buttresses (`182`)**, **houses (`829`)**, **pine trees (`2,250`)**, **towers (`48`)**, **boulders (`48`)**, **rubble (`171`)**, **gates (`25`)**, and **Mitras palace**.
  - **Hard Sky-Island cliff containment** (cannot jump or fall off the island), solid collision against intact walls, walk-through holes once walls are breached, and an instanced gravity debris pool (`g = -26`, bounce restitution, sliding friction, ground settling).
  - Synthesized **Web Audio API** Titanic SFX (footsteps, stone shatters, kick booms, steam hiss — zero `.mp3` dependencies).
- **Photoreal Procedural Rendering:**
  - `1024×1024` procedural Canvas2D PBR textures + seamless Sobel tangent-space RGB normal maps.
  - World-space **triplanar fractured granite cliff shader** on the floating island underside + cascading animated waterfalls + wind-swayed 4-tier spruce pines.
  - `GTAOPass` screen-space ambient occlusion (`Ultra AO / Fast` toggle), `4096×4096` `PCFSoftShadowMap`, `ACESFilmic` tone mapping, and subtle bloom/film grade.

## Screenshots

| Real Sun & Blue Sky HDRI | Shiganshina Canal & Portcullis | Island Underside Cliffs |
| :---: | :---: | :---: |
| ![Sun and Blue Sky](docs/sun_sky_titan.png) | ![Shiganshina Canal](docs/shiganshina_canal.png) | ![Sky Island Underside](docs/island_underside.png) |

## Controls

| Key / Input | Play as Titan Mode (`T`) | Free Fly Mode (`T`) |
| :--- | :--- | :--- |
| **`W / A / S / D`** or **Arrows** | Walk / turn Titan | Fly freely |
| **`Shift`** | Heavy charge / sprint | Turbo speed |
| **`Q / E`** | — | Descend / ascend |
| **`Left-Click` / `F` / `J`** | Colossal Punch (L/R alternating) | Drag to rotate orbit |
| **`Right-Click` / `K` / `Space`** | Colossal Gate Kick | `Space` toggles Auto-Orbit |
| **`G`** | Steam Blast shockwave | — |
| **`V`** | Toggle 3rd-Person / 1st-Person POV | — |
| **`1` – `7`** | Switch to camera presets (`Top-Down`, `Rear`, `Gate`, `Canal`, `Orbit`, `Underside`, `Sun & Sky`) | Same |
| **`M`** | Mute / unmute Web Audio SFX | Same |
| **`R`** | Reset destroyed world & Titan | Reset camera |

## Run Locally

No build step required! Just serve the folder over HTTP (for ES modules & `.hdr` loading):

```bash
npm start
# Open http://127.0.0.1:5173
```

*(By default `index.html` loads `three@0.187.0` from `cdn.jsdelivr.net`. For offline local use, run `npm install` and point the `importmap` in `index.html` to `/three/build/three.module.js` and `/three/examples/jsm/`.)*

## Credits & License

- **Project Code:** [MIT License](LICENSE)
- **Blue-Sky HDRI (`assets/sky_env_2k.hdr`):** `kloofendal_48d_partly_cloudy_puresky_2k.hdr` from [Poly Haven](https://polyhaven.com/) (CC0)
- **3D Engine:** [Three.js](https://threejs.org/) (MIT)
- *Fan-made educational 3D tribute inspired by Attack on Titan. Not affiliated with Hajime Isayama, Kodansha, or Wit Studio / MAPPA.*
