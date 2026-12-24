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
    /// Imports a map's cliffs baked by Vulcanus as a prefab, as <see cref="RockBakeImporter"/> imports its rock:
    /// <c>cliffs.vcliff</c> holds the lines, the ground of the tiles they cut, and names the squares of the screen the art
    /// is cut into. Beside it <c>&lt;square&gt;.glb</c> holds a square's quads, whose texture coordinates point at
    /// <c>&lt;square&gt;.png</c> (the art without light, its shade on the ground translucent) and
    /// <c>&lt;square&gt;_normal.png</c> (each pixel's normal). Each square is a child with a renderer of its own. The
    /// prefab's origin is the map's south-west corner at authored level 0; its meshes lie in world axes, height along -z.
    /// Its <see cref="BakedCliffs"/> holds the lines and the cut ground.
    /// </summary>
    [ScriptedImporter(2, "vcliff")]
    public class CliffBakeImporter : ScriptedImporter
    {
        private const string ShaderPath = "Assets/Core/World/Art/PixelCliffFace.shader";
        private const string ShadeShaderPath = "Assets/Core/World/Art/PixelCliffShade.shader";

        private sealed class BakeDto
        {
            [JsonProperty("mapId")] public string MapId { get; set; }
            [JsonProperty("pixelsPerTile")] public int PixelsPerTile { get; set; }
            [JsonProperty("squareTiles")] public int SquareTiles { get; set; }
            [JsonProperty("ground")] public GroundDto[] Ground { get; set; }
            [JsonProperty("lines")] public LineDto[] Lines { get; set; }
            [JsonProperty("squares")] public SquareDto[] Squares { get; set; }
        }

        private sealed class GroundDto
        {
            [JsonProperty("x")] public int X { get; set; }
            [JsonProperty("y")] public int Y { get; set; }
            /// <summary>Runs of an authored level and a count, the tile's pixels in rows from the south.</summary>
            [JsonProperty("rle")] public int[] Rle { get; set; }
        }

        private sealed class LineDto
        {
            [JsonProperty("ramp")] public bool Ramp { get; set; }
            /// <summary>East, north, the authored level above and below, and the way the point faces.</summary>
            [JsonProperty("points")] public float[][] Points { get; set; }
        }

        private sealed class SquareDto
        {
            [JsonProperty("name")] public string Name { get; set; }
        }

        private static string[] GatherDependenciesFromSourceFile(string assetPath) =>
            (VulcanusImportHelpers.LoadDto<BakeDto>(assetPath)?.Squares ?? Array.Empty<SquareDto>())
            .Select(square => MeshPath(assetPath, square.Name)).Append(ShaderPath).Append(ShadeShaderPath).ToArray();

        private static string MeshPath(string assetPath, string square) => BakeImport.Beside(assetPath, $"{square}.glb");

        public override void OnImportAsset(AssetImportContext ctx)
        {
            var bake = VulcanusImportHelpers.LoadDto<BakeDto>(ctx.assetPath);
            if (string.IsNullOrEmpty(bake?.MapId))
                throw new InvalidOperationException($"{ctx.assetPath} names no map.");
            if (bake.PixelsPerTile != BakedCliffs.TexelsPerTile)
                throw new InvalidOperationException($"{ctx.assetPath} is baked at {bake.PixelsPerTile} pixels per tile; the world uses {BakedCliffs.TexelsPerTile}.");
            if (bake.Ground == null || bake.Lines == null || bake.Squares == null)
                throw new InvalidOperationException($"{ctx.assetPath} has no ground, lines or squares; save the map in Vulcanus again.");

            var shader = AssetDatabase.LoadAssetAtPath<Shader>(ShaderPath);
            if (!shader) throw new InvalidOperationException($"The cliff shader '{ShaderPath}' has not imported.");
            var shadeShader = AssetDatabase.LoadAssetAtPath<Shader>(ShadeShaderPath);
            if (!shadeShader) throw new InvalidOperationException($"The cliff shade shader '{ShadeShaderPath}' has not imported.");

            var root = new GameObject($"{bake.MapId} cliffs");
            foreach (var square in bake.Squares) AddSquare(ctx, root.transform, square.Name, shader, shadeShader);
            var (tiles, levels) = Ground(ctx.assetPath, bake.Ground);
            root.AddComponent<BakedCliffs>().Configure(bake.MapId, tiles, levels, bake.Lines.Select(Line).ToArray());

            ctx.AddObjectToAsset("cliffs", root);
            ctx.SetMainObject(root);
        }

        /// <summary>An authored level as the world's: the sea lies one below the lowest land.</summary>
        private static int Raised(int level) => Math.Max(0, level + MapTerrain.GroundRise);

        private static (Vector2Int[], byte[]) Ground(string path, GroundDto[] ground)
        {
            const int pixels = BakedCliffs.TexelsPerTile * BakedCliffs.TexelsPerTile;
            var tiles = new Vector2Int[ground.Length];
            var levels = new byte[ground.Length * pixels];
            for (var i = 0; i < ground.Length; i++)
            {
                tiles[i] = new Vector2Int(ground[i].X, ground[i].Y);
                var rle = ground[i].Rle;
                var at = 0;
                for (var run = 0; run + 1 < rle.Length; run += 2)
                for (var n = 0; n < rle[run + 1]; n++, at++)
                    if (at < pixels) levels[i * pixels + at] = checked((byte)Raised(rle[run]));
                if (at != pixels)
                    throw new InvalidOperationException($"{path} gives cut tile {tiles[i]} {at} pixels, not {pixels}.");
            }
            return (tiles, levels);
        }

        private static BakedCliffs.Line Line(LineDto line) => new()
        {
            ramp = line.Ramp,
            points = line.Points.Select(point => new Vector4(point[0], point[1],
                point[2] + MapTerrain.GroundRise, point[3] + MapTerrain.GroundRise)).ToArray(),
            normals = line.Points.Select(point => point.Length >= 6
                ? new Vector2(point[4], point[5])
                : Vector2.zero).ToArray(),
            ledges = line.Points.Select(point => !line.Ramp && point.Length > 6 && point[6] > 0.5f).ToArray(),
        };

        private static void AddSquare(AssetImportContext ctx, Transform parent, string square, Shader shader, Shader shadeShader)
        {
            var color = BakeImport.LoadImage(ctx, BakeImport.Beside(ctx.assetPath, $"{square}.png"), linear: false);
            var normal = BakeImport.LoadImage(ctx, BakeImport.Beside(ctx.assetPath, $"{square}_normal.png"), linear: true);
            var mesh = BakeImport.WorldMesh(ctx, MeshPath(ctx.assetPath, square));
            mesh.name = square;

            var face = new Material(shader) { name = square };
            face.SetTexture("_MainTex", color);
            face.SetTexture("_NormalTex", normal);
            var shade = new Material(shadeShader) { name = $"{square} shade" };
            shade.SetTexture("_MainTex", color);
            shade.SetTexture("_NormalTex", normal);

            var shown = new GameObject(square);
            shown.transform.SetParent(parent, false);
            shown.AddComponent<MeshFilter>().sharedMesh = mesh;
            shown.AddComponent<MeshRenderer>().sharedMaterials = new[] { face, shade };

            ctx.AddObjectToAsset($"{square} colour", color);
            ctx.AddObjectToAsset($"{square} normals", normal);
            ctx.AddObjectToAsset($"{square} mesh", mesh);
            ctx.AddObjectToAsset($"{square} material", face);
            ctx.AddObjectToAsset($"{square} shade material", shade);
        }
    }
}
