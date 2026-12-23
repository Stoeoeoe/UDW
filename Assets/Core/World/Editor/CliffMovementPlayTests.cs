using System.Collections;
using System.Linq;
using Character;
using Core.Common.Editor;
using Core.Inventory;
using Core.Items;
using Core.Location;
using Core.Routines;
using Core.Scripting;
using Core.Spawning;
using Core.Tile;
using Interaction.Dialogue;
using Newtonsoft.Json;
using NUnit.Framework;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;
using UnityEngine.TestTools;

namespace Core.World.Editor
{
    /// <summary>
    /// Plays the real player over a course of cliffs laid out in code, driven by
    /// key presses, walking and running, and checks that it never ends up inside a wall or a collider, never gets stuck,
    /// and only climbs where it may. The course, 48 by 22 tiles of grass:
    /// - a low plateau one level up over x 2 to 13 and y 10 up, with a north ramp up its south face at x 8, a ladder up it
    ///   at x 4 and a tree right at its foot at (11, 9);
    /// - a tall plateau two levels up over x 20 to 31 and y 10 up, with a tree at its foot at (24, 9);
    /// - a low plateau over x 36 to 45 and y 10 up, whose south-west corner is cut off diagonally from (36, 14) to
    ///   (40, 10), with a ladder up it at x 43;
    /// - level ground between them and to the south.
    /// </summary>
    [Explicit("Enters Play Mode in a terrain location; each case takes a few seconds.")]
    public sealed class CliffMovementPlayTests
    {
        private const string Scene = "Assets/Scenes/GeneratedLocation.unity";
        private const string TerraceScene = "Assets/Scenes/Maps/authored-terrace.unity";

        private static int CourseLevel(Vector2 point)
        {
            if (point.y < 10) return 0;
            if (point.x >= 2 && point.x < 14) return 1;
            if (point.x >= 20 && point.x < 32) return 2;
            return point.x >= 36 && point.x < 46 && point.x + point.y > 50 ? 1 : 0;
        }

        private static TerrainMap.TerrainSource Course(Vector2 feet)
        {
            const int width = 48, height = 22;
            var maps = new WorldMaps(width, height);
            for (var y = 0; y < height; y++)
            for (var x = 0; x < width; x++)
                maps.Levels[maps.Index(x, y)] = CourseLevel(new Vector2(x + 0.5f, y + 0.5f));

            maps.AddNorthRamp(8, 8);
            maps.Ladders.Add(new Vector2Int(4, 9));
            // A ladder up every other cliff too, so their tops are walkable ground rather than pockets walled off from it.
            maps.Ladders.Add(new Vector2Int(30, 9));
            maps.Ladders.Add(new Vector2Int(43, 9));
            var materials = new GroundMaterialMap(width, height);
            materials.FillTiles(new RectInt(0, 0, width, height), GroundMaterial.Grass);
            var cliffs = CliffTests.Cliffs(width, height, CourseLevel,
                CliffTests.Line(new Vector4(2, 22, 1, 0), new Vector4(2, 10, 1, 0), new Vector4(8, 10, 1, 0)),
                // The ramp's side walls.
                CliffTests.Line(new Vector4(8, 10, 1, 0), new Vector4(8, 8, 0, 0)),
                CliffTests.Line(new Vector4(9, 8, 0, 0), new Vector4(9, 10, 1, 0)),
                CliffTests.Line(new Vector4(9, 10, 1, 0), new Vector4(14, 10, 1, 0), new Vector4(14, 22, 1, 0)),
                CliffTests.Line(new Vector4(20, 22, 2, 0), new Vector4(20, 10, 2, 0), new Vector4(32, 10, 2, 0),
                    new Vector4(32, 22, 2, 0)),
                CliffTests.Line(new Vector4(36, 22, 1, 0), new Vector4(36, 14, 1, 0), new Vector4(40, 10, 1, 0),
                    new Vector4(46, 10, 1, 0), new Vector4(46, 22, 1, 0)));
            // Characters stand about a tile below their root.
            var source = new TerrainMap.TerrainSource(maps, materials,
                new[] { new Vector2Int(11, 9), new Vector2Int(24, 9) }, feet + Vector2.up, cliffs);
            Object.DestroyImmediate(cliffs.gameObject);
            return source;
        }

        private InputSettings.BackgroundBehavior _background;
        private InputSettings.EditorInputBehaviorInPlayMode _editorInput;
        private Keyboard _keyboard;
        private Mouse _mouse;
        private MainCharacter _player;
        private TerrainMovement _movement;

