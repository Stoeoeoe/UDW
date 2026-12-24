using System;
using Unity.Behavior;
using Unity.Properties;
using UnityEngine;
using Action = Unity.Behavior.Action;

namespace Character
{
    [Serializable]
    public abstract class MeleeEnemyAction : Action
    {
        protected MeleeEnemy Enemy { get; private set; }

        protected override void OnSetup()
        {
            Enemy = GameObject.GetComponent<MeleeEnemy>();
            if (!Enemy) throw new InvalidOperationException($"'{GameObject.name}' requires a MeleeEnemy for its behavior graph.");
        }
    }

    [Serializable, GeneratePropertyBag]
    [NodeDescription(name: "Wait for Player in Range", category: "Action/Melee Enemy",
        description: "Return to the spawn point, then wait until a nearby player can be engaged.", id: "541b36968f4b4996884ce49d0bc6cb96")]
    public partial class WaitForMeleeTarget : MeleeEnemyAction
    {
        protected override Status OnStart() => OnUpdate();
        protected override Status OnUpdate()
        {
            Enemy.CaptureSpawn();
            var canEngage = Enemy.TryGetTarget(out var player) && Enemy.CanNotice(player);
            if (Enemy.IsProvoked)
            {
                if (canEngage)
                {
                    Enemy.ClearProvocation();
                    return Status.Success;
                }
                if (Enemy.IsStaggered) return Status.Running;
                Enemy.ClearProvocation();
            }
            if (Enemy.IsReturning || !canEngage)
            {
                if (!Enemy.ReturnToSpawn()) return Status.Running;
            }
            return canEngage ? Status.Success : Status.Running;
        }

        protected override void OnEnd() => Enemy.StopPursuit();
    }

    [Serializable, GeneratePropertyBag]
    [NodeDescription(name: "Chase into Melee Range", category: "Action/Melee Enemy",
        description: "Approach on the terrain until a strike can reach. Give up when the player leaves notice range.",
        id: "03a5a36b907b4338ba86eef0cb984733")]
    public partial class ChaseMeleeTarget : MeleeEnemyAction
    {
        protected override Status OnStart() => OnUpdate();

        protected override Status OnUpdate()
        {
            if (!Enemy.TryGetTarget(out var player) || !Enemy.CanNotice(player)) return Status.Failure;
            if (Enemy.TryGetStrikeFacing(player, out _)) return Status.Success;
            Enemy.Pursue(player);
            return Status.Running;
        }

        protected override void OnEnd() => Enemy.StopPursuit();
    }

    [Serializable, GeneratePropertyBag]
    [NodeDescription(name: "Telegraph Melee Strike", category: "Action/Melee Enemy",
        story: "Telegraph the strike for [Seconds] seconds",
        description: "Show the windup and commit to the player's current direction.", id: "3723ff39b860426698360f8b242c7975")]
    public partial class TelegraphMeleeStrike : MeleeEnemyAction
    {
        [SerializeReference] public BlackboardVariable<float> Seconds = new(0.5f);
        private float _endsAt;

        protected override Status OnStart()
        {
            if (!Enemy.TryGetTarget(out var player) || !Enemy.TryGetStrikeFacing(player, out var facing)) return Status.Failure;
            Enemy.BeginWindup(facing);
            _endsAt = Time.time + Seconds.Value;
            return Status.Running;
        }

        protected override Status OnUpdate() => !Enemy.TryGetTarget(out _) ? Status.Failure
            : Time.time >= _endsAt ? Status.Success : Status.Running;

        protected override void OnEnd() => Enemy.EndWindup();
    }

    [Serializable, GeneratePropertyBag]
    [NodeDescription(name: "Perform Melee Strike", category: "Action/Melee Enemy",
        description: "Resolve damage at the slash's contact pose if the player is still in its path.",
        id: "70ce9821afa64804ba27cde5b16a8b44")]
    public partial class PerformMeleeStrike : MeleeEnemyAction
    {
        private float _contactAt;
        private bool _pending;

        protected override Status OnStart()
        {
            if (!Enemy.TryGetTarget(out _)) return Status.Failure;
            _contactAt = Time.time + Enemy.BeginStrike();
            _pending = true;
            return Status.Running;
        }

        protected override Status OnUpdate()
        {
            if (!Enemy.TryGetTarget(out var player)) return Status.Failure;
            if (Time.time < _contactAt) return Status.Running;
            _pending = false;
            Enemy.ResolveStrike(player);
            return Status.Success;
        }

        protected override void OnEnd()
        {
            if (_pending) Enemy.CancelStrike();
            _pending = false;
        }
    }
}
