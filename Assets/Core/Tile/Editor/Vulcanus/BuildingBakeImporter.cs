using System;
using System.IO;
using System.Linq;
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
    /// blocks' south-west corner on the ground; its mesh lies in world axes, height along -z.
    /// </summary>
    [ScriptedImporter(1, "vbake")]
    public class BuildingBakeImporter : ScriptedImporter
    {
        private const string ColorFile = "exterior.png";
        private const string NormalFile = "exterior_normal.png";
        private const string MeshFile = "exterior.glb";

        private sealed class BakeDto
        {
            [JsonProperty("buildingId")] public string BuildingId { get; set; }
        }

        private static string Beside(string assetPath, string file) => $"{Path.GetDirectoryName(assetPath)!.Replace('\\', '/')}/{file}";

        // The mesh is imported by glTFast first, so this importer can read it.
        private static string[] GatherDependenciesFromSourceFile(string assetPath) => new[] { Beside(assetPath, MeshFile) };

        public override void OnImportAsset(AssetImportContext ctx)
        {
            var bake = VulcanusImportHelpers.LoadDto<BakeDto>(ctx.assetPath);
            if (string.IsNullOrEmpty(bake?.BuildingId))
                throw new InvalidOperationException($"{ctx.assetPath} names no building.");

            var color = LoadImage(ctx, Beside(ctx.assetPath, ColorFile), linear: false);
            var normal = LoadImage(ctx, Beside(ctx.assetPath, NormalFile), linear: true);
            var mesh = WorldMesh(ctx, Beside(ctx.assetPath, MeshFile));
            mesh.name = $"{bake.BuildingId} exterior";

            var shader = Shader.Find("World/Building") ?? throw new InvalidOperationException("The World/Building shader is missing.");
            var material = new Material(shader) { name = $"{bake.BuildingId} exterior" };
            material.SetTexture("_MainTex", color);
            material.SetTexture("_NormalTex", normal);

            var root = new GameObject(bake.BuildingId);
            root.AddComponent<MeshFilter>().sharedMesh = mesh;
            root.AddComponent<MeshRenderer>().sharedMaterial = material;

            ctx.AddObjectToAsset("colour", color);
            ctx.AddObjectToAsset("normals", normal);
            ctx.AddObjectToAsset("mesh", mesh);
            ctx.AddObjectToAsset("material", material);
            ctx.AddObjectToAsset("building", root);
            ctx.SetMainObject(root);
        }

        /// <summary>A baked image, one texel per pixel, read as it is rather than through the PNG's own import settings.</summary>
        private static Texture2D LoadImage(AssetImportContext ctx, string path, bool linear)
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
            if (!texture.LoadImage(File.ReadAllBytes(absolute), true))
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
