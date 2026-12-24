using System;
using System.IO;
using Newtonsoft.Json;
using UnityEditor;
using UnityEngine;

namespace Core.World.Editor
{
    /// <summary>
    /// Syncs Vulcanus <c>*.biome.json</c> files into Unity <see cref="BiomeDefinition"/> assets
    /// under <c>Assets/Content/Biomes/</c>.
    /// </summary>
    public sealed class VulcanusBiomeSync : AssetPostprocessor
    {
        private const string OutputFolder = "Assets/Content/Biomes";
        private const string Suffix = ".biome.json";

        private sealed class BiomePaletteDto
        {
            public string sand;
            public string grass;
            [JsonProperty("dry-grass")] public string dryGrass;
            public string rock;
            public string dirt;
        }

        private sealed class BiomeDto
        {
            [JsonRequired] public string id;
            [JsonRequired] public string name;
            public string climate;
            public BiomePaletteDto surfacePalette;
            public string cliffRockType;
            public string[] atmosphereIds;
            public string oceanProfile;
            public string musicCue;
            public string musicPreset;
        }

        [MenuItem("Tools/World/Sync Biomes from Vulcanus")]
        public static void SyncAll()
        {
            var count = 0;
            foreach (var guid in AssetDatabase.FindAssets("t:TextAsset", new[] { "Assets/Vulcan" }))
            {
                var path = AssetDatabase.GUIDToAssetPath(guid);
                if (!IsBiomePath(path)) continue;
                SyncFile(path);
                count++;
            }
            AssetDatabase.SaveAssets();
            Debug.Log($"[VulcanusBiomeSync] Synced {count} biome preset(s) into '{OutputFolder}'.");
        }

        private static void OnPostprocessAllAssets(
            string[] importedAssets,
            string[] deletedAssets,
            string[] movedAssets,
            string[] movedFromAssetPaths)
        {
            var changed = false;
            foreach (var path in importedAssets)
            {
                if (!IsBiomePath(path)) continue;
                SyncFile(path);
                changed = true;
            }
            if (changed) AssetDatabase.SaveAssets();
        }

        private static bool IsBiomePath(string path) =>
            !string.IsNullOrEmpty(path) &&
            path.EndsWith(Suffix, StringComparison.OrdinalIgnoreCase);

        private static void SyncFile(string jsonAssetPath)
        {
            var json = File.ReadAllText(jsonAssetPath);
            var dto = JsonConvert.DeserializeObject<BiomeDto>(json)
                ?? throw new InvalidOperationException($"Invalid biome JSON at '{jsonAssetPath}'.");
            EnsureFolder(OutputFolder);

            var fileName = Path.GetFileName(jsonAssetPath);
            var stem = fileName.Substring(0, fileName.Length - Suffix.Length);
            var assetPath = $"{OutputFolder}/{stem}.asset";

            var asset = AssetDatabase.LoadAssetAtPath<BiomeDefinition>(assetPath);
            if (!asset)
            {
                asset = ScriptableObject.CreateInstance<BiomeDefinition>();
                AssetDatabase.CreateAsset(asset, assetPath);
            }

            asset.id = dto.id;
            asset.displayName = dto.name;
            asset.climate = dto.climate ?? string.Empty;
            asset.surfacePalette = dto.surfacePalette == null
                ? default
                : new BiomeSurfacePalette
                {
                    sand = dto.surfacePalette.sand ?? string.Empty,
                    grass = dto.surfacePalette.grass ?? string.Empty,
                    dryGrass = dto.surfacePalette.dryGrass ?? string.Empty,
                    rock = dto.surfacePalette.rock ?? string.Empty,
                    dirt = dto.surfacePalette.dirt ?? string.Empty,
                };
            asset.cliffRockType = dto.cliffRockType ?? string.Empty;
            asset.atmosphereIds = dto.atmosphereIds ?? Array.Empty<string>();
            asset.oceanProfile = dto.oceanProfile ?? string.Empty;
            asset.musicCue = dto.musicCue ?? string.Empty;
            asset.musicPreset = dto.musicPreset ?? string.Empty;
            asset.sourcePath = jsonAssetPath;
            EditorUtility.SetDirty(asset);
        }

        private static void EnsureFolder(string path)
        {
            if (AssetDatabase.IsValidFolder(path)) return;
            var parent = Path.GetDirectoryName(path)?.Replace('\\', '/');
            var name = Path.GetFileName(path);
            if (!string.IsNullOrEmpty(parent) && !AssetDatabase.IsValidFolder(parent))
                EnsureFolder(parent);
            AssetDatabase.CreateFolder(parent, name);
        }
    }
}