        /// <summary>Where each case starts the player's feet, by test name and whether its argument is true.</summary>
        private static readonly System.Collections.Generic.Dictionary<string, System.Func<bool, Vector2>> Starts = new()
        {
            [nameof(WalkingOffALowCliffDropsBelowIt)] = _ => new Vector2(6.5f, 12),
            [nameof(JumpingOffALowCliffLandsBelowIt)] = _ => new Vector2(6.5f, 11),
            [nameof(WalkingOffALowCliffCornerDiagonallyDropsBelowIt)] = _ => new Vector2(12.5f, 11.5f),
            [nameof(WalkingIntoALowCliffFromBelowStopsAtItsFoot)] = _ => new Vector2(6.5f, 7),
            [nameof(JumpingAtALowCliffFromBelowLandsOnItOrBeforeIt)] = _ => new Vector2(6.5f, 8.5f),
            [nameof(WalkingOffALowCliffEastwardsLandsPastItsWall)] = _ => new Vector2(12, 15),
            [nameof(WalkingAndJumpingIntoTheCourseWallStopsAtItsFoot)] = _ => new Vector2(17, 15),
            [nameof(DroppingOrJumpingOntoATreeAtACliffsFootLeavesThePlayerFree)] = _ => new Vector2(11.5f, 11.5f),
            [nameof(ATallCliffStopsThePlayerFromBelowEvenJumping)] = _ => new Vector2(26.5f, 7),
            [nameof(LeavingATallCliffFromAboveLandsBelowIt)] = _ => new Vector2(26.5f, 12),
            [nameof(JumpingWhilePressedAgainstACliffClimbsOnlyALowOne)] = tall => new Vector2(tall ? 26.5f : 6.5f, 8.5f),
            [nameof(JumpingWhileSlidingAlongADiagonalCliffClimbsItTheWayPressed)] = _ => new Vector2(38.5f, 9),
            [nameof(BrushingPastTheTopOfALadderDoesNotThrowThePlayer)] = _ => new Vector2(5.2f, 11.2f),
            [nameof(StandingStillAtTheTopOfALadderStaysThere)] = _ => new Vector2(4.5f, 10.4f),
            [nameof(TheRampAndTheLadderLeadUpTheLowCliff)] = ladder => new Vector2(ladder ? 4.5f : 8.5f, 6),
        };

