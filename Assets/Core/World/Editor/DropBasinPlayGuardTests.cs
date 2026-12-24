using System;
using System.Linq;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;

namespace Core.World.Editor
{
    public sealed class DropBasinPlayGuardTests
    {
        [Test]
        public void TwoTileDeepPitWithoutEscapeIsReportedAsInescapableBasin()
        {
            var maps = new WorldMaps(5, 5);
            Array.Fill(maps.Levels, 3);
            maps.Levels[maps.Index(2, 2)] = 1;

            var basins = DropBasinPlayGuard.FindInescapableBasins(maps, Array.Empty<Vector2Int>(), new Vector2Int(0, 0));

            Assert.That(basins, Has.Count.EqualTo(1));
            Assert.That(basins[0].Tiles, Is.EquivalentTo(new[] { new Vector2Int(2, 2) }));
        }

        [Test]
        public void OneTileDeepPitCanBeJumpedOutOfAndIsNotFlagged()
        {
            var maps = new WorldMaps(5, 5);
            Array.Fill(maps.Levels, 2);
            maps.Levels[maps.Index(2, 2)] = 1;

            var basins = DropBasinPlayGuard.FindInescapableBasins(maps, Array.Empty<Vector2Int>(), new Vector2Int(0, 0));

            Assert.That(basins, Is.Empty);
        }

        [Test]
        public void TwoTileDeepPitWithRampOutIsNotFlagged()
        {
            // Tile (3, 1) at level 1, north ramp (3, 2)..(3, 3) up to level 2, north ramp (3, 4)..(3, 5) up to level 3.
            var maps = new WorldMaps(7, 7);
            Array.Fill(maps.Levels, 3);
            maps.Levels[maps.Index(3, 1)] = 1;
            maps.Levels[maps.Index(3, 2)] = 1;
            maps.AddNorthRamp(3, 2);
            maps.Levels[maps.Index(3, 4)] = 2;
            maps.AddNorthRamp(3, 4);

            var basins = DropBasinPlayGuard.FindInescapableBasins(maps, Array.Empty<Vector2Int>(), new Vector2Int(0, 0));

            Assert.That(basins, Is.Empty);
        }

        [Test]
        public void PocketAtTwoTileCliffFootClosedOffByTreesIsFlagged()
        {
            var maps = new WorldMaps(6, 6);
            for (var y = 3; y < 6; y++)
            for (var x = 0; x < 6; x++)
                maps.Levels[maps.Index(x, y)] = 2;
            maps.AddNorthRamp(0, 1);
            maps.Levels[maps.Index(0, 3)] = 1;
            maps.AddNorthRamp(0, 3);
            var trees = new[] { new Vector2Int(4, 2), new Vector2Int(5, 1) };

            var basins = DropBasinPlayGuard.FindInescapableBasins(maps, trees, new Vector2Int(5, 5));

            Assert.That(basins, Has.Count.EqualTo(1));
            Assert.That(basins[0].Tiles, Is.EquivalentTo(new[] { new Vector2Int(5, 2) }));
        }

        [Test]
        public void TwoTileDeepPitWithPullUpLedgeIsNotFlagged()
        {
            var maps = new WorldMaps(5, 5);
            Array.Fill(maps.Levels, 3);
            maps.Levels[maps.Index(2, 2)] = 1;
            // North wall of pit (2, 2): segment (2, 3) -> (3, 3) faces south toward (2, 2).
            var lines = new[]
            {
                new BakedCliffs.Line
                {
                    points = new[] { new Vector4(2, 3, 4, 2), new Vector4(3, 3, 4, 2) },
                    normals = new[] { Vector2.down, Vector2.down },
                    ledges = new[] { true, false },
                },
            };

            var basins = DropBasinPlayGuard.FindInescapableBasins(maps, Array.Empty<Vector2Int>(), new Vector2Int(0, 0), lines);

            Assert.That(basins, Is.Empty);
        }

        [Test]
        public void ThreeTileDeepPitWithPullUpLedgeRemainsFlagged()
        {
            var maps = new WorldMaps(5, 5);
            Array.Fill(maps.Levels, 4);
            maps.Levels[maps.Index(2, 2)] = 1;
            var lines = new[]
            {
                new BakedCliffs.Line
                {
                    points = new[] { new Vector4(2, 3, 5, 2), new Vector4(3, 3, 5, 2) },
                    normals = new[] { Vector2.down, Vector2.down },
                    ledges = new[] { true, false },
                },
            };

            var basins = DropBasinPlayGuard.FindInescapableBasins(maps, Array.Empty<Vector2Int>(), new Vector2Int(0, 0), lines);

            Assert.That(basins, Has.Count.EqualTo(1));
            Assert.That(basins[0].Tiles, Is.EquivalentTo(new[] { new Vector2Int(2, 2) }));
        }

        [Test]
        public void TestIslandHasNoInescapableBasinAndHadesTestDetectsItsPit()
        {
            var testIsland = AssetDatabase.LoadAssetAtPath<GameObject>("Assets/Vulcan/0204project/Tests/test_island.vmap")
                .GetComponent<TerrainMap>();
            var hades = AssetDatabase.LoadAssetAtPath<GameObject>("Assets/Vulcan/0204project/Islands/Hades/hades_test.vmap")
                .GetComponent<TerrainMap>();

            Assert.That(DropBasinPlayGuard.CheckTerrainMap(testIsland, out _), Is.Empty);
            var hadesBasins = DropBasinPlayGuard.CheckTerrainMap(hades, out _);
            Assert.That(hadesBasins, Has.Count.EqualTo(1));
            Assert.That(hadesBasins[0].Tiles.Count, Is.EqualTo(32));
        }

        [Test]
        public void ModePersistsAcrossChanges()
        {
            var previous = DropBasinPlayGuard.Mode;
            try
            {
                DropBasinPlayGuard.Mode = DropBasinCheckMode.Block;
                Assert.That(DropBasinPlayGuard.Mode, Is.EqualTo(DropBasinCheckMode.Block));
                DropBasinPlayGuard.Mode = DropBasinCheckMode.Off;
                Assert.That(DropBasinPlayGuard.Mode, Is.EqualTo(DropBasinCheckMode.Off));
            }
            finally
            {
                DropBasinPlayGuard.Mode = previous;
            }
        }
    }
}
