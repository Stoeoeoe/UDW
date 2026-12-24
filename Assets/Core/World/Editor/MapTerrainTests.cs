using System;
using System.Linq;
using Core.Tile;
using Core.Tile.Vulcanus;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;
using UnityEngine.Tilemaps;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    public class MapTerrainTests
    {
        private GameObject _root;
        private VulcanusImportedMap _map;

        private static readonly IslandGround[] Ground =
        {
            new() { terrainId = "lakewater", material = GroundMaterial.Sand },
            new() { terrainId = "sand", material = GroundMaterial.Sand },
            new() { terrainId = "grass", material = GroundMaterial.Grass },
        };

        // Water along the west column; a beach at sea level, a north ramp up to level 1 and a ladder up its east side.
        // Both ramp tiles hold the ramp's lower level.
        private static readonly int[] Levels = { -2, 0, 0, 0, -1, 0, 0, 0, -1, 0, 1, 1, -1, 1, 1, 1 };

        [SetUp]
        public void SetUp()
        {
            _root = new GameObject("Island");
            _map = _root.AddComponent<VulcanusImportedMap>();
            _map.Configure("test:island", "Island", 4, 4, 16);
            var slopes = new TileSlope[16];
            slopes[1 * 4 + 1] = TileSlope.RisesNorthLower;
            slopes[2 * 4 + 1] = TileSlope.RisesNorthUpper;
            _map.SetRelief(Levels, slopes, new[] { new Vector2Int(3, 1) });
            _map.SetTerrainCells(Enumerable.Range(0, 16).Select(i => new VulcanusImportedMap.TerrainCell
            {
                x = i % 4, y = i / 4, terrainId = Levels[i] < 0 ? "lakewater" : Levels[i] == 0 ? "sand" : "grass",
            }).ToArray());
            AddAnchor("landing", new Vector2Int(1, 0), "island-landing");
            _map.SetPlacedObjects(new[] { Placed(Tree, new Vector2Int(2, 3)) });
        }

        private const string Tree = "test:tree";

        // Where the map importer puts an object baked onto the tile: its bottom centre on the bottom edge of the tile's
        // drawn sprite, here raised by a pixel of layer order as a Vulcanus bake does.
        private static VulcanusImportedMap.PlacedObject Placed(string objectId, Vector2Int tile) => new()
        {
            objectId = objectId,
            position = tile + new Vector2(0.5f, 1f / 16) + MapManager.TileVisualOffset,
        };

        [TearDown]
        public void TearDown() => Object.DestroyImmediate(_root);

        [Test]
        public void AuthoredTestIslandBakesSupportAndPhysicalBlockers()
        {
            const string mapPath = "Assets/Vulcan/0204project/Tests/test_island.vmap";
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(mapPath);
            Assert.That(prefab, Is.Not.Null, "Test Island must import.");
            var map = Object.Instantiate(prefab, new Vector3(1000, 1000, 0), Quaternion.identity);
            try
            {
                var style = map.GetComponent<TerrainMap>().Style;
                var island = new MapTerrain(map.GetComponent<VulcanusImportedMap>(),
                    style.terrainPalette.mapTerrain, style.tree.ObjectId);
                var scenery = map.transform.Find("Terrain scenery");
                var collision = scenery.Find("3D terrain collision");
                Assert.That(collision, Is.Not.Null);
                var floor = collision.GetComponent<MeshCollider>();
                var obstacles = LayerMask.NameToLayer("Obstacles");
                Assert.That(collision.GetComponentsInChildren<Collider>().All(shape => shape.gameObject.layer == obstacles), Is.True);
                Physics.SyncTransforms();

                var landing = collision.TransformPoint(island.Landing.Value + new Vector2(0.5f, 0.5f));
                Assert.That(floor.Raycast(new Ray(landing + Vector3.back * 16, Vector3.forward), out var support, 32), Is.True);
                Assert.That(-support.point.z, Is.GreaterThanOrEqualTo(Scenery.SeaLevel));

                // This east face was more than a quarter tile in front of the old texel wall.
                var witness = collision.TransformPoint(new Vector3(44.381f, 20.505f, -1.333f));
                Assert.That(floor.Raycast(new Ray(witness + Vector3.right, Vector3.left), out var cliff, 2), Is.True);
                Assert.That(Vector3.Distance(cliff.point, witness), Is.LessThan(0.02f));

                var boxes = collision.GetComponentsInChildren<BoxCollider>();
                var trees = boxes.Where(box => box.name.StartsWith("Tree collision ", StringComparison.Ordinal)).ToArray();
                var ponds = boxes.Where(box => box.name.StartsWith("Pond collision ", StringComparison.Ordinal)).ToArray();
                Assert.That(trees, Has.Length.EqualTo(island.Trees.Count).And.Not.Empty);
                Assert.That(ponds, Is.Not.Empty);
                foreach (var blocker in trees.Concat(ponds))
                {
                    Assert.That((Vector2)blocker.size, Is.EqualTo(Vector2.one));
                    Assert.That(blocker.Raycast(new Ray(blocker.bounds.center + Vector3.left, Vector3.right), out _, 1), Is.True);
                }

                var oldShore = scenery.Find("Shore collision").GetComponentInChildren<EdgeCollider2D>();
                var a = oldShore.points[0] + oldShore.offset;
                var b = oldShore.points[1] + oldShore.offset;
                var middle = collision.TransformPoint((a + b) / 2) + Vector3.back * (Scenery.SeaLevel + 0.25f);
                var normal = (Vector3)Vector2.Perpendicular(b - a).normalized;
                var shore = collision.Find("3D Shore collision").GetComponent<MeshCollider>();
                Assert.That(shore.Raycast(new Ray(middle + normal * 0.08f, -normal), out _, 0.16f), Is.True);
                Assert.That(shore.Raycast(new Ray(middle - normal * 0.08f, normal), out _, 0.16f), Is.True);
            }
            finally
            {
                Object.DestroyImmediate(map);
            }
        }

        [Test]
        public void AuthoredTestIslandBakesSceneryFootprints()
        {
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>("Assets/Vulcan/0204project/Tests/test_island.vmap");
            Assert.That(prefab, Is.Not.Null, "Test Island must import.");
            var map = Object.Instantiate(prefab, new Vector3(1000, 1000, 0), Quaternion.identity);
            try
            {
                var style = map.GetComponent<TerrainMap>().Style;
                var imported = map.GetComponent<VulcanusImportedMap>();
                var island = new MapTerrain(imported, style.terrainPalette.mapTerrain, style.tree.ObjectId);
                var collision = map.transform.Find("Terrain scenery/3D terrain collision");
                var boxes = collision.GetComponentsInChildren<BoxCollider>()
                    .Where(box => box.name.StartsWith("Scenery collision ", StringComparison.Ordinal)).ToArray();
                var blockedCells = island.SceneryBlockers.Keys.ToArray();
                Assert.That(island.Placeholders, Is.Empty);
                Assert.That(blockedCells, Has.Length.EqualTo(25 + 9 + 12));
                Assert.That(blockedCells.All(imported.NavigationCosts.IsBlocked), Is.True);
                Assert.That(boxes.Select(box => Vector2Int.FloorToInt(box.center)), Is.EquivalentTo(blockedCells));

                Physics.SyncTransforms();
                foreach (var blocker in boxes)
                    Assert.That(blocker.Raycast(new Ray(blocker.bounds.center + Vector3.left, Vector3.right), out _, 1), Is.True);
            }
            finally
            {
                Object.DestroyImmediate(map);
            }
        }

        private void AddAnchor(string id, Vector2Int tile, params string[] tags)
        {
            var anchor = new GameObject(id).AddComponent<VulcanusMapAnchor>();
            anchor.transform.SetParent(_root.transform, false);
            // Where the map importer puts an anchor baked at the tile's centre.
            anchor.transform.localPosition = tile + new Vector2(0.5f, 0.5f) + MapManager.TileVisualOffset;
            anchor.Configure(id, id, Vector2.up, tags);
        }

        [Test]
        public void TheIslandStandsOneLevelUpWithItsSeabedAtLevelZero()
        {
            var island = new MapTerrain(_map, Ground, Tree);
            Assert.That(island.Maps.Levels, Is.EqualTo(new[] { 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 2, 2, 0, 2, 2, 2 }));
            Assert.That(island.Maps.SlopeAt(1, 1), Is.EqualTo(TileSlope.RisesNorthLower));
            Assert.That(island.Maps.SlopeAt(1, 2), Is.EqualTo(TileSlope.RisesNorthUpper));
            Assert.That(island.Maps.Ladders, Is.EqualTo(new[] { new Vector2Int(3, 1) }));
            Assert.That(island.Water, Is.EquivalentTo(Enumerable.Range(0, 4).Select(y => new Vector2Int(0, y))));
            Assert.That(island.Landing, Is.EqualTo(new Vector2Int(1, 0)));
            Assert.That(island.Trees, Is.EqualTo(new[] { new Vector2Int(2, 3) }));
            Assert.That(island.Materials.MainAt(1, 0), Is.EqualTo(GroundMaterial.Sand));
            Assert.That(island.Materials.MainAt(2, 3), Is.EqualTo(GroundMaterial.Grass));
            // The ramp and the ladder keep working: up the ramp, straight up the ladder, not up the cliff beside it.
            Assert.That(island.Maps.CanStep(new Vector2Int(1, 0), new Vector2Int(1, 1)), Is.True);
            Assert.That(island.Maps.CanStep(new Vector2Int(1, 2), new Vector2Int(1, 3)), Is.True);
            Assert.That(island.Maps.CanStep(new Vector2Int(3, 1), new Vector2Int(3, 2)), Is.True);
            Assert.That(island.Maps.CanStep(new Vector2Int(2, 1), new Vector2Int(2, 2)), Is.False);
        }

        [Test]
        public void RoadsLieOverTheGroundAndTheirTilesTakeTheRoadsMaterial()
        {
            _map.SetRoads(
                new[] { new VulcanusImportedMap.RoadPath { points = new[] { new Vector2(2.5f, 2.5f), new Vector2(3.5f, 3.5f) }, width = 1, terrainId = "sand", fadesOut = true } },
                new[] { new VulcanusImportedMap.TerrainCell { x = 2, y = 3, terrainId = "sand" } });

            var island = new MapTerrain(_map, Ground, Tree);

            var road = island.Roads.Single();
            Assert.AreEqual(GroundMaterial.Sand, road.Material);
            Assert.IsTrue(road.FadesOut);
            Assert.IsFalse(road.FadesIn);
            // The road tile takes the road's material for gameplay; the ground under it keeps its cover.
            Assert.AreEqual(GroundMaterial.Sand, island.RoadTiles[new Vector2Int(2, 3)]);
            Assert.AreEqual(GroundMaterial.Grass, island.Materials.MainAt(2, 3));
        }

        [Test]
        public void ARoadWithoutAGroundMaterialFails()
        {
            _map.SetRoads(
                new[] { new VulcanusImportedMap.RoadPath { points = new[] { Vector2.zero, Vector2.one }, width = 1, terrainId = "cobbles" } },
                Array.Empty<VulcanusImportedMap.TerrainCell>());

            Assert.That(() => new MapTerrain(_map, Ground, Tree),
                Throws.InvalidOperationException.With.Message.Contains("road terrain 'cobbles'"));
        }

        [Test]
        public void APondsMostlyWaterTilesAreFreshAndItsWaterIsMapped()
        {
            var layer = DrawnWaterLayer();
            var fresh = ScriptableObject.CreateInstance<VulcanusTile>();
            fresh.Configure(-1, "fresh", null, TerrainType.Invalid, null, VulcanusCollisionKind.Full,
                new[] { new VulcanusTile.VulcanusTileProperty { key = "isFreshwater", jsonValue = "true" } });
            layer.SetTile(new Vector3Int(2, 3, 0), fresh);
            // The pond's pixels: tile (2, 3), the top row of the mask, filled.
            var values = new byte[64 * 64];
            for (var row = 0; row < 16; row++)
            for (var x = 32; x < 48; x++)
                values[row * 64 + x] = 1;
            _map.SetDrawnWater(new[] { layer }, new[] { Mask(values) });

            var island = new MapTerrain(_map, Ground, Tree);

            CollectionAssert.Contains(island.Freshwater, new Vector2Int(2, 3));
            CollectionAssert.Contains(island.Water, new Vector2Int(2, 3));
            Assert.AreEqual(1, island.PondCount);
            // The world's pixels run from the south: tile (2, 3) holds the pond, the tile below is dry.
            Assert.AreEqual(1, island.PondWater[(3 * 16 + 5) * 64 + 2 * 16 + 5]);
            Assert.AreEqual(0, island.PondWater[(2 * 16 + 5) * 64 + 2 * 16 + 5]);
            Object.DestroyImmediate(fresh);
        }

        [Test]
        public void APondMustLieOnFlatLandAtOneLevel()
        {
            var island = new MapTerrain(_map, Ground, Tree);

            // The top row stands at level 2 (one up from the bake); the ramp's upper half is not flat.
            Assert.AreEqual(2, MapTerrain.PondLevel(new[] { new Vector2Int(2, 3), new Vector2Int(3, 3) }, island.Maps, "pond"));
            Assert.That(() => MapTerrain.PondLevel(new[] { new Vector2Int(2, 3), new Vector2Int(1, 2) }, island.Maps, "pond"),
                Throws.InvalidOperationException.With.Message.Contains("off flat land at one level"));
            Assert.That(() => MapTerrain.PondLevel(new[] { new Vector2Int(2, 3), new Vector2Int(0, 3) }, island.Maps, "pond"),
                Throws.InvalidOperationException);
        }

        private Tilemap DrawnWaterLayer()
        {
            var grid = new GameObject("Grid", typeof(Grid));
            grid.transform.SetParent(_root.transform, false);
            var layer = new GameObject("Ponds", typeof(Tilemap));
            layer.transform.SetParent(grid.transform, false);
            return layer.GetComponent<Tilemap>();
        }

        /// <summary>A drawn water mask of the map's 64 × 64 pixels, run-length encoded as the map importer stores it.</summary>
        private static VulcanusImportedMap.DrawnWaterMask Mask(byte[] values)
        {
            var runs = new System.Collections.Generic.List<int>();
            foreach (var value in values)
            {
                if (runs.Count > 0 && runs[^2] == value) runs[^1]++;
                else runs.AddRange(new[] { (int)value, 1 });
            }
            return new VulcanusImportedMap.DrawnWaterMask { width = 64, height = 64, runs = runs.ToArray() };
        }

        [Test]
        public void ATerrainWithoutAGroundMaterialFails()
        {
            var error = Assert.Throws<InvalidOperationException>(() => new MapTerrain(_map, Ground.Take(2).ToArray(), Tree));
            Assert.That(error.Message, Does.Contain("no material for terrain 'grass'"));
        }

        /// <summary>
        /// A wider island: a beach across its south half and grass across its north half, the grass
        /// <paramref name="grassRise"/> levels higher; returns the cells either side of the tile line that crossed it.
        /// </summary>
        private (GroundMaterialMap Materials, int Crossed) BeachAndGrass(int grassRise)
        {
            _map.Configure("test:island", "Island", 16, 8, 16);
            var levels = Enumerable.Range(0, 128).Select(i => i / 16 < 4 ? 0 : grassRise).ToArray();
            _map.SetRelief(levels, new TileSlope[128], Array.Empty<Vector2Int>());
            _map.SetTerrainCells(Enumerable.Range(0, 128).Select(i => new VulcanusImportedMap.TerrainCell
            {
                x = i % 16, y = i / 16, terrainId = i / 16 < 4 ? "sand" : "grass",
            }).ToArray());
            _map.SetPlacedObjects(Array.Empty<VulcanusImportedMap.PlacedObject>());
            var materials = new MapTerrain(_map, Ground, Tree).Materials;

            const int cells = GroundMaterialMap.CellsPerTile;
            var border = 4 * cells; // The first row of cells on the grass side.
            var sandOverLine = Enumerable.Range(0, 16 * cells).Count(x => materials.At(x, border) == GroundMaterial.Sand);
            var grassUnderLine = Enumerable.Range(0, 16 * cells).Count(x => materials.At(x, border - 1) == GroundMaterial.Grass);
            return (materials, sandOverLine + grassUnderLine);
        }

        [Test]
        public void SandNeverClimbsOverACliff()
        {
            Assert.That(BeachAndGrass(1).Crossed, Is.EqualTo(0), "Grass a level above the beach keeps to its tiles.");
        }

        [Test]
        public void TheBeachEdgeWandersAcrossTheTileLineWhileTilesKeepTheirGround()
        {
            var (materials, crossed) = BeachAndGrass(0);
            const int cells = GroundMaterialMap.CellsPerTile;
            var border = 4 * cells;
            Assert.That(crossed, Is.GreaterThan(0), "The edge leaves the tile line.");
            Assert.That(materials.At(0, border + 2), Is.EqualTo(GroundMaterial.Grass), "Half a tile in, the ground is the tile's own.");
            for (var x = 0; x < 16; x++)
            {
                Assert.That(materials.MainAt(x, 3), Is.EqualTo(GroundMaterial.Sand));
                Assert.That(materials.MainAt(x, 4), Is.EqualTo(GroundMaterial.Grass));
            }
        }

        [Test]
        public void ADecorationWithoutAnImportedSpriteFails()
        {
            _map.SetPlacedObjects(new[] { Placed("test:bush", new Vector2Int(2, 2)) });
            var error = Assert.Throws<InvalidOperationException>(() => new MapTerrain(_map, Ground, Tree));
            Assert.That(error.Message, Does.Contain("places object 'test:bush' without an imported sprite"));
        }

        [Test]
        public void AnUnfinishedHugeStoneShowsItsNameOnTheIsland()
        {
            var anchor = new GameObject("huge-stone").AddComponent<VulcanusMapAnchor>();
            anchor.transform.SetParent(_root.transform, false);
            anchor.transform.localPosition = new Vector2(2.5f, 3.5f) + MapManager.TileVisualOffset;
            anchor.Configure("huge-stone", "Huge Stone", Vector2.zero, new[] { "island-placeholder" });

            var island = new MapTerrain(_map, Ground, Tree);
            Assert.That(island.Landing, Is.EqualTo(new Vector2Int(1, 0)));
            Assert.That(island.Placeholders.Single(), Is.EqualTo(("Huge Stone", new Vector2(2.5f, 3.5f))));

            var scenery = new Scenery(island.Maps, MapManager.TileVisualOffset, _root.transform);
            scenery.CreatePlaceholders(island.Placeholders, new TerrainHeightField(island.Maps, 42));
            var marker = _root.GetComponentsInChildren<TextMesh>().Single(text => text.gameObject.name == "Marker");
            Assert.That((Color32)marker.color, Is.EqualTo(new Color32(255, 32, 154, 255)));
            Assert.That(marker.font.HasCharacter(marker.text[0]), Is.True);
            Assert.That((Vector2)marker.transform.position, Is.EqualTo(new Vector2(2.5f, 3.5f) + MapManager.TileVisualOffset));
            var label = marker.transform.parent.Find("Label").GetComponent<TextMesh>();
            Assert.That(label.text, Is.EqualTo("Huge Stone"));
            Assert.That(_root.GetComponentsInChildren<Collider2D>(), Is.Empty);
        }

        [Test]
        public void RockBlocksTheTilesWhoseCentreItCoversAndIsWalledAlongItsOutline()
        {
            // Rock two levels tall over texels 36–55 east and 16–31 north: from a quarter into tile 2 to half into tile 3.
            var rock = new GameObject("Baked rock").AddComponent<BakedRock>();
            rock.transform.SetParent(_root.transform, false);
            var tops = new float[24 * 16];
            for (var i = 0; i < tops.Length; i++)
                if (i % 24 >= 4) tops[i] = 2;
            rock.Configure("test:island", new Vector2Int(32, 16), 24, tops);
            Assert.That(rock.BlockedTiles(), Is.EqualTo(new[] { new Vector2Int(2, 1) }));

            var island = new MapTerrain(_map, Ground, Tree);
            var scenery = new Scenery(island.Maps, Vector2.zero, _root.transform);
            scenery.CreateRockCollision(rock);
            var outline = _root.transform.Find("Rock collision").GetComponentsInChildren<EdgeCollider2D>().Single().points;
            Assert.That(outline.Min(point => point.x), Is.EqualTo(2.25f));
            Assert.That(outline.Max(point => point.x), Is.EqualTo(3.5f));
            Assert.That(outline.Min(point => point.y), Is.EqualTo(1f));
            Assert.That(outline.Max(point => point.y), Is.EqualTo(2f));

            var physical = new GameObject("Physical").transform;
            physical.SetParent(_root.transform, false);
            scenery.CreateBlockers(physical, new TerrainHeightField(island.Maps, 1), Array.Empty<Vector2Int>(),
                Array.Empty<Vector2Int>());
            Physics.SyncTransforms();
            var wall = physical.Find("3D Rock collision").GetComponent<MeshCollider>();
            Assert.That(wall.Raycast(new Ray(new Vector3(2, 1.5f, -1.25f), Vector3.right), out var hit, 1), Is.True);
            Assert.That(hit.point.x, Is.EqualTo(2.25f).Within(0.001f));
        }

        [Test]
        public void RockStandsAndCastsItsShadowFromTheRaisedGround()
        {
            var rock = new GameObject("Baked rock").AddComponent<BakedRock>();
            rock.transform.SetParent(_root.transform, false);
            rock.Configure("test:island", new Vector2Int(16, 16), 1, new[] { 2f });

            var island = new MapTerrain(_map, Ground, Tree);
            var scenery = new Scenery(island.Maps, new Vector2(5, 7), _root.transform);
            scenery.CreateRock(rock);
            Assert.That(_root.transform.Find("Rock").position, Is.EqualTo(new Vector3(5, 7, -1)));

            var occluders = new OccluderField(island.Maps);
            occluders.AddRock(rock);
            Assert.That(occluders.Highest, Is.EqualTo(3));
        }

        [TestCase("Plants/wildflower")]
        [TestCase("Rocks/loose-rock")]
        public void ForageSceneryStandsBetweenTilesWithoutBlockingTheIsland(string path)
        {
            var asset = AssetDatabase.LoadAssetAtPath<VulcanusObjectAsset>(
                $"Assets/Vulcan/0204project/Nature/{path}.object.json");
            Assert.That(asset, Is.Not.Null);
            var placed = Placed(asset.ObjectId, new Vector2Int(2, 3));
            placed.position += new Vector2(0.25f, -0.125f);
            placed.asset = asset;
            _map.SetPlacedObjects(new[] { placed });

            var island = new MapTerrain(_map, Ground, Tree);
            var decoration = island.Decorations.Single();
            Assert.That(decoration.GroundPoint, Is.EqualTo(new Vector2(2.75f, 3.4375f)));
            Assert.That(island.Trees, Is.Empty);

            var material = new Material(Shader.Find("World/Sprite"));
            try
            {
                var scenery = new Scenery(island.Maps, MapManager.TileVisualOffset, _root.transform);
                var heights = new TerrainHeightField(island.Maps, 42);
                scenery.CreateDecorations(island.Decorations, heights, material);
                var renderer = _root.GetComponentInChildren<SpriteRenderer>();
                Assert.That(renderer.sprite, Is.SameAs(asset.Prefab.GetComponent<SpriteRenderer>().sprite));
                Assert.That(renderer.GetComponent<UprightSprite>().GroundPoint,
                    Is.EqualTo(decoration.GroundPoint + MapManager.TileVisualOffset));
                Assert.That(renderer.transform.position.z, Is.EqualTo(-2f));
                Assert.That(_root.GetComponentsInChildren<Collider2D>(), Is.Empty);
            }
            finally
            {
                Object.DestroyImmediate(material);
            }
        }

        [Test]
        public void ACollidingObjectCannotBecomeIslandDecoration()
        {
            var asset = AssetDatabase.LoadAssetAtPath<VulcanusObjectAsset>(
                "Assets/Vulcan/0204project/Nature/Trees/tree.object.json");
            Assert.That(asset, Is.Not.Null);
            var placed = Placed(asset.ObjectId, new Vector2Int(2, 3));
            placed.asset = asset;
            _map.SetPlacedObjects(new[] { placed });
            var error = Assert.Throws<InvalidOperationException>(() => new MapTerrain(_map, Ground, Tree));
            Assert.That(error.Message, Does.Contain("places object 'base:tree' with collision"));
        }

        [Test]
        public void ATreeInTheSeaFails()
        {
            _map.SetPlacedObjects(new[] { Placed(Tree, new Vector2Int(0, 2)) });
            var error = Assert.Throws<InvalidOperationException>(() => new MapTerrain(_map, Ground, Tree));
            Assert.That(error.Message, Does.Contain("places object 'test:tree' at 0,2, in the sea"));
        }

        [Test]
        public void AMapNeedsExactlyOneStart()
        {
            AddAnchor("spawn", new Vector2Int(2, 1), VulcanusMapAnchor.DebugSpawnPointTag);
            var error = Assert.Throws<InvalidOperationException>(() => new MapTerrain(_map, Ground, Tree));
            Assert.That(error.Message, Does.Contain("needs one start: an island landing anchor or a debug spawn point, not 2"));

            RemoveAnchor("landing");
            RemoveAnchor("spawn");
            error = Assert.Throws<InvalidOperationException>(() => new MapTerrain(_map, Ground, Tree));
            Assert.That(error.Message, Does.Contain("not 0"));
        }

        [Test]
        public void AMapWithoutALandingStartsAtItsDebugSpawnPoint()
        {
            RemoveAnchor("landing");
            AddAnchor("spawn", new Vector2Int(2, 1), VulcanusMapAnchor.DebugSpawnPointTag);
            var terrain = new MapTerrain(_map, Ground, Tree);
            Assert.That(terrain.Landing, Is.Null);
            Assert.That(terrain.HasSea, Is.True);
        }

        [Test]
        public void TheDebugSpawnPointMustStandOnFlatDryGround()
        {
            RemoveAnchor("landing");
            AddAnchor("spawn", new Vector2Int(0, 1), VulcanusMapAnchor.DebugSpawnPointTag);
            var error = Assert.Throws<InvalidOperationException>(() => new MapTerrain(_map, Ground, Tree));
            Assert.That(error.Message, Does.Contain("debug spawn point on flat dry ground"));
        }

        private void RemoveAnchor(string id) => Object.DestroyImmediate(_root.transform.Find(id).gameObject);

        [Test]
        public void AMapWithoutReliefFails()
        {
            _map.SetRelief(Array.Empty<int>(), Array.Empty<TileSlope>(), Array.Empty<Vector2Int>());
            var error = Assert.Throws<InvalidOperationException>(() => new MapTerrain(_map, Ground, Tree));
            Assert.That(error.Message, Does.Contain("has no relief"));
        }

        [Test]
        public void AHigherCliffAboveALowerBasinHasNoEnclosureBlockingJumps()
        {
            var style = AssetDatabase.LoadAssetAtPath<TerrainMapStyle>("Assets/Tests/Vulcanus/TerrainStyle.asset");
            Assert.That(style, Is.Not.Null);
            var terrainId = style.terrainPalette.mapTerrain[0].terrainId;
            var bakedAssets = new System.Collections.Generic.List<Object>();
            var basin = new GameObject("Basin map");
            var actor = new GameObject("Basin jumper");
            try
            {
                basin.transform.position = new Vector3(1000, 1000, 0);
                var map = basin.AddComponent<VulcanusImportedMap>();
                map.Configure("test:basin", "Basin", 5, 5, 16);
                var levels = Enumerable.Repeat(2, 25).ToArray();
                levels[2 * 5 + 2] = 0;
                map.SetRelief(levels, new TileSlope[25], Array.Empty<Vector2Int>());
                map.SetTerrainCells(Enumerable.Range(0, 25).Select(i => new VulcanusImportedMap.TerrainCell
                {
                    x = i % 5, y = i / 5, terrainId = terrainId,
                }).ToArray());
                var spawn = new GameObject("spawn");
                spawn.transform.SetParent(basin.transform, false);
                spawn.transform.localPosition = new Vector3(0.5f, 0.5f, 0);
                spawn.AddComponent<VulcanusMapAnchor>().Configure("spawn", "spawn", Vector2.up,
                    new[] { VulcanusMapAnchor.DebugSpawnPointTag });
                var cliffs = CliffTests.Cliffs(5, 5, p => p.x is >= 2 and < 3 && p.y is >= 2 and < 3 ? 1 : 3,
                    CliffTests.Line(new Vector4(2, 2, 3, 1), new Vector4(2, 3, 3, 1), new Vector4(3, 3, 3, 1),
                        new Vector4(3, 2, 3, 1), new Vector4(2, 2, 3, 1)));
                bakedAssets.Add(cliffs.gameObject);
                map.SetCliffs(cliffs);

                var light = new VulcanusProject.GameLightDefinition
                {
                    awayTint = Color.gray,
                    shadowTint = Color.gray,
                };
                TerrainMap.Bake(map, style, light, bakedAssets.Add);

                var scenery = basin.transform.Find("Terrain scenery");
                var collision = scenery.Find("3D terrain collision");
                Assert.That(scenery.Find("Enclosure"), Is.Null);
                Assert.That(collision.Find("3D Enclosure"), Is.Null);

                var shape = new GameObject("Capsule", typeof(CapsuleCollider));
                shape.transform.SetParent(actor.transform, false);
                var capsule = shape.GetComponent<CapsuleCollider>();
                capsule.direction = 2;
                capsule.radius = 0.285f;
                capsule.height = 1.5f;
                capsule.center = new Vector3(0, 0, -0.75f);
                var body = new TerrainBody3D(actor.transform, capsule, Vector2.zero, 1 << collision.gameObject.layer);
                var origin = (Vector2)collision.position;
                body.PlaceOnGround(origin + new Vector2(1.5f, 2.5f), 3);

                for (var i = 0; i < 10; i++)
                    body.Move(new Vector3(0.08f, 0, -0.15f), 0.02f, followGround: false, out _);
                for (var i = 0; i < 40 && !body.IsGrounded; i++)
                    body.Move(new Vector3(0.04f, 0, 0.1f), 0.02f, followGround: false, out _);

                Assert.That(body.IsGrounded, Is.True);
                Assert.That(-body.Position.z, Is.EqualTo(1).Within(0.02f));
                Assert.That(body.Position.x - origin.x, Is.InRange(2f, 3f));
            }
            finally
            {
                Object.DestroyImmediate(actor);
                Object.DestroyImmediate(basin);
                foreach (var asset in bakedAssets) Object.DestroyImmediate(asset);
            }
        }
    }
}
