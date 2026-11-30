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

        public Vector2 CurrentVelocity => _rb.linearVelocity;

        /// <summary>
        /// Last non-zero movement direction. Used by Orientation2D and tile queries.
        /// </summary>
        public Vector2 CurrentDirection { get; private set; } = Vector2.down;

        Rigidbody2D _rb;
        Vector2 _movementInput;
        float _maxSpeed;
        object _movementOwner;
        bool _immediateAcceleration;

        public bool IsMovementOwned => _movementOwner != null;

        /// <summary>
        /// Optional steering by the world the actor walks in: turns the velocity the input asks for into the one the
        /// ground allows at the current position (the pixel world keeps on-screen speed constant on ramps and lets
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

        void Awake() => _rb = GetComponent<Rigidbody2D>();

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
            if (Steer != null && target != Vector2.zero)
            {
                var steered = Steer(target);
                SpeedFactor = steered.magnitude / target.magnitude;
                target = steered;
            }
            float rate = _movementInput.sqrMagnitude > 0.01f ? _acceleration : _deceleration;
            _rb.linearVelocity = _immediateAcceleration
                ? target : Vector2.MoveTowards(_rb.linearVelocity, target, rate * Time.fixedDeltaTime);
            if (Constrain != null) _rb.linearVelocity = Constrain(_rb.linearVelocity);

            if (_rb.linearVelocity.sqrMagnitude > 0.01f)
                CurrentDirection = _rb.linearVelocity.normalized;
        }

        /// <summary>Stops all movement, including owned movement, without releasing its owner.</summary>
        public void Stop()
        {
            _movementInput = Vector2.zero;
            _rb.linearVelocity = Vector2.zero;
        }

        public void ApplyImpulse(Vector2 force) => _rb.AddForce(force, ForceMode2D.Impulse);
    }
}
