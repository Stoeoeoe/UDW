using System.Collections.Generic;
using System.Linq;
using NUnit.Framework;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    public class CliffTests
    {
        private const float Texel = 1f / TerrainHeightField.TexelsPerTile;

        private readonly List<Object> _created = new();

        [TearDown]
        public void TearDown()
        {
            foreach (var created in _created) Object.DestroyImmediate(created);
            _created.Clear();
        }

        /// <summary>A plateau one level up over the rows from <paramref name="fromRow"/> north, across the whole map.</summary>
        private static WorldMaps Terrace(int width, int height, int fromRow)
        {
            var maps = new WorldMaps(width, height);
            for (var y = fromRow; y < height; y++)
            for (var x = 0; x < width; x++)
                maps.Levels[maps.Index(x, y)] = 1;
            return maps;
        }

        private CliffDefinition Definition()
        {
            var definition = ScriptableObject.CreateInstance<CliffDefinition>();
            _created.Add(definition);
            return definition;
        }

        [Test]
        public void AStraightCliffIsOneOutlineAlongItsEdgeWithTheHighGroundOnTheLeft()
        {
            var maps = Terrace(6, 4, 2);
            var heights = new TerrainHeightField(maps, 1);

            var curves = CliffOutlines.Trace(heights, maps, 1);

            Assert.That(curves, Has.Count.EqualTo(1));
            var curve = curves[0];
            Assert.That(curve.Level, Is.EqualTo(1));
            Assert.That(curve.Closed, Is.False, "It runs from map edge to map edge.");
            Assert.That(curve.Points.All(point => Mathf.Abs(point.y - 32) <= 2), Is.True, "Along the plateau's south edge.");
            Assert.That(curve.Points[^1].x, Is.GreaterThan(curve.Points[0].x), "Eastwards, with the plateau to the north on the left.");
        }

        [Test]
        public void ARaisedBlockIsAClosedOutlineWithRoundedCorners()
        {
            var maps = new WorldMaps(8, 8);
            for (var y = 2; y < 6; y++)
            for (var x = 2; x < 6; x++)
                maps.Levels[maps.Index(x, y)] = 1;
            var heights = new TerrainHeightField(maps, 1);

            var curves = CliffOutlines.Trace(heights, maps, 1);

            Assert.That(curves, Has.Count.EqualTo(1));
            Assert.That(curves[0].Closed, Is.True);
            // The block spans texels 32 to 96 each way; its rounded corners keep the outline off the corner points.
            foreach (var corner in new[] { new Vector2(32, 32), new Vector2(96, 32), new Vector2(32, 96), new Vector2(96, 96) })
                Assert.That(curves[0].Points.Min(point => Vector2.Distance(point, corner)), Is.GreaterThan(1));
        }

        [Test]
        public void AWallTapersBesideARampAndNoneCrossesItsSurface()
        {
            // A terrace from row 3, reached by a north ramp over rows 1 and 2 of column 2, which cuts into it.
            var maps = Terrace(5, 5, 3);
            for (var x = 0; x < 5; x++)
                if (x != 2) maps.Levels[maps.Index(x, 2)] = maps.Levels[maps.Index(x, 1)] = 1;
            maps.AddNorthRamp(2, 1);
            var heights = new TerrainHeightField(maps, 1);

            var curves = CliffOutlines.Trace(heights, maps, 1);
            var mesh = CliffMeshBuilder.Build(curves, heights, Definition());
            _created.Add(mesh);

            var points = curves.SelectMany(curve => curve.Points).ToArray();
            // Inside the ramp, away from its sides, no outline runs.
            Assert.That(points.Any(point => point.x > 2 * 16 + 4 && point.x < 3 * 16 - 4 && point.y > 16 + 4 && point.y < 3 * 16 - 4),
                Is.False);
            // Beside it, its side walls stand lower than a full level somewhere: they taper with the ramp.
            var uvs = new List<Vector3>();
            mesh.GetUVs(0, uvs);
            Assert.That(uvs.Any(uv => Mathf.Approximately(uv.z, 2)), Is.True, "Tapering walls take the side rock.");
        }

        [Test]
        public void WallsShowFacingSouthAndLeanOutFacingEastOrWestButNotFacingNorth()
        {
            // A raised block: walls face every way.
            var maps = new WorldMaps(8, 8);
            for (var y = 2; y < 6; y++)
            for (var x = 2; x < 6; x++)
                maps.Levels[maps.Index(x, y)] = 1;
            var heights = new TerrainHeightField(maps, 1);
            var definition = Definition();
            var curves = CliffOutlines.Trace(heights, maps, 1);

            var mesh = CliffMeshBuilder.Build(curves, heights, definition);
            _created.Add(mesh);

            var normals = mesh.normals;
            var uvs = new List<Vector3>();
            mesh.GetUVs(0, uvs);
            var walls = Enumerable.Range(0, normals.Length).Where(i => !Mathf.Approximately(uvs[i].z, 1)).Select(i => normals[i]).ToArray();
            Assert.That(walls.Any(normal => normal.y < -0.9f), Is.True, "Walls facing south.");
            Assert.That(walls.Any(normal => normal.x > 0.5f) && walls.Any(normal => normal.x < -0.5f), Is.True, "Walls facing east and west.");
            Assert.That(walls.Any(normal => normal.y > 0.5f && Mathf.Abs(normal.x) < 0.5f), Is.False, "No walls facing north.");

        }

        [Test]
        public void AWallFacingEastStandsOutByTheLeanAtItsFoot()
        {
            // A plateau over the west half: its east edge runs straight north at x = 4.
            var maps = new WorldMaps(8, 4);
            for (var y = 0; y < 4; y++)
            for (var x = 0; x < 4; x++)
                maps.Levels[maps.Index(x, y)] = 1;
            var heights = new TerrainHeightField(maps, 1);
            var definition = Definition();
            var curve = CliffOutlines.Trace(heights, maps, 1).Single();

            var feet = CliffMeshBuilder.Feet(curve, definition);

            // The edge wobbles a little, so the foot stands out by the lean, eastwards.
            for (var i = 0; i < feet.Length; i++)
            {
                var lean = feet[i] - curve.Points[i] * Texel;
                Assert.That(lean.magnitude, Is.EqualTo(definition.leanTexels * Texel).Within(0.01f));
                Assert.That(lean.x, Is.GreaterThan(0.9f * lean.magnitude));
            }
        }

        [Test]
        public void TheGroundUnderALeaningWallCountsAsTheCliffTopForMovement()
        {
            var maps = new WorldMaps(8, 4);
            for (var y = 0; y < 4; y++)
            for (var x = 0; x < 4; x++)
                maps.Levels[maps.Index(x, y)] = 1;
            var heights = new TerrainHeightField(maps, 1);
            var definition = Definition();

            var aprons = CliffMeshBuilder.Aprons(CliffOutlines.Trace(heights, maps, 1), heights, definition);
            var ground = new TerrainGround(heights, maps.Ladders, aprons);

            // The plateau's east edge is at x = 4; its wall leans six texels out onto the lower ground.
            Assert.That(ground.GroundHeight(new Vector2(4 + 3 * Texel, 2)), Is.EqualTo(1), "Under the wall.");
            Assert.That(ground.GroundHeight(new Vector2(4 + 9 * Texel, 2)), Is.EqualTo(0), "Past its foot.");
        }

        [Test]
        public void CollisionIsALedgeAlongOneLevelDropsASolidWallAlongTallerOnesAndOpenAtALadder()
        {
            // A plateau one level up across the north half, with a ladder up its face at x = 2, and a block two levels
            // above it in the north-east corner.
            var maps = Terrace(6, 5, 2);
            maps.Levels[maps.Index(5, 4)] = 3;
            maps.Ladders.Add(new Vector2Int(2, 1));
            var heights = new TerrainHeightField(maps, 1);
            var root = new GameObject("World");
            _created.Add(root);
            var scenery = new Scenery(maps, Vector2.zero, root.transform);

            var ledges = scenery.CreateCliffCollision(CliffOutlines.Trace(heights, maps, 1), heights, Definition());

            var north = root.transform.Find("Ledges (high to the north)");
            var effector = north.GetComponent<PlatformEffector2D>();
            Assert.That(effector.useOneWay, Is.True);
            Assert.That(effector.rotationalOffset, Is.EqualTo(180), "Solid towards the low ground to the south.");
            var edges = north.GetComponents<EdgeCollider2D>();
            Assert.That(edges.All(edge => edge.usedByEffector), Is.True);
            Assert.That(ledges, Is.SupersetOf(edges));

            // Along the plateau's south edge (y = 2) the ledge runs on both sides of the ladder but not across it.
            bool Covers(IEnumerable<EdgeCollider2D> colliders, float x, float y) => colliders.Any(edge =>
                Enumerable.Range(0, edge.pointCount - 1).Any(i =>
                {
                    Vector2 a = edge.points[i], b = edge.points[i + 1];
                    return Mathf.Abs((a.y + b.y) * 0.5f - y) < 0.2f && Mathf.Min(a.x, b.x) <= x && x <= Mathf.Max(a.x, b.x);
                }));
            Assert.That(Covers(edges, 0.5f, 2), Is.True);
            Assert.That(Covers(edges, 3.5f, 2), Is.True);
            Assert.That(Covers(edges, 2.5f, 2), Is.False, "The ladder's face is open.");

            // The block's south face drops two levels onto the plateau: solid from both sides.
            var solid = root.transform.Find("Cliff collision").GetComponents<EdgeCollider2D>();
            Assert.That(Covers(solid, 5.5f, 4), Is.True);
        }
    }
}
