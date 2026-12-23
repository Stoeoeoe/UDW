using System;
using System.Collections.Generic;
using System.Linq;
using Core.Tile;
using Core.Tile.Vulcanus;
using UnityEngine;
using UnityEngine.Tilemaps;

namespace Core.World
{
    /// <summary>The ground material a map's terrain type is drawn with.</summary>
    [Serializable]
    public struct IslandGround
    {
        [Tooltip("Terrain type ID in a map's terrain layer, such as grass or sand.")]
        public string terrainId;
        public GroundMaterial material;
    }

    /// <summary>
    /// The world maps of a Vulcanus map, generated or authored, read from whatever layers it has: its relief, with sea
    /// where the relief lies below zero, its drawn ponds, roads, trees and decorations, and the anchor the player starts
    /// at. The ground stands <see cref="GroundRise"/> higher than authored, so the seabed, at any water depth, lies at
    /// level 0.
    /// </summary>
    public sealed class MapTerrain
    {
        /// <summary>How many levels higher than authored everything on the map stands.</summary>
        public const int GroundRise = 1;

        public WorldMaps Maps { get; }
        public GroundMaterialMap Materials { get; }

        /// <summary>The water tiles, sea and ponds, which nothing may enter.</summary>
        public IReadOnlyList<Vector2Int> Water { get; }

        /// <summary>The map's roads, painted over the ground as curves.</summary>
        public IReadOnlyList<GroundRoad> Roads { get; }

        /// <summary>The tiles the roads mostly cover, with the road's material, which they take for gameplay.</summary>
        public IReadOnlyDictionary<Vector2Int, GroundMaterial> RoadTiles { get; }

        /// <summary>
        /// The ponds' water at the world's pixel resolution, row-major from the south-west corner: 0 where dry, else the
        /// pond's number from 1, counting the bodies of every drawn water layer in turn.
        /// </summary>
        public byte[] PondWater { get; }

        /// <summary>How many ponds <see cref="PondWater"/> holds.</summary>
        public int PondCount { get; }

        /// <summary>The pond tiles of freshwater, which refill a watering can.</summary>
        public IReadOnlyList<Vector2Int> Freshwater { get; }

        /// <summary>The tile the boat lands on, on a map the player reaches by boat.</summary>
        public Vector2Int? Landing { get; }

        /// <summary>Whether any of the map lies under the sea.</summary>
        public bool HasSea { get; }

        /// <summary>The tiles the map's trees stand on.</summary>
        public IReadOnlyList<Vector2Int> Trees { get; }

        /// <summary>Objects drawn at their exact ground points in map coordinates.</summary>
        public IReadOnlyList<(Sprite Sprite, Vector2 GroundPoint, PixelLight Light, Core.TimeAndWeather.CanopyWindSprite Wind)> Decorations { get; }

        /// <summary>Authored scenery collision cells, with obstacle heights above the ground.</summary>
        public IReadOnlyDictionary<Vector2Int, float> SceneryBlockers { get; }

        /// <summary>Tile art the ground paints over its materials.</summary>
        public IReadOnlyList<VulcanusImportedMap.PlacedStamp> Stamps { get; }

        /// <summary>Names and ground points of generated features awaiting their final assets.</summary>
        public IReadOnlyList<(string Name, Vector2 GroundPoint)> Placeholders { get; }

