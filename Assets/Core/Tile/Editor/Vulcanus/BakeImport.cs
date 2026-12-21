using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;

namespace Core.Tile.Editor.Vulcanus
{
    /// <summary>Reading the files of a Vulcanus bake: a building's exterior or a map's rock.</summary>
    internal static class BakeImport
    {
        public static string Beside(string assetPath, string file) => $"{Path.GetDirectoryName(assetPath)!.Replace('\\', '/')}/{file}";

        /// <summary>A baked image, one texel per pixel, read as it is rather than through the PNG's own import settings.</summary>
        public static Texture2D LoadImage(AssetImportContext ctx, string path, bool linear, bool readable = false)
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
        /// A height image's tops, in levels, rows from the south as the world's run: red and green hold the top in 256ths
        /// of a level, blue the bottom in eighths, alpha whether anything stands. The image's rows run from the north.
        /// </summary>
        public static (float[] tops, float[] bottoms) DecodeHeights(Texture2D image)
        {
            var texels = image.GetPixels32();
            var tops = new float[texels.Length];
            var bottoms = new float[texels.Length];
            for (var i = 0; i < texels.Length; i++)
            {
                if (texels[i].a == 0) continue;
                tops[i] = (texels[i].r * 256 + texels[i].g) / 256f;
                bottoms[i] = texels[i].b / 8f;
            }
            return (tops, bottoms);
        }

        /// <summary>
        /// The glTF mesh turned into world axes. glTFast imports glTF's axes (x east, y up, z south) with x negated, so
        /// world east is -x, north -z and height -y, which lies along -z in the world.
        /// </summary>
        public static Mesh WorldMesh(AssetImportContext ctx, string path)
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
