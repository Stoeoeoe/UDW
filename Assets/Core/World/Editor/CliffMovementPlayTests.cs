using System.Collections;
using System.Linq;
using Character;
using Core.Location;
using Core.Tile;
using NUnit.Framework;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;
using UnityEngine.TestTools;

namespace Core.World.Editor
{
    /// <summary>
    /// Plays the real player over a course of cliffs laid out in code (<see cref="GeneratedLocation.Course"/>), driven by
    /// key presses, walking and running, and checks that it never ends up inside a wall or a collider, never gets stuck,
    /// and only climbs where it may. The course, 36 by 22 tiles of grass:
    /// - a low plateau one level up over x 2 to 13 and y 10 up, with a north ramp up its south face at x 8, a ladder up it
    ///   at x 4 and a tree right at its foot at (11, 9);
    /// - a tall plateau two levels up over x 20 to 31 and y 10 up, with a tree at its foot at (24, 9);
    /// - level ground between them and to the south.
    /// </summary>
    [Explicit("Enters Play Mode in the generated location scene; each case takes a few seconds.")]
    public sealed class CliffMovementPlayTests
    {
        private const string Scene = "Assets/Scenes/GeneratedLocation.unity";

        private static GeneratedLocation.TestCourse Course(Vector2 feet)
        {
            var maps = new WorldMaps(36, 22);
            for (var y = 10; y < 22; y++)
            {
                for (var x = 2; x <= 13; x++) maps.Levels[maps.Index(x, y)] = 1;
                for (var x = 20; x <= 31; x++) maps.Levels[maps.Index(x, y)] = 2;
            }

            maps.AddNorthRamp(8, 8);
            maps.Ladders.Add(new Vector2Int(4, 9));
            var materials = new GroundMaterialMap(36, 22);
            materials.FillTiles(new RectInt(0, 0, 36, 22), GroundMaterial.Grass);
            // Characters stand about a tile below their root.
            return new GeneratedLocation.TestCourse
            {
                Maps = maps, Materials = materials, Trees = new[] { new Vector2Int(11, 9), new Vector2Int(24, 9) },
                Spawn = feet + Vector2.up,
            };
        }

        private GeneratedLocation _location;
        private InputSettings.BackgroundBehavior _background;
        private InputSettings.EditorInputBehaviorInPlayMode _editorInput;
        private Rigidbody2D _body;
        private BoxCollider2D _box;
        private UprightSprite _sprite;

        /// <summary>Where each case starts the player's feet, by test name and whether its argument is true.</summary>
        private static readonly System.Collections.Generic.Dictionary<string, System.Func<bool, Vector2>> Starts = new()
        {
            [nameof(WalkingOffALowCliffDropsBelowIt)] = _ => new Vector2(6.5f, 12),
            [nameof(JumpingOffALowCliffLandsBelowIt)] = _ => new Vector2(6.5f, 11),
            [nameof(WalkingOffALowCliffCornerDiagonallyDropsBelowIt)] = _ => new Vector2(12.5f, 11.5f),
            [nameof(WalkingIntoALowCliffFromBelowStopsAtItsFoot)] = _ => new Vector2(6.5f, 7),
            [nameof(JumpingAtALowCliffFromBelowLandsOnItOrBeforeIt)] = _ => new Vector2(6.5f, 8.5f),
            [nameof(WalkingOffALowCliffEastwardsLandsPastItsLeaningWall)] = _ => new Vector2(12, 15),
            [nameof(WalkingAndJumpingIntoALeaningWallFromBelowStopsAtItsFoot)] = _ => new Vector2(17, 15),
            [nameof(DroppingOrJumpingOntoATreeAtACliffsFootLeavesThePlayerFree)] = _ => new Vector2(11.5f, 11.5f),
            [nameof(ATallCliffStopsThePlayerFromBelowEvenJumping)] = _ => new Vector2(26.5f, 7),
            [nameof(ATallCliffStopsThePlayerFromAboveEvenJumping)] = _ => new Vector2(26.5f, 12),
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
            GeneratedLocation.Course = Course(Starts[test.MethodName](test.Name.EndsWith("(True)")));
            EditorSceneManager.OpenScene(Scene, OpenSceneMode.Single);
            yield return new EnterPlayMode();
            var deadline = Time.realtimeSinceStartup + 20f;
            LevelManager level = null;
            MainCharacter player = null;
            while (!(level = Object.FindAnyObjectByType<LevelManager>()) || !level.SceneReady
                   || !(player = Object.FindAnyObjectByType<MainCharacter>()))
            {
                Assert.That(Time.realtimeSinceStartup, Is.LessThan(deadline),
                    $"The course must finish loading (level manager {(bool)level}, scene ready {level && level.SceneReady}, " +
                    $"player {(bool)player}, location {(bool)Object.FindAnyObjectByType<GeneratedLocation>()}, playing {Application.isPlaying}).");
                yield return null;
            }

            _location = Object.FindAnyObjectByType<GeneratedLocation>();
            _body = player.GetComponent<Rigidbody2D>();
            _box = player.GetComponent<BoxCollider2D>();
            _sprite = player.GetComponentInChildren<UprightSprite>();
            yield return Hold(0.5f);
        }

