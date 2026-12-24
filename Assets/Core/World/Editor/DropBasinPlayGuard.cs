using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using Core.Tile;
using Core.Tile.Vulcanus;
using UnityEditor;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Core.World.Editor
{
    internal enum DropBasinCheckMode
    {
        Off = 0,
        Warn = 1,
        Block = 2,
    }

    /// <summary>
    /// Checks active-scene <see cref="TerrainMap"/>s before entering Play Mode for lower ground that a player can
    /// drop or jump into from spawn without being able to walk or jump back out. Controlled globally via
    /// <c>Tools &gt; World &gt; Inescapable Drop Check</c>.
    /// </summary>
    public static class DropBasinPlayGuard
    {
        private const string MenuRoot = "Tools/World/Inescapable Drop Check/";
        private const string OffMenuPath = MenuRoot + "Off";
        private const string WarnMenuPath = MenuRoot + "Warn on Play";
        private const string BlockMenuPath = MenuRoot + "Block Play";
        private const string ModePrefKey = "UrdewValley.DropBasinCheckMode";

        private static readonly Vector2Int[] Directions =
        {
            Vector2Int.right,
            Vector2Int.left,
            Vector2Int.up,
            Vector2Int.down,
        };

        internal readonly struct Basin
        {
            public readonly IReadOnlyList<Vector2Int> Tiles;
            public readonly Vector2Int Min;
            public readonly Vector2Int Max;

            public Basin(IReadOnlyList<Vector2Int> tiles, Vector2Int min, Vector2Int max)
            {
                Tiles = tiles;
                Min = min;
                Max = max;
            }
        }

        internal static DropBasinCheckMode Mode
        {
            get => Enum.IsDefined(typeof(DropBasinCheckMode), EditorPrefs.GetInt(ModePrefKey, (int)DropBasinCheckMode.Warn))
                ? (DropBasinCheckMode)EditorPrefs.GetInt(ModePrefKey, (int)DropBasinCheckMode.Warn)
                : DropBasinCheckMode.Warn;
            set => EditorPrefs.SetInt(ModePrefKey, (int)value);
        }

        [InitializeOnLoadMethod]
        private static void Initialize()
        {
            EditorApplication.playModeStateChanged += state =>
            {
                if (state != PlayModeStateChange.ExitingEditMode) return;
                if (Mode == DropBasinCheckMode.Off || TerrainMap.TestCourse != null) return;
                CheckOpenScenes(Mode);
            };
        }

        [MenuItem(OffMenuPath, priority = 1)]
        private static void SetOff() => Mode = DropBasinCheckMode.Off;

        [MenuItem(OffMenuPath, true)]
        private static bool ValidateOff()
        {
            Menu.SetChecked(OffMenuPath, Mode == DropBasinCheckMode.Off);
            return true;
        }

        [MenuItem(WarnMenuPath, priority = 2)]
        private static void SetWarn() => Mode = DropBasinCheckMode.Warn;

        [MenuItem(WarnMenuPath, true)]
        private static bool ValidateWarn()
        {
            Menu.SetChecked(WarnMenuPath, Mode == DropBasinCheckMode.Warn);
            return true;
        }

        [MenuItem(BlockMenuPath, priority = 3)]
        private static void SetBlock() => Mode = DropBasinCheckMode.Block;

        [MenuItem(BlockMenuPath, true)]
        private static bool ValidateBlock()
        {
            Menu.SetChecked(BlockMenuPath, Mode == DropBasinCheckMode.Block);
            return true;
        }

        private static void CheckOpenScenes(DropBasinCheckMode mode)
        {
            for (var i = 0; i < SceneManager.sceneCount; i++)
            {
                var scene = SceneManager.GetSceneAt(i);
                if (!scene.isLoaded) continue;
                foreach (var root in scene.GetRootGameObjects())
                foreach (var terrain in root.GetComponentsInChildren<TerrainMap>(true))
                {
                    if (!terrain.gameObject.activeInHierarchy) continue;
                    var basins = CheckTerrainMap(terrain, out var mapId);
                    if (basins.Count == 0) continue;

                    var message = FormatMessage(mapId, basins, mode);
                    if (mode == DropBasinCheckMode.Block)
                    {
                        Debug.LogError(message, terrain);
                        EditorApplication.isPlaying = false;
                        return;
                    }
                    Debug.LogWarning(message, terrain);
                }
            }
        }

        internal static IReadOnlyList<Basin> CheckTerrainMap(TerrainMap terrainMap, out string mapId)
        {
            mapId = terrainMap.name;
            var map = terrainMap.GetComponent<VulcanusImportedMap>();
            if (!map || !map.HasRelief || !terrainMap.Style) return Array.Empty<Basin>();
            mapId = map.MapId;

            var style = terrainMap.Style;
            var terrain = new MapTerrain(map, style.terrainPalette.mapTerrain, style.tree.ObjectId);
            var blocked = new HashSet<Vector2Int>(terrain.Trees);
            foreach (var water in terrain.Water) blocked.Add(water);
            foreach (var blocker in terrain.SceneryBlockers.Keys) blocked.Add(blocker);
            foreach (var placed in map.PlacedBuildings)
                foreach (var tile in new TerrainMap.StandingBuilding(map, terrain.Maps, placed).Blocked)
                    blocked.Add(tile);
            if (map.Rock)
                foreach (var tile in map.Rock.BlockedTiles())
                    blocked.Add(tile);

            Vector2Int? start = null;
            if (terrain.Landing is { } landing)
                start = landing + Vector2Int.up;
            else
            {
                var spawnAnchor = map.GetComponentsInChildren<VulcanusMapAnchor>(true)
                    .FirstOrDefault(anchor => anchor.Tags.Contains(VulcanusMapAnchor.DebugSpawnPointTag));
                if (spawnAnchor)
                    start = Vector2Int.FloorToInt((Vector2)spawnAnchor.transform.localPosition - MapManager.TileVisualOffset);
            }

            var cliffLines = map.Cliffs ? map.Cliffs.Lines : Array.Empty<BakedCliffs.Line>();
            return FindInescapableBasins(terrain.Maps, blocked, start, cliffLines);
        }

        /// <summary>
        /// Finds connected groups of tiles reachable from <paramref name="startTile"/> (or the largest walkable area) by
        /// walking, ramping, laddering, dropping down cliffs, 1-tile jumps, or brushed pull-up ledges, from which the
        /// character cannot walk, jump, or pull up back.
        /// </summary>
        internal static IReadOnlyList<Basin> FindInescapableBasins(WorldMaps maps, IReadOnlyCollection<Vector2Int> blocked,
            Vector2Int? startTile = null, IReadOnlyList<BakedCliffs.Line> cliffLines = null)
        {
            int width = maps.Width, height = maps.Height;
            var closed = new bool[width * height];
            for (var i = 0; i < closed.Length; i++)
                if (maps.Sea[i]) closed[i] = true;
            foreach (var tile in blocked)
                if (InBounds(tile)) closed[maps.Index(tile.x, tile.y)] = true;

            var seeds = new List<Vector2Int>();
            if (startTile is { } spawn && InBounds(spawn) && !closed[maps.Index(spawn.x, spawn.y)])
                seeds.Add(spawn);
            else
            {
                try { seeds.AddRange(WalkableArea.Find(maps, blocked)); }
                catch (InvalidOperationException) { return Array.Empty<Basin>(); }
            }

            // Pass 1: forward reachability from spawn/walkable ground.
            var reachable = new bool[width * height];
            var queue = new Queue<Vector2Int>();
            foreach (var seed in seeds)
            {
                int index = maps.Index(seed.x, seed.y);
                if (reachable[index]) continue;
                reachable[index] = true;
                queue.Enqueue(seed);
            }
            while (queue.Count > 0)
            {
                var current = queue.Dequeue();
                foreach (var dir in Directions)
                {
                    var next = current + dir;
                    if (!InBounds(next)) continue;
                    int nextIndex = maps.Index(next.x, next.y);
                    if (closed[nextIndex] || reachable[nextIndex]) continue;
                    if (!CanTraverse(current, next)) continue;
                    reachable[nextIndex] = true;
                    queue.Enqueue(next);
                }
            }

            // Pass 2: reverse reachability back to spawn/walkable ground.
            var canReturn = new bool[width * height];
            foreach (var seed in seeds)
            {
                int index = maps.Index(seed.x, seed.y);
                if (canReturn[index]) continue;
                canReturn[index] = true;
                queue.Enqueue(seed);
            }
            while (queue.Count > 0)
            {
                var target = queue.Dequeue();
                foreach (var dir in Directions)
                {
                    var candidate = target + dir;
                    if (!InBounds(candidate)) continue;
                    int candidateIndex = maps.Index(candidate.x, candidate.y);
                    if (!reachable[candidateIndex] || canReturn[candidateIndex]) continue;
                    if (!CanTraverse(candidate, target)) continue;
                    canReturn[candidateIndex] = true;
                    queue.Enqueue(candidate);
                }
            }

            // Group trapped tiles into 4-connected basins for readable diagnostics.
            var grouped = new bool[width * height];
            var basins = new List<Basin>();
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                int startIndex = maps.Index(x, y);
                if (!reachable[startIndex] || canReturn[startIndex] || grouped[startIndex]) continue;
                var tiles = new List<Vector2Int>();
                var min = new Vector2Int(x, y);
                var max = new Vector2Int(x, y);
                grouped[startIndex] = true;
                queue.Enqueue(new Vector2Int(x, y));
                while (queue.Count > 0)
                {
                    var tile = queue.Dequeue();
                    tiles.Add(tile);
                    min = Vector2Int.Min(min, tile);
                    max = Vector2Int.Max(max, tile);
                    foreach (var dir in Directions)
                    {
                        var next = tile + dir;
                        if (!InBounds(next)) continue;
                        int nextIndex = maps.Index(next.x, next.y);
                        if (!reachable[nextIndex] || canReturn[nextIndex] || grouped[nextIndex]) continue;
                        grouped[nextIndex] = true;
                        queue.Enqueue(next);
                    }
                }
                basins.Add(new Basin(tiles, min, max));
            }
            return basins;

            bool InBounds(Vector2Int tile) => tile.x >= 0 && tile.y >= 0 && tile.x < width && tile.y < height;

            bool CanTraverse(Vector2Int from, Vector2Int to)
            {
                if (maps.CanStep(from, to)) return true;
                var fromSlope = maps.SlopeAt(from.x, from.y);
                var toSlope = maps.SlopeAt(to.x, to.y);
                int fromTop = maps.LevelAt(from.x, from.y) + (fromSlope == TileSlope.Flat ? 0 : 1);
                if (toSlope == TileSlope.Flat)
                {
                    int rise = maps.LevelAt(to.x, to.y) - fromTop;
                    if (rise <= 1) return true;
                    return rise <= 2 && HasPullUpLedgeBetween(from, to, cliffLines);
                }
                // Ramp sides block climbing up from below, but can be dropped onto from strictly higher ground.
                return maps.LevelAt(from.x, from.y) > maps.LevelAt(to.x, to.y) + 1;
            }
        }

        private static bool HasPullUpLedgeBetween(Vector2Int from, Vector2Int to, IReadOnlyList<BakedCliffs.Line> cliffLines)
        {
            if (cliffLines == null || cliffLines.Count == 0) return false;
            var borderMid = new Vector2((from.x + to.x) * 0.5f + 0.5f, (from.y + to.y) * 0.5f + 0.5f);
            var step = (Vector2)(from - to);
            foreach (var line in cliffLines)
            {
                if (line.ramp || line.points == null || line.points.Length < 2 || line.ledges == null) continue;
                int count = Mathf.Min(line.points.Length - 1, line.ledges.Length);
                for (int i = 0; i < count; i++)
                {
                    if (!line.ledges[i]) continue;
                    var a = new Vector2(line.points[i].x, line.points[i].y);
                    var b = new Vector2(line.points[i + 1].x, line.points[i + 1].y);
                    var ab = b - a;
                    float lenSq = ab.sqrMagnitude;
                    if (lenSq < 1e-6f) continue;
                    float t = Mathf.Clamp01(Vector2.Dot(borderMid - a, ab) / lenSq);
                    var closest = a + ab * t;
                    if ((borderMid - closest).sqrMagnitude > 0.55f * 0.55f) continue;
                    var outNormal = line.normals != null && i + 1 < line.normals.Length
                        ? Vector2.Lerp(line.normals[i], line.normals[i + 1], t)
                        : new Vector2(ab.y, -ab.x);
                    if (outNormal.sqrMagnitude > 0.01f && Vector2.Dot(outNormal.normalized, step) > 0.25f)
                        return true;
                }
            }
            return false;
        }

        private static string FormatMessage(string mapId, IReadOnlyList<Basin> basins, DropBasinCheckMode mode)
        {
            int totalTiles = basins.Sum(b => b.Tiles.Count);
            var sb = new StringBuilder();
            sb.Append($"Map '{mapId}' has {basins.Count} inescapable drop basin(s) ({totalTiles} tile(s)) ");
            sb.Append("where the player can drop or jump down without a way back: ");
            for (var i = 0; i < Math.Min(basins.Count, 4); i++)
            {
                if (i > 0) sb.Append(", ");
                var b = basins[i];
                sb.Append(b.Min == b.Max ? $"{b.Min} ({b.Tiles.Count} tile)" : $"{b.Min}..{b.Max} ({b.Tiles.Count} tiles)");
            }
            if (basins.Count > 4) sb.Append($", and {basins.Count - 4} more");
            sb.Append(mode == DropBasinCheckMode.Block
                ? ". Play Mode blocked (change under Tools > World > Inescapable Drop Check)."
                : ". Change behavior under Tools > World > Inescapable Drop Check.");
            return sb.ToString();
        }
    }
}