        /// <param name="treeObjectId">The Vulcanus object that uses the tree renderer and blocks its tile.</param>
        public MapTerrain(VulcanusImportedMap map, IReadOnlyList<IslandGround> ground, string treeObjectId)
        {
            if (!map.HasRelief)
                throw new InvalidOperationException($"Map '{map.MapId}' has no relief; paint its heights or bake it from an island candidate.");
            var materials = new Dictionary<string, GroundMaterial>(StringComparer.Ordinal);
            foreach (var entry in ground)
                if (!materials.TryAdd(entry.terrainId, entry.material))
                    throw new InvalidOperationException($"Map ground lists terrain '{entry.terrainId}' twice.");

            Maps = new WorldMaps(map.Width, map.Height, map.ReliefMoisture);
            var water = new List<Vector2Int>();
            for (var i = 0; i < Maps.Levels.Length; i++)
            {
                var level = map.ReliefLevels[i];
                Maps.Levels[i] = Math.Max(0, level + GroundRise);
                Maps.Slopes[i] = map.ReliefSlopes[i];
                Maps.Sea[i] = level < 0;
                if (level < 0) water.Add(new Vector2Int(i % map.Width, i / map.Width));
            }
            HasSea = water.Count > 0;
            Maps.Ladders.AddRange(map.Ladders);

            // Ponds: the map's drawn water layers, on the land. Each mostly-water tile holds the importer's gameplay tile,
            // which blocks the way and marks freshwater.
            var freshwater = new List<Vector2Int>();
            foreach (var layer in map.DrawnWater)
            {
                foreach (var cell in layer.cellBounds.allPositionsWithin)
                {
                    if (layer.GetTile(cell) is not VulcanusTile tile) continue;
                    var pondTile = new Vector2Int(cell.x, cell.y);
                    water.Add(pondTile);
                    if (tile.IsFreshwater) freshwater.Add(pondTile);
                }
                foreach (Transform part in layer.transform) PondLevel(part.GetComponent<Tilemap>(), Maps);
            }
            Water = water;
            Freshwater = freshwater;
            (PondWater, PondCount) = ReadPondWater(map, Maps);

            // The seabed takes sand until the map has water drawn over it. An outdoor map gives its ground per cell as
            // terrain weights; an indoor map per tile.
            GroundMaterial MaterialOf(string terrainId) => materials.TryGetValue(terrainId, out var material)
                ? material
                : throw new InvalidOperationException($"Map ground has no material for terrain '{terrainId}' of map '{map.MapId}'.");
            Materials = new GroundMaterialMap(map.Width, map.Height);
            if (map.GroundWeights.Count > 0)
            {
                SetGroundWeights(Materials, Maps, map.GroundWeights, MaterialOf);
                if (HasSea)
                {
                    var seabed = DominantShoreMaterial(Materials, Maps);
                    const int cells = GroundMaterialMap.CellsPerTile;
                    for (var y = 0; y < Maps.Height; y++)
                    for (var x = 0; x < Maps.Width; x++)
                        if (Maps.Sea[Maps.Index(x, y)])
                            Materials.FillTiles(new RectInt(x, y, 1, 1), seabed);
                }
            }
            else
                foreach (var cell in map.TerrainCells)
                    if (Maps.LevelAt(cell.x, cell.y) != 0)
                        Materials.FillTiles(new RectInt(cell.x, cell.y, 1, 1), MaterialOf(cell.terrainId));
            RoundSandEdges(Materials, Maps);

            // Roads lie over the ground, as curves and as the tiles they mostly cover.
            GroundMaterial RoadMaterial(string terrainId) => materials.TryGetValue(terrainId, out var material)
                ? material
                : throw new InvalidOperationException($"Map ground has no material for road terrain '{terrainId}' of map '{map.MapId}'.");
            Roads = map.Roads.Select(road =>
                new GroundRoad(road.points, road.width, RoadMaterial(road.terrainId), road.fadesIn, road.fadesOut, road.patchy)).ToArray();
            var roadTiles = new Dictionary<Vector2Int, GroundMaterial>();
            foreach (var cell in map.RoadCells) roadTiles[new Vector2Int(cell.x, cell.y)] = RoadMaterial(cell.terrainId);
            RoadTiles = roadTiles;

            // The player starts at the boat's landing, or where the map's debug spawn point stands.
            var anchors = map.GetComponentsInChildren<VulcanusMapAnchor>(true);
            var landings = anchors.Where(anchor => anchor.Tags.Contains("island-landing")).ToArray();
            var spawns = anchors.Where(anchor => anchor.Tags.Contains(VulcanusMapAnchor.DebugSpawnPointTag)).ToArray();
            if (landings.Length + spawns.Length != 1)
                throw new InvalidOperationException(
                    $"Map '{map.MapId}' needs one start: an island landing anchor or a debug spawn point, not {landings.Length + spawns.Length}.");
            // Anchors stand at the middle of their tile's drawn sprite, which sits half a tile below the logical cell.
            if (landings.Length == 1)
                Landing = Vector2Int.FloorToInt((Vector2)landings[0].transform.localPosition - MapManager.TileVisualOffset);
            else
            {
                var start = Vector2Int.FloorToInt((Vector2)spawns[0].transform.localPosition - MapManager.TileVisualOffset);
                if (start.x < 0 || start.y < 0 || start.x >= Maps.Width || start.y >= Maps.Height
                    || Maps.Sea[Maps.Index(start.x, start.y)] || Maps.SlopeAt(start.x, start.y) != TileSlope.Flat)
                    throw new InvalidOperationException($"Map '{map.MapId}' must place its debug spawn point on flat dry ground.");
            }
            Placeholders = anchors.Where(anchor => anchor.Tags.Contains("island-placeholder"))
                .Select(anchor => (anchor.AnchorName, (Vector2)anchor.transform.localPosition - MapManager.TileVisualOffset))
                .ToArray();

            // An object stands on the tile whose drawn bottom edge lies nearest its bottom centre.
            var trees = new List<Vector2Int>();
            var decorations = new List<(Sprite Sprite, Vector2 GroundPoint, PixelLight Light, Core.TimeAndWeather.CanopyWindSprite Wind)>();
            var blockers = new Dictionary<Vector2Int, float>();
            foreach (var placed in map.PlacedObjects)
            {
                var groundPoint = placed.position - MapManager.TileVisualOffset + Vector2.up * 0.5f;
                var tile = Vector2Int.FloorToInt(groundPoint);
                if (tile.x < 0 || tile.y < 0 || tile.x >= map.Width || tile.y >= map.Height || Maps.LevelAt(tile.x, tile.y) == 0)
                    throw new InvalidOperationException($"Map '{map.MapId}' places object '{placed.objectId}' at {tile.x},{tile.y}, in the sea.");
                if (placed.objectId == treeObjectId)
                {
                    trees.Add(tile);
                    continue;
                }

                if (!placed.asset || !placed.asset.Prefab ||
                    !placed.asset.Prefab.TryGetComponent<SpriteRenderer>(out var renderer) || !renderer.sprite)
                    throw new InvalidOperationException($"Map '{map.MapId}' places object '{placed.objectId}' without an imported sprite.");
                if (placed.asset.Prefab.TryGetComponent<Collider2D>(out _))
                {
                    var bottomLeft = placed.position - MapManager.TileVisualOffset - Vector2.right * (placed.asset.WidthTiles * 0.5f);
                    var origin = Vector2Int.RoundToInt(bottomLeft);
                    var height = renderer.sprite.bounds.size.y;
                    foreach (var part in placed.asset.Tiles)
                    {
                        var source = placed.asset.Tileset.Tiles[part.tileIndex];
                        if (source.CollisionKind == VulcanusCollisionKind.None) continue;
                        if (source.CollisionKind != VulcanusCollisionKind.Full)
                            throw new InvalidOperationException($"Map '{map.MapId}' places object '{placed.objectId}' with collision that does not fill its tile.");
                        if (bottomLeft != (Vector2)origin)
                            throw new InvalidOperationException($"Map '{map.MapId}' places solid object '{placed.objectId}' off the tile grid.");

                        var cell = origin + new Vector2Int(part.x, placed.asset.HeightTiles - 1 - part.y);
                        if (cell.x < 0 || cell.x >= map.Width || cell.y < 0 || cell.y >= map.Height || Maps.LevelAt(cell.x, cell.y) == 0)
                            throw new InvalidOperationException($"Map '{map.MapId}' places solid object '{placed.objectId}' over non-land cell {cell}.");

                        blockers[cell] = Mathf.Max(blockers.GetValueOrDefault(cell), height);
                    }
                }
                decorations.Add((renderer.sprite, groundPoint, placed.asset.Prefab.GetComponentInChildren<PixelLight>(true),
                    placed.asset.Prefab.GetComponent<Core.TimeAndWeather.CanopyWindSprite>()));
            }
            Trees = trees;
            Decorations = decorations;
            SceneryBlockers = blockers;
            Stamps = map.Stamps;
        }