        /// <summary>Starts the course with the player's feet where the case starts, and waits until it can be played.</summary>
        [UnitySetUp]
        public IEnumerator Play()
        {
            // The simulated keys must reach the game whether or not its window has focus: during the test the input
            // settings ignore focus, and they are put back afterwards.
            var settings = InputSystem.settings;
            _background = settings.backgroundBehavior;
            _editorInput = settings.editorInputBehaviorInPlayMode;
            settings.backgroundBehavior = InputSettings.BackgroundBehavior.IgnoreFocus;
            settings.editorInputBehaviorInPlayMode = InputSettings.EditorInputBehaviorInPlayMode.AllDeviceInputAlwaysGoesToGameView;
            var test = TestContext.CurrentContext.Test;
            bool onAuthoredTerrace = test.MethodName is nameof(AJumpCloseToTheAuthoredTerraceFaceStopsBeforeTheLip)
                or nameof(TheAuthoredTerraceRampAndLadderReachTheUpperGround)
                or nameof(WalkingOffAuthoredTerraceLandsInTheLowerYard)
                or nameof(AuthoredTerraceCollectsDropsOnItsOwnSurfaceOnly)
                or nameof(AuthoredTerraceTalkTargetRequiresReachableGround)
                or nameof(AuthoredTerraceScriptPlacementUsesPhysicalSupport)
                or nameof(AuthoredTerraceNavigationWalksTheRamp)
                or nameof(FabiaNavigatesFromTheLowerYardToTheHouseDoor)
                or nameof(AuthoredTerraceCancellingScriptedWalkRestoresCliffCollision);
            TerrainMap.TestCourse = onAuthoredTerrace ? null : Course(Starts[test.MethodName](test.Name.EndsWith("(True)")));
            EditorSceneManager.OpenScene(onAuthoredTerrace ? TerraceScene : Scene, OpenSceneMode.Single);
            yield return new EnterPlayMode();
            _keyboard = InputSystem.AddDevice<Keyboard>();
            _mouse = InputSystem.AddDevice<Mouse>();
            var deadline = Time.realtimeSinceStartup + 20f;
            LevelManager level = null;
            MainCharacter player = null;
            while (!(level = Object.FindAnyObjectByType<LevelManager>()) || !level.SceneReady
                   || !(player = Object.FindAnyObjectByType<MainCharacter>()))
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline),
                    $"The course must finish loading (level manager {(bool)level}, scene ready {level && level.SceneReady}, " +
                    $"player {(bool)player}, terrain {(bool)Object.FindAnyObjectByType<TerrainMap>()}, playing {Application.isPlaying}).");
                yield return null;
            }

            _player = player;
            _movement = player.PhysicalTerrain;
            var playerInput = Object.FindAnyObjectByType<Input.InputManager>().GetComponent<PlayerInput>();
            playerInput.SwitchCurrentControlScheme("Keyboard&Mouse", _keyboard, _mouse);
            yield return Hold(0.5f);
        }

        [UnityTearDown]
        public IEnumerator Leave()
        {
            TerrainMap.TestCourse = null;
            if (_keyboard?.added == true) Press();
            if (Application.isPlaying) yield return new ExitPlayMode();
            if (_keyboard?.added == true) InputSystem.RemoveDevice(_keyboard);
            if (_mouse?.added == true) InputSystem.RemoveDevice(_mouse);
            _keyboard = null;
            _mouse = null;
            InputSystem.settings.backgroundBehavior = _background;
            InputSystem.settings.editorInputBehaviorInPlayMode = _editorInput;
        }

        private void Press(params Key[] keys) =>
            InputSystem.QueueStateEvent(_keyboard, new KeyboardState(keys));

        /// <summary>Holds the keys for the time, pressing Space once after <paramref name="jumpAfter"/> seconds if given.</summary>
        private IEnumerator Hold(float seconds, Key[] keys = null, float jumpAfter = -1)
        {
            keys ??= System.Array.Empty<Key>();
            Press(keys);
            var start = Time.time;
            var jumped = jumpAfter < 0;
            while (Time.time - start < seconds)
            {
                if (!jumped && Time.time - start >= jumpAfter)
                {
                    Press(keys.Append(Key.Space).ToArray());
                    yield return null;
                    Press(keys);
                    jumped = true;
                }

                yield return null;
            }

            Press();
            // Let any jump or drop land.
            yield return new WaitForSeconds(0.8f);
        }

        private static Key[] Keys(bool run, params Key[] directions) => run ? directions.Append(Key.LeftShift).ToArray() : directions;

        private Vector2 Feet => _movement.GroundPoint - MapManager.TileVisualOffset;

        private int Height => Mathf.RoundToInt(-_movement.PhysicalCapsule.transform.position.z);

        /// <summary>Where the player is, for failure messages.</summary>
        private string Where => $"feet at {Feet}, height {Height}";

        /// <summary>The player overlaps no solid geometry and can walk away in some direction.</summary>
        private IEnumerator AssertFreeAndNotStuck(string where)
        {
            var overlaps = _movement.PhysicalObstacleOverlaps();
            Assert.That(overlaps.Select(other => other.name), Is.Empty, $"{where}: the player must not stand inside a collider.");

            var moved = false;
            foreach (var key in new[] { Key.S, Key.W, Key.A, Key.D })
            {
                var before = _movement.GroundPoint;
                yield return Hold(0.4f, new[] { key });
                if (Vector2.Distance(before, _movement.GroundPoint) > 0.15f)
                {
                    moved = true;
                    break;
                }
            }

            Assert.That(moved, Is.True, $"{where}: the player must be able to walk away.");
        }

        [UnityTest]
        public IEnumerator WalkingOffALowCliffDropsBelowIt([Values(false, true)] bool run)
        {
            yield return Hold(1.5f, Keys(run, Key.S));
            Assert.That(Height, Is.EqualTo(0), Where);
            Assert.That(Feet.y, Is.LessThan(10), Where);
            yield return AssertFreeAndNotStuck("Below the low cliff");
        }

        [UnityTest]
        public IEnumerator JumpingOffALowCliffLandsBelowIt([Values(false, true)] bool run)
        {
            yield return Hold(1.5f, Keys(run, Key.S), jumpAfter: 0.15f);
            Assert.That(Height, Is.EqualTo(0), Where);
            yield return AssertFreeAndNotStuck("Below the low cliff after a jump");
        }

        [UnityTest]
        public IEnumerator WalkingOffALowCliffCornerDiagonallyDropsBelowIt([Values(false, true)] bool run)
        {
            yield return Hold(1.5f, Keys(run, Key.S, Key.D));
            Assert.That(Height, Is.EqualTo(0), Where);
            yield return AssertFreeAndNotStuck("Past the low cliff's corner");
        }

        [UnityTest]
        public IEnumerator WalkingIntoALowCliffFromBelowStopsAtItsFoot([Values(false, true)] bool run)
        {
            yield return Hold(1.5f, Keys(run, Key.W));
            Assert.That(Height, Is.EqualTo(0), Where);
            Assert.That(Feet.y, Is.LessThan(10), Where);
            yield return AssertFreeAndNotStuck("At the low cliff's foot");
        }

        [UnityTest]
        public IEnumerator JumpingAtALowCliffFromBelowLandsOnItOrBeforeIt([Values(false, true)] bool run)
        {
            yield return Hold(1f, Keys(run, Key.W), jumpAfter: 0.1f);
            Assert.That(Height, Is.EqualTo(0).Or.EqualTo(1), Where);
            if (Height == 0) Assert.That(Feet.y, Is.LessThan(10), Where);
            yield return AssertFreeAndNotStuck("After jumping at the low cliff");
        }

        [UnityTest]
        public IEnumerator WalkingOffALowCliffEastwardsLandsPastItsWall([Values(false, true)] bool run)
        {
            yield return Hold(1.5f, Keys(run, Key.D));
            Assert.That(Height, Is.EqualTo(0), Where);
            Assert.That(Feet.x, Is.GreaterThan(14f), "Past the foot of the test-course wall.");
            yield return AssertFreeAndNotStuck("East of the low cliff");
        }

        [UnityTest]
        public IEnumerator WalkingAndJumpingIntoTheCourseWallStopsAtItsFoot([Values(false, true)] bool jump)
        {
            yield return Hold(1.5f, Keys(false, Key.A), jump ? 0.3f : -1);
            if (Height == 0) Assert.That(Feet.x, Is.GreaterThan(14f), "Outside the test-course wall.");
            yield return AssertFreeAndNotStuck("At the leaning wall's foot");
        }

        [UnityTest]
        public IEnumerator DroppingOrJumpingOntoATreeAtACliffsFootLeavesThePlayerFree([Values(false, true)] bool jump)
        {
            yield return Hold(1.5f, Keys(true, Key.S), jump ? 0.2f : -1);
            yield return AssertFreeAndNotStuck("By the tree at the cliff's foot");
        }

        [UnityTest]
        public IEnumerator ATallCliffStopsThePlayerFromBelowEvenJumping([Values(false, true)] bool jump)
        {
            yield return Hold(1.5f, Keys(true, Key.W), jump ? 0.6f : -1);
            Assert.That(Height, Is.EqualTo(0), Where);
            Assert.That(Feet.y, Is.LessThan(10), Where);
            yield return AssertFreeAndNotStuck("At the tall cliff's foot");
        }

        [UnityTest]
        public IEnumerator LeavingATallCliffFromAboveLandsBelowIt([Values(false, true)] bool jump)
        {
            yield return Hold(1.5f, Keys(true, Key.S), jump ? 0.3f : -1);
            Assert.That(Height, Is.EqualTo(0), Where);
            yield return AssertFreeAndNotStuck("Below the tall cliff");
        }

        [UnityTest]
        public IEnumerator TheRampAndTheLadderLeadUpTheLowCliff([Values(false, true)] bool ladder)
        {
            var ground = Object.FindAnyObjectByType<TerrainMap>().GetComponentInChildren<MeshCollider>();
            var start = (Vector2)ground.transform.position + new Vector2(ladder ? 4.5f : 8.5f, 8f);
            MapManager.PlaceCharacterAt(_player, _player.RootPositionForFeet(start), Vector2.up);
            Press(Key.W);
            var deadline = Time.time + 4f;
            while (!_movement.OnGround || Height != 1 || Feet.y < 10.15f)
            {
                Assert.That(Time.time, Is.LessThan(deadline), $"{(ladder ? "Climbing the ladder" : "Walking up the ramp")}: {Where}");
                yield return new WaitForFixedUpdate();
            }
            Press();
            Assert.That(Height, Is.EqualTo(1), ladder ? "Up the ladder." : "Up the ramp.");
            yield return AssertFreeAndNotStuck("On top of the low cliff");
        }

        [UnityTest]
        public IEnumerator JumpingWhilePressedAgainstACliffClimbsOnlyALowOne([Values(false, true)] bool tall)
        {
            yield return Hold(1.6f, new[] { Key.W }, jumpAfter: 1f);
            Assert.That(Height, Is.EqualTo(tall ? 0 : 1), Where);
            yield return AssertFreeAndNotStuck("After jumping at the cliff");
        }

        [UnityTest]
        public IEnumerator JumpingWhileSlidingAlongADiagonalCliffClimbsItTheWayPressed()
        {
            Press(Key.W);
            var deadline = Time.time + 3;
            // Pushing north, the player meets the diagonal and slides north-west along it.
            while (Feet.x > 38.3f)
            {
                Assert.That(Time.time, Is.LessThan(deadline), Where);
                yield return new WaitForFixedUpdate();
            }
            Assert.That(Height, Is.EqualTo(0), Where);
            _movement.RequestJump();
            yield return Hold(0.6f, new[] { Key.W });
            Assert.That(Height, Is.EqualTo(1), Where);
            Assert.That(Feet.x + Feet.y, Is.GreaterThan(50), Where);
            yield return AssertFreeAndNotStuck("On top of the diagonal cliff");
        }

        [UnityTest]
        public IEnumerator BrushingPastTheTopOfALadderDoesNotThrowThePlayer()
        {
            Press(Key.A, Key.S);
            var deadline = Time.time + 0.5f;
            while (Time.time < deadline)
            {
                Assert.That(_movement.PlanarVelocity.magnitude, Is.LessThan(7), Where);
                yield return new WaitForFixedUpdate();
            }
            Press();
        }

        [UnityTest]
        public IEnumerator StandingStillAtTheTopOfALadderStaysThere()
        {
            yield return Hold(0.5f);
            Assert.That(_movement.IsClimbing, Is.False, Where);
            Assert.That(Height, Is.EqualTo(1), Where);
            yield return AssertFreeAndNotStuck("At the top of the ladder");
        }

        [UnityTest]
        public IEnumerator AJumpCloseToTheAuthoredTerraceFaceStopsBeforeTheLip()
        {
            var player = _player;
            var movement = player.GetComponent<TerrainMovement>();
            var capsule = player.GetComponentInChildren<CapsuleCollider>();
            Assert.That(capsule, Is.Not.Null, "The terrace player must use the 3D capsule.");
            var ground = Object.FindAnyObjectByType<TerrainMap>().GetComponentInChildren<MeshCollider>();
            var face = (Vector2)ground.transform.position + new Vector2(38.5f, 30);
            Assert.That(ground.Raycast(new Ray(new Vector3(face.x, face.y - 1, -1.5f), Vector3.up),
                out var wall, 2), Is.True);

            var rootToFeet = movement.Upright.GroundPoint - (Vector2)player.transform.position;
            var start = new Vector2(face.x, wall.point.y - 2);
            MapManager.PlaceCharacterAt(player, start - rootToFeet, Vector2.up);
            Press(Key.W, Key.LeftShift);
            float deadline = Time.time + 2;
            while (capsule.transform.position.y < wall.point.y - 0.65f)
            {
                Assert.That(Time.time, Is.LessThan(deadline), "The player must be able to approach the cliff.");
                yield return null;
            }
            movement.RequestJump();

            bool observedLowAirborneFrame = false;
            var flight = new System.Collections.Generic.List<string>();
            float nextSample = Time.time;
            deadline = Time.time + 0.8f;
            while (Time.time < deadline)
            {
                if (Time.time >= nextSample)
                {
                    flight.Add($"{capsule.transform.position:F3} {movement.CurrentAirMove} grounded={movement.OnGround}");
                    nextSample += 0.05f;
                }
                if (movement.CurrentAirMove == AirMove.Jump && -capsule.transform.position.z < 1.7f)
                {
                    observedLowAirborneFrame = true;
                    Assert.That(capsule.transform.position.y,
                        Is.LessThanOrEqualTo(wall.point.y - capsule.radius + 0.035f),
                        "The capsule reached the wall while its feet were still below the lip.");
                }
                yield return null;
            }
            Press();
            Assert.That(observedLowAirborneFrame, Is.True, "The test must observe a moving jump before it clears the lip.");
            Assert.That(movement.OnGround, Is.True, string.Join("\n", flight));
        }

        [UnityTest]
        public IEnumerator TheAuthoredTerraceRampAndLadderReachTheUpperGround([Values(false, true)] bool ladder)
        {
            var player = _player;
            var movement = player.GetComponent<TerrainMovement>();
            var capsule = player.GetComponentInChildren<CapsuleCollider>();
            Assert.That(capsule, Is.Not.Null);
            var ground = Object.FindAnyObjectByType<TerrainMap>().GetComponentInChildren<MeshCollider>();
            var rootToFeet = movement.Upright.GroundPoint - (Vector2)player.transform.position;
            var origin = (Vector2)ground.transform.position;
            var start = origin + new Vector2(ladder ? 44.5f : 41.5f, 27.5f);
            MapManager.PlaceCharacterAt(player, start - rootToFeet, Vector2.up);
            Press(Key.W);

            float deadline = Time.time + 4;
            while (!movement.OnGround || -capsule.transform.position.z < 1.9f ||
                   capsule.transform.position.y < origin.y + 31.15f)
            {
                Assert.That(Time.time, Is.LessThan(deadline), ladder ? "Climbing the ladder." : "Walking up the ramp.");
                yield return null;
            }
            Press();
            Assert.That(-capsule.transform.position.z, Is.EqualTo(2).Within(0.04f));
        }

        [UnityTest]
        public IEnumerator WalkingOffAuthoredTerraceLandsInTheLowerYard()
        {
            var player = _player;
            var movement = player.GetComponent<TerrainMovement>();
            var capsule = player.GetComponentInChildren<CapsuleCollider>();
            Assert.That(capsule, Is.Not.Null);
            var ground = Object.FindAnyObjectByType<TerrainMap>().GetComponentInChildren<MeshCollider>();
            var rootToFeet = movement.Upright.GroundPoint - (Vector2)player.transform.position;
            var start = (Vector2)ground.transform.position + new Vector2(38.5f, 31.25f);
            MapManager.PlaceCharacterAt(player, start - rootToFeet, Vector2.down);
            Assert.That(-capsule.transform.position.z, Is.EqualTo(2).Within(0.04f));
            Press(Key.S);

            bool observedDrop = false;
            float deadline = Time.time + 3;
            while (!observedDrop || !movement.OnGround)
            {
                observedDrop |= movement.CurrentAirMove == AirMove.Drop;
                Assert.That(Time.time, Is.LessThan(deadline), "Walking off the terrace should drop and land in the yard.");
                yield return null;
            }
            Press();
            // What is drawn catches up with the landing within a physics step.
            yield return Hold(0.1f);
            Assert.That(-capsule.transform.position.z, Is.EqualTo(1).Within(0.04f));
        }

        [UnityTest]
        public IEnumerator AuthoredTerraceCollectsDropsOnItsOwnSurfaceOnly()
        {
            var player = _player;
            var movement = player.GetComponent<TerrainMovement>();
            Assert.That(movement.HasPhysicalBody, Is.True);
            var terrain = Object.FindAnyObjectByType<TerrainMap>().GetComponentInChildren<MeshCollider>();
            var origin = (Vector2)terrain.transform.position;
            var feet = origin + new Vector2(38.5f, 29.35f);
            var rootToFeet = movement.Upright.GroundPoint - (Vector2)player.transform.position;
            MapManager.PlaceCharacterAt(player, feet - rootToFeet, Vector2.up);

            var manager = LiveGame.Get<ItemManager>();
            var item = UnityEditor.AssetDatabase.LoadAssetAtPath<ItemDefinition>(
                "Assets/Resources/Items/HarvestItem/RavenFlowerProduce.asset");
            Assert.That(item, Is.Not.Null);
            int before = player.MainInventory.Count(item);
            var lowPosition = (Vector3)(feet + Vector2.down * 0.6f);
            var highPosition = (Vector3)(origin + new Vector2(38.5f, 30.65f));
            var reachable = manager.PrepareDrop(item, 1, lowPosition);
            var acrossCliff = manager.PrepareDrop(item, 1, highPosition);
            reachable.gameObject.SetActive(true);
            acrossCliff.gameObject.SetActive(true);

            float deadline = Time.time + 3;
            while (reachable && Time.time < deadline) yield return null;
            Assert.That(reachable == null, Is.True, "The drop in the lower yard should be collected.");
            Assert.That(player.MainInventory.Count(item), Is.EqualTo(before + 1));
            Assert.That(acrossCliff != null, Is.True, "The drop on the upper terrace should remain.");
            Assert.That(acrossCliff.transform.position, Is.EqualTo(highPosition), "The cliff should block attraction.");
        }

        [UnityTest]
        public IEnumerator AuthoredTerraceTalkTargetRequiresReachableGround()
        {
            var player = _player;
            var terrain = Object.FindAnyObjectByType<TerrainMap>().GetComponentInChildren<MeshCollider>();
            var origin = (Vector2)terrain.transform.position;
            var playerFeet = origin + new Vector2(38.5f, 29.35f);
            var lowFeet = origin + new Vector2(38.5f, 28.5f);
            MapManager.PlaceCharacterAt(player, player.RootPositionForFeet(playerFeet), Vector2.down);

            var spawner = LiveGame.Get<WorldObjectSpawner>();
            var prefab = spawner.RegisteredPrefabs.Single(p => p.Id == "base:fabia");
            var instance = spawner.Spawn(prefab, lowFeet);
            var npc = instance.GetComponentInChildren<GameCharacter>();
            var talk = instance.GetComponentInChildren<ShowVulcanusDialogueInteractable>();
            talk.UseDialogue(JsonConvert.DeserializeObject<RoutineDialogue>("\"base:fabia_greeting\"", new RoutineDialogue.Converter()));
            yield return null;
            Assert.That(npc.PhysicalTerrain, Is.Not.Null, "Fabia should enter the Terrace with a physical body.");
            Assert.That(npc.GetComponent<Rigidbody2D>().simulated, Is.False);
            MapManager.PlaceCharacterAt(npc, npc.RootPositionForFeet(lowFeet), Vector2.up);
            yield return new WaitForFixedUpdate();
            Assert.That(player.InteractionSensor.FindInFront(), Is.SameAs(talk), "Fabia in the same yard is reachable.");

            var highFeet = origin + new Vector2(38.5f, 30.65f);
            MapManager.PlaceCharacterAt(npc, npc.RootPositionForFeet(highFeet), Vector2.down);
            player.Orientation.ForceDirection(Vector2.up);
            yield return new WaitForFixedUpdate();
            Assert.That(talk.IsWithinReach(player.Tiles.Coordinates), Is.True, "Tile reach includes Fabia.");
            Assert.That(player.InteractionSensor.FindInFront(), Is.Null, "The cliff blocks talking.");

            MapManager.PlaceCharacterAt(npc, npc.RootPositionForFeet(lowFeet), Vector2.up);
            player.Orientation.ForceDirection(Vector2.down);
            yield return new WaitForFixedUpdate();
            player.InteractionSensor.FindInFront().TriggerInteraction(player);
            Assert.That(talk.IsTalking, Is.True, "Fabia should start her dialogue through the physical target.");
        }

        [UnityTest]
        public IEnumerator AuthoredTerraceScriptPlacementUsesPhysicalSupport()
        {
            var player = _player;
            var mapManager = LiveGame.Get<MapManager>();
            var characters = LiveGame.Inject(MapActorLuaApi.BindCurrentMap(LiveGame.Get<LevelManager>(),
                mapManager, LiveGame.Get<WorldObjectSpawner>(), player));
            var door = new MapPosition("house-door");
            var point = (Vector2)door.ToWorld(mapManager.CurrentMap);
            characters.Place("player", door);
            yield return new WaitForFixedUpdate();

            var feet = player.GetComponentInChildren<CapsuleCollider>().transform.position;
            Assert.That(Vector2.Distance(feet, point), Is.LessThan(0.01f));
            Assert.That(-feet.z, Is.EqualTo(2).Within(0.04f));
            Assert.That(player.GetComponent<TerrainMovement>().OnGround, Is.True);
        }

        [UnityTest]
        public IEnumerator AuthoredTerraceNavigationWalksTheRamp()
        {
            var player = _player;
            var movement = player.GetComponent<TerrainMovement>();
            var terrain = Object.FindAnyObjectByType<TerrainMap>().GetComponentInChildren<MeshCollider>();
            var origin = (Vector2)terrain.transform.position;
            var start = origin + new Vector2(41.5f, 27.5f);
            var destination = origin + new Vector2(41.5f, 32);
            MapManager.PlaceCharacterAt(player, player.RootPositionForFeet(start), Vector2.up);
            using var walk = CharacterNavigation.MoveTo(player, player.RootPositionForFeet(destination), immediateAcceleration: true);
            Assert.That(walk.Status, Is.EqualTo(NavigationMoveStatus.Moving), walk.Error);
            float deadline = Time.time + 4;
            while (walk.Status == NavigationMoveStatus.Moving && Time.time < deadline)
            {
                walk.Tick(Time.deltaTime);
                yield return null;
            }
            Assert.That(walk.Status, Is.EqualTo(NavigationMoveStatus.Arrived), walk.Error);
            Assert.That(Vector2.Distance(movement.Upright.GroundPoint, destination), Is.LessThan(0.05f));
            Assert.That(-player.GetComponentInChildren<CapsuleCollider>().transform.position.z, Is.EqualTo(2).Within(0.04f));
        }

        [UnityTest]
        public IEnumerator FabiaNavigatesFromTheLowerYardToTheHouseDoor()
        {
            var maps = LiveGame.Get<MapManager>();
            var terrain = Object.FindAnyObjectByType<TerrainMap>().GetComponentInChildren<MeshCollider>();
            var origin = (Vector2)terrain.transform.position;
            var start = origin + new Vector2(38.5f, 27.5f);
            var destination = (Vector2)new MapPosition("house-door").ToWorld(maps.CurrentMap);
            var spawner = LiveGame.Get<WorldObjectSpawner>();
            var prefab = spawner.RegisteredPrefabs.Single(p => p.Id == "base:fabia");
            var npc = spawner.Spawn(prefab, start).GetComponentInChildren<GameCharacter>();
            yield return null;
            Assert.That(npc.PhysicalTerrain, Is.Not.Null);
            MapManager.PlaceCharacterAt(npc, npc.RootPositionForFeet(start), Vector2.up);
            yield return new WaitForFixedUpdate();

            var capsule = npc.PhysicalTerrain.PhysicalCapsule;
            Assert.That(-capsule.transform.position.z, Is.EqualTo(1).Within(0.04f));
            using var route = CharacterNavigation.NavigateTo(npc, destination, maps);
            Assert.That(route.Status, Is.EqualTo(NavigationMoveStatus.Moving), route.Error);
            bool observedRamp = false;
            float deadline = Time.time + 20;
            while (route.Status == NavigationMoveStatus.Moving && Time.time < deadline)
            {
                route.Tick(Time.deltaTime);
                yield return null;
                float height = -capsule.transform.position.z;
                observedRamp |= npc.PhysicalTerrain.OnGround && height > 1.15f && height < 1.85f;
            }
            Assert.That(route.Status, Is.EqualTo(NavigationMoveStatus.Arrived),
                $"{route.Error} Planned feet (map-local): {string.Join(", ", route.Waypoints.Select(point => point - origin))}");
            Assert.That(observedRamp, Is.True, "Fabia should walk up a ramp while grounded.");
            Assert.That(Vector2.Distance(npc.PhysicalTerrain.Upright.GroundPoint, destination), Is.LessThan(0.05f));
            Assert.That(-capsule.transform.position.z, Is.EqualTo(2).Within(0.04f));
        }

        [UnityTest]
        public IEnumerator AuthoredTerraceCancellingScriptedWalkRestoresCliffCollision()
        {
            var player = _player;
            var capsule = player.GetComponentInChildren<CapsuleCollider>();
            var terrain = Object.FindAnyObjectByType<TerrainMap>().GetComponentInChildren<MeshCollider>();
            var origin = (Vector2)terrain.transform.position;
            var face = origin + new Vector2(38.5f, 30);
            Assert.That(terrain.Raycast(new Ray(new Vector3(face.x, face.y - 1, -1.5f), Vector3.up),
                out var wall, 2), Is.True);
            var start = new Vector2(face.x, wall.point.y - 2);
            var destination = origin + new Vector2(38.5f, 32);
            MapManager.PlaceCharacterAt(player, player.RootPositionForFeet(start), Vector2.up);

            using (var walk = CharacterNavigation.MoveTo(player, player.RootPositionForFeet(destination),
                       immediateAcceleration: true, ignoreCollisions: true))
            {
                float deadline = Time.time + 3;
                while (capsule.transform.position.y < wall.point.y + 0.5f)
                {
                    Assert.That(walk.Status, Is.EqualTo(NavigationMoveStatus.Moving), walk.Error);
                    Assert.That(Time.time, Is.LessThan(deadline), "The scripted walk should cross the cliff face.");
                    walk.Tick(Time.deltaTime);
                    yield return null;
                }
                walk.Dispose();
                Assert.That(walk.Status, Is.EqualTo(NavigationMoveStatus.Cancelled));
            }

            Assert.That(player.Controller.IsMovementOwned, Is.False);
            Assert.That(player.IsControlBlocked, Is.False);
            MapManager.PlaceCharacterAt(player, player.RootPositionForFeet(start), Vector2.up);
            for (int step = 0; step < 60; step++)
                player.Controller.MoveOnTerrain(Vector2.up * player.Attributes.WalkSpeed);
            Assert.That(capsule.transform.position.y, Is.GreaterThan(start.y + 0.5f));
            Assert.That(capsule.transform.position.y, Is.LessThanOrEqualTo(wall.point.y - capsule.radius + 0.035f));
            Assert.That(-capsule.transform.position.z, Is.EqualTo(1).Within(0.04f));
        }
    }
}
