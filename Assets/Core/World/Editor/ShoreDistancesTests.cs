using NUnit.Framework;
using UnityEngine;

namespace Core.World.Editor
{
    public class ShoreDistancesTests
    {
        [Test]
        public void EachWaterTexelMeasuresTheStraightDistanceToTheNearestLandTexel()
        {
            // A small island with a cove: land at level 1 and 2, the seabed at 0.
            var maps = new WorldMaps(6, 5);
            foreach (var (x, y, level) in new[] { (2, 1, 1), (3, 1, 1), (2, 2, 2), (3, 2, 1), (4, 2, 1), (2, 3, 1) })
                maps.Levels[maps.Index(x, y)] = level;
            var heights = new TerrainHeightField(maps, 3);
            const float range = 20;
            var distances = ShoreDistances.Measure(heights, range);

            var land = new System.Collections.Generic.List<Vector2Int>();
            for (var y = 0; y < heights.Height; y++)
            for (var x = 0; x < heights.Width; x++)
                if (heights.Heights[y * heights.Width + x] >= 0.5f) land.Add(new Vector2Int(x, y));
            Assert.That(land, Is.Not.Empty);

            for (var y = 0; y < heights.Height; y++)
            for (var x = 0; x < heights.Width; x++)
            {
                var nearest = float.PositiveInfinity;
                foreach (var texel in land) nearest = Mathf.Min(nearest, Vector2.Distance(texel, new Vector2(x, y)));
                Assert.That(distances[y * heights.Width + x], Is.EqualTo(Mathf.Min(range, nearest)).Within(1e-4f), $"texel {x},{y}");
            }
        }

        [Test]
        public void WithoutLandAllWaterIsOpenSea()
        {
            var distances = ShoreDistances.Measure(new TerrainHeightField(new WorldMaps(2, 2), 1), 12);
            Assert.That(distances, Is.All.EqualTo(12));
        }
    }
}
