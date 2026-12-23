using System;
using System.Collections.Generic;
using Core.Tile.Vulcanus;
using UnityEngine;

namespace Core.World
{
    /// <summary>Ground cover of one tile. Ad-hoc for the generation proof of concept.</summary>
    public enum WorldGround : byte
    {
        Grass,
        Dirt,
    }

    /// <summary>
    /// The shape of a tile's top, rising from its level on its low side. Ramps rising east or west climb one level in one
    /// tile, which the projection shears into one-texel diagonal steps. A ramp rising north climbs one level over two
    /// tiles, a lower and an upper half, so it stands out on screen as a band one and a half tiles tall per tile. Ramps
    /// rising south would face away from the camera.
    /// </summary>
    public enum TileSlope : byte
    {
        Flat,
        RisesNorthLower,
        RisesNorthUpper,
        RisesEast,
        RisesWest,
    }

    /// <summary>The 2D maps a generated world is built from, one value per tile, row-major from the south-west corner.</summary>
    public sealed class WorldMaps : IGroundHeight
    {
        public int Width { get; }
        public int Height { get; }

        /// <summary>Terrain height in whole levels. One level is one tile (16 px) of cliff.</summary>
        public int[] Levels { get; }

        public WorldGround[] Ground { get; }

        /// <summary>The shape of each tile's top; <see cref="Levels"/> is its height on the low side.</summary>
        public TileSlope[] Slopes { get; }

        /// <summary>Ladders, each given by the tile at its foot, south of a straight cliff one level high.</summary>
        public List<Vector2Int> Ladders { get; } = new();

        /// <summary>
        /// Tiles of sea; <see cref="Levels"/> holds their seabed. Cliff marks treat them as level 1, the height of a
        /// beach, so a beach meets the water without an edge while a taller shore cliff keeps its marks.
        /// </summary>
        public bool[] Sea { get; }

        public IReadOnlyList<float> Moisture { get; }

        /// <summary>Routes use the terrain's step rules and avoid occupied tiles such as trees, houses and water.</summary>
        /// <param name="cutTiles">Tiles a cliff line runs through: routes avoid them, except on the way up a ramp or ladder.</param>
        internal NavigationCostGrid CreateNavigationGrid(IEnumerable<Vector2Int> blockedTiles,
            IEnumerable<Vector2Int> cutTiles = null)
        {
            var costs = new byte[Width * Height];
            Array.Fill(costs, (byte)NavigationCostGrid.DefaultCost);
            var blocked = new bool[costs.Length];
            foreach (var tile in blockedTiles) blocked[Index(tile.x, tile.y)] = true;
            var cliffs = new HashSet<Vector2Int>(cutTiles ?? Array.Empty<Vector2Int>());
            cliffs.ExceptWith(WaysUp());
            foreach (var tile in cliffs) blocked[Index(tile.x, tile.y)] = true;
            // A loaded map's routes ask only about steps, so the step rule keeps off cliffs too, corners included.
            return new NavigationCostGrid(Width, Height, costs, blocked, (from, to) =>
                !cliffs.Contains(to)
                && (from.x == to.x || from.y == to.y
                    || !cliffs.Contains(new Vector2Int(to.x, from.y)) && !cliffs.Contains(new Vector2Int(from.x, to.y)))
                && CanStep(from, to));
        }

        // Ladders with the tile above, and ramps with the tile they are entered or left by.
        private IEnumerable<Vector2Int> WaysUp()
        {
            foreach (var ladder in Ladders)
            {
                yield return ladder;
                yield return ladder + Vector2Int.up;
            }

            for (var y = 0; y < Height; y++)
            for (var x = 0; x < Width; x++)
            {
                var slope = SlopeAt(x, y);
                if (slope == TileSlope.Flat) continue;
                var tile = new Vector2Int(x, y);
                yield return tile;
                if (slope == TileSlope.RisesNorthLower) yield return tile + Vector2Int.down;
                else if (slope == TileSlope.RisesNorthUpper) yield return tile + Vector2Int.up;
                else
                {
                    yield return tile + Vector2Int.left;
                    yield return tile + Vector2Int.right;
                }
            }
        }

