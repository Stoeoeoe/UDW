using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using Character;
using Core.Tile;
using NUnit.Framework;
using UnityEditor;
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

        [Test]
        public void AuthoredTerraceStopsTheCapsuleBelowTheCliffLip()
        {
            const string mapPath = "Assets/Vulcan/0204project/Tests/authored-terrace.vmap";
            var mapAsset = AssetDatabase.LoadAssetAtPath<GameObject>(mapPath);
            Assert.That(mapAsset, Is.Not.Null);
            var map = Object.Instantiate(mapAsset, new Vector3(1000, 1000, 0), Quaternion.identity);
            _created.Add(map);
            var ground = map.GetComponentInChildren<MeshCollider>();
            Assert.That(ground, Is.Not.Null, "Authored Terrace must import its 3D terrain.");

            var actor = new GameObject("Terrace test character");
            _created.Add(actor);
            var shape = new GameObject("Capsule", typeof(CapsuleCollider));
            shape.transform.SetParent(actor.transform, false);
            var capsule = shape.GetComponent<CapsuleCollider>();
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>("Assets/Character/Player/TestCharacter.prefab");
            var box = prefab.GetComponent<BoxCollider2D>();
            capsule.direction = 2;
            capsule.radius = Mathf.Min(box.size.x, box.size.y) / 2;
            capsule.height = 1.5f;
            capsule.center = new Vector3(0, 0, -capsule.height / 2);
            var body = new TerrainBody3D(actor.transform, capsule, Vector2.zero, 1 << ground.gameObject.layer);

            // Straight south-facing wall away from the ramp and ladder, from the yard at level 1 up to level 2.
            var expectedEdge = (Vector2)ground.transform.position + new Vector2(38.5f, 30);
            Physics.SyncTransforms();
            Assert.That(ground.Raycast(new Ray(new Vector3(expectedEdge.x, expectedEdge.y - 1, -1.5f),
                Vector3.up), out var wall, 2), Is.True);
            Assert.That(wall.point.y, Is.EqualTo(expectedEdge.y).Within(2 * Texel));
            var edge = (Vector2)wall.point;
            body.PlaceOnGround(edge - Vector2.up * 0.45f, 1);
            const float step = 0.02f;
            var launchStep = new Vector3(0, 9 * step, -0.2f);
            body.Move(launchStep, step, followGround: false, out _);
            body.Move(launchStep, step, followGround: false, out _);

            Assert.That(-body.Position.z, Is.InRange(1.3f, 1.6f));
            Assert.That(body.Position.y, Is.LessThanOrEqualTo(edge.y - capsule.radius + 0.02f),
                "The capsule must stay south of the face while its feet are below the lip.");

            body.Move(Vector3.back * 0.9f, step, followGround: false, out _);
            body.Move(Vector3.up * 0.8f, step, followGround: false, out _);
            body.Move(Vector3.forward * 0.6f, step, followGround: false, out _);
            Assert.That(body.Position.y, Is.GreaterThan(edge.y));
            Assert.That(body.IsGrounded, Is.True);
            Assert.That(-body.Position.z, Is.EqualTo(2).Within(0.02f));
        }

        /// <summary>A capsule 0.57 wide and 1.5 tall standing or hanging with its feet at the point.</summary>
        private TerrainBody3D Body(Vector3 feet)
        {
            var actor = new GameObject("Cliff test character");
            _created.Add(actor);
            actor.transform.position = feet;
            var shape = new GameObject("Capsule", typeof(CapsuleCollider));
            shape.transform.SetParent(actor.transform, false);
            var capsule = shape.GetComponent<CapsuleCollider>();
            capsule.direction = 2;
            capsule.radius = 0.285f;
            capsule.height = 1.5f;
            capsule.center = new Vector3(0, 0, -0.75f);
            var body = new TerrainBody3D(actor.transform, capsule, Vector2.zero, 1 << LayerMask.NameToLayer("Obstacles"));
            body.PlaceOnLadder(feet);
            return body;
        }

        /// <summary>A solid block, far from anything the open scene holds, from its south-west corner up to a height.</summary>
        private void Block(float x, float y, float width, float depth, float height)
        {
            var block = new GameObject("Block", typeof(BoxCollider)) { layer = LayerMask.NameToLayer("Obstacles") };
            _created.Add(block);
            block.transform.position = new Vector3(Far + x + width / 2, Far + y + depth / 2, 2 - (height + 2) / 2);
            block.transform.localScale = new Vector3(width, depth, height + 2);
            Physics.SyncTransforms();
        }

        private const float Far = 2000;

        private static Vector3 At(float x, float y, float height) => new(Far + x, Far + y, -height);

        private static void Fall(TerrainBody3D body)
        {
            for (var i = 0; i < 60; i++) body.Move(Vector3.forward * 0.05f, 0.02f, followGround: false, out _);
        }

        [Test]
        public void ACharacterTouchingAWallInMidAirStillFalls()
        {
            Block(-5, -5, 10, 10, 0);
            Block(1, -5, 1, 10, 4);
            var body = Body(At(1 - 0.27f, 0, 2));
            Fall(body);
            Assert.That(body.IsGrounded, Is.True);
            Assert.That(-body.Position.z, Is.EqualTo(0).Within(0.02f));
        }

        [Test]
        public void ACharacterHangingOverACliffEdgeSlidesOffIt()
        {
            Block(-5, -5, 10, 10, 0);
            Block(-5, 0, 10, 5, 1);
            var body = Body(At(0, -0.1f, 1.02f));
            Fall(body);
            Assert.That(body.IsGrounded, Is.True);
            Assert.That(-body.Position.z, Is.EqualTo(0).Within(0.02f));
        }

        [Test]
        public void ACharacterSlidingAlongALeaningWallStaysOnTheGround()
        {
            Block(-5, -5, 10, 10, 0);
            var wall = new GameObject("Leaning wall", typeof(BoxCollider)) { layer = LayerMask.NameToLayer("Obstacles") };
            _created.Add(wall);
            wall.transform.position = At(1.5f, 0, 0.5f);
            wall.transform.rotation = Quaternion.Euler(0, -20, 0);
            wall.transform.localScale = new Vector3(1, 10, 4);
            Physics.SyncTransforms();
            Assert.That(Physics.Raycast(At(0, 0, 0.1f), Vector3.right, out var foot, 3), Is.True);
            Assert.That(foot.normal.z, Is.LessThan(-0.1f), "The wall must lean away from the character, its foot sticking out.");

            var body = Body(At(0, -3, 0.02f));
            body.PlaceOnGround(new Vector2(Far, Far - 3), 0);
            for (var i = 0; i < 60; i++)
            {
                body.Move(new Vector3(0.06f, 0.06f, 0), 0.02f, followGround: body.IsGrounded, out _);
                Assert.That(body.IsGrounded, Is.True, $"Step {i}");
                Assert.That(-body.Position.z, Is.EqualTo(0).Within(0.03f), $"Step {i}");
            }
            Assert.That(body.Position.y - Far, Is.GreaterThan(-1), "The character must slide along the wall.");
        }

        [Test]
        public void ACharacterPushingIntoACornerComesToRest()
        {
            Block(-5, -5, 10, 10, 0);
            foreach (var angle in new[] { 20f, -50f })
            {
                var wall = new GameObject("Wall", typeof(BoxCollider)) { layer = LayerMask.NameToLayer("Obstacles") };
                _created.Add(wall);
                wall.transform.rotation = Quaternion.Euler(0, 0, angle);
                wall.transform.position = At(0, 1, 1) + wall.transform.up * 0.5f;
                wall.transform.localScale = new Vector3(8, 1, 4);
            }

            Physics.SyncTransforms();
            var body = Body(At(0, -1, 0.02f));
            body.PlaceOnGround(new Vector2(Far, Far - 1), 0);
            for (var i = 0; i < 60; i++)
            {
                var before = body.Position;
                body.Move(new Vector3(0.05f, 0.05f, 0), 0.02f, followGround: body.IsGrounded, out _);
                if (i >= 40) Assert.That(Vector2.Distance(before, body.Position), Is.LessThan(0.01f), $"Step {i}");
            }
        }

        [Test]
        public void SteppingBackFromAWallNeverPushesTheCharacterIntoAnother()
        {
            // A slot 0.534 wide, narrower than the character, which touches both walls without being inside either.
            Block(-1.267f, -5, 1, 10, 4);
            Block(0.267f, -5, 1, 10, 4);
            var body = Body(At(0, 0, 0.02f));
            Assert.That(body.OverlappingObstacles(body.Position), Is.Empty);
            body.Move(Vector3.zero, 0.02f, followGround: false, out _);
            Assert.That(body.OverlappingObstacles(body.Position), Is.Empty);
        }

        [Test]
        public void ACharacterWedgedBetweenACliffEdgeAndAnObstacleStands()
        {
            Block(-5, -5, 10, 10, 0);
            Block(-5, 0, 10, 5, 1);
            Block(-5, -1.4f, 10, 1, 4);
            var body = Body(At(0, -0.1f, 1.1f));
            Fall(body);
            Assert.That(-body.Position.z, Is.GreaterThan(0.5f), "The gap is narrower than the character.");
            Assert.That(body.IsGrounded, Is.True);
        }

        /// <summary>
        /// Cliffs made up in code on a map of this size: every tile cut, each pixel at the level given at its centre.
        /// The caller destroys their object.
        /// </summary>
        internal static BakedCliffs Cliffs(int width, int height, Func<Vector2, int> levelAt, params BakedCliffs.Line[] lines)
        {
            const int texels = TerrainHeightField.TexelsPerTile;
            var tiles = new Vector2Int[width * height];
            var levels = new byte[tiles.Length * texels * texels];
            for (var i = 0; i < tiles.Length; i++)
            {
                tiles[i] = new Vector2Int(i % width, i / width);
                for (var y = 0; y < texels; y++)
                for (var x = 0; x < texels; x++)
                    levels[(i * texels + y) * texels + x] =
                        (byte)levelAt(tiles[i] + new Vector2(x + 0.5f, y + 0.5f) * Texel);
            }

            var cliffs = new GameObject("Test cliffs") { hideFlags = HideFlags.HideAndDontSave }.AddComponent<BakedCliffs>();
            cliffs.Configure("test:cliffs", tiles, levels, lines);
            return cliffs;
        }

        /// <summary>A line through the corners (east, north, level above, level below), with a point every quarter tile.</summary>
        internal static BakedCliffs.Line Line(params Vector4[] corners)
        {
            var points = new List<Vector4>();
            for (var i = 0; i + 1 < corners.Length; i++)
            {
                var steps = Mathf.CeilToInt(Vector2.Distance(corners[i], corners[i + 1]) / 0.25f);
                for (var step = 0; step < steps; step++)
                    points.Add(Vector4.Lerp(corners[i], corners[i + 1], (float)step / steps));
            }

            points.Add(corners[^1]);
            return new BakedCliffs.Line { points = points.ToArray() };
        }

        internal static BakedCliffs.Line LedgeLine(params Vector4[] corners)
        {
            var line = Line(corners);
            line.ledges = new bool[line.points.Length];
            for (var i = 0; i + 1 < line.ledges.Length; i++) line.ledges[i] = true;
            return line;
        }

        /// <summary>A circle of radius <paramref name="radius"/> around (4, 4), one level high.</summary>
        private static BakedCliffs.Line Circle(float radius, bool highInside)
        {
            const int segments = 72;
            var points = new Vector4[segments + 1];
            for (var i = 0; i <= segments; i++)
            {
                // Counterclockwise keeps the inside on the left, clockwise the outside.
                var angle = (highInside ? 1 : -1) * (i % segments) * 2 * Mathf.PI / segments;
                points[i] = new Vector4(4 + radius * Mathf.Cos(angle), 4 + radius * Mathf.Sin(angle), 2, 1);
            }

            return new BakedCliffs.Line { points = points };
        }

        /// <summary>Builds the collision of an 8 by 8 map, far from anything the open scene holds.</summary>
        private void Ground(WorldMaps maps, Func<Vector2, int> levelAt, params BakedCliffs.Line[] lines)
        {
            var cliffs = Cliffs(maps.Width, maps.Height, levelAt, lines);
            _created.Add(cliffs.gameObject);
            var mesh = CliffCollision.Build(new TerrainHeightField(maps, 1, cliffs), maps, cliffs.Lines);
            _created.Add(mesh);
            var ground = new GameObject("Test ground", typeof(MeshCollider)) { layer = LayerMask.NameToLayer("Obstacles") };
            _created.Add(ground);
            ground.transform.position = new Vector3(Far, Far, 0);
            ground.GetComponent<MeshCollider>().sharedMesh = mesh;
            Physics.SyncTransforms();
        }

        private void Ground(Func<Vector2, int> levelAt, params BakedCliffs.Line[] lines) =>
            Ground(new WorldMaps(8, 8), levelAt, lines);

        private TerrainBody3D Standing(float x, float y, float height)
        {
            var body = Body(At(x, y, height + 0.02f));
            body.PlaceOnGround(new Vector2(Far + x, Far + y), height);
            return body;
        }

        /// <summary>One physics step of walking; returns how far the character got.</summary>
        private static float Step(TerrainBody3D body, Vector2 velocity)
        {
            var before = (Vector2)body.Position;
            body.Move(velocity * 0.02f, 0.02f, followGround: body.IsGrounded, out _);
            return Vector2.Distance(before, body.Position);
        }

        private static Vector2 Local(TerrainBody3D body) => (Vector2)body.Position - new Vector2(Far, Far);

        private static float GroundAt(float x, float y)
        {
            Assert.That(Physics.Raycast(At(x, y, 10), Vector3.forward, out var hit, 20,
                1 << LayerMask.NameToLayer("Obstacles")), Is.True);
            return -hit.point.z;
        }

        /// <summary>Level 2 north-west of the line y = x + 1, level 1 south-east of it.</summary>
        private void DiagonalCliff() =>
            Ground(point => point.y > point.x + 1 ? 2 : 1, Line(new Vector4(0, 1, 2, 1), new Vector4(7, 8, 2, 1)));

        [Test]
        public void TheGroundAndTheWallEndOnTheLine()
        {
            DiagonalCliff();
            foreach (var x in new[] { 1.3f, 2.71f, 4.05f })
            {
                Assert.That(GroundAt(x, x + 1.02f), Is.EqualTo(2).Within(0.001f));
                Assert.That(GroundAt(x, x + 0.98f), Is.EqualTo(1).Within(0.001f));
                Assert.That(Physics.Raycast(At(x, x, 1.5f), Vector3.up, out var wall, 3), Is.True);
                Assert.That(wall.point.y - Far, Is.EqualTo(x + 1).Within(0.001f));
            }
        }

        [Test]
        public void WalkingIntoADiagonalCliffSlidesAlongItWithoutStopping()
        {
            DiagonalCliff();
            var body = Standing(3, 1.5f, 1);
            for (var i = 0; i < 45; i++)
            {
                var moved = Step(body, Vector2.up * 5);
                Assert.That(moved, Is.GreaterThan(0.05f), $"Step {i} at {Local(body)}");
                Assert.That(body.IsGrounded, Is.True, $"Step {i}");
                Assert.That((Local(body).x + 1 - Local(body).y) / Mathf.Sqrt(2), Is.GreaterThan(0.26f), $"Step {i}");
            }
        }

        [Test]
        public void SlidingAlongAHollowCurveDoesNotSnag()
        {
            // A round hollow: level 1 inside, level 2 around it.
            Ground(point => Vector2.Distance(point, new Vector2(4, 4)) > 3 ? 2 : 1, Circle(3, highInside: false));
            var body = Standing(4, 1.5f, 1);
            for (var i = 0; i < 80 && Local(body).y < 2.6f; i++)
                Assert.That(Step(body, Vector2.right * 5), Is.GreaterThan(0.04f), $"Step {i} at {Local(body)}");
            Assert.That(Local(body).y, Is.GreaterThanOrEqualTo(2.6f));
            Assert.That(Vector2.Distance(Local(body), new Vector2(4, 4)), Is.LessThan(2.74f));
        }

        [Test]
        public void SlidingAroundARoundCliffDoesNotSnag()
        {
            Ground(point => Vector2.Distance(point, new Vector2(4, 4)) < 2 ? 2 : 1, Circle(2, highInside: true));
            var body = Standing(5, 1, 1);
            for (var i = 0; i < 80 && Local(body).y < 4; i++)
                Assert.That(Step(body, Vector2.up * 5), Is.GreaterThan(0.03f), $"Step {i} at {Local(body)}");
            Assert.That(Local(body).y, Is.GreaterThanOrEqualTo(4));
        }

        [Test]
        public void ATwoLevelCliffStopsTheCharacterEvenInTheAir()
        {
            Ground(point => point.y > 4 ? 3 : 1, Line(new Vector4(0, 4, 3, 1), new Vector4(8, 4, 3, 1)));
            var body = Standing(4, 3, 1);
            for (var i = 0; i < 10; i++) body.Move(new Vector3(0, 0.1f, -0.15f), 0.02f, followGround: false, out _);
            for (var i = 0; i < 10; i++) body.Move(new Vector3(0, 0.1f, 0), 0.02f, followGround: false, out _);
            Assert.That(-body.Position.z, Is.InRange(2.4f, 2.6f));
            Assert.That(Local(body).y, Is.LessThan(4 - 0.26f));
        }

        [Test]
        public void GroundOnACutTileAwayFromTheLineDoesNotBlock([Values(1, 2)] int level)
        {
            DiagonalCliff();
            // Parallel to the line, 0.42 tiles from it, through tiles the line runs through.
            var side = level == 1 ? -0.6f : 0.6f;
            var body = Standing(2, 3 + side, level);
            var direction = new Vector2(1, 1).normalized;
            for (var i = 0; i < 30; i++)
            {
                Assert.That(Step(body, direction * 5), Is.EqualTo(0.1f).Within(0.001f), $"Step {i} at {Local(body)}");
                Assert.That(-body.Position.z, Is.EqualTo(level).Within(0.02f), $"Step {i}");
            }
        }

        [Test]
        public void ARampsMouthIsOpenAndItsSidesAreWalls()
        {
            var maps = new WorldMaps(8, 8);
            for (var i = 0; i < maps.Levels.Length; i++) maps.Levels[i] = i / maps.Width >= 4 ? 2 : 1;
            maps.AddNorthRamp(3, 2);
            Ground(maps, point => point.y > 4 ? 2 : 1,
                Line(new Vector4(0, 4, 2, 1), new Vector4(3, 4, 2, 1)),
                Line(new Vector4(3, 4, 2, 1), new Vector4(3, 2, 1, 1)),
                Line(new Vector4(4, 2, 1, 1), new Vector4(4, 4, 2, 1)),
                Line(new Vector4(4, 4, 2, 1), new Vector4(8, 4, 2, 1)));

            var up = Standing(3.5f, 1, 1);
            for (var i = 0; i < 40; i++) Step(up, Vector2.up * 5);
            Assert.That(Local(up).y, Is.GreaterThan(4.5f), "The ramp's mouth is open.");
            Assert.That(-up.Position.z, Is.EqualTo(2).Within(0.02f));

            var beside = Standing(2, 3.5f, 1);
            for (var i = 0; i < 20; i++) Step(beside, Vector2.right * 5);
            Assert.That(Local(beside).x, Is.LessThan(3 - 0.26f), "The ramp's side is a wall.");

            var off = Standing(3.5f, 3.5f, 1.75f);
            for (var i = 0; i < 20; i++) off.Move(new Vector3(-0.08f, 0, 0.08f), 0.02f, followGround: false, out _);
            Assert.That(Local(off).x, Is.LessThan(3), "The ramp's side is no wall from above.");
            Assert.That(-off.Position.z, Is.EqualTo(1).Within(0.02f));
        }

        [Test]
        public void PullingUpMarkedTwoTileLedgeWorksFromAnyCliffSide([Values("South", "West", "East", "North", "Diagonal")] string side)
        {
            var (start, dir) = side switch
            {
                "South" => (new Vector2(4f, 0.8f), Vector2.up),
                "West" => (new Vector2(0.8f, 4f), Vector2.right),
                "East" => (new Vector2(7.2f, 4f), Vector2.left),
                "North" => (new Vector2(4f, 7.2f), Vector2.down),
                _ => (new Vector2(2.2f, 2.2f), new Vector2(1, 1).normalized),
            };
            var result = SimulateCliffJump(cliffHeight: 2, markedLedge: true, start, dir, diagonal: side == "Diagonal");
            Assert.That(result.landedMove, Is.EqualTo(AirMove.PullUp), $"Expected PullUp on {side} wall.");
            Assert.That(result.height, Is.EqualTo(2f).Within(0.05f), $"Expected top of {side} cliff.");
            Assert.That(result.overlaps, Is.EqualTo(0), $"Expected clear landing on {side} cliff.");
        }

        [Test]
        public void UnmarkedTwoTileCliffCannotBePulledUp()
        {
            var result = SimulateCliffJump(cliffHeight: 2, markedLedge: false, new Vector2(4f, 0.8f), Vector2.up);
            Assert.That(result.landedMove, Is.Not.EqualTo(AirMove.PullUp));
            Assert.That(result.height, Is.EqualTo(0f).Within(0.05f));
        }

        [Test]
        public void ThreeTileCliffWithPullUpLedgeRemainsOutOfReach()
        {
            var result = SimulateCliffJump(cliffHeight: 3, markedLedge: true, new Vector2(4f, 0.8f), Vector2.up);
            Assert.That(result.landedMove, Is.Not.EqualTo(AirMove.PullUp));
            Assert.That(result.height, Is.EqualTo(0f).Within(0.05f));
        }

        [Test]
        public void BlockedTopPreventsPullingUpTwoTileLedge()
        {
            var result = SimulateCliffJump(cliffHeight: 2, markedLedge: true, new Vector2(4f, 0.8f), Vector2.up,
                obstacleOnTop: true);
            Assert.That(result.landedMove, Is.Not.EqualTo(AirMove.PullUp));
            Assert.That(result.height, Is.EqualTo(0f).Within(0.05f));
        }

        private (float height, AirMove? landedMove, int overlaps) SimulateCliffJump(int cliffHeight, bool markedLedge,
            Vector2 startMap, Vector2 direction, bool obstacleOnTop = false, bool diagonal = false)
        {
            const BindingFlags any = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
            int LevelAt(Vector2 p) => diagonal
                ? (p.x >= 2 && p.x < 6 && p.y >= 2 && p.y < 6 && p.x + p.y >= 6 ? cliffHeight : 0)
                : (p.x >= 2 && p.x < 6 && p.y >= 2 && p.y < 6 ? cliffHeight : 0);

            BakedCliffs.Line Segment(params Vector4[] corners) => markedLedge ? LedgeLine(corners) : Line(corners);
            var maps = new WorldMaps(8, 8);
            for (var y = 0; y < 8; y++)
            for (var x = 0; x < 8; x++)
                maps.Levels[maps.Index(x, y)] = LevelAt(new Vector2(x + 0.5f, y + 0.5f));

            var lines = diagonal
                ? new[]
                {
                    Line(new Vector4(2, 6, cliffHeight, 0), new Vector4(2, 4, cliffHeight, 0)),
                    Segment(new Vector4(2, 4, cliffHeight, 0), new Vector4(4, 2, cliffHeight, 0)),
                    Line(new Vector4(4, 2, cliffHeight, 0), new Vector4(6, 2, cliffHeight, 0),
                        new Vector4(6, 6, cliffHeight, 0), new Vector4(2, 6, cliffHeight, 0)),
                }
                : new[]
                {
                    Segment(new Vector4(2, 6, cliffHeight, 0), new Vector4(2, 2, cliffHeight, 0),
                        new Vector4(6, 2, cliffHeight, 0), new Vector4(6, 6, cliffHeight, 0),
                        new Vector4(2, 6, cliffHeight, 0)),
                };

            var cliffs = Cliffs(8, 8, LevelAt, lines);
            _created.Add(cliffs.gameObject);
            var heights = new TerrainHeightField(maps, 1, cliffs);
            var mesh = CliffCollision.Build(heights, maps, cliffs.Lines);
            _created.Add(mesh);
            var groundObj = new GameObject("Ledge test ground", typeof(MeshCollider)) { layer = LayerMask.NameToLayer("Obstacles") };
            _created.Add(groundObj);
            groundObj.transform.position = new Vector3(Far, Far, 0) + (Vector3)MapManager.TileVisualOffset;
            var meshCollider = groundObj.GetComponent<MeshCollider>();
            meshCollider.sharedMesh = mesh;

            if (obstacleOnTop)
            {
                var blocker = new GameObject("Top blocker", typeof(BoxCollider)) { layer = LayerMask.NameToLayer("Obstacles") };
                _created.Add(blocker);
                blocker.transform.position = new Vector3(Far + 4f, Far + 2.3f, -cliffHeight - 0.5f)
                    + (Vector3)MapManager.TileVisualOffset;
                blocker.transform.localScale = new Vector3(1.5f, 0.8f, 2f);
            }
            Physics.SyncTransforms();

            var worldLines = cliffs.Lines.Select(line => new BakedCliffs.Line
            {
                ramp = line.ramp,
                points = line.points.Select(p => p + new Vector4(Far, Far, 0, 0)).ToArray(),
                normals = line.normals,
                ledges = line.ledges,
            }).ToArray();

            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>("Assets/Character/Player/TestCharacter.prefab");
            var player = (GameObject)PrefabUtility.InstantiatePrefab(prefab);
            _created.Add(player);
            player.transform.position = new Vector3(Far + 4f, Far + 1.5f, 0);
            var character = player.GetComponent<GameCharacter>();
            var controller = player.GetComponent<Controller2D>();
            typeof(Controller2D).GetMethod("Awake", any)!.Invoke(controller, null);
            typeof(GameCharacter).GetProperty(nameof(GameCharacter.Controller), any)!.SetValue(character, controller);
            typeof(GameCharacter).GetProperty(nameof(GameCharacter.Orientation), any)!
                .SetValue(character, player.GetComponent<Orientation2D>());
            var movement = player.AddComponent<TerrainMovement>();
            var material = new Material(Shader.Find("Sprites/Default"));
            var shadowSprite = Sprite.Create(Texture2D.whiteTexture, new Rect(0, 0, 1, 1), Vector2.one * 0.5f);
            _created.Add(material);
            _created.Add(shadowSprite);
            var ground = new TerrainGround(heights, maps.Ladders, worldLines);
            movement.Bind(ground, material, new[] { shadowSprite }, material, meshCollider);
            player.transform.position += (Vector3)(startMap + new Vector2(Far, Far) + MapManager.TileVisualOffset
                - movement.GroundPoint);
            movement.RefreshPhysicalSupport();

            AirMove? landed = null;
            movement.Landed += move => landed = move;
            var body = (TerrainBody3D)typeof(TerrainMovement).GetField("_physicalBody", any)!.GetValue(movement);
            var fixedUpdate = (Action)Delegate.CreateDelegate(typeof(Action), controller,
                typeof(Controller2D).GetMethod("FixedUpdate", any)!);
            var jump = (Func<bool>)Delegate.CreateDelegate(typeof(Func<bool>), movement,
                typeof(TerrainMovement).GetMethod("BeginPhysicalJump", any)!);

            for (var i = 0; i < 15; i++)
            {
                if (!controller.IsMovementOwned) controller.SetMovementInput(direction, 4f);
                fixedUpdate();
            }
            Assert.That(jump(), Is.True, "Jump should start against the cliff wall.");
            for (var i = 0; i < 70; i++)
            {
                if (!controller.IsMovementOwned) controller.SetMovementInput(direction, 4f);
                fixedUpdate();
                if (i > 10 && body.IsGrounded && landed != null) break;
            }
            return (-body.Position.z, landed, body.OverlappingObstacles(body.Position).Length);
        }
    }
}