        /// <summary>The drawn water layers' masks as one pixel map of numbered ponds (<see cref="PondWater"/>).</summary>
        private static (byte[] Water, int Count) ReadPondWater(VulcanusImportedMap map, WorldMaps maps)
        {
            const int pixels = LowResCamera.PixelsPerUnit;
            int width = maps.Width * pixels, height = maps.Height * pixels;
            var water = new byte[width * height];
            var count = 0;
            foreach (var mask in map.DrawnWaterMasks)
            {
                if (mask.runs.Length == 0) continue;
                if (mask.width != width || mask.height != height)
                    throw new InvalidOperationException($"Map '{map.MapId}' has a water mask of {mask.width}x{mask.height} pixels, not the map's {width}x{height}.");
                var values = mask.Decode();
                var highest = 0;
                for (var row = 0; row < height; row++)
                for (var x = 0; x < width; x++)
                {
                    var value = values[row * width + x];
                    if (value == 0) continue;
                    // Mask rows run from the top; the world's from the south.
                    water[(height - 1 - row) * width + x] = (byte)(count + value);
                    highest = Math.Max(highest, value);
                }
                count += highest;
            }
            if (count > byte.MaxValue) throw new InvalidOperationException($"Map '{map.MapId}' has more than {byte.MaxValue} ponds.");
            return (water, count);
        }

