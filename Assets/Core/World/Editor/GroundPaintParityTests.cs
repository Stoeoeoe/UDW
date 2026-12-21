using System;
using System.IO;
using System.Linq;
using Core.Tile;
using Core.Tile.Vulcanus;
using NUnit.Framework;
using Newtonsoft.Json;
using UnityEditor;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    /// <summary>
    /// Vulcanus's game view paints the ground with a port of <see cref="GroundPainter"/> (<c>groundPaint.ts</c>). Both
    /// paint the same small map with the test project's palette and must match the same image, texel for texel, so a
    /// change on either side that the other lacks fails a test.
    /// </summary>
    public class GroundPaintParityTests
    {
        private const string Folder = "Assets/Tests/GroundPaint";
        private const string PalettePath = "Assets/Tests/Vulcanus/terrain.terrainpalette";

        private sealed class Fixture
        {
            public int width, height;
            public int[] levels, slopes;
            public float[] moisture;
            public Vector2IntDto[] ladders;
            public Vector2IntDto spawn;
            public WeightsDto[] weights;
            public MaskDto[] ponds;
            public PathDto[] paths;
        }

        private sealed class PathDto
        {
            public float[][] points;
            public float width;
            public string[] tags;
        }

        private sealed class MaskDto
        {
            public int width, height;
            public int[] rle;
        }

        private sealed class Vector2IntDto
        {
            public int x, y;
        }

        private sealed class WeightsDto
        {
            public string terrainId;
            public byte[] weights;
        }

        [Test]
        public void PaintedGroundMatchesTheImageVulcanusMatches()
        {
            var fixture = JsonConvert.DeserializeObject<Fixture>(File.ReadAllText(Folder + "/ground-paint.json"));
            var palette = AssetDatabase.LoadAssetAtPath<TerrainPalette>(PalettePath);
            Assert.That(palette, Is.Not.Null);
            var root = new GameObject("Ground paint");
            Texture2D painted = null, expected = null;
            try
            {
                var map = root.AddComponent<VulcanusImportedMap>();
                map.Configure("test:ground-paint", "Ground paint", fixture.width, fixture.height, 16);
                map.SetRelief(fixture.levels, fixture.slopes.Select(slope => (TileSlope)slope).ToArray(),
                    fixture.ladders.Select(foot => new Vector2Int(foot.x, foot.y)).ToArray(), fixture.moisture);
                // The fixture keeps the weights' rows from the north, as Vulcanus stores them.
                int cellsWide = fixture.width * GroundMaterialMap.CellsPerTile, cellsHigh = fixture.height * GroundMaterialMap.CellsPerTile;
                map.SetGroundWeights(fixture.weights.Select(entry =>
                {
                    var flipped = new byte[entry.weights.Length];
                    for (var row = 0; row < cellsHigh; row++)
                        Array.Copy(entry.weights, row * cellsWide, flipped, (cellsHigh - 1 - row) * cellsWide, cellsWide);
                    return new VulcanusImportedMap.TerrainWeights { terrainId = entry.terrainId, weights = flipped };
                }).ToArray());
                var spawn = new GameObject("spawn").AddComponent<VulcanusMapAnchor>();
                spawn.transform.SetParent(root.transform, false);
                spawn.transform.localPosition = new Vector2(fixture.spawn.x + 0.5f, fixture.spawn.y + 0.5f) + MapManager.TileVisualOffset;
                spawn.Configure("spawn", "spawn", Vector2.up, new[] { VulcanusMapAnchor.DebugSpawnPointTag });
                // The pond masks as the importer keeps them, each with an empty layer: the painter reads only the masks.
                map.SetDrawnWater(fixture.ponds.Select(_ =>
                    {
                        var layer = new GameObject("pond").AddComponent<UnityEngine.Tilemaps.Tilemap>();
                        layer.transform.SetParent(root.transform, false);
                        return layer;
                    }).ToArray(),
                    fixture.ponds.Select(mask =>
                        new VulcanusImportedMap.DrawnWaterMask { width = mask.width, height = mask.height, runs = mask.rle }).ToArray());
                // The roads as the importer reads them: paths with a surface, turned to run north.
                map.SetRoads(fixture.paths.Where(path => path.tags.Any(tag => tag.StartsWith("surface:"))).Select(path =>
                    new VulcanusImportedMap.RoadPath
                    {
                        points = path.points.Select(point => new Vector2(point[0], fixture.height - point[1])).ToArray(),
                        width = path.width,
                        terrainId = path.tags.Single(tag => tag.StartsWith("surface:")).Substring("surface:".Length),
                        fadesIn = path.tags.Contains("fades-in"),
                        fadesOut = path.tags.Contains("fades-out"),
                        patchy = path.tags.Contains("look:patchy"),
                    }).ToArray(), Array.Empty<VulcanusImportedMap.TerrainCell>());

                var terrain = new MapTerrain(map, palette.mapTerrain, "test:tree");
                // As TerrainMap prepares the ground: the seabed's shelf raised and each texel's distance inland measured.
                var heights = new TerrainHeightField(terrain.Maps, TerrainMapStyle.Seed);
                Assert.That(terrain.HasSea, Is.True);
                heights.RaiseShelf(ShoreDistances.Measure(heights, Scenery.SeaShoreRange), palette.beachSlope, 1);
                var inland = ShoreDistances.MeasureInland(heights, ShoreSurf.AudibleRange);
                var pixels = GroundPainter.PaintPixels(terrain.Materials, terrain.Maps, heights, palette, TerrainMapStyle.Seed,
                    terrain.Roads, terrain.PondWater, inland);
                painted = new Texture2D(heights.Width, heights.Height, TextureFormat.RGBA32, false);
                painted.SetPixels32(pixels);
                painted.Apply();

                var expectedPath = Folder + "/ground-paint.png";
                if (!File.Exists(expectedPath))
                {
                    File.WriteAllBytes(expectedPath, painted.EncodeToPNG());
                    Assert.Fail($"Wrote {expectedPath}; check it and commit it.");
                }
                expected = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                Assert.That(expected.LoadImage(File.ReadAllBytes(expectedPath)), Is.True);
                Assert.That((expected.width, expected.height), Is.EqualTo((painted.width, painted.height)));
                var want = expected.GetPixels32();
                var differing = Enumerable.Range(0, pixels.Length).Where(i => pixels[i].r != want[i].r || pixels[i].g != want[i].g
                    || pixels[i].b != want[i].b || pixels[i].a != want[i].a).ToArray();
                Assert.That(differing, Is.Empty, () =>
                    $"{differing.Length} texels differ, first at {differing[0] % painted.width},{differing[0] / painted.width}.");
            }
            finally
            {
                Object.DestroyImmediate(root);
                if (painted) Object.DestroyImmediate(painted);
                if (expected) Object.DestroyImmediate(expected);
            }
        }
    }
}
