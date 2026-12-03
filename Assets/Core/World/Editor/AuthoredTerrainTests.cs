using System.Collections.Generic;
using System.Linq;
using Character;
using Core.Tile.Vulcanus;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;

namespace Core.World.Editor
{
    public sealed class AuthoredTerrainTests
    {
        [Test]
        public void ImportedYardReachesTheHouseThroughThePaintedNorthRamp()
        {
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(
                "Assets/Vulcan/0204project/maps/authored-terrace.vmap");
            Assert.That(prefab, Is.Not.Null);
            var house = new RectInt(45, 50, 6, 5);
            var terrain = new AuthoredTerrain(prefab.GetComponent<VulcanusImportedMap>(), new IslandGround[]
            {
                new() { terrainId = "grass", material = GroundMaterial.Grass },
                new() { terrainId = "dirt", material = GroundMaterial.Dirt },
                new() { terrainId = "stone_road", material = GroundMaterial.Cobblestone },
            }, house);
            var maps = terrain.Maps;
            Assert.That(terrain.HouseLevel, Is.EqualTo(1));
            Assert.That(terrain.Materials.MainAt(53, 40), Is.EqualTo(GroundMaterial.Cobblestone));
            var heights = new TerrainHeightField(maps, 1);
            Assert.That(heights.GroundHeight(new Vector2(53.5f, 40.5f)), Is.InRange(0.5f, 1f));

            var houseTiles = new List<Vector2Int>();
            foreach (var tile in house.allPositionsWithin) houseTiles.Add(tile);
            var grid = GeneratedLocation.BuildNavigationGrid(maps, houseTiles);
            Assert.That(grid.IsBlocked(new Vector2Int(48, 50)), Is.True);
            Assert.That(grid.CanStep(new Vector2Int(48, 39), new Vector2Int(48, 40)), Is.False);
            Assert.That(grid.CanStep(new Vector2Int(53, 39), new Vector2Int(53, 40)), Is.True);

            var bounds = new RectInt(0, 0, grid.Width, grid.Height);
            bool Cost(Vector2Int cell, out int cost)
            {
                cost = grid.GetCost(cell);
                return !grid.IsBlocked(cell);
            }
            Vector2Int CellAt(string id) => NavigationMap.CellAt(
                terrain.Anchors.Single(anchor => anchor.AnchorId == id).transform.position);
            var yard = CellAt("yard");
            var door = CellAt("house-door");
            Assert.That(GridPathfinder.TryFindPath(yard, door, bounds, Cost, out _, out _, grid.CanStep), Is.True);
            for (var x = 52; x <= 54; x++)
            {
                maps.Slopes[maps.Index(x, 39)] = TileSlope.Flat;
                maps.Slopes[maps.Index(x, 40)] = TileSlope.Flat;
                maps.Levels[maps.Index(x, 40)] = 1;
            }
            Assert.That(GridPathfinder.TryFindPath(yard, door, bounds, Cost, out _, out _, grid.CanStep), Is.False);
        }
    }
}
