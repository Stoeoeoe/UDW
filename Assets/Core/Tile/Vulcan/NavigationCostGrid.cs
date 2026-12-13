using System;
using UnityEngine;

namespace Core.Tile.Vulcanus
{
    /// <summary>
    /// Baked per-cell navigation data of one map, in Unity cell coordinates (y is flipped from the Vulcanus rows):
    /// the cost of walking each cell (1..100; unauthored cells hold <see cref="DefaultCost"/>) and whether static
    /// collision blocks it, so routes can be planned without loading the map.
    /// </summary>
    [Serializable]
    public class NavigationCostGrid
    {
        public const int DefaultCost = 2;
        public const int MinCost = 1;
        public const int MaxCost = 100;

        [SerializeField] private int width;
        [SerializeField] private int height;
        [SerializeField] private byte[] costs;
        [SerializeField] private bool[] blocked;
        [SerializeField] private byte[] terrainSteps;
        [NonSerialized] private Func<Vector2Int, Vector2Int, bool> canStep;

        private static readonly Vector2Int[] Directions =
        {
            Vector2Int.right, Vector2Int.left, Vector2Int.up, Vector2Int.down,
            new(1, 1), new(1, -1), new(-1, 1), new(-1, -1),
        };

        public int Width => width;
        public int Height => height;

        public NavigationCostGrid(int gridWidth, int gridHeight, byte[] cellCosts, bool[] blockedCells,
            Func<Vector2Int, Vector2Int, bool> stepRule = null)
        {
            if (cellCosts == null || cellCosts.Length != gridWidth * gridHeight)
                throw new ArgumentException("Cost array must contain exactly width * height entries.", nameof(cellCosts));
            if (blockedCells == null || blockedCells.Length != gridWidth * gridHeight)
                throw new ArgumentException("Blocked array must contain exactly width * height entries.", nameof(blockedCells));
            width = gridWidth;
            height = gridHeight;
            costs = cellCosts;
            blocked = blockedCells;
            canStep = stepRule;
        }

        public bool Contains(Vector2Int cell) => cell.x >= 0 && cell.y >= 0 && cell.x < width && cell.y < height;

        /// <summary>Whether static collision (tiles, drawn water, map collision shapes) covers the middle of the cell.</summary>
        public bool IsBlocked(Vector2Int cell)
        {
            if (!Contains(cell))
                throw new ArgumentOutOfRangeException(nameof(cell), $"Cell {cell} is outside the {width}x{height} navigation grid.");
            return blocked[cell.y * width + cell.x];
        }

        /// <summary>
        /// Whether a character may step from a cell to a neighbouring one, both walkable. Only maps with heights limit it.
        /// </summary>
        public bool CanStep(Vector2Int from, Vector2Int to)
        {
            if (canStep != null) return canStep(from, to);
            if (terrainSteps == null || terrainSteps.Length == 0) return true;
            var direction = Array.IndexOf(Directions, to - from);
            return direction >= 0 && Contains(from) && (terrainSteps[from.y * width + from.x] & (1 << direction)) != 0;
        }

        internal void BakeTerrainSteps()
        {
            terrainSteps = new byte[costs.Length];
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
            {
                var from = new Vector2Int(x, y);
                for (var i = 0; i < Directions.Length; i++)
                {
                    var to = from + Directions[i];
                    if (Contains(to) && canStep(from, to)) terrainSteps[y * width + x] |= (byte)(1 << i);
                }
            }
            canStep = null;
        }

        public int GetCost(Vector2Int cell)
        {
            if (!Contains(cell))
                throw new ArgumentOutOfRangeException(nameof(cell), $"Cell {cell} is outside the {width}x{height} navigation grid.");
            return costs[cell.y * width + cell.x];
        }
    }
}
