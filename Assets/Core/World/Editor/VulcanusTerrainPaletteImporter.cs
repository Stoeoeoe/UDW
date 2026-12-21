using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace Core.World.Editor
{
    [ScriptedImporter(3, "terrainpalette")]
    public sealed class VulcanusTerrainPaletteImporter : ScriptedImporter
    {
        private sealed class PaletteSource
        {
            [JsonRequired] public string id;
            [JsonRequired] public string[] surfaces;
            [JsonRequired] public string tilledTiles, wateredTiles, rimTint, farmlandEdgeTint;
            [JsonRequired] public float edgeWidth, edgeRoughness, beachSlope;
            public string surfLoop;
        }

        private sealed class SurfaceSource
        {
            [JsonRequired] public string id, material, tiles;
            [JsonRequired] public string[] mapTerrainIds;
            public bool farmable;
            [JsonRequired] public int edgePriority;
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
                if (!Regex.IsMatch(reference ?? "", @"^terrain/[a-z0-9_-]+\.terrain\.json$"))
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
            palette.tilledTiles = Texture(source.tilledTiles);
            palette.wateredTiles = Texture(source.wateredTiles);
            palette.rimTint = Tint(source.rimTint);
            palette.farmlandEdgeTint = Tint(source.farmlandEdgeTint);
            if (!(source.edgeWidth >= 0 && source.edgeWidth <= 4 && source.edgeRoughness >= 0 && source.edgeRoughness <= 1))
                throw new InvalidOperationException("Terrain edges need a width from 0 to 4 and roughness from 0 to 1.");
            if (!(source.beachSlope >= 0 && source.beachSlope <= Scenery.SeaShoreRange))
                throw new InvalidOperationException($"The beach slope needs to be from 0 to {Scenery.SeaShoreRange} texels.");
            palette.beachSlope = source.beachSlope;
            palette.edgeWidth = source.edgeWidth;
            palette.edgeRoughness = source.edgeRoughness;
            if (!string.IsNullOrWhiteSpace(source.surfLoop))
                palette.surfLoop = Audio(source.surfLoop);
            palette.definitions = Array.ConvertAll(surfaces, ImportSurface);
            palette.ByMaterial();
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
                definition.farmable = surface.farmable;
                definition.edgePriority = surface.edgePriority;
                definition.tiles = Texture(surface.tiles);
                definition.tileWeights = surface.tileWeights;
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
