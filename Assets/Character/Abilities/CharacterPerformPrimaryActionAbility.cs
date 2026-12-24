using System;
using Animancer;
using Core.Context;
using Core.Items;
using Core.Location;
using Input;
using Interaction;
using Interaction.Tools;
using MoreMountains.Tools;
using UnityEngine;
using UnityEngine.EventSystems;
using VContainer;

namespace Character.Abilities
{
    public class CharacterPerformPrimaryActionAbility : CharacterAbility
    {
        [Inject] private InputManager _inputManager;

        public ActionExecutor ActionExecutor { get; internal set; }
        [Inject] private PlayerInteractionContext _context;
        private bool _suppressPrimaryUntilRelease;
        private AnimancerState _swordSwing;
        private SwordItem _swingSword;
        private Vector2 _swordFacing;
        private bool _swordContactChecked;
        private bool _swordFollowUp;
        private float _swordResumeTime;
        private const float SwordSpeed = 1.45f;
        private const float SwordContactFrame = 0.5f;
        private const float SwordBufferStarts = 0.72f;
        private const float SwordHitPause = 0.045f;
        private const int SwordDamage = 10;

        internal float SwordMovementFactor => Character.Animator.IsPlayingSwordSwing(_swordSwing) &&
            _swordSwing.NormalizedTime is >= 0.25f and < 0.68f ? 0.45f : 1f;
        // How the running attempt sees each moment: only the target its button chose, or none for a tool.
        private Func<PlayerInteractionContextSnapshot, PlayerInteractionContextSnapshot> _attemptView = snapshot => snapshot;

        protected override void Awake()
        {
            base.Awake();
            ActionExecutor = new ActionExecutor(
                Character,
                () => _attemptView(_context.CurrentSnapshot)
            );
            _context.OnContextChanged += HandleContextChanged;
        }

        private void OnDestroy()
        {
            _context.OnContextChanged -= HandleContextChanged;
        }

        private void OnDisable()
        {
            if (ActionExecutor != null) InterruptAction();
        }

        private void HandleContextChanged(PlayerInteractionContextSnapshot snapshot)
        {
            if (!snapshot.CanInteractWithWorld) _suppressPrimaryUntilRelease = true;
            if (!snapshot.CanInteractWithWorld && (_swordSwing != null || ActionExecutor.State == ActionExecutionState.Preparing))
                InterruptAction();
        }

        public override void Tick()
        {
            var snapshot = _context.CurrentSnapshot;
            var input = _inputManager;
            if (!snapshot.CanInteractWithWorld)
            {
                if (ActionExecutor.State == ActionExecutionState.Preparing) InterruptAction();
                return;
            }
            if (_suppressPrimaryUntilRelease)
            {
                if (input.PerformPrimaryActionHeld) return;
                _suppressPrimaryUntilRelease = false;
            }
            var pointerOverUI = EventSystem.current && EventSystem.current.IsPointerOverGameObject();

            // Always allow release to continue from prepare so the executor doesn't get stuck
            // if the player moves the cursor over UI while holding the button.
            if (input.PerformPrimaryActionReleased && ActionExecutor.State == ActionExecutionState.Preparing)
            {
                ActionExecutor.ContinueFromPrepare();
            }

            // If ability isn't authorized (e.g. character frozen), we still want to allow
            // the release input to be processed so ContinueFromPrepare can be called while
            // the ActionExecutor is in Preparing. Otherwise the executor can get stuck.
            if (!AbilityAuthorized && ActionExecutor.State != ActionExecutionState.Preparing)
            {
                EndSwordSwing();
                return;
            }

            // Only block starting a new action when the pointer is over UI.
            if (!ActionExecutor.IsIdle) return;
            var sword = Character.CurrentlyHeldItem as SwordItem;
            var attackPressed = !pointerOverUI && !input.InteractDown && input.PerformPrimaryActionDown;
            if (_swordSwing != null && TickSwordSwing(sword, attackPressed)) return;
            if (pointerOverUI) return;
            if (attackPressed && sword)
            {
                StartSwordSwing(sword);
                return;
            }
            var view = ChooseAttempt(snapshot, input.InteractDown, input.InteractFromMouse, input.PerformPrimaryActionDown);
            if (view == null) return;
            var action = Character.ActionRegistry.GetActionForMode(view(snapshot).Mode);
            if (action) RunAction(action, view);
        }

        private void StartSwordSwing(SwordItem sword)
        {
            _swordSwing = Character.Animator.PlaySwordSwing();
            if (_swordSwing == null) return; // An occupied animation still owns playback.
            _swingSword = sword;
            _swordSwing.Speed = SwordSpeed;
            var facing = Orientation.FacingDirection;
            _swordFacing = MeleeFootprint.Cardinal(facing);
            PlaySwordSound(sword.SwingSound, 0.65f);
        }

