using System;
using Animancer;
using Character.Animations;
using UnityEngine;
using UnityEngine.InputSystem;

namespace Core.PixelWorld
{
    /// <summary>
    /// Proof-of-concept walker: WASD moves its XY ground point freely and it plays the Memao walk and idle clips.
    /// It steps onto whatever level the terrain has under its feet.
    /// </summary>
    public sealed class PocWalker : MonoBehaviour
    {
        private AnimancerComponent _animancer;
        private MemaoAnimationLibrary _animations;
        private float _speed;
        private Vector2 _facing = Vector2.down;
        private AnimationClip _playing;

        public void Bind(AnimancerComponent animancer, MemaoAnimationLibrary animations, float speed)
        {
            if (!animancer || !animations || speed <= 0)
                throw new InvalidOperationException("The walker needs its Animancer component, animations and a positive speed.");
            animations.ValidateAction("Walk");
            animations.ValidateAction("Idle");
            _animancer = animancer;
            _animations = animations;
            _speed = speed;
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
            transform.position += (Vector3)(direction.normalized * (_speed * Time.deltaTime));
            Play("Walk");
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
