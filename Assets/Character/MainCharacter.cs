using System;
using Character.Animations;
using Core;
using Core.Events;
using Core.TimeAndWeather;
using Interaction.Tools.Stamina;
using UnityEngine;
using VContainer;

namespace Character
{
    /// <summary>Player identity, save binding and day-transition participation.</summary>
    public class MainCharacter : GameCharacter, IEventListener<DayTransitionStarted>, IEventListener<DayTransitionFinished>,
        IEventListener<OvernightRestCompleted>, IEventListener<StaminaDepletedEvent>
    {
        [Inject] private CharacterManager _characterManager;
        [Inject] private PlayerStateManager _playerStateManager;
        [Inject] private OvernightTransition _overnight;

        [SerializeField] private CharacterAnimation passOutAnimation;
        public CharacterAnimation PassOutAnimation => passOutAnimation;

        public int CurrentSelectedSlotIndex => Loadout.ActiveHandInventoryIndex;
        private readonly object _dayTransitionBlock = new();

        protected override void InitializeCharacterState() => _playerStateManager.InitializeCharacter(this);

        internal void TakeEnemyHit(int damage)
        {
            // A lost fight uses the existing pass-out and home recovery sequence, which requires living health.
            if (damage >= Health.CurrentHealth)
            {
                Health.TakeDamage(Health.CurrentHealth - 1);
                _overnight.EndDay(DayEndReason.PassedOut);
                return;
            }

            Health.TakeDamage(damage);
            PerformPrimaryAction.InterruptAction();
            Animator.PlayNamedAction("Hurt");
        }

        public override void ValidateConfiguration()
        {
            base.ValidateConfiguration();
            if (!PerformPrimaryAction)
                throw new InvalidOperationException($"Main character '{name}' requires its primary action ability.");
            Animator.AnimationLibrary.ValidateAction(UrCharacterAnimator.SwordSwingAnimation, oneShot: true);
            Animator.AnimationLibrary.ValidateAction("Hurt", oneShot: true);
            if (!passOutAnimation)
                throw new InvalidOperationException("The player requires its pass-out animation.");
            passOutAnimation.ValidateAsOneShot(Animator.AnimationLibrary);
            // Passing out can happen in any facing, unlike a direction-specific occupied pose.
            if (!string.IsNullOrEmpty(passOutAnimation.MemaoAction))
                Animator.AnimationLibrary.ValidateAction(passOutAnimation.MemaoAction, oneShot: true);
        }

        private void OnEnable()
        {
            this.Subscribe<DayTransitionStarted>();
            this.Subscribe<DayTransitionFinished>();
            this.Subscribe<OvernightRestCompleted>();
            this.Subscribe<StaminaDepletedEvent>();
        }

        private void OnDisable()
        {
            this.Unsubscribe<DayTransitionStarted>();
            this.Unsubscribe<DayTransitionFinished>();
            this.Unsubscribe<OvernightRestCompleted>();
            this.Unsubscribe<StaminaDepletedEvent>();
            SetControlBlocked(_dayTransitionBlock, false);
        }

        protected override void OnDestroy()
        {
            base.OnDestroy();
            _characterManager.UnregisterMainCharacter(this);
        }

        public void OnEvent(DayTransitionStarted change)
        {
            if (change.Character != this) return;
            SetControlBlocked(_dayTransitionBlock, true);
            PerformPrimaryAction.InterruptAction();
            Occupation.ReleaseImmediately();
            SetMovementState(MovementState.Idle);
        }

        public void OnEvent(DayTransitionFinished change)
        {
            if (change.Character != this) return;
            SetControlBlocked(_dayTransitionBlock, false);
        }

        /// <summary>Exhausting the player ends the day through the same pass-out sequence as staying up too late.</summary>
        public void OnEvent(StaminaDepletedEvent change)
        {
            if (change.Character == this && ConditionState != ConditionState.Dead)
                _overnight.EndDay(DayEndReason.PassedOut);
        }

        /// <summary>Restores health and replaces last night's stamina surplus with this night's recovery.</summary>
        public void OnEvent(OvernightRestCompleted change)
        {
            if (change.Character != this) return;
            var staminaPercent = change.Reason switch
            {
                DayEndReason.PassedOut => 60,
                DayEndReason.Sleep => change.BedtimeHour < 21 ? 120 : change.BedtimeHour < 23 ? 110 : 100,
                _ => throw new ArgumentOutOfRangeException(nameof(change.Reason))
            };
            Health.RestoreToFull();
            Stamina.RecoverFromRest(staminaPercent);
        }
    }
}
