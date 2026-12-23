using System;
using System.IO;
using System.Linq;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;

namespace Core.World.Editor
{
    public sealed class BakedCliffTests
    {
        private string _folder;

        [SetUp]
        public void CreateFolder()
        {
            _folder = $"Assets/__CliffBakeTests_{Guid.NewGuid():N}";
            Directory.CreateDirectory(_folder);
        }

        [TearDown]
        public void DeleteFolder() => AssetDatabase.DeleteAsset(_folder);

        /// <summary>A bake whose line runs north through the middle of tile (1, 1), high ground west of it.</summary>
        private BakedCliffs Import()
        {
            // Each pixel row of the cut tile: eight pixels at authored level 1, then eight at 0.
            var rows = string.Join(",", Enumerable.Repeat("1,8,0,8", 16));
            var path = $"{_folder}/cliffs.vcliff";
            File.WriteAllText(path, "{\"mapId\":\"test:cliffs\",\"pixelsPerTile\":16,\"squareTiles\":16,"
                + $"\"ground\":[{{\"x\":1,\"y\":1,\"rle\":[{rows}]}}],"
                + "\"lines\":[{\"ramp\":false,\"points\":[[1.5,1,1,0,1,0],[1.5,2,1,-0.0625,1,0]]}],\"squares\":[]}");
            AssetDatabase.ImportAsset(path, ImportAssetOptions.ForceSynchronousImport);
            return AssetDatabase.LoadAssetAtPath<BakedCliffs>(path);
        }

        [Test]
        public void ImportsLinesAndCutGroundInWorldLevels()
        {
            var cliffs = Import();

            Assert.That(cliffs.MapId, Is.EqualTo("test:cliffs"));
            Assert.That(cliffs.CutTiles, Is.EqualTo(new[] { new Vector2Int(1, 1) }));
            Assert.That(cliffs.LevelAt(0, 7, 15), Is.EqualTo(2));
            Assert.That(cliffs.LevelAt(0, 8, 15), Is.EqualTo(1));
            var line = cliffs.Lines.Single();
            Assert.That(line.ramp, Is.False);
            Assert.That(line.points, Is.EqualTo(new[] { new Vector4(1.5f, 1, 2, 1), new Vector4(1.5f, 2, 2, Scenery.SeaLevel) }));
        }
    }
}
