using System;
using System.Collections.Generic;
using System.IO;
using Core.World;
using Newtonsoft.Json;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace Core.Tile.Editor.Vulcanus
{
    [ScriptedImporter(43, new[] { "vproj", "vts", "vmap", "vitm", "entity.json", "object.json", "dialogue.json", "runtime.cutscene.json", "npc.json", "character.json", "shop.json", "routine.json", "quest.json" }, 6100)]
    public class VulcanusImporterCoordinator : ScriptedImporter
    {
        [SerializeField, Range(1, 128), Tooltip("Maximum baked shoreline distance in logical pixels. Appearance widths can change within this range without recalculating distances.")]
        private int shorelineDistancePixels = 32;
        // Declare source-derived artifact dependencies before Unity chooses import order.
        // A fresh project must import its project and tileset assets before its objects, and those before its maps.
        internal static string[] GatherDependenciesFromSourceFile(string assetPath)
        {
            var isMap = assetPath.EndsWith(".vmap", StringComparison.OrdinalIgnoreCase);
            var isTileset = assetPath.EndsWith(".vts", StringComparison.OrdinalIgnoreCase);
            var isObject = assetPath.EndsWith(".object.json", StringComparison.OrdinalIgnoreCase);
            if (!isMap && !isTileset && !isObject) return Array.Empty<string>();
            var dependencies = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            try
            {
                var projectPath = VulcanusImportHelpers.FindProjectAssetPath(assetPath);
                if (!string.IsNullOrEmpty(projectPath)) dependencies.Add(projectPath);
                if (isMap)
                {
                    var paths = VulcanusImportHelpers.BuildTilesetIndex(assetPath, projectPath);
                    var map = MapDtoLoader.Load(assetPath);
                    if (!string.IsNullOrEmpty(map.Metadata?.MusicCue))
                    {
                        var musicSource = MapImporter.MusicCuePath(map.Metadata.MusicCue);
                        if (File.Exists(VulcanusImportHelpers.ToAbsolutePath(musicSource))) dependencies.Add(musicSource);
                    }
                    var objectPaths = VulcanusImportHelpers.BuildObjectIndex(assetPath, projectPath);
                    if (map is IndoorMapDto indoor)
                    {
                        foreach (var id in indoor.TilesetRefs)
                            if (!string.IsNullOrWhiteSpace(id) && paths.TryGetValue(id, out var path)) dependencies.Add(path);
                        foreach (var layer in indoor.Layers)
                            foreach (var placed in layer.ObjectInstances)
                                if (objectPaths.TryGetValue(placed.ObjectId, out var path)) dependencies.Add(path);
                    }
                    else if (map is OutdoorMapDto outdoor)
                    {
                        foreach (var stamp in outdoor.Stamps ?? new List<StampInstanceDto>())
                            if (!string.IsNullOrWhiteSpace(stamp.TilesetId) && paths.TryGetValue(stamp.TilesetId, out var path)) dependencies.Add(path);
                        foreach (var placed in outdoor.Objects ?? new List<MapObjectInstanceDto>())
                            if (objectPaths.TryGetValue(placed.ObjectId, out var path)) dependencies.Add(path);
                    }
                    var triggers = map.Triggers;
                    if (triggers != null && triggers.Exists(trigger => trigger.Type == "cutscene"))
                    {
                        var sources = CutsceneImporter.FindSources();
                        foreach (var trigger in triggers)
                            if (trigger.Type == "cutscene" && sources.TryGetValue(trigger.CutsceneId, out var source)) dependencies.Add(source);
                    }
                }
                else if (isObject)
                {
                    var tilesetId = VulcanusImportHelpers.LoadDto<ObjectDto>(assetPath).TilesetId;
                    if (VulcanusImportHelpers.BuildTilesetIndex(assetPath, projectPath).TryGetValue(tilesetId, out var path))
                        dependencies.Add(path);
                }
                else
                {
                    var sheet = VulcanusImportHelpers.LoadDto<TilesetDto>(assetPath).SpriteSheet;
                    var path = VulcanusImportHelpers.ResolveAssetReferencePath(assetPath, sheet, projectPath);
                    if (path != null) dependencies.Add(path);
                }
            }
            catch (Exception ex) when (ex is JsonException || ex is IOException || ex is InvalidOperationException)
            {
                // OnImportAsset reports malformed or missing required content with its source path.
            }
            var result = new string[dependencies.Count];
            dependencies.CopyTo(result);
            Array.Sort(result, StringComparer.OrdinalIgnoreCase);
            return result;
        }

        public override void OnImportAsset(AssetImportContext ctx)
        {
            try
            {
                if (ctx.assetPath.EndsWith(".runtime.cutscene.json", StringComparison.OrdinalIgnoreCase))
                {
                    CutsceneImporter.ImportCutscene(ctx);
                    return;
                }
                if (ctx.assetPath.EndsWith(".npc.json", StringComparison.OrdinalIgnoreCase) ||
                    ctx.assetPath.EndsWith(".character.json", StringComparison.OrdinalIgnoreCase))
                {
                    CharacterImporter.ImportCharacter(ctx);
                    return;
                }

                if (ctx.assetPath.EndsWith(".routine.json", StringComparison.OrdinalIgnoreCase))
                {
                    RoutineImporter.ImportRoutine(ctx);
                    return;
                }

                if (ctx.assetPath.EndsWith(".quest.json", StringComparison.OrdinalIgnoreCase))
                {
                    QuestImporter.ImportQuest(ctx);
                    return;
                }

                if (ctx.assetPath.EndsWith(".shop.json", StringComparison.OrdinalIgnoreCase))
                {
                    ShopImporter.ImportShop(ctx);
                    return;
                }

                if (ctx.assetPath.EndsWith(".dialogue.json", StringComparison.OrdinalIgnoreCase))
                {
                    DialogueImporter.ImportDialogue(ctx);
                    return;
                }

                if (ctx.assetPath.EndsWith(".entity.json", StringComparison.OrdinalIgnoreCase))
                {
                    EntityDefinitionImporter.ImportEntityDefinition(ctx);
                    return;
                }

                if (ctx.assetPath.EndsWith(".vproj", StringComparison.OrdinalIgnoreCase))
                {
                    ProjectImporter.ImportProject(ctx);
                    return;
                }

                if (ctx.assetPath.EndsWith(".object.json", StringComparison.OrdinalIgnoreCase))
                {
                    ObjectImporter.ImportObject(ctx);
                    return;
                }

                if (ctx.assetPath.EndsWith(".vts", StringComparison.OrdinalIgnoreCase))
                {
                    TilesetImporter.ImportTileset(ctx);
                    return;
                }

                if (ctx.assetPath.EndsWith(".vmap", StringComparison.OrdinalIgnoreCase))
                {
                    MapImporter.ImportMap(ctx, shorelineDistancePixels);
                    return;
                }

                if (ctx.assetPath.EndsWith(".vitm", StringComparison.OrdinalIgnoreCase))
                {
                    ItemImporter.ImportItem(ctx);
                    return;
                }

                VulcanusImportHelpers.ImportAsText(ctx);
            }
            catch (Exception ex)
            {
                ctx.LogImportError($"[VulcanusImporterCoordinator] Failed importing '{ctx.assetPath}': {ex.Message}");
            }
        }
    }
}