        public WorldMaps(int width, int height, IReadOnlyList<float> moisture = null)
        {
            Moisture = moisture ?? Array.Empty<float>();
            if (width <= 0 || height <= 0) throw new ArgumentOutOfRangeException(nameof(width), "World maps need a positive size.");
            Width = width;
            Height = height;
            Levels = new int[width * height];
            Ground = new WorldGround[width * height];
            Slopes = new TileSlope[width * height];
            Sea = new bool[width * height];
        }

        public int Index(int x, int y) => y * Width + x;

        public int LevelAt(int x, int y) => Levels[Index(x, y)];

        public TileSlope SlopeAt(int x, int y) => Slopes[Index(x, y)];

        /// <summary>The level of the tile at the position; outside the maps, level 0.</summary>
        public float GroundHeight(Vector2 mapPosition)
        {
            var tile = Vector2Int.FloorToInt(mapPosition);
            return tile.x >= 0 && tile.y >= 0 && tile.x < Width && tile.y < Height ? LevelAt(tile.x, tile.y) : 0;
        }

        /// <summary>
        /// Whether a character may walk from a tile to a neighbouring one without jumping or dropping: straight up or
        /// down a ladder, or onto a tile whose top meets its own at the same height all along their shared edge. A
        /// diagonal step needs that between all four tiles around the corner, so it never takes a ladder.
        /// </summary>
        public bool CanStep(Vector2Int from, Vector2Int to)
        {
            var step = to - from;
            if (step.x != 0 && step.y != 0)
            {
                var east = new Vector2Int(to.x, from.y);
                var north = new Vector2Int(from.x, to.y);
                return TopsMeet(from, east) && TopsMeet(east, to) && TopsMeet(from, north) && TopsMeet(north, to);
            }
            if (step.x == 0 && Ladders.Contains(step.y > 0 ? from : to)) return true;
            return TopsMeet(from, to);
        }

        // Whether two side-by-side tiles have the same height at both ends of their shared edge.
        private bool TopsMeet(Vector2Int a, Vector2Int b)
        {
            var step = b - a;
            // The ends of the shared edge in a's local coordinates; in b's they lie one step back.
            var start = new Vector2(step.x > 0 ? 1 : 0, step.y > 0 ? 1 : 0);
            var end = start + (step.x != 0 ? Vector2.up : Vector2.right);
            return Mathf.Approximately(HeightAt(a.x, a.y, start), HeightAt(b.x, b.y, start - step))
                && Mathf.Approximately(HeightAt(a.x, a.y, end), HeightAt(b.x, b.y, end - step));
        }

        /// <summary>
        /// Makes a north ramp from a lower tile at the given level up into the ground one level higher behind it: the
        /// lower tile and the tile above it become the ramp's lower and upper half.
        /// </summary>
        public void AddNorthRamp(int x, int lowerY)
        {
            var level = LevelAt(x, lowerY);
            Slopes[Index(x, lowerY)] = TileSlope.RisesNorthLower;
            Slopes[Index(x, lowerY + 1)] = TileSlope.RisesNorthUpper;
            Levels[Index(x, lowerY + 1)] = level;
        }

        /// <summary>Height of a tile's top at a point inside it, given in tiles from its south-west corner (0 to 1).</summary>
        public float HeightAt(int x, int y, Vector2 local)
        {
            var level = LevelAt(x, y);
            return SlopeAt(x, y) switch
            {
                TileSlope.Flat => level,
                TileSlope.RisesNorthLower => level + local.y * 0.5f,
                TileSlope.RisesNorthUpper => level + 0.5f + local.y * 0.5f,
                TileSlope.RisesEast => level + local.x,
                TileSlope.RisesWest => level + 1 - local.x,
                var slope => throw new InvalidOperationException($"Unknown tile slope {slope}."),
            };
        }
    }
}
