using System;
using System.Collections.Generic;
using Character;
using Core.Common.Editor;
using Core.Tile;
using Core.Tile.Vulcanus;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    /// <summary>What a cliff line does to shadows, routes, land use and buildings, on made-up maps.</summary>
    public sealed class CliffRuleTests : GameTest
    {
        private const int Texels = BakedCliffs.TexelsPerTile;
        private readonly List<GameObject> _objects = new();

        [TearDown]
        public void DestroyObjects()
        {
            foreach (var made in _objects) Object.DestroyImmediate(made);
            _objects.Clear();
        }

        private T Make<T>() where T : Component
        {
            var made = new GameObject(typeof(T).Name);
            _objects.Add(made);
            return made.AddComponent<T>();
        }

        private BakedCliffs Cliffs(Vector2Int[] tiles, Func<Vector2, int> levelAt)
        {
            var levels = new byte[tiles.Length * Texels * Texels];
            for (var i = 0; i < tiles.Length; i++)
            for (var y = 0; y < Texels; y++)
            for (var x = 0; x < Texels; x++)
                levels[(i * Texels + y) * Texels + x] = (byte)levelAt(tiles[i] + new Vector2(x + 0.5f, y + 0.5f) / Texels);
            var cliffs = Make<BakedCliffs>();
            cliffs.Configure("test:cliffs", tiles, levels, Array.Empty<BakedCliffs.Line>());
            return cliffs;
        }

        [Test]
        public void ShadowEdgeFollowsADiagonalLine()
        {
            // Level 2 north-east of the line x + y = 8, level 1 south-west of it; the sun stands in the north-east.
            var maps = new WorldMaps(8, 8);
            var cut = new List<Vector2Int>();
            for (var y = 0; y < 8; y++)
            for (var x = 0; x < 8; x++)
            {
                maps.Levels[maps.Index(x, y)] = x + y >= 8 ? 2 : 1;
                if (x + y == 7) cut.Add(new Vector2Int(x, y));
            }
            var heights = new TerrainHeightField(maps, 1, Cliffs(cut.ToArray(), at => at.x + at.y >= 8 ? 2 : 1));

            var shadows = TerrainShadowBaker.Trace(heights, new OccluderField(maps), new Vector2(-0.5f, -0.5f));

            bool Shadowed(float x, float y) => shadows[(int)(y * Texels) * heights.Width + (int)(x * Texels)] != 0;
            for (var x = 1f; x <= 6f; x += 0.25f)
            {
                Assert.That(Shadowed(x, 7.6f - x), Is.True, $"Just below the line at x {x}.");
                Assert.That(Shadowed(x, 6.6f - x), Is.False, $"A tile below the line at x {x}.");
                Assert.That(Shadowed(x, 8.4f - x), Is.False, $"On top at x {x}.");
            }
        }

        private static bool Route(NavigationCostGrid grid, Vector2Int from, Vector2Int to, out IReadOnlyList<Vector2Int> cells,
            bool readBlocked)
        {
            var found = GridPathfinder.TryFindPath(from, to, new RectInt(0, 0, grid.Width, grid.Height),
                (Vector2Int cell, out int cost) =>
                {
                    cost = grid.GetCost(cell);
                    return !readBlocked || !grid.IsBlocked(cell);
                }, out var path, out _, grid.CanStep, mergeStraightRuns: false);
            cells = path;
            return found;
        }

        // Timetables read the blocked cells; a loaded map's routes only ask about steps.
        [TestCase(true)]
        [TestCase(false)]
        public void RoutesGoAroundCutTiles(bool readBlocked)
        {
            var maps = new WorldMaps(5, 5);
            var cut = new[] { new Vector2Int(2, 0), new Vector2Int(2, 1), new Vector2Int(2, 2) };
            var grid = maps.CreateNavigationGrid(Array.Empty<Vector2Int>(), cut);

            Assert.That(Route(grid, new Vector2Int(0, 1), new Vector2Int(4, 1), out var cells, readBlocked), Is.True);

            foreach (var tile in cut) Assert.That(cells, Has.No.Member(tile));
            Assert.That(cells, Has.Member(new Vector2Int(2, 3)));
        }

        [TestCase(true)]
        [TestCase(false)]
        public void ACutRampStillLeadsUp(bool readBlocked)
        {
            // Level 1 from row 3 north, reached by a north ramp on rows 1 and 2 of column 1.
            var maps = new WorldMaps(3, 5);
            for (var y = 3; y < 5; y++)
            for (var x = 0; x < 3; x++)
                maps.Levels[maps.Index(x, y)] = 1;
            maps.AddNorthRamp(1, 1);
            var cut = new[] { new Vector2Int(1, 0), new Vector2Int(1, 1), new Vector2Int(1, 2), new Vector2Int(1, 3) };
            var grid = maps.CreateNavigationGrid(Array.Empty<Vector2Int>(), cut);

            Assert.That(Route(grid, new Vector2Int(0, 0), new Vector2Int(2, 4), out _, readBlocked), Is.True);
        }

        [TestCase(true)]
        [TestCase(false)]
        public void ACutLadderStillLeadsUp(bool readBlocked)
        {
            var maps = new WorldMaps(3, 4);
            for (var y = 2; y < 4; y++)
            for (var x = 0; x < 3; x++)
                maps.Levels[maps.Index(x, y)] = 1;
            maps.Ladders.Add(new Vector2Int(1, 1));
            var cut = new[] { new Vector2Int(0, 2), new Vector2Int(1, 1), new Vector2Int(1, 2), new Vector2Int(2, 2) };
            var grid = maps.CreateNavigationGrid(Array.Empty<Vector2Int>(), cut);

            Assert.That(Route(grid, new Vector2Int(1, 0), new Vector2Int(1, 3), out var cells, readBlocked), Is.True);
            Assert.That(cells, Has.Member(new Vector2Int(1, 2)));
        }

        // Hoeing and sowing both ask MapManager whether the tile is occupied.
        [Test]
        public void ACutTileTakesNothing()
        {
            var maps = Game.Get<MapManager>();
            var terrain = ScriptableObject.CreateInstance<Core.Tile.TerrainData>();
            try
            {
                var cut = new TileData(null, 0, 0, terrain, new Vector3(1000.5f, -999.5f), isFarmable: true, isCliffCut: true);

                Assert.That(maps.IsTileOccupied(cut), Is.True);
            }
            finally { Object.DestroyImmediate(terrain); }
        }

        [TestCase(0, true)]
        [TestCase(1, false)]
        public void ABuildingNeedsUncutGround(int x, bool refused)
        {
            var map = Make<VulcanusImportedMap>();
            map.Configure("test:cliffs", "Cliffs", 4, 4, 16);
            map.SetCliffs(Cliffs(new[] { new Vector2Int(0, 0) }, _ => 0));
            var building = Make<BakedBuilding>();
            building.Configure("test:hut", 1, new[] { Vector2Int.zero }, Vector2Int.zero, Vector2Int.zero, 1,
                new[] { 1f }, new[] { 0f });
            var placed = new VulcanusImportedMap.PlacedBuilding
            {
                instanceId = "test:hut-1", building = building, origin = new Vector2Int(x, 0),
            };

            TestDelegate stand = () => new TerrainMap.StandingBuilding(map, new WorldMaps(4, 4), placed);

            if (refused) Assert.Throws<InvalidOperationException>(stand);
            else Assert.DoesNotThrow(stand);
        }
    }
}
