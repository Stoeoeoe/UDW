using System.Linq;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    public class LedgeTests
    {
        [Test]
        public void AOneLevelCliffIsSolidFromBelowExceptAtItsLadder()
        {
            // A plateau one level up across the north half, with a ladder up its face at x = 2, and a block two levels
            // up in the north-east corner.
            var maps = new WorldMaps(5, 4);
            for (var x = 0; x < 5; x++) maps.Levels[maps.Index(x, 2)] = maps.Levels[maps.Index(x, 3)] = 1;
            maps.Levels[maps.Index(4, 3)] = 3;
            maps.Ladders.Add(new Vector2Int(2, 1));
            var root = new GameObject("World");
            try
            {
                var ledges = new Scenery(maps, Vector2.zero, root.transform).CreateLedges(new TerrainHeightField(maps, 1));

                var north = root.transform.Find("Ledges (high to the north)");
                var effector = north.GetComponent<PlatformEffector2D>();
                Assert.That(effector.useOneWay, Is.True);
                Assert.That(effector.rotationalOffset, Is.EqualTo(180), "Solid towards the low ground to the south.");
                var edges = north.GetComponents<EdgeCollider2D>();
                Assert.That(edges, Is.Not.Empty);
                Assert.That(edges.All(edge => edge.usedByEffector), Is.True);
                Assert.That(ledges, Is.EquivalentTo(root.GetComponentsInChildren<EdgeCollider2D>()));

                // Along the plateau's south edge (y = 2) the ledge runs both sides of the ladder but not across it.
                bool Covers(float x) => edges.Any(edge => Enumerable.Range(0, edge.pointCount - 1).Any(i =>
                {
                    Vector2 a = edge.points[i], b = edge.points[i + 1];
                    return Mathf.Approximately(a.y, 2) && Mathf.Approximately(b.y, 2) && Mathf.Min(a.x, b.x) <= x && x <= Mathf.Max(a.x, b.x);
                }));
                Assert.That(Covers(0.5f), Is.True);
                Assert.That(Covers(3.5f), Is.True);
                Assert.That(Covers(2.5f), Is.False, "The ladder's face is open.");
            }
            finally
            {
                Object.DestroyImmediate(root);
            }
        }
    }
}
