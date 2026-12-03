using System;
using System.Collections.Generic;
using UnityEngine;

namespace Core.World
{
    /// <summary>
    /// The tiles of a world a character can walk between: the largest set of unblocked tiles joined by steps that
    /// <see cref="WorldMaps.CanStep"/> allows, the same rule routes are planned by. Land outside it, such as a pocket at
    /// the foot of a cliff closed off by a tree, can only be reached by dropping or jumping and could not be left again.
    /// </summary>
    public static class WalkableArea
    {
        /// <param name="blocked">Tiles nothing stands on, such as water, trees and houses, row-major from the south-west.</param>
        public static HashSet<Vector2Int> Find(WorldMaps maps, IReadOnlyCollection<Vector2Int> blocked)
        {
            var closed = new HashSet<Vector2Int>(blocked);
            var seen = new HashSet<Vector2Int>();
            var largest = new HashSet<Vector2Int>();
            var steps = new[] { Vector2Int.right, Vector2Int.left, Vector2Int.up, Vector2Int.down };
            for (var y = 0; y < maps.Height; y++)
            for (var x = 0; x < maps.Width; x++)
            {
                var start = new Vector2Int(x, y);
                if (closed.Contains(start) || !seen.Add(start)) continue;
                var area = new HashSet<Vector2Int> { start };
                var queue = new Queue<Vector2Int>();
                queue.Enqueue(start);
                while (queue.Count > 0)
                {
                    var tile = queue.Dequeue();
                    foreach (var step in steps)
                    {
                        var next = tile + step;
                        if (next.x < 0 || next.y < 0 || next.x >= maps.Width || next.y >= maps.Height) continue;
                        if (closed.Contains(next) || area.Contains(next)) continue;
                        // The step rule is the same both ways, up and down ramps and ladders alike.
                        if (!maps.CanStep(tile, next)) continue;
                        area.Add(next);
                        seen.Add(next);
                        queue.Enqueue(next);
                    }
                }
                if (area.Count > largest.Count) largest = area;
            }

            if (largest.Count == 0) throw new InvalidOperationException("The world has no tile to walk on.");
            return largest;
        }
    }
}
