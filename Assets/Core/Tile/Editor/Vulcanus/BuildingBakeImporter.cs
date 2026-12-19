using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using Core.TimeAndWeather;
using Core.Tile.Vulcanus;
using Core.World;
using Newtonsoft.Json;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace Core.Tile.Editor.Vulcanus
{
    /// <summary>
    /// Imports a building exterior baked by Vulcanus as a prefab: <c>exterior.vbake</c> describes the bake, and beside it
    /// <c>exterior.glb</c> holds the shown surfaces, whose texture coordinates point at <c>exterior.png</c> (colours and
    /// lines without light) and <c>exterior_normal.png</c> (each pixel's normal). The prefab's origin is the massing
    /// blocks' south-west corner on the ground; its mesh lies in world axes, height along -z. Its <see cref="BakedBuilding"/>
    /// holds the footprint and what stands over it from <c>exterior_height.png</c>. Each season the bake lists has its own
    /// colour image, <c>exterior_&lt;season&gt;.png</c>, shown through a <see cref="SeasonalBuilding"/>.
    /// </summary>
    [ScriptedImporter(7, "vbake")]
    public class BuildingBakeImporter : ScriptedImporter
    {
        private const string ColorFile = "exterior.png";
        private const string NormalFile = "exterior_normal.png";
        private const string HeightFile = "exterior_height.png";
        private const string MeshFile = "exterior.glb";
        private const string ShaderPath = "Assets/Core/World/Art/PixelBuilding.shader";

        private sealed class BakeDto
        {
            [JsonProperty("buildingId")] public string BuildingId { get; set; }
            [JsonProperty("pixelsPerTile")] public int PixelsPerTile { get; set; }
            [JsonProperty("meshOrigin")] public CellDto MeshOrigin { get; set; }
            [JsonProperty("footprint")] public List<CellDto> Footprint { get; set; }
            [JsonProperty("entrance")] public CellDto Entrance { get; set; }
            [JsonProperty("heights")] public CornerDto Heights { get; set; }
            [JsonProperty("seasons")] public List<string> Seasons { get; set; }
        }

        /// <summary>The height image's north-west corner, in tiles east and south of the mesh's origin.</summary>
        private sealed class CornerDto
        {
            [JsonProperty("x")] public int X { get; set; }
            [JsonProperty("z")] public int Z { get; set; }
        }

        /// <summary>A tile of the building, x east and y south from the footprint's north-west tile.</summary>
        private sealed class CellDto
        {
            [JsonProperty("x")] public int X { get; set; }
            [JsonProperty("y")] public int Y { get; set; }
        }

        private static string Beside(string assetPath, string file) => $"{Path.GetDirectoryName(assetPath)!.Replace('\\', '/')}/{file}";

        private static string[] GatherDependenciesFromSourceFile(string assetPath) =>
            new[] { Beside(assetPath, MeshFile), ShaderPath };

        public override void OnImportAsset(AssetImportContext ctx)
        {
            var bake = VulcanusImportHelpers.LoadDto<BakeDto>(ctx.assetPath);
            if (string.IsNullOrEmpty(bake?.BuildingId))
                throw new InvalidOperationException($"{ctx.assetPath} names no building.");
            if (bake.PixelsPerTile != BakedBuilding.TexelsPerTile)
                throw new InvalidOperationException($"{ctx.assetPath} is baked at {bake.PixelsPerTile} pixels per tile; the world uses {BakedBuilding.TexelsPerTile}.");
            if (bake.MeshOrigin == null || bake.Footprint == null || bake.Footprint.Count == 0 || bake.Entrance == null
                || bake.Heights == null)
                throw new InvalidOperationException($"{ctx.assetPath} has no footprint; bake it again in Vulcanus.");

            var color = LoadImage(ctx, Beside(ctx.assetPath, ColorFile), linear: false);
            var normal = LoadImage(ctx, Beside(ctx.assetPath, NormalFile), linear: true);
            var mesh = WorldMesh(ctx, Beside(ctx.assetPath, MeshFile));
            mesh.name = $"{bake.BuildingId} exterior";

            var shader = AssetDatabase.LoadAssetAtPath<Shader>(ShaderPath);
            if (!shader) throw new InvalidOperationException($"The building shader '{ShaderPath}' has not imported.");
            var material = new Material(shader) { name = $"{bake.BuildingId} exterior" };
            material.SetTexture("_MainTex", color);
            material.SetTexture("_NormalTex", normal);

            var root = new GameObject(bake.BuildingId);
            root.AddComponent<MeshFilter>().sharedMesh = mesh;
            root.AddComponent<MeshRenderer>().sharedMaterial = material;
            AddFootprint(ctx, root, bake);
            AddSeasons(ctx, root, bake, normal);

            ctx.AddObjectToAsset("colour", color);
            ctx.AddObjectToAsset("normals", normal);
            ctx.AddObjectToAsset("mesh", mesh);
            ctx.AddObjectToAsset("material", material);
            ctx.AddObjectToAsset("building", root);
            ctx.SetMainObject(root);
        }

        /// <summary>A material per season the bake lists, showing that season's colour image, swapped in by season.</summary>
        private static void AddSeasons(AssetImportContext ctx, GameObject root, BakeDto bake, Texture2D normal)
        {
            if (bake.Seasons == null || bake.Seasons.Count == 0) return;
            var renderer = root.GetComponent<MeshRenderer>();
            var materials = new Material[Enum.GetValues(typeof(Season)).Length];
            foreach (var name in bake.Seasons)
            {
                if (!Enum.TryParse<Season>(name, ignoreCase: true, out var season))
                    throw new InvalidOperationException($"{ctx.assetPath} lists an unknown season '{name}'.");
                var color = LoadImage(ctx, Beside(ctx.assetPath, $"exterior_{name}.png"), linear: false);
                var material = new Material(renderer.sharedMaterial) { name = $"{bake.BuildingId} exterior {name}" };
                material.SetTexture("_MainTex", color);
                material.SetTexture("_NormalTex", normal);
                materials[(int)season] = material;
                ctx.AddObjectToAsset($"colour {name}", color);
                ctx.AddObjectToAsset($"material {name}", material);
            }
            root.AddComponent<SeasonalBuilding>().Configure(renderer, materials);
        }

        /// <summary>
        /// The footprint and heights, turned from Vulcanus's rows (y south from the footprint's north edge, which lies
        /// <c>meshOrigin.y</c> tiles north of the origin) into tiles and texels north of the origin.
        /// </summary>
        private static void AddFootprint(AssetImportContext ctx, GameObject root, BakeDto bake)
        {
            var north = bake.MeshOrigin.Y;
            Vector2Int Tile(CellDto cell) => new(cell.X, north - 1 - cell.Y);
            var footprint = bake.Footprint.Select(Tile).ToArray();
            var entrance = Tile(bake.Entrance);
            if (!footprint.Contains(entrance))
                throw new InvalidOperationException($"{ctx.assetPath} has its entrance outside its footprint.");

            var path = Beside(ctx.assetPath, HeightFile);
            var image = LoadImage(ctx, path, linear: true, readable: true);
            try
            {
                var texels = image.GetPixels32();
                var heights = new float[texels.Length];
                var bottoms = new float[texels.Length];
                // Red and green hold the top in 256ths of a level, blue the bottom in eighths. The image's rows run from
                // the north and Unity's from the south, as the world's do.
                for (var i = 0; i < texels.Length; i++)
                {
                    if (texels[i].a == 0) continue;
                    heights[i] = (texels[i].r * 256 + texels[i].g) / 256f;
                    bottoms[i] = texels[i].b / 8f;
                }
                // South is -z in the mesh's axes and north +y in the world's: the image's south edge lies its height
                // in tiles south of its north-west corner.
                var corner = new Vector2Int(bake.Heights.X, -(bake.Heights.Z + image.height / BakedBuilding.TexelsPerTile))
                    * BakedBuilding.TexelsPerTile;
                root.AddComponent<BakedBuilding>().Configure(bake.BuildingId, north, footprint, entrance, corner, image.width, heights, bottoms);
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(image);
            }
        }

        /// <summary>A baked image, one texel per pixel, read as it is rather than through the PNG's own import settings.</summary>
        private static Texture2D LoadImage(AssetImportContext ctx, string path, bool linear, bool readable = false)
        {
            ctx.DependsOnSourceAsset(path);
            var absolute = VulcanusImportHelpers.ToAbsolutePath(path);
            if (!File.Exists(absolute)) throw new FileNotFoundException($"The bake has no {Path.GetFileName(path)}.", path);
            var texture = new Texture2D(2, 2, TextureFormat.RGBA32, false, linear)
            {
                name = Path.GetFileNameWithoutExtension(path),
                filterMode = FilterMode.Point,
                wrapMode = TextureWrapMode.Clamp,
            };
            if (!texture.LoadImage(File.ReadAllBytes(absolute), !readable))
                throw new InvalidOperationException($"{path} is not a readable image.");
            return texture;
        }

        /// <summary>
        /// The glTF mesh turned into world axes. glTFast imports glTF's axes (x east, y up, z south) with x negated, so
        /// world east is -x, north -z and height -y, which lies along -z in the world.
        /// </summary>
        private static Mesh WorldMesh(AssetImportContext ctx, string path)
        {
            ctx.DependsOnArtifact(path);
            var source = AssetDatabase.LoadAllAssetsAtPath(path).OfType<Mesh>().SingleOrDefault()
                ?? throw new InvalidOperationException($"{path} holds no single mesh; is glTFast installed?");
            var vertices = source.vertices.Select(v => new Vector3(-v.x, -v.z, -v.y)).ToArray();
            var mesh = new Mesh { indexFormat = vertices.Length > 65535 ? UnityEngine.Rendering.IndexFormat.UInt32 : UnityEngine.Rendering.IndexFormat.UInt16 };
            mesh.SetVertices(vertices);
            mesh.SetUVs(0, source.uv);
            mesh.SetTriangles(source.triangles, 0);
            mesh.RecalculateBounds();
            return mesh;
        }
    }
}
