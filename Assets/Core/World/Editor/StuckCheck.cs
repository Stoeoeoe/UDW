using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Reflection;
using Character;
using Core.Tile;
using Core.Tile.Vulcanus;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Core.World.Editor
{
    /// <summary>
    /// Finds the places on a map where the player gets stuck. From the spawn point it walks and running-jumps the real
    /// player movement in eight directions from every place it reaches, and reports where the player hangs without
    /// standing, ends up inside a collider, cannot get back from, falls while walking on level ground,
    /// or keeps switching between walking and standing while pushing one way.
    /// </summary>
    internal static class StuckCheck
    {
        private const string PlayerPath = "Assets/Character/Player/TestCharacter.prefab";

        /// <summary>Tiles between places that count as different.</summary>
        private const float Cell = 0.25f;

        /// <summary>A walked-off edge lower than this, in tiles, is no edge.</summary>
        private const float LowestEdge = 0.3f;

        /// <summary>Below this speed for this many steps the player is shown standing, and walking again after as many
        /// faster ones, as in the movement ability.</summary>
        private const float StandingSpeed = 0.5f;
        private const int StandingSteps = 5;

        private const int FlickerSteps = 40;

        private const int WalkSteps = 12, JumpHoldSteps = 28, SettleSteps = 100, EscapeSteps = 20;

        internal enum Trouble { Hanging, Inside, NoWayBack, FalseFall, Flicker }

        internal readonly struct Finding
        {
            public readonly Trouble Trouble;
            public readonly Vector2 Feet, From, Direction;
            public readonly float Height;
            public readonly bool Jumped, CanEscape;
            public readonly string Touching;

            public Finding(Trouble trouble, Vector3 feet, Vector2 from, Vector2 direction, bool jumped, bool canEscape, string touching)
            {
                Trouble = trouble;
                Feet = (Vector2)feet - MapManager.TileVisualOffset;
                Height = -feet.z;
                From = from - MapManager.TileVisualOffset;
                Direction = direction;
                Jumped = jumped;
                CanEscape = canEscape;
                Touching = touching;
            }

            public override string ToString() =>
                $"{Trouble}{(CanEscape ? "" : " STUCK")} at {Feet:F2} height {Height:F2}, {(Jumped ? "jumped" : "walked")} {Direction:F1} from {From:F2}, touching {Touching}";
        }

        internal sealed class Result
        {
            public readonly List<Finding> Findings = new();
            public readonly List<Vector3> Places = new();
            public bool Finished;
            public long Steps;
            public double Seconds;
        }

        [MenuItem("Assets/Check where the player gets stuck")]
        private static void RunOnSelectedMap()
        {
            var result = Run(AssetDatabase.GetAssetPath(Selection.activeObject), 120);
            foreach (var finding in result.Findings) UnityEngine.Debug.LogWarning(finding);
            UnityEngine.Debug.Log($"Tried {result.Places.Count} places in {result.Seconds:F0} s" +
                $"{(result.Finished ? "" : ", not all of the map")}: {result.Findings.Count} problems.");
        }

        [MenuItem("Assets/Check where the player gets stuck", true)]
        private static bool IsMapSelected() => AssetDatabase.GetAssetPath(Selection.activeObject).EndsWith(".vmap");

        internal static Result Run(string mapPath, double maxSeconds)
        {
            if (EditorApplication.isPlayingOrWillChangePlaymode)
                throw new InvalidOperationException("The stuck check runs outside Play mode.");
            var open = EditorSceneManager.GetActiveScene();
            if (EditorSceneManager.sceneCount != 1 || open.isDirty)
                throw new InvalidOperationException("Save the open scene first; the check needs an empty one.");
            var before = open.path;
            // Physics queries see every open scene, so the map must be alone.
            EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            try
            {
                var map = Object.Instantiate(AssetDatabase.LoadAssetAtPath<GameObject>(mapPath));
                return new Explorer(map, maxSeconds).Explore();
            }
            finally
            {
                if (before != "") EditorSceneManager.OpenScene(before, OpenSceneMode.Single);
            }
        }

        private sealed class Explorer
        {
            private const BindingFlags Any = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;

            private static readonly Vector2[] Directions = Enumerable.Range(0, 8)
                .Select(i => new Vector2(Mathf.Round(Mathf.Cos(i * Mathf.PI / 4)), Mathf.Round(Mathf.Sin(i * Mathf.PI / 4)))).ToArray();

            private readonly Controller2D _controller;
            private readonly TerrainMovement _movement;
            private readonly TerrainBody3D _body;
            private readonly Action _fixedUpdate;
            private readonly Func<bool> _jump;
            private readonly float _walk, _run;
            private readonly double _maxSeconds;
            private readonly Result _result = new();

            /// <summary>The height the last walk started to fall from; not a number if it never fell.</summary>
            private float _fellFrom;

            public Explorer(GameObject map, double maxSeconds)
            {
                _maxSeconds = maxSeconds;
                var terrain = map.GetComponent<TerrainMap>();
                var source = new TerrainMap.TerrainSource(map.GetComponent<VulcanusImportedMap>(), terrain.Style);
                var spawn = map.GetComponentInChildren<Core.Location.SpawnPoint>().transform.position;
                var ground = new TerrainGround(source.Heights, source.Maps.Ladders, Get<float[]>(terrain, "aprons"));

                // The player's Awake needs the running game; only the parts that move are set up.
                var player = (GameObject)PrefabUtility.InstantiatePrefab(AssetDatabase.LoadAssetAtPath<GameObject>(PlayerPath));
                player.transform.position = spawn;
                var character = player.GetComponent<GameCharacter>();
                _controller = player.GetComponent<Controller2D>();
                Call(_controller, "Awake");
                typeof(GameCharacter).GetProperty(nameof(GameCharacter.Controller), Any).SetValue(character, _controller);
                typeof(GameCharacter).GetProperty(nameof(GameCharacter.Orientation), Any)
                    .SetValue(character, player.GetComponent<Orientation2D>());
                _movement = player.AddComponent<TerrainMovement>();
                _movement.Bind(ground, terrain.Style.spriteMaterial, terrain.Style.airShadows, terrain.Style.shadowMaterial,
                    Get<MeshCollider>(terrain, "physicalTerrain"));
                _body = Get<TerrainBody3D>(_movement, "_physicalBody");
                _fixedUpdate = (Action)Delegate.CreateDelegate(typeof(Action), _controller, typeof(Controller2D).GetMethod("FixedUpdate", Any));
                _jump = (Func<bool>)Delegate.CreateDelegate(typeof(Func<bool>), _movement,
                    typeof(TerrainMovement).GetMethod("BeginPhysicalJump", Any));
                _walk = character.Definition.WalkSpeed;
                _run = character.Attributes.RunSpeed;
            }

            public Result Explore()
            {
                var clock = Stopwatch.StartNew();
                var places = new Dictionary<Vector3Int, int>();
                var normals = new List<Vector3>();
                var cameFrom = new List<List<int>>();
                var jumpsFrom = new List<bool>();
                var jumpCells = new HashSet<Vector3Int>();
                int PlaceOf(Vector3 feet, Vector3 normal)
                {
                    var key = new Vector3Int(Mathf.FloorToInt(feet.x / Cell), Mathf.FloorToInt(feet.y / Cell), Mathf.RoundToInt(feet.z * 2));
                    if (places.TryGetValue(key, out var index)) return index;
                    places.Add(key, index = _result.Places.Count);
                    _result.Places.Add(feet);
                    normals.Add(normal);
                    cameFrom.Add(new List<int>());
                    jumpsFrom.Add(jumpCells.Add(new Vector3Int(key.x >> 1, key.y >> 1, key.z)));
                    return index;
                }

                PlaceOf(_body.Position, _body.GroundNormal);
                var next = 0;
                for (; next < _result.Places.Count && clock.Elapsed.TotalSeconds < _maxSeconds; next++)
                {
                    foreach (var direction in Directions) FindFlicker(_result.Places[next], normals[next], direction);
                    foreach (var direction in Directions)
                    foreach (var jump in new[] { false, true })
                    {
                        var start = _result.Places[next];
                        // Jumps take most of the time, so they start from every other place only.
                        if (jump && !jumpsFrom[next]) continue;
                        Restore(start, normals[next]);
                        Go(direction, jump);
                        var inside = _movement.PhysicalObstacleOverlaps();
                        if (inside.Length > 0) Report(Trouble.Inside, start, direction, jump, inside);
                        else if (_movement.IsClimbing) continue;
                        else if (_body.IsGrounded && !jump && _fellFrom + _body.Position.z is > -1 and < LowestEdge)
                            Report(Trouble.FalseFall, start, direction, false, null);
                        else if (!_body.IsGrounded) Report(Trouble.Hanging, start, direction, jump, null);
                        else cameFrom[PlaceOf(_body.Position, _body.GroundNormal)].Add(next);
                    }
                }

                _result.Finished = next == _result.Places.Count;
                if (_result.Finished) FindNoWayBack(cameFrom, normals, feet => PlaceOf(feet, Vector3.back));
                _result.Seconds = clock.Elapsed.TotalSeconds;
                return _result;
            }

            private void FindNoWayBack(List<List<int>> cameFrom, List<Vector3> normals, Func<Vector3, int> placeOf)
            {
                var back = new bool[cameFrom.Count];
                var open = new Queue<int>();
                back[0] = true;
                open.Enqueue(0);
                while (open.Count > 0)
                    foreach (var from in cameFrom[open.Dequeue()])
                        if (!back[from])
                        {
                            back[from] = true;
                            open.Enqueue(from);
                        }
                for (var i = 0; i < back.Length; i++)
                    if (!back[i] && !Directions.Any(direction => JumpsBack(i, direction)))
                        _result.Findings.Add(new Finding(Trouble.NoWayBack, _result.Places[i], _result.Places[i], default, false, false, ""));

                // The exploration did not jump from every place.
                bool JumpsBack(int from, Vector2 direction)
                {
                    Restore(_result.Places[from], normals[from]);
                    Go(direction, true);
                    if (!_body.IsGrounded) return false;
                    var place = placeOf(_body.Position);
                    return place < back.Length && back[place];
                }
            }

            /// <summary>Pushes one way for a while, and reports a player that keeps stopping and starting, or shakes.</summary>
            private void FindFlicker(Vector3 start, Vector3 normal, Vector2 direction)
            {
                Restore(start, normal);
                int changes = 0, turns = 0, slow = 0;
                bool? walked = null;
                var before = Vector2.zero;
                for (var i = 0; i < FlickerSteps; i++)
                {
                    var from = (Vector2)_body.Position;
                    Step(direction, _walk);
                    if (i < 6) continue;
                    if (i == 6 && Vector2.Distance(_controller.CurrentVelocity, direction.normalized * _walk) < 0.01f) return;
                    slow = _controller.CurrentVelocity.magnitude < StandingSpeed
                        ? Mathf.Min(slow + 1, 2 * StandingSteps) : Mathf.Max(slow - 1, 0);
                    var walks = slow < StandingSteps;
                    if (walked != null && walks != walked) changes++;
                    walked = walks;
                    var moved = (Vector2)_body.Position - from;
                    // Shakes well under a pixel do not show.
                    if (Vector2.Dot(moved, before) < -0.0001f) turns++;
                    before = moved;
                }
                if (changes >= 3 || turns >= 3)
                    _result.Findings.Add(new Finding(Trouble.Flicker, _body.Position, start, direction, false, true,
                        $"{changes} stops and starts, {turns} turns"));
            }

            /// <summary>Walks a little way, or takes a running jump, then lets go and waits until the player stands.</summary>
            private void Go(Vector2 direction, bool jump)
            {
                var speed = jump ? _run : _walk;
                _fellFrom = float.NaN;
                if (jump)
                {
                    for (var i = 0; i < 3; i++) Step(direction, speed);
                    _jump();
                }
                for (var i = 0; i < (jump ? JumpHoldSteps : WalkSteps); i++) Step(direction, speed);
                for (var i = 0; i < SettleSteps; i++)
                {
                    if (_movement.IsClimbing) Step(direction, speed);
                    else if (_body.IsGrounded && _controller.CurrentVelocity == Vector2.zero) break;
                    else Step(Vector2.zero, 0);
                }
            }

            private void Step(Vector2 direction, float speed)
            {
                if (!_controller.IsMovementOwned) _controller.SetMovementInput(direction, speed);
                _fixedUpdate();
                if (float.IsNaN(_fellFrom) && _movement.CurrentAirMove == AirMove.Drop) _fellFrom = -_body.Position.z;
                _result.Steps++;
                // The clock stands still outside Play mode, so the grace period after leaving an edge would never end.
                if (!_body.IsGrounded) Set(_movement, "_lastSupportedAt", float.NegativeInfinity);
            }

            private void Report(Trouble trouble, Vector3 start, Vector2 direction, bool jump, Collider[] inside)
            {
                var feet = _body.Position;
                var touching = inside ?? Physics.OverlapCapsule(feet + Vector3.back * 0.285f, feet + Vector3.back * 1.2f, 0.32f,
                    LayerMask.GetMask("Obstacles"));
                var canEscape = false;
                foreach (var way in Directions)
                {
                    Place(feet, false, Vector3.zero);
                    for (var i = 0; i < EscapeSteps; i++) Step(way, _walk);
                    if (_body.IsGrounded && Vector2.Distance(feet, _body.Position) > 0.15f) canEscape = true;
                }
                _result.Findings.Add(new Finding(trouble, feet, start, direction, jump, canEscape,
                    string.Join(", ", touching.Select(other => other.name).Distinct())));
            }

            private void Restore(Vector3 feet, Vector3 normal) => Place(feet, true, normal);

            private void Place(Vector3 feet, bool grounded, Vector3 normal)
            {
                if (Get<bool>(_movement, "_jumping")) Call(_movement, "EndPhysicalJump");
                if (_movement.IsClimbing) _movement.GetComponent<Orientation2D>().Unlock(_movement);
                Set(_movement, "_ladder", null);
                Set(_movement, "_verticalSpeed", 0f);
                Set(_movement, "_lastSupportedHeight", -feet.z);
                Set(_movement, "_lastSupportedAt", grounded ? Time.fixedTime : float.NegativeInfinity);
                typeof(TerrainMovement).GetProperty(nameof(TerrainMovement.CurrentAirMove), Any).SetValue(_movement, null);
                _controller.Stop();
                foreach (var (name, value) in new (string, object)[]
                             { (nameof(TerrainBody3D.Position), feet), (nameof(TerrainBody3D.IsGrounded), grounded), (nameof(TerrainBody3D.GroundNormal), normal) })
                    typeof(TerrainBody3D).GetProperty(name, Any).SetValue(_body, value);
                _body.RestorePhysicsPosition();
            }

            private static T Get<T>(object owner, string field) => (T)owner.GetType().GetField(field, Any).GetValue(owner);
            private static void Set(object owner, string field, object value) => owner.GetType().GetField(field, Any).SetValue(owner, value);
            private static void Call(object owner, string method) => owner.GetType().GetMethod(method, Any).Invoke(owner, null);
        }
    }
}
