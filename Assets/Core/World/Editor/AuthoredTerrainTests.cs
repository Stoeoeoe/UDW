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
        public void BakedBuildingBlocksPhysicalMovementAndKeepsEntranceClear()
        {
            var asset = AssetDatabase.LoadAssetAtPath<GameObject>(
                "Assets/Vulcan/0204project/buildings/baked/atlantean~atlantean_hall/exterior.vbake");
            Assert.That(asset, Is.Not.Null, "The authored hall must import with its building shader.");
            var root = new GameObject("Building collision test");
            try
            {
                var map = root.AddComponent<VulcanusImportedMap>();
                map.Configure("test:building", "Building test", 32, 32, 16);
                var ground = new WorldMaps(32, 32);
                System.Array.Fill(ground.Levels, 2);
                var placed = new VulcanusImportedMap.PlacedBuilding
                {
                    instanceId = "hall",
                    origin = new Vector2Int(8, 10),
                    building = asset.GetComponent<BakedBuilding>(),
                };
                var standing = new TerrainMap.StandingBuilding(map, ground, placed);
                TerrainCollision.CreateBuilding(root.transform, standing);
                var boxes = root.GetComponentsInChildren<BoxCollider>();
                Assert.That(boxes, Has.Length.EqualTo(placed.building.Footprint.Count - 1).And.Not.Empty);
                Physics.SyncTransforms();

                foreach (var box in boxes)
                {
                    var center = box.bounds.center;
                    var walkHeight = new Vector3(center.x, center.y, -standing.Level - 0.25f);
                    Assert.That(box.Raycast(new Ray(walkHeight + Vector3.left, Vector3.right), out _, 1), Is.True);
                }

                var entrance = placed.origin + placed.building.Entrance;
                var aboveDoor = new Vector3(entrance.x + 0.5f, entrance.y + 0.5f, -standing.Level - 32);
                Assert.That(boxes.Any(box => box.Raycast(new Ray(aboveDoor, Vector3.forward), out _, 32)), Is.False);
            }
            finally
            {
                Object.DestroyImmediate(root);
            }
        }

        [Test]
        public void ImportedYardReachesTheUpperTerraceThroughThePaintedNorthRamp()
        {
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(
                "Assets/Vulcan/0204project/Tests/authored-terrace.vmap");
            Assert.That(prefab, Is.Not.Null);
            var map = prefab.GetComponent<VulcanusImportedMap>();
            var terrain = new MapTerrain(map, new IslandGround[]
            {
                new() { terrainId = "grass", material = GroundMaterial.Grass },
                new() { terrainId = "dirt", material = GroundMaterial.Dirt },
                new() { terrainId = "stone_road", material = GroundMaterial.Cobblestone },
            }, "test:tree");
            var maps = terrain.Maps;
            Assert.That(terrain.HasSea, Is.False);
            Assert.That(terrain.Landing, Is.Null);
            Assert.That(terrain.Materials.MainAt(53, 40), Is.EqualTo(GroundMaterial.Cobblestone));
            // The yard stands at level 1, a level above where a seabed would lie, and the ramp climbs to level 2.
            var heights = new TerrainHeightField(maps, 1);
            Assert.That(heights.GroundHeight(new Vector2(53.5f, 40.5f)), Is.InRange(1.5f, 2f));

            var grid = maps.CreateNavigationGrid(new List<Vector2Int>());
            Assert.That(grid.CanStep(new Vector2Int(48, 39), new Vector2Int(48, 40)), Is.False);
            Assert.That(grid.CanStep(new Vector2Int(53, 39), new Vector2Int(53, 40)), Is.True);

            var bounds = new RectInt(0, 0, grid.Width, grid.Height);
            bool Cost(Vector2Int cell, out int cost)
            {
                cost = grid.GetCost(cell);
                return !grid.IsBlocked(cell);
            }
            var anchors = map.GetComponentsInChildren<VulcanusMapAnchor>(true);
            Vector2Int CellAt(string id) => NavigationMap.CellAt(
                anchors.Single(anchor => anchor.AnchorId == id).transform.position);
            var yard = CellAt("yard");
            var door = CellAt("house-door");
            Assert.That(GridPathfinder.TryFindPath(yard, door, bounds, Cost, out _, out _, grid.CanStep), Is.True);
            for (var x = 52; x <= 54; x++)
            {
                maps.Slopes[maps.Index(x, 39)] = TileSlope.Flat;
                maps.Slopes[maps.Index(x, 40)] = TileSlope.Flat;
                maps.Levels[maps.Index(x, 40)] = 2;
            }
            Assert.That(GridPathfinder.TryFindPath(yard, door, bounds, Cost, out _, out _, grid.CanStep), Is.False);
        }
    }
}