        /// <summary>
        /// The level a pond's surface or bank lies flat on. Ponds lie on flat land at one level, so the water stays level
        /// and its bank meets the ground all round.
        /// </summary>
        /// <param name="part">A body's surface or bank, a child tilemap of a drawn water layer.</param>
        public static int PondLevel(Tilemap part, WorldMaps maps)
        {
            var cells = new List<Vector2Int>();
            foreach (var cell in part.cellBounds.allPositionsWithin)
                if (part.HasTile(cell)) cells.Add(new Vector2Int(cell.x, cell.y));
            return PondLevel(cells, maps, part.name);
        }

        /// <summary>The level a pond's tiles lie flat on (<see cref="PondLevel(Tilemap, WorldMaps)"/>).</summary>
        /// <param name="name">The pond part, for the error when its tiles are not flat at one level.</param>
        public static int PondLevel(IEnumerable<Vector2Int> tiles, WorldMaps maps, string name)
        {
            int? level = null;
            foreach (var cell in tiles)
            {
                if (cell.x < 0 || cell.y < 0 || cell.x >= maps.Width || cell.y >= maps.Height || maps.Sea[maps.Index(cell.x, cell.y)]
                    || maps.SlopeAt(cell.x, cell.y) != TileSlope.Flat || (level ?? maps.LevelAt(cell.x, cell.y)) != maps.LevelAt(cell.x, cell.y))
                    throw new InvalidOperationException(
                        $"Pond part '{name}' reaches tile {cell.x},{cell.y}, off flat land at one level. Ponds must lie on flat land at one level.");
                level = maps.LevelAt(cell.x, cell.y);
            }
            return level ?? throw new InvalidOperationException($"Pond part '{name}' has no tiles.");
        }

        /// <summary>How far the sand edge wanders, as a share of the blend between two tiles (below 0.5).</summary>
        private const float SandWobble = 0.3f;

        /// <summary>Picks the most common dry material bordering the sea (level 1), falling back to Sand.</summary>
        private static GroundMaterial DominantShoreMaterial(GroundMaterialMap materials, WorldMaps maps)
        {
            Span<int> counts = stackalloc int[GroundMaterialMap.MaterialCount];
            var found = false;
            for (var y = 0; y < maps.Height; y++)
            for (var x = 0; x < maps.Width; x++)
            {
                var idx = maps.Index(x, y);
                if (maps.Sea[idx] || maps.Levels[idx] != 1) continue;
                counts[(int)materials.MainAt(x, y)]++;
                found = true;
            }
            if (!found) return GroundMaterial.Sand;
            var best = 0;
            for (var i = 1; i < counts.Length; i++)
                if (counts[i] > counts[best]) best = i;
            return (GroundMaterial)best;
        }

        /// <summary>Gives each cell above the seabed the one or two materials its terrain weights blend.</summary>
        private static void SetGroundWeights(GroundMaterialMap materials, WorldMaps maps,
            IReadOnlyList<VulcanusImportedMap.TerrainWeights> ground, Func<string, GroundMaterial> materialOf)
        {
            var used = ground.Where(entry => entry.weights.Any(weight => weight > 0)).ToArray();
            var materialsUsed = used.Select(entry => materialOf(entry.terrainId)).ToArray();
            const int cells = GroundMaterialMap.CellsPerTile;
            for (var cy = 0; cy < materials.Height; cy++)
            for (var cx = 0; cx < materials.Width; cx++)
            {
                if (maps.LevelAt(cx / cells, cy / cells) == 0) continue;
                var index = cy * materials.Width + cx;
                int first = -1, second = -1;
                for (var i = 0; i < used.Length; i++)
                {
                    if (used[i].weights[index] == 0) continue;
                    if (first < 0) first = i;
                    else second = i;
                }
                if (first < 0) continue;
                if (second < 0) materials.Set(cx, cy, materialsUsed[first]);
                else materials.Set(cx, cy, materialsUsed[first], materialsUsed[second], used[second].weights[index]);
            }
        }

