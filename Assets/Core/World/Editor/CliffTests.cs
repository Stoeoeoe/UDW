using System.Collections.Generic;
using System.Linq;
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
        public void AuthoredTerraceStopsTheCapsuleBelowTheCliffLip()
        {
            const string mapPath = "Assets/Vulcan/0204project/maps/authored-terrace.vmap";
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
            Assert.That(uvs.Any(uv => uv.z == 0 && uv.y > 0 && uv.y < 16), Is.True, "A wall foot tapers beside the ramp.");
            AssertWallJoins(mesh, uvs);
        }

        [Test]
        public void EveryCompatibleRockAndGrowthVariantJoins()
        {
            var definition = AssetDatabase.LoadAssetAtPath<CliffDefinition>("Assets/Core/World/Art/RockCliff.asset");
            CheckAtlas(definition.side, rock: true);
            CheckAtlas(definition.growth, rock: false);

            void CheckAtlas(Texture2D asset, bool rock)
            {
                string path = AssetDatabase.GetAssetPath(asset);
                var importer = (TextureImporter)AssetImporter.GetAtPath(path);
                Assert.That(importer.textureCompression, Is.EqualTo(TextureImporterCompression.Uncompressed), path);
                var source = new Texture2D(2, 2, TextureFormat.RGBA32, false);
                _created.Add(source);
                Assert.That(source.LoadImage(System.IO.File.ReadAllBytes(path)), Is.True, path);
                Assert.That((asset.width, asset.height), Is.EqualTo((source.width, source.height)), path);
                int size = source.height;
                Assert.That(Mathf.IsPowerOfTwo(size) && source.width % size == 0, Is.True, path);
                if (!rock) Assert.That(size, Is.EqualTo(TerrainHeightField.TexelsPerTile), path);
                var pixels = source.GetPixels32();
                Color32 Pixel(int block, int x, int y) => pixels[y * source.width + block * size + x];

                // The shader picks one profile per shared edge. Every tile with that profile must match, for
                // every choice of its other edges and interior, including the endpoints at four-block junctions.
                int blocks = source.width / size;
                int groupSize = blocks;
                if (rock)
                {
                    Assert.That(blocks % 16, Is.Zero, path);
                    groupSize = blocks / 16;
                    Assert.That(Enumerable.Range(0, size).Any(y => !Pixel(0, 0, y).Equals(Pixel(groupSize, 0, y))),
                        Is.True, "The two west edge profiles must differ.");
                    Assert.That(Enumerable.Range(0, size).Any(x => !Pixel(0, x, 0).Equals(Pixel(4 * groupSize, x, 0))),
                        Is.True, "The two south edge profiles must differ.");
                }

                for (var a = 0; a < blocks; a++)
                for (var b = 0; b < blocks; b++)
                {
                    int groupA = a / groupSize, groupB = b / groupSize;
                    bool horizontal = ((groupA >> 1) & 1) == (groupB & 1);
                    bool vertical = rock && ((groupA >> 3) & 1) == ((groupB >> 2) & 1);
                    for (var texel = 0; texel < size; texel++)
                    {
                        if (horizontal && !Pixel(a, size - 1, texel).Equals(Pixel(b, 0, texel)))
                            Assert.Fail($"{path}: horizontal join {a} → {b}, row {texel}");
                        if (vertical && !Pixel(a, texel, size - 1).Equals(Pixel(b, texel, 0)))
                            Assert.Fail($"{path}: vertical join {a} → {b}, column {texel}");
                    }
                }
            }
        }

        [Test]
        public void AllLocalHeightCombinationsShareWallVerticesAndSamples()
        {
            // The four tiles at a contour junction can each be below, on, or above a level. Use 2×2 patches
            // for each height so the traced curves include runs, rounded corners, and stacked walls.
            var definition = Definition();
            int joins = 0;
            for (var arrangement = 0; arrangement < 81; arrangement++)
            {
                var maps = new WorldMaps(8, 8);
                int levels = arrangement;
                for (var quadrant = 0; quadrant < 4; quadrant++, levels /= 3)
                {
                    int left = 2 + quadrant % 2 * 2, bottom = 2 + quadrant / 2 * 2;
                    for (var y = bottom; y < bottom + 2; y++)
                    for (var x = left; x < left + 2; x++)
                        maps.Levels[maps.Index(x, y)] = levels % 3;
                }

                var heights = new TerrainHeightField(maps, 1);
                foreach (var curve in CliffOutlines.Trace(heights, maps, 1))
                {
                    var mesh = CliffMeshBuilder.Build(new[] { curve }, heights, definition);
                    _created.Add(mesh);
                    var uvs = new List<Vector3>();
                    mesh.GetUVs(0, uvs);
                    joins += AssertWallJoins(mesh, uvs);
                }
            }

            Assert.That(joins, Is.GreaterThan(0));
        }

        [Test]
        public void StackedSouthWallsMeetWithGrowthOnlyAtTheExposedTop()
        {
            var maps = Terrace(6, 4, 2);
            for (var y = 2; y < maps.Height; y++)
            for (var x = 0; x < maps.Width; x++)
                maps.Levels[maps.Index(x, y)] = 2;
            var heights = new TerrainHeightField(maps, 1);
            var curves = CliffOutlines.Trace(heights, maps, 1);
            var mesh = CliffMeshBuilder.Build(curves, heights, Definition());
            _created.Add(mesh);

            var vertices = mesh.vertices;
            var samples = new List<Vector2>();
            mesh.GetUVs(1, samples);
            var uvs = new List<Vector3>();
            mesh.GetUVs(0, uvs);
            var lowerTops = new HashSet<Vector3>();
            var upperFeet = new HashSet<Vector3>();
            var triangles = mesh.GetTriangles(0);
            for (var i = 0; i < triangles.Length; i += 6)
            {
                int first = triangles[i];
                if (uvs[first].z != 0) continue;
                if (vertices[first + 1].z > -1.5f)
                {
                    lowerTops.Add(vertices[first + 1]);
                    lowerTops.Add(vertices[first + 2]);
                    Assert.That(samples[first + 1].x, Is.Zero);
                    Assert.That(samples[first + 2].x, Is.Zero);
                }
                else
                {
                    upperFeet.Add(vertices[first]);
                    upperFeet.Add(vertices[first + 3]);
                    Assert.That(samples[first + 1].x, Is.GreaterThan(0));
                    Assert.That(samples[first + 2].x, Is.GreaterThan(0));
                }
            }

            Assert.That(lowerTops, Is.Not.Empty);
            Assert.That(upperFeet, Is.EquivalentTo(lowerTops));
        }

        private static int AssertWallJoins(Mesh mesh, List<Vector3> uvs)
        {
            var vertices = mesh.vertices;
            var styles = new List<Vector2>();
            mesh.GetUVs(1, styles);
            var triangles = mesh.GetTriangles(0);
            var ends = new Dictionary<Vector2, (Vector3 Top, Vector3 Foot, Vector3 FootUv, Vector2 Style)>();
            int joins = 0;
            for (var i = 0; i < triangles.Length; i += 6)
            {
                int first = triangles[i];
                if (uvs[first].z != 0) continue;
                CheckEnd(first + 1, first);
                CheckEnd(first + 2, first + 3);
            }

            return joins;

            void CheckEnd(int top, int foot)
            {
                Vector2 corner = vertices[top];
                var current = (vertices[top], vertices[foot], uvs[foot], styles[top]);
                Assert.That(styles[foot], Is.EqualTo(styles[top]));
                if (ends.TryGetValue(corner, out var previous))
                {
                    Assert.That(current, Is.EqualTo(previous), $"Wall join at {corner}");
                    joins++;
                }
                else ends.Add(corner, current);
            }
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

            var feet = CliffMeshBuilder.ResolveWall(curve, heights, definition);

            // The edge wobbles a little, so the foot stands out by the lean, eastwards.
            for (var i = 0; i < feet.Length; i++)
            {
                var lean = feet[i].Foot - feet[i].Lip;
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

    }
}
