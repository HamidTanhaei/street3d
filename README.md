# Street 3D (prototype)

Pick a point on the map → walk the street in a 3D scene generated from open data.

Live web: https://hamidtanhaei.github.io/street3d/ · APK: https://github.com/HamidTanhaei/street3d/releases/latest/download/Street3D.apk

## How the 3D world is made
| Layer | Source | How |
|---|---|---|
| Buildings | OpenStreetMap (Overpass, OSM API fallback) | footprints extruded to `height` / `building:levels × 3.2 m`; unknown heights estimated (10–17 m) |
| Facades | procedural | window grid texture in metres (one bay × one floor), tinted with `building:colour` or a palette |
| Roofs | satellite | colour = robust median of satellite pixels inside the footprint |
| Roads | OSM geometry + satellite | ribbons with real width (`width`/`lanes`/class); every 12 m piece gets its colour from the satellite pixels on the carriageway (trees/shadows rejected), on a procedural asphalt texture; lane markings from `lanes`/`oneway` |
| Ground | Esri World Imagery z18–19 | stitched into one texture and draped on the ground |
| Trees | OSM trees + satellite | green canopy detected beside roads → a tree is planted there |

Modes: **Hybrid** (satellite ground + rebuilt asphalt roads), **Satellite** (raw drape), **Stylised** (no imagery; paving + parks).
Camera: **Walk** (eye height 1.7 m, joystick + drag to look) or **Drone** (orbit, pinch zoom).

## Verdict
- Satellite drape alone is blurry at street level (0.5 m/pixel); good from drone height.
- Sampling the satellite colour per road piece and redrawing the road as textured asphalt looks clean at street level.
- Heights are the weak point in Iran: most OSM buildings have no height/levels tag, so heights are estimated.
- Next steps for realism: Google Photorealistic 3D Tiles where covered (not Iran), AI facade textures, Mapillary street photos.
