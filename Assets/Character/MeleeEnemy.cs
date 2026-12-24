using Core.Location;
using Core.Tile;
using Unity.Behavior;
using UnityEngine;
using VContainer;

namespace Character
{
    [DisallowMultipleComponent, RequireComponent(typeof(GameCharacter), typeof(BehaviorGraphAgent))]
    public sealed class MeleeEnemy : MonoBehaviour
    {
        private const float NoticeRange = 3.5f;
        private const float StrikeRange = 0.72f;
        private const float PointBlankRange = 0.2f;
        private const int Damage = 12;

        [Inject] private CharacterManager _characters;
        [Inject] private LocationContext _location;
        [Inject] private MapManager _maps;

        private GameCharacter _character;
        private SpriteRenderer _sprite;
        private Color _normalColor;
        private BehaviorGraphAgent _agent;
        private Vector2 _strikeDirection;
        private float _staggerUntil;
        private NavigationRoute _route;
        private Vector2Int? _routedTarget;
        private Vector2 _spawnFeet;
        private bool _spawnCaptured;
        private bool _returning;
        private bool _provoked;
        private bool _hitPending;

        internal GameCharacter Character => _character;
        internal bool IsWindingUp { get; private set; }
        internal Vector2 SpawnFeet => _spawnFeet;
        internal bool IsReturning => _returning;
        internal bool IsProvoked => _provoked;
        internal bool IsStaggered => Time.time < _staggerUntil;
        internal bool ConsumeHitReaction()
        {
            var pending = _hitPending;
            _hitPending = false;
            return pending;
        }
        internal void PlayHitReaction() => _character.Animator.PlayNamedAction("Hurt");
        internal void ClearProvocation() => _provoked = false;

        internal void CaptureSpawn()
        {
            if (_spawnCaptured || !_character.IsInLocation) return;
            _spawnFeet = _character.PlacementFeet;
            _spawnCaptured = true;
        }

        private void Awake()
        {
            _character = GetComponent<GameCharacter>();
            _agent = GetComponent<BehaviorGraphAgent>();
            if (!_agent.Graph) throw new System.InvalidOperationException($"Enemy '{name}' requires an assigned behavior graph.");
            _sprite = _character.Graphics.GetComponent<SpriteRenderer>();
            if (!_sprite) throw new System.InvalidOperationException($"Enemy '{name}' requires a sprite on its graphics object.");
            _normalColor = _sprite.color;
            var library = _character.Animator.AnimationLibrary;
            library.ValidateAction("Slash", oneShot: true);
            library.ValidateAction("Hurt", oneShot: true);
            library.ValidateAction("Death", oneShot: true);
        }

        private void OnDisable() => _agent.End();

        internal bool TryGetTarget(out MainCharacter player)
        {
            player = _characters.MainCharacter;
            if (!_location.SceneReady || !_character.IsInLocation || !player || !player.IsInLocation)
                return false;
            // NavigationRoute owns a control block for its current segment.
            var canAct = _route is { Status: NavigationMoveStatus.Moving }
                ? _character.ConditionState == ConditionState.Normal && !_character.Occupation.IsOccupied
                : !_character.IsControlBlocked;
            return canAct && Time.time >= _staggerUntil && !player.IsControlBlocked;
        }

        internal bool CanNotice(MainCharacter player) => OffsetTo(player).sqrMagnitude <= NoticeRange * NoticeRange;

        internal bool ReturnToSpawn()
        {
            if (!_character.IsInLocation || !_location.SceneReady) return false;
            CaptureSpawn();
            if (!_returning && ((Vector2)_character.PlacementFeet - _spawnFeet).sqrMagnitude <= 0.01f) return true;
            if (_character.ConditionState != ConditionState.Normal || _character.Occupation.IsOccupied || Time.time < _staggerUntil)
            {
                StopPursuit();
                return false;
            }
            if (!_returning)
            {
                StopPursuit();
                _returning = true;
                _route = new NavigationRoute(_character, _spawnFeet, _maps, immediateAcceleration: false);
            }
            _route.Tick(Time.deltaTime);
            if (_route.Status == NavigationMoveStatus.Arrived)
            {
                StopPursuit();
                return true;
            }
            if (_route.Status != NavigationMoveStatus.Moving) StopPursuit();
            return false;
        }

