using System;
using System.Collections.Generic;
using Animancer;
using Character.Animations;
using UnityEngine;
using UnityEngine.InputSystem;

namespace Core.PixelWorld
{
    /// <summary>
    /// WASD preview walker. Island movement stays on the elevation of the arrival shelf.
    /// </summary>
    public sealed class PocWalker : MonoBehaviour
    {
        private AnimancerComponent _animancer;
        private MemaoAnimationLibrary _animations;
        private float _speed;
        private Vector2 _facing = Vector2.down;
        private AnimationClip _playing;
        private WorldMaps _island;
        private HashSet<Vector2Int> _trees;
        private int _walkingLevel;

        public void Bind(AnimancerComponent animancer, MemaoAnimationLibrary animations, float speed,
            WorldMaps island, IReadOnlyList<Vector2Int> trees)
        {
            if (!animancer || !animations || speed <= 0)
                throw new InvalidOperationException("The walker needs its Animancer component, animations and a positive speed.");
            animations.ValidateAction("Walk");
            animations.ValidateAction("Idle");
            _animancer = animancer;
            _animations = animations;
            _speed = speed;
            _island = island;
            if (island != null)
            {
                _trees = new HashSet<Vector2Int>(trees);
                var arrival = Vector2Int.FloorToInt(transform.position);
                _walkingLevel = island.LevelAt(arrival.x, arrival.y);
            }
            Play("Idle");
        }

        private void Update()
        {
            if (!_animancer) return;
            var keyboard = Keyboard.current;
            var direction = keyboard == null ? Vector2.zero : new Vector2(
                (keyboard.dKey.isPressed ? 1 : 0) - (keyboard.aKey.isPressed ? 1 : 0),
                (keyboard.wKey.isPressed ? 1 : 0) - (keyboard.sKey.isPressed ? 1 : 0));

            if (direction == Vector2.zero)
            {
                Play("Idle");
                return;
            }

            _facing = direction;
            var start = (Vector2)transform.position;
            var delta = direction.normalized * (_speed * Time.deltaTime);
            var end = _island == null ? start + delta : MoveOnLand(start, delta);
            transform.position = end;
            Play(start != end ? "Walk" : "Idle");
        }

        private Vector2 MoveOnLand(Vector2 position, Vector2 delta)
        {
            // Resolve each axis separately so a diagonal step still needs an edge-connected route.
            var steps = Mathf.Max(1, Mathf.CeilToInt(delta.magnitude * 4));
            var step = delta / steps;
            for (var i = 0; i < steps; i++)
            {
                var horizontal = position + new Vector2(step.x, 0);
                if (IsWalkable(horizontal)) position = horizontal;
                var vertical = position + new Vector2(0, step.y);
                if (IsWalkable(vertical)) position = vertical;
            }

            return position;
        }

        private bool IsWalkable(Vector2 position)
        {
            var cell = Vector2Int.FloorToInt(position);
            // Imported islands have a water border and movement cannot advance more than one cell per step.
            return _island.LevelAt(cell.x, cell.y) == _walkingLevel && !_trees.Contains(cell);
        }

        private void Play(string action)
        {
            var clip = _animations.GetDirectional(action, _facing);
            if (clip == _playing) return;
            _playing = clip;
            _animancer.Play(clip);
        }
    }
}
