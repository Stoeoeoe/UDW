using System;
using System.Linq;
using Core.World;
using Newtonsoft.Json;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace Core.Tile.Editor.Vulcanus
{
    /// <summary>
    /// Imports a map's rock baked by Vulcanus as a prefab, as <see cref="BuildingBakeImporter"/> imports a building:
    /// <c>rock.vrock</c> describes the bake and names its pieces, each a mountain or part of a large one. Beside it
    /// <c>&lt;piece&gt;.glb</c> holds a piece's shown surfaces, whose texture coordinates point at <c>&lt;piece&gt;.png</c>
    /// (the art without light) and <c>&lt;piece&gt;_normal.png</c> (each pixel's normal). Each piece is a child with a
    /// renderer of its own, so those off the screen are not drawn. The prefab's origin is the map's south-west corner at
    /// level 0; its meshes lie in world axes, height along -z. Its <see cref="BakedRock"/> holds the whole rock's top over
    /// each texel from <c>rock_height.png</c>.
    /// </summary>
    [ScriptedImporter(5, "vrock")]
    public class RockBakeImporter : ScriptedImporter
    {
        private const string HeightFile = "rock_height.png";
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
            [JsonProperty("pieces")] public string[] Pieces { get; set; }
        }

        private sealed class CornerDto
        {
            [JsonProperty("x")] public int X { get; set; }
            [JsonProperty("z")] public int Z { get; set; }
        }

        private static string[] GatherDependenciesFromSourceFile(string assetPath) =>
            (VulcanusImportHelpers.LoadDto<BakeDto>(assetPath)?.Pieces ?? Array.Empty<string>())
            .Select(piece => MeshPath(assetPath, piece)).Append(ShaderPath).Append(SunkenShaderPath).ToArray();

        private static string MeshPath(string assetPath, string piece) => BakeImport.Beside(assetPath, $"{piece}.glb");

        public override void OnImportAsset(AssetImportContext ctx)
        {
            var bake = VulcanusImportHelpers.LoadDto<BakeDto>(ctx.assetPath);
            if (string.IsNullOrEmpty(bake?.MapId))
                throw new InvalidOperationException($"{ctx.assetPath} names no map.");
            if (bake.PixelsPerTile != BakedRock.TexelsPerTile)
                throw new InvalidOperationException($"{ctx.assetPath} is baked at {bake.PixelsPerTile} pixels per tile; the world uses {BakedRock.TexelsPerTile}.");
            if (bake.Heights == null || bake.Pieces == null)
                throw new InvalidOperationException($"{ctx.assetPath} has no heights corner or no pieces; save the map in Vulcanus again.");

            var shader = AssetDatabase.LoadAssetAtPath<Shader>(ShaderPath);
            if (!shader) throw new InvalidOperationException($"The building shader '{ShaderPath}' has not imported.");
            var sunkenShader = AssetDatabase.LoadAssetAtPath<Shader>(SunkenShaderPath);
            if (!sunkenShader) throw new InvalidOperationException($"The sunken rock shader '{SunkenShaderPath}' has not imported.");

            var root = new GameObject($"{bake.MapId} rock");
            foreach (var piece in bake.Pieces) AddPiece(ctx, root.transform, piece, shader, sunkenShader);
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

            ctx.AddObjectToAsset("rock", root);
            ctx.SetMainObject(root);
        }

        private static void AddPiece(AssetImportContext ctx, Transform parent, string piece, Shader shader, Shader sunkenShader)
        {
            var color = BakeImport.LoadImage(ctx, BakeImport.Beside(ctx.assetPath, $"{piece}.png"), linear: false);
            var normal = BakeImport.LoadImage(ctx, BakeImport.Beside(ctx.assetPath, $"{piece}_normal.png"), linear: true);
            var mesh = BakeImport.WorldMesh(ctx, MeshPath(ctx.assetPath, piece));
            mesh.name = piece;

            var material = new Material(shader) { name = piece };
            material.SetTexture("_MainTex", color);
            material.SetTexture("_NormalTex", normal);
            material.SetFloat("_ShadowLift", ShadowLift);
            material.SetFloat("_LowestLevel", Scenery.SeaLevel);
            var sunken = new Material(sunkenShader) { name = $"{piece} sunken" };
            sunken.SetTexture("_MainTex", color);
            sunken.SetFloat("_SeaLevel", Scenery.SeaLevel);

            var shown = new GameObject(piece);
            shown.transform.SetParent(parent, false);
            shown.AddComponent<MeshFilter>().sharedMesh = mesh;
            shown.AddComponent<MeshRenderer>().sharedMaterials = new[] { material, sunken };

            ctx.AddObjectToAsset($"{piece} colour", color);
            ctx.AddObjectToAsset($"{piece} normals", normal);
            ctx.AddObjectToAsset($"{piece} mesh", mesh);
            ctx.AddObjectToAsset($"{piece} material", material);
            ctx.AddObjectToAsset($"{piece} sunken material", sunken);
        }
    }
}
