using NUnit.Framework;
using UnityEngine;

namespace Core.World.Editor
{
    public class WalkableAreaTests
    {
        [Test]
        public void APocketAtACliffFootClosedOffByTreesLiesOutsideTheWalkableArea()
        {
            // Rows from the south: open ground, ground at the foot of a cliff, and two rows of plateau one level up,
            // reached by a north ramp at the west end that leads onto its top row. Trees stand on (3, 1) and (4, 0),
            // closing off the cliff foot at (4, 1).
            var maps = new WorldMaps(5, 4);
            for (var x = 0; x < 5; x++) maps.Levels[maps.Index(x, 2)] = maps.Levels[maps.Index(x, 3)] = 1;
            maps.AddNorthRamp(0, 1);
            var trees = new[] { new Vector2Int(3, 1), new Vector2Int(4, 0) };

            var walkable = WalkableArea.Find(maps, trees);

            Assert.That(walkable, Has.Member(new Vector2Int(0, 0)));
            Assert.That(walkable, Has.Member(new Vector2Int(4, 2)), "The plateau is reached up the ramp.");
            Assert.That(walkable, Has.No.Member(new Vector2Int(4, 1)), "The pocket can be dropped into but not left.");
            Assert.That(walkable, Has.No.Member(trees[0]));
            Assert.That(walkable, Has.Count.EqualTo(20 - 2 - 1));
        }
    }
}