        [UnityTearDown]
        public IEnumerator Leave()
        {
            Press();
            GeneratedLocation.Course = null;
            if (Application.isPlaying) yield return new ExitPlayMode();
            InputSystem.settings.backgroundBehavior = _background;
            InputSystem.settings.editorInputBehaviorInPlayMode = _editorInput;
        }

        private static void Press(params Key[] keys) =>
            InputSystem.QueueStateEvent(Keyboard.current, new KeyboardState(keys));

        /// <summary>Holds the keys for the time, pressing Space once after <paramref name="jumpAfter"/> seconds if given.</summary>
        private static IEnumerator Hold(float seconds, Key[] keys = null, float jumpAfter = -1)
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

        private Vector2 Feet => _sprite.GroundPoint - MapManager.TileVisualOffset;

        private float Height => _location.Heights.GroundHeight(Feet);

        /// <summary>Where the player is, for failure messages.</summary>
        private string Where => $"feet at {Feet}, height {Height}";

        /// <summary>The player overlaps no collider, ledges included, and can walk away in some direction.</summary>
        private IEnumerator AssertFreeAndNotStuck(string where)
        {
            var bounds = _box.bounds;
            var overlaps = Physics2D.OverlapBoxAll(bounds.center, (Vector2)bounds.size * 0.96f, 0)
                .Where(other => other != _box && !other.isTrigger && other.attachedRigidbody != _body).ToArray();
            Assert.That(overlaps.Select(other => other.name), Is.Empty, $"{where}: the player must not stand inside a collider.");

            var moved = false;
            foreach (var key in new[] { Key.S, Key.W, Key.A, Key.D })
            {
                var before = _body.position;
                yield return Hold(0.4f, new[] { key });
                if (Vector2.Distance(before, _body.position) > 0.15f)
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
        public IEnumerator WalkingOffALowCliffEastwardsLandsPastItsLeaningWall([Values(false, true)] bool run)
        {
            yield return Hold(1.5f, Keys(run, Key.D));
            Assert.That(Height, Is.EqualTo(0), Where);
            Assert.That(Feet.x, Is.GreaterThan(14.3f), "Past the foot of the leaning wall.");
            yield return AssertFreeAndNotStuck("East of the low cliff");
        }

        [UnityTest]
        public IEnumerator WalkingAndJumpingIntoALeaningWallFromBelowStopsAtItsFoot([Values(false, true)] bool jump)
        {
            yield return Hold(1.5f, Keys(false, Key.A), jump ? 0.3f : -1);
            if (Height == 0) Assert.That(Feet.x, Is.GreaterThan(14.3f), "Not inside the leaning wall.");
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
        public IEnumerator ATallCliffStopsThePlayerFromAboveEvenJumping([Values(false, true)] bool jump)
        {
            yield return Hold(1.5f, Keys(true, Key.S), jump ? 0.3f : -1);
            Assert.That(Height, Is.EqualTo(2), "A drop of two levels is a wall, not a ledge.");
            yield return AssertFreeAndNotStuck("On the tall cliff's edge");
        }

        [UnityTest]
        public IEnumerator TheRampAndTheLadderLeadUpTheLowCliff([Values(false, true)] bool ladder)
        {
            yield return Hold(ladder ? 4f : 2.5f, Keys(false, Key.W));
            Assert.That(Height, Is.EqualTo(1), ladder ? "Up the ladder." : "Up the ramp.");
            yield return AssertFreeAndNotStuck("On top of the low cliff");
        }
    }
}
