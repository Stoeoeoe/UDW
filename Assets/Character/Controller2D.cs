using System;
using UnityEngine;

namespace Character
{
    /// <summary>
    /// Thin physics controller. Drives Rigidbody2D velocity based on input set by abilities.
    /// </summary>
    [RequireComponent(typeof(Rigidbody2D))]
    public class Controller2D : MonoBehaviour
    {
        [SerializeField] float _acceleration = 60f;
        [SerializeField] float _deceleration = 60f;

        [Tooltip("Acceleration while the input points against the current movement, so turning around is snappy; " +
                 "a right-angle turn gets half of the extra, moving straight on none.")]
        [SerializeField] float _turnaroundAcceleration = 150f;

        [Tooltip("Tiles the actor may be nudged sideways to slip around a corner it walks into straight on (0 = none).")]
        [SerializeField] float _cornerForgiveness = 0.3f;

        /// <summary>Tiles between the sideways shifts tried when slipping around a corner: one pixel.</summary>
        const float CornerStep = 1f / 16;

        /// <summary>Tiles ahead an obstacle must be within to count as walked into.</summary>
        const float CornerLookAhead = 0.1f;

        public Vector2 CurrentVelocity => MoveOnTerrain == null ? _rb.linearVelocity : _terrainVelocity;

        /// <summary>
        /// Last non-zero movement direction. Used by Orientation2D and tile queries.
        /// </summary>
        public Vector2 CurrentDirection { get; private set; } = Vector2.down;

        Rigidbody2D _rb;
        Vector2 _movementInput;
        float _maxSpeed;
        object _movementOwner;
        bool _immediateAcceleration;
        Vector2 _terrainVelocity;

        internal Func<Vector2, Vector2> MoveOnTerrain { get; set; }

        public bool IsMovementOwned => _movementOwner != null;

        /// <summary>
        /// Optional steering by the world the actor walks in: turns the velocity the input asks for into the one the
        /// ground allows at the current position (terrain movement keeps on-screen speed constant on ramps and lets
        /// ladders be climbed only up and down). Null leaves the velocity as it is.
        /// </summary>
        public Func<Vector2, Vector2> Steer { get; set; }

        /// <summary>
        /// Optional limit by the world on the actor's actual velocity, applied every physics step after acceleration,
        /// with or without input, e.g. stopping it at once against a cliff the world treats as a wall, which gradual
        /// deceleration would carry it into. Null leaves the velocity as it is.
        /// </summary>
        public Func<Vector2, Vector2> Constrain { get; set; }

        /// <summary>How fast the actor moves compared with what its input asked for (1 without steering), so the walk
        /// cycle can keep pace.</summary>
        public float SpeedFactor { get; private set; } = 1;

        BoxCollider2D _box;

        void Awake()
        {
            _rb = GetComponent<Rigidbody2D>();
            _box = GetComponent<BoxCollider2D>();
        }

        /// <summary>Called by the MovementAbility each Update to set desired direction and speed.</summary>
        public void SetMovementInput(Vector2 input, float maxSpeed)
        {
            if (IsMovementOwned)
                throw new InvalidOperationException("Ordinary input cannot overwrite owned movement.");
            _movementInput = input;
            _maxSpeed = maxSpeed;
        }

        /// <summary>Gives one action control of movement until it calls ReleaseMovement.</summary>
        public void ClaimMovement(object owner)
        {
            if (owner == null) throw new ArgumentNullException(nameof(owner));
            if (IsMovementOwned) throw new InvalidOperationException("Character movement already has an owner.");
            Stop();
            _movementOwner = owner;
        }

        public void SetOwnedMovementInput(object owner, Vector2 input, float maxSpeed, bool immediateAcceleration = false)
        {
            RequireMovementOwner(owner);
            _movementInput = input;
            _maxSpeed = maxSpeed;
            _immediateAcceleration = immediateAcceleration;
        }

        /// <summary>Stops the actor and gives ordinary movement control back.</summary>
        /// <param name="keepVelocity">Hand control back without stopping, so ordinary input carries the actor on,
        /// e.g. landing from a jump while still running.</param>
        public void ReleaseMovement(object owner, bool keepVelocity = false)
        {
            RequireMovementOwner(owner);
            if (keepVelocity) _movementInput = Vector2.zero;
            else Stop();
            _movementOwner = null;
            _immediateAcceleration = false;
        }

