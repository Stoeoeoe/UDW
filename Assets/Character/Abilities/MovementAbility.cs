using Core.World;
using Input;
using MoreMountains.Tools;
using UnityEngine;
using VContainer;

namespace Character.Abilities
{
    /// <summary>
    /// Reads move input, drives Controller2D and Orientation2D, sets character movement state,
    /// and plays footstep sounds. On terrain (<see cref="TerrainMovement"/>) the jump input makes the character jump.
    /// </summary>
    public class MovementAbility : CharacterAbility
    {
        [Inject] private InputManager _inputManager;

        [Header("Footsteps")]
        [Tooltip("World units travelled between footsteps.")]
        [SerializeField] float strideLength = 1.6f;
        [SerializeField] float footstepVolume = 0.5f;

        float _strideDistance;
        Vector2 _lastPosition;
        bool _wasMoving;
        float _blockedFor;
        Vector2 _lastInput;

        /// <summary>Below this speed, in tiles per second, a character pressing a direction counts as blocked.</summary>
        const float BlockedSpeed = 0.5f;

        /// <summary>Seconds a character must be blocked before it stands, and free before it walks on, so neither starting to
        /// walk nor pushing into a corner flickers.</summary>
        const float BlockedTimeToStand = 0.1f;

        public override void Tick()
        {
            // Let terrain keep a jump pressed just before the current jump lands.
            Character.TryGetComponent<TerrainMovement>(out var terrain);
            if (_inputManager.JumpPressed && AbilityAuthorized && terrain)
                terrain.RequestJump();

            // An action such as cutscene walking supplies movement and facing while it owns the controller.
            if (Controller.IsMovementOwned) return;

            if (!AbilityAuthorized)
            {
                Controller.Stop();
                return;
            }

            var input   = _inputManager.Move;
            bool run    = _inputManager.RunHeld;
            float speed = run ? Character.Attributes.RunSpeed : Character.Attributes.WalkSpeed;
            if (Character.PerformPrimaryAction is { } primary) speed *= primary.SwordMovementFactor;

            Controller.SetMovementInput(input, speed);
            Orientation.UpdateFromInput(input);

            bool moving = input.sqrMagnitude > 0.01f;
            // Pushing against a wall is not moving: the character stands facing it instead of walking in place.
            bool climbing = terrain && terrain.IsClimbing;
            bool blocked = Controller.CurrentVelocity.sqrMagnitude < BlockedSpeed * BlockedSpeed;
            _blockedFor = !moving || climbing || input != _lastInput ? 0
                : Mathf.Clamp(_blockedFor + (blocked ? Time.deltaTime : -Time.deltaTime), 0, 2 * BlockedTimeToStand);
            _lastInput = input;
            if (_blockedFor >= BlockedTimeToStand) moving = false;
            var state = !moving ? MovementState.Idle
                      : run     ? MovementState.Running
                                : MovementState.Walking;
            Character.SetMovementState(state);

            HandleFootsteps(state);
        }

        // Steps are paced by distance actually travelled, so they follow speed ramps and stop against walls.
        void HandleFootsteps(MovementState state)
        {
            var position = (Vector2)transform.position;
            bool moving = state is MovementState.Walking or MovementState.Running;
            bool wasMoving = _wasMoving;
            _wasMoving = moving;
            if (!moving)
            {
                _strideDistance = 0f;
                _lastPosition = position;
                return;
            }

            // First step lands half a stride after starting to move, not instantly.
            var travel = position - _lastPosition;
            if (!wasMoving) _strideDistance = strideLength * 0.5f;
            else _strideDistance += travel.magnitude;
            _lastPosition = position;
            if (_strideDistance < strideLength) return;
            _strideDistance -= strideLength;

            Character.NotifyFootstep(travel.normalized);
            var surfaceSound = Character.TryGetComponent<MovementEffects>(out var effects)
                ? effects.CurrentFootstepSound()
                : Character.Tiles.Current?.TerrainData?.SurfaceSound;
            var sound = state == MovementState.Walking ? surfaceSound?.walkSound : surfaceSound?.runSound;
            if (sound == null) return; // Surfaces without a clip are silent.

            float pitch = Random.Range(Mathf.Min(surfaceSound.minPitch, surfaceSound.maxPitch),
                                       Mathf.Max(surfaceSound.minPitch, surfaceSound.maxPitch));
            MMSoundManagerSoundPlayEvent.Trigger(sound, MMSoundManager.MMSoundManagerTracks.Sfx,
                transform.position, false, pitch: pitch, volume: footstepVolume * surfaceSound.volume);
        }
    }
}
