using System;
using System.Collections;
using System.Collections.Generic;
using Character;
using Core.Tile;
using UnityEngine;

namespace Core.World
{
    /// <summary>The ways a character leaves the ground on the terrain.</summary>
    public enum AirMove
    {
        /// <summary>A jump with the character's momentum.</summary>
        Jump,

        /// <summary>A hop in place, standing still or with nothing to jump onto.</summary>
        Hop,

        /// <summary>A drop down a cliff edge it walked off.</summary>
        Drop,

        /// <summary>The small hop onto the ground above on climbing over the top of a ladder.</summary>
        LadderTop,
    }

    /// <summary>
    /// How a character moves on the terrain: its sprite stands upright on the terrain while its logic stays on XY,
    /// it is stopped at cliffs one level high and drops down them, slows on ramps so its on-screen speed stays steady,
    /// climbs ladders, and jumps or hops on request. It tells listeners when it leaves the ground and touches down.
    /// Runs before other late updates, so a drop has started before anything reads the sprite's height in that frame.
    /// </summary>
    [DefaultExecutionOrder(-10)]
    [RequireComponent(typeof(GameCharacter))]
    public sealed partial class TerrainMovement : MonoBehaviour
    {
        private const string AirShadowName = "Air shadow";

        /// <summary>A jump: seconds in the air, how high it peaks above the take-off point, in tiles, and the share of
        /// the character's speed it keeps while flying.</summary>
        private const float JumpDuration = 0.55f, JumpApex = 1.5f, JumpMomentum = 1f;

        /// <summary>Below this speed, in tiles per second, a jump is a hop in place.</summary>
        private const float MinJumpSpeed = 0.5f;

        /// <summary>A drop down a level: seconds in the air and how high it bumps above the edge it walks off.</summary>
        private const float DropDuration = 0.35f, DropApex = 0.2f;

        /// <summary>A hop in place when there is nothing to jump onto: height in tiles and seconds.</summary>
        private const float HopHeight = 1f, HopDuration = 0.45f;

        /// <summary>Jump buffer: seconds a jump requested too early, still in the air, is kept until it can happen.</summary>
        private const float JumpBuffer = 0.15f;

        /// <summary>Coyote time: seconds after walking off a cliff edge in which a jump still takes off from the edge.</summary>
        private const float CoyoteTime = 0.1f;

        /// <summary>The hop a character makes on climbing over the top of a ladder: height in tiles, seconds.</summary>
        private const float TopHopHeight = 0.25f, TopHopDuration = 0.25f;

        /// <summary>Tiles below a ladder's face where its rail starts: the climbing zone and the step up to it.</summary>
        private const float RailBelow = TerrainGround.ClimbDepth + 0.4f;

        /// <summary>Tiles above a ladder's face where its rail ends, on top of the cliff.</summary>
        private const float RailAbove = 0.6f;

        /// <summary>Points sampled along each side of a character's collider to find higher ground ahead.</summary>
        private const int ClimbProbes = 5;

        /// <summary>Points sampled along the next physics step, so running fast cannot skip a thin corner of a cliff.</summary>
        private const int ClimbSweep = 2;

        /// <summary>Tiles a character may be nudged sideways to slip around a corner of a cliff it walks into straight on.</summary>
        private const float CornerForgiveness = 0.3f;

        /// <summary>Tiles between the sideways shifts tried when slipping around a corner: one pixel.</summary>
        private const float CornerStep = 1f / 16;

        /// <summary>How far ahead the ground is sampled to find the slope under a walking character, in tiles.</summary>
        private const float SlopeProbe = 0.25f;

        private GameCharacter _character;
        private Rigidbody2D _body;
        private BoxCollider2D _box;
        private TerrainGround _ground;
        private TerrainHeightField _heights;

        /// <summary>The character's upright sprite.</summary>
        public UprightSprite Upright { get; private set; }

        /// <summary>The way the character is in the air now, if it is.</summary>
        public AirMove? CurrentAirMove { get; private set; }

        /// <summary>Whether the character walks on the ground: not in the air and not on a ladder.</summary>
        public bool OnGround => _physicalBody == null ? !_jumping && !Upright.InAir && _ladder == null :
            _physicalBody.IsGrounded && _ladder == null;