        internal bool TryGetStrikeFacing(MainCharacter player, out Vector2 facing)
        {
            var offset = OffsetTo(player);
            facing = MeleeFootprint.Cardinal(offset == Vector2.zero ? _character.Orientation.FacingDirection : offset);
            return offset.sqrMagnitude <= StrikeRange * StrikeRange && InStrikeFootprint(offset, facing) && CanReach(player);
        }

        internal void Pursue(MainCharacter player)
        {
            var destination = (Vector2)player.PlacementFeet;
            if (_character.PhysicalTerrain is { } terrain && !terrain.HasClearWalk(destination, out _))
            {
                // On Hades, walk around a cliff using the baked route. Replan when the target changes tiles.
                var tile = _maps.WorldToVisualTile(destination);
                if (_routedTarget != tile)
                {
                    StopPursuit();
                    _routedTarget = tile;
                    _route = new NavigationRoute(_character, destination, _maps, immediateAcceleration: false);
                }
                _route.Tick(Time.deltaTime);
                return;
            }

            if (_routedTarget.HasValue) StopPursuit();
            var offset = OffsetTo(player);
            _character.Orientation.UpdateFromInput(offset);
            _character.Controller.SetMovementInput(offset.normalized, _character.Attributes.WalkSpeed);
            _character.SetMovementState(MovementState.Walking);
        }

        internal void BeginWindup(Vector2 facing)
        {
            _strikeDirection = facing;
            _character.Orientation.ForceDirection(_strikeDirection);
            _sprite.color = new Color(1f, 0.48f, 0.27f);
            IsWindingUp = true;
        }

        internal void EndWindup()
        {
            IsWindingUp = false;
            _sprite.color = _normalColor;
        }

        internal float BeginStrike()
        {
            _character.Animator.PlayNamedAction("Slash");
            return _character.Animator.AnimationLibrary.GetDirectional("Slash", _strikeDirection).length * 0.5f;
        }

        internal void ResolveStrike(MainCharacter player)
        {
            if (InStrikeFootprint(OffsetTo(player), _strikeDirection) && CanReach(player)) player.TakeEnemyHit(Damage);
        }

        internal void CancelStrike() => _character.Animator.EndNamedAnimation();

        private Vector2 OffsetTo(GameCharacter target) => target.PlacementFeet - _character.PlacementFeet;

        private static bool InStrikeFootprint(Vector2 offset, Vector2 facing) =>
            offset.sqrMagnitude <= PointBlankRange * PointBlankRange || MeleeFootprint.Contains(offset, facing);

        internal bool TakeSwordHit(int damage)
        {
            if (!_character.IsInLocation || _character.Health.TakeDamage(damage) == 0) return false;
            var defeated = _character.Health.IsDead;
            if (_returning && !defeated) _provoked = true;
            _staggerUntil = Time.time + 0.45f;
            if (defeated)
            {
                _agent.End();
                _agent.enabled = false;
            }
            else
            {
                _hitPending = true;
                _agent.Restart();
            }
            if (defeated) _character.Animator.PlayNamedAction("Death", holds: true);
            return true;
        }

        private bool CanReach(GameCharacter target) => _character.PhysicalTerrain is not { } terrain ||
            target.PhysicalTerrain is not { } targetTerrain || terrain.CanReachCharacter(targetTerrain);

        internal void StopPursuit()
        {
            _route?.Dispose();
            _route = null;
            _routedTarget = null;
            _returning = false;
            _character.Controller.Stop();
            _character.SetMovementState(MovementState.Idle);
        }
    }
}
