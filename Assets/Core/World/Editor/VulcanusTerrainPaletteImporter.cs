using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;
using Core.TimeAndWeather;
using Newtonsoft.Json;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace Core.World.Editor
{
    [ScriptedImporter(7, "terrainpalette")]
    public sealed class VulcanusTerrainPaletteImporter : ScriptedImporter
    {
        private sealed class PaletteSource
        {
            [JsonRequired] public string id;
            [JsonRequired] public string[] surfaces;
            public string[] atmospheres = Array.Empty<string>();
            [JsonRequired] public string rimTint;
            [JsonRequired] public float edgeWidth, edgeRoughness, beachSlope;
            public float macroContrast, cliffGrounding;
            public string surfLoop;
        }

        private sealed class AtmosphereSource
        {
            [JsonRequired] public string id;
            public string name;
            public string[] timeOfDay = Array.Empty<string>();
            public string[] seasons = Array.Empty<string>();
            public string[] weather = Array.Empty<string>();
            public string condition;
            public AtmosphereOverlaySource overlay;
            public AtmosphereMoteSource[] motes = Array.Empty<AtmosphereMoteSource>();
            public AtmosphereVentSource[] vents = Array.Empty<AtmosphereVentSource>();
            public AtmosphereOrbiterSource[] orbiters = Array.Empty<AtmosphereOrbiterSource>();
            public AtmosphereFogSource[] fog = Array.Empty<AtmosphereFogSource>();
            public AtmosphereFissureSource[] fissures = Array.Empty<AtmosphereFissureSource>();
        }

        private sealed class AtmosphereOverlaySource
        {
            public string tint = "#000000";
            public float tintAlpha;
            public string vignetteColor = "#000000";
            public float vignetteAlpha;
            public float vignetteInner = 0.38f;
            public float vignetteOuter = 0.98f;
            public float pulseStrength;
            public float pulseSpeed = 0.6f;
            public string ambientColor = "#ffffff";
            public float ambientStrength;
            public float bloomIntensity;
            public float bloomThreshold = 1.0f;
            public string[] timeOfDay = Array.Empty<string>();
            public string[] seasons = Array.Empty<string>();
            public string[] weather = Array.Empty<string>();
            public string condition;
        }

        private sealed class AtmosphereFogSource
        {
            [JsonRequired] public string color;
            public float alpha = 0.16f;
            public int count;
            public float heightOffset = 3.2f;
            public float[] scale;
            public float[] speed;
            public float[] driftY;
            public string[] timeOfDay = Array.Empty<string>();
            public string[] seasons = Array.Empty<string>();
            public string[] weather = Array.Empty<string>();
            public string condition;
        }

        private sealed class AtmosphereFissureSource
        {
            [JsonRequired] public string[] materials;
            public bool preferCliffBase = true;
            public int maxCount = 6;
            public float spacing = 3.5f;
            [JsonRequired] public string color;
            public string coreColor;
            public float alpha = 0.55f;
            public float[] pulseSpeed;
            public float[] scale;
            public string lightColor;
            public float lightRadius;
            public float lightHeight = 0.35f;
            public string[] timeOfDay = Array.Empty<string>();
            public string[] seasons = Array.Empty<string>();
            public string[] weather = Array.Empty<string>();
            public string condition;
        }

        private sealed class AtmosphereMoteSource
        {
            [JsonRequired] public string color;
            public float alpha = 0.3f;
            public int count;
            public int size = 1;
            public float[] speed;
            public float[] driftY;
            public string[] timeOfDay = Array.Empty<string>();
            public string[] seasons = Array.Empty<string>();
            public string[] weather = Array.Empty<string>();
            public string condition;
        }

        private sealed class AtmosphereVentSource
        {
            [JsonRequired] public string[] materials;
            public int maxCount = 4;
            public float spacing = 4.5f;
            [JsonRequired] public string color;
            public float alpha = 0.25f;
            public float[] riseSpeed;
            public float[] driftX;
            public float[] lifetime;
            public float[] scale;
            public int puffsPerVent = 2;
            public string[] timeOfDay = Array.Empty<string>();
            public string[] seasons = Array.Empty<string>();
            public string[] weather = Array.Empty<string>();
            public string condition;
        }

        private sealed class AtmosphereOrbiterSource
        {
            [JsonRequired] public string color;
            public float alpha = 0.78f;
            public int count = 3;
            public float heightOffset = 5.5f;
            public float[] radiusX;
            public float[] radiusY;
            public float[] angularSpeed;
            public float[] flapSpeed;
            public bool requiresSea;
            public string[] timeOfDay = Array.Empty<string>();
            public string[] seasons = Array.Empty<string>();
            public string[] weather = Array.Empty<string>();
            public string condition;
        }

        private sealed class SurfaceSource
        {
            [JsonRequired] public string id, material, tiles;
            [JsonRequired] public string[] mapTerrainIds;
            [JsonRequired] public int edgePriority;
            public float emission;
            public string emissionMask;
            public FootstepSource footsteps;
            public int[] tileWeights;
            public VariationSource[] variations = Array.Empty<VariationSource>();
            public ScatterSource[] scatter = Array.Empty<ScatterSource>();
            public TransitionSource[] transitions = Array.Empty<TransitionSource>();
        }

        private sealed class FootstepSource
        {
            [JsonRequired] public string walk, run;
            [JsonRequired] public float minPitch, maxPitch, volume;
        }

        private sealed class TransitionSource
        {
            public string from;
            [JsonRequired] public string into;
            [JsonRequired] public float width, roughness;
        }

        private sealed class VariationSource
        {
            [JsonRequired] public string id, tiles, rule;
            [JsonRequired] public float patchSize, coverage;
            public int[] tileWeights;
        }

        private sealed class ScatterSource
        {
            [JsonRequired] public string stamps;
            [JsonRequired] public float perTile;
            public bool beachOnly;
            public int edgeClearance;
            public float clumpSize, clumpAmount;
            public TerrainStampRarity[] rarity;
        }

        public override void OnImportAsset(AssetImportContext context)
        {
            var source = JsonConvert.DeserializeObject<PaletteSource>(File.ReadAllText(context.assetPath));
            var textures = new Dictionary<string, Texture2D>(StringComparer.Ordinal);
            var transitions = new List<TransitionSource>();
            var surfaces = Array.ConvertAll(source.surfaces, reference =>
            {
                if (!Regex.IsMatch(reference ?? "", @"^(?:[^\\/:.][^\\/:]*/)*[a-z0-9_-]+\.terrain\.json$"))
                    throw new InvalidOperationException($"Invalid terrain resource path '{reference}'.");
                var path = (Path.GetDirectoryName(context.assetPath) + "/" + reference).Replace('\\', '/');
                context.DependsOnSourceAsset(path);
                var surface = JsonConvert.DeserializeObject<SurfaceSource>(File.ReadAllText(path));
                foreach (var transition in surface.transitions)
                {
                    transition.from = surface.id;
                    transitions.Add(transition);
                }
                return surface;
            });
            ValidateId(source.id);
            var palette = ScriptableObject.CreateInstance<TerrainPalette>();
            palette.name = source.id;
            palette.rimTint = Tint(source.rimTint);
            if (!(source.edgeWidth >= 0 && source.edgeWidth <= 4 && source.edgeRoughness >= 0 && source.edgeRoughness <= 1))
                throw new InvalidOperationException("Terrain edges need a width from 0 to 4 and roughness from 0 to 1.");
            if (!(source.beachSlope >= 0 && source.beachSlope <= Scenery.SeaShoreRange))
                throw new InvalidOperationException($"The beach slope needs to be from 0 to {Scenery.SeaShoreRange} texels.");
            palette.beachSlope = source.beachSlope;
            palette.edgeWidth = source.edgeWidth;
            palette.edgeRoughness = source.edgeRoughness;
            palette.macroContrast = Mathf.Clamp(source.macroContrast, 0f, 0.25f);
            palette.cliffGrounding = Mathf.Clamp01(source.cliffGrounding);
            if (!string.IsNullOrWhiteSpace(source.surfLoop))
                palette.surfLoop = Audio(source.surfLoop);
            palette.definitions = Array.ConvertAll(surfaces, ImportSurface);
            palette.ByMaterial();
            palette.atmospheres = ImportAtmospheres(source.atmospheres ?? Array.Empty<string>());
            var aliases = new System.Collections.Generic.HashSet<string>(StringComparer.Ordinal);
            var mapping = new System.Collections.Generic.List<IslandGround>();
            for (int i = 0; i < surfaces.Length; i++)
                foreach (var alias in surfaces[i].mapTerrainIds)
                {
                    if (string.IsNullOrWhiteSpace(alias) || !aliases.Add(alias))
                        throw new InvalidOperationException($"Empty or repeated map terrain ID '{alias}'.");
                    mapping.Add(new IslandGround { terrainId = alias, material = palette.definitions[i].material });
                }
            palette.mapTerrain = mapping.ToArray();
            var byId = new System.Collections.Generic.Dictionary<string, TerrainDefinition>(StringComparer.Ordinal);
            var priorities = new System.Collections.Generic.HashSet<int>();
            foreach (var definition in palette.definitions)
            {
                byId.Add(definition.name, definition);
                if (definition.edgePriority < 0 || !priorities.Add(definition.edgePriority))
                    throw new InvalidOperationException($"Terrain '{definition.name}' needs a unique nonnegative overlap priority.");
            }
            var pairs = new System.Collections.Generic.HashSet<(GroundMaterial, GroundMaterial)>();
            palette.transitions = Array.ConvertAll(transitions.ToArray(), edge =>
            {
                if (!byId.TryGetValue(edge.from, out var from) || !byId.TryGetValue(edge.into, out var into)
                    || from.edgePriority <= into.edgePriority || !pairs.Add((from.material, into.material))
                    || !(edge.width >= 0 && edge.width <= 4 && edge.roughness >= 0 && edge.roughness <= 1))
                    throw new InvalidOperationException($"Invalid terrain transition '{edge.from}' into '{edge.into}'.");
                return new TerrainTransition { from = from.material, into = into.material, width = edge.width, roughness = edge.roughness };
            });
            context.AddObjectToAsset("palette", palette);
            context.SetMainObject(palette);

            TerrainDefinition ImportSurface(SurfaceSource surface)
            {
                ValidateId(surface.id);
                if (!Enum.TryParse<GroundMaterial>(surface.material, out var material)
                    || Enum.GetName(typeof(GroundMaterial), material) != surface.material)
                    throw new InvalidOperationException($"Unknown ground material '{surface.material}' for '{surface.id}'.");
                var definition = ScriptableObject.CreateInstance<TerrainDefinition>();
                definition.name = surface.id;
                definition.material = material;
                definition.edgePriority = surface.edgePriority;
                definition.tiles = Texture(surface.tiles);
                definition.tileWeights = surface.tileWeights;
                if (!float.IsFinite(surface.emission) || surface.emission < 0 || surface.emission > 1)
                    throw new InvalidOperationException($"Terrain '{surface.id}' emission must be between 0 and 1.");
                definition.emission = surface.emission;
                if (!string.IsNullOrWhiteSpace(surface.emissionMask))
                    definition.emissionMask = Texture(surface.emissionMask);
                if (surface.footsteps != null)
                {
                    var cue = surface.footsteps;
                    if (!(cue.volume >= 0 && cue.volume <= 1 && cue.minPitch > 0 && cue.minPitch <= cue.maxPitch && cue.maxPitch <= 3))
                        throw new InvalidOperationException($"Invalid footstep volume or pitch range for '{surface.id}'.");
                    var sound = ScriptableObject.CreateInstance<Core.Tile.SurfaceSound>();
                    sound.name = surface.id + " Footsteps";
                    sound.walkSound = Audio(cue.walk);
                    sound.runSound = Audio(cue.run);
                    sound.minPitch = cue.minPitch;
                    sound.maxPitch = cue.maxPitch;
                    sound.volume = cue.volume;
                    context.AddObjectToAsset("footsteps:" + surface.id, sound);
                    definition.footsteps = sound;
                }
                definition.variations = Array.ConvertAll(surface.variations, ImportVariation);
                definition.scatter = Array.ConvertAll(surface.scatter, scatter => new TerrainScatter
                {
                    stamps = Texture(scatter.stamps), perTile = scatter.perTile, beachOnly = scatter.beachOnly,
                    edgeClearance = scatter.edgeClearance, clumpAmount = scatter.clumpAmount, clumpSize = scatter.clumpSize,
                    rarity = scatter.rarity,
                });
                context.AddObjectToAsset(surface.id, definition);
                return definition;
            }

            TerrainVariation ImportVariation(VariationSource variation)
            {
                ValidateId(variation.id);
                var result = new TerrainVariation
                {
                    id = variation.id, tiles = Texture(variation.tiles),
                    coverage = variation.coverage, patchSize = variation.patchSize,
                    tileWeights = variation.tileWeights,
                };
                if (variation.rule == "random") return result;
                var rule = Regex.Match(variation.rule, @"^(height|shore|moisture)\s*([<>])\s*(\d+(?:\.\d+)?)$");
                if (!rule.Success || !float.TryParse(rule.Groups[3].Value, NumberStyles.AllowDecimalPoint,
                        CultureInfo.InvariantCulture, out result.threshold) || !float.IsFinite(result.threshold))
                    throw new InvalidOperationException($"Invalid rule '{variation.rule}' on '{variation.id}'. Use random or compare height, shore or moisture.");
                result.input = Enum.Parse<TerrainVariationInput>(rule.Groups[1].Value, ignoreCase: true);
                if (result.input == TerrainVariationInput.Moisture && result.threshold > 1)
                    throw new InvalidOperationException($"Moisture thresholds on '{variation.id}' must be between 0 and 1.");
                result.lessThan = rule.Groups[2].Value == "<";
                return result;
            }

            Texture2D Texture(string relativePath)
            {
                var assetPath = ProjectAsset(relativePath);
                if (textures.TryGetValue(assetPath, out var cached)) return cached;
                context.DependsOnSourceAsset(assetPath);
                var texture = new Texture2D(2, 2, TextureFormat.RGBA32, false)
                {
                    name = Path.GetFileNameWithoutExtension(relativePath),
                    filterMode = FilterMode.Point,
                    wrapMode = TextureWrapMode.Clamp,
                };
                if (!relativePath.EndsWith(".png", StringComparison.OrdinalIgnoreCase)
                    || !ImageConversion.LoadImage(texture, File.ReadAllBytes(assetPath)))
                    throw new InvalidOperationException($"Terrain art must be a PNG strip: '{relativePath}'.");
                textures.Add(assetPath, texture);
                context.AddObjectToAsset("art:" + relativePath, texture);
                return texture;
            }

            AudioClip Audio(string relativePath)
            {
                var assetPath = ProjectAsset(relativePath);
                context.DependsOnArtifact(assetPath);
                var audio = AssetDatabase.LoadAssetAtPath<AudioClip>(assetPath);
                if (!audio) throw new InvalidOperationException($"Missing terrain audio '{relativePath}'.");
                return audio;
            }

            string ProjectAsset(string relativePath)
            {
                if (string.IsNullOrEmpty(relativePath) || !relativePath.StartsWith("assets/", StringComparison.Ordinal)
                    || Array.Exists(relativePath.Split('/'), part => part is "" or "." or "..")
                    || relativePath.Contains('\\') || relativePath.Contains(':'))
                    throw new InvalidOperationException($"Expected a Vulcanus project asset, got '{relativePath}'.");
                return (Path.GetDirectoryName(context.assetPath) + "/" + relativePath).Replace('\\', '/');
            }

            AtmosphereDefinition[] ImportAtmospheres(string[] references)
            {
                var ids = new HashSet<string>(StringComparer.Ordinal);
                return Array.ConvertAll(references, reference =>
                {
                    if (!Regex.IsMatch(reference ?? "", @"^(?:[^\\/:.][^\\/:]*/)*[a-z0-9_-]+\.atmosphere\.json$"))
                        throw new InvalidOperationException($"Invalid atmosphere resource path '{reference}'.");
                    var path = (Path.GetDirectoryName(context.assetPath) + "/" + reference).Replace('\\', '/');
                    context.DependsOnSourceAsset(path);
                    var raw = JsonConvert.DeserializeObject<AtmosphereSource>(File.ReadAllText(path));
                    ValidateId(raw.id);
                    if (!ids.Add(raw.id))
                        throw new InvalidOperationException($"Duplicate atmosphere ID '{raw.id}'.");
                    var def = ScriptableObject.CreateInstance<AtmosphereDefinition>();
                    def.name = raw.id;
                    def.displayName = string.IsNullOrWhiteSpace(raw.name) ? raw.id : raw.name;
                    def.gate = ParseGate(raw.timeOfDay, raw.seasons, raw.weather, raw.condition, raw.id);
                    def.motes = Array.ConvertAll(raw.motes ?? Array.Empty<AtmosphereMoteSource>(), m =>
                    {
                        if (m.count < 0 || m.alpha < 0 || m.alpha > 1 || (m.size != 1 && m.size != 2))
                            throw new InvalidOperationException($"Invalid mote layer in atmosphere '{raw.id}'.");
                        return new AtmosphereMoteLayer
                        {
                            color = Tint(m.color),
                            alpha = m.alpha,
                            count = m.count,
                            size = m.size,
                            speed = Range(m.speed, new Vector2(0.35f, 0.8f), raw.id, "speed"),
                            driftY = Range(m.driftY, new Vector2(-0.2f, 0.05f), raw.id, "driftY"),
                            gate = ParseGate(m.timeOfDay, m.seasons, m.weather, m.condition, raw.id),
                        };
                    });
                    def.vents = Array.ConvertAll(raw.vents ?? Array.Empty<AtmosphereVentSource>(), v =>
                    {
                        if (v.materials == null || v.materials.Length == 0 || v.maxCount < 0 || v.spacing < 0
                            || v.alpha < 0 || v.alpha > 1 || v.puffsPerVent < 1)
                            throw new InvalidOperationException($"Invalid vent layer in atmosphere '{raw.id}'.");
                        var mats = Array.ConvertAll(v.materials, name =>
                        {
                            if (!Enum.TryParse<GroundMaterial>(name, out var material)
                                || Enum.GetName(typeof(GroundMaterial), material) != name)
                                throw new InvalidOperationException($"Unknown ground material '{name}' in atmosphere '{raw.id}'.");
                            return material;
                        });
                        return new AtmosphereVentLayer
                        {
                            materials = mats,
                            maxCount = v.maxCount,
                            spacing = v.spacing,
                            color = Tint(v.color),
                            alpha = v.alpha,
                            riseSpeed = Range(v.riseSpeed, new Vector2(0.55f, 0.8f), raw.id, "riseSpeed"),
                            driftX = Range(v.driftX, new Vector2(0.18f, 0.32f), raw.id, "driftX"),
                            lifetime = Range(v.lifetime, new Vector2(3.6f, 5.0f), raw.id, "lifetime"),
                            scale = Range(v.scale, new Vector2(0.85f, 1.3f), raw.id, "scale"),
                            puffsPerVent = v.puffsPerVent,
                            gate = ParseGate(v.timeOfDay, v.seasons, v.weather, v.condition, raw.id),
                        };
                    });
                    def.orbiters = Array.ConvertAll(raw.orbiters ?? Array.Empty<AtmosphereOrbiterSource>(), o =>
                    {
                        if (o.count < 0 || o.alpha < 0 || o.alpha > 1)
                            throw new InvalidOperationException($"Invalid orbiter layer in atmosphere '{raw.id}'.");
                        return new AtmosphereOrbiterLayer
                        {
                            color = Tint(o.color),
                            alpha = o.alpha,
                            count = o.count,
                            heightOffset = o.heightOffset,
                            radiusX = Range(o.radiusX, new Vector2(5.5f, 10f), raw.id, "radiusX"),
                            radiusY = Range(o.radiusY, new Vector2(3.2f, 6f), raw.id, "radiusY"),
                            angularSpeed = Range(o.angularSpeed, new Vector2(0.24f, 0.38f), raw.id, "angularSpeed"),
                            flapSpeed = Range(o.flapSpeed, new Vector2(3.4f, 4.8f), raw.id, "flapSpeed"),
                            requiresSea = o.requiresSea,
                            gate = ParseGate(o.timeOfDay, o.seasons, o.weather, o.condition, raw.id),
                        };
                    });
                    if (raw.overlay != null)
                    {
                        var ov = raw.overlay;
                        if (ov.tintAlpha < 0 || ov.tintAlpha > 1 || ov.vignetteAlpha < 0 || ov.vignetteAlpha > 1
                            || ov.vignetteInner < 0 || ov.vignetteInner > 1 || ov.vignetteOuter <= ov.vignetteInner
                            || ov.pulseStrength < 0 || ov.pulseStrength > 0.5f || ov.pulseSpeed < 0
                            || ov.ambientStrength < 0 || ov.ambientStrength > 1
                            || ov.bloomIntensity < 0 || ov.bloomIntensity > 3
                            || ov.bloomThreshold < 0 || ov.bloomThreshold > 2)
                            throw new InvalidOperationException($"Invalid overlay in atmosphere '{raw.id}'.");
                        def.overlay = new AtmosphereOverlay
                        {
                            enabled = true,
                            tint = Tint(ov.tint),
                            tintAlpha = ov.tintAlpha,
                            vignetteColor = Tint(ov.vignetteColor),
                            vignetteAlpha = ov.vignetteAlpha,
                            vignetteInner = ov.vignetteInner,
                            vignetteOuter = ov.vignetteOuter,
                            pulseStrength = ov.pulseStrength,
                            pulseSpeed = ov.pulseSpeed,
                            ambientColor = Tint(ov.ambientColor),
                            ambientStrength = ov.ambientStrength,
                            bloomIntensity = ov.bloomIntensity,
                            bloomThreshold = ov.bloomThreshold,
                            gate = ParseGate(ov.timeOfDay, ov.seasons, ov.weather, ov.condition, raw.id),
                        };
                    }
                    def.fog = Array.ConvertAll(raw.fog ?? Array.Empty<AtmosphereFogSource>(), f =>
                    {
                        if (f.count < 0 || f.alpha < 0 || f.alpha > 1)
                            throw new InvalidOperationException($"Invalid fog layer in atmosphere '{raw.id}'.");
                        return new AtmosphereFogLayer
                        {
                            color = Tint(f.color),
                            alpha = f.alpha,
                            count = f.count,
                            heightOffset = f.heightOffset,
                            scale = Range(f.scale, new Vector2(1.4f, 2.4f), raw.id, "scale"),
                            speed = Range(f.speed, new Vector2(0.18f, 0.42f), raw.id, "speed"),
                            driftY = Range(f.driftY, new Vector2(-0.08f, 0.08f), raw.id, "driftY"),
                            gate = ParseGate(f.timeOfDay, f.seasons, f.weather, f.condition, raw.id),
                        };
                    });
                    def.fissures = Array.ConvertAll(raw.fissures ?? Array.Empty<AtmosphereFissureSource>(), fi =>
                    {
                        if (fi.materials == null || fi.materials.Length == 0 || fi.maxCount < 0 || fi.spacing < 0
                            || fi.alpha < 0 || fi.alpha > 1 || fi.lightRadius < 0 || fi.lightHeight < 0)
                            throw new InvalidOperationException($"Invalid fissure layer in atmosphere '{raw.id}'.");
                        var mats = Array.ConvertAll(fi.materials, name =>
                        {
                            if (!Enum.TryParse<GroundMaterial>(name, out var material)
                                || Enum.GetName(typeof(GroundMaterial), material) != name)
                                throw new InvalidOperationException($"Unknown ground material '{name}' in atmosphere '{raw.id}'.");
                            return material;
                        });
                        var halo = Tint(fi.color);
                        return new AtmosphereFissureLayer
                        {
                            materials = mats,
                            preferCliffBase = fi.preferCliffBase,
                            maxCount = fi.maxCount,
                            spacing = fi.spacing,
                            color = halo,
                            coreColor = string.IsNullOrWhiteSpace(fi.coreColor) ? halo : Tint(fi.coreColor),
                            alpha = fi.alpha,
                            pulseSpeed = Range(fi.pulseSpeed, new Vector2(0.9f, 1.8f), raw.id, "pulseSpeed"),
                            scale = Range(fi.scale, new Vector2(0.9f, 1.5f), raw.id, "scale"),
                            lightColor = string.IsNullOrWhiteSpace(fi.lightColor) ? halo : Tint(fi.lightColor),
                            lightRadius = fi.lightRadius,
                            lightHeight = fi.lightHeight,
                            gate = ParseGate(fi.timeOfDay, fi.seasons, fi.weather, fi.condition, raw.id),
                        };
                    });
                    context.AddObjectToAsset("atmosphere:" + raw.id, def);
                    return def;
                });
            }

            static AtmosphereGate ParseGate(string[] timeOfDay, string[] seasons, string[] weather, string condition, string id)
            {
                var bands = timeOfDay ?? Array.Empty<string>();
                foreach (var band in bands)
                    if (band is not ("day" or "dusk" or "night"))
                        throw new InvalidOperationException($"Atmosphere '{id}' has unknown timeOfDay '{band}' (expected day, dusk, or night).");
                var parsedSeasons = Array.ConvertAll(seasons ?? Array.Empty<string>(), name =>
                {
                    if (!Enum.TryParse<Season>(name, out var season) || Enum.GetName(typeof(Season), season) != name)
                        throw new InvalidOperationException($"Atmosphere '{id}' has unknown season '{name}'.");
                    return season;
                });
                return new AtmosphereGate
                {
                    timeOfDay = bands,
                    seasons = parsedSeasons,
                    weather = weather ?? Array.Empty<string>(),
                    condition = string.IsNullOrWhiteSpace(condition) ? null : condition.Trim(),
                };
            }

            static Vector2 Range(float[] values, Vector2 fallback, string id, string field)
            {
                if (values == null || values.Length == 0) return fallback;
                if (values.Length != 2 || !float.IsFinite(values[0]) || !float.IsFinite(values[1]) || values[0] > values[1])
                    throw new InvalidOperationException($"Atmosphere '{id}' field '{field}' needs [min, max] with min <= max.");
                return new Vector2(values[0], values[1]);
            }
        }

        private static Color Tint(string value) => ColorUtility.TryParseHtmlString(value, out var color)
            ? color : throw new InvalidOperationException($"Invalid terrain color '{value}'.");

        private static void ValidateId(string id)
        {
            if (!Regex.IsMatch(id ?? "", @"^[a-z0-9_-]+:[a-z0-9_-]+$"))
                throw new InvalidOperationException($"Terrain content requires a namespaced ID, got '{id}'.");
        }
    }
}