        internal Vector2 PlanarVelocity => _character.Controller.CurrentVelocity;
        internal bool IsClimbing => _ladder != null;

        /// <summary>Raised when the character leaves the ground.</summary>
        public event Action<AirMove> TookOff;

        /// <summary>Raised when the character touches down, with the way it was in the air.</summary>
        public event Action<AirMove> Landed;

        /// <summary>The ground height under the character's feet in the last frame, to notice it dropping.</summary>
        private float _lastGroundHeight;

        /// <summary>Whether the character is in a jump that owns its movement.</summary>
        private bool _jumping;

        /// <summary>Whether the character was in the air last frame, to notice it landing.</summary>
        private bool _wasInAir;

        /// <summary>When a jump was last requested and not yet made.</summary>
        private float _jumpRequestedAt = float.NegativeInfinity;

        /// <summary>When the character last walked off a cliff edge, and the height of that edge.</summary>
        private float _droppedAt = float.NegativeInfinity, _dropFrom;

        /// <summary>The ladder whose rail the character is on, if any.</summary>
        private Vector2Int? _ladder;

        /// <summary>Where the character's feet were the last time it was steered, in map coordinates.</summary>
        private Vector2 _lastFeet;

        /// <summary>The one-way ledges along one-level cliffs (<see cref="Scenery.CreateCliffCollision"/>), which jumps pass.</summary>
        private IReadOnlyList<Collider2D> _ledges;

        /// <summary>
        /// Stands the character's animated sprite upright on the ground, gives it an air shadow, and takes over steering
        /// and constraining its controller.
        /// </summary>
        public void Bind(TerrainGround ground, IReadOnlyList<Collider2D> ledges,
            Material spriteMaterial, Sprite[] airShadows, Material shadowMaterial, MeshCollider terrainCollision)
        {
            _ledges = ledges;
            ReadCharacterBody();
            _ground = ground;
            _heights = ground.Heights;

            var animator = GetComponentInChildren<Animator>(true);
            var graphics = animator ? animator.GetComponent<SpriteRenderer>() : null;
            if (!graphics || graphics.transform == transform)
                throw new InvalidOperationException($"Character '{name}' needs its animated sprite on a child object.");
            var upright = graphics.GetComponent<UprightSprite>();
            if (!upright) upright = graphics.gameObject.AddComponent<UprightSprite>();
            upright.Bind(ground, spriteMaterial, MapManager.TileVisualOffset);
            var shadow = transform.Find(AirShadowName)?.GetComponent<SpriteRenderer>();
            if (!shadow)
            {
                shadow = new GameObject(AirShadowName, typeof(SpriteRenderer)).GetComponent<SpriteRenderer>();
                shadow.transform.SetParent(transform, false);
                shadow.sharedMaterial = shadowMaterial;
            }

            upright.SetAirShadow(shadow, airShadows);
            Upright = upright;

            if (terrainCollision)
            {
                BindPhysicalMovement(terrainCollision);
                return;
            }

            // Steering runs in the physics step, so the ground point follows the body, which leads the transform.
            _steer = velocity => Steer(PhysicsGroundPoint(), velocity);
            // Jumps fly over one-level cliffs and ladders climb through them; otherwise the character stops at them.
            _constrain = velocity => _jumping || _ladder != null
                ? velocity
                : BlockClimbs(PhysicsGroundPoint() - MapManager.TileVisualOffset, velocity);
            _character.Controller.Steer = _steer;
            _character.Controller.Constrain = _constrain;
            _lastGroundHeight = _ground.GroundHeight(upright.GroundPoint - MapManager.TileVisualOffset);
        }

        private Func<Vector2, Vector2> _steer, _constrain;

        private void ReadCharacterBody()
        {
            _character = GetComponent<GameCharacter>();
            _body = GetComponent<Rigidbody2D>();
            _box = GetComponent<BoxCollider2D>();
            if (!_body || !_box) throw new InvalidOperationException($"Character '{name}' needs a body and a box collider.");
        }

