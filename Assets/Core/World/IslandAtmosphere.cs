using System;
using System.Collections.Generic;
using Core.Events;
using Core.Scripting;
using Core.TimeAndWeather;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.UI;

namespace Core.World
{
    /// <summary>
    /// Data-driven ambient motion runner for outdoor maps. Reads <see cref="AtmosphereDefinition"/> layers
    /// (camera-wrapped motes, surface-anchored vents, orbiting creatures, drifting fog sheets, pulsing ground
    /// fissures, and mood tint/vignette overlays), evaluates optional time/season/weather gates and read-only
    /// Lua conditions on state changes (never per frame), and supports runtime overrides from Lua.
    /// </summary>
    public sealed class IslandAtmosphere : MonoBehaviour,
        IEventListener<WeatherUpdateEvent>,
        IEventListener<GameTimeChangedEvent>,
        IEventListener<DayLightUpdateEvent>
    {
        private static readonly int PixelDaylightId = Shader.PropertyToID("_PixelDaylight");
        private const float MoteHalfSpanX = 20f;
        private const float MoteHalfSpanY = 12f;
        private const float FogHalfSpanX = 26f;
        private const float FogHalfSpanY = 15f;
        private const float FadeSeconds = 0.8f;

        /// <summary>The active outdoor map's atmosphere controller, or null when no outdoor map is loaded.</summary>
        public static IslandAtmosphere Current { get; private set; }

        private LowResCamera _camera;
        private Vector2 _origin;
        private TerrainPalette _palette;
        private WorldMaps _maps;
        private GroundMaterialMap _materials;
        private TerrainHeightField _heights;
        private BakedRock _rock;
        private Material _material;
        private bool _hasSea;
        private GameClock _clock;
        private WeatherManager _weather;
        private LuaRuntime _lua;

        private readonly Dictionary<string, AtmosphereDefinition> _catalog = new(StringComparer.Ordinal);
        private readonly List<string> _authoredIds = new();
        private readonly List<Texture2D> _textures = new();
        private readonly List<Sprite> _sprites = new();
        private readonly List<Texture2D> _layerTextures = new();
        private readonly List<Sprite> _layerSprites = new();
        private readonly List<GameObject> _layerObjects = new();
        private readonly List<Mote> _motes = new();
        private readonly List<VentWisp> _vents = new();
        private readonly List<Orbiter> _orbiters = new();
        private readonly List<FogSheet> _fog = new();
        private readonly List<Fissure> _fissures = new();
        private readonly List<OverlayRig> _overlays = new();

        private string _overrideId;
        private float _intensity = 1f;
        private Vector2? _windOverride;
        private float _fade = 1f;
        private float _targetFade = 1f;

        private Sprite _mote1;
        private Sprite _mote2;
        private Sprite _wispSprite;
        private Sprite _orbiterUp;
        private Sprite _orbiterDown;
        private Sprite _fogSprite;
        private Sprite[] _fissureBeds;
        private Sprite[] _fissureVeins;

        private struct Mote
        {
            public SpriteRenderer Renderer;
            public Vector2 Offset;
            public float Height;
            public Vector2 Velocity;
            public float Phase;
            public float BaseAlpha;
            public Color Color;
            public AtmosphereGate PresetGate;
            public AtmosphereGate LayerGate;
            public float Active;
            public float Target;
        }

        private struct VentWisp
        {
            public SpriteRenderer Renderer;
            public Vector2 GroundOrigin;
            public float BaseHeight;
            public float Age;
            public float Lifetime;
            public float Speed;
            public float DriftX;
            public float Phase;
            public float Scale;
            public Color Color;
            public float BaseAlpha;
            public AtmosphereGate PresetGate;
            public AtmosphereGate LayerGate;
            public float Active;
            public float Target;
        }

        private struct Orbiter
        {
            public SpriteRenderer Renderer;
            public Vector2 Center;
            public float Height;
            public float RadiusX;
            public float RadiusY;
            public float AngularSpeed;
            public float Phase;
            public float FlapSpeed;
            public Color BaseColor;
            public float BaseAlpha;
            public AtmosphereGate PresetGate;
            public AtmosphereGate LayerGate;
            public float Active;
            public float Target;
        }

        private struct FogSheet
        {
            public SpriteRenderer Renderer;
            public Vector2 Offset;
            public float Height;
            public Vector2 Velocity;
            public float Phase;
            public float Scale;
            public Color Color;
            public float BaseAlpha;
            public AtmosphereGate PresetGate;
            public AtmosphereGate LayerGate;
            public float Active;
            public float Target;
        }

        private struct Fissure
        {
            public SpriteRenderer Halo;
            public SpriteRenderer Core;
            public PixelLight Light;
            public float PulseSpeed;
            public float Phase;
            public Color HaloColor;
            public Color CoreColor;
            public float BaseAlpha;
            public AtmosphereGate PresetGate;
            public AtmosphereGate LayerGate;
            public float Active;
            public float Target;
        }

        private struct OverlayRig
        {
            public RawImage Tint;
            public RawImage Vignette;
            public AtmosphereOverlay Settings;
            public AtmosphereGate PresetGate;
            public float Active;
            public float Target;
        }

        private GameObject _overlayCanvas;
        private Volume _bloomVolume;
        private VolumeProfile _bloomProfile;
        private Bloom _bloom;
        private Color _weatherDaylight = Color.white;
        private bool _appliedAmbient;
        private Material _ownedMaterial;

        internal void Configure(
            LowResCamera pixelCamera,
            WorldMaps maps,
            GroundMaterialMap materials,
            TerrainHeightField heights,
            BakedRock rock,
            Material translucentMaterial,
            Vector2 origin,
            bool hasSea,
            TerrainPalette palette,
            IReadOnlyList<string> atmosphereIds,
            GameClock clock = null,
            WeatherManager weather = null,
            LuaRuntime lua = null)
        {
            _camera = pixelCamera;
            _maps = maps;
            _materials = materials;
            _heights = heights;
            _rock = rock;
            var atmosphereShader = Shader.Find("World/Atmosphere Sprite");
            if (atmosphereShader)
            {
                if (_ownedMaterial) Destroy(_ownedMaterial);
                _ownedMaterial = new Material(atmosphereShader) { name = "Atmosphere sprite" };
                _material = _ownedMaterial;
            }
            else
            {
                _material = translucentMaterial;
            }
            _origin = origin;
            _hasSea = hasSea;
            _palette = palette;
            _clock = clock;
            _weather = weather;
            _lua = lua;

            _catalog.Clear();
            if (palette.atmospheres != null)
                foreach (var definition in palette.atmospheres)
                    if (definition) _catalog[definition.name] = definition;

            _authoredIds.Clear();
            if (atmosphereIds != null)
                foreach (var id in atmosphereIds)
                {
                    ValidateAtmosphereId(id);
                    _authoredIds.Add(id);
                }

            _mote1 = CreateSprite("Atmosphere mote 1", 1, 1, new Vector2(0.5f, 0.5f), new Color32[] { new(255, 255, 255, 255) });
            _mote2 = CreateSprite("Atmosphere mote 2", 2, 1, new Vector2(0.5f, 0.5f), new Color32[]
            {
                new(255, 255, 255, 255),
                new(255, 255, 255, 190),
            });
            _wispSprite = CreateWispSprite();
            _orbiterUp = CreateOrbiterSprite(wingsUp: true);
            _orbiterDown = CreateOrbiterSprite(wingsUp: false);
            _fogSprite = CreateFogSprite();
            CreateFissureSprites(out _fissureBeds, out _fissureVeins);

            Current = this;
            if (_lua != null) _lua.StateWritten += OnStateWritten;
            RebuildLayers(_authoredIds);
            RefreshGates(snap: true);
        }

        public void ValidateAtmosphereId(string id)
        {
            if (string.IsNullOrWhiteSpace(id) || !_catalog.ContainsKey(id))
                throw new InvalidOperationException($"Terrain palette '{_palette.name}' does not define atmosphere '{id}'.");
        }

        /// <summary>Replaces the active atmosphere presets with the given preset and intensity multiplier (0–3).</summary>
        public void SetOverride(string atmosphereId, float intensity = 1f)
        {
            ValidateAtmosphereId(atmosphereId);
            if (!float.IsFinite(intensity) || intensity < 0f || intensity > 3f)
                throw new ArgumentOutOfRangeException(nameof(intensity), "Atmosphere intensity must be between 0 and 3.");
            _overrideId = atmosphereId;
            _intensity = intensity;
            _targetFade = intensity;
            RebuildLayers(new[] { atmosphereId });
            RefreshGates(snap: false);
        }

        /// <summary>Restores the map's authored atmosphere presets and default wind.</summary>
        public void ClearOverride()
        {
            _overrideId = null;
            _intensity = 1f;
            _targetFade = 1f;
            _windOverride = null;
            RebuildLayers(_authoredIds);
            RefreshGates(snap: false);
        }

        /// <summary>Overrides mote and vent drift velocity in tiles per second.</summary>
        public void SetWind(float vx, float vy)
        {
            if (!float.IsFinite(vx) || !float.IsFinite(vy) || Mathf.Abs(vx) > 5f || Mathf.Abs(vy) > 5f)
                throw new ArgumentOutOfRangeException(nameof(vx), "Wind components must be finite values within [-5, 5].");
            _windOverride = new Vector2(vx, vy);
        }

        private void OnEnable()
        {
            this.Subscribe<WeatherUpdateEvent>();
            this.Subscribe<GameTimeChangedEvent>();
            this.Subscribe<DayLightUpdateEvent>();
        }

        private void OnDisable()
        {
            this.Unsubscribe<WeatherUpdateEvent>();
            this.Unsubscribe<GameTimeChangedEvent>();
            this.Unsubscribe<DayLightUpdateEvent>();
            RestoreAmbient();
        }

        public void OnEvent(WeatherUpdateEvent _) => RefreshGates(snap: false);
        public void OnEvent(GameTimeChangedEvent _) => RefreshGates(snap: false);
        public void OnEvent(DayLightUpdateEvent e) => _weatherDaylight = e.Color;
        private void OnStateWritten() => RefreshGates(snap: false);

        private void RestoreAmbient()
        {
            if (!_appliedAmbient) return;
            _appliedAmbient = false;
            Shader.SetGlobalColor(PixelDaylightId, new Color(_weatherDaylight.r, _weatherDaylight.g, _weatherDaylight.b, 1f));
        }

        private void RebuildLayers(IReadOnlyList<string> ids)
        {
            foreach (var obj in _layerObjects) Destroy(obj);
            foreach (var sprite in _layerSprites) Destroy(sprite);
            foreach (var texture in _layerTextures) Destroy(texture);
            _layerObjects.Clear();
            _layerSprites.Clear();
            _layerTextures.Clear();
            _motes.Clear();
            _vents.Clear();
            _orbiters.Clear();
            _fog.Clear();
            _fissures.Clear();
            _overlays.Clear();

            if (ids.Count == 0) return;

            var seed = _maps.Width * 73856093 ^ _maps.Height * 19349663 ^ (_hasSea ? 83492791 : 0);
            var random = new System.Random(seed);
            var center = new Vector2(_maps.Width * 0.5f, _maps.Height * 0.5f);

            foreach (var id in ids)
            {
                var definition = _catalog[id];
                if (definition.overlay.enabled)
                    SpawnOverlay(definition.gate, definition.overlay);
                foreach (var layer in definition.motes ?? Array.Empty<AtmosphereMoteLayer>())
                    SpawnMotes(definition.gate, layer, random);
                foreach (var layer in definition.vents ?? Array.Empty<AtmosphereVentLayer>())
                    SpawnVents(definition.gate, layer, random);
                foreach (var layer in definition.orbiters ?? Array.Empty<AtmosphereOrbiterLayer>())
                    if (!layer.requiresSea || _hasSea)
                        SpawnOrbiters(definition.gate, layer, center, random);
                foreach (var layer in definition.fog ?? Array.Empty<AtmosphereFogLayer>())
                    SpawnFog(definition.gate, layer, random);
                foreach (var layer in definition.fissures ?? Array.Empty<AtmosphereFissureLayer>())
                    SpawnFissures(definition.gate, layer, random);
            }
        }

        private bool EvaluateGate(AtmosphereGate gate)
        {
            if (_clock != null)
            {
                var now = _clock.CurrentTime;
                if (!gate.MatchesTime(now.Hour) || !gate.MatchesSeason(now.Season)) return false;
            }
            if (_weather != null && !gate.MatchesWeather(_weather.CurrentWeather)) return false;
            if (!string.IsNullOrWhiteSpace(gate.condition) && _lua != null)
            {
                if (!_lua.Conditions.EvaluateCondition(gate.condition)) return false;
            }
            return true;
        }

        private void RefreshGates(bool snap)
        {
            _targetFade = _overrideId != null ? _intensity : 1f;
            if (snap) _fade = _targetFade;

            for (var i = 0; i < _motes.Count; i++)
            {
                var m = _motes[i];
                m.Target = EvaluateGate(m.PresetGate) && EvaluateGate(m.LayerGate) ? 1f : 0f;
                if (snap) m.Active = m.Target;
                _motes[i] = m;
            }
            for (var i = 0; i < _vents.Count; i++)
            {
                var v = _vents[i];
                v.Target = EvaluateGate(v.PresetGate) && EvaluateGate(v.LayerGate) ? 1f : 0f;
                if (snap) v.Active = v.Target;
                _vents[i] = v;
            }
            for (var i = 0; i < _orbiters.Count; i++)
            {
                var o = _orbiters[i];
                o.Target = EvaluateGate(o.PresetGate) && EvaluateGate(o.LayerGate) ? 1f : 0f;
                if (snap) o.Active = o.Target;
                _orbiters[i] = o;
            }
            for (var i = 0; i < _fog.Count; i++)
            {
                var f = _fog[i];
                f.Target = EvaluateGate(f.PresetGate) && EvaluateGate(f.LayerGate) ? 1f : 0f;
                if (snap) f.Active = f.Target;
                _fog[i] = f;
            }
            for (var i = 0; i < _fissures.Count; i++)
            {
                var fi = _fissures[i];
                fi.Target = EvaluateGate(fi.PresetGate) && EvaluateGate(fi.LayerGate) ? 1f : 0f;
                if (snap) fi.Active = fi.Target;
                _fissures[i] = fi;
            }
            for (var i = 0; i < _overlays.Count; i++)
            {
                var ov = _overlays[i];
                ov.Target = EvaluateGate(ov.PresetGate) && EvaluateGate(ov.Settings.gate) ? 1f : 0f;
                if (snap) ov.Active = ov.Target;
                _overlays[i] = ov;
            }
        }

        private void SpawnMotes(AtmosphereGate presetGate, AtmosphereMoteLayer layer, System.Random random)
        {
            var sprite = layer.size >= 2 ? _mote2 : _mote1;
            for (var i = 0; i < layer.count; i++)
            {
                var renderer = SpawnSprite("Atmosphere mote", sprite);
                renderer.sortingOrder = 5;
                _motes.Add(new Mote
                {
                    Renderer = renderer,
                    Offset = new Vector2(
                        (float)(random.NextDouble() * 2 - 1) * MoteHalfSpanX,
                        (float)(random.NextDouble() * 2 - 1) * MoteHalfSpanY),
                    Height = _heights.TopLevel + 1.5f + (float)random.NextDouble() * 2.5f,
                    Velocity = new Vector2(Pick(random, layer.speed), Pick(random, layer.driftY)),
                    Phase = (float)(random.NextDouble() * Mathf.PI * 2),
                    BaseAlpha = layer.alpha,
                    Color = layer.color,
                    PresetGate = presetGate,
                    LayerGate = layer.gate,
                    Active = 1f,
                    Target = 1f,
                });
            }
        }

        private void SpawnVents(AtmosphereGate presetGate, AtmosphereVentLayer layer, System.Random random)
        {
            var allowed = new HashSet<GroundMaterial>(layer.materials ?? Array.Empty<GroundMaterial>());
            if (allowed.Count == 0 || layer.maxCount <= 0) return;

            var candidates = new List<Vector2>();
            for (var y = 1; y < _maps.Height - 1; y++)
            for (var x = 1; x < _maps.Width - 1; x++)
            {
                if (_maps.Sea[_maps.Index(x, y)]) continue;
                if (!allowed.Contains(_materials.MainAt(x, y))) continue;
                var texel = new Vector2Int(
                    x * LowResCamera.PixelsPerUnit + LowResCamera.PixelsPerUnit / 2,
                    y * LowResCamera.PixelsPerUnit + LowResCamera.PixelsPerUnit / 2);
                if (_rock && _rock.Covers(texel)) continue;
                candidates.Add(new Vector2(x + 0.5f, y + 0.5f));
            }
            if (candidates.Count == 0) return;

            var chosen = new List<Vector2>(layer.maxCount);
            for (var attempt = 0; attempt < candidates.Count && chosen.Count < layer.maxCount; attempt++)
            {
                var pick = candidates[random.Next(candidates.Count)];
                var farEnough = true;
                foreach (var existing in chosen)
                    if (Vector2.Distance(existing, pick) < layer.spacing) { farEnough = false; break; }
                if (farEnough) chosen.Add(pick);
            }

            foreach (var vent in chosen)
            {
                var baseHeight = _heights.GroundHeight(vent);
                for (var puff = 0; puff < layer.puffsPerVent; puff++)
                {
                    var renderer = SpawnSprite("Atmosphere vent wisp", _wispSprite);
                    renderer.sortingOrder = 4;
                    var lifetime = Pick(random, layer.lifetime);
                    _vents.Add(new VentWisp
                    {
                        Renderer = renderer,
                        GroundOrigin = vent,
                        BaseHeight = baseHeight,
                        Age = puff * lifetime / layer.puffsPerVent,
                        Lifetime = lifetime,
                        Speed = Pick(random, layer.riseSpeed),
                        DriftX = Pick(random, layer.driftX),
                        Phase = (float)(random.NextDouble() * Mathf.PI * 2),
                        Scale = Pick(random, layer.scale),
                        Color = layer.color,
                        BaseAlpha = layer.alpha,
                        PresetGate = presetGate,
                        LayerGate = layer.gate,
                        Active = 1f,
                        Target = 1f,
                    });
                }
            }
        }

        private void SpawnOrbiters(AtmosphereGate presetGate, AtmosphereOrbiterLayer layer, Vector2 center, System.Random random)
        {
            for (var i = 0; i < layer.count; i++)
            {
                var renderer = SpawnSprite("Atmosphere orbiter", _orbiterUp);
                renderer.sortingOrder = 6;
                var offsetAngle = (float)(random.NextDouble() * Mathf.PI * 2);
                var offsetRadius = 6f + (float)random.NextDouble() * 10f;
                var dir = i % 2 == 0 ? 1f : -1f;
                _orbiters.Add(new Orbiter
                {
                    Renderer = renderer,
                    Center = center + new Vector2(Mathf.Cos(offsetAngle), Mathf.Sin(offsetAngle)) * offsetRadius,
                    Height = _heights.TopLevel + layer.heightOffset + i * 0.8f,
                    RadiusX = Pick(random, layer.radiusX),
                    RadiusY = Pick(random, layer.radiusY),
                    AngularSpeed = dir * Pick(random, layer.angularSpeed),
                    Phase = (float)(random.NextDouble() * Mathf.PI * 2),
                    FlapSpeed = Pick(random, layer.flapSpeed),
                    BaseColor = layer.color,
                    BaseAlpha = layer.alpha,
                    PresetGate = presetGate,
                    LayerGate = layer.gate,
                    Active = 1f,
                    Target = 1f,
                });
            }
        }

        private void SpawnFog(AtmosphereGate presetGate, AtmosphereFogLayer layer, System.Random random)
        {
            for (var i = 0; i < layer.count; i++)
            {
                var renderer = SpawnSprite("Atmosphere fog", _fogSprite);
                renderer.sortingOrder = 7;
                var scale = Pick(random, layer.scale);
                renderer.transform.localScale = new Vector3(scale, scale * (0.8f + (float)random.NextDouble() * 0.4f), 1f);
                _fog.Add(new FogSheet
                {
                    Renderer = renderer,
                    Offset = new Vector2(
                        (float)(random.NextDouble() * 2 - 1) * FogHalfSpanX,
                        (float)(random.NextDouble() * 2 - 1) * FogHalfSpanY),
                    Height = _heights.TopLevel + layer.heightOffset + i * 0.08f,
                    Velocity = new Vector2(Pick(random, layer.speed), Pick(random, layer.driftY)),
                    Phase = (float)(random.NextDouble() * Mathf.PI * 2),
                    Scale = scale,
                    Color = layer.color,
                    BaseAlpha = layer.alpha,
                    PresetGate = presetGate,
                    LayerGate = layer.gate,
                    Active = 1f,
                    Target = 1f,
                });
            }
        }

        private void SpawnFissures(AtmosphereGate presetGate, AtmosphereFissureLayer layer, System.Random random)
        {
            var allowed = new HashSet<GroundMaterial>(layer.materials ?? Array.Empty<GroundMaterial>());
            if (allowed.Count == 0 || layer.maxCount <= 0) return;

            var preferred = new List<Vector2>();
            var fallback = new List<Vector2>();
            for (var y = 1; y < _maps.Height - 1; y++)
            for (var x = 1; x < _maps.Width - 1; x++)
            {
                var idx = _maps.Index(x, y);
                if (_maps.Sea[idx]) continue;
                if (!allowed.Contains(_materials.MainAt(x, y))) continue;
                var texel = new Vector2Int(
                    x * LowResCamera.PixelsPerUnit + LowResCamera.PixelsPerUnit / 2,
                    y * LowResCamera.PixelsPerUnit + LowResCamera.PixelsPerUnit / 2);
                if (_rock && _rock.Covers(texel)) continue;

                var level = _maps.Levels[idx];
                var nearCliff = false;
                if (layer.preferCliffBase)
                {
                    foreach (var dir in new[] { Vector2Int.left, Vector2Int.right, Vector2Int.up, Vector2Int.down })
                    {
                        var nx = x + dir.x;
                        var ny = y + dir.y;
                        var nIdx = _maps.Index(nx, ny);
                        var nTexel = new Vector2Int(
                            nx * LowResCamera.PixelsPerUnit + LowResCamera.PixelsPerUnit / 2,
                            ny * LowResCamera.PixelsPerUnit + LowResCamera.PixelsPerUnit / 2);
                        if (_maps.Levels[nIdx] > level || (_rock && _rock.Covers(nTexel)))
                        {
                            nearCliff = true;
                            break;
                        }
                    }
                }
                (nearCliff ? preferred : fallback).Add(new Vector2(x + 0.5f, y + 0.5f));
            }

            var chosen = new List<Vector2>(layer.maxCount);
            void PickFrom(List<Vector2> pool)
            {
                for (var attempt = 0; attempt < pool.Count * 2 && chosen.Count < layer.maxCount; attempt++)
                {
                    if (pool.Count == 0) break;
                    var pick = pool[random.Next(pool.Count)];
                    var farEnough = true;
                    foreach (var existing in chosen)
                        if (Vector2.Distance(existing, pick) < layer.spacing) { farEnough = false; break; }
                    if (farEnough) chosen.Add(pick);
                }
            }
            PickFrom(preferred);
            PickFrom(fallback);

            foreach (var pos in chosen)
            {
                var baseHeight = _heights.GroundHeight(pos);
                var scale = Pick(random, layer.scale);
                var flip = random.Next(2) == 0;
                var worldPos = new Vector3(_origin.x + pos.x, _origin.y + pos.y, -(baseHeight + 0.06f));

                var variant = random.Next(_fissureBeds.Length);
                var halo = SpawnSprite("Atmosphere fissure bed", _fissureBeds[variant]);
                halo.sortingOrder = 1;
                halo.flipX = flip;
                halo.transform.position = worldPos;
                halo.transform.localScale = Vector3.one * scale;

                var core = SpawnSprite("Atmosphere fissure vein", _fissureVeins[variant]);
                core.sortingOrder = 2;
                core.flipX = flip;
                core.transform.position = new Vector3(worldPos.x, worldPos.y, worldPos.z - 0.01f);
                core.transform.localScale = Vector3.one * scale;

                PixelLight light = null;
                if (layer.lightRadius > 0f)
                {
                    light = core.gameObject.AddComponent<PixelLight>();
                    light.Configure(layer.lightColor, layer.lightRadius, layer.lightHeight);
                }

                _fissures.Add(new Fissure
                {
                    Halo = halo,
                    Core = core,
                    Light = light,
                    PulseSpeed = Pick(random, layer.pulseSpeed),
                    Phase = (float)(random.NextDouble() * Mathf.PI * 2),
                    HaloColor = layer.color,
                    CoreColor = layer.coreColor,
                    BaseAlpha = layer.alpha,
                    PresetGate = presetGate,
                    LayerGate = layer.gate,
                    Active = 1f,
                    Target = 1f,
                });
            }
        }

        private void SpawnOverlay(AtmosphereGate presetGate, AtmosphereOverlay settings)
        {
            if (!_overlayCanvas)
            {
                _overlayCanvas = new GameObject("Atmosphere overlay", typeof(Canvas));
                _overlayCanvas.transform.SetParent(transform, false);
                var canvas = _overlayCanvas.GetComponent<Canvas>();
                canvas.renderMode = RenderMode.ScreenSpaceOverlay;
                canvas.sortingOrder = -1;
            }
            RawImage MakeImage(string label, Texture texture)
            {
                var go = new GameObject(label, typeof(RectTransform), typeof(RawImage));
                go.transform.SetParent(_overlayCanvas.transform, false);
                var rect = go.GetComponent<RectTransform>();
                rect.anchorMin = Vector2.zero;
                rect.anchorMax = Vector2.one;
                rect.offsetMin = Vector2.zero;
                rect.offsetMax = Vector2.zero;
                var img = go.GetComponent<RawImage>();
                img.texture = texture;
                img.raycastTarget = false;
                _layerObjects.Add(go);
                return img;
            }

            RawImage tint = settings.tintAlpha > 0f ? MakeImage("Atmosphere tint", Texture2D.whiteTexture) : null;
            RawImage vignette = settings.vignetteAlpha > 0f
                ? MakeImage("Atmosphere vignette", CreateVignetteTexture(settings.vignetteInner, settings.vignetteOuter))
                : null;
            _overlays.Add(new OverlayRig
            {
                Tint = tint,
                Vignette = vignette,
                Settings = settings,
                PresetGate = presetGate,
                Active = 1f,
                Target = 1f,
            });
        }

        private void LateUpdate()
        {
            if (!_camera) return;
            var dt = Time.deltaTime;
            var fadeStep = dt / FadeSeconds;
            var time = Time.time;
            var focus = _camera.Focus - _origin;
            _fade = Mathf.MoveTowards(_fade, _targetFade, fadeStep);

            for (var i = 0; i < _motes.Count; i++)
            {
                var mote = _motes[i];
                mote.Active = Mathf.MoveTowards(mote.Active, mote.Target, fadeStep);
                var velocity = _windOverride ?? mote.Velocity;
                mote.Offset += velocity * dt;
                var relX = mote.Offset.x - focus.x;
                if (relX > MoteHalfSpanX) mote.Offset.x -= Mathf.Ceil((relX - MoteHalfSpanX) / (MoteHalfSpanX * 2f)) * MoteHalfSpanX * 2f;
                else if (relX < -MoteHalfSpanX) mote.Offset.x += Mathf.Ceil((-MoteHalfSpanX - relX) / (MoteHalfSpanX * 2f)) * MoteHalfSpanX * 2f;
                var relY = mote.Offset.y - focus.y;
                if (relY > MoteHalfSpanY) mote.Offset.y -= Mathf.Ceil((relY - MoteHalfSpanY) / (MoteHalfSpanY * 2f)) * MoteHalfSpanY * 2f;
                else if (relY < -MoteHalfSpanY) mote.Offset.y += Mathf.Ceil((-MoteHalfSpanY - relY) / (MoteHalfSpanY * 2f)) * MoteHalfSpanY * 2f;
                _motes[i] = mote;

                var visible = mote.Active * _fade > 0.005f;
                mote.Renderer.enabled = visible;
                if (!visible) continue;

                var bob = Mathf.Sin(time * 1.6f + mote.Phase) * 0.35f;
                mote.Renderer.transform.position = new Vector3(
                    _origin.x + mote.Offset.x,
                    _origin.y + mote.Offset.y + bob,
                    -mote.Height);

                var edgeFade = Mathf.Clamp01(1f - Mathf.Max(
                    Mathf.Abs(mote.Offset.x - focus.x) / MoteHalfSpanX,
                    Mathf.Abs(mote.Offset.y - focus.y) / MoteHalfSpanY) * 1.15f + 0.15f);
                var shimmer = 0.72f + 0.28f * Mathf.Sin(time * 2.7f + mote.Phase);
                var c = mote.Color;
                c.a = Mathf.Clamp01(mote.BaseAlpha * edgeFade * shimmer * mote.Active * _fade);
                mote.Renderer.color = c;
            }

            for (var i = 0; i < _vents.Count; i++)
            {
                var wisp = _vents[i];
                wisp.Active = Mathf.MoveTowards(wisp.Active, wisp.Target, fadeStep);
                wisp.Age += dt;
                if (wisp.Age >= wisp.Lifetime) wisp.Age -= wisp.Lifetime;
                _vents[i] = wisp;

                var visible = wisp.Active * _fade > 0.005f;
                wisp.Renderer.enabled = visible;
                if (!visible) continue;

                var progress = wisp.Age / wisp.Lifetime;
                var fade = Mathf.SmoothStep(0f, 1f, Mathf.InverseLerp(0f, 0.25f, progress))
                    * Mathf.SmoothStep(1f, 0f, Mathf.InverseLerp(0.55f, 1f, progress));
                var sway = Mathf.Sin(time * 1.2f + wisp.Phase) * 0.16f;
                var driftX = _windOverride.HasValue ? _windOverride.Value.x * 0.35f : wisp.DriftX;
                wisp.Renderer.transform.position = new Vector3(
                    _origin.x + wisp.GroundOrigin.x + wisp.Age * driftX + sway,
                    _origin.y + wisp.GroundOrigin.y,
                    -(wisp.BaseHeight + 0.2f + wisp.Age * wisp.Speed));
                wisp.Renderer.transform.localScale = Vector3.one * (wisp.Scale * (0.75f + 0.9f * progress));
                var c = wisp.Color;
                c.a = Mathf.Clamp01(wisp.BaseAlpha * fade * wisp.Active * _fade);
                wisp.Renderer.color = c;
            }

            for (var i = 0; i < _orbiters.Count; i++)
            {
                var orbiter = _orbiters[i];
                orbiter.Active = Mathf.MoveTowards(orbiter.Active, orbiter.Target, fadeStep);
                _orbiters[i] = orbiter;

                var visible = orbiter.Active * _fade > 0.005f;
                orbiter.Renderer.enabled = visible;
                if (!visible) continue;

                var angle = orbiter.Phase + time * orbiter.AngularSpeed;
                var pos = orbiter.Center + new Vector2(Mathf.Cos(angle) * orbiter.RadiusX, Mathf.Sin(angle) * orbiter.RadiusY);
                orbiter.Renderer.transform.position = new Vector3(_origin.x + pos.x, _origin.y + pos.y, -orbiter.Height);
                orbiter.Renderer.sprite = Mathf.Sin(time * orbiter.FlapSpeed + orbiter.Phase) >= 0f ? _orbiterUp : _orbiterDown;
                var c = orbiter.BaseColor;
                c.a = Mathf.Clamp01(orbiter.BaseAlpha * orbiter.Active * _fade);
                orbiter.Renderer.color = c;
            }

            for (var i = 0; i < _fog.Count; i++)
            {
                var sheet = _fog[i];
                sheet.Active = Mathf.MoveTowards(sheet.Active, sheet.Target, fadeStep);
                var velocity = _windOverride.HasValue ? _windOverride.Value * 0.35f : sheet.Velocity;
                sheet.Offset += velocity * dt;
                var relX = sheet.Offset.x - focus.x;
                if (relX > FogHalfSpanX) sheet.Offset.x -= Mathf.Ceil((relX - FogHalfSpanX) / (FogHalfSpanX * 2f)) * FogHalfSpanX * 2f;
                else if (relX < -FogHalfSpanX) sheet.Offset.x += Mathf.Ceil((-FogHalfSpanX - relX) / (FogHalfSpanX * 2f)) * FogHalfSpanX * 2f;
                var relY = sheet.Offset.y - focus.y;
                if (relY > FogHalfSpanY) sheet.Offset.y -= Mathf.Ceil((relY - FogHalfSpanY) / (FogHalfSpanY * 2f)) * FogHalfSpanY * 2f;
                else if (relY < -FogHalfSpanY) sheet.Offset.y += Mathf.Ceil((-FogHalfSpanY - relY) / (FogHalfSpanY * 2f)) * FogHalfSpanY * 2f;
                _fog[i] = sheet;

                var visible = sheet.Active * _fade > 0.005f;
                sheet.Renderer.enabled = visible;
                if (!visible) continue;

                var sway = Mathf.Sin(time * 0.35f + sheet.Phase) * 0.6f;
                sheet.Renderer.transform.position = new Vector3(
                    _origin.x + sheet.Offset.x,
                    _origin.y + sheet.Offset.y - sheet.Height + sway,
                    -sheet.Height);
                var edgeFade = Mathf.Clamp01(1f - Mathf.Max(
                    Mathf.Abs(sheet.Offset.x - focus.x) / FogHalfSpanX,
                    Mathf.Abs(sheet.Offset.y - focus.y) / FogHalfSpanY) * 1.15f + 0.15f);
                var breathe = 0.85f + 0.15f * Mathf.Sin(time * 0.5f + sheet.Phase);
                var c = sheet.Color;
                c.a = Mathf.Clamp01(sheet.BaseAlpha * edgeFade * breathe * sheet.Active * _fade);
                sheet.Renderer.color = c;
            }

            for (var i = 0; i < _fissures.Count; i++)
            {
                var fi = _fissures[i];
                fi.Active = Mathf.MoveTowards(fi.Active, fi.Target, fadeStep);
                _fissures[i] = fi;

                var visible = fi.Active * _fade > 0.005f;
                fi.Halo.enabled = visible;
                fi.Core.enabled = visible;
                if (fi.Light) fi.Light.enabled = visible;
                if (!visible) continue;

                var wave = 0.5f + 0.5f * Mathf.Sin(time * fi.PulseSpeed + fi.Phase);
                var flicker = 0.85f + 0.15f * Mathf.Sin(time * fi.PulseSpeed * 3.1f + fi.Phase * 2.3f);
                var pulse = (0.45f + 0.55f * wave) * flicker;
                fi.Halo.color = new Color(1f, 1f, 1f, Mathf.Clamp01(fi.Active * _fade * fi.BaseAlpha));
                var hdr = 1.4f + 1.2f * pulse;
                fi.Core.color = new Color(hdr, hdr, hdr, Mathf.Clamp01(fi.Active * _fade * fi.BaseAlpha));
            }

            if (_overlays.Count > 0)
            {
                var ambient = _weatherDaylight;
                var hasAmbient = false;
                var bloomIntensity = 0f;
                var bloomThreshold = 1f;
                for (var i = 0; i < _overlays.Count; i++)
                {
                    var ov = _overlays[i];
                    ov.Active = Mathf.MoveTowards(ov.Active, ov.Target, fadeStep);
                    _overlays[i] = ov;

                    var weight = ov.Active * _fade;
                    var pulse = ov.Settings.pulseStrength > 0f
                        ? 1f + ov.Settings.pulseStrength * Mathf.Sin(time * ov.Settings.pulseSpeed)
                        : 1f;
                    var visible = weight > 0.005f;

                    if (ov.Settings.ambientStrength > 0f && visible)
                    {
                        var mix = Mathf.Clamp01(ov.Settings.ambientStrength * weight);
                        ambient = Color.Lerp(ambient, ov.Settings.ambientColor, mix);
                        hasAmbient = true;
                    }
                    if (ov.Settings.bloomIntensity > 0f && visible)
                    {
                        var b = ov.Settings.bloomIntensity * weight * pulse;
                        if (b > bloomIntensity)
                        {
                            bloomIntensity = b;
                            bloomThreshold = ov.Settings.bloomThreshold;
                        }
                    }

                    if (ov.Tint)
                    {
                        ov.Tint.enabled = visible;
                        if (visible)
                        {
                            var tc = ov.Settings.tint;
                            tc.a = Mathf.Clamp01(ov.Settings.tintAlpha * weight);
                            ov.Tint.color = tc;
                        }
                    }
                    if (ov.Vignette)
                    {
                        ov.Vignette.enabled = visible;
                        if (visible)
                        {
                            var vc = ov.Settings.vignetteColor;
                            vc.a = Mathf.Clamp01(ov.Settings.vignetteAlpha * weight * pulse);
                            ov.Vignette.color = vc;
                        }
                    }
                }
                if (hasAmbient)
                {
                    _appliedAmbient = true;
                    Shader.SetGlobalColor(PixelDaylightId, new Color(ambient.r, ambient.g, ambient.b, 1f));
                }
                else
                {
                    RestoreAmbient();
                }
                ApplyBloom(bloomIntensity, bloomThreshold);
            }
            else
            {
                if (_appliedAmbient) RestoreAmbient();
                ApplyBloom(0f, 1f);
            }
        }

        private void ApplyBloom(float intensity, float threshold)
        {
            if (intensity <= 0.001f)
            {
                if (_bloomVolume) _bloomVolume.enabled = false;
                return;
            }
            if (!_bloomVolume)
            {
                var go = new GameObject("Atmosphere bloom", typeof(Volume));
                go.transform.SetParent(transform, false);
                _bloomVolume = go.GetComponent<Volume>();
                _bloomVolume.isGlobal = true;
                _bloomVolume.priority = 100f;
                _bloomProfile = ScriptableObject.CreateInstance<VolumeProfile>();
                _bloomProfile.name = "Atmosphere bloom profile";
                _bloom = _bloomProfile.Add<Bloom>(overrides: true);
                _bloom.scatter.value = 0.65f;
                _bloom.highQualityFiltering.value = false;
                _bloomVolume.profile = _bloomProfile;
            }
            _bloomVolume.enabled = true;
            _bloom.threshold.value = threshold;
            _bloom.intensity.value = intensity;
        }

        private void OnDestroy()
        {
            RestoreAmbient();
            if (_ownedMaterial) Destroy(_ownedMaterial);
            if (_bloomProfile) Destroy(_bloomProfile);
            if (_lua != null) _lua.StateWritten -= OnStateWritten;
            if (Current == this) Current = null;
            foreach (var obj in _layerObjects) Destroy(obj);
            foreach (var sprite in _layerSprites) Destroy(sprite);
            foreach (var texture in _layerTextures) Destroy(texture);
            foreach (var sprite in _sprites) Destroy(sprite);
            foreach (var texture in _textures) Destroy(texture);
        }

        private static float Pick(System.Random random, Vector2 range) =>
            range.x + (float)random.NextDouble() * (range.y - range.x);

        private SpriteRenderer SpawnSprite(string label, Sprite sprite)
        {
            var go = new GameObject(label, typeof(SpriteRenderer));
            go.transform.SetParent(transform, false);
            var renderer = go.GetComponent<SpriteRenderer>();
            renderer.sprite = sprite;
            renderer.sharedMaterial = _material;
            _layerObjects.Add(go);
            return renderer;
        }

        private Sprite CreateSprite(string label, int width, int height, Vector2 pivot, Color32[] pixels)
        {
            var texture = new Texture2D(width, height, TextureFormat.RGBA32, false)
            {
                name = label,
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixels32(pixels);
            texture.Apply(false, true);
            var sprite = Sprite.Create(texture, new Rect(0, 0, width, height), pivot, LowResCamera.PixelsPerUnit);
            sprite.name = label;
            _textures.Add(texture);
            _sprites.Add(sprite);
            return sprite;
        }

        private Sprite CreateWispSprite()
        {
            const int w = 7, h = 5;
            var pixels = new Color32[w * h];
            var rows = new[]
            {
                "  ...  ",
                " .###. ",
                ".#####.",
                " .###. ",
                "  ...  ",
            };
            for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
            {
                var ch = rows[h - 1 - y][x];
                pixels[y * w + x] = ch == '#'
                    ? new Color32(255, 255, 255, 220)
                    : ch == '.' ? new Color32(255, 255, 255, 110) : default;
            }
            return CreateSprite("Atmosphere wisp", w, h, new Vector2(0.5f, 0.5f), pixels);
        }

        private Sprite CreateOrbiterSprite(bool wingsUp)
        {
            const int w = 5, h = 3;
            var pixels = new Color32[w * h];
            var rows = wingsUp
                ? new[] { "#   #", " # # ", "  #  " }
                : new[] { "     ", " # # ", "# # #" };
            for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
                pixels[y * w + x] = rows[h - 1 - y][x] == '#' ? new Color32(255, 255, 255, 255) : default;
            return CreateSprite(wingsUp ? "Atmosphere orbiter up" : "Atmosphere orbiter down", w, h, new Vector2(0.5f, 0.5f), pixels);
        }

        private Sprite CreateFogSprite()
        {
            const int w = 128, h = 64;
            var pixels = new Color32[w * h];
            var rng = new System.Random(42);
            for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
            {
                var nx = (x + 0.5f) / w * 2f - 1f;
                var ny = (y + 0.5f) / h * 2f - 1f;
                var r2 = nx * nx + ny * ny;
                if (r2 >= 1f) continue;
                var falloff = Mathf.Pow(1f - r2, 2.4f);
                var dither = (float)(rng.NextDouble() - 0.5) / 255f;
                var a = Mathf.RoundToInt(Mathf.Clamp01(falloff * 0.65f + dither) * 255f);
                pixels[y * w + x] = a > 0 ? new Color32(255, 255, 255, (byte)a) : default;
            }
            var texture = new Texture2D(w, h, TextureFormat.RGBA32, false)
            {
                name = "Atmosphere fog sheet",
                filterMode = FilterMode.Bilinear,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixels32(pixels);
            texture.Apply(false, true);
            var sprite = Sprite.Create(texture, new Rect(0, 0, w, h), new Vector2(0.5f, 0.5f), LowResCamera.PixelsPerUnit);
            sprite.name = "Atmosphere fog sheet";
            _textures.Add(texture);
            _sprites.Add(sprite);
            return sprite;
        }

        private void CreateFissureSprites(out Sprite[] beds, out Sprite[] veins)
        {
            // Long, narrow, jagged earth rifts (not small round cracks):
            // D = charred dark north lip (recessed depth), S = warm shadowed south rim,
            // R = deep crimson inner wall, O = molten orange chasm floor;
            // c = HDR orange vein, h = hot amber pinch-point (blooms selectively).
            var bedSpecs = new[]
            {
                new[]
                {
                    "                            ",
                    "                        DD  ",
                    "                    DDDRRD  ",
                    "             DD   DDRRORSD  ",
                    "        DD  DRRDDDRRORRS    ",
                    "    DDDRRDDRRORRRRROORS     ",
                    "  DDRRORRROOORRRRSSSS       ",
                    " DRORSSSSSSRRRS             ",
                    " DSS        SS              ",
                    "                            ",
                },
                new[]
                {
                    "                              ",
                    "  DD                          ",
                    " DRRD                         ",
                    "  DRRDD   DD                  ",
                    "   DRORRDDRRDD                ",
                    "    SSRRROOORRDD   DD         ",
                    "       SSRRRRORRDDDRRD        ",
                    "          SSSRRORRORSD        ",
                    "              SSSSSSS         ",
                    "                              ",
                },
                new[]
                {
                    "                          ",
                    "                   DD     ",
                    "               DDDDRRD    ",
                    "      DD     DDRRORRSD    ",
                    "    DDRRD  DDRRORRS       ",
                    "  DDRRORRDDRRORRSS        ",
                    " DRORSSRRROOORS           ",
                    " DSS    SSSRRS            ",
                    "          SS              ",
                    "                          ",
                },
            };
            var veinSpecs = new[]
            {
                new[]
                {
                    "                            ",
                    "                            ",
                    "                       cc   ",
                    "                    cchc    ",
                    "                 cchc       ",
                    "       cc  ccchchc          ",
                    "    chchchchc               ",
                    "  cc                        ",
                    "                            ",
                    "                            ",
                },
                new[]
                {
                    "                              ",
                    "                              ",
                    "   c                          ",
                    "    c                         ",
                    "     cchc  c                  ",
                    "        chchchc               ",
                    "             chcchchc         ",
                    "                  chc         ",
                    "                              ",
                    "                              ",
                },
                new[]
                {
                    "                          ",
                    "                          ",
                    "                    c     ",
                    "                cchhc     ",
                    "              chc         ",
                    "    ccchc  cchc           ",
                    "  chc   chchc             ",
                    "                          ",
                    "                          ",
                    "                          ",
                },
            };

            beds = new Sprite[bedSpecs.Length];
            veins = new Sprite[veinSpecs.Length];
            for (var v = 0; v < bedSpecs.Length; v++)
            {
                var h = bedSpecs[v].Length;
                var w = bedSpecs[v][0].Length;
                var bp = new Color32[w * h];
                var vp = new Color32[w * h];
                for (var y = 0; y < h; y++)
                for (var x = 0; x < w; x++)
                {
                    var bc = bedSpecs[v][h - 1 - y][x];
                    bp[y * w + x] = bc switch
                    {
                        'D' => new Color32(18, 12, 14, 240),
                        'S' => new Color32(46, 26, 24, 225),
                        'R' => new Color32(124, 26, 12, 255),
                        'O' => new Color32(212, 68, 18, 255),
                        _ => default,
                    };
                    var vc = veinSpecs[v][h - 1 - y][x];
                    vp[y * w + x] = vc switch
                    {
                        'c' => new Color32(255, 110, 28, 255),
                        'h' => new Color32(255, 212, 92, 255),
                        _ => default,
                    };
                }
                beds[v] = CreateSprite($"Atmosphere fissure bed {v}", w, h, new Vector2(0.5f, 0.5f), bp);
                veins[v] = CreateSprite($"Atmosphere fissure vein {v}", w, h, new Vector2(0.5f, 0.5f), vp);
            }
        }

        private Texture2D CreateVignetteTexture(float inner, float outer)
        {
            const int w = 128, h = 72;
            var pixels = new Color32[w * h];
            for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
            {
                var nx = (x + 0.5f) / w * 2f - 1f;
                var ny = (y + 0.5f) / h * 2f - 1f;
                var dist = Mathf.Sqrt(nx * nx * 0.92f + ny * ny * 1.1f);
                var alpha = Mathf.SmoothStep(0f, 1f, Mathf.InverseLerp(inner, outer, dist));
                var a = Mathf.RoundToInt(Mathf.Clamp01(alpha) * 255f);
                pixels[y * w + x] = new Color32(255, 255, 255, (byte)a);
            }
            var texture = new Texture2D(w, h, TextureFormat.RGBA32, false)
            {
                name = "Atmosphere vignette",
                filterMode = FilterMode.Bilinear,
                wrapMode = TextureWrapMode.Clamp,
            };
            texture.SetPixels32(pixels);
            texture.Apply(false, true);
            _layerTextures.Add(texture);
            return texture;
        }
    }
}