        private bool TickSwordSwing(SwordItem sword, bool attackPressed)
        {
            if (sword != _swingSword || !Character.Animator.IsPlayingSwordSwing(_swordSwing))
            {
                EndSwordSwing();
                return false;
            }

            if (_swordResumeTime > Time.time) return true;
            _swordSwing.Speed = SwordSpeed;
            var phase = _swordSwing.NormalizedTime;
            if (phase >= SwordBufferStarts && attackPressed) _swordFollowUp = true;
            if (!_swordContactChecked && phase >= SwordContactFrame)
            {
                _swordContactChecked = true;
                if (StrikeSwordTargets())
                {
                    PlaySwordSound(sword.ImpactSound, 0.85f);
                    _swordSwing.Speed = 0f;
                    _swordResumeTime = Time.time + SwordHitPause;
                    return true;
                }
            }

            if (phase < 1f) return true;
            var followUp = _swordFollowUp;
            EndSwordSwing();
            if (followUp) StartSwordSwing(sword);
            return followUp;
        }

        private static void PlaySwordSound(AudioClip clip, float volume)
        {
            var options = MMSoundManagerPlayOptions.Default;
            options.MmSoundManagerTrack = MMSoundManager.MMSoundManagerTracks.Sfx;
            options.SpatialBlend = 0f;
            options.Volume = volume;
            MMSoundManager.Current.PlaySound(clip, options);
        }

        private bool StrikeSwordTargets()
        {
            var origin = (Vector2)Character.PlacementFeet;
            var center = MeleeFootprint.Center(origin, _swordFacing);
            var size = MeleeFootprint.Size(_swordFacing);
            var hit = false;
            foreach (var collider in Physics2D.OverlapBoxAll(center, size, 0f))
            {
                if (collider.TryGetComponent<SwordPracticeTarget>(out var target))
                {
                    target.Strike(_swordFacing);
                    hit = true;
                }
            }
            if (Character.PhysicalTerrain is not { } terrain) return hit;
            var depth = terrain.PhysicalCapsule.transform.position.z - 0.55f;
            foreach (var collider in Physics.OverlapBox(new Vector3(center.x, center.y, depth),
                         new Vector3(size.x * 0.5f, size.y * 0.5f, 0.35f), Quaternion.identity,
                         LayerMask.GetMask("Characters"), QueryTriggerInteraction.Ignore))
            {
                var enemy = collider.GetComponentInParent<MeleeEnemy>();
                if (enemy && terrain.CanReachCharacter(enemy.Character.PhysicalTerrain))
                    hit |= enemy.TakeSwordHit(SwordDamage);
            }
            return hit;
        }

        /// <summary>
        /// How a button press sees the moment for its attempt, or null when the press does nothing. Right click uses the
        /// hovered target; Interact keys and the gamepad use the one in front. The action button uses the held tool or
        /// seed but never on what is outlined: aiming at the pointer stops on a hovered target, facing aim on one in front.
        /// </summary>
        internal static Func<PlayerInteractionContextSnapshot, PlayerInteractionContextSnapshot> ChooseAttempt(
            PlayerInteractionContextSnapshot snapshot, bool interactDown, bool interactFromMouse, bool actionDown)
        {
            if (interactDown)
            {
                if (interactFromMouse)
                    return snapshot.HoveredTarget ? moment => moment.WithTargets(moment.InteractableUnderPointer, null) : null;
                return snapshot.FrontTarget ? moment => moment.WithTargets(null, moment.CurrentInteractable) : null;
            }
            if (!actionDown) return null;
            var facing = snapshot.CurrentTool && snapshot.CurrentTool.Targeting == ToolTargeting.Facing;
            if (facing ? snapshot.FrontTarget : snapshot.HoveredTarget) return null;
            return moment => moment.WithTargets(null, null);
        }

        public override void OnLocationLeave(LocationData location)
        {
            base.OnLocationLeave(location);
            InterruptAction();
        }

        // Input callback boundary: observe failures after the executor has released its resources.
        private async void RunAction(AbstractAction action,
            Func<PlayerInteractionContextSnapshot, PlayerInteractionContextSnapshot> view)
        {
            _attemptView = view;
            try { await ActionExecutor.RunAsync(action, !action.HasPreparationPhase); }
            catch (Exception error) { Debug.LogException(error, this); }
            finally { _attemptView = snapshot => snapshot; }
        }

        /// <summary>Cancels the attempt and synchronously releases its action and control ownership.</summary>
        public void InterruptAction()
        {
            EndSwordSwing();
            ActionExecutor.InterruptCurrentAction();
        }

        private void EndSwordSwing()
        {
            if (_swordSwing == null) return;
            _swordSwing.Speed = 1f;
            Character.Animator.EndSwordSwing(_swordSwing);
            _swordSwing = null;
            _swingSword = null;
            _swordContactChecked = false;
            _swordFollowUp = false;
            _swordResumeTime = 0f;
        }
    }
}