        // Hands the controller back, unless a newer movement, e.g. of the next generated location, has taken it over.
        private void OnDestroy()
        {
            if (!_character) return;
            UnbindPhysicalMovement();
            if (_character.Controller.Steer == _steer) _character.Controller.Steer = null;
            if (_character.Controller.Constrain == _constrain) _character.Controller.Constrain = null;
            if (_ladder != null) _character.Orientation.Unlock(this);
        }

        /// <summary>The ground point of the body, which leads the transform in the physics step.</summary>
        private Vector2 PhysicsGroundPoint() => _body.position + Upright.GroundPoint - (Vector2)transform.position;

        /// <summary>Asks the character to jump: now if it can, or as soon as it can within the jump buffer.</summary>
        public void RequestJump()
        {
            if (!UsesFlatGround && (_jumping || !_character.Controller.IsMovementOwned)) _jumpRequestedAt = Time.time;
        }

        private void Update()
        {
            if (Time.time - _jumpRequestedAt <= JumpBuffer && (_physicalBody == null ? Jump() : BeginPhysicalJump()))
                _jumpRequestedAt = float.NegativeInfinity;
        }

        private void LateUpdate()
        {
            if (_physicalBody != null)
            {
                if (!UsesFlatGround) UpdatePhysicalPose();
                return;
            }
            // Walking off a cliff one level high drops the character down along a short arc.
            var groundHeight = _ground.GroundHeight(Upright.GroundPoint - MapManager.TileVisualOffset);
            if (!_jumping && _lastGroundHeight - groundHeight > 0.5f)
            {
                Upright.Leap(_lastGroundHeight, groundHeight, DropApex, DropDuration);
                _droppedAt = Time.time;
                _dropFrom = _lastGroundHeight;
                TakeOff(AirMove.Drop);
            }
            _lastGroundHeight = groundHeight;

            var inAir = Upright.InAir;
            if (_wasInAir && !inAir && CurrentAirMove is { } move)
            {
                CurrentAirMove = null;
                Landed?.Invoke(move);
            }
            _wasInAir = inAir;
        }

        private void TakeOff(AirMove move)
        {
            CurrentAirMove = move;
            TookOff?.Invoke(move);
        }

        /// <summary>
        /// Jumps with the character's momentum: it flies on in the direction it moves, at <see cref="JumpMomentum"/> of
        /// its speed, for <see cref="JumpDuration"/>, so running jumps further than walking. The path is swept with its
        /// collider and the jump stops short of anything solid; cliffs one level high, which steering stops it walking
        /// up, have no collider and are passed in the air, where steering is off. It lands on the ground where it ends
        /// up, which may be up to one level higher. Standing still, on a ladder, or with only higher ground ahead, it hops
        /// in place. Just after walking off a cliff edge (coyote time) it still jumps, from the edge's height.
        /// </summary>
        /// <returns>Whether it jumped or hopped; not while something else (a cutscene) drives the character, nor in the
        /// air already.</returns>
        private bool Jump()
        {
            var coyote = Time.time - _droppedAt <= CoyoteTime;
            if (_jumping || (Upright.InAir && !coyote) || _character.Controller.IsMovementOwned) return false;
            var velocity = _body.linearVelocity;
            if (_ladder != null || velocity.magnitude < MinJumpSpeed) return HopInPlace(coyote);

            var direction = velocity.normalized;
            var distance = velocity.magnitude * JumpMomentum * JumpDuration;
            var hits = new RaycastHit2D[16];
            var count = _body.Cast(direction, hits, distance);
            for (var i = 0; i < count; i++)
            {
                // Ledges are flown over, like the one-level cliffs they line.
                if (hits[i].collider.isTrigger || hits[i].collider.usedByEffector) continue;
                distance = Mathf.Min(distance, Mathf.Max(0, hits[i].distance - 0.02f));
            }

            var feet = Upright.GroundPoint - MapManager.TileVisualOffset;
            var from = coyote ? _dropFrom : _ground.GroundHeight(feet);
            var to = _ground.GroundHeight(feet + direction * distance);
            if (to - from > 1.5f) return HopInPlace(coyote);

            _droppedAt = float.NegativeInfinity;
            StartCoroutine(JumpRoutine(direction, distance / JumpDuration, from, to));
            return true;
        }

        /// <summary>Lets the character's collider pass the one-way ledges, as in a jump, or be stopped by them again.</summary>
        private void PassLedges(bool pass)
        {
            foreach (var ledge in _ledges) Physics2D.IgnoreCollision(_box, ledge, pass);
        }