        private void RequireMovementOwner(object owner)
        {
            if (owner == null) throw new ArgumentNullException(nameof(owner));
            if (!ReferenceEquals(owner, _movementOwner))
                throw new InvalidOperationException("Only the current movement owner can drive or release the actor.");
        }

        void FixedUpdate()
        {
            Vector2 target = _movementInput.normalized * _maxSpeed;
            SpeedFactor = 1;
            if (MoveOnTerrain == null && !IsMovementOwned) target = SlipAroundCorner(target);
            if (Steer != null && (target != Vector2.zero || MoveOnTerrain != null))
            {
                var steered = Steer(target);
                if (target != Vector2.zero) SpeedFactor = steered.magnitude / target.magnitude;
                target = steered;
            }
            float rate = _movementInput.sqrMagnitude > 0.01f ? _acceleration : _deceleration;
            // Turning: the more the target turns away from the current movement, the faster the velocity swings over,
            // fully when turning around, half at a right angle.
            var velocity = CurrentVelocity;
            if (target != Vector2.zero && velocity.sqrMagnitude > 0.01f)
            {
                var turn = 0.5f - 0.5f * Vector2.Dot(velocity.normalized, target.normalized);
                rate = Mathf.Lerp(rate, _turnaroundAcceleration, turn);
            }

            velocity = _immediateAcceleration ? target : Vector2.MoveTowards(velocity, target, rate * Time.fixedDeltaTime);
            if (MoveOnTerrain != null)
                _terrainVelocity = MoveOnTerrain(velocity);
            else
                _rb.linearVelocity = Constrain == null ? velocity : Constrain(velocity);

            if (CurrentVelocity.sqrMagnitude > 0.01f)
                CurrentDirection = CurrentVelocity.normalized;
        }

        /// <summary>
        /// Corner forgiveness: walking straight along one axis into an obstacle that a sideways shift of up to
        /// <c>_cornerForgiveness</c> would clear, the actor moves sideways towards the nearer free side until the way
        /// ahead is open, so it slips around a corner it only clips instead of stopping dead. Diagonal movement already
        /// slides along walls and is left alone.
        /// </summary>
        Vector2 SlipAroundCorner(Vector2 target)
        {
            if (!_box || _cornerForgiveness <= 0 || target == Vector2.zero) return target;
            float along = Mathf.Abs(target.x), across = Mathf.Abs(target.y);
            if (Mathf.Min(along, across) > 0.1f * Mathf.Max(along, across)) return target;
            var forward = along > across ? new Vector2(Mathf.Sign(target.x), 0) : new Vector2(0, Mathf.Sign(target.y));
            var side = new Vector2(forward.y, forward.x);
            var look = Mathf.Max(CornerLookAhead, target.magnitude * Time.fixedDeltaTime);
            if (!Blocked(Vector2.zero, forward, look)) return target;

            for (var shift = CornerStep; shift <= _cornerForgiveness + 0.0001f; shift += CornerStep)
            foreach (var sign in new[] { 1f, -1f })
            {
                var offset = side * (sign * shift);
                if (Blocked(Vector2.zero, side * sign, shift) || Blocked(offset, forward, look)) continue;
                return side * (sign * target.magnitude);
            }

            return target;
        }

        /// <summary>Whether the actor's box, moved by the offset, would hit something solid within the distance.</summary>
        bool Blocked(Vector2 offset, Vector2 direction, float distance)
        {
            var hits = Physics2D.BoxCastAll(_rb.position + _box.offset + offset, _box.size, 0, direction, distance,
                Physics2D.GetLayerCollisionMask(gameObject.layer));
            foreach (var hit in hits)
            {
                if (hit.collider.isTrigger || hit.rigidbody == _rb) continue;
                // Surfaces merely touched from the side do not stop movement in this direction.
                if (Vector2.Dot(hit.normal, direction) > -0.01f) continue;
                return true;
            }

            return false;
        }

        /// <summary>Stops all movement, including owned movement, without releasing its owner.</summary>
        public void Stop()
        {
            _movementInput = Vector2.zero;
            _terrainVelocity = Vector2.zero;
            _rb.linearVelocity = Vector2.zero;
        }

        public void ApplyImpulse(Vector2 force) => _rb.AddForce(force, ForceMode2D.Impulse);
    }
}