        /// <summary>
        /// Rounds the edges of the sand, which tiles give in straight runs and square corners. Each cell takes sand where
        /// the sand of the four tiles around it, blended by its distance to their centres plus a little noise, outweighs
        /// the rest, so corners round off, stair steps turn into curves and the edge wanders. A cell that loses sand takes
        /// the material of the nearest tile without it. Only cells within about a quarter tile of a sand edge change, so a
        /// tile keeps the main material gameplay reads, unless it is a lone tile of sand or of something else. Land at
        /// another level counts as the cell's own tile, so sand never climbs over a cliff onto the ground above or below.
        /// Cells blending two materials keep their blend.
        /// </summary>
        private static void RoundSandEdges(GroundMaterialMap materials, WorldMaps maps)
        {
            int width = maps.Width, height = maps.Height;
            const int cells = GroundMaterialMap.CellsPerTile;
            var tiles = new GroundMaterial[width * height];
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
                tiles[y * width + x] = materials.MainAt(x, y);
            GroundMaterial TileAt(int x, int y) => tiles[Mathf.Clamp(y, 0, height - 1) * width + Mathf.Clamp(x, 0, width - 1)];

            for (var cy = 0; cy < materials.Height; cy++)
            for (var cx = 0; cx < materials.Width; cx++)
            {
                // The four tile centres around the cell's centre, and the cell's place between them.
                float u = (cx + 0.5f) / cells - 0.5f, v = (cy + 0.5f) / cells - 0.5f;
                int x0 = Mathf.FloorToInt(u), y0 = Mathf.FloorToInt(v);
                float fx = u - x0, fy = v - y0;
                int ownX = cx / cells, ownY = cy / cells;
                var own = tiles[ownY * width + ownX];
                var corners = new[] { Corner(x0, y0), Corner(x0 + 1, y0), Corner(x0, y0 + 1), Corner(x0 + 1, y0 + 1) };
                var sandCorners = corners.Count(material => material == GroundMaterial.Sand);
                if (sandCorners is 0 or 4 || materials.BlendWeights[cy * materials.Width + cx] > 0) continue;
                float Sand(int i) => corners[i] == GroundMaterial.Sand ? 1 : 0;
                var sand = Mathf.Lerp(Mathf.Lerp(Sand(0), Sand(1), fx), Mathf.Lerp(Sand(2), Sand(3), fx), fy);
                sand += (Noise(cx, cy) - 0.5f) * 2 * SandWobble;
                if (sand > 0.5f)
                {
                    materials.Set(cx, cy, GroundMaterial.Sand);
                    continue;
                }
                // The nearest corner without sand gives the cell its material.
                var nearest = -1;
                var best = float.MaxValue;
                for (var i = 0; i < 4; i++)
                {
                    if (corners[i] == GroundMaterial.Sand) continue;
                    var distance = new Vector2(i % 2 - fx, i / 2 - fy).sqrMagnitude;
                    if (distance < best) (best, nearest) = (distance, i);
                }
                materials.Set(cx, cy, corners[nearest]);

                // A tile across a cliff counts as the cell's own; sea only blends with sea-level shore (level 1),
                // never painting sand onto raised cliffs (level >= 2).
                GroundMaterial Corner(int x, int y)
                {
                    int tx = Mathf.Clamp(x, 0, width - 1), ty = Mathf.Clamp(y, 0, height - 1);
                    int ownLevel = maps.LevelAt(ownX, ownY), otherLevel = maps.LevelAt(tx, ty);
                    var sameGround = otherLevel == ownLevel
                        || (maps.Sea[maps.Index(tx, ty)] && ownLevel == 1)
                        || (maps.Sea[maps.Index(ownX, ownY)] && otherLevel == 1);
                    return sameGround ? TileAt(x, y) : own;
                }
            }
        }

        /// <summary>Smooth value noise in [0, 1] on a lattice three cells apart.</summary>
        private static float Noise(int x, int y)
        {
            float u = x / 3f, v = y / 3f;
            int x0 = Mathf.FloorToInt(u), y0 = Mathf.FloorToInt(v);
            float fx = Smooth(u - x0), fy = Smooth(v - y0);
            return Mathf.Lerp(Mathf.Lerp(Hash(x0, y0), Hash(x0 + 1, y0), fx), Mathf.Lerp(Hash(x0, y0 + 1), Hash(x0 + 1, y0 + 1), fx), fy);

            static float Smooth(float t) => t * t * (3 - 2 * t);
            static float Hash(int hx, int hy)
            {
                unchecked
                {
                    var h = (uint)(hx * 73856093) ^ (uint)(hy * 19349663);
                    h ^= h >> 13;
                    h *= 0x5bd1e995;
                    h ^= h >> 15;
                    return (h & 0xffff) / 65535f;
                }
            }
        }
    }
}