        /// <summary>Hops in place, unless already dropping off an edge, where a hop would start from the lower ground.</summary>
        private bool HopInPlace(bool dropping)
        {
            if (dropping) return false;
            Upright.Hop(HopHeight, HopDuration);
            TakeOff(AirMove.Hop);
            return true;
        }

        private IEnumerator JumpRoutine(Vector2 direction, float speed, float from, float to)
        {
            _jumping = true;
            var controller = _character.Controller;
            controller.ClaimMovement(this);
            controller.SetOwnedMovementInput(this, direction, speed, immediateAcceleration: true);
            Upright.Leap(from, to, JumpApex, JumpDuration);
            TakeOff(AirMove.Jump);
            PassLedges(true);
            yield return new WaitForSeconds(JumpDuration);
            PassLedges(false);
            // Landing hands control back at full speed, so a character still running carries on without slowing.
            controller.ReleaseMovement(this, keepVelocity: true);
            _lastGroundHeight = _ground.GroundHeight(Upright.GroundPoint - MapManager.TileVisualOffset);
            _jumping = false;
        }

        /// <summary>
        /// A character walking at a ladder (up from below the face, down from above it) gets on its rail: it is pinned
        /// to the ladder's centre, so its collider fits the opening, and moves only up or down until it leaves the rail
        /// at either end. Climbing rises one level per <see cref="TerrainGround.ClimbDepth"/> tiles, so the speed
        /// keeps the on-screen speed steady as on ramps. Off the rail the speed follows <see cref="SlopeSpeedScale"/>.
        /// </summary>
        private Vector2 Steer(Vector2 groundPoint, Vector2 velocity)
        {
            // A jump flies straight to its landing.
            if (_jumping) return velocity;
            var feet = groundPoint - MapManager.TileVisualOffset;
            if (_ladder == null && Mathf.Abs(velocity.y) > Mathf.Abs(velocity.x)
                                && _ground.TryLadder(feet, RailBelow, RailAbove, out var reached))
            {
                var top = reached.y + 1;
                if (velocity.y > 0 ? feet.y < top : feet.y >= top)
                {
                    _ladder = reached;
                    _lastFeet = feet;
                    // On a ladder the character faces the cliff, climbing up or down.
                    _character.Orientation.Lock(this, Vector2.up);
                }
            }

            if (_ladder is { } ladder)
            {
                if (_ground.TryLadder(feet, RailBelow, RailAbove, out var still) && still == ladder)
                {
                    // Climbing over the top edge, the character hops onto the ground above.
                    var top = ladder.y + 1;
                    if (_lastFeet.y < top && feet.y >= top && velocity.y > 0)
                    {
                        Upright.Hop(TopHopHeight, TopHopDuration);
                        TakeOff(AirMove.LadderTop);
                    }
                    _lastFeet = feet;
                    _body.position += new Vector2(ladder.x + 0.5f - feet.x, 0);
                    var vertical = Mathf.Abs(velocity.y) < 0.01f ? 0 : Mathf.Sign(velocity.y) * velocity.magnitude;
                    if (_ground.TryClimbZone(feet, out _)) vertical /= 1 + 1 / TerrainGround.ClimbDepth;
                    return new Vector2(0, vertical);
                }

                _ladder = null;
                _character.Orientation.Unlock(this);
            }

            return velocity * SlopeSpeedScale(groundPoint, velocity.normalized);
        }

