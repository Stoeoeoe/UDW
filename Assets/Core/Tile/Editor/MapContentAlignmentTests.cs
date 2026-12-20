using System.IO;
using System.Linq;
using Core.Tile.Vulcanus;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;
using UnityEngine.Tilemaps;
using Object = UnityEngine.Object;

namespace Core.Tile.Editor
{
    /// <summary>
    /// Content Vulcanus places by map pixels (anchors, objects, triggers) must sit where Vulcanus shows it relative to
    /// the tiles. Unity draws tile sprites half a cell below their grid cell, so the comparison is with the drawn tiles.
    /// </summary>
    public sealed class MapContentAlignmentTests
    {
        // Only interiors still draw their map as tiles; terrain maps draw it as 3D scenery.
        private const string MapId = "test:indoor";
        private const string MapSource = "Assets/Tests/Vulcanus/maps/indoor.vmap";
        private const int TileSize = 16;

        private GameObject _map;
        private Tilemap[] _tilemaps;
        private int _height;
        private JObject _source;

        [SetUp]
        public void SetUp()
        {
            var world = AssetDatabase.LoadAssetAtPath<VulcanusWorldCatalog>("Assets/Tests/Vulcanus/vulcan.project.world.asset");
            _map = Object.Instantiate(world.MapBindings.Single(binding => binding.MapId == MapId).MapPrefab);
            var imported = _map.GetComponentInChildren<VulcanusImportedMap>(true);
            _tilemaps = _map.GetComponentsInChildren<Tilemap>(true);
            _height = imported.NavigationCosts.Height;
            _source = JObject.Parse(File.ReadAllText(MapSource));
        }

        [TearDown]
        public void TearDown() => Object.DestroyImmediate(_map);

        /// <summary>World position of a Vulcanus map pixel within the tile Unity draws for it.</summary>
        private Vector2 DrawnPixel(float pixelX, float pixelY)
        {
            var tile = new Vector2Int(Mathf.FloorToInt(pixelX / TileSize), Mathf.FloorToInt(pixelY / TileSize));
            var cell = new Vector3Int(tile.x, _height - 1 - tile.y, 0);
            var drawn = _tilemaps.FirstOrDefault(tilemap => tilemap.GetSprite(cell));
            Assert.That(drawn, Is.Not.Null, $"Map {MapId} draws a tile at Vulcanus tile {tile}.");
            var sprite = drawn.GetSprite(cell);
            // The sprite's pivot sits at the cell's tile anchor; its rect then gives the drawn top-left corner.
            var pivot = (Vector2)drawn.CellToWorld(cell) + Vector2.Scale(drawn.tileAnchor, drawn.layoutGrid.cellSize);
            var topLeft = pivot - sprite.pivot / sprite.pixelsPerUnit + new Vector2(0f, sprite.rect.height / sprite.pixelsPerUnit);
            return topLeft + new Vector2(pixelX / TileSize - tile.x, -(pixelY / TileSize - tile.y));
        }

        [Test]
        public void AnchorsSitWhereVulcanusShowsThemOnTheDrawnTiles()
        {
            var anchors = _map.GetComponentsInChildren<VulcanusMapAnchor>(true).ToDictionary(anchor => anchor.AnchorId);
            var authored = (JArray)_source["spatialPrimitives"]!["anchors"];
            Assert.That(authored!, Is.Not.Empty);
            foreach (var anchor in authored)
            {
                var id = (string)anchor["id"];
                var expected = DrawnPixel((float)anchor["position"]![0], (float)anchor["position"]![1]);
                Assert.That(Vector2.Distance(anchors[id!].transform.position, expected), Is.LessThan(0.001f), $"Anchor '{id}'.");
            }
        }
    }
}
