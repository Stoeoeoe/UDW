using System;
using Core.World;
using Newtonsoft.Json;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace Core.Tile.Editor.Vulcanus
{
    /// <summary>
    /// Imports a map's rock baked by Vulcanus as a prefab, as <see cref="BuildingBakeImporter"/> imports a building:
    /// <c>rock.vrock</c> describes the bake, and beside it <c>rock.glb</c> holds the shown surfaces, whose texture
    /// coordinates point at <c>rock.png</c> (the art without light) and <c>rock_normal.png</c> (each pixel's normal). The
    /// prefab's origin is the map's south-west corner at level 0; its mesh lies in world axes, height along -z. Its
    /// <see cref="BakedRock"/> holds the rock's top over each texel from <c>rock_height.png</c>.
    /// </summary>
    [ScriptedImporter(4, "vrock")]
    public class RockBakeImporter : ScriptedImporter
    {
        private const string ColorFile = "rock.png";
        private const string NormalFile = "rock_normal.png";
        private const string HeightFile = "rock_height.png";
        private const string MeshFile = "rock.glb";
        private const string ShaderPath = "Assets/Core/World/Art/PixelBuilding.shader";
        private const string SunkenShaderPath = "Assets/Core/World/Art/SunkenRock.shader";

        /// <summary>
        /// How many levels above the rock its own shadows are looked for, so the steps under the drawn rocks do not tear
        /// them into streaks. Vulcanus lights its preview with the same (<c>SHADOW_LIFT</c> in <c>bakeRock.ts</c>).
        /// </summary>
        private const float ShadowLift = 1;

        private sealed class BakeDto
        {
            [JsonProperty("mapId")] public string MapId { get; set; }
            [JsonProperty("pixelsPerTile")] public int PixelsPerTile { get; set; }
            [JsonProperty("heights")] public CornerDto Heights { get; set; }
        }

        private sealed class CornerDto
        {
            [JsonProperty("x")] public int X { get; set; }
            [JsonProperty("z")] public int Z { get; set; }
        }

        private static string[] GatherDependenciesFromSourceFile(string assetPath) =>
            new[] { BakeImport.Beside(assetPath, MeshFile), ShaderPath, SunkenShaderPath };

        public override void OnImportAsset(AssetImportContext ctx)
        {
            var bake = VulcanusImportHelpers.LoadDto<BakeDto>(ctx.assetPath);
            if (string.IsNullOrEmpty(bake?.MapId))
                throw new InvalidOperationException($"{ctx.assetPath} names no map.");
            if (bake.PixelsPerTile != BakedRock.TexelsPerTile)
                throw new InvalidOperationException($"{ctx.assetPath} is baked at {bake.PixelsPerTile} pixels per tile; the world uses {BakedRock.TexelsPerTile}.");
            if (bake.Heights == null)
                throw new InvalidOperationException($"{ctx.assetPath} has no heights corner; save the map in Vulcanus again.");

            var color = BakeImport.LoadImage(ctx, BakeImport.Beside(ctx.assetPath, ColorFile), linear: false);
            var normal = BakeImport.LoadImage(ctx, BakeImport.Beside(ctx.assetPath, NormalFile), linear: true);
            var mesh = BakeImport.WorldMesh(ctx, BakeImport.Beside(ctx.assetPath, MeshFile));
            mesh.name = $"{bake.MapId} rock";

            var shader = AssetDatabase.LoadAssetAtPath<Shader>(ShaderPath);
            if (!shader) throw new InvalidOperationException($"The building shader '{ShaderPath}' has not imported.");
            var material = new Material(shader) { name = $"{bake.MapId} rock" };
            material.SetTexture("_MainTex", color);
            material.SetTexture("_NormalTex", normal);
            material.SetFloat("_ShadowLift", ShadowLift);
            material.SetFloat("_LowestLevel", Scenery.SeaLevel);
            var sunkenShader = AssetDatabase.LoadAssetAtPath<Shader>(SunkenShaderPath);
            if (!sunkenShader) throw new InvalidOperationException($"The sunken rock shader '{SunkenShaderPath}' has not imported.");
            var sunken = new Material(sunkenShader) { name = $"{bake.MapId} sunken rock" };
            sunken.SetTexture("_MainTex", color);
            sunken.SetFloat("_SeaLevel", Scenery.SeaLevel);

            var root = new GameObject($"{bake.MapId} rock");
            root.AddComponent<MeshFilter>().sharedMesh = mesh;
            root.AddComponent<MeshRenderer>().sharedMaterials = new[] { material, sunken };
            var image = BakeImport.LoadImage(ctx, BakeImport.Beside(ctx.assetPath, HeightFile), linear: true, readable: true);
            try
            {
                var (tops, _) = BakeImport.DecodeHeights(image);
                // South is -z in the mesh's axes and north +y in the world's: the image's south edge lies its height in
                // tiles south of its north-west corner.
                var corner = new Vector2Int(bake.Heights.X, -(bake.Heights.Z + image.height / BakedRock.TexelsPerTile))
                    * BakedRock.TexelsPerTile;
                root.AddComponent<BakedRock>().Configure(bake.MapId, corner, image.width, tops);
            }
            finally
            {
                DestroyImmediate(image);
            }

            ctx.AddObjectToAsset("colour", color);
            ctx.AddObjectToAsset("normals", normal);
            ctx.AddObjectToAsset("mesh", mesh);
            ctx.AddObjectToAsset("material", material);
            ctx.AddObjectToAsset("sunken material", sunken);
            ctx.AddObjectToAsset("rock", root);
            ctx.SetMainObject(root);
        }
    }
}