        /// <summary>
        /// Stops a character walking up a cliff one level high, which has no collider so that characters can drop down
        /// it. Applied to its actual velocity every physics step (<see cref="Controller2D.Constrain"/>), so momentum
        /// cannot carry it in: each axis of the movement is dropped when its feet, or the side of the character's
        /// collider leading along it, would climb onto ground more than half a level above its feet anywhere along the
        /// next physics step (swept, so a fast run cannot skip a thin corner), so it slides along the cliff as along a
        /// wall and stops where a collider would. A diagonal step that climbs a corner although each axis alone does
        /// not keeps only its main axis. Ground the collider already lies over does not hold it back, so a character
        /// that has just dropped off a diagonal edge can always walk on. Moving onto lower ground is never stopped.
        /// </summary>
        private Vector2 BlockClimbs(Vector2 feet, Vector2 velocity)
        {
            var centre = _body.position + _box.offset - MapManager.TileVisualOffset;
            var half = _box.size * 0.5f;
            var limit = _ground.GroundHeight(feet) + 0.5f;
            var step = velocity * Time.fixedDeltaTime;
            var blockX = step.x != 0 && Climbs(Vector2.zero, new Vector2(step.x, 0));
            var blockY = step.y != 0 && Climbs(Vector2.zero, new Vector2(0, step.y));
            // Each axis alone may be clear while the diagonal step between them climbs a corner of the cliff: then the
            // character keeps only its main axis and slides along the edge.
            if (!blockX && !blockY && step.x != 0 && step.y != 0 && Climbs(Vector2.zero, step))
            {
                if (Mathf.Abs(step.x) >= Mathf.Abs(step.y)) blockY = true;
                else blockX = true;
            }

            // Walking straight into a corner of the cliff, slip sideways around it as Controller2D does at walls.
            var speed = velocity.magnitude;
            var straightX = Mathf.Abs(velocity.y) <= 0.1f * Mathf.Abs(velocity.x);
            var straightY = Mathf.Abs(velocity.x) <= 0.1f * Mathf.Abs(velocity.y);
            if ((blockX && straightX) || (blockY && straightY))
            {
                var forward = blockX ? new Vector2(step.x, 0) : new Vector2(0, step.y);
                var side = blockX ? Vector2.up : Vector2.right;
                for (var shift = CornerStep; shift <= CornerForgiveness + 0.0001f; shift += CornerStep)
                foreach (var sign in new[] { 1f, -1f })
                {
                    var offset = side * (sign * shift);
                    // The slip moves a whole step sideways, which may be further than the shift that clears the corner.
                    var slip = side * (sign * Mathf.Max(shift, speed * Time.fixedDeltaTime));
                    if (Climbs(Vector2.zero, slip) || Climbs(offset, forward)) continue;
                    return side * (sign * speed);
                }
            }

            if (blockX) velocity.x = 0;
            if (blockY) velocity.y = 0;
            return velocity;

            // Whether the move, with the collider shifted by the offset, would climb ground too high anywhere along it:
            // the feet, and points along the collider's leading side, swept along the move. A point only climbs where
            // the move takes it higher; ground the collider already lies over, e.g. just after dropping off a diagonal
            // edge, does not hold it back.
            bool Climbs(Vector2 offset, Vector2 move)
            {
                var direction = move.normalized;
                var middle = centre + offset + Vector2.Scale(direction, half);
                var spread = new Vector2(Mathf.Abs(direction.y) * half.x, Mathf.Abs(direction.x) * half.y);
                for (var i = 0; i <= ClimbProbes; i++)
                {
                    var start = i == ClimbProbes ? feet + offset : middle + spread * Mathf.Lerp(-0.98f, 0.98f, i / (ClimbProbes - 1f));
                    var from = _ground.GroundHeight(start);
                    for (var s = 1; s <= ClimbSweep; s++)
                    {
                        var to = _ground.GroundHeight(start + move * ((float)s / ClimbSweep));
                        if (to > limit && to > from + 0.01f) return true;
                    }
                }

                return false;
            }
        }

        /// <summary>
        /// Keeps a character's on-screen speed constant on ramps. Height h shows h higher on screen, so walking along a
        /// direction that climbs or descends m levels per tile moves the sprite by (d.x, d.y + m) on screen per tile;
        /// the speed is divided by that length. Height changes too steep for a ramp are cliffs the character cannot cross
        /// and count as flat.
        /// </summary>
        private float SlopeSpeedScale(Vector2 ground, Vector2 direction)
        {
            var origin = MapManager.TileVisualOffset;
            var here = _heights.GroundHeight(ground - origin);
            var ahead = _heights.GroundHeight(ground + direction * SlopeProbe - origin);
            var climb = (ahead - here) / SlopeProbe;
            if (Mathf.Abs(climb) > 1.01f) return 1;
            return 1 / new Vector2(direction.x, direction.y + climb).magnitude;
        }
    }
}
