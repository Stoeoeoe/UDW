using System;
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

        /// <summary>A hop in place, standing still.</summary>
        Hop,

        /// <summary>A drop down a cliff edge it walked off.</summary>
        Drop,

        /// <summary>The small hop onto the ground above on climbing over the top of a ladder.</summary>
        LadderTop,

        /// <summary>Grabbing and pulling up onto a cliff ledge from a jump.</summary>
        PullUp,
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

        /// <summary>Below this speed, in tiles per second, a jump without a pressed direction is a hop in place.</summary>
        private const float MinJumpSpeed = 0.5f;

        /// <summary>A hop in place: height in tiles and seconds.</summary>
        private const float HopHeight = 1f, HopDuration = 0.45f;

        /// <summary>Jump buffer: seconds a jump requested too early, still in the air, is kept until it can happen.</summary>
        private const float JumpBuffer = 0.15f;

        /// <summary>Coyote time: seconds after walking off a cliff edge in which a jump still takes off from the edge.</summary>
        private const float CoyoteTime = 0.1f;

        /// <summary>Tiles below a ladder's face where its rail starts: the climbing zone and the step up to it.</summary>
        private const float RailBelow = TerrainGround.ClimbDepth + 0.4f;

        /// <summary>Tiles above a ladder's face where its rail ends, on top of the cliff.</summary>
        private const float RailAbove = 0.6f;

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
        public bool OnGround => _physicalBody.IsGrounded;

        internal Vector2 PlanarVelocity => _character.Controller.CurrentVelocity;
        internal bool IsClimbing => _ladder != null;

        /// <summary>Raised when the character leaves the ground.</summary>
        public event Action<AirMove> TookOff;

        /// <summary>Raised when the character touches down, with the way it was in the air.</summary>
        public event Action<AirMove> Landed;

        /// <summary>Whether the character is in a jump that owns its movement.</summary>
        private bool _jumping;

        /// <summary>When a jump was last requested and not yet made.</summary>
        private float _jumpRequestedAt = float.NegativeInfinity;

        /// <summary>The ladder whose rail the character is on, if any.</summary>
        private Vector2Int? _ladder;

        /// <summary>
        /// Stands the character's animated sprite upright on the ground, gives it an air shadow, and takes over steering
        /// and constraining its controller.
        /// </summary>
        public void Bind(TerrainGround ground, Material spriteMaterial, Sprite[] airShadows,
            Material shadowMaterial, MeshCollider terrainCollision)
        {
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

            BindPhysicalMovement(terrainCollision);
        }

        private void ReadCharacterBody()
        {
            _character = GetComponent<GameCharacter>();
            _body = GetComponent<Rigidbody2D>();
            _box = GetComponent<BoxCollider2D>();
            if (!_body || !_box) throw new InvalidOperationException($"Character '{name}' needs a body and a box collider.");
        }

        private void OnDestroy()
        {
            if (_character) UnbindPhysicalMovement();
        }

        /// <summary>Asks the character to jump: now if it can, or as soon as it can within the jump buffer.</summary>
        public void RequestJump()
        {
            if (!UsesFlatGround && (_jumping || !_character.Controller.IsMovementOwned)) _jumpRequestedAt = Time.time;
        }

        private void Update()
        {
            if (Time.time - _jumpRequestedAt <= JumpBuffer && BeginPhysicalJump())
                _jumpRequestedAt = float.NegativeInfinity;
            ApplyInterpolatedVisualPosition();
        }

        private void LateUpdate()
        {
            var visual = ApplyInterpolatedVisualPosition();
            if (!UsesFlatGround && _physicalBody != null) UpdatePhysicalPose(visual);
        }

        private void TakeOff(AirMove move)
        {
            CurrentAirMove = move;
            TookOff?.Invoke(move);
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
