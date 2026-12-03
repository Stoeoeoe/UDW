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
                if (heights.Heights[y * heights.Width + x] >= Scenery.SeaLevel) land.Add(new Vector2Int(x, y));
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
        public void TheSeabedRisesIntoAShelfUnderTheWaterBesideTheShore()
        {
            // Land on the west half of a strip, the seabed on its east half.
            var maps = new WorldMaps(4, 1);
            maps.Levels[0] = maps.Levels[1] = 1;
            var heights = new TerrainHeightField(maps, 1);
            const float top = 14f / 16;
            heights.RaiseShelf(ShoreDistances.Measure(heights, 32), 12, top);
            float At(int x) => heights.Heights[8 * heights.Width + x];
            Assert.That(At(0), Is.EqualTo(1), "Land keeps its height.");
            // The shore lies near the tile border, where the smoothed outline puts it.
            var shore = 0;
            while (At(shore) >= Scenery.SeaLevel) shore++;
            Assert.That(shore, Is.InRange(28, 36));
            Assert.That(At(shore), Is.EqualTo(top * (1 - 1f / 12)).Within(1e-5f), "The first water texel stands just under the top.");
            Assert.That(At(shore + 5), Is.LessThan(At(shore)), "The shelf slopes down away from the land.");
            Assert.That(At(shore + 12), Is.Zero, "Past the reach the seabed is unchanged.");
            Assert.That(ShoreDistances.Measure(heights, 32)[8 * heights.Width + shore], Is.EqualTo(1), "The shelf still counts as water.");
        }

        [Test]
        public void WithoutLandAllWaterIsOpenSea()
        {
            var distances = ShoreDistances.Measure(new TerrainHeightField(new WorldMaps(2, 2), 1), 12);
            Assert.That(distances, Is.All.EqualTo(12));
        }
    }
}
